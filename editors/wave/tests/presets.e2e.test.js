'use strict';
// Presets in the real app: Wave's own, one's own on disk with their sounds, the kits, and the help's examples. The
// test app has a settings folder of its own, so nothing here reaches John's. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');

test('presets in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  const saved = path.join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'presets');
  assert.ok(saved.startsWith(fs.realpathSync(require('os').tmpdir())) || saved.startsWith(require('os').tmpdir()), saved);
  const start = async () => {
    await page.waitForURL('**/editors/wave/index.html');
    await page.waitForFunction(() => window.AudioEditor);
    await page.evaluate(() => window.AudioEditor.ready);
  };
  await page.click('#open-wave');
  await start();
  await sizePage(app, page);
  const { now, track, at, pads, undoSteps, sound, open, grab } = soundPage(page);

  const rows = () => page.locator('#preset-list .pick [role=img]').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
  const chosen = () => page.evaluate(() => { const row = document.querySelector('#preset-list .chosen'); return row && [row.querySelector('[role=img]').getAttribute('aria-label'), row.querySelector('small').textContent]; });
  const row = (name) => page.locator(`#preset-list .pick:has([aria-label="${name}"])`);
  const status = () => page.textContent('#status');
  const said = (text) => page.waitForFunction((want) => document.getElementById('status').textContent.startsWith(want), text);
  const synth = async () => (await track()).instrument.synth;
  const steps = (n) => page.waitForFunction((want) => window.AudioEditor.state.work.songHistory.undo.length === want, n);
  const saveAs = async (name) => {
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', name);
    await page.keyboard.press('Enter');
  };

  await t.test('a click loads one, it says when the sound has been changed, and another click takes that back', async () => {
    await open('synth');
    assert.equal(await chosen(), null);
    await row('Acid bass').click();
    await now();
    const acid = JSON.stringify(await track());
    assert.deepEqual([await chosen(), await status(), (await synth()).filter.resonance], [['Acid bass', ''], 'Loaded Acid bass', 0.8]);
    await steps(1);
    await grab('#set-voice-filter-cutoff', 0, -30);
    assert.deepEqual(await chosen(), ['Acid bass', 'changed']);
    assert.match(await row('Acid bass').getAttribute('title'), /changed since it was loaded/);
    await row('Acid bass').click();
    await now();
    assert.deepEqual([await chosen(), JSON.stringify(await track()) === acid], [['Acid bass', ''], true]);
    await steps(3);
    await row('Acid bass').click();
    assert.equal(await status(), 'It is as Acid bass already');
    // Undo goes back through them, also in what the list says.
    for (const want of [['Acid bass', 'changed'], ['Acid bass', ''], null]) {
      await page.keyboard.press('Control+Z');
      await now();
      assert.deepEqual(await chosen(), want);
    }
    assert.equal(await undoSteps(), 0);
  });

  await t.test('the arrows load each one as one listens, which is one undo step, and the notes one plays have it', async () => {
    await open('synth');
    const before = JSON.stringify((await track()).instrument);
    assert.equal(await page.locator('#preset-list [tabindex="0"]').count(), 1, 'one stop for Tab, also when none is chosen');
    await page.focus('#preset-list [tabindex="0"]');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Warm pad');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await now();
    assert.deepEqual([await chosen(), await page.evaluate(() => document.activeElement.textContent)], [['Strings to choir', ''], 'Strings to choir']);
    await page.keyboard.down('KeyC');
    await page.waitForFunction(() => { const m = /scaleX\(([\d.]+)\)/.exec([...document.querySelectorAll('.meter i')].find((el) => el.checkVisibility()).style.transform); return m && Number(m[1]) > 0.1; });
    await page.keyboard.up('KeyC');
    await steps(1);
    await page.keyboard.press('Control+Z');
    assert.equal(JSON.stringify((await track()).instrument), before);
    // The name, the notes and the mix are the track's own.
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => window.WaveSong.changeTrack(s, 1, (one) => ({ name: 'Mine', mix: { ...one.mix, volume: -12, pan: 0.5 } }))));
    await row('Organ').click();
    await now();
    const { name, mix, preset } = await track();
    assert.deepEqual([name, mix.volume, mix.pan, preset], ['Mine', -12, 0.5, 'wave:Organ']);
  });

  await t.test('one can be found by its name or group', async () => {
    await open('synth');
    const all = await rows();
    await page.fill('#preset-find', 'bass');
    await now();
    assert.deepEqual([await rows(), await page.locator('.preset-group').allTextContents()], [['Sub bass', 'Reese bass', 'Acid bass'], ['Bass']]);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Sub bass');
    await page.fill('#preset-find', 'zzz');
    await now();
    assert.deepEqual([await rows(), await page.isVisible('#preset-none')], [[], true]);
    await page.keyboard.press('Escape');
    await now();
    assert.deepEqual([await rows(), await page.isVisible('#preset-none'), await page.inputValue('#preset-find')], [all, false, '']);
    await page.keyboard.press('Escape');
    assert.equal((await now()).focus, 'BODY');
  });

  await t.test('the help\'s example: Giants is saved, and is in every project', async () => {
    await open('synth');
    await row('Strings to choir').click();
    await page.focus('#set-track-instrument-formant-size');
    await page.keyboard.press('Enter');
    await page.fill('#typed-value', '-5');
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual(await chosen(), ['Strings to choir', 'changed']);
    const before = await undoSteps();
    await page.click('#btn-preset-as');
    assert.deepEqual([(await now()).focus, await page.inputValue('#preset-name'), await page.textContent('#btn-preset-save')], ['preset-name', '', 'Save preset']);
    await page.keyboard.type('Giants');
    assert.equal((await page.evaluate(() => window.WaveApp.heldKeys())).length, 0, 'it plays nothing');
    await page.keyboard.press('Enter');
    await said('Saved Giants. It is in every project');
    await now();
    assert.deepEqual([await chosen(), await undoSteps(), await page.evaluate(() => document.getElementById('menu-preset').open)], [['Giants', ''], before, false]);
    assert.deepEqual((await page.locator('.preset-group').allTextContents()).slice(-1), ['Mine']);
    assert.deepEqual(fs.readdirSync(path.join(saved, 'synth', 'Giants')), ['preset.json']);
    // Wave is opened again, with nothing in it.
    await page.reload();
    await start();
    await sizePage(app, page);
    await open('synth');
    await page.waitForFunction(() => document.querySelector('#preset-list [aria-label="Giants"]'));
    await row('Giants').click();
    await said('Loaded Giants');
    await now();
    assert.deepEqual([await chosen(), (await track()).instrument.formant.size, (await track()).instrument.formant.mix], [['Giants', ''], -5, 0.75]);
  });

  await t.test('one with the same name is replaced, and one is deleted, while the song stays as it is', async () => {
    await open('synth');
    await row('Organ').click();
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', 'giants');
    assert.equal(await page.textContent('#btn-preset-save'), 'Replace preset', 'also with other capitals: they are the same folder');
    assert.equal(await page.isDisabled('#btn-preset-delete'), true, 'Wave\'s own cannot be deleted');
    await page.click('#btn-preset-save');
    await said('Replaced giants. The old one is in the Recycle Bin');
    await now();
    assert.deepEqual([(await rows()).filter((name) => /giants/i.test(name)), await chosen(), fs.readdirSync(path.join(saved, 'synth'))], [['giants'], ['giants', ''], ['giants']]);
    await page.keyboard.press('Alt+r');
    assert.deepEqual([await page.inputValue('#preset-name'), await page.textContent('#btn-preset-delete')], ['giants', 'Delete giants']);
    const before = JSON.stringify((await track()).instrument);
    await page.click('#btn-preset-delete');
    await said('Moved giants to the Recycle Bin');
    await now();
    assert.deepEqual([await chosen(), (await rows()).includes('giants'), fs.readdirSync(path.join(saved, 'synth')), JSON.stringify((await track()).instrument) === before], [null, false, [], true]);
  });

  await t.test('a name that no folder can have is made one, and with none it is said', async () => {
    await open('synth');
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', ' .. ');
    await page.keyboard.press('Enter');
    assert.deepEqual([await status(), (await now()).focus, fs.readdirSync(path.join(saved, 'synth'))], ['Type a name for the preset first.', 'preset-name', []]);
    await page.keyboard.press('Escape');
    for (const [typed, name] of [['..\\..\\up/and: away?', '-..-up-and- away-'], ['con', '_con'], ['Vol. 2', 'Vol. 2'], ['  dots... ', 'dots']]) {
      await saveAs(typed);
      await said('Saved ' + name + '.');
      assert.ok(fs.existsSync(path.join(saved, 'synth', name, 'preset.json')), name);
      await now();
      assert.deepEqual(await chosen(), [name, '']);
    }
    assert.deepEqual(fs.readdirSync(saved), ['synth']);
  });

  await t.test('a sampler keeps its sounds with Wave\'s own, and one\'s own has its sounds with it, also in another project', async () => {
    await open('sampler');
    const low = await sound('low.wav'), high = await page.evaluate(() => window.AudioEditor.setDoc([Float32Array.from({ length: 9000 }, (_, i) => 0.4 * Math.sin(i / 9)), Float32Array.from({ length: 9000 }, (_, i) => 0.2 * Math.sin(i / 7))], 22050, 'high.wav', { show: false }).id);
    await page.selectOption('#zone-sound', String(low));
    await page.selectOption('#zone-add', String(high));
    await row('Old tape').click();
    await now();
    const zones = async () => (await track()).instrument.sampler.zones;
    assert.deepEqual([(await zones()).map((zone) => zone.sound), (await track()).instrument.sampler.filter.cutoff, await chosen()], [[low, high], 3000, ['Old tape', '']]);
    await saveAs('Old tape strings');
    await said('Saved Old tape strings, with its 2 sounds. It is in every project');
    assert.deepEqual(fs.readdirSync(path.join(saved, 'sampler', 'Old tape strings')), ['preset.json', 'sound-1.wav', 'sound-2.wav']);
    const before = (await zones()).map(({ sound: one, ...zone }) => zone);

    // In the same project, the sounds that are open are used again. (They were made, so they are not exactly as in a 16-bit file.)
    await page.reload();
    await start();
    await sizePage(app, page);
    await open('sampler');
    await page.evaluate(() => window.AudioEditor.setDoc([new Float32Array(100)], 44100, 'other.wav', { show: false }));
    await row('Old tape strings').click();
    await said('Loaded Old tape strings, and added low.wav, high.wav to the sounds');
    await now();
    const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map((one) => [one.id, one.name, one.doc.sr, one.doc.chs.length, one.doc.chs[0].length]));
    const list = await sounds();
    assert.deepEqual(list.map(([, ...rest]) => rest), [['other.wav', 44100, 1, 100], ['low.wav', 44100, 1, 44100], ['high.wav', 22050, 2, 9000]]);
    assert.deepEqual((await zones()).map((zone) => zone.sound), list.slice(1).map(([id]) => id));
    assert.deepEqual((await zones()).map(({ sound: one, ...zone }) => zone), before);
    assert.deepEqual([await chosen(), await page.textContent('#sound-silent'), (await now()).mode], [['Old tape strings', ''], '', 'sound']);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([(await zones()).length, (await sounds()).length], [0, 3], 'the sounds are still open');
    await row('Old tape strings').click();
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Loaded Old tape strings');
    assert.deepEqual([(await zones()).map((zone) => zone.sound), (await sounds()).length], [list.slice(1).map(([id]) => id), 3], 'they are used again');
    // A kit is another kind, and has none of them.
    await page.click('#btn-previous-track');
    await now();
    assert.equal((await rows()).includes('Old tape strings'), false);
  });

  await t.test('a sound that is missing stops the save, and a file that is broken is said, with nothing added', async () => {
    await open('sampler');
    await page.selectOption('#zone-sound', String(await sound('gone.wav')));
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => window.WaveParts.setZoneSound(s, window.WaveApp.at().track, 0, 999)));
    await now();
    await saveAs('Half');
    await said('It cannot be saved as a preset: some of its sounds are missing.');
    assert.equal(fs.existsSync(path.join(saved, 'sampler', 'Half')), false);
    await page.keyboard.press('Escape');
    const before = JSON.stringify(await track()), file = path.join(saved, 'sampler', 'Old tape strings');
    const count = () => page.evaluate(() => window.AudioEditor.state.work.sounds.length), sounds = await count();
    fs.writeFileSync(path.join(file, 'sound-2.wav'), 'this is no sound');
    await row('Old tape strings').click();
    await said('Could not load Old tape strings:');
    assert.deepEqual([JSON.stringify(await track()) === before, await count(), await page.evaluate(() => window.AudioEditor.state.busy)], [true, sounds, false]);
    for (const [text, wrong] of [['{"a":', 'Could not load Old tape strings: Old tape strings cannot be read'], ['{"format":"kajiba-wave-preset","version":9,"kind":"sampler"}', 'Could not load Old tape strings: it was saved by a newer version of Wave.'], ['[]', 'Could not load Old tape strings: it is not a preset']]) {
      fs.writeFileSync(path.join(file, 'preset.json'), text);
      await row('Old tape strings').click();
      await said(wrong);
      assert.equal(JSON.stringify(await track()) === before, true);
    }
  });

  await t.test('the help\'s example: a beat goes on with another kit, also while it plays, and one\'s own kit has its sound', async () => {
    await open('drums');
    assert.deepEqual([await page.isVisible('#presets'), await page.isVisible('#pads')], [false, true]);
    await page.evaluate(() => window.WaveApp.changeNotes('test', () => ({ notes: [0, 1, 3].map((key, i) => ({ start: i * 480, key, length: 100, strength: 0.8 })), chosen: [] })));
    const beat = await page.evaluate(() => JSON.stringify(window.WaveApp.song().patterns)), before = await pads();
    await page.keyboard.press('Space');
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'Hard kit' });
    await page.click('#btn-kit-load');
    await said('Loaded Hard kit');
    let s = await now();
    const after = await pads();
    assert.deepEqual([s.playing, await page.evaluate(() => JSON.stringify(window.WaveApp.song().patterns)) === beat, after.map((pad) => [pad.id, pad.name])], [true, true, before.map((pad) => [pad.id, pad.name])]);
    assert.ok(after[0].drive > 0.4 && before[0].drive < 0.2);
    await page.waitForSelector('.tile.lit');
    await page.keyboard.press('Space');

    const id = await sound('snare.wav');
    await page.click('#pad-list .pick >> nth=1');
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', String(id));
    await saveAs('My kit');
    await said('Saved My kit, with its sound. It is in every project');
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'My kit' });
    assert.equal(await page.textContent('#btn-preset-delete'), 'Delete My kit');
    await page.click('#btn-kit-load');
    await said('Loaded My kit');
    s = await now();
    const [, snare] = await pads();
    assert.deepEqual([snare.source, snare.id, await page.evaluate((one) => window.WaveApp.soundById(one).name, snare.clip.sound)], ['sound', before[1].id, (await page.evaluate(() => window.AudioEditor.state.work.sounds.map((one) => one.name))).slice(-1)[0]]);
    assert.equal((await at()).track, (await track()).id);
  });

  await t.test('nothing in Sound moves when one goes to a kit, and long names and many presets stay in the list', async () => {
    const long = 'wan2_1-i2v-480p_' + 'a'.repeat(34) + '_0042';
    await open('drums');
    const place = () => page.evaluate(() => { const { x, y, width } = document.getElementById('path').getBoundingClientRect(); return [x, y, width]; });
    const kit = await place();
    await page.keyboard.press('Control+Tab');
    await now();
    assert.deepEqual(await place(), kit);
    await saveAs(long);
    await said('Saved wan2_1');
    await now();
    const name = (await chosen())[0];
    assert.ok(name.length <= 60 && name.startsWith('wan2_1-i2v'), name);
    const wide = await page.evaluate(() => [...document.querySelectorAll('#presets, #presets section, #preset-list, #preset-list li')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.className));
    assert.deepEqual(wide, []);
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

'use strict';
// Presets in the real app: Wave's own, one's own on disk with their sounds, the kits, and the help's examples. The
// test app has a settings folder of its own, so nothing here reaches John's. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');
const presetPage = require('./preset-page.js');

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
  const { pick, now, track, at, pads, undoSteps, sound, open, grab } = soundPage(page);

  const { rows, chosen, row, focused, status, said, steps, saveAs } = presetPage(page);
  const synth = async () => (await track()).instrument.synth;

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
    assert.equal(await status(), 'Acid bass is already loaded');
    // Undo goes back through them, also in what the list says.
    for (const want of [['Acid bass', 'changed'], ['Acid bass', ''], null]) {
      await page.keyboard.press('Control+Z');
      await now();
      assert.deepEqual(await chosen(), want);
    }
    assert.equal(await undoSteps(), 0);
  });

  // The presets are listed again only when what the list shows has changed, never for each step of a knob (review
  // 2026-12-06, 3.3: a SoundFont's 2000 rows took 5 ms each time), and the list still follows what it shows.
  await t.test('a knob that is turned lists no presets, and the list still follows what it shows', async () => {
    await open('synth');
    await row('Acid bass').click();
    await now();
    await page.evaluate(() => {
      const list = window.WavePresets.list;
      window.__listed = 0;
      window.WavePresets.list = (...args) => { window.__listed++; return list(...args); };
      window.__unlist = () => { window.WavePresets.list = list; };
    });
    const listed = () => page.evaluate(() => window.__listed);
    await grab('#set-voice-filter-cutoff', 0, -30);
    assert.deepEqual([await chosen(), await listed()], [['Acid bass', 'changed'], 1], 'once, for the step that made it say changed');
    await grab('#set-voice-filter-cutoff', 0, 40);
    await grab('#set-voice-filter-resonance', 0, -20);
    assert.deepEqual([await chosen(), await listed()], [['Acid bass', 'changed'], 1], 'not for the steps after it');
    await page.fill('#preset-find', 'acid');
    await now();
    assert.deepEqual([await rows(), await chosen(), await listed()], [['Acid bass'], ['Acid bass', 'changed'], 2]);
    await page.fill('#preset-find', '');
    await now();
    await row('Acid bass').click();
    await now();
    assert.deepEqual(await chosen(), ['Acid bass', '']);
    await page.evaluate(() => window.__unlist());
  });

  // What it was shown from is kept only once it is shown, so a list that failed is made at the next chance (code review
  // 2026-12-06-3: it was kept before, and the list stood as it was until something else changed).
  await t.test('a list that could not be made is made the next time Sound is shown', async () => {
    await open('synth');
    await page.evaluate(() => {
      const list = window.WavePresets.list;
      window.WavePresets.list = () => { window.WavePresets.list = list; throw new Error('listing failed'); };
    });
    await page.fill('#preset-find', 'acid');
    await now();
    await page.evaluate(() => window.WaveApp.showCompose());
    await now();
    assert.deepEqual(await rows(), ['Acid bass']);
    const failed = errors.findIndex((one) => one.includes('listing failed'));
    assert.ok(failed >= 0, 'it did fail once: ' + JSON.stringify(errors));
    errors.splice(failed, 1);
    await page.fill('#preset-find', '');
    await now();
  });

  // What the Preset menu's box has is set as it opens, not at its toggle event, which comes a task later: what was typed
  // in between was lost (2026-12-06: 3 times in 150 in the test below, as "Type a name for the preset first.").
  await t.test('what is typed into the Preset menu right as it opens is kept', async () => {
    await open('synth');
    await page.evaluate(async () => {
      document.getElementById('menu-preset').open = true; // as Alt+R or a click does
      await null; // a key comes in later than that, and may come before the menu's toggle event
      const box = document.getElementById('preset-name');
      box.value = 'Typed at once';
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await now();
    assert.deepEqual([await page.inputValue('#preset-name'), await page.evaluate(() => document.getElementById('menu-preset').open)], ['Typed at once', true]);
    await page.evaluate(() => { document.getElementById('menu-preset').open = false; });
    await now();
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
    assert.equal(await focused(), 'Sub bass');
    await page.fill('#preset-find', 'zzz');
    await now();
    assert.deepEqual([await rows(), await page.isVisible('#preset-none')], [[], true]);
    await page.keyboard.press('Escape');
    await now();
    assert.deepEqual([await rows(), await page.isVisible('#preset-none'), await page.inputValue('#preset-find')], [all, false, '']);
    await page.keyboard.press('Escape');
    assert.equal((await now()).focus, 'BODY');
  });

  // John, 2026-12-05: in the list they were among the recorded instruments.
  const shown = () => page.locator('#sound-shape').evaluate((el) => [el.value, el.selectedOptions[0].text]);
  const SHAPES = await page.evaluate(() => window.WavePresets.SHAPES.map(({ name }) => name));
  await t.test('a sampler\'s shapes are in Shape beside the track and not in the list, and load as the list\'s presets do', async () => {
    for (const kind of ['synth', 'drums']) {
      await open(kind);
      assert.equal(await page.isVisible('#sound-shape-label'), false, kind);
    }
    await open('sampler');
    assert.deepEqual([await rows(), await page.isVisible('#preset-none'), await page.isVisible('#sound-shape'), await shown()], [[], true, true, ['', 'Choose a shape']]);
    assert.match(await page.textContent('#preset-none'), /^A sampler's presets here are recorded instruments: open a SoundFont or an SFZ folder in the Preset menu.*\.$/);
    assert.deepEqual(await page.locator('#sound-shape option:not([hidden])').allTextContents(), SHAPES);
    // With no sound its key lists name no key (UX review 2026-12-06, L9: they said C-1).
    const keys = await page.evaluate(() => ['zone-root', 'zone-low', 'zone-high'].map((id) => { const one = document.getElementById(id); return [one.disabled, one.selectedIndex]; }));
    assert.deepEqual(keys, [[true, -1], [true, -1], [true, -1]]);
    // Nothing else on the page is called Shape (the filter's card said "2 Shape": UX review 2026-12-06, L7).
    const named = await page.evaluate(() => [...document.querySelectorAll('#modebar *, #instrument *')].filter((el) => el.checkVisibility()
      && [...el.childNodes].some((one) => one.nodeType === Node.TEXT_NODE && /\bShape\b/.test(one.textContent))).map((el) => el.id || el.className));
    assert.deepEqual(named, ['sound-shape-label']);
    // The longest it can say has room beside the drop-down's arrow, and the bar has room for it.
    const room = await page.evaluate((names) => {
      const box = document.getElementById('sound-shape'), style = getComputedStyle(box), pen = document.createElement('canvas').getContext('2d'), bar = document.getElementById('modebar');
      pen.font = style.font;
      const widest = Math.max(...[...names.map((name) => name + ', changed'), 'Choose a shape'].map((text) => pen.measureText(text).width));
      return [box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 24 - widest > 0, bar.scrollWidth <= bar.clientWidth];
    }, SHAPES);
    assert.deepEqual(room, [true, true]);
    await page.fill('#preset-find', 'tape');
    await now();
    assert.deepEqual([await rows(), await page.textContent('#preset-none')], [[], 'No preset matches "tape"']);
    await page.fill('#preset-find', '');
    // One is loaded when it is picked, as one undo step. (It is made when nothing more has been done for a moment.)
    const base = await undoSteps();
    await page.selectOption('#sound-shape', { label: 'Old tape' });
    await said('Loaded Old tape');
    await steps(base + 1);
    const loaded = JSON.stringify(await track());
    assert.deepEqual([(await track()).preset, (await track()).shape, (await track()).instrument.sampler.filter.cutoff, await shown(), await chosen()], ['', 'wave:Old tape', 3000, ['wave:Old tape', 'Old tape'], null]);
    // It says when the sound has been changed, and picking it again takes that back.
    await grab('#set-voice-filter-cutoff', 0, -30);
    assert.deepEqual(await shown(), ['', 'Old tape, changed']);
    await steps(base + 2);
    assert.match(await page.getAttribute('#sound-shape', 'title'), /^The sampler has Old tape, and has been changed since\. Pick it again/);
    await page.selectOption('#sound-shape', { label: 'Old tape' });
    await now();
    assert.deepEqual([await shown(), JSON.stringify(await track()) === loaded], [['wave:Old tape', 'Old tape'], true]);
    await steps(base + 3);
    // With the keyboard, the arrows load each one as they go, which is one undo step, and the keyboard stays there.
    await page.focus('#sound-shape');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await now();
    assert.deepEqual([(await track()).shape, await shown(), (await now()).focus], ['wave:Short pluck', ['wave:Short pluck', 'Short pluck'], 'sound-shape']);
    await steps(base + 4);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([JSON.stringify(await track()) === loaded, await shown()], [true, ['wave:Old tape', 'Old tape']]);
    // Undo goes back to no shape, and a preset from the list is no shape.
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([(await track()).shape, await shown(), await undoSteps()], ['', ['', 'Choose a shape'], base]);
    await open('synth');
    await row('Warm pad').click();
    await now();
    assert.equal(await page.isVisible('#sound-shape-label'), false);
  });

  // Kajiba's docs/wave-shape-memory.md: the list lost the instrument when a shape was loaded on top of it.
  await t.test('under a shape the list goes on marking the instrument, and each of the two says when it has been changed', async () => {
    await open('sampler');
    await sound('cello.wav');
    await page.selectOption('#zone-sound', { label: 'cello.wav' });
    await saveAs('Cello');
    await said('Saved Cello');
    assert.deepEqual([await chosen(), await shown()], [['Cello', ''], ['', 'Choose a shape']]);
    const base = await undoSteps();
    await page.selectOption('#sound-shape', { label: 'Old tape' });
    await said('Loaded Old tape');
    const marks = async () => { const { preset, shape } = await track(); return [preset, shape, await chosen(), await shown()]; };
    assert.deepEqual(await marks(), ['mine:Cello', 'wave:Old tape', ['Cello', ''], ['wave:Old tape', 'Old tape']]);
    // A knob is the shape's: Old tape has been changed, and Cello has not.
    await grab('#set-voice-filter-cutoff', 0, -30);
    assert.deepEqual(await marks(), ['mine:Cello', 'wave:Old tape', ['Cello', ''], ['', 'Old tape, changed']]);
    // The recordings are Cello's.
    await page.selectOption('#zone-root', { index: 3 });
    await now();
    assert.deepEqual(await marks(), ['mine:Cello', 'wave:Old tape', ['Cello', 'changed'], ['', 'Old tape, changed']]);
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([...await marks(), await undoSteps()], ['mine:Cello', 'wave:Old tape', ['Cello', ''], ['wave:Old tape', 'Old tape'], base + 1]);
    // Cello again is as it came, with no shape on top.
    await row('Cello').click();
    await said('Loaded Cello');
    assert.deepEqual(await marks(), ['mine:Cello', '', ['Cello', ''], ['', 'Choose a shape']]);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual(await marks(), ['mine:Cello', 'wave:Old tape', ['Cello', ''], ['wave:Old tape', 'Old tape']]);
    // Its row says that a click takes the shape away (UX review 2026-12-06-6, L3).
    assert.match(await page.getAttribute('#preset-list .chosen .pick', 'title'), /^Cello, your own: click to load it as it came, without Old tape\. /);
    // Saved, it is a whole instrument of its own, as it sounds, and the name of the shape does not go with it. From the keyboard
    // the focus goes back to where it was before the menu (UX review 2026-12-06-6, L6).
    await page.focus('#sound-shape');
    await saveAs('Taped cello');
    await said('Saved Taped cello');
    await now();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'sound-shape');
    assert.deepEqual(await marks(), ['mine:Taped cello', '', ['Taped cello', ''], ['', 'Choose a shape']]);
  });

  // "2 Shape" over the filter was the Shape box's name (UX review 2026-12-06, L7), and "2 Tone" then a kit's knobs' (second
  // round, L4). A numbered step names its own card ("2 Filter" over Filter, whose envelope is also "Filter") or no control on
  // the page. (The other cards' tags say what they move, as "moves Volume, Filter"; a heading is no control: "Whole kit" over
  // the kit's knobs in Output is the same kit as "4 Whole kit".)
  await t.test('a step over the cards is named as its card or as no control on the page, in every kind of track', async () => {
    for (const kind of ['synth', 'sampler', 'drums']) {
      await open(kind);
      const [steps, clash] = await page.evaluate(() => {
        const shown = (el) => el.checkVisibility();
        const steps = [...document.querySelectorAll('#instrument .card-head .tag')].filter(shown)
          .map((el) => [/^\d+ (.+)$/.exec(el.textContent), el.parentElement.querySelector('h2').textContent.trim()])
          .filter(([step]) => step).map(([step, card]) => ({ word: step[1], card }));
        const names = new Set([...document.querySelectorAll('#modebar *, #instrument *')].filter((el) => shown(el) && !el.closest('.card-head, h1, h2, h3, h4'))
          .flatMap((el) => [...el.childNodes].filter((one) => one.nodeType === Node.TEXT_NODE).map((one) => one.textContent.trim())));
        return [steps.map((step) => step.word), steps.filter((step) => step.word !== step.card && names.has(step.word)).map((step) => step.word + ' over ' + step.card)];
      });
      assert.ok(steps.length >= 3, kind + ': ' + steps);
      assert.deepEqual(clash, [], kind);
    }
  });

  await t.test('the help\'s example: a sound behind a door, and as recorded again', async () => {
    await open('sampler');
    const voice = await sound('voice.wav');
    await page.selectOption('#zone-sound', String(voice));
    await page.selectOption('#sound-shape', { label: 'Behind a door' });
    await said('Loaded Behind a door');
    const sampler = async () => (await track()).instrument.sampler;
    assert.deepEqual([(await sampler()).filter.cutoff, (await sampler()).zones.map((zone) => zone.sound)], [450, [voice]]);
    await page.selectOption('#sound-shape', { label: 'As recorded' });
    await said('Loaded As recorded');
    const plain = await page.evaluate(() => window.WavePresets.builtIn('sampler', 'wave:As recorded'));
    assert.deepEqual([(await sampler()).filter, (await sampler()).zones.map((zone) => zone.sound), (await track()).effects], [plain.sampler.filter, [voice], []]);
    assert.ok(plain.sampler.filter.cutoff >= 20000, 'plain is open');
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
    assert.deepEqual([await status(), (await now()).focus, fs.readdirSync(path.join(saved, 'synth'))], ['A name needs a letter or a digit.', 'preset-name', []]);
    await page.keyboard.press('Escape');
    const kinds = fs.readdirSync(saved);
    for (const [typed, name] of [['..\\..\\up/and: away?', '-..-up-and- away-'], ['con', '_con'], ['Vol. 2', 'Vol. 2'], ['  dots... ', 'dots']]) {
      await saveAs(typed);
      await said('Saved ' + name + '.');
      assert.ok(fs.existsSync(path.join(saved, 'synth', name, 'preset.json')), name);
      await now();
      assert.deepEqual(await chosen(), [name, '']);
    }
    assert.deepEqual(fs.readdirSync(saved), kinds, 'nothing is written beside the folder of its kind');
    assert.ok(kinds.includes('synth'));
  });

  await t.test('a sampler keeps its sounds with Wave\'s own, and one\'s own has its sounds with it, also in another project', async () => {
    await open('sampler');
    const low = await sound('low.wav'), high = await page.evaluate(() => window.AudioEditor.setDoc([Float32Array.from({ length: 9000 }, (_, i) => 0.4 * Math.sin(i / 9)), Float32Array.from({ length: 9000 }, (_, i) => 0.2 * Math.sin(i / 7))], 22050, 'high.wav', { show: false }).id);
    await page.selectOption('#zone-sound', String(low));
    await pick('#zone-add', String(high));
    await page.selectOption('#sound-shape', { label: 'Old tape' });
    await now();
    const zones = async () => (await track()).instrument.sampler.zones;
    assert.deepEqual([(await zones()).map((zone) => zone.sound), (await track()).instrument.sampler.filter.cutoff, await shown()], [[low, high], 3000, ['wave:Old tape', 'Old tape']]);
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
    await said('Loaded Old tape strings: 2 recordings, in Source. Edit sound there opens one in Edit');
    await now();
    const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map((one) => [one.id, one.name, one.doc.sr, one.doc.chs.length, one.doc.chs[0].length]));
    const list = await sounds();
    assert.deepEqual(list.map(([, ...rest]) => rest), [['other.wav', 44100, 1, 100], ['low.wav', 44100, 1, 44100], ['high.wav', 22050, 2, 9000]]);
    assert.deepEqual((await zones()).map((zone) => zone.sound), list.slice(1).map(([id]) => id));
    assert.deepEqual((await zones()).map(({ sound: one, ...zone }) => zone), before);
    assert.deepEqual([await chosen(), await page.textContent('#sound-silent'), (await now()).mode], [['Old tape strings', ''], '', 'sound']);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([(await zones()).length, (await sounds()).length], [0, 1], 'what nothing plays is not kept');
    await row('Old tape strings').click();
    await said('Loaded Old tape strings: 2 recordings, in Source. Edit sound there opens one in Edit');
    assert.deepEqual([(await zones()).map((zone) => zone.sound), (await sounds()).length], [list.slice(1).map(([id]) => id), 3], 'they are the same ones again');
    // A kit is another kind, and has none of them.
    await page.click('#btn-previous-track');
    await now();
    assert.equal((await rows()).includes('Old tape strings'), false);
  });

  await t.test('a sound that is missing stops the save, and a file that is broken is said, with nothing added', async () => {
    await open('sampler');
    await page.selectOption('#zone-sound', String(await sound('gone.wav')));
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => window.WaveParts.setZoneSound(s, { ...window.WaveApp.at(), zone: 0 }, 999)));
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
    for (const [text, wrong] of [['{"a":', 'Could not load Old tape strings: its file cannot be read'], ['{"format":"kajiba-wave-preset","version":9,"kind":"sampler"}', 'Could not load Old tape strings: it was saved by a newer version of Wave.'], ['[]', 'Could not load Old tape strings: it is not a preset']]) {
      fs.writeFileSync(path.join(file, 'preset.json'), text);
      await row('Old tape strings').click();
      await said(wrong);
      assert.equal(JSON.stringify(await track()) === before, true);
    }
  });

  await t.test('one that is replaced is as the new one, and not changed', async () => {
    await open('synth');
    await row('Organ').click();
    await saveAs('Same');
    await said('Saved Same');
    await row('Acid bass').click();
    await saveAs('Same');
    await said('Replaced Same');
    await now();
    await page.waitForFunction(() => document.querySelector('#preset-list .chosen'));
    await grab('#set-voice-filter-cutoff', 0, -10);
    assert.deepEqual(await chosen(), ['Same', 'changed']);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual(await chosen(), ['Same', '']);
  });

  // How long the app takes to read a preset or a sound: until the page says so.
  const hold = () => app.evaluate(({ ipcMain }) => {
    const { _invokeHandlers: handlers } = ipcMain, read = handlers.get('presets:read');
    globalThis.letGo = null;
    globalThis.reads = 0;
    const wait = new Promise((resolve) => { globalThis.letGo = resolve; });
    handlers.set('presets:read', async (...args) => {
      globalThis.reads++;
      await wait;
      return read(...args);
    });
    globalThis.restore = () => handlers.set('presets:read', read);
  });
  const release = () => app.evaluate(() => { globalThis.restore(); globalThis.letGo(); return globalThis.reads; });

  await t.test('a preset that comes when its track or the work has gone changes nothing', async () => {
    await open('synth');
    await row('Organ').click();
    await saveAs('Late');
    await said('Saved Late');
    await page.reload();
    await start();
    await sizePage(app, page);
    for (const gone of ['track', 'work']) {
      await open('synth');
      await page.waitForFunction(() => document.querySelector('#preset-list [aria-label="Late"]'));
      await page.keyboard.press('F3');
      await page.click('#btn-add-synth');
      await page.keyboard.press('F4');
      await now();
      await hold();
      await row('Late').click();
      await page.waitForFunction(() => window.AudioEditor.state.busy);
      await page.evaluate((what) => {
        const { WaveApp: App, WaveSong } = window;
        if (what === 'work') {
          App.showWork(App.newWork());
        } else {
          App.state.work = { ...App.state.work, song: WaveSong.removeTrack(App.song(), App.at().track), at: null };
        }
        window.song = JSON.stringify(App.song());
      }, gone);
      await release();
      await page.waitForFunction(() => !window.AudioEditor.state.busy);
      assert.equal(await page.evaluate(() => JSON.stringify(window.WaveApp.song()) === window.song), true, gone);
    }
  });

  await t.test('when there is no room for all of a preset\'s sounds, none of them stay', async () => {
    await open('sampler');
    for (const [name, seconds] of [['one.wav', 1], ['two.wav', 2]]) await sound(name, seconds);
    await page.selectOption('#zone-sound', { label: 'one.wav' });
    await pick('#zone-add', { label: 'two.wav' });
    await saveAs('Two sounds');
    await said('Saved Two sounds, with its 2 sounds');
    await page.reload();
    await start();
    await sizePage(app, page);
    await open('sampler');
    const most = await page.evaluate(() => {
      const { WaveSounds, AudioEditor } = window;
      for (let i = 0; i < WaveSounds.MOST - 1; i++) AudioEditor.setDoc([new Float32Array(10).fill(i / 1000)], 44100, 's.wav', { show: false });
      return WaveSounds.MOST;
    });
    const count = () => page.evaluate(() => window.AudioEditor.state.work.sounds.length), before = JSON.stringify(await track());
    assert.equal(await count(), most - 1);
    await page.waitForFunction(() => document.querySelector('#preset-list [aria-label="Two sounds"]'));
    await row('Two sounds').click();
    await said('Could not load Two sounds: there are already');
    assert.deepEqual([await count(), JSON.stringify(await track()) === before], [most - 1, true]);
  });

  await t.test('what does not fit in memory is not even read, and nothing that can be undone is lost', async () => {
    await open('sampler');
    await page.waitForFunction(() => document.querySelector('#preset-list [aria-label="Two sounds"]'));
    const reads = () => app.evaluate(({ ipcMain }) => {
      const handlers = ipcMain._invokeHandlers, read = handlers.get('presets:sound');
      globalThis.soundsRead = 0;
      globalThis.restoreSound = () => handlers.set('presets:sound', read);
      handlers.set('presets:sound', (...args) => { globalThis.soundsRead++; return read(...args); });
    });
    for (const [room, count] of [[0, 1], [1, 2]]) {
      await reads();
      const before = await page.evaluate((n) => {
        // Room for so many sounds more, and no more than that.
        const { WaveSounds, WaveApp: App } = window;
        window.realRoom = WaveSounds.hasRoomFor;
        let first = null;
        WaveSounds.hasRoomFor = (sounds, bytes) => {
          if (first === null) first = bytes;
          return bytes <= n * first;
        };
        window.workBefore = [App.state.work.sounds.length, App.state.work.touched, JSON.stringify(App.song())];
        return JSON.stringify(window.workBefore);
      }, room);
      await row('Two sounds').click();
      await said('Could not load Two sounds: there is no room for more sound in memory');
      const after = await page.evaluate(() => {
        const { WaveSounds, WaveApp: App } = window;
        WaveSounds.hasRoomFor = window.realRoom;
        return JSON.stringify([App.state.work.sounds.length, App.state.work.touched, JSON.stringify(App.song())]);
      });
      assert.deepEqual([after, await app.evaluate(() => { globalThis.restoreSound(); return globalThis.soundsRead; })], [before, count], room + ' sounds fit');
    }
    // Something else than what Wave saves is not given to the browser at all.
    fs.writeFileSync(path.join(saved, 'sampler', 'Two sounds', 'sound-1.wav'), Buffer.from('OggS and so on, which may be huge when it is opened'));
    await row('Two sounds').click();
    await said('Could not load Two sounds: its sound 1 is not one that Wave has saved.');
  });

  await t.test('another Kajiba\'s preset is not replaced without one knowing, and a song cannot choose which one is', async () => {
    await open('synth');
    await row('Organ').click();
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', 'Elsewhere');
    await now();
    const other = path.join(saved, 'synth', 'Elsewhere');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'preset.json'), '{"theirs":true}');
    assert.equal(await page.textContent('#btn-preset-save'), 'Save preset');
    await page.keyboard.press('Enter');
    await said('Could not save the preset: There is already a preset called Elsewhere');
    assert.deepEqual([fs.readFileSync(path.join(other, 'preset.json'), 'utf8'), await page.textContent('#btn-preset-save')], ['{"theirs":true}', 'Replace preset']);
    await page.keyboard.press('Enter');
    await said('Replaced Elsewhere');
    // Also one that came before the menu was opened.
    fs.mkdirSync(path.join(saved, 'synth', 'Before'));
    fs.writeFileSync(path.join(saved, 'synth', 'Before', 'preset.json'), '{"theirs":true}');
    await page.keyboard.press('Alt+r');
    await page.fill('#preset-name', 'Before');
    await page.waitForFunction(() => document.getElementById('btn-preset-save').textContent === 'Replace preset');
    await page.keyboard.press('Escape');

    // A song from someone else says that its track has one of one's own, which it is nothing like.
    await saveAs('My bass');
    await said('Saved My bass');
    await page.reload();
    await start();
    await sizePage(app, page);
    await open('synth');
    await page.waitForFunction(() => document.querySelector('#preset-list [aria-label="My bass"]'));
    const says = (preset) => page.evaluate((id) => window.WaveApp.changeSong('test', (s) => window.WaveSong.changeTrack(s, window.WaveApp.at().track, () => ({ preset: id }))), preset);
    const menu = async () => {
      await page.keyboard.press('Alt+r');
      await page.waitForTimeout(100);
      const out = [await page.inputValue('#preset-name'), await page.textContent('#btn-preset-delete'), await page.isDisabled('#btn-preset-delete')];
      await page.keyboard.press('Escape');
      return out;
    };
    await says('mine:My bass');
    await page.waitForFunction(() => { const el = document.querySelector('#preset-list .chosen small'); return el && el.textContent === 'changed'; });
    assert.deepEqual(await menu(), ['', 'Delete preset', true]);
    // When the track is still as it is, as in a song of one's own, or when it has been loaded here, it is suggested.
    await row('Organ').click();
    await says('mine:My bass');
    await now();
    assert.deepEqual([await chosen(), await menu()], [['My bass', ''], ['My bass', 'Delete My bass', false]]);
    await row('Acid bass').click();
    await row('My bass').click();
    await said('Loaded My bass');
    await grab('#set-voice-filter-cutoff', 0, 20);
    assert.deepEqual([await chosen(), await menu()], [['My bass', 'changed'], ['My bass', 'Delete My bass', false]]);
  });

  await t.test('going past one\'s own with the arrows reads only the one where one stops', async () => {
    await open('synth');
    for (const name of ['zz 1', 'zz 2', 'zz 3']) {
      await saveAs(name);
      await said('Saved ' + name);
    }
    await page.reload();
    await start();
    await sizePage(app, page);
    await open('synth');
    await page.waitForFunction(() => document.querySelector('#preset-list [aria-label="zz 3"]'));
    await hold();
    t.after(() => release().catch(() => {}));
    await row('zz 1').focus();
    for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent.startsWith('zz 3')), true);
    await page.waitForFunction(() => window.AudioEditor.state.busy);
    // One more while it is being read: that one comes after.
    await page.keyboard.press('ArrowUp');
    assert.equal(await release(), 1);
    await said('Loaded zz 2');
    await now();
    assert.deepEqual([await chosen(), await page.evaluate(() => document.activeElement.textContent.startsWith('zz 2'))], [['zz 2', ''], true]);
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

  // Every reader of a track's preset goes through presetIdOf (code review 2026-12-06: the menu said Starter kit, and Load
  // took it for another kit).
  await t.test('a new kit has Starter kit, so loading that is no undo step, and once changed it says so', async () => {
    await open('drums');
    const undo = await undoSteps();
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'Starter kit' });
    assert.equal(await page.getAttribute('#kit-now', 'title'), 'The kit has Starter kit');
    await page.click('#btn-kit-load');
    await said('Starter kit is already loaded');
    assert.deepEqual([await undoSteps(), (await track()).preset], [undo, '']);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { const { WaveApp: App, WaveSong: Song } = window, id = App.track().id, kick = Song.padsOf(App.track())[0]; App.changeSong('test', (s) => Song.changePad(s, id, kick.id, () => ({ volume: kick.volume + 3 }))); });
    await page.keyboard.press('Alt+r');
    assert.equal(await page.getAttribute('#kit-now', 'title'), 'The kit has Starter kit, and has been changed since it was loaded');
    await page.click('#btn-kit-load');
    await said('Loaded Starter kit');
    await steps(undo + 2); // the change, and loading it again
    await page.keyboard.press('Escape');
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

  await t.test('Shape cannot be picked while a preset of one\'s own is being read, and then says it is no shape', async () => {
    await open('sampler');
    await saveAs('Held');
    await said('Saved Held');
    await open('sampler');
    await hold();
    await row('Held').click();
    await page.waitForFunction(() => window.AudioEditor.state.busy);
    // Sound shows it with the next picture (busy, and Shape still on, until then: measured 2026-12-08), and without a
    // graphics card that picture came after Playwright's next look.
    await now();
    assert.equal(await page.isDisabled('#sound-shape'), true);
    await release();
    await said('Loaded Held');
    await now();
    assert.deepEqual([await page.isDisabled('#sound-shape'), await shown(), await chosen()], [false, ['', 'Choose a shape'], ['Held', '']]);
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

'use strict';
// Using the presets in the real app, with a real mouse and real keys: what one does before and after, the sounds that
// come and go with them, and what is on the page meanwhile (UI review 2026-11-29). The settings folder is the test's own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');
const presetPage = require('./preset-page.js');

test('using the presets', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  const saved = path.join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'presets');
  assert.ok(saved.startsWith(fs.realpathSync(require('os').tmpdir())) || saved.startsWith(require('os').tmpdir()), saved);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { pick, now, settled, track, at, pads, undoSteps, sound, open, middle, grab } = soundPage(page);
  const { rows, chosen, row, isThere, focused, status, said, steps, saveAs } = presetPage(page);

  const CUTOFF = '#set-voice-filter-cutoff';
  const cutoff = async () => (await track()).instrument.synth.filter.cutoff;
  const zones = async () => (await track()).instrument.sampler.zones;
  const names = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map((one) => one.name));
  const ids = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map((one) => one.id));
  const isOpen = () => page.evaluate(() => document.getElementById('menu-preset').open);
  const held = () => page.evaluate(() => window.WaveApp.heldKeys().length);
  // As a hand: the button is down for a while.
  const press = async (selector) => {
    const { x, y } = typeof selector === 'string' ? await middle(selector) : selector;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(40);
    await page.mouse.up();
    await now();
  };
  const spaceplays = async (what) => {
    for (const want of [true, false]) {
      await page.keyboard.press('Space');
      await page.waitForFunction((is) => window.WaveApp.isPlaying() === is, want);
      assert.equal(await isOpen(), false, what);
    }
  };

  // ---------- where the keyboard is ----------

  await t.test('when a preset has been saved, deleted or not saved after all, Space plays and the letters are notes', async () => {
    await open('synth');
    await press('#btn-preset-as');
    await page.keyboard.type('While playing');
    await press('#btn-preset-save');
    await said('Saved While playing');
    await spaceplays('the disk and Save');
    await page.keyboard.down('KeyC');
    assert.equal(await held(), 1);
    await page.keyboard.up('KeyC');

    await press('#btn-preset-as');
    await page.keyboard.press('Enter');
    await said('Replaced While playing');
    await spaceplays('the disk and Enter');

    await press('#btn-preset-as');
    await page.keyboard.type('Twice');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await said('Saved Twice');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await status(), 'Saved Twice. It is in every project', 'and not replaced by another Enter');
    await spaceplays('Enter again and again');

    await press('#btn-preset-as');
    await page.keyboard.press('Escape');
    await spaceplays('the disk and Escape');
    await press('#menu-preset > summary');
    await page.keyboard.press('Escape');
    await spaceplays('the menu and Escape');
    await press('#menu-preset > summary');
    await press('#btn-preset-delete');
    await said('Moved Twice');
    await spaceplays('Delete');

    // Alt+R comes back to what one was doing, and a heading one went to with Tab is gone back to.
    await page.focus(CUTOFF);
    await page.keyboard.press('Alt+r');
    assert.equal((await now()).focus, 'preset-name');
    await page.keyboard.press('Escape');
    assert.equal((await now()).focus, CUTOFF.slice(1));
    await spaceplays('Alt+R and Escape');
    await page.evaluate(() => document.activeElement.blur());
    await saveAs('From nowhere');
    await said('Saved From nowhere');
    assert.equal((await now()).focus, 'BODY');
    await spaceplays('Alt+R and Enter');
    await page.focus('#menu-preset > summary');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('menu-preset').open);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.parentElement.id), 'menu-preset');
    // In Edit and Compose a menu is as before. F3 hides the heading that had the keyboard, so nothing has it when Alt+T comes, and
    // Escape leaves it so: Space plays. (Chromium takes the focus away with the next picture. Before it, which only a test is quick
    // enough for, the heading still had it and Escape went to Track's: green here and red on GitHub's slower runner, 2026-12-08.)
    await page.keyboard.press('F3');
    assert.equal((await now()).focus, 'BODY');
    await page.keyboard.press('Alt+t');
    await page.keyboard.press('Escape');
    assert.equal((await now()).focus, 'BODY');
    await spaceplays('F3, Alt+T and Escape');
    // A heading one went to with Tab is gone back to here too.
    await page.focus('#menu-track > summary');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('menu-track').open);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.parentElement.id), 'menu-track');
    await press('#menu-track > summary');
    await page.keyboard.press('Escape');
    assert.equal((await now()).focus, 'grid');
  });

  await t.test('after a click on a preset the arrows go on from it, and Page Up, Space and the letters are as ever', async () => {
    await open('synth');
    await press('.pick[aria-label="Warm pad"]');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await now();
    const all = await rows();
    assert.deepEqual([await chosen(), await focused()], [[all[2], ''], all[2]]);
    const octave = () => page.evaluate(() => window.AudioEditor.state.octave), before = await octave();
    await page.keyboard.press('PageUp');
    assert.equal(await octave(), before + 1);
    await page.keyboard.press('PageDown');
    await spaceplays('in the list');
    await page.keyboard.down('KeyC');
    assert.equal(await held(), 1);
    await page.keyboard.up('KeyC');
    // Other controls let go of the keyboard, and so do the buttons beside a list.
    await grab(CUTOFF, 0, -10);
    assert.equal((await now()).focus, 'BODY');
    await open('drums');
    await press('#pad-list li:nth-child(2) .pick');
    await page.keyboard.press('ArrowDown');
    assert.equal((await at()).key, 2);
    await press('#btn-pad-copy');
    assert.equal((await now()).focus, 'BODY');
  });

  await t.test('after undo, the arrows go on from the preset the track has', async () => {
    await open('synth');
    const all = await rows();
    for (const name of [all[0], all[1]]) {
      await press(`.pick[aria-label="${name}"]`);
      await page.waitForTimeout(600); // each is a step of its own
    }
    await steps(2);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([await chosen(), await focused()], [[all[0], ''], all[0]]);
    await page.keyboard.press('ArrowDown');
    await now();
    assert.deepEqual([await chosen(), await focused()], [[all[1], ''], all[1]]);
  });

  // ---------- searching ----------

  await t.test('Enter in the search box loads the first one, and so does Down, and then it can be played', async () => {
    await open('synth');
    for (const key of ['Enter', 'ArrowDown']) {
      await page.fill('#preset-find', key === 'Enter' ? 'bass' : 'organ');
      await now();
      const [first] = await rows();
      await page.keyboard.press(key);
      await now();
      assert.deepEqual([await chosen(), await focused()], [[first, ''], first], key);
      await page.keyboard.down('KeyC');
      assert.equal(await held(), 1, key);
      await page.keyboard.up('KeyC');
    }
    // Also when one is so fast that the list has not been shown again.
    for (const [words, key, name] of [['acid', 'Enter', 'Acid bass'], ['glass', 'ArrowDown', 'Glass pad']]) {
      await page.evaluate(([text, which]) => {
        const box = document.getElementById('preset-find');
        box.focus();
        box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.dispatchEvent(new KeyboardEvent('keydown', { key: which, code: which, bubbles: true, cancelable: true }));
      }, [words, key]);
      await now();
      assert.deepEqual(await chosen(), [name, ''], key);
    }
    await page.fill('#preset-find', 'zzz');
    await now();
    const before = await undoSteps();
    await page.keyboard.press('Enter');
    assert.deepEqual([await page.textContent('#preset-none'), await page.textContent('#preset-found'), await undoSteps()], ['No preset matches "zzz"', 'No presets', before]);
    for (const [words, text] of [['bass', '3 presets'], ['organ', '1 preset'], ['', '']]) {
      await page.fill('#preset-find', words);
      await now();
      assert.equal(await page.textContent('#preset-found'), text);
    }
  });

  await t.test('a search is not left in another kind of track or in other work, does not hide what one saves, and the chosen row is seen after it', async () => {
    await open('synth');
    const found = () => page.inputValue('#preset-find');
    await page.fill('#preset-find', 'bass');
    await page.keyboard.press('F3');
    await page.click('#btn-add-synth');
    await page.keyboard.press('F4');
    await now();
    assert.equal(await found(), 'bass', 'it is the same list');
    await page.keyboard.press('F3');
    await page.click('#btn-add-sampler');
    await page.keyboard.press('F4');
    await now();
    // (A sampler's list has only recorded instruments and one's own, and here there are none: it says where they come from.)
    assert.deepEqual([await found(), await rows(), await page.isVisible('#preset-none')], ['', [], true]);
    assert.match(await page.textContent('#preset-none'), /^A sampler's presets here are recorded instruments/);
    await open('synth');
    await page.fill('#preset-find', 'bass');
    await open('synth');
    assert.equal(await found(), '');
    await page.fill('#preset-find', 'acid');
    await page.keyboard.press('Enter');
    await saveAs('Growl');
    await said('Saved Growl');
    await now();
    assert.deepEqual([await found(), await chosen()], ['', ['Growl', '']]);
    // Many more than there is room for, and the last one.
    for (let i = 0; i < 9; i++) fs.cpSync(path.join(saved, 'synth', 'Growl'), path.join(saved, 'synth', 'Many ' + i), { recursive: true });
    await page.keyboard.press('Alt+r');
    await isThere('Many 8');
    await page.keyboard.press('Escape');
    await page.fill('#preset-find', 'many 8');
    await page.keyboard.press('Enter');
    await said('Loaded Many 8');
    const seen = () => page.evaluate(() => {
      const list = document.getElementById('preset-list').getBoundingClientRect(), one = document.querySelector('#preset-list .chosen').getBoundingClientRect();
      return one.top >= list.top - 1 && one.bottom <= list.bottom + 1;
    });
    await page.fill('#preset-find', '');
    await now();
    assert.deepEqual([await page.evaluate(() => { const list = document.getElementById('preset-list'); return list.scrollHeight > list.clientHeight; }), await seen()], [true, true]);
    // The rows are as wide as when they all had room.
    const wide = () => page.evaluate(() => document.querySelector('#preset-list .pick').offsetWidth), many = await wide();
    await page.fill('#preset-find', 'bass');
    await now();
    assert.equal(await wide(), many);
  });

  // ---------- the sounds that come with them ----------

  await t.test('going back to a preset finds its sounds again, also an MP3 and what has been changed in Edit', async () => {
    await open('sampler');
    const mp3 = await page.evaluate(async () => {
      const { AudioEditor, WaveApp: App } = window;
      AudioEditor.setDoc([Float32Array.from({ length: 30000 }, (_, i) => 0.6 * Math.sin(i / 15) * Math.exp(-i / 9000))], 44100, 'real.wav');
      const { sr, chs } = await App.decode(new Uint8Array(await AudioEditor.build('mp3').arrayBuffer()));
      const { id } = AudioEditor.setDoc(chs, sr, 'real.mp3');
      const exact = chs[0].every((x) => Math.abs(x * 32768 - Math.round(x * 32768)) < 1e-4 || Math.abs(x * 32767 - Math.round(x * 32767)) < 1e-4);
      return { id, exact };
    });
    assert.equal(mp3.exact, false, 'it has more than 16 bits');
    const louder = await sound('louder.wav');
    await page.evaluate((id) => { const { WaveApp: App } = window; App.setMode('edit'); App.showSound(App.soundById(id)); }, louder);
    await page.click('#btn-normalize');
    await said('Normalize to -1 dB peak done');
    await page.keyboard.press('F4');
    await now();
    const count = (await ids()).length;

    await page.selectOption('#zone-sound', String(mp3.id));
    await pick('#zone-add', String(louder));
    await saveAs('From real');
    await said('Saved From real, with its 2 sounds');
    await grab('#set-voice-volumeEnvelope-attack', 0, -30);
    assert.deepEqual(await chosen(), ['From real', 'changed']);
    await row('From real').click();
    await said('Loaded From real');
    assert.deepEqual([await status(), (await zones()).map((zone) => zone.sound), (await ids()).length], ['Loaded From real', [mp3.id, louder], count]);
    // Nothing has been changed since, so it is no step.
    await now();
    const before = await undoSteps();
    await row('From real').click();
    await said('From real is already loaded');
    assert.equal(await undoSteps(), before);

    // A copy of a sound is the same too, and then the one the track has is the one.
    await page.click('#zone-copy');
    await now();
    const copied = (await zones()).map((zone) => zone.sound);
    assert.ok(copied[(await at()).zone] > louder);
    await row('From real').click();
    await page.waitForFunction(() => /^(Loaded From real|From real is already loaded)$/.test(document.getElementById('status').textContent));
    assert.deepEqual([(await zones()).map((zone) => zone.sound), (await ids()).length], [copied, count + 1]);

    // A kit as well.
    await page.keyboard.press('F3');
    await page.click('#btn-add-drums');
    await page.keyboard.press('F4');
    await now();
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', String(mp3.id));
    await saveAs('Real kit');
    await said('Saved Real kit, with its sound');
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'Hard kit' });
    await page.click('#btn-kit-load');
    await said('Loaded Hard kit');
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'Real kit' });
    await page.click('#btn-kit-load');
    await said('Loaded Real kit');
    assert.deepEqual([await status(), (await pads())[0].clip.sound, (await ids()).length], ['Loaded Real kit', mp3.id, count + 1]);
  });

  // Four samplers of one's own with two sounds each, in a project with one sound.
  const withFour = async () => {
    for (let i = 1; i <= 4; i++) {
      await open('sampler');
      if (fs.existsSync(path.join(saved, 'sampler', 'own ' + i))) continue;
      for (const n of [1, 2]) await page.evaluate(([called, f]) => window.AudioEditor.setDoc([Float32Array.from({ length: 5000 }, (_, k) => 0.5 * Math.sin(k / f))], 44100, called, { show: false }), [`${i}-${n}.wav`, 5 * i + n]);
      await page.selectOption('#zone-sound', { label: i + '-1.wav' });
      await pick('#zone-add', { label: i + '-2.wav' });
      await saveAs('own ' + i);
      await said('Saved own ' + i);
    }
    await open('sampler');
    await sound('mine.wav');
    await isThere('own 4');
  };

  await t.test('listening through one\'s own samplers keeps only the sounds that are played, and undo and redo bring the same ones back', async () => {
    await withFour();
    const seen = [], zonesNow = async () => (await zones()).map((zone) => zone.sound);
    for (let i = 1; i <= 4; i++) {
      if (i === 1) await row('own 1').click();
      else await page.keyboard.press('ArrowDown');
      await said('Loaded own ' + i + ': 2 recordings, in Source. Edit sound there opens one in Edit');
      assert.deepEqual(await names(), ['mine.wav', i + '-1.wav', i + '-2.wav']);
      seen.push(await zonesNow());
    }
    assert.equal(new Set(seen.flat()).size, 8, 'an id is never used again');
    await steps(5); // and the track
    for (const want of [seen[2], seen[1], seen[0], []]) {
      await page.keyboard.press('Control+Z');
      await now();
      assert.deepEqual([await zonesNow(), (await ids()).slice(1), await page.textContent('#sound-silent')], [want, want, want.length ? '' : 'It has no sound yet']);
    }
    for (const want of seen) {
      await page.keyboard.press('Control+Y');
      await now();
      assert.deepEqual([await zonesNow(), (await ids()).slice(1), await page.textContent('#sound-silent')], [want, want, '']);
    }
    // Loading one again uses the same sounds.
    await row('own 2').click();
    await said('Loaded own 2');
    assert.deepEqual([await zonesNow(), (await ids()).slice(1)], [seen[1], seen[1]]);
    // And it is heard.
    await page.keyboard.down('KeyC');
    await page.waitForFunction(() => { const m = /scaleX\(([\d.]+)\)/.exec([...document.querySelectorAll('.meter i')].find((el) => el.checkVisibility()).style.transform); return m && Number(m[1]) > 0.05; });
    await page.keyboard.up('KeyC');
  });

  await t.test('such a sound stays when another track plays it and when it is looked at in Edit, and not because the project has it', async () => {
    await withFour();
    await row('own 1').click();
    await said('Loaded own 1');
    const [first, second] = (await zones()).map((zone) => zone.sound);
    // Another track plays the first one.
    const sampler = (await track()).id;
    await page.keyboard.press('F3');
    await page.click('#btn-add-sampler');
    await page.keyboard.press('F4');
    await now();
    await page.selectOption('#zone-sound', String(first));
    await page.evaluate((id) => window.WaveApp.visit({ track: id }), sampler);
    await now();
    await row('own 2').click();
    await said('Loaded own 2');
    assert.deepEqual(await names(), ['mine.wav', '1-1.wav', '2-1.wav', '2-2.wav']);
    // One of them is looked at. (Going to Edit shows the sound that was shown there, which is one's own.)
    await page.click('#zone-edit');
    assert.equal((await now()).mode, 'edit');
    const looked = await page.evaluate(() => window.AudioEditor.state.work.shown.name);
    await page.keyboard.press('F4');
    await now();
    await row('own 3').click();
    await said('Loaded own 3');
    assert.deepEqual((await names()).sort(), ['1-1.wav', '3-1.wav', '3-2.wav', looked, 'mine.wav'].sort());
    assert.deepEqual(await page.$$eval('#tabs .sound-tab [role="tab"]', (all) => all.map((one) => one.textContent)), ['mine.wav', looked], 'only Edit sound gave one a tab');
    // Saving does not keep one with no tab: it is in the project as long as the song plays it (John, 2026-12-06: "Ja, samma regel").
    // (Saving is tested in project.e2e and tabs.e2e; this is what it does to a sound.)
    await page.evaluate(() => { for (const one of window.AudioEditor.state.work.sounds) if (one.name === '3-1.wav') one.stored = { project: 'x', doc: one.doc, edit: null }; });
    await row('own 4').click();
    await said('Loaded own 4');
    assert.deepEqual((await names()).sort(), ['1-1.wav', '4-1.wav', '4-2.wav', looked, 'mine.wav'].sort());
    assert.equal((await ids()).includes(second), false);
  });

  await t.test('when it was the only sound, Edit shows none when it goes, and it comes back with a name of its own', async () => {
    await withFour();
    await open('sampler');
    assert.deepEqual(await ids(), []);
    await row('own 1').click();
    await said('Loaded own 1');
    const before = await ids();
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([await ids(), await page.evaluate(() => [window.AudioEditor.state.doc, document.getElementById('file-name').textContent])], [[], [null, 'No sound open']]);
    await sound('1-1.wav');
    await page.keyboard.press('Control+Y');
    await now();
    assert.deepEqual([await names(), (await ids()).slice(1)], [['1-1.wav', '1-1_2.wav', '1-2.wav'].sort(), before].map((list, i) => (i ? list : ['1-1.wav', '1-1_2.wav', '1-2.wav'])));
    assert.equal((await zones())[0].sound, before[0]);
  });

  // ---------- deleting ----------

  await t.test('any of one\'s own can be deleted without loading it, with the bin or with Delete, and the track stays as it is', async () => {
    await open('synth');
    await row('Wind').click();
    await steps(1); // a click is an undo step when it has been still for a while (keepSoon), so it is not counted in the middle
    for (const name of ['bin me', 'key me', 'keep me']) fs.cpSync(path.join(saved, 'synth', 'Growl'), path.join(saved, 'synth', name), { recursive: true });
    await page.keyboard.press('Alt+r');
    await isThere('keep me');
    await page.keyboard.press('Escape');
    const before = [JSON.stringify(await track()), await undoSteps()], there = (name) => fs.existsSync(path.join(saved, 'synth', name));
    const bin = (name) => page.locator(`#preset-list li:has([aria-label="${name}"]) .bin`);
    assert.equal(await bin('Organ').count(), 0, 'not Wave\'s own');
    assert.equal(await bin('bin me').evaluate((el) => getComputedStyle(el).opacity), '0');
    await row('bin me').scrollIntoViewIfNeeded();
    const place = () => row('bin me').evaluate((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; }), still = await place();
    await row('bin me').hover();
    assert.deepEqual([await bin('bin me').evaluate((el) => getComputedStyle(el).opacity), await place()], ['1', still]);
    await bin('bin me').click();
    await said('Moved bin me to the Recycle Bin');
    await now();
    assert.deepEqual([there('bin me'), (await rows()).includes('bin me')], [false, false]);

    await row('key me').focus();
    assert.equal(await bin('key me').evaluate((el) => getComputedStyle(el).opacity), '1');
    await page.keyboard.down('Delete');
    await page.keyboard.down('Delete'); // it repeats
    await page.keyboard.down('Delete');
    await said('Moved key me to the Recycle Bin');
    await page.keyboard.down('Delete');
    await page.keyboard.up('Delete');
    await now();
    assert.deepEqual([there('key me'), there('keep me'), (await focused()) !== ''], [false, true, true], 'only that one, and one can go on from there');
    await row('Organ').focus();
    await page.keyboard.press('Delete');
    await now();
    assert.deepEqual([[JSON.stringify(await track()), await undoSteps()], (await rows()).includes('Organ')], [before, true]);
  });

  // ---------- what is said ----------

  await t.test('a name that is wrong is marked until one types or leaves, and what is wrong is said', async () => {
    await open('synth');
    const wrong = async () => [await page.getAttribute('#preset-name', 'aria-invalid'), await status()];
    for (const [typed, text] of [['', 'Type a name for the preset first.'], ['   ', 'Type a name for the preset first.'], ['...', 'A name needs a letter or a digit.']]) {
      await saveAs(typed);
      assert.deepEqual([await wrong(), (await now()).focus], [['true', text], 'preset-name']);
      if (typed === '') assert.match(await page.evaluate(() => getComputedStyle(document.getElementById('preset-name')).boxShadow), /255, 143, 143/);
      await page.keyboard.type('a');
      assert.deepEqual(await wrong(), [null, 'Ready']);
      await page.keyboard.press('Escape');
    }
    await saveAs('');
    await page.keyboard.press('Escape');
    await now();
    assert.deepEqual(await wrong(), [null, 'Ready']);
  });

  await t.test('the Preset menu says which kit there is, and whether it has been changed', async () => {
    await open('drums');
    const says = async () => {
      await page.keyboard.press('Alt+r');
      const out = await page.evaluate(() => [...document.getElementById('kit-now').children].map((el) => el.textContent).join(''));
      await page.keyboard.press('Escape');
      return out;
    };
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'Hard kit' });
    await page.click('#btn-kit-load');
    await said('Loaded Hard kit');
    assert.equal(await says(), 'Now: Hard kit');
    await grab('#set-pad-drive', 0, -30);
    assert.equal(await says(), 'Now: Hard kit, changed');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => window.WaveSong.changeTrack(s, window.WaveApp.at().track, () => ({ preset: 'mine:not here' }))));
    assert.equal(await says(), 'Now: no preset');
  });

  await t.test('names of any length stay in the menus, nothing moves there, and all of a name is said', async () => {
    const long = 'W'.repeat(56) + '_042';
    const sizes = () => page.evaluate(() => {
      const panel = document.querySelector('#menu-preset .menu-panel'), { right, height } = panel.getBoundingClientRect(), load = document.getElementById('btn-kit-load').getBoundingClientRect();
      const out = [...panel.querySelectorAll('*')].filter((el) => el.checkVisibility() && !el.closest('select > *') && el.getBoundingClientRect().right > right + 1);
      return { height, load: [load.x, load.y], out: out.map((el) => el.id || el.className || el.textContent) };
    });
    for (const kind of ['drums', 'synth']) {
      await open(kind);
      await page.keyboard.press('Alt+r');
      await now();
      const before = await sizes();
      assert.deepEqual(before.out, []);
      await page.keyboard.press('Escape');
      for (const name of ['M'.repeat(24), long]) {
        await saveAs(name);
        await said('Saved ' + name.slice(0, 20));
        await page.keyboard.press('Alt+r');
        if (kind === 'drums') await page.selectOption('#kit-preset', { label: name });
        await now();
        const s = await sizes();
        assert.deepEqual([s.out, s.load, s.height], [[], before.load, before.height], kind + ' ' + name.length);
        assert.deepEqual([await page.getAttribute('#btn-preset-delete', 'aria-label'), (await page.getAttribute('#btn-preset-delete', 'title')).startsWith('Move ' + name + ' to')], ['Delete ' + name, true]);
        assert.ok(await page.evaluate(() => { const at = (el) => { const { top, height } = el.getBoundingClientRect(); return top + height / 2; }, el = document.getElementById('btn-preset-delete'); return Math.abs(at(el) - at(el.firstElementChild)) < 2; }), 'in the middle of the button');
        if (kind === 'drums') assert.ok((await page.getAttribute('#kit-preset', 'title')).startsWith(name + '. '));
        await page.keyboard.press('Escape');
      }
    }
  });

  await t.test('the list says its groups, and which presets are one\'s own', async () => {
    await open('synth');
    await row('Organ').click();
    await saveAs('Organ');
    await said('Saved Organ');
    await grab(CUTOFF, 0, -10);
    const said1 = await page.evaluate(() => [...document.querySelectorAll('#preset-list .pick')].filter((el) => el.textContent.startsWith('Organ')).map((el) => [el.getAttribute('aria-label'), document.getElementById(el.getAttribute('aria-describedby')).textContent]));
    assert.equal(said1.length, 2);
    assert.deepEqual(said1[1], ['Organ, your own, changed', 'Mine']);
    assert.equal(said1[0][0], 'Organ');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('preset-list').getAttribute('aria-label'), document.getElementById('preset-found').getAttribute('role'),
      new Set([...document.querySelectorAll('.preset-group')].map((el) => el.id)).size === document.querySelectorAll('.preset-group').length]), ['Presets', 'status', true]);
  });

  // ---------- turning something at the same time ----------

  await t.test('a knob, a slider or a handle that is held does not go on into the next preset', async () => {
    for (const what of [CUTOFF, '#set-voice-noise', '.card .handle >> nth=0']) {
      await open('synth');
      const all = await rows();
      await row(all[0]).focus();
      const { x, y } = await middle(what);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 5, y - 5);
      await page.evaluate(() => document.querySelector('#preset-list .pick').focus());
      await page.keyboard.press('ArrowDown');
      await now();
      const loaded = JSON.stringify((await track()).instrument);
      for (let i = 1; i <= 3; i++) await page.mouse.move(x + 5 + 4 * i, y - 5 - 4 * i);
      await page.mouse.up();
      await now();
      assert.deepEqual([JSON.stringify((await track()).instrument) === loaded, await chosen()], [true, [all[1], '']], what);
    }
  });

  await t.test('what comes back to what it was is no undo step', async () => {
    await open('synth');
    const before = await page.evaluate(() => { window.song = window.WaveApp.song(); return JSON.stringify(window.song); });
    const noise = await middle('#set-voice-noise');
    // A double-click by hand, on a slider that is where it usually is: the first click moves it.
    for (let i = 0; i < 2; i++) {
      await press(noise);
      await page.waitForTimeout(100);
    }
    assert.equal((await track()).instrument.synth.noise > 0.01, true, 'two clicks that far apart are two clicks');
    await page.mouse.dblclick(noise.x, noise.y);
    await page.waitForTimeout(700);
    await now();
    assert.deepEqual([JSON.stringify(await page.evaluate(() => window.WaveApp.song())) === before, await page.evaluate(() => window.WaveApp.song() === window.song), await undoSteps()], [true, true, 0]);
    // Away and back with the wheel.
    const { x, y } = await middle(CUTOFF);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 100);
    await now();
    assert.notEqual(await cutoff(), 8000);
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(700);
    assert.equal(await undoSteps(), (await cutoff()) === 8000 ? 0 : 1);
    // And presets: to another one and back.
    await open('synth');
    await row('Warm pad').click();
    await steps(1);
    await row('Wind').click();
    await row('Warm pad').click();
    await page.waitForTimeout(700);
    assert.equal(await undoSteps(), 1);
  });

  // ---------- typed values ----------

  await t.test('a time with no unit is never what the old value happened to be in', async () => {
    const ATTACK = '#set-voice-volumeEnvelope-attack', attack = async () => (await track()).instrument.synth.volumeEnvelope.attack;
    const type = async (text) => {
      await page.focus(ATTACK);
      await page.keyboard.press('Enter');
      await page.fill('#typed-value', text);
      await page.keyboard.press('Enter');
      return attack();
    };
    await open('synth');
    for (const old of ['5 ms', '50 ms', '2 s']) {
      for (const [text, value] of [['0.3', 0.3], ['70', 0.07], ['0.5 ms', 0.0005], ['5 s', 5]]) {
        await type(old);
        assert.equal(await type(text), value, text + ' after ' + old);
      }
      await type(old);
      const before = await attack();
      assert.equal(await type('5'), before);
      assert.deepEqual([await status(), await page.isVisible('#typed-value'), await page.getAttribute('#typed-value', 'aria-invalid')], ['Attack: type 5 s or 5 ms.', true, 'true']);
      await page.keyboard.type(' ms');
      await page.keyboard.press('Enter');
      assert.equal(await page.isVisible('#typed-value'), false);
    }
    // The laser in the help.
    await open('drums');
    await page.click('#set-pad-drop-time > span');
    await page.fill('#typed-value', '0.3');
    await page.keyboard.press('Enter');
    assert.equal((await pads())[0].drop.time, 0.3);
  });

  await t.test('Tab in a typed value goes to the control after it, or with Shift to the one before', async () => {
    await open('synth');
    // What Tab stops at, in order, as the page itself has it.
    const order = await page.evaluate(async () => [...document.querySelectorAll('#cards [tabindex="0"], #cards input, #cards select, #cards button')].filter((el) => el.id !== 'typed-value' && el.checkVisibility() && el.tabIndex === 0 && !el.disabled && !el.closest('[inert]')).map((el) => el.id));
    const sliders = await page.evaluate(() => [...document.querySelectorAll('#cards [role=slider], #cards input[type=range]')].filter((el) => el.checkVisibility() && !el.disabled).map((el) => el.id));
    for (const id of [sliders[0], sliders[Math.floor(sliders.length / 2)], sliders[sliders.length - 1]]) {
      for (const [keys, by] of [['Tab', 1], ['Shift+Tab', -1]]) {
        await page.focus('#' + id);
        await page.keyboard.press(keys);
        const native = await page.evaluate(() => document.activeElement.outerHTML.slice(0, 80));
        await page.focus('#' + id);
        await page.keyboard.press('Enter');
        await page.keyboard.press(keys);
        assert.equal(await page.evaluate(() => document.activeElement.outerHTML.slice(0, 80)), native, `${keys} from ${id} (${order.indexOf(id) + by})`);
        assert.equal(await page.isVisible('#typed-value'), false);
      }
    }
    // The value is used. One that cannot be used stays, to be put right. (settled(): the click lets go of the keyboard
    // after a timeout, app.js; on GitHub's runner that came after Tab, and took it from the next knob.)
    await page.click(CUTOFF + ' > span');
    await settled();
    await page.fill('#typed-value', '950');
    await page.keyboard.press('Tab');
    assert.deepEqual([await cutoff(), (await now()).focus], [950, 'set-voice-filter-resonance']);
    await page.click(CUTOFF + ' > span');
    await settled();
    await page.fill('#typed-value', 'x');
    await page.keyboard.press('Tab');
    assert.deepEqual([await cutoff(), (await now()).focus], [950, 'typed-value']);
    await page.keyboard.press('Escape');
  });

  await t.test('a knob\'s name is 24 px high to click, with nothing else there', async () => {
    for (const kind of ['synth', 'sampler', 'drums']) {
      await open(kind);
      const small = await page.evaluate(() => [...document.querySelectorAll('#cards .knob > span')].filter((el) => el.checkVisibility() && !el.closest('[inert]')).filter((el) => {
        const { left, width, bottom } = el.getBoundingClientRect(), x = left + width / 2;
        for (let y = bottom - 1; y > bottom - 24; y--) if (document.elementFromPoint(x, y) !== el) return true;
        return false;
      }).map((el) => el.parentElement.id));
      assert.deepEqual(small, [], kind);
    }
  });

  // ---------- the drums ----------

  await t.test('a drum\'s name and its sound\'s are never over each other', async () => {
    await open('drums');
    const id = await sound('snare_dry_02.wav');
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', String(id));
    for (const name of ['Kick', 'Snare with a room', 'Snare, hard and dry', 'Snare from the old tape', 'wan2_1-i2v-480p_' + 'a'.repeat(60) + '_042']) {
      await page.fill('#pad-name', name);
      await page.keyboard.press('Enter');
      await now();
      const gap = await page.evaluate(() => {
        const [, called, from] = document.querySelector('#pad-list .chosen .pick').children, seen = (el) => [...el.children].map((part) => part.getBoundingClientRect()).filter((box) => box.width);
        const ends = seen(called).map((box) => box.right), box = from.getBoundingClientRect();
        // What is outside its box is not drawn.
        return { gap: Math.max(...seen(from).map((one) => Math.max(one.left, box.left)).sort((a, b) => a - b).slice(0, 1)) - Math.min(Math.max(...ends), called.getBoundingClientRect().right), hides: getComputedStyle(from).overflow, nameEnds: Math.max(...ends) - called.getBoundingClientRect().right, last: from.lastElementChild.getBoundingClientRect().left - box.left };
      });
      assert.ok(gap.gap >= 4 && gap.hides === 'hidden' && gap.nameEnds < 1 && gap.last >= -1, name + ': ' + JSON.stringify(gap));
    }
  });

  await t.test('the tiles are as wide with eleven drums as with ten, and the starter kit\'s names are whole', async () => {
    await open('drums');
    const tiles = () => page.evaluate(() => [...document.querySelectorAll('.tile')].map((el) => ({ width: Math.round(el.getBoundingClientRect().width), whole: [...el.querySelector('.cut').children].every((part) => part.scrollWidth <= part.clientWidth), name: el.querySelector('.cut').getAttribute('aria-label') })));
    let before = null;
    for (let count = (await pads()).length; count <= 20; count++) {
      const all = await tiles();
      assert.equal(all.length, count);
      assert.equal(new Set(all.map((one) => one.width)).size, 1);
      if (before) assert.equal(all[0].width, before, count + ' drums');
      before = all[0].width;
      if (count <= 12) assert.deepEqual(all.filter((one) => !one.whole && !/\d/.test(one.name)).map((one) => one.name), [], count + ' drums');
      await page.click('#btn-pad-add');
      await now();
    }
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

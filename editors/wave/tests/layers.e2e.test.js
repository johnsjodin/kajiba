'use strict';
// A sampler's layers in Sound, in the real app: the row of buttons above its sounds, Add layer, Delete layer and Up to, the
// strength the piano plays, and SFZ instruments with layers; then a drum's, which have one sound each. The rules are tested in
// layers.test.js, drum-layers.test.js and the readers' tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const { makeWav } = require('./wavs.js');
const soundPage = require('./sound-page.js');
const presetPage = require('./preset-page.js');

test('a sampler\'s layers in Sound', async (t) => {
  // A snare with a soft and a hard recording, and an instrument with five layers that each play their own on every key: more than
  // a sampler has room for.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-layers-'));
  const tone = (level) => makeWav({ chs: [Float32Array.from({ length: 4410 }, (_, i) => level * Math.sin(i / 7))] });
  for (const [name, level] of [['soft', 0.2], ['hard', 0.8], ['0', 0.3], ['1', 0.4], ['2', 0.5], ['3', 0.6], ['4', 0.7]]) fs.writeFileSync(path.join(folder, name + '.wav'), tone(level));
  fs.writeFileSync(path.join(folder, 'Snare.sfz'), '<region> sample=soft.wav lovel=0 hivel=63 key=60\n<region> sample=hard.wav lovel=64 hivel=127 key=60\n');
  const tops = [20, 40, 60, 80, 127];
  fs.writeFileSync(path.join(folder, 'Five.sfz'), tops.map((top, i) => `<region> sample=${i}.wav pitch_keytrack=0 lovel=${i ? tops[i - 1] + 1 : 0} hivel=${top}`).join('\n'));
  const { app, page, errors } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await sizePage(app, page);
  const { now, track, at, sound, open } = soundPage(page), { row, said } = presetPage(page);

  // The buttons, the pressed one with a star; the names of the sounds shown; each layer as [to, its sounds' names]. What is on the page
  // is read once it has been drawn (a change is drawn with the next picture).
  const drawn = async (fn, given) => { await now(); return page.evaluate(fn, given); };
  const buttons = () => drawn(() => [...document.querySelectorAll('#instrument .layer')].map((el) => (el.getAttribute('aria-pressed') === 'true' ? '*' : '') + el.textContent));
  const shown = () => drawn(() => [...document.querySelectorAll('#instrument .zone')].map((el) => el.children[0].textContent));
  const layers = () => page.evaluate(() => {
    const { WaveApp: App, WaveParts } = window, name = (id) => (App.soundById(id) || { name: '?' }).name;
    return WaveParts.layersOf(App.track()).map(({ to, zones }) => [to, zones.map(({ sound: id }) => name(id))]);
  });
  const upTo = () => drawn(() => { const list = document.getElementById('layer-to'); return [list.value, list.disabled]; });
  const titleOf = (name) => drawn((called) => [...document.querySelectorAll('#instrument .layer')].find((el) => el.textContent === called).title, name);
  // The hover texts of Up to and Delete layer, which say why one is off.
  const why = () => drawn(() => [document.getElementById('layer-to').closest('label').title, document.getElementById('layer-remove').title]);
  const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.textContent);
  const pick = async (id) => { await page.selectOption('#zone-sound', String(id)); await now(); };

  await t.test('a new sampler has one layer, for every strength, which cannot be deleted', async () => {
    await open('sampler');
    assert.deepEqual(await buttons(), ['*Every strength']);
    assert.deepEqual(await upTo(), ['100', true]);
    assert.ok(await page.isDisabled('#layer-remove'));
    assert.ok(await page.isEnabled('#layer-add'));
    assert.deepEqual(await why(), ['The one layer goes up to 100 %. Add layer splits it by strength', 'A sampler has at least one layer']);
  });

  await t.test('Add layer splits the chosen one, and the new one, for harder notes, has the same sounds to start with', async () => {
    const soft = await sound('Soft snare.wav'), hard = await sound('Hard snare.wav');
    await pick(soft);
    await page.click('#layer-add');
    const s = await now();
    assert.equal(s.status, 'Added a layer for notes from 50 to 100 % strength. Choose its sounds');
    assert.deepEqual(await buttons(), ['Soft', '*Hard']);
    assert.deepEqual([s.at.layer, await shown(), await upTo()], [1, ['Soft snare.wav'], ['100', true]]);
    // What is chosen for it is its own.
    await pick(hard);
    assert.deepEqual(await layers(), [[0.5, ['Soft snare.wav']], [1, ['Hard snare.wav']]]);
    assert.deepEqual(await shown(), ['Hard snare.wav']);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    assert.deepEqual([await buttons(), (await now()).at.layer], [['*Every strength'], 0], 'undo takes it back');
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+y');
    assert.deepEqual([await buttons(), (await now()).at.layer, await layers()], [['Soft', '*Hard'], 1, [[0.5, ['Soft snare.wav']], [1, ['Hard snare.wav']]]]);
  });

  await t.test('a layer button shows its sounds, and the arrows go between them', async () => {
    await page.click('#instrument .layer >> text=Soft');
    await now();
    assert.deepEqual([await buttons(), (await at()).layer, await shown(), await upTo()], [['*Soft', 'Hard'], 0, ['Soft snare.wav'], ['50', false]]);
    assert.equal(await titleOf('Soft'), 'Soft: notes from 0 to 50 % strength play its sounds');
    assert.deepEqual(await why(), ['The strongest a note can be and still play this layer. A stronger note plays the layer above', 'Delete the chosen layer. The layer above takes its strengths']);
    await page.focus('#instrument .layer:has-text("Soft")'); // (the button, not the name in it)
    await page.keyboard.press('ArrowRight');
    await now();
    assert.deepEqual([await buttons(), await shown(), await focused()], [['Soft', '*Hard'], ['Hard snare.wav'], 'Hard']);
    // The hardest always goes up to 100 %, and its hover text says so.
    assert.deepEqual([await upTo(), await why()], [['100', true], ['The hardest layer always goes up to 100 %. Choose the layer below to change where this one starts', 'Delete the chosen layer. The layer below takes its strengths']]);
    await page.keyboard.press('ArrowLeft');
    assert.equal((await at()).layer, 0);
  });

  await t.test('Up to moves where the chosen layer ends, and the one above follows; it offers only what leaves each 1 %', async () => {
    // A change is kept as its own undo step once nothing has changed for a while (App.keepSoon).
    const steps = () => page.evaluate(() => window.AudioEditor.state.work.songHistory.undo.length);
    const kept = async (want) => {
      await page.waitForFunction((n) => window.AudioEditor.state.work.songHistory.undo.length >= n, want);
      await page.waitForTimeout(700); // longer than the wait before a change is kept: no more come
      assert.equal(await steps(), want);
    };
    const before = await steps();
    await page.selectOption('#layer-to', '60');
    await kept(before + 1);
    let s = await now();
    assert.deepEqual([(await layers()).map(([to]) => to), s.status], [[0.6, 1], 'Soft plays notes from 0 to 60 % now, and Hard from 60 to 100 %']);
    assert.equal(await titleOf('Hard'), 'Hard: notes from 60 to 100 % strength play its sounds');
    const offered = await drawn(() => [...document.getElementById('layer-to').options].filter((one) => !one.disabled).map((one) => Number(one.value)));
    assert.deepEqual([offered[0], offered.at(-1), offered.length], [1, 99, 99]);
    // Its arrows are one undo step.
    await page.focus('#layer-to');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await kept(before + 2);
    s = await now();
    assert.deepEqual([(await layers()).map(([to]) => to), s.status, await upTo()], [[0.63, 1], 'Soft plays notes from 0 to 63 % now, and Hard from 63 to 100 %', ['63', false]]);
    await page.keyboard.press('Control+z');
    assert.deepEqual([(await layers()).map(([to]) => to), await upTo()], [[0.6, 1], ['60', false]]);
  });

  // The keys and strengths the letters play: [[key, strength]]. The engine is listened to once, however many tests use it.
  const play = async (code = 'KeyZ') => {
    await page.evaluate(() => {
      const { live } = window.WaveApp;
      window.played = [];
      if (live.noteOn.heard) return;
      const real = live.noteOn.bind(live);
      live.noteOn = Object.assign((track, id, key, strength) => { window.played.push([key, strength]); return real(track, id, key, strength); }, { heard: true });
    });
    await page.keyboard.down(code);
    await page.waitForFunction(() => window.played.length);
    await page.keyboard.up(code);
    return page.evaluate(() => window.played.splice(0));
  };

  await t.test('the piano plays as hard as the chosen layer goes, and a usual note where that plays it', async () => {
    await page.click('#instrument .layer >> text=Soft'); // (not in Up to, where Z would choose)
    assert.equal((await at()).layer, 0);
    assert.deepEqual(await play(), [[60, 0.6]], 'Soft goes up to 60 %');
    await page.click('#instrument .layer >> text=Hard');
    assert.deepEqual(await play(), [[60, 0.8]], 'a usual note plays Hard');
    // Elsewhere it is a usual note, whichever layer Sound shows.
    await page.click('#instrument .layer >> text=Soft');
    await page.keyboard.press('F3');
    await now();
    assert.deepEqual(await play(), [[60, 0.8]], 'in Compose');
    await page.keyboard.press('F4');
    await now();
  });

  await t.test('Delete layer gives its strengths to the one beside it, and its sounds stay in the project', async () => {
    await page.click('#instrument .layer >> text=Soft');
    await page.focus('#layer-remove');
    await page.keyboard.press('Enter');
    const s = await now();
    assert.deepEqual([s.status, await buttons(), s.at.layer, await layers()], ['Deleted Soft. The layer above plays its strengths now, and its sounds are still in the project', ['*Every strength'], 0, [[1, ['Hard snare.wav']]]]);
    assert.ok(await page.evaluate(() => window.AudioEditor.state.work.sounds.some(({ name }) => name === 'Soft snare.wav')));
    assert.ok(await page.isDisabled('#layer-remove'));
    assert.equal(await focused(), 'Every strength', 'the keyboard goes to the chosen layer when the button turns itself off');
  });

  await t.test('many layers roll sideways, the chosen one is seen, and nothing is too large for its place', async () => {
    // Each splits the newest, for the hardest notes, until it has too little strength to split: a layer has whole percents.
    const said1 = [];
    for (let i = 0; i < 7; i++) {
      await page.click('#layer-add');
      said1.push((await now()).status);
    }
    assert.deepEqual(said1, [...[50, 75, 88, 94, 97, 99].map((from) => 'Added a layer for notes from ' + from + ' to 100 % strength. Choose its sounds'),
      'Add layer failed: the chosen layer goes from 99 to 100 %, too little to split. Choose a wider one, or make it wider with Up to']);
    const names = await buttons();
    assert.deepEqual([names.length, names[0], names[6]], [7, '50 %', '*100 %']);
    // The chosen one is seen, every button wholly or not at all (a cut "100 %" would read as another number), and the end that has
    // more beyond it fades.
    const seen = () => drawn(() => {
      const list = document.querySelector('#instrument .layers'), box = list.getBoundingClientRect(), one = list.querySelector('.chosen').getBoundingClientRect();
      const whole = [...list.children].every((el) => { const b = el.getBoundingClientRect(); return b.right <= box.left + 1 || b.left >= box.right - 1 || (b.left >= box.left - 1 && b.right <= box.right + 1); });
      return { rolls: list.scrollWidth > list.clientWidth, inside: one.left >= box.left - 1 && one.right <= box.right + 1, whole, more: ['more-left', 'more-right'].filter((end) => list.classList.contains(end)) };
    });
    assert.deepEqual(await seen(), { rolls: true, inside: true, whole: true, more: ['more-left'] });
    await page.click('#instrument .layer >> nth=0');
    assert.deepEqual(await seen(), { rolls: true, inside: true, whole: true, more: ['more-right'] });
    // The wheel rolls the row, and it stops at a whole button.
    const box = await page.locator('#instrument .layers').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => { const list = document.querySelector('#instrument .layers'); return list.scrollLeft > 0 && list.classList.contains('more-left'); });
    await page.waitForFunction(() => {
      const list = document.querySelector('#instrument .layers'), left = list.getBoundingClientRect().left;
      return [...list.children].some((el) => Math.abs(el.getBoundingClientRect().left - left) < 1);
    });
    assert.deepEqual((await seen()).more, ['more-left', 'more-right']);
    await page.focus('#instrument .layer >> nth=0');
    await page.keyboard.press('End');
    await now();
    assert.deepEqual([(await at()).layer, await seen()], [6, { rolls: true, inside: true, whole: true, more: ['more-left'] }]);
    // An undo that takes away the button the keyboard is on gives it to the chosen one, and so does a redo that brings one back.
    await page.keyboard.press('Control+z');
    assert.deepEqual([await buttons(), await focused()], [['50 %', '75 %', '88 %', '94 %', '97 %', '*100 %'], '100 %']);
    await page.keyboard.press('Control+y');
    assert.deepEqual([(await buttons()).length, (await at()).layer, await focused(), await page.evaluate(() => document.activeElement.getAttribute('aria-pressed'))], [7, 6, '100 %', 'true']);
    const tooLarge = await page.evaluate(() => [...document.querySelectorAll('#instrument, #cards, .band, .card, .card-body, .card-body > *, .layer-row > *')]
      .filter((el) => el.checkVisibility() && !el.matches('.zones, .wave-box, .layers') && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && !(el instanceof SVGElement) && getComputedStyle(el).display !== 'inline')
      .map((el) => `${el.id || el.className}: ${el.scrollWidth} x ${el.scrollHeight} in ${el.clientWidth} x ${el.clientHeight}`));
    assert.deepEqual(tooLarge, []);
    // The softest deleted until three are left, the row does not roll, and no end fades: it has nothing more beyond it.
    await page.click('#instrument .layer >> nth=0');
    for (let i = 0; i < 4; i++) await page.click('#layer-remove');
    assert.deepEqual([await buttons(), await seen()], [['*Soft', 'Medium', 'Hard'], { rolls: false, inside: true, whole: true, more: [] }]);
  });

  await t.test('an SFZ instrument keeps its layers, and Sound shows the one a usual note plays', async () => {
    await open('sampler');
    await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, folder);
    await page.keyboard.press('Alt+r');
    await page.click('#btn-sfz-open');
    await said('kajiba-layers-');
    await row('Snare').click();
    await said('Loaded Snare: 2 recordings, in Source. Edit sound there opens one in Edit');
    await now();
    assert.deepEqual([await buttons(), await shown(), await layers()], [['Soft', '*Hard'], ['hard.wav'], [[0.51, ['soft.wav']], [1, ['hard.wav']]]]);
  });

  await t.test('the recordings that came with it go when nothing else plays them, and it says so', async () => {
    // They have no tab: a song keeps them only as long as it plays them.
    const has = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name }) => name).filter((name) => /^(soft|hard)\.wav$/.test(name)).sort());
    await page.click('#instrument .layer >> text=Soft');
    await page.click('#layer-remove');
    let s = await now();
    assert.deepEqual([s.status, await has()], ['Deleted Soft, and the recording in it that nothing else played. Undo brings it back (Ctrl+Z)', ['hard.wav']]);
    await page.keyboard.press('Control+z');
    assert.deepEqual([await buttons(), await has()], [['*Soft', 'Hard'], ['hard.wav', 'soft.wav']]);
    // Remove from the sampler likewise; the last one gone, the keyboard goes to the sound list.
    await page.click('#instrument .layer >> text=Hard');
    await page.focus('#zone-remove');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([s.status, await has(), await focused()], ['Took hard.wav out of the sampler, and out of the project, as nothing else played it. Undo brings it back (Ctrl+Z)', ['soft.wav'], 'zone-sound']);
    await page.keyboard.press('Control+z');
    assert.deepEqual([await shown(), await has()], [['hard.wav'], ['hard.wav', 'soft.wav']]);
  });

  await t.test('one with more than a sampler has room for leaves out a layer, and says which', async () => {
    await row('Five').click();
    await page.waitForFunction(() => /^(Loaded|Could not load) Five/.test(document.getElementById('status').textContent), null, { timeout: 20000 });
    assert.equal((await now()).status, 'Loaded Five: 4 recordings, in Source. Edit sound there opens one in Edit. A sampler has room for 512 sounds, so its softest layer was left out');
    assert.deepEqual((await layers()).map(([to, names]) => [to, names.length]), [[0.32, 128], [0.48, 128], [0.64, 128], [1, 128]]);
    assert.equal((await track()).instrument.sampler.layers.length, 4);
  });

  await t.test('a sound that is half seen does not move when it is clicked, and the keyboard rolls to the one it chooses', async () => {
    // Its row rolls (128 sounds). It is rolled so that the middle of the fourth is at the right end, which is clicked where it is seen.
    const cut = () => page.evaluate(() => {
      const list = document.querySelector('#instrument .zones'), el = list.children[3], box = list.getBoundingClientRect();
      list.scrollLeft = el.getBoundingClientRect().left - box.left + list.scrollLeft + el.offsetWidth / 2 - list.clientWidth;
      const b = el.getBoundingClientRect();
      return { id: 3, left: b.left, x: (b.left + box.right) / 2, y: b.top + b.height / 2, cut: b.left < box.right && b.right > box.right };
    });
    const before = await cut();
    assert.ok(before.cut, JSON.stringify(before));
    await page.mouse.click(before.x, before.y);
    await now();
    const leftOf = (id) => page.evaluate((i) => document.querySelector('#instrument .zones').children[i].getBoundingClientRect().left, id);
    assert.deepEqual([(await at()).zone, await leftOf(before.id)], [before.id, before.left]);
    // (A click does not leave the keyboard on a button in Wave.) The mouse away, the arrows choose the next, which is rolled to.
    await page.mouse.move(1, 1);
    await page.focus('#instrument .zone[aria-pressed="true"]');
    await page.keyboard.press('ArrowRight');
    await now();
    const next = await page.evaluate((i) => {
      const list = document.querySelector('#instrument .zones'), box = list.getBoundingClientRect(), b = list.children[i].getBoundingClientRect();
      return b.left >= box.left - 1 && b.right <= box.right + 1;
    }, before.id + 1);
    assert.deepEqual([(await at()).zone, next], [before.id + 1, true]);
  });

  // A drum's layers have the same row, above its one sound (WORDS in sound/source.js).
  const padButtons = () => drawn(() => [...document.querySelectorAll('.layer')].filter((el) => el.checkVisibility()).map((el) => (el.getAttribute('aria-pressed') === 'true' ? '*' : '') + el.textContent));
  const padLayers = () => page.evaluate(() => {
    const { WaveApp: App, WaveParts } = window;
    return WaveParts.layersAt(App.track(), App.pad().id).map(({ to, clip }) => [to, App.soundById(clip.sound).name, clip.reverse]);
  });
  const padSound = async () => { await now(); return page.inputValue('#pad-sound'); };
  const padTitle = (name) => drawn((called) => [...document.querySelectorAll('.layer')].find((el) => el.textContent === called).title, name);
  let soft, hard;
  const tooLarge = () => drawn(() => [...document.querySelectorAll('#modebar, #instrument, #pads, #cards, .band, .card, .card-body, .card-body > *, .layer-row > *')]
    .filter((el) => el.checkVisibility() && !el.matches('.zones, .wave-box, .layers') && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && !(el instanceof SVGElement) && getComputedStyle(el).display !== 'inline')
    .map((el) => `${el.id || el.className}: ${el.scrollWidth} x ${el.scrollHeight} in ${el.clientWidth} x ${el.clientHeight}`));

  await t.test('a drum that plays a sound has one layer, and Add layer splits it: the new one, for harder hits, has the same sound', async () => {
    await open('drums');
    soft = await sound('Soft snare.wav');
    hard = await sound('Hard snare.wav');
    await page.click('#pad-list .pick >> nth=1');
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', String(soft));
    assert.deepEqual([await padButtons(), await upTo(), await why()], [['*Every strength'], ['100', true], ['The one layer goes up to 100 %. Add layer splits it by strength', 'A drum has at least one layer']]);
    assert.deepEqual(await tooLarge(), []);
    await page.click('#layer-add');
    const s = await now();
    assert.equal(s.status, 'Added a layer for hits from 50 to 100 % strength. Choose its sound');
    assert.deepEqual([await padButtons(), s.at.layer, await padSound()], [['Soft', '*Hard'], 1, String(soft)]);
    await page.selectOption('#pad-sound', String(hard));
    assert.deepEqual(await padLayers(), [[0.5, 'Soft snare.wav', false], [1, 'Hard snare.wav', false]]);
    assert.deepEqual(await tooLarge(), [], 'the row fits in the card');
  });

  await t.test('a drum\'s layer button shows its sound, Reverse is that layer\'s, and Up to moves where it ends', async () => {
    await page.click('.layer >> text=Soft');
    assert.deepEqual([await padButtons(), await padSound(), await padTitle('Soft')], [['*Soft', 'Hard'], String(soft), 'Soft: hits from 0 to 50 % strength play its sound']);
    await page.click('.layer >> text=Hard');
    assert.equal(await padSound(), String(hard));
    await page.click('.layer >> text=Soft');
    await page.check('#set-clip-clip-reverse');
    assert.deepEqual((await padLayers()).map(([, , reverse]) => reverse), [true, false]);
    await page.selectOption('#layer-to', '60');
    const s = await now();
    assert.deepEqual([(await padLayers()).map(([to]) => to), s.status], [[0.6, 1], 'Soft plays hits from 0 to 60 % now, and Hard from 60 to 100 %']);
  });

  await t.test('a drum that is moved keeps its chosen layer (code review 2026-12-07-5, note 2)', async () => {
    await page.click('.layer >> text=Soft');
    await page.click('#btn-pad-down');
    assert.deepEqual([(await at()).key, await padButtons(), await padSound()], [2, ['*Soft', 'Hard'], String(soft)]);
    await page.click('#btn-pad-up');
    assert.deepEqual([(await at()).key, await padButtons()], [1, ['*Soft', 'Hard']]);
  });

  await t.test('the key of the chosen drum plays as hard as its chosen layer goes, and the other drums as a usual hit', async () => {
    await page.click('.layer >> text=Soft');
    assert.deepEqual([await play('KeyS'), await play('KeyZ')], [[[1, 0.6]], [[0, 0.8]]], 'Soft goes up to 60 %, and Z is another drum');
    await page.click('.layer >> text=Hard');
    assert.deepEqual(await play('KeyS'), [[1, 0.8]], 'a usual hit plays Hard');
  });

  await t.test('many layers of a drum roll in their row, the card has room, and Delete layer gives its strengths to the one beside it', async () => {
    for (let i = 0; i < 3; i++) await page.click('#layer-add');
    assert.deepEqual([(await padButtons()).length, await tooLarge()], [5, []]);
    for (let i = 0; i < 3; i++) await page.click('#layer-remove');
    await page.click('.layer >> text=Soft');
    await page.click('#layer-remove');
    const s = await now();
    assert.deepEqual([s.status, await padButtons(), await padLayers()], ['Deleted Soft. The layer above plays its strengths now, and its sound is still in the project', ['*Every strength'], [[1, 'Hard snare.wav', false]]]);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await padButtons(), ['*Soft', 'Hard']);
  });

  await t.test('a calculated drum shows no layers and keeps them while it is, and another drum has its own', async () => {
    await page.click('#set-pad-source >> text=Synth');
    assert.deepEqual(await padButtons(), []);
    await page.click('#set-pad-source >> text=Sound');
    assert.deepEqual(await padButtons(), ['*Soft', 'Hard'], 'they are kept while it is calculated');
    await page.click('#pad-list .pick >> nth=2');
    await page.click('#set-pad-source >> text=Sound');
    assert.deepEqual([await padButtons(), await tooLarge()], [['*Every strength'], []]);
  });

  await t.test('a row of many layers that was hidden is rolled to the chosen one when it is shown, with its faded end (UX review 2026-12-07-4, M1)', async () => {
    const padSeen = () => drawn(() => {
      const list = [...document.querySelectorAll('.layers')].find((el) => el.checkVisibility()), chosen = list.querySelector('.chosen');
      const box = list.getBoundingClientRect(), one = chosen.getBoundingClientRect();
      return { chosen: [...list.children].indexOf(chosen), inside: one.left >= box.left - 1 && one.right <= box.right + 1, more: ['more-left', 'more-right'].filter((end) => list.classList.contains(end)) };
    });
    // Soft is split until the layer a usual hit plays, Hard, is the last of seven, which the row rolls to.
    await page.click('#pad-list .pick >> nth=1');
    await page.click('.layer >> text=Soft');
    for (let i = 0; i < 5; i++) await page.click('#layer-add');
    await now(); // the row of seven is drawn with the next picture; before it the last button was the sixth (GitHub, 2026-12-08)
    await page.locator('.layers:visible .layer').last().click();
    const hardest = { chosen: 6, inside: true, more: ['more-left'] };
    assert.deepEqual([(await padButtons()).length, await padSeen()], [7, hardest]);
    // The row is hidden by a calculated drum, by Synth, and by another track's card. Each time it is shown, the chosen drum has the
    // layer a usual hit plays (compose.js settle).
    await page.click('#pad-list .pick >> nth=0');
    assert.deepEqual(await padButtons(), [], 'the first drum is calculated');
    await page.click('#pad-list .pick >> nth=1');
    assert.deepEqual(await padSeen(), hardest, 'from a calculated drum');
    await page.click('#set-pad-source >> text=Synth');
    await page.click('#set-pad-source >> text=Sound');
    assert.deepEqual(await padSeen(), hardest, 'after Synth and Sound');
    const kit = (await track()).id, synth = await page.evaluate(() => window.WaveApp.song().tracks[0].id);
    await page.selectOption('#sound-track', String(synth));
    await now();
    await page.selectOption('#sound-track', String(kit));
    assert.deepEqual([(await track()).id, await padSeen()], [kit, hardest], 'from another track');
  });

  await t.test('a kit that is loaded shows the layer a usual hit plays on the chosen drum, which keeps its id (UX review 2026-12-07-4, M2)', async () => {
    const { saveAs } = presetPage(page);
    await saveAs('Layered kit');
    await said('Saved Layered kit');
    await page.click('.layers:visible .layer >> nth=0');
    await page.click('#layer-remove');
    await page.click('.layers:visible .layer >> nth=0');
    const before = await at();
    assert.deepEqual([before.layer, (await padButtons()).length], [0, 6]);
    await page.keyboard.press('Alt+r');
    await page.selectOption('#kit-preset', { label: 'Layered kit' });
    await page.click('#btn-kit-load');
    await said('Loaded Layered kit');
    const after = await at();
    assert.deepEqual([after.pad, after.layer, (await padButtons()).length], [before.pad, 6, 7]);
  });

  await t.test('a layer that cannot be heard, or whose lines an edit moved, is marked on its button, and the warning and the drum list say which (UX review 2026-12-07-4, L1 and L2)', async () => {
    // The visible row's buttons, each with the marks that are seen (their names for a screen reader), and its hover text.
    const marked = () => drawn(() => Array.from([...document.querySelectorAll('.layers')].find((el) => el.checkVisibility()).children, (el) => {
      const seen = [...el.querySelectorAll('.mark')].filter((mark) => mark.checkVisibility() && mark.getBoundingClientRect().width === 14);
      return [el.textContent, ...seen.map((mark) => mark.getAttribute('aria-label')), el.title];
    }));
    // As in the mockup: Ghost in three layers, Soft with no sound, Medium with lines that an edit moved (as one does, points.js), Hard chosen.
    await page.click('#pad-list .pick >> nth=2');
    await page.selectOption('#pad-sound', String(hard));
    await page.click('#layer-add');
    await page.click('#layer-add');
    await page.click('.layers:visible .layer >> text=Soft');
    await page.selectOption('#pad-sound', '0');
    await page.click('.layers:visible .layer >> text=Medium');
    await page.selectOption('#pad-sound', String(soft));
    await page.evaluate(() => { const where = window.WaveApp.chosen(); window.WaveApp.changeSong('test', (s) => window.WaveParts.changePadLayer(s, where, () => ({ moved: true }))); });
    await page.click('.layers:visible .layer >> text=Hard');
    assert.deepEqual(await marked(), [
      ['Soft', 'No sound', 'Soft: hits from 0 to 50 % strength play nothing, because the layer has no sound'],
      ['Medium', 'Lines moved', 'Medium: hits from 50 to 75 % strength play its sound. An edit moved its lines: look at them'],
      ['Hard', 'Hard: hits from 75 to 100 % strength play its sound'],
    ]);
    assert.ok(await drawn(() => {
      const marks = [...document.querySelectorAll('.layer .mark')].filter((mark) => mark.checkVisibility()), name = document.querySelector('#pad-list li.moved .name');
      return marks.length === 2 && marks.every((mark) => getComputedStyle(mark).backgroundColor === getComputedStyle(name).color);
    }), 'the marks are in the colour of a moved drum\'s name in the list');
    assert.equal(await page.textContent('#sound-silent'), 'Ghost: the Soft layer has no sound');
    assert.match(await page.getAttribute('#pad-list li.chosen .pick', 'title'), /^Ghost: Hard snare\.wav, and 2 more layers by strength\. An edit moved the lines in its Medium layer: look at them\. /);
    assert.deepEqual(await tooLarge(), [], 'the marks fit in the row');
    // A sound for Soft takes its mark away.
    await page.click('.layers:visible .layer >> text=Soft');
    await page.selectOption('#pad-sound', String(soft));
    assert.deepEqual([(await marked()).map(([name, ...rest]) => [name, rest.length]), await page.textContent('#sound-silent')], [[['Soft', 1], ['Medium', 2], ['Hard', 1]], '']);
    // A sampler's layer is marked the same way: a new one plays nothing until it has a sound, and an edit moves the lines of a sound in it.
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    await page.click('#btn-add-sampler');
    await page.keyboard.press('F4');
    assert.deepEqual(await marked(), [['Every strength', 'No sound', 'Every note plays nothing, because the layer has no sound']]);
    await page.selectOption('#zone-sound', String(soft));
    assert.deepEqual(await marked(), [['Every strength', 'Every note plays these sounds, as soft or as hard as it is']]);
    await page.evaluate(() => { const where = { ...window.WaveApp.chosen(), zone: 0 }; window.WaveApp.changeSong('test', (s) => window.WaveParts.changeZone(s, where, () => ({ moved: true }))); });
    assert.deepEqual(await marked(), [['Every strength', 'Lines moved', 'Every note plays these sounds, as soft or as hard as it is. An edit moved the lines of a sound in it: look at them']]);
    // In a sampler's row of three at a time, each mark is whole inside its button, and one mark leaves the name whole (UX review
    // 2026-12-08, M4: the button was 69 px and its content 75).
    for (let i = 0; i < 3; i++) await page.click('#layer-add');
    await page.evaluate(() => {
      const at = window.WaveApp.chosen(), zone = (layer, change) => (s) => window.WaveParts.changeZone(s, { ...at, layer, zone: 0 }, () => change);
      window.WaveApp.changeSong('test', (s) => [0, 1, 2, 3].reduce((one, layer) => zone(layer, layer === 3 ? { sound: 999, moved: true } : { moved: layer === 2 })(one), s));
    });
    await page.click('.layers:visible .layer >> nth=3');
    const fit = await drawn(() => {
      const row = [...document.querySelectorAll('.layers')].find((el) => el.checkVisibility()), edge = row.getBoundingClientRect();
      return { many: row.classList.contains('many'), buttons: [...row.children].filter((el) => { const box = el.getBoundingClientRect(); return box.left >= edge.left - 0.5 && box.right <= edge.right + 0.5; }).map((el) => {
        const box = el.getBoundingClientRect(), marks = [...el.querySelectorAll('.mark')].filter((mark) => mark.checkVisibility()), name = el.querySelector('.name');
        return [marks.length, marks.every((mark) => { const m = mark.getBoundingClientRect(); return m.width === 14 && m.left >= box.left && m.right <= box.right + 0.5; }), name.scrollWidth <= name.clientWidth];
      }) };
    });
    assert.deepEqual(fit, { many: true, buttons: [[0, true, true], [1, true, true], [2, true, false]] }, 'the last three: none, Lines moved, and both with the name cut');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

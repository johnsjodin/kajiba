'use strict';
// A sampler's layers in Sound, in the real app: the row of buttons above its sounds, Add layer, Delete layer and Up to, the
// strength the piano plays, and SFZ instruments with layers. The rules are tested in layers.test.js and the readers' tests.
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
  const pick = async (id) => { await page.selectOption('#zone-sound', String(id)); await now(); };

  await t.test('a new sampler has one layer, for every strength, which cannot be deleted', async () => {
    await open('sampler');
    assert.deepEqual(await buttons(), ['*Every strength']);
    assert.deepEqual(await upTo(), ['100', true]);
    assert.ok(await page.isDisabled('#layer-remove'));
    assert.ok(await page.isEnabled('#layer-add'));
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
    await page.focus('#instrument .layer >> text=Soft');
    await page.keyboard.press('ArrowRight');
    await now();
    assert.deepEqual([await buttons(), await shown(), await page.evaluate(() => document.activeElement.textContent)], [['Soft', '*Hard'], ['Hard snare.wav'], 'Hard']);
    await page.keyboard.press('ArrowLeft');
    assert.equal((await at()).layer, 0);
  });

  await t.test('Up to moves where the chosen layer ends, and the one above follows; it cannot take all of the one above', async () => {
    await page.selectOption('#layer-to', '60');
    await now();
    assert.deepEqual((await layers()).map(([to]) => to), [0.6, 1]);
    assert.equal(await titleOf('Hard'), 'Hard: notes from 60 to 100 % strength play its sounds');
    await page.selectOption('#layer-to', '100');
    const s = await now();
    assert.deepEqual([(await layers()).map(([to]) => to), s.status, await upTo()], [[0.99, 1], 'The layer cannot go up to 100 %: each layer keeps at least 1 %, so it goes up to 99 %', ['99', false]]);
    await page.keyboard.press('Control+z');
    assert.deepEqual((await layers()).map(([to]) => to), [0.6, 1]);
  });

  await t.test('the piano plays as hard as the chosen layer needs, and a usual note where that plays it', async () => {
    await page.evaluate(async () => {
      const { live } = window.WaveApp, real = live.noteOn.bind(live);
      window.played = [];
      live.noteOn = (track, id, key, strength) => { window.played.push([key, strength]); return real(track, id, key, strength); };
    });
    const play = async () => {
      await page.keyboard.down('KeyZ');
      await page.waitForFunction(() => window.played.length);
      await page.keyboard.up('KeyZ');
      return page.evaluate(() => window.played.splice(0));
    };
    assert.equal((await at()).layer, 0);
    assert.deepEqual(await play(), [[60, 0.3]], 'the middle of 0 to 60 %');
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
    await page.click('#layer-remove');
    const s = await now();
    assert.deepEqual([s.status, await buttons(), s.at.layer, await layers()], ['Deleted the layer. The sounds are still in the project', ['*Every strength'], 0, [[1, ['Hard snare.wav']]]]);
    assert.ok(await page.evaluate(() => window.AudioEditor.state.work.sounds.some(({ name }) => name === 'Soft snare.wav')));
    assert.ok(await page.isDisabled('#layer-remove'));
  });

  await t.test('many layers roll sideways, the chosen one is seen, and nothing is too large for its place', async () => {
    // Each splits the newest, for the hardest notes, until it has too little strength to split: a layer has whole percents.
    const said1 = [];
    for (let i = 0; i < 7; i++) {
      await page.click('#layer-add');
      said1.push((await now()).status);
    }
    assert.deepEqual(said1, [...[50, 75, 88, 94, 97, 99].map((from) => 'Added a layer for notes from ' + from + ' to 100 % strength. Choose its sounds'),
      'Add layer failed: that layer plays too little strength to split. Give it more first.']);
    const names = await buttons();
    assert.deepEqual([names.length, names[0], names[6]], [7, '0–50%', '*99–100%']);
    const seen = () => page.evaluate(() => {
      const list = document.querySelector('#instrument .layers'), box = list.getBoundingClientRect(), one = list.querySelector('.chosen').getBoundingClientRect();
      return { rolls: list.scrollWidth > list.clientWidth, inside: one.left >= box.left - 1 && one.right <= box.right + 1 };
    });
    assert.deepEqual(await seen(), { rolls: true, inside: true });
    await page.click('#instrument .layer >> nth=0');
    await page.focus('#instrument .layer >> nth=0');
    await page.keyboard.press('End');
    await now();
    assert.deepEqual([(await at()).layer, await seen()], [6, { rolls: true, inside: true }]);
    const tooLarge = await page.evaluate(() => [...document.querySelectorAll('#instrument, #cards, .band, .card, .card-body, .card-body > *, .layer-row > *')]
      .filter((el) => el.checkVisibility() && !el.matches('.zones, .wave-box, .layers') && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && !(el instanceof SVGElement) && getComputedStyle(el).display !== 'inline')
      .map((el) => `${el.id || el.className}: ${el.scrollWidth} x ${el.scrollHeight} in ${el.clientWidth} x ${el.clientHeight}`));
    assert.deepEqual(tooLarge, []);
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

  await t.test('one with more than a sampler has room for leaves out a layer, and says which', async () => {
    await row('Five').click();
    await page.waitForFunction(() => /^(Loaded|Could not load) Five/.test(document.getElementById('status').textContent), null, { timeout: 20000 });
    assert.equal((await now()).status, 'Loaded Five: 4 recordings, in Source. Edit sound there opens one in Edit. A sampler has room for 512 sounds, so its softest layer was left out');
    assert.deepEqual((await layers()).map(([to, names]) => [to, names.length]), [[0.32, 128], [0.48, 128], [0.64, 128], [1, 128]]);
    assert.equal((await track()).instrument.sampler.layers.length, 4);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

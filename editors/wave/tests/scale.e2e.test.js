'use strict';
// The song's key and scale in the real app (Kajiba's docs/wave-scale.md): the keys outside the scale are toned down in
// Compose's columns and piano and in Sound's piano, the key's own notes are marked, a drum kit's lane never changes, and each
// change in the Song menu is one undo step, also when the arrows go through a list. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const composePage = require('./compose-page.js');

const D_MAJOR_IN = [62, 64, 66, 67, 69, 71, 73], D_MAJOR_OUT = [63, 65, 68, 70, 72];

test('Key and Scale in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await sizePage(app, page);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  const { now, fresh } = composePage(page);
  await page.keyboard.press('F3');
  await fresh();

  // The colours a picture has, once it is drawn: for each key, its column in lane `index` (or the line at its left edge), its key
  // in Compose's piano, or in Sound's (its white keys below the black ones, its black keys at their top, beside any letter), and
  // what the theme calls them.
  const drawn = (where, keys, index = null) => page.evaluate(([at, wanted, laneAt]) => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const { WaveApp: App, WaveLanes } = window, ratio = window.devicePixelRatio, style = getComputedStyle(document.documentElement);
    const hex = (id, x, y) => '#' + [...document.getElementById(id).getContext('2d').getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
    // The grid's and the pianos' names apart, as two can be the same colour (--grid-in and --key-black are).
    const table = (list) => {
      const all = Object.fromEntries(list.map((name) => [style.getPropertyValue('--' + name).trim().toLowerCase(), name]));
      if (Object.keys(all).length !== list.length) throw new Error('two of these have one colour, so a pixel cannot be named: ' + list);
      return all;
    };
    const inGrid = table(['stage', 'grid-black', 'grid-in', 'grid-row', 'grid-row-in', 'grid-octave', 'grid-root', 'grid-bar']);
    const onKeys = table(['key-white', 'key-white-out', 'key-black', 'key-black-out', 'on-key-white', 'on-key-white-out']);
    const named = (colour) => ((['column', 'row', 'line', 'beside'].includes(at) ? inGrid : onKeys)[colour] || colour);
    const lane = laneAt === null ? App.wideLane() : App.lanes()[laneAt];
    const keyIn = (one, k) => one.keys.find((key) => key.key === k);
    const piano = (id, one, k, height) => {
      const key = keyIn(one, k), x = one.x + key.x;
      return key.black ? hex(id, x + 1.5, 2) : hex(id, x + 2, height * 0.85);
    };
    resolve(wanted.map((k) => {
      // In the middle of the first row, between the lines across (four rows a beat, App.setRows in fresh()).
      const y = App.headY() + App.perTickY() * 120;
      if (at === 'column') { const key = keyIn(lane, k); return named(hex('grid', lane.x + key.x + key.width / 2, y)); }
      // The line across, below the first row, in the key's column.
      if (at === 'row') { const key = keyIn(lane, k), line = App.rowsInView().find((one) => one.what === 'row' && one.tick > 0); return named(hex('grid', lane.x + key.x + key.width / 2, line.y + 0.5)); }
      // A line where the key's own part of the lane begins (a white key's after the black one over its edge), or none; or what is
      // a pixel to the right of where it begins, which is the line still when it is 2 px wide.
      if (at === 'line' || at === 'beside') {
        const i = lane.keys.findIndex((key) => key.key === k), colour = named(hex('grid', Math.round(lane.x + WaveLanes.ownX(lane.keys, i)) + (at === 'line' ? 0.5 : 1.5), y));
        return at === 'beside' || ['grid-root', 'grid-octave', 'grid-bar'].includes(colour) ? colour : 'none';
      }
      if (at === 'foot') { const key = keyIn(lane, k), box = document.getElementById('keyboard'); return named(hex('keyboard', lane.x + key.x + key.width / 2, box.clientHeight - 0.7)); }
      if (at === 'piano') return named(piano('keyboard', lane, k, document.getElementById('keyboard').clientHeight));
      const box = document.getElementById('sound-keys'), low = Math.max(0, Math.min(84, App.state.octave * 12));
      return named(piano('sound-keys', { x: 0, keys: WaveLanes.keys(low, Math.min(127, low + 47), box.clientWidth) }, k, box.clientHeight));
    }));
  }))), [where, keys, index]);
  const undoSteps = async () => (await now()).undo;
  const scaleOf = () => page.evaluate(() => [window.WaveApp.song().key, window.WaveApp.song().scale]);

  await t.test('a new song has C and Chromatic: the columns and keys are as before, and no line is marked', async () => {
    await page.mouse.move(1, 1); // nothing pointed at in the grid, so no column is marked
    assert.deepEqual(await scaleOf(), [0, 'chromatic']);
    assert.deepEqual(await drawn('column', [60, 61, 62, 63, 64, 65, 66]), ['stage', 'grid-black', 'stage', 'grid-black', 'stage', 'stage', 'grid-black']);
    assert.deepEqual(await drawn('row', [62, 63]), ['grid-row', 'grid-row']);
    assert.deepEqual(await drawn('line', [60, 62, 72]), ['grid-octave', 'none', 'grid-octave']);
    assert.deepEqual(await drawn('piano', [64, 65, 66, 63]), ['key-white', 'key-white', 'key-black', 'key-black']);
  });

  await t.test('Key and Scale are chosen in the Song menu with the arrows, each one undo step however many arrows', async () => {
    const before = await undoSteps();
    await page.keyboard.press('Alt+O');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'song-beats', 'the menu opens on its first box');
    await page.focus('#song-key');
    for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'song-scale');
    await page.keyboard.press('ArrowDown');
    // The second row stands under the first (UX review 2026-12-06-7, L4).
    const lefts = await page.evaluate(() => ['song-beats', 'extra-delay', 'song-key', 'song-scale'].map((id) => Math.round(document.getElementById(id).closest('label').getBoundingClientRect().left)));
    assert.deepEqual([lefts[2], lefts[3]], [lefts[0], lefts[1]]);
    await page.keyboard.press('Escape');
    await page.mouse.move(1, 1);
    assert.deepEqual(await scaleOf(), [2, 'major']);
    // A change is kept as its own step once nothing has changed for a while (App.keepSoon), so the last one comes a little later.
    await page.waitForFunction((want) => window.AudioEditor.state.work.songHistory.undo.length >= want, before + 2);
    await page.waitForTimeout(700); // and no more than that: longer than the wait before a change is kept
    assert.equal(await undoSteps(), before + 2, 'C#, D: one step; Major: another');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('song-key').selectedOptions[0].text, document.getElementById('song-scale').selectedOptions[0].text]), ['D', 'Major']);
  });

  await t.test('in D major the columns and keys outside the scale are toned down, and each D is marked', async () => {
    // Its columns are lighter than the stage, so that the scale is seen (UX review 2026-12-06-7, M2), and the lines across with them.
    assert.deepEqual(await drawn('column', D_MAJOR_IN), D_MAJOR_IN.map(() => 'grid-in'));
    assert.deepEqual(await drawn('column', D_MAJOR_OUT), D_MAJOR_OUT.map(() => 'grid-black'));
    assert.deepEqual(await drawn('row', [62, 63]), ['grid-row-in', 'grid-row-in']);
    assert.deepEqual(await drawn('line', [50, 62, 74, 60, 64]), ['grid-root', 'grid-root', 'grid-root', 'grid-octave', 'none']);
    assert.deepEqual(await drawn('beside', [62, 74]), ['grid-root', 'grid-root'], 'in the wide lane it is 2 px wide');
    assert.deepEqual(await drawn('piano', [64, 65, 66, 63, 61]), ['key-white', 'key-white-out', 'key-black', 'key-black-out', 'key-black']);
    assert.deepEqual(await drawn('foot', [62, 64, 65]), ['on-key-white', 'key-white', 'key-white-out'], 'a line along the foot of each D, in the colour of its letters');
    // And in words (L2): the piano's and Scale's hover texts, and the grid's text for a key outside it.
    const titles = await page.evaluate(() => [document.getElementById('keyboard').title, document.getElementById('song-scale').closest('label').title]);
    assert.match(titles[0], /\. Keys outside D major are toned down \(Key and Scale in the Song menu, Alt\+O\)$/);
    assert.match(titles[1], /\. Now D major: D, E, F#, G, A, B and C#$/);
    const said = async (key) => {
      await page.evaluate((k) => window.WaveApp.visit({ key: k }), key);
      return page.waitForFunction((k) => { const text = document.getElementById('grid-text').textContent; return text.startsWith(window.WaveLanes.nameOf(k)) && text; }, key).then((handle) => handle.jsonValue());
    };
    await page.focus('#grid');
    assert.deepEqual([(await said(63)).endsWith(', empty, outside D major'), (await said(62)).endsWith(', empty')], [true, true]);
    await said(81); // the cursor's column is tinted: away from the keys the next tests read
  });

  await t.test('Undo and Redo take the scale back and forth, and the pictures with it', async () => {
    await page.keyboard.press('Control+z');
    assert.deepEqual(await scaleOf(), [2, 'chromatic']);
    assert.deepEqual(await drawn('column', [63, 65, 64]), ['grid-black', 'stage', 'stage']);
    assert.deepEqual(await drawn('row', [64]), ['grid-row']);
    assert.deepEqual(await drawn('piano', [65, 63]), ['key-white', 'key-black']);
    await page.keyboard.press('Control+y');
    assert.deepEqual(await scaleOf(), [2, 'major']);
    assert.deepEqual(await drawn('column', [63, 65, 64]), ['grid-black', 'grid-black', 'grid-in']);
    assert.deepEqual(await drawn('row', [64]), ['grid-row-in']);
    assert.deepEqual(await drawn('piano', [65]), ['key-white-out']);
  });

  // UX review 2026-12-06-7, M1: the list showed the old scale after Ctrl+Z, and the next arrow went on from it.
  await t.test('after Ctrl+Z in the list it shows the song\'s scale, and the next arrow goes on from that', async () => {
    const listed = () => page.evaluate(() => document.getElementById('song-scale').value);
    const kept = (want) => page.waitForFunction((n) => window.AudioEditor.state.work.songHistory.undo.length === n, want);
    const before = await undoSteps();
    await page.keyboard.press('Alt+O');
    await page.waitForFunction(() => document.activeElement.id === 'song-beats'); // the menu gives it to its first box
    await page.focus('#song-scale');
    await page.keyboard.press('ArrowDown');
    await kept(before + 1);
    assert.deepEqual(await scaleOf(), [2, 'minor']);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.getElementById('song-scale').value === 'major');
    assert.deepEqual([await scaleOf(), await listed(), await page.evaluate(() => document.activeElement.id)], [[2, 'major'], 'major', 'song-scale']);
    await page.keyboard.press('ArrowDown');
    await kept(before + 1);
    assert.deepEqual([await scaleOf(), await listed()], [[2, 'minor'], 'minor'], 'Minor again, not the one after it');
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.getElementById('song-scale').value === 'major');
    await page.keyboard.press('Escape');
    await page.mouse.move(1, 1);
    assert.deepEqual(await scaleOf(), [2, 'major']);
    // The track's Colour had the same fault before.
    const colour = () => page.evaluate(() => [window.WaveApp.track().colour, document.getElementById('track-colour').value]);
    const [was] = await colour();
    await page.keyboard.press('Alt+T');
    await page.waitForFunction(() => document.activeElement.id === 'track-name');
    await page.focus('#track-colour');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction((c) => window.WaveApp.track().colour !== c, was);
    await page.keyboard.press('Control+z');
    await page.waitForFunction((c) => window.WaveApp.track().colour === c, was);
    await page.waitForFunction(() => document.getElementById('track-colour').value === String(window.WaveApp.track().colour));
    assert.deepEqual(await colour(), [was, String(was)]);
    await page.keyboard.press('Escape');
    await page.mouse.move(1, 1);
  });

  await t.test('Sound\'s piano is toned down as Compose\'s is', async () => {
    await page.keyboard.press('F4');
    await page.waitForFunction(() => window.AudioEditor.state.mode === 'sound');
    assert.deepEqual(await drawn('sound', [64, 65, 66, 63]), ['key-white', 'key-white-out', 'key-black', 'key-black-out']);
    assert.match(await page.getAttribute('#sound-keys', 'title'), /\. Keys outside D major are toned down \(Key and Scale in the Song menu, Alt\+O\)$/);
    await page.keyboard.press('F3');
    await page.waitForFunction(() => window.AudioEditor.state.mode === 'compose');
  });

  await t.test('a drum kit\'s lane is the same in every scale', async () => {
    await page.click('#btn-add-drums');
    await page.mouse.move(1, 1);
    const kit = await page.evaluate(() => window.WaveApp.lanes().findIndex((lane) => lane.kit));
    assert.ok(kit >= 0);
    const pads = await page.evaluate((i) => window.WaveApp.lanes()[i].keys.map((key) => key.key), kit);
    const inMajor = await drawn('column', pads, kit);
    // The synth's lane is narrow now: its line at each D is a thin one in the grey of a bar's (UX review 2026-12-06-7, L3).
    const narrow = await page.evaluate(() => window.WaveApp.lanes().findIndex((lane) => !lane.kit && !lane.wide));
    const ds = await page.evaluate((i) => { const lane = window.WaveApp.lanes()[i]; return lane.keys.map((key) => key.key).filter((k) => k % 12 === 2 && k !== lane.low); }, narrow);
    assert.ok(narrow >= 0 && ds.length > 0, 'a narrow lane with a D in it: ' + narrow + ', ' + ds);
    assert.deepEqual(await drawn('line', ds, narrow), ds.map(() => 'grid-bar'));
    assert.deepEqual(await drawn('beside', ds, narrow), ds.map(() => 'grid-in'), 'and 1 px wide');
    await page.evaluate(() => { const list = document.getElementById('song-scale'); list.value = 'chromatic'; list.dispatchEvent(new Event('change')); });
    assert.deepEqual(await scaleOf(), [2, 'chromatic']);
    assert.deepEqual(await drawn('column', pads, kit), inMajor);
    assert.ok(inMajor.includes('stage') && inMajor.includes('grid-black'), 'every other column is darker, as always: ' + inMajor);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

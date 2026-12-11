'use strict';
// Compose in the real app: the modes, drawing notes with the mouse and the keyboard, the lists and boxes,
// playing, recording and Render. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage, answerDialogs } = require('../../../tests/helpers/app.js');
const composePage = require('./compose-page.js');

const PPQ = 960, STEP = 240, BAR = 4 * PPQ, TEMPO = 160;

test('Compose in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await answerDialogs(app, {});
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  const unsaved = () => page.evaluate(() => window.AudioEditor.unsaved());

  const { now, settled, keysOf, spot, click, drag, fresh, tick } = composePage(page);

  await t.test('F3 shows Compose with its own menus and tools, and F2 shows Edit as it was', async () => {
    const seen = () => page.evaluate(() => ['menu-generate', 'menu-pattern', 'tools', 'song-lists', 'btn-record', 'gain-slider', 'btn-song-play'].filter((id) => document.getElementById(id).checkVisibility()));
    assert.deepEqual(await seen(), ['menu-generate', 'tools', 'gain-slider'], 'with no song there is nothing that plays one');
    await page.keyboard.press('Control+Space');
    assert.equal((await now()).playing, false);
    await page.keyboard.press('F3');
    assert.deepEqual(await seen(), ['menu-pattern', 'song-lists', 'btn-record', 'btn-song-play']);
    assert.equal(await page.getAttribute('#mode-compose', 'aria-current'), 'true');
    assert.equal(await page.getAttribute('#mode-edit', 'aria-current'), null);
    await page.keyboard.press('Alt+G');
    assert.equal(await page.evaluate(() => document.querySelectorAll('details.menu[open]').length), 0, 'a menu of Edit is not there');
    await page.keyboard.press('Alt+P');
    assert.equal(await page.evaluate(() => document.getElementById('menu-pattern').open), true);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await page.click('#mode-edit');
    assert.deepEqual(await seen(), ['menu-generate', 'tools', 'gain-slider']);
    await page.click('#mode-compose');
    assert.equal(await unsaved(), false, 'the empty song is nothing to save');
  });

  await t.test('Count-in and Quantize are in the Recording menu: Alt+D goes to Count-in, and a click on one leaves the menu open', async () => {
    const shown = async () => [await page.evaluate(() => ['count-in', 'quantize'].map((id) => document.getElementById(id).checked).concat(document.getElementById('menu-recording').open)), (await now()).focus];
    const was = (await now()).focus;
    await page.keyboard.press('Alt+D');
    assert.deepEqual(await shown(), [[true, true, true], 'count-in']);
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    assert.deepEqual(await shown(), [[false, false, true], 'quantize']);
    assert.equal((await now()).playing, false, 'Space was for the boxes');
    await page.keyboard.press('Escape');
    // Back where it was, as in Sound: on the heading, Space opened the menu again (UX review 2026-12-06, L4).
    assert.notEqual(was, 'SUMMARY');
    assert.deepEqual(await shown(), [[false, false, false], was]);
    await page.click('#menu-recording > summary');
    await page.click('#count-in');
    await page.click('#menu-recording label:has(#quantize)');
    assert.deepEqual((await shown())[0], [true, true, true]);
    await page.keyboard.press('Escape');
    assert.deepEqual(await shown(), [[true, true, false], 'grid'], 'the mouse opened it, so the keyboard goes to the grid, where Space plays');
  });

  await t.test('a click puts a note in the row and on the key it is in, and the next one is as long as the box says, not as the last', async () => {
    await click(60, 100);
    let s = await now();
    assert.deepEqual(keysOf(s), [[0, 60, STEP]]);
    assert.deepEqual([s.at.chosen, s.at.key, s.undo, s.notes[0].strength], [[0], 60, 1, 0.8]);
    assert.equal(await unsaved(), true);
    await page.keyboard.press('Shift+ArrowDown');
    await click(61, 2 * STEP + 10);
    s = await now();
    assert.deepEqual(keysOf(s), [[0, 60, STEP * 2], [STEP * 2, 61, STEP]], 'one row, as Length is 1 (John, 2026-12-05: a click fills one box)');
    assert.equal(s.at.low[1], 48, 'the lane does not move when its notes change');
    await page.keyboard.press('Control+Z');
    assert.deepEqual(keysOf(await now()), [[0, 60, STEP * 2]]);
    await page.keyboard.press('Control+Y');
    assert.equal((await now()).notes.length, 2);
    await click(61, 2 * STEP + 10, { button: 'right' });
    assert.deepEqual(keysOf(await now()), [[0, 60, STEP * 2]]);
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).notes.length, 2, 'a removed note comes back');
  });

  await t.test('a drag moves a note, its end changes the length, with Shift its strength, and each is one undo step', async () => {
    await fresh();
    await click(60, 100);
    await drag([60, 100], [64, 100 + 4 * STEP]);
    let s = await now();
    assert.deepEqual([keysOf(s), s.undo], [[[4 * STEP, 64, STEP]], 2]);
    await drag([64, 5 * STEP - 15], [64, 7 * STEP]);
    s = await now();
    assert.deepEqual([keysOf(s), s.undo], [[[4 * STEP, 64, 3 * STEP]], 3]);
    await page.keyboard.down('Shift');
    await drag([64, 5 * STEP], [64, 3 * STEP]);
    await page.keyboard.up('Shift');
    s = await now();
    assert.equal(s.undo, 4);
    assert.ok(s.notes[0].strength > 0.95, String(s.notes[0].strength));
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Z');
    assert.deepEqual(keysOf(await now()), [[0, 60, STEP]]);
    // Alt lets go of the grid.
    await page.keyboard.down('Alt');
    await drag([60, 100], [60, 100 + STEP / 2]);
    await page.keyboard.up('Alt');
    const [[start]] = keysOf(await now());
    assert.ok(start > 0 && start % STEP !== 0, String(start));
    await page.keyboard.press('Control+Z');
    // A hand is never quite still.
    const { x, y } = await spot(60, 100);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 2, y + 2);
    await page.mouse.up();
    assert.deepEqual([keysOf(await now()), (await now()).undo], [[[0, 60, STEP]], 1]);
  });

  await t.test('Escape takes back a drag that is going on, then lets go of the chosen notes', async () => {
    await drag([60, 100], [67, 100 + 2 * STEP], { drop: false });
    assert.deepEqual(keysOf(await now()), [[2 * STEP, 67, STEP]]);
    await page.keyboard.press('Escape');
    let s = await now();
    assert.deepEqual([keysOf(s), s.undo, s.at.chosen], [[[0, 60, STEP]], 1, [0]]);
    await page.mouse.move(700, 600);
    await page.mouse.up();
    assert.deepEqual(keysOf(await now()), [[0, 60, STEP]], 'and nothing more happens when the button comes up');
    await page.keyboard.press('Escape');
    s = await now();
    assert.deepEqual(s.at.chosen, []);
  });

  await t.test('a drag changes only the notes it began with, whatever happens meanwhile', async () => {
    const notesIn = (pattern, track) => page.evaluate(([p, tr]) => window.WaveSong.notesOf(window.WaveApp.song(), p, tr).map((n) => [n.start, n.key]), [pattern, track]);
    const setUp = async () => {
      await fresh();
      await page.evaluate(() => {
        const { WaveApp: App, WaveSong: Song } = window;
        const note = (start, key) => ({ start, length: 480, key, strength: 0.8 });
        App.changeSong('x', (song) => {
          let s = Song.addPattern(Song.addTrack(song, 'synth').song, 2).song; // the track is 5, the pattern 6
          s = { ...s, tempo: 400, patterns: s.patterns.map((p) => ({ ...p, bars: 1 })) };
          for (const [pattern, track, notes] of [[2, 1, [note(0, 60)]], [6, 1, [note(0, 50), note(480, 52)]], [2, 5, [note(0, 70)]]]) s = Song.setNotes(s, pattern, track, notes);
          return Song.setOrder(s, [2, 6, 6, 6]);
        });
        App.visit({ place: 0, track: 1 });
      });
      await now();
    };
    const hold = async () => {
      await drag([60, 100], [64, 100 + 4 * STEP], { drop: false });
      assert.deepEqual(await notesIn(2, 1), [[4 * STEP, 64]]);
    };
    const letGo = async () => {
      await page.mouse.move(700, 500);
      await page.mouse.move(720, 520);
      await page.mouse.up();
    };
    // The song goes on to its next pattern.
    await setUp();
    await page.click('#btn-song-loop');
    await hold();
    await page.evaluate(() => window.WaveApp.toggleSong());
    await page.waitForFunction(() => window.WaveApp.at().pattern === 6);
    await letGo();
    assert.deepEqual([await notesIn(2, 1), await notesIn(6, 1)], [[[4 * STEP, 64]], [[0, 50], [480, 52]]], 'the next pattern');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.click('#btn-song-loop');
    // Another track.
    await setUp();
    await hold();
    await page.keyboard.press('Control+Tab');
    await letGo();
    assert.deepEqual([await notesIn(2, 1), await notesIn(2, 5)], [[[4 * STEP, 64]], [[0, 70]]], 'another track');
    // What a key does to the notes stays done.
    for (const [key, wanted] of [['Delete', []], ['Control+Z', [[0, 60]]], ['ArrowRight', [[4 * STEP, 65]]]]) {
      await setUp();
      await hold();
      await page.keyboard.press(key);
      await letGo();
      assert.deepEqual(await notesIn(2, 1), wanted, key);
    }
  });

  await t.test('a name that is typed while the song goes on to another pattern is the first one\'s', async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (song) => {
        const s = Song.addPattern(song, 2).song;
        return Song.setOrder({ ...s, tempo: 400, patterns: s.patterns.map((p) => ({ ...p, bars: 1 })) }, [2, 5, 5, 5]);
      });
      App.visit({ place: 0 });
    });
    await page.click('#btn-song-loop');
    await page.click('#menu-pattern > summary');
    await page.click('#pattern-name');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Ver');
    // The song starts once the name is begun: its first pattern lasts 0.6 s, and on GitHub's runner the clicks above took
    // longer than that, so the name was begun in the next one (2026-12-08).
    assert.equal((await now()).at.pattern, 2);
    await page.evaluate(() => window.WaveApp.playSong());
    await page.waitForFunction(() => window.WaveApp.at().pattern === 5);
    await page.keyboard.type('se');
    await page.keyboard.press('Enter');
    assert.deepEqual((await now()).patterns, ['Verse', 'Pattern 2']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Space');
    await page.click('#btn-song-loop');
    if ((await now()).playing) await page.keyboard.press('Control+Space');
  });

  await t.test('the key of the place under the pointer, or at the keyboard\'s cursor, is marked on the keys and down the grid', async () => {
    await fresh();
    // The colour near the left edge of a key (below the black ones, where a frame would be) and of the middle of its
    // column in the grid, a few rows down.
    const look = (key) => page.evaluate((k) => {
      const { WaveApp: App } = window, lane = App.wideLane(), one = lane.keys.find((x) => x.key === k), d = window.devicePixelRatio || 1;
      const pixel = (id, x, y) => [...document.getElementById(id).getContext('2d').getImageData(Math.floor(x * d), Math.floor(y * d), 1, 1).data].join();
      const x = lane.x + one.x;
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
        key: pixel('keyboard', x + 2.5, 32), column: pixel('grid', x + one.width / 2, App.headY() + 4.5 * 240 * App.perTickY()),
      }))));
    }, key);
    const away = await look(64);
    assert.deepEqual(await look(65), away, 'two white keys and their columns are alike');
    const { x, y } = await spot(64, 120);
    await page.mouse.move(x, y);
    const pointed = await look(64);
    assert.notEqual(pointed.key, away.key, 'the key');
    assert.notEqual(pointed.column, away.column, 'its column');
    assert.deepEqual(await look(65), away, 'not the one beside it');
    await page.mouse.move(5, 5);
    assert.deepEqual(await look(64), away, 'gone when the pointer is');
    // The keyboard's cursor.
    await page.focus('#grid');
    await page.keyboard.press('ArrowDown');
    const key = (await now()).at.key;
    assert.notDeepEqual(await look(key), await look(key === 64 ? 65 : 64), 'at the cursor');
  });

  await t.test('the part of a note after the pattern\'s end is an empty frame, and a marked column stops at the end', async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (song) => ({ ...song, patterns: song.patterns.map((p) => ({ ...p, bars: 1 })) }));
      App.changeSong('x', (song) => Song.setNotes(song, App.at().pattern, App.at().track, [{ start: 15 * 240, length: 4 * 240, key: 60, strength: 1 }]));
      App.visit({ tick: 15 * 240, key: 71 }); // the cursor is away from the keys that are looked at
    });
    // The middle of a key's column at a tick, or null when it is not on the canvas.
    const look = (key, tick) => page.evaluate(([k, at]) => {
      const { WaveApp: App } = window, lane = App.wideLane(), one = lane.keys.find((x) => x.key === k), d = window.devicePixelRatio || 1;
      const canvas = document.getElementById('grid'), x = lane.x + one.x + one.width / 2, y = App.headY() + (at - App.at().tick) * App.perTickY();
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
        resolve(y < 0 || y > canvas.clientHeight ? null : [...canvas.getContext('2d').getImageData(Math.floor(x * d), Math.floor(y * d), 1, 1).data].join());
      })));
    }, [key, tick]);
    const before = 15.5 * 240, after = 17.5 * 240;
    await page.mouse.move(5, 5);
    assert.ok(await look(62, after), 'the place after the end is seen');
    assert.equal(await look(65, before), await look(62, before), 'no column is marked yet');
    assert.notEqual(await look(60, before), await look(62, before), 'the note is filled before the end');
    assert.equal(await look(60, after), await look(62, after), 'and empty after it');
    const { x, y } = await spot(64, 14 * 240);
    await page.mouse.move(x, y);
    assert.notEqual(await look(64, before), await look(65, before), 'the column is marked in the pattern');
    assert.equal(await look(64, after), await look(65, after), 'but not after its end');
    await page.mouse.move(5, 5);
  });

  await t.test('a loop played from the middle of its pattern is shown from its start the next time round', async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App } = window;
      App.changeSong('x', (song) => ({ ...song, tempo: 400, patterns: song.patterns.map((p) => ({ ...p, bars: 1 })) }));
      App.visit({ tick: 2 * 960 });
    });
    await page.keyboard.press('Control+Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying() && window.WaveApp.isLooping());
    // A bar is 0.6 s at 400 beats a minute, so it has gone round long before the wait is over.
    await page.waitForFunction(() => window.WaveApp.at().tick < 960, null, { timeout: 4000 });
    await page.keyboard.press('Control+Space');
  });

  await t.test('Ctrl and a drag choose notes, and the keys work on them', async () => {
    await fresh();
    for (const [key, row] of [[60, 0], [64, 2], [67, 4], [72, 8]]) await click(key, row * STEP + 50);
    await page.keyboard.down('Control');
    await drag([59, 10], [69, 5 * STEP]);
    await page.keyboard.up('Control');
    assert.deepEqual((await now()).at.chosen, [0, 1, 2]);
    await page.keyboard.down('Control');
    await click(64, 2 * STEP + 50);
    await page.keyboard.up('Control');
    assert.deepEqual((await now()).at.chosen, [0, 2], 'a click with Ctrl takes one away');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowLeft');
    assert.deepEqual(keysOf(await now()), [[STEP, 49, STEP], [2 * STEP, 64, STEP], [5 * STEP, 56, STEP], [8 * STEP, 72, STEP]]);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+A');
    assert.equal((await now()).at.chosen.length, 4);
    await page.keyboard.press('Control+D');
    let s = await now();
    assert.deepEqual([s.notes.length, s.notes[4].start, s.at.chosen], [8, 9 * STEP, [4, 5, 6, 7]]);
    await page.keyboard.press('Delete');
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Control+X');
    s = await now();
    assert.deepEqual([s.notes.length, s.status], [0, 'Cut 4 notes']);
    await page.keyboard.press('Control+ArrowDown');
    await page.keyboard.press('Control+V');
    s = await now();
    assert.deepEqual([s.notes.map((n) => n.start), s.at.tick], [[0, 2, 4, 8].map((row) => BAR + row * STEP), BAR]);
  });

  await t.test('the keyboard alone: the cursor, Insert, the box with Enter, and what is said', async () => {
    await fresh();
    await page.focus('#grid');
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'Insert']) await page.keyboard.press(key);
    let s = await now();
    assert.deepEqual(keysOf(s), [[2 * STEP, 62, STEP]]);
    const said = () => page.textContent('#grid-text');
    assert.equal(await said(), 'D4 at 1.1, row 3 of 4, 1 row long, strength 80 %');
    await page.keyboard.press('ArrowRight');
    await now();
    assert.equal(await said(), 'D#4 at 1.1, row 3 of 4, empty');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([s.focus, s.at.chosen], ['note-strength', [0]]);
    await page.keyboard.press('Home');
    await page.press('#note-slide', 'ArrowUp');
    await page.fill('#note-repeat', '3');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([s.notes[0].strength, s.notes[0].slide, s.notes[0].repeat, s.focus], [0.05, 1, 3, 'grid']);
    assert.equal(await page.isVisible('#note-box'), false);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Insert');
    assert.equal((await now()).notes.length, 0, 'Insert on a note removes it');
    // Far off to the side: the lane goes along.
    for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
    s = await now();
    assert.equal(s.at.key, 110);
    assert.ok(await page.evaluate(() => window.WaveApp.wideLane().places.has(110)));
    for (const key of ['End', 'ArrowDown']) await page.keyboard.press(key);
    assert.equal((await now()).at.tick, 4 * BAR - STEP);
  });

  await t.test('the box in the bar: a new note\'s length on a synth, and in a drum kit how many rows apart a click puts hits', async () => {
    await fresh();
    const box = '#new-note-rows', label = () => page.evaluate(() => document.getElementById('new-note').firstChild.nodeValue.trim());
    const type = async (text) => { await page.fill(box, ''); await page.focus(box); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
    await now();
    assert.deepEqual([await label(), await page.inputValue(box)], ['Length', '1']);
    await click(60, 0);
    assert.deepEqual(keysOf(await now()), [[0, 60, STEP]], 'one row to start with');
    await type('10');
    await click(64, 0);
    assert.deepEqual(keysOf(await now()).map(([, key, length]) => [key, length]), [[60, STEP], [64, 10 * STEP]]);
    // Dragging the end of a note changes only that note.
    await drag([60, STEP - 20], [60, 5 * STEP - 20]);
    await click(67, 0);
    let s = await now();
    assert.deepEqual([s.notes.map((n) => n.length), await page.inputValue(box)], [[5 * STEP, 10 * STEP, 10 * STEP], '10']);
    // Insert at the cursor uses it too.
    await page.focus('#grid');
    await page.keyboard.press('Escape'); // lets go of the new note, so that the arrows move the cursor
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Insert');
    s = await now();
    assert.deepEqual([s.notes.length, s.notes.at(-1).key, s.notes.at(-1).length], [4, 69, 10 * STEP], 'with Insert');
    // A drum kit has its own number, and a click there puts hits so many rows apart.
    await page.click('#btn-add-drums');
    await now(); // the box and its label are written when the page is drawn
    assert.deepEqual([await label(), await page.inputValue(box)], ['Every', '0']);
    await click(2, 0);
    assert.deepEqual((await now()).notes.map((n) => n.start), [0], '0 is one hit');
    await type('16');
    let before = (await now()).undo;
    await click(3, 4 * STEP);
    s = await now();
    const hitsOf = (state) => state.notes.filter((n) => n.key === 3).map((n) => n.start), length = await page.evaluate(() => window.WaveApp.length());
    const every = Array.from({ length: Math.ceil((length - 4 * STEP) / (16 * STEP)) }, (_, i) => (4 + 16 * i) * STEP);
    assert.deepEqual(hitsOf(s), every, 'every 16 rows from the click to the end');
    assert.equal(s.undo, before + 1, 'one undo step');
    await page.keyboard.press('Control+Z');
    // Dragged at once, they all move.
    before = (await now()).undo;
    await drag([3, 4 * STEP + 20], [3, 5 * STEP + 20]);
    s = await now();
    assert.deepEqual([hitsOf(s), s.undo], [every.map((t) => t + STEP), before + 1], 'a drag in the same press moves them all, in the same step');
    await page.keyboard.press('Control+Z');
    assert.deepEqual((await now()).notes.map((n) => n.start), [0]);
    // What is typed goes to the kind of track that was chosen when typing began.
    await page.fill(box, '');
    await page.focus(box);
    await page.keyboard.type('3');
    await page.click('#track-list li:first-child .pick');
    await now();
    assert.deepEqual([await label(), await page.inputValue(box)], ['Length', '10'], 'the synth keeps its own');
    await page.click('#track-list li:nth-child(2) .pick');
    await now();
    assert.deepEqual([await label(), await page.inputValue(box)], ['Every', '3'], 'the kit got what was typed there');
  });

  await t.test('the arrows beside the box step it with the mouse, and take no focus', async () => {
    await fresh();
    const box = '#new-note-rows', newNote = () => page.evaluate(() => ({ ...window.WaveApp.state.newNote }));
    await page.focus('#grid');
    const before = (await now()).undo;
    await page.click('#new-note-more');
    let s = await now();
    assert.deepEqual([await page.inputValue(box), (await newNote()).notes, s.focus], ['2', 2, 'grid'], 'one more, and the keys stay with the notes');
    await page.click('#new-note-more', { modifiers: ['Shift'] });
    await page.click('#new-note-fewer');
    assert.deepEqual([await page.inputValue(box), (await newNote()).notes], ['11', 11], 'ten with Shift, and one fewer');
    await click(60, 0);
    assert.deepEqual(keysOf(await now()), [[0, 60, 11 * STEP]], 'a note clicked in is as long as the box says');
    assert.equal((await now()).undo, before + 1, 'the arrows change no song, so only the note is an undo step');
    for (let i = 0; i < 2; i++) await page.click('#new-note-fewer', { modifiers: ['Shift'] });
    assert.deepEqual([await page.inputValue(box), (await newNote()).notes], ['1', 1], 'never below the lowest');
    // In the box, an arrow goes on from what is typed, and the box keeps the keys.
    await page.fill(box, '');
    await page.focus(box);
    await page.keyboard.type('5');
    await page.click('#new-note-more');
    s = await now();
    assert.deepEqual([await page.inputValue(box), (await newNote()).notes, s.focus], ['6', 6, 'new-note-rows']);
    await page.keyboard.press('Tab');
    assert.ok(!['new-note-fewer', 'new-note-more'].includes((await now()).focus), 'Tab goes past them: Up and Down in the box do what they do');
    // In a drum kit it is the box's other number, which can be 0, and the synth keeps its own.
    await page.click('#btn-add-drums');
    await now();
    await page.click('#new-note-fewer');
    assert.deepEqual([await page.inputValue(box), await newNote()], ['0', { notes: 6, hits: 0 }], 'Every stops at 0');
    await page.click('#new-note-more');
    assert.deepEqual([await page.inputValue(box), await newNote()], ['1', { notes: 6, hits: 1 }]);
  });

  await t.test('the help\'s example of Every: a hi-hat on every eighth, and a crash at the start of each bar', async () => {
    await fresh();
    await page.click('#btn-add-drums');
    await now();
    const pads = await page.evaluate(() => window.WaveSong.padsOf(window.WaveApp.track()).map((pad) => pad.name)), hat = pads.indexOf('Hat'), crash = pads.indexOf('Crash');
    const hitsOf = async (key) => (await now()).notes.filter((n) => n.key === key).map((n) => n.start / STEP);
    const every = async (text) => { await page.click('#new-note-rows', { clickCount: 3 }); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
    assert.deepEqual(await page.evaluate(() => [window.WaveApp.step(), window.WaveApp.length()]), [STEP, 64 * STEP], '4 rows per beat, and 4 bars of 4 beats');
    await every('2');
    await click(hat, 0);
    assert.deepEqual(await hitsOf(hat), Array.from({ length: 32 }, (_, i) => 2 * i), 'every eighth: every other row');
    await every('16');
    await click(crash, 0);
    assert.deepEqual(await hitsOf(crash), [0, 16, 32, 48], 'the first row of each bar');
  });

  await t.test('in the lists, patterns are moved and deleted, and so are tracks, with the buttons, the keys and a drag', async () => {
    await fresh();
    await page.click('#btn-pattern-add');
    await page.click('#pattern-list li:first-child .pick');
    await page.click('#btn-pattern-copy');
    let s = await now();
    assert.deepEqual([s.patterns, s.order], [['Pattern', 'Pattern 3', 'Pattern 2'], [2]], 'a copy lands after its original');
    assert.equal(await page.isDisabled('#btn-pattern-down'), false);
    await page.click('#btn-pattern-down');
    s = await now();
    assert.deepEqual([s.patterns, s.order, await page.isDisabled('#btn-pattern-down')], [['Pattern', 'Pattern 2', 'Pattern 3'], [2], true], 'Move down puts it last, and the song is as it was');
    await page.click('#btn-pattern-up');
    assert.deepEqual((await now()).patterns, ['Pattern', 'Pattern 3', 'Pattern 2']);
    // With the keys in the list: Shift and an arrow move it, and focus goes along.
    await page.focus('#pattern-list [aria-current]');
    await page.keyboard.press('Shift+ArrowUp');
    s = await now();
    const focused = () => page.evaluate(() => [...document.querySelectorAll('#pattern-list .pick')].indexOf(document.activeElement));
    assert.deepEqual([s.patterns, await focused()], [['Pattern 3', 'Pattern', 'Pattern 2'], 0]);
    // A drag puts it where it is dropped.
    const box = (n) => page.locator(`#pattern-list li:nth-child(${n})`).boundingBox();
    const [from, to] = [await box(1), await box(3)];
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 5 });
    await page.mouse.move(to.x + 20, to.y + to.height - 2, { steps: 2 });
    await page.mouse.up();
    assert.deepEqual((await now()).patterns, ['Pattern', 'Pattern 2', 'Pattern 3'], 'dragged last');
    // Delete on a row, and the bin.
    await page.focus('#pattern-list li:nth-child(2) .pick');
    await page.keyboard.press('Delete');
    s = await now();
    const chosen = await page.evaluate(() => [...document.querySelectorAll('#pattern-list .pick')].indexOf(document.querySelector('#pattern-list [aria-current]')));
    assert.deepEqual([s.patterns, await focused()], [['Pattern', 'Pattern 3'], chosen], 'focus stays in the list, on the chosen one');
    await page.click('#btn-patterns-delete');
    s = await now();
    assert.deepEqual([s.patterns.length, await page.isDisabled('#btn-patterns-delete'), await page.isDisabled('#btn-pattern-up')], [1, true, true], 'the last one stays');
    await page.click('#btn-add-drums');
    await page.click('#btn-add-sampler');
    const [, kit, sampler] = (await now()).tracks;
    await page.click('#btn-tracks-delete');
    assert.deepEqual((await now()).tracks, ['Synth', kit], 'the bin removes the chosen one, ' + sampler);
    await page.focus('#track-list li:first-child .pick');
    await page.keyboard.press('Delete');
    s = await now();
    assert.deepEqual([s.tracks, await page.isDisabled('#btn-tracks-delete')], [[kit], true], 'Delete on a row removes that one');
    assert.match(s.status, /^Deleted Synth\. Undo brings it back/);
    await page.keyboard.press('Control+Z');
    assert.deepEqual((await now()).tracks, ['Synth', kit], 'undo brings it back');
  });

  await t.test('in the lists, a Delete held down removes one row, Shift and an arrow move a track, and the keyboard stays in the list', async () => {
    await fresh();
    // A good number in the box takes back what was said about a wrong one.
    const status = () => page.evaluate(() => [document.getElementById('status').classList.contains('error'), document.getElementById('status').textContent]);
    await page.fill('#new-note-rows', '0');
    await page.keyboard.press('Enter');
    assert.deepEqual(await status(), [true, 'Length must be between 1 and 999.']);
    await page.fill('#new-note-rows', '6');
    await page.keyboard.press('Enter');
    assert.equal((await status())[0], false, 'no error after a good value');
    // But not another error, that came after the box was left (code review 2026-12-05-2, finding 2).
    await page.fill('#new-note-rows', '0');
    await page.keyboard.press('Escape');
    await page.fill('#new-note-rows', '0');
    await page.keyboard.press('Tab');
    await page.evaluate(() => window.WaveApp.setStatus('Something else went wrong.', true));
    await page.fill('#new-note-rows', '1');
    await page.keyboard.press('Enter');
    assert.deepEqual(await status(), [true, 'Something else went wrong.'], 'an error that is not about the box stays');
    await page.evaluate(() => window.WaveApp.setStatus('Ready'));
    // The line where a dragged row goes is seen also just above the chosen row.
    for (let i = 0; i < 3; i++) await page.click('#btn-pattern-add');
    await page.click('#pattern-list li:nth-child(3) .pick');
    await now();
    const [a, b] = [await page.locator('#pattern-list li:nth-child(1)').boundingBox(), await page.locator('#pattern-list li:nth-child(2)').boundingBox()];
    await page.mouse.move(a.x + 60, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 60, a.y + a.height / 2 + 8, { steps: 3 });
    await page.mouse.move(b.x + 60, b.y + b.height * 0.8, { steps: 6 });
    await now();
    const line = await page.evaluate(() => {
      const li = document.querySelector('#pattern-list li.after'), r = li.getBoundingClientRect();
      return { x: Math.round(r.x + 120), y: Math.round(r.bottom), next: li.nextElementSibling.classList.contains('chosen'), colour: getComputedStyle(li).boxShadow.match(/rgb\((\d+), (\d+), (\d+)\)/).slice(1).map(Number) };
    });
    const shot = await page.screenshot({ clip: { x: line.x, y: line.y - 2, width: 1, height: 4 }, scale: 'css' });
    const pixels = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const c = document.createElement('canvas');
      [c.width, c.height] = [img.width, img.height];
      c.getContext('2d').drawImage(img, 0, 0);
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      return Array.from({ length: c.height }, (_, y) => [...d.slice(4 * y * c.width, 4 * y * c.width + 3)]);
    }, shot.toString('base64'));
    await page.mouse.up();
    assert.ok(line.next && pixels.some((px) => px.every((v, i) => Math.abs(v - line.colour[i]) < 12)), JSON.stringify([line, pixels]));
    // A Delete held down removes one row, in each list.
    for (const kind of ['synth', 'drums', 'sampler', 'synth']) await page.click('#btn-add-' + kind);
    for (let i = 0; i < 2; i++) await page.click('#btn-order-add');
    let s = await now();
    assert.deepEqual([s.tracks.length, s.patterns.length, s.order.length], [5, 4, 3]);
    const hold = async (selector, times) => {
      await page.focus(selector);
      for (let i = 0; i < times; i++) await page.keyboard.down('Delete'); // the second and later ones are repeats
      await page.keyboard.up('Delete');
    };
    await hold('#order-list li:first-child .pick', 4);
    await hold('#pattern-list li:first-child .pick', 4);
    await hold('#track-list li:first-child .pick', 6);
    s = await now();
    assert.deepEqual([s.tracks.length, s.patterns.length, s.order.length], [4, 3, 2], 'one row each, however long the key is held');
    // Shift and an arrow move a track, as they move a pattern, and the keyboard goes along.
    const focusIn = (id) => page.evaluate((list) => [...document.querySelectorAll('#' + list + ' .pick')].indexOf(document.activeElement), id), before = s.tracks;
    await page.focus('#track-list li:first-child .pick');
    await page.keyboard.press('Shift+ArrowDown');
    s = await now();
    assert.deepEqual([s.tracks, await focusIn('track-list')], [[before[1], before[0], ...before.slice(2)], 1]);
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Shift+ArrowUp');
    s = await now();
    assert.deepEqual([s.tracks, await focusIn('track-list')], [before, 0], 'and back, and no further');
    assert.doesNotMatch(s.status, /^Choose/, 'the key is not one for the notes');
    // A button in a list's head that turns itself off leaves the keyboard on the list's chosen row.
    const keyboardOn = () => page.evaluate(() => { const el = document.activeElement; return el.matches('.pick[aria-current]') ? el.closest('ul, ol').id : el.id || el.tagName; });
    for (const [list, row, button, presses] of [['pattern-list', 2, 'btn-pattern-up', 1], ['order-list', 2, 'btn-order-earlier', 1], ['track-list', 1, 'btn-tracks-delete', 3]]) {
      await page.click(`#${list} li:nth-child(${row}) .pick`);
      await settled(); // the button is on for the row with the next picture, and a disabled one takes no focus
      await page.focus('#' + button);
      for (let i = 0; i < presses; i++) await page.keyboard.press('Enter');
      await now();
      assert.deepEqual([await page.isDisabled('#' + button), await keyboardOn()], [true, list], button);
    }
  });

  await t.test('tracks and patterns are added, named, moved and deleted, and it can all be undone', async () => {
    await fresh();
    await page.click('#btn-add-synth');
    let s = await now();
    assert.deepEqual([s.tracks, s.at.track], [['Synth', 'Synth 2'], 5]);
    const before = s.undo;
    await page.keyboard.press('Alt+T');
    assert.equal((await now()).focus, 'track-name', 'one can type at once');
    await page.keyboard.type('Big bass z');
    s = await now();
    assert.deepEqual([s.tracks, s.notes.length, s.playing], [['Synth', 'Big bass z'], 0, false], 'a space and letters in a name are only that');
    await page.keyboard.press('Enter');
    assert.equal((await now()).undo, before + 1, 'a name is one undo step');
    assert.equal(await page.evaluate(() => document.querySelectorAll('details.menu[open]').length), 0, 'and Enter closes the menu');
    await page.click('#menu-track > summary');
    await page.click('#btn-track-left');
    assert.deepEqual((await now()).tracks, ['Big bass z', 'Synth']);
    await page.click('#menu-track > summary'); // a command closes its menu
    await page.selectOption('#track-colour', '6');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Tab');
    assert.equal((await now()).at.track, 1);
    await page.click('#btn-pattern-add');
    await page.click('#btn-pattern-copy');
    s = await now();
    assert.deepEqual([s.patterns, s.order], [['Pattern', 'Pattern 2', 'Pattern 3'], [2]]);
    assert.equal(s.at.place, null);
    await page.click('#btn-order-add');
    await page.click('#btn-order-add');
    s = await now();
    const last = s.at.pattern;
    assert.deepEqual([s.order, s.at.place], [[2, last, last], 2]);
    // In the song: the arrows choose a place, with Shift they move it, and Delete takes it out.
    await page.focus('#order-list [aria-current]');
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    s = await now();
    assert.deepEqual([s.order, s.at.place, s.at.pattern], [[last, 2, last], 1, 2]);
    await page.keyboard.press('Delete');
    assert.deepEqual((await now()).order, [last, last]);
    const steps = (await now()).undo;
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+Z');
    s = await now();
    assert.deepEqual([s.tracks, s.patterns, s.order, await unsaved()], [['Synth'], ['Pattern'], [2], false], 'the empty song again, with nothing to save');
  });

  await t.test('a number is used when one is done with it, what it cannot be is refused in words, and Escape takes it back', async () => {
    await fresh();
    const box = async (id) => [await page.inputValue(id), await page.getAttribute(id, 'aria-invalid')];
    await page.click('#song-tempo');
    await page.keyboard.press('Control+A');
    for (const digit of '200') {
      await page.keyboard.type(digit);
      assert.equal((await now()).tempo, 120, 'not on its way there');
    }
    await page.keyboard.press('Enter');
    let s = await now();
    assert.deepEqual([s.tempo, s.undo, s.focus], [200, 1, 'BODY'], 'and the letters play again');
    await page.click('#song-tempo');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
    assert.equal((await now()).tempo, 203, 'at once with Up and Down');
    await page.click('#song-place');
    assert.equal((await now()).undo, 2, 'which is one step');
    await page.fill('#song-tempo', '1000');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([s.tempo, s.focus, s.status], [203, 'song-tempo', 'Tempo must be between 20 and 400.']);
    assert.deepEqual(await box('#song-tempo'), ['1000', 'true']);
    await page.click('#song-place');
    s = await now();
    assert.deepEqual([s.tempo, s.status], [203, 'Tempo must be between 20 and 400.'], 'it is still said when the box shows the old one');
    assert.deepEqual(await box('#song-tempo'), ['203', null]);
    await page.fill('#song-tempo', '99');
    await page.keyboard.press('Escape');
    assert.deepEqual([await box('#song-tempo'), (await now()).tempo], [['203', null], 203]);
    await page.click('#song-place');
    // In a menu: 12 bars are never 1, where the playhead could not stay.
    await page.evaluate(() => window.WaveApp.visit({ tick: 2 * 3840 }));
    await page.click('#menu-pattern > summary');
    await page.fill('#pattern-bars', '20');
    await page.keyboard.press('Enter');
    assert.equal((await now()).status, 'Bars must be between 1 and 16.');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('12');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([s.at.tick, await page.evaluate(() => [window.WaveApp.pattern().bars, document.querySelectorAll('details.menu[open]').length])], [2 * 3840, [12, 0]]);
    // A save has what is still being typed.
    await page.fill('#song-tempo', '90');
    await page.evaluate(() => window.WaveApp.takeTyped());
    assert.equal((await now()).tempo, 90);
    await page.click('#song-place');
  });

  await t.test('the arrows in the edge of Tempo change the song at once with the keys left on the grid, and a quick row of clicks is one undo step', async () => {
    await fresh();
    await page.focus('#grid');
    const before = (await now()).undo;
    for (let i = 0; i < 3; i++) await page.click('#song-tempo ~ .spin-up');
    await page.click('#song-tempo ~ .spin-down', { modifiers: ['Shift'] });
    let s = await now();
    assert.deepEqual([s.tempo, s.focus, await page.inputValue('#song-tempo')], [113, 'grid', '113'], 'three up, ten down with Shift, and the keys stay with the notes');
    await page.waitForFunction((n) => window.AudioEditor.state.work.songHistory.undo.length === n, before + 1, { timeout: 5000 });
    await page.waitForTimeout(700); // longer than a quiet wheel (store.js), so a second step would have come by now
    s = await now();
    assert.equal(s.undo, before + 1, 'kept as one step, though the box was never left');
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).tempo, 120, 'which one Ctrl+Z takes back');
  });

  await t.test('the song in the help can be built click by click, and a place can be put anywhere', async () => {
    await fresh();
    const names = () => page.evaluate(() => [...document.querySelectorAll('#order-list .name')].map((one) => one.textContent).join(' '));
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (song) => {
        const s = Song.addPattern(Song.addPattern(song).song).song;
        return Song.setOrder({ ...s, patterns: s.patterns.map((p, i) => ({ ...p, name: ['Intro', 'Verse', 'Chorus'][i] })) }, []);
      });
    });
    const tops = () => page.evaluate(() => ['btn-add-synth', 'btn-pattern-add', 'btn-order-add'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top)));
    const before = await tops();
    for (const name of ['Intro', 'Verse', 'Verse', 'Chorus', 'Verse', 'Chorus']) {
      await page.click('#pattern-list .pick:has-text("' + name + '")');
      await page.click('#btn-order-add');
    }
    let s = await now();
    assert.deepEqual([await names(), s.at.place, s.status], ['Intro Verse Verse Chorus Verse Chorus', 5, 'Added Chorus as place 6']);
    await page.click('#btn-pattern-copy');
    await page.click('#btn-add-synth');
    await now();
    assert.deepEqual(await tops(), before, 'and nothing has moved');
    // Dragged: one step to the right, last over the half that is after, and last over the empty part.
    await page.evaluate(() => window.WaveApp.changeSong('x', (song) => window.WaveSong.setOrder(song, song.patterns.slice(0, 3).map((p) => p.id))));
    const put = async (from, to, part) => {
      await now();
      const target = page.locator('#order-list > li').nth(to), { width, height } = await target.boundingBox();
      await page.locator('#order-list > li').nth(from).dragTo(target, { targetPosition: { x: width * part, y: height / 2 } });
      await now();
      return names();
    };
    await now();
    const start = (await names()).split(' ');
    assert.equal(await put(0, 1, 0.8), [start[1], start[0], start[2]].join(' '));
    assert.equal(await put(0, 2, 0.8), [start[0], start[2], start[1]].join(' '));
    assert.equal(await put(2, 0, 0.2), [start[1], start[0], start[2]].join(' '));
    const { height } = await page.locator('#order-list').boundingBox();
    await page.locator('#order-list > li').first().dragTo(page.locator('#order-list'), { targetPosition: { x: 60, y: height - 12 } });
    s = await now();
    assert.deepEqual([await names(), s.at.place, s.status], [[start[0], start[2], start[1]].join(' '), 2, 'Moved ' + start[1] + ' to place 3']);
    // And with clicks.
    assert.deepEqual([await page.isDisabled('#btn-order-later'), await page.isDisabled('#btn-order-earlier')], [true, false]);
    await page.click('#btn-order-earlier');
    assert.equal((await now()).at.place, 1);
    await page.click('#btn-order-remove');
    s = await now();
    assert.deepEqual([await names(), s.at.place], [[start[0], start[2]].join(' '), 1]);
    assert.match(s.status, /^Removed .+ from place 2\. The pattern itself is still there$/);
    await page.click('#btn-order-remove');
    await page.click('#btn-order-remove');
    s = await now();
    assert.deepEqual([s.order, s.at.place, await page.isDisabled('#btn-order-remove')], [[], null, true]);
  });

  await t.test('a menu that begins with a name has it ready, deleting is never the first thing, and Space plays after it', async () => {
    await fresh();
    await page.click('#btn-pattern-add');
    await page.mouse.click(700, 500); // the mouse was used last
    await page.keyboard.press('Control+Z');
    const was = (await now()).focus;
    assert.notEqual(was, 'SUMMARY');
    await page.keyboard.press('Alt+P');
    assert.deepEqual([(await now()).focus, await page.evaluate(() => getSelection().toString())], ['pattern-name', 'Pattern 2']);
    await page.keyboard.press('Enter');
    let s = await now();
    // Not on the heading, where Space opened the menu again (UX review 2026-12-06, L4).
    assert.deepEqual([s.patterns, s.focus], [['Pattern', 'Pattern 2'], was], 'nothing was deleted, and the keyboard is back where it was');
    await page.keyboard.press('Space');
    assert.equal((await now()).playing, true, 'Space plays after Alt and the letter too');
    await page.keyboard.press('Space');
    assert.equal((await now()).playing, false);
    await page.keyboard.press('Alt+F');
    const ring = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.deepEqual([(await now()).focus, await ring()], ['btn-open', 'solid']);
    await page.keyboard.press('Escape');
    // A menu of commands too: the menu bar's Escape put it on the heading (UX review 2026-12-06, second round, L1).
    assert.equal((await now()).focus, was, 'File and Escape');
    await page.keyboard.press('Space');
    assert.equal((await now()).playing, true, 'Space plays after File and Escape');
    await page.keyboard.press('Space');
    for (const end of ['Enter', 'Escape']) {
      await page.click('#menu-pattern > summary');
      await page.waitForFunction(() => document.activeElement.id === 'pattern-name');
      await page.keyboard.type('Verse');
      await page.keyboard.press(end);
      s = await now();
      assert.deepEqual([s.focus, s.patterns[1], await page.isVisible('#pattern-name')], ['grid', 'Verse', false], end);
      await page.keyboard.press('Space');
      assert.equal((await now()).playing, true, end);
      await page.keyboard.press('Space');
    }
    for (const [id, name] of [['menu-pattern', 'Pattern'], ['menu-track', 'Track'], ['menu-song', 'Song'], ['menu-split', 'Split']]) {
      assert.equal(await page.getAttribute('#' + id + ' > summary', 'aria-label'), name);
    }
  });

  await t.test('the frame at the pointer is where a click puts the note, also when the grid has rolled under it', async () => {
    await fresh();
    const { x, y } = await spot(64, 6 * STEP + 30);
    await page.mouse.move(x, y);
    const pointed = () => page.evaluate(() => window.WaveApp.pointedAt());
    assert.deepEqual(await pointed(), { key: 64, start: 6 * STEP });
    await page.mouse.wheel(0, 100);
    await page.waitForFunction((tick) => window.WaveApp.at().tick === tick, 3 * STEP);
    const there = await pointed();
    assert.deepEqual(there, { key: 64, start: 9 * STEP });
    await page.mouse.click(x, y);
    assert.equal((await now()).notes[0].start, there.start);
    assert.equal(await pointed(), null, 'there is a note there now');
  });

  await t.test('one can see where the keyboard is: on a pressed button, on the chosen place, and on the grid', async () => {
    await fresh();
    const colours = (selector) => page.evaluate((s) => {
      const style = getComputedStyle(document.querySelector(s));
      return [style.outlineColor, style.backgroundColor, style.outlineStyle];
    }, selector);
    await page.click('#btn-metronome'); // pressed, as Loop pattern is
    await page.focus('#mode-edit');
    for (const id of ['btn-song-loop', 'btn-metronome']) {
      while ((await now()).focus !== id) await page.keyboard.press('Tab');
      const [line, ground, style] = await colours('#' + id);
      assert.ok(style === 'solid' && line !== ground, id + ': ' + line + ' on ' + ground);
    }
    await page.click('#btn-metronome');
    await page.focus('#order-list [aria-current]');
    const [line, ground] = await colours('#order-list [aria-current]');
    assert.notEqual(line, ground);
    // On the grid it is for those who work with the keyboard, not for what plays.
    const shown = () => page.evaluate(() => window.WaveApp.cursorShown());
    await click(60, 50);
    for (const key of ['z', ' ', 'Shift', ' ']) {
      await page.keyboard.press(key);
      assert.equal(await shown(), false, 'after ' + JSON.stringify(key));
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowDown');
    assert.equal(await shown(), true);
    await click(62, 2000);
    assert.equal(await shown(), false);
    await page.focus('#mode-edit');
    await page.keyboard.press('F6');
    assert.deepEqual([(await now()).focus, await shown()], ['grid', true]);
  });

  await t.test('with the keyboard alone: every row is told apart, some notes can be chosen, and the cursor goes along', async () => {
    await fresh();
    await page.focus('#btn-song-loop');
    await page.keyboard.press('F6');
    const said = async () => { await now(); return page.textContent('#grid-text'); };
    const seen = [await said()];
    assert.equal(seen[0], 'C4 at 1.1, row 1 of 4, empty', 'also before anything is pressed');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowDown');
      seen.push(await said());
    }
    assert.equal(new Set(seen).size, 5, seen.join(' / '));
    // Three notes, and two of them chosen.
    await page.keyboard.press('Home');
    for (let i = 0; i < 3; i++) for (const key of ['Insert', 'ArrowDown']) await page.keyboard.press(key);
    await page.keyboard.press('Home');
    await page.keyboard.press('Control+Enter');
    await page.keyboard.press('Control+Enter');
    await page.keyboard.press('Control+Enter');
    assert.deepEqual((await now()).at.chosen, [0]);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    let s = await now();
    assert.deepEqual([s.notes[0].key, s.at.key], [62, 62], 'the cursor goes along with its note');
    await page.keyboard.press('Escape');
    assert.match(await said(), /^D4 at 1\.1, row 1 of 4, 1 row long/);
    await page.keyboard.press('Delete');
    s = await now();
    assert.equal(s.notes.length, 2, 'Delete removes the one at the cursor');
    await page.keyboard.press('Delete');
    assert.match((await now()).status, /^Choose a note first/);
    // Not many stops for Tab, however many tracks there are.
    const stops = () => page.evaluate(() => [...document.querySelectorAll('button, input, select, a, summary, canvas')]
      .filter((el) => el.tabIndex >= 0 && !el.disabled && el.checkVisibility() && !el.closest('.menu-panel')).length);
    const few = await stops();
    await page.evaluate(() => window.WaveApp.changeSong('x', (song) => { let t = song; while (t.tracks.length < 32) t = window.WaveSong.addTrack(t, 'synth').song; return t; }));
    await now();
    assert.ok(await stops() <= few + 1, few + ' and ' + await stops());
  });

  await t.test('the letters are a piano only while one wants them to be, and the lane shows the keys they play', async () => {
    await fresh();
    const held = () => page.evaluate(() => window.WaveApp.heldKeys());
    await page.keyboard.press('PageDown');
    await page.keyboard.press('PageDown');
    await page.keyboard.down('KeyZ');
    const [key] = await held();
    assert.deepEqual([key, await page.evaluate((k) => window.WaveApp.wideLane().places.has(k) && window.WaveApp.wideLane().places.has(k + 23), key)], [36, true]);
    await page.click('#btn-piano');
    assert.deepEqual([await held(), await page.getAttribute('#btn-piano', 'aria-pressed')], [[], 'false'], 'and what is held is let go');
    await page.keyboard.up('KeyZ');
    await page.keyboard.down('KeyZ');
    assert.deepEqual(await held(), []);
    await page.keyboard.up('KeyZ');
    await page.click('#btn-piano');
    for (let i = 0; i < 2; i++) await page.keyboard.press('PageUp');
  });

  await t.test('what is done with notes is in the Edit menu too, and a double-click opens their settings', async () => {
    await fresh();
    await click(60, 50);
    await page.keyboard.press('Escape');
    await now(); // the menu's commands follow the choice with the next picture
    const menu = async (id) => {
      await page.click('#menu-edit > summary');
      await page.click('#' + id);
    };
    await page.click('#menu-edit > summary');
    assert.deepEqual([await page.isDisabled('#btn-note-copy'), await page.isDisabled('#btn-note-all')], [true, false], 'nothing is chosen');
    await page.keyboard.press('Escape');
    await menu('btn-note-all');
    await menu('btn-note-duplicate');
    await page.waitForFunction(() => window.WaveApp.notes().length === 2);
    await menu('btn-note-settings');
    await page.waitForFunction(() => document.activeElement.id === 'note-strength');
    await page.fill('#note-length', '2.5');
    await page.keyboard.press('Enter');
    let s = await now();
    assert.deepEqual([s.notes.map((n) => n.length), await page.isVisible('#note-box')], [[240, 600], false]);
    await page.keyboard.press('Escape');
    const { x, y } = await spot(60, 30);
    await page.waitForTimeout(600);
    await page.mouse.dblclick(x, y);
    s = await now();
    assert.deepEqual([s.notes.length, s.at.chosen, await page.isVisible('#note-box')], [2, [0], true]);
    await page.keyboard.press('Escape');
    // A double-click where there is nothing only adds a note, and one on a narrow lane adds none.
    const empty = await spot(70, 3000);
    await page.mouse.dblclick(empty.x, empty.y);
    s = await now();
    assert.deepEqual([s.notes.length, await page.isVisible('#note-box')], [3, false]);
    await page.click('#btn-add-synth');
    await now();
    const lane = await page.evaluate(() => { const one = window.WaveApp.lanes().find((l) => !l.wide), box = document.getElementById('grid').getBoundingClientRect(); return { x: box.x + one.x + 90, y: box.y + 400 }; });
    await page.mouse.dblclick(lane.x, lane.y);
    s = await now();
    assert.deepEqual([s.at.track, s.notes.length], [1, 3]);
    // But a click somewhere else right after it is one of its own.
    const other = await page.evaluate(() => { const one = window.WaveApp.lanes().find((l) => !l.wide), box = document.getElementById('grid').getBoundingClientRect(); return { x: box.x + one.x + 90, y: box.y + 400 }; });
    await page.mouse.click(other.x, other.y);
    await now();
    await click(65, 5000);
    assert.equal((await now()).notes.length, 1);
    assert.ok((await page.getAttribute('#grid', 'title')).length > 20);
    // Nothing of this is in Edit.
    await page.keyboard.press('F2');
    await page.click('#menu-edit > summary');
    assert.equal(await page.isVisible('#btn-note-copy'), false);
    await page.keyboard.press('Escape');
    await page.keyboard.press('F3');
  });

  await t.test('Replace says what it removed, and counting in is said too', async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (s) => Song.changePattern({ ...s, tempo: 400 }, 2, () => ({ bars: 1 })));
      window.told = [];
      new MutationObserver(() => window.told.push(document.getElementById('status').textContent)).observe(document.getElementById('status'), { childList: true, characterData: true, subtree: true });
    });
    for (const row of [4, 8]) await click(72, row * STEP + 50);
    await page.selectOption('#record-how', 'replace');
    await page.keyboard.press('Control+R');
    await page.waitForFunction(() => window.WaveApp.notes().length === 0);
    await page.keyboard.press('Control+R');
    assert.equal((await now()).status, 'Removed 2 notes and recorded none. Undo takes it back (Ctrl+Z)');
    const told = await page.evaluate(() => window.told);
    assert.deepEqual(told.slice(0, 5), ['Counting in: 4', 'Counting in: 3', 'Counting in: 2', 'Counting in: 1', 'Recording. Press Record again (Ctrl+R) to stop.']);
    await page.selectOption('#record-how', 'add');
    // It plays already, so it starts at once. A key that is held is drawn as it grows.
    await page.keyboard.press('Control+R');
    assert.equal((await now()).status, 'Recording. Press Record again (Ctrl+R) to stop.');
    await page.keyboard.down('KeyZ');
    await page.waitForTimeout(100);
    const [one] = await page.evaluate(() => window.WaveApp.growing());
    assert.ok(one.key === 60 && one.length > 100, JSON.stringify(one));
    await page.keyboard.up('KeyZ');
    assert.deepEqual(await page.evaluate(() => window.WaveApp.growing()), []);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });

  await t.test('the metronome is for any playing in Compose, is off at first, and a press while it plays is sent at once', async () => {
    await fresh();
    const sent = () => page.evaluate(() => window.sent.splice(0).filter((m) => m.type === 'play' || m.type === 'clicks').map((m) => (m.type === 'play' ? 'play ' + m.options.clicks : 'clicks ' + m.on)));
    await page.evaluate(() => {
      window.sent = [];
      const { live } = window.WaveApp, send = live.send.bind(live);
      live.send = (message, transfer) => { window.sent.push(message); send(message, transfer); };
    });
    assert.equal(await page.getAttribute('#btn-metronome', 'aria-pressed'), 'false');
    await page.keyboard.press(' ');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    assert.deepEqual(await sent(), ['play false']);
    await page.click('#btn-metronome');
    assert.deepEqual(await sent(), ['clicks true'], 'heard from the next beat');
    await page.keyboard.press(' ');
    await page.keyboard.press(' ');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    assert.deepEqual(await sent(), ['play true'], 'and the next time it plays');
    // Sound and Mix have no button for it, so it is quiet there, also when the song plays on (UX review 2026-12-06-4, M3).
    await page.keyboard.press('F4');
    assert.deepEqual(await sent(), ['clicks false'], 'quiet in Sound while the song plays on');
    await page.keyboard.press('F5');
    assert.deepEqual(await sent(), ['clicks false'], 'and in Mix');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.WaveApp.isPlaying());
    await page.click('#btn-song-play');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    assert.deepEqual(await sent(), ['play false'], 'a song started in Mix');
    await page.keyboard.press('F3');
    assert.deepEqual(await sent(), ['clicks true'], 'back in Compose it knocks again');
    assert.equal(await page.getAttribute('#btn-metronome', 'aria-pressed'), 'true');
    await page.click('#btn-metronome');
    assert.deepEqual(await sent(), ['clicks false']);
    await page.keyboard.press('Escape');
  });

  await t.test('the song keeps 500 undo steps, where a sound keeps 50', async () => {
    await fresh();
    const tempos = await page.evaluate(() => {
      const { WaveApp: App, AudioEditor: W } = window, seen = [];
      for (let i = 0; i < 520; i++) App.changeSong('tempo', (s) => ({ ...s, tempo: 30 + i }));
      seen.push(App.song().tempo);
      for (let i = 0; i < 520; i++) W.undo();
      seen.push(App.song().tempo, W.state.work.songHistory.undo.length, W.state.work.songHistory.redo.length);
      return seen;
    });
    assert.deepEqual(tempos, [549, 49, 0, 500], 'back to the tempo before the 20 oldest');
    assert.equal(await page.evaluate(() => window.AudioEditor.state.history.limit), 50);
  });

  await t.test('names that are nearly the same are told apart, and long ones stay in their place', async () => {
    await sizePage(app, page);
    await fresh();
    const long = 'x'.repeat(80);
    await page.evaluate((name) => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (song) => { let t = song; while (t.tracks.length < 12) t = Song.addTrack(t, 'synth').song; return t; });
    }, long);
    await now();
    // Their ends are in view in the narrowest lanes.
    const ends = await page.evaluate(() => [...document.querySelectorAll('.lane-head:not(.wide) .name')].map((el) => {
      const end = el.lastElementChild.getBoundingClientRect(), box = el.closest('.lane-head').getBoundingClientRect();
      return [el.lastElementChild.textContent, end.width > 0 && end.right <= box.right + 1];
    }));
    assert.equal(new Set(ends.map(([text]) => text)).size, ends.length, JSON.stringify(ends));
    assert.ok(ends.every(([, inside]) => inside), JSON.stringify(ends));
    await page.evaluate((name) => window.WaveApp.changeSong('x', (s) => ({ ...s, tracks: s.tracks.map((one) => ({ ...one, name, mix: { ...one.mix, mute: true } })) })), long);
    await page.keyboard.press('F5');
    await now();
    const inside = await page.evaluate(() => {
      const note = document.getElementById('render-note');
      return [note.scrollWidth <= note.clientWidth, note.scrollHeight <= note.clientHeight, note.textContent];
    });
    assert.deepEqual(inside, [true, true, 'Nothing is heard: every track is silent because of mute and solo.']);
    await page.keyboard.press('F3');
  });

  await t.test('a slider has steps one can use, and nothing moves when a button changes its name', async () => {
    await fresh();
    const volume = () => page.evaluate(() => window.WaveApp.song().tracks[0].mix.volume);
    await page.locator('.lane-head.wide input.thin').first().focus();
    const { undo } = await now();
    for (let i = 0; i < 5; i++) await page.keyboard.down('ArrowRight');
    await page.keyboard.up('ArrowRight');
    assert.deepEqual([await volume(), (await now()).undo], [-3.5, undo + 1]);
    await page.keyboard.press('PageUp');
    assert.equal(await volume(), -0.5);
    await click(60, 50);
    await page.keyboard.press('F2');
    const at = () => page.evaluate(() => document.getElementById('btn-song-loop').getBoundingClientRect().x);
    const before = await at();
    await page.keyboard.press('Control+Space');
    await page.waitForFunction(() => document.getElementById('btn-song-play').textContent === 'Stop song');
    assert.equal(await at(), before);
    await page.keyboard.press('Escape');
    await page.keyboard.press('F3');
  });

  await t.test('Shift+Space plays from the start, also when it plays already', async () => {
    await fresh();
    await page.evaluate(() => window.WaveApp.visit({ tick: 9000 }));
    // Where the engine is told to begin, not where the playhead is when the test looks: a runner that stops for a while has
    // gone on (tick 5000 and more once on GitHub, 2026-12-10).
    await page.evaluate(() => {
      const { live } = window.WaveApp, send = live.send.bind(live);
      window.froms = [];
      live.send = (message, ...rest) => { if (message.type === 'play') window.froms.push(message.from); send(message, ...rest); };
    });
    await page.keyboard.press('Shift+Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying() && window.WaveApp.at().tick > 300);
    assert.deepEqual(await page.evaluate(() => window.froms), [0]);
    await page.evaluate(() => { delete window.WaveApp.live.send; });
    await page.evaluate(() => window.WaveApp.visit({ tick: 9000 }));
    await page.waitForFunction(() => window.WaveApp.at().tick > 9000);
    await page.keyboard.press('Shift+Space');
    await page.waitForFunction(() => window.WaveApp.at().tick < 2000);
    await page.keyboard.press('Space');
    assert.equal((await now()).playing, false);
  });

  // Each slider in a lane head put two listeners on the window that stayed when the head went, and kept it alive (code
  // review 2026-12-06, 3.8). store.js has one pair for all of them now.
  await t.test('lanes that come and go leave no listeners on the window', async () => {
    await fresh();
    await page.evaluate(() => {
      const { addEventListener: add, removeEventListener: remove } = window;
      window.listening = 0;
      window.addEventListener = function (type, ...rest) { if (type.startsWith('pointer')) window.listening++; return add.call(window, type, ...rest); };
      window.removeEventListener = function (type, ...rest) { if (type.startsWith('pointer')) window.listening--; return remove.call(window, type, ...rest); };
    });
    const sliders = () => page.locator('.lane-head input.thin').count(), first = await sliders();
    for (let i = 0; i < 3; i++) {
      await page.click('#btn-add-synth');
      await now();
      assert.ok(await sliders() > first, 'a lane came, with its sliders');
      await page.keyboard.press('Control+Z');
      await now();
    }
    const left = await page.evaluate(() => { delete window.addEventListener; delete window.removeEventListener; return window.listening; });
    assert.deepEqual([await sliders(), left], [first, 0]);
  });

  await t.test('mute, solo and the sliders of a lane, and a click on a narrow lane makes it the wide one', async () => {
    await fresh();
    await page.click('#btn-add-synth');
    await now();
    const mix = () => page.evaluate(() => window.WaveApp.song().tracks.map((one) => [one.mix.mute, one.mix.solo, one.mix.volume]));
    await page.click('.lane-head.wide button[aria-label="Solo Synth 2"]');
    await page.click('.lane-head:not(.wide) button.ic-speaker-high');
    assert.deepEqual(await mix(), [[true, false, -6], [false, true, -6]]);
    await page.keyboard.press('F5');
    await now();
    assert.match(await page.textContent('#render-note'), /Not heard \(mute and solo\): Synth\.$/);
    await page.keyboard.press('F3');
    await now();
    const undo = (await now()).undo;
    await page.locator('.lane-head.wide input.thin').first().fill('1000');
    assert.deepEqual([(await mix())[1][2], (await now()).undo], [12, undo + 1]);
    await page.click('.lane-head:not(.wide) .name');
    assert.equal((await now()).at.track, 1);
    const { x, y } = await page.evaluate(() => {
      const box = document.getElementById('grid').getBoundingClientRect(), lane = window.WaveApp.lanes().find((one) => !one.wide);
      return { x: box.x + lane.x + 20, y: box.y + 300 };
    });
    await page.mouse.click(x, y);
    const s = await now();
    assert.deepEqual([s.at.track, s.notes.length], [5, 0], 'a click there draws nothing');
  });

  await t.test('what is chosen is rolled into view in the lists and the lanes', async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (song) => {
        let s = song;
        while (s.tracks.length < 32) s = Song.addTrack(s, 'synth').song;
        while (s.patterns.length < 40) s = Song.addPattern(s).song;
        return Song.setOrder(s, Array.from({ length: 200 }, (_, i) => s.patterns[i % 40].id));
      });
      App.visit({ place: 155, track: App.song().tracks[30].id });
    });
    await now();
    const inView = (inner, outer) => page.evaluate(([a, b]) => {
      const x = document.querySelector(a).getBoundingClientRect(), y = document.querySelector(b).getBoundingClientRect();
      return x.top >= y.top - 1 && x.bottom <= y.bottom + 1 && x.left >= y.left - 1 && x.right <= y.right + 1;
    }, [inner, outer]);
    for (const list of ['#track-list', '#pattern-list', '#order-list']) assert.ok(await inView(list + ' .chosen', list), list);
    assert.ok(await inView('.lane-head.wide', '#lanes'));
    assert.equal(await page.evaluate(() => document.querySelector('.lane-head.wide').clientWidth), 560);
  });

  await t.test('the wheel moves the playhead by rows, with Ctrl it changes them, and over the keyboard the octaves', async () => {
    await fresh();
    const { x, y } = await spot(60, 0);
    await page.mouse.move(x, y + 40);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction((tick) => window.WaveApp.at().tick === tick, 3 * STEP);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => window.AudioEditor.state.rows === 6);
    await page.keyboard.up('Control');
    assert.equal(await page.inputValue('#rows-per-beat'), '6');
    const low = () => page.evaluate(() => window.WaveApp.wideLane().low);
    const before = await low();
    await page.hover('#keyboard', { position: { x: 100, y: 20 } });
    await page.mouse.wheel(0, 100);
    await page.waitForFunction((was) => window.WaveApp.wideLane().low === was + 12, before);
  });

  await t.test('Space plays the pattern round and round, and the playhead goes along', async () => {
    await fresh();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      App.changeSong('x', (s) => WaveSong.changePattern({ ...s, tempo: 400 }, 2, () => ({ bars: 1 })));
    });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.at().tick > 1000);
    assert.equal(await page.textContent('#btn-song-play'), 'Stop song');
    const ticks = await page.evaluate(async () => {
      const out = [], start = performance.now();
      while (performance.now() - start < 1200) { // however often the screen is drawn
        out.push(window.WaveApp.at().tick);
        await new Promise((r) => requestAnimationFrame(r));
      }
      return out;
    });
    assert.ok(ticks.some((tick, i) => i && tick < ticks[i - 1]), 'it goes round (a turn is 0.6 s)');
    assert.ok(ticks.every((tick) => tick >= 0 && tick < BAR));
    // A shorter or longer pattern while it plays.
    await page.evaluate(() => window.WaveApp.changeSong('x', (s) => window.WaveSong.changePattern(s, 2, () => ({ bars: 2 }))));
    await page.waitForFunction((bar) => window.WaveApp.at().tick > bar, BAR);
    await page.keyboard.press('Space');
    const s = await now();
    assert.deepEqual([s.playing, s.at.tick > 0], [false, true], 'it stays where it stopped');
    assert.equal(await page.textContent('#btn-song-play'), 'Play song');
  });

  await t.test('without Loop pattern the song plays, shows each pattern, and stops at its end', async () => {
    await fresh();
    await page.click('#btn-pattern-add');
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      const [a, b] = App.song().patterns.map((p) => p.id);
      App.changeSong('x', (s) => WaveSong.setOrder({ ...s, tempo: 400, patterns: s.patterns.map((p) => ({ ...p, bars: 1 })) }, [a, b, a]), { place: 0 });
      window.seen = [];
    });
    await page.click('#btn-song-loop');
    await page.evaluate(() => {
      const look = () => {
        const { place, pattern } = window.WaveApp.at(), text = place + ':' + pattern;
        if (window.seen[window.seen.length - 1] !== text) window.seen.push(text);
        if (window.WaveApp.isPlaying()) requestAnimationFrame(look);
      };
      window.WaveApp.toggleSong();
      look();
    });
    await page.waitForFunction(() => !window.WaveApp.isPlaying());
    const [a, b] = (await now()).order;
    assert.deepEqual(await page.evaluate(() => window.seen), ['0:' + a, '1:' + b, '2:' + a]);
    await page.click('#btn-song-loop');
    // It goes on in Edit, where its button is there now.
    await page.keyboard.press('Space');
    await page.keyboard.press('F2');
    assert.deepEqual([(await now()).playing, await page.isVisible('#btn-song-play')], [true, true]);
    await page.keyboard.press('Control+Space');
    assert.equal((await now()).playing, false);
    await page.keyboard.press('F3');
  });

  await t.test('the letters play the keys, but not in a box, and no key is left hanging', async () => {
    await fresh();
    const held = () => page.evaluate(() => window.WaveApp.heldKeys());
    await page.keyboard.down('KeyZ');
    await page.keyboard.down('KeyE');
    assert.deepEqual(await held(), [60, 76]);
    await page.keyboard.up('KeyZ');
    assert.deepEqual(await held(), [76]);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.deepEqual(await held(), []);
    await page.keyboard.up('KeyE');
    await page.keyboard.press('PageUp');
    await page.keyboard.down('KeyZ');
    assert.deepEqual(await held(), [72]);
    await page.keyboard.press('F2');
    assert.deepEqual(await held(), [], 'nor when Compose is left');
    await page.keyboard.up('KeyZ');
    await page.keyboard.press('F3');
    await page.keyboard.press('PageDown');
    await page.focus('#rows-per-beat');
    await page.keyboard.down('KeyZ');
    assert.deepEqual(await held(), []);
    await page.keyboard.up('KeyZ');
    assert.equal((await now()).notes.length, 0, 'nothing is written without Record');
  });

  // A bar is 1.5 s, at about a hand's pace. At 400 beats a minute (0.6 s), a runner that stopped for half a second had passed
  // what the test waited for: the count-in, or a note that was to be recorded over (four tests on GitHub, 2026-12-10 and 11).
  const fast = (tempo = TEMPO) => page.evaluate((t) => {
    const { WaveApp: App, WaveSong } = window;
    App.changeSong('x', (s) => WaveSong.changePattern({ ...s, tempo: t }, 2, () => ({ bars: 2 })));
  }, tempo);
  const TICKS_A_MS = (TEMPO * PPQ) / 60000;
  const play = async (code, ms) => {
    await page.keyboard.down(code);
    await page.waitForTimeout(ms);
    await page.keyboard.up(code);
  };

  await t.test('Record counts in, writes what is played on the nearest rows, and is one undo step', async () => {
    await fresh();
    await fast();
    // What the status line said as it was said: on GitHub's runner the first Record took 0.6 s before the page could look.
    await page.evaluate(() => {
      const status = document.getElementById('status');
      window.said = [];
      window.sayings = new MutationObserver(() => window.said.push(status.textContent));
      window.sayings.observe(status, { subtree: true, childList: true, characterData: true });
    });
    await page.click('#btn-record');
    await page.waitForFunction(() => window.WaveApp.isRecording());
    await now(); // the button says so with the next picture (compose/fields.js)
    assert.equal(await page.getAttribute('#btn-record', 'aria-pressed'), 'true');
    assert.match(await page.evaluate(() => { window.sayings.disconnect(); return window.said.join('|'); }), /Counting in: [1-4]/);
    await play('KeyX', 30); // in the count-in
    await page.waitForFunction(() => window.WaveApp.at().tick > 400);
    // How long the page had the key down: a slow runner holds it longer than asked (1282 ticks for 120 ms once in CI, 2026-12-09).
    await page.evaluate(() => {
      window.keyTimes = {};
      for (const type of ['keydown', 'keyup']) document.addEventListener(type, (ev) => { if (ev.code === 'KeyZ') window.keyTimes[type] = ev.timeStamp; }, { capture: true, once: true });
    });
    await play('KeyZ', 120);
    await play('KeyC', 60);
    await page.waitForFunction(() => window.WaveApp.at().tick < 400); // once round, and what was played is kept
    await page.keyboard.press('Control+R');
    const s = await now();
    assert.deepEqual([s.recording, s.playing, s.status], [false, true, 'Recorded 2 notes']);
    assert.deepEqual(s.notes.map((n) => n.key), [60, 64]);
    assert.ok(s.notes.every((n) => n.start % STEP === 0 && n.length > 60), JSON.stringify(s.notes));
    // As long as the key was down, within 60 ms.
    const heldMs = await page.evaluate(() => window.keyTimes.keyup - window.keyTimes.keydown);
    assert.ok(Math.abs(s.notes[0].length / TICKS_A_MS - heldMs) < 60, JSON.stringify([s.notes[0].length, heldMs]));
    assert.equal(s.undo, 2);
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).notes.length, 0);
    await page.keyboard.press('Escape');
    assert.equal((await now()).playing, false);
  });

  await t.test('a key that is held when the recording ends is written, and what is recorded does not go away in the next round', async () => {
    await fresh();
    await fast();
    await tick('count-in', false);
    for (const row of [0, 8, 16, 24]) await click(72, row * STEP + 50);
    await page.selectOption('#record-how', 'replace');
    await page.keyboard.press('Control+R');
    await page.waitForFunction(() => window.WaveApp.isRecording());
    await page.waitForFunction(() => window.WaveApp.at().tick > 1000);
    await play('KeyZ', 60);
    let s = await now();
    assert.ok(s.notes.some((n) => n.key === 72 && n.start >= 16 * STEP) && !s.notes.some((n) => n.key === 72 && n.start === 0), 'only those that have been passed are gone: ' + JSON.stringify(keysOf(s)));
    await page.waitForFunction(() => window.WaveApp.at().tick > 6000);
    await page.waitForFunction(() => window.WaveApp.at().tick < 1500);
    await page.keyboard.down('KeyN');
    await page.waitForFunction(() => window.WaveApp.at().tick > 4000);
    await page.keyboard.press('Space');
    await page.keyboard.up('KeyN');
    s = await now();
    // Both as strong as a recorded note, so that they play the same layer of a sampler.
    assert.deepEqual([s.notes.map((n) => [n.key, n.strength]), s.recording, s.playing, s.status], [[[60, 0.8], [69, 0.8]], false, false, 'Recorded 2 notes and removed 4 notes. Undo takes it back (Ctrl+Z)']);
    await page.keyboard.press('Control+Z');
    assert.deepEqual((await now()).notes.map((n) => n.key), [72, 72, 72, 72]);
    await page.selectOption('#record-how', 'add');
    await tick('count-in', true);
  });

  await t.test('going somewhere else while recording with Replace removes nothing in between', async () => {
    await fresh();
    // 40 beats a minute: from 3840, where the recording starts, to the note at 6720 is 4.5 s. At 160 it was 1.1 s, and a GitHub
    // runner that stopped that long between Ctrl+R and Home recorded over the note, as Replace should (2026-12-11, PR 20).
    await fast(40);
    await tick('count-in', false);
    for (const row of [4, 12, 28]) await click(72, row * STEP + 50);
    await page.selectOption('#record-how', 'replace');
    await page.evaluate(() => window.WaveApp.visit({ tick: 3840 }));
    await page.keyboard.press('Control+R');
    await page.waitForFunction(() => window.WaveApp.isRecording());
    await page.keyboard.press('Home');
    await page.waitForFunction(() => window.WaveApp.at().tick > 100 && window.WaveApp.at().tick < 2400);
    const s = await now();
    await page.keyboard.press('Escape');
    assert.ok(s.notes.some((n) => n.start === 28 * STEP), JSON.stringify(keysOf(s)));
    await page.selectOption('#record-how', 'add');
    await tick('count-in', true);
  });

  await t.test('going to another track or pattern with a key held ends the recording: its note is written once, where it was played', async () => {
    for (const what of ['track', 'pattern', 'mode']) {
      await fresh();
      await fast();
      await page.click('#btn-add-synth');
      await page.click('#btn-pattern-add');
      await page.evaluate(() => window.WaveApp.visit({ track: 1, pattern: 2 }));
      const { undo } = await now();
      await tick('count-in', false);
      await page.keyboard.press('Control+R');
      await page.waitForFunction(() => window.WaveApp.isRecording());
      await play('KeyX', 60);
      // None of these makes another undo step of it.
      await page.keyboard.press('Home');
      await page.click('#keyboard', { position: { x: 300, y: 40 } });
      await play('KeyX', 60);
      await page.keyboard.down('KeyZ');
      await page.waitForTimeout(60);
      if (what === 'track') await page.keyboard.press('Control+Tab');
      else if (what === 'pattern') await page.click('#pattern-list li:nth-child(2) .pick');
      else await page.keyboard.press('F2');
      await page.keyboard.up('KeyZ');
      if (what === 'mode') await page.keyboard.press('F3');
      const s = await now();
      const written = await page.evaluate(() => window.WaveSong.notesOf(window.WaveApp.song(), 2, 1).map((n) => n.key));
      assert.deepEqual([written, s.recording, s.status], [[62, 62, 60], false, 'Recorded 3 notes'], what);
      assert.equal(s.undo, undo + 1, what + ': one undo step');
      assert.deepEqual(s.notes.length, what === 'mode' ? 3 : 0, 'and nothing where one is now');
      await page.evaluate(() => window.WaveApp.silence());
      await tick('count-in', true);
    }
  });

  await t.test('a key that is held down too long does its command once, and a held arrow is one undo step', async () => {
    await fresh();
    await click(60, 50);
    await page.keyboard.press('Control+C');
    const hold = async (key, times = 6) => {
      for (let i = 0; i < times; i++) await page.keyboard.down(key); // all but the first are repeats
      await page.keyboard.up(key);
    };
    const with2 = async (modifier, key) => {
      await page.keyboard.down(modifier);
      await hold(key);
      await page.keyboard.up(modifier);
    };
    await with2('Control', 'v');
    assert.equal((await now()).notes.length, 2);
    await with2('Control', 'd');
    assert.equal((await now()).notes.length, 3);
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await hold('Insert', 5);
    assert.equal((await now()).notes.length, 4);
    await page.keyboard.press('Control+A');
    const before = await now();
    await hold('ArrowDown');
    let s = await now();
    assert.deepEqual([s.notes[0].start - before.notes[0].start > 0, s.undo], [true, before.undo + 1]);
    await page.keyboard.press('Control+Z');
    assert.deepEqual(keysOf(await now()), keysOf(before));
    // With nothing chosen a held arrow goes on moving the playhead.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await hold('ArrowDown', 5);
    s = await now();
    assert.equal(s.at.tick, 5 * STEP);
  });

  await t.test('while it plays, only what changes on the page is written', async () => {
    await fresh();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.at().tick > 100);
    const written = await page.evaluate(async () => {
      const seen = new Map();
      // An element with no id is told by its tag, class and what changed, so that a failure says what was written.
      const named = (el, what) => el.id || el.tagName.toLowerCase() + '.' + el.className + (what ? ' @' + what : '');
      const watch = new MutationObserver((list) => { for (const { target, attributeName } of list) { const el = target.id ? target : target.parentElement, key = named(el, attributeName); seen.set(key, (seen.get(key) || 0) + 1); } });
      watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      await new Promise((r) => setTimeout(r, 1200));
      watch.disconnect();
      return Object.fromEntries(seen);
    });
    await page.keyboard.press('Space');
    // At 120 beats a minute, the place changes twice a second.
    assert.deepEqual(Object.keys(written), ['song-place'], JSON.stringify(written));
    assert.ok(written['song-place'] <= 8, JSON.stringify(written));
  });

  await t.test('deleting the pattern or the track that is recorded into ends the recording', async () => {
    await fresh();
    await fast();
    await page.click('#btn-pattern-add');
    await page.evaluate(() => window.WaveApp.record());
    await page.waitForFunction(() => window.WaveApp.isRecording());
    await page.keyboard.down('KeyZ');
    await page.click('#menu-pattern > summary');
    await page.click('#btn-pattern-delete');
    await page.keyboard.up('KeyZ');
    const s = await now();
    assert.deepEqual([s.recording, s.patterns], [false, ['Pattern']]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });

  await t.test('Render makes a new sound and shows it in Edit, exactly as long as the pattern when it loops', async () => {
    await fresh();
    await fast();
    await click(60, 50);
    await page.keyboard.press('F5');
    await page.click('#render-pattern');
    await page.click('#render-loop');
    await page.click('#btn-render');
    await page.waitForFunction(() => /^Rendered Pattern\.wav/.test(document.getElementById('status').textContent));
    const sound = await page.evaluate(() => {
      const { doc, name, mode } = window.AudioEditor.state;
      return { name, mode, sr: doc.sr, channels: doc.chs.length, length: doc.chs[0].length, peak: doc.chs[0].reduce((most, x) => Math.max(most, Math.abs(x)), 0) };
    });
    assert.deepEqual({ ...sound, peak: 0 }, { name: 'Pattern.wav', mode: 'edit', sr: 44100, channels: 2, length: Math.round((8 * 60 * 44100) / TEMPO), peak: 0 });
    assert.ok(sound.peak > 0.02 && sound.peak < 0.95, String(sound.peak));
    assert.equal(await page.evaluate(() => document.querySelectorAll('details.menu[open]').length), 0);
    // Undo is the sound's own here, and the song is as it was.
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('F3');
    assert.equal((await now()).notes.length, 1);
    await page.keyboard.press('Control+Shift+E');
    const s = await now();
    assert.match(s.status, /^Only sounds are exported/);
    assert.deepEqual([s.mode, s.focus], ['mix', 'btn-render']);
    await page.keyboard.press('F3');
    await page.click('#menu-song > summary');
    await page.click('#btn-to-render');
    assert.equal((await now()).mode, 'mix');
  });

  await t.test('a render can be cancelled, and leaves nothing behind', async () => {
    const before = await page.evaluate(() => window.AudioEditor.state.work.sounds.length);
    await page.evaluate(() => window.WaveApp.changeSong('x', (s) => window.WaveSong.setOrder({ ...s, tempo: 20 }, Array(40).fill(2))));
    await page.click('#render-song');
    await page.click('#btn-render');
    await page.waitForFunction(() => /%/.test(document.getElementById('status').textContent));
    assert.equal(await page.textContent('#btn-render'), 'Cancel');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('lane-area').inert, document.getElementById('song-beats').disabled, document.querySelector('#modebar .tools').inert, document.getElementById('count-in').disabled]), [true, true, true, true]);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Render cancelled');
    assert.deepEqual(await page.evaluate(() => [window.AudioEditor.state.work.sounds.length, window.AudioEditor.state.busy]), [before, false]);
    assert.equal(await page.textContent('#btn-render'), 'Render and open in Edit');
    assert.equal(await page.evaluate(() => document.getElementById('lane-area').inert || document.getElementById('song-beats').disabled || document.getElementById('count-in').disabled), false);
    await page.keyboard.press('F3');
  });

  await t.test('the listening volume is for everything that is heard here, is kept, and is in no file', async () => {
    await fresh();
    const gains = () => page.evaluate(() => [window.WaveApp.live.volume.gain.value, window.WaveApp.listenGain().gain.value]);
    const near = (list, wanted) => list.forEach((x) => assert.ok(Math.abs(x - wanted) < 0.001, list + ', not ' + wanted));
    near(await gains(), 10 ** (-6 / 20)); // where it starts
    await page.locator('#listen-volume').fill('0');
    await page.waitForTimeout(300);
    near(await gains(), 0);
    await page.locator('#listen-volume').fill('1000');
    await page.waitForTimeout(300);
    near(await gains(), 1);
    assert.equal(await page.getAttribute('#listen-volume', 'aria-valuetext'), '0 dB');
    assert.deepEqual([(await now()).undo, await unsaved()], [0, false]);
    await page.locator('#listen-volume').fill('0');
    const project = await page.evaluate(() => JSON.stringify(window.WaveApp.song()));
    assert.ok(!/listen/.test(project));
    await page.reload();
    await page.waitForFunction(() => window.AudioEditor);
    assert.equal(await page.inputValue('#listen-volume'), '0');
    await page.keyboard.press('F3');
    await page.evaluate(() => window.WaveApp.live.open());
    near(await gains(), 0);
  });

  await t.test('Escape in Edit silences the song and what rings on, and so does opening other work', async () => {
    const ringing = () => page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      App.changeSong('x', (s) => Song.changeTrack({ ...s, returns: { ...s.returns, reverb: { ...s.returns.reverb, effects: s.returns.reverb.effects.map((fx) => ({ ...fx, settings: { ...fx.settings, decay: 20 } })) } } }, 1, () => ({ sends: { reverb: 1, delay: 0 } })));
      App.changeNotes('x', (list) => window.WaveNotes.add(list, { start: 0, length: 960, key: 60, strength: 1 }));
      window.loudest = 0;
      const { onAt } = App.live;
      App.live.onAt = (at) => { window.loudest = Math.max(window.loudest, at.peaks[at.peaks.length - 1]); window.last = at.peaks[at.peaks.length - 1]; onAt(at); };
      App.toggleSong();
    });
    const quiet = () => page.waitForFunction(() => window.last === 0, null, { timeout: 2000 });
    await fresh();
    await ringing();
    await page.waitForFunction(() => window.loudest > 0.01);
    await page.keyboard.press('F2');
    await page.keyboard.press('Control+Space');
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => window.last > 0.0001), 'it rings');
    await page.keyboard.press('Escape');
    await quiet();
    await page.keyboard.press('F3');
    // Stopped once it is heard: after a fixed 600 ms a slow runner had not begun to play, and nothing rang (2026-12-10).
    await page.evaluate(() => { window.loudest = 0; });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.loudest > 0.01);
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => window.last > 0.0001), 'it rings again');
    await page.evaluate(() => window.WaveApp.showWork(window.WaveApp.newWork()));
    await quiet();
  });

  await t.test('a song with far too many notes to see is still drawn at once', async () => {
    // Counted, not timed: GitHub's runner, with no graphics card, took 89 ms where John's computer takes 16 (2026-12-08).
    // A lane draws at most 2000 notes and lines of repeats (MOST_DRAWN in src/compose/grid.js), each a fill and at most
    // two outlines, whatever the song holds.
    const LANES = 12, MOST_DRAWN = 2000;
    const drawn = async (many) => {
      await fresh();
      return page.evaluate(([many, lanes]) => {
        const { WaveApp: App, WaveSong: Song } = window;
        const notes = Array.from({ length: many }, (_, i) => ({ start: (i % 64) * 240, length: 15000, key: 36 + (i % 48), strength: 0.5, repeat: 64 }));
        App.changeSong('x', (song) => {
          let s = song;
          while (s.tracks.length < lanes) s = Song.addTrack(s, 'synth').song;
          for (const { id } of s.tracks) s = Song.setNotes(s, 2, id, notes);
          return s;
        });
        App.showNow();
        const P = CanvasRenderingContext2D.prototype, { fillRect, strokeRect } = P;
        let calls = 0;
        P.fillRect = function (...args) { calls++; return fillRect.apply(this, args); };
        P.strokeRect = function (...args) { calls++; return strokeRect.apply(this, args); };
        try {
          App.drawGrid();
        } finally {
          Object.assign(P, { fillRect, strokeRect });
        }
        return { calls, notes: App.song().tracks.reduce((sum, track) => sum + Song.notesOf(App.song(), 2, track.id).length, 0) };
      }, [many, LANES]);
    };
    const empty = await drawn(0), full = await drawn(5000);
    assert.equal(full.notes, LANES * 5000, 'the song holds every note');
    assert.ok(full.calls - empty.calls <= LANES * 3 * MOST_DRAWN, `${full.calls - empty.calls} rectangles for the notes`);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

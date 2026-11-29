'use strict';
// Compose in the real app: the modes, drawing notes with the mouse and the keyboard, the lists and boxes,
// playing, recording and Render. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, answerDialogs } = require('../../../tests/helpers/app.js');

const PPQ = 960, STEP = 240, BAR = 4 * PPQ;

test('Compose in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await answerDialogs(app, {});
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  const unsaved = () => page.evaluate(() => window.AudioEditor.unsaved());

  // The song and where one is in it, once everything has been shown.
  const now = () => page.evaluate(() => new Promise((resolve) => {
    const { WaveApp: App } = window;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const { state } = window.AudioEditor;
      resolve({
        mode: state.mode, notes: App.notes(), at: App.at(), tracks: App.song().tracks.map((one) => one.name), patterns: App.song().patterns.map((one) => one.name),
        order: App.song().order, tempo: App.song().tempo, undo: state.work.songHistory.undo.length, playing: App.isPlaying(), recording: App.isRecording(),
        status: document.getElementById('status').textContent, focus: document.activeElement.id || document.activeElement.tagName,
      });
    }));
  }));
  const keysOf = ({ notes }) => notes.map((n) => [n.start, n.key, n.length]);
  // Where a key and a tick are on the page.
  const spot = (key, tick) => page.evaluate(([k, at]) => {
    const { WaveApp: App } = window, lane = App.wideLane(), one = lane.keys.find((x) => x.key === k), box = document.getElementById('grid').getBoundingClientRect();
    return { x: box.x + lane.x + one.x + one.width / 2, y: box.y + App.headY() + (at - App.at().tick) * App.perTickY() };
  }, [key, tick]);
  const click = async (key, tick, options = {}) => { const { x, y } = await spot(key, tick); await page.mouse.click(x, y, options); };
  // Drags from one key and tick to another, in two steps, as a hand does.
  async function drag(from, to, { drop = true } = {}) {
    const a = await spot(...from), b = await spot(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    if (drop) await page.mouse.up();
  }
  // Starts over with an empty song, on its first track and pattern.
  const fresh = async () => {
    await page.evaluate(() => {
      const { WaveApp: App } = window;
      App.stopSong();
      App.showWork(App.newWork());
      App.setRows(4);
    });
    await now();
  };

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

  await t.test('a click puts a note in the row and on the key it is in, and the next one is as long', async () => {
    await click(60, 100);
    let s = await now();
    assert.deepEqual(keysOf(s), [[0, 60, STEP]]);
    assert.deepEqual([s.at.chosen, s.at.key, s.undo, s.notes[0].strength], [[0], 60, 1, 0.8]);
    assert.equal(await unsaved(), true);
    await page.keyboard.press('Shift+ArrowDown');
    await click(61, 2 * STEP + 10);
    s = await now();
    assert.deepEqual(keysOf(s), [[0, 60, STEP * 2], [STEP * 2, 61, STEP * 2]]);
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
    await page.keyboard.press('Control+Space');
    await page.click('#menu-pattern > summary');
    await page.click('#pattern-name');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Ver');
    await page.waitForFunction(() => window.WaveApp.at().pattern === 5);
    await page.keyboard.type('se');
    await page.keyboard.press('Enter');
    assert.deepEqual((await now()).patterns, ['Verse', 'Pattern 2']);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Space');
    await page.click('#btn-song-loop');
    if ((await now()).playing) await page.keyboard.press('Control+Space');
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
    assert.equal(await said(), 'D4 at 1.1, 1 row, strength 80 %');
    await page.keyboard.press('ArrowRight');
    await now();
    assert.equal(await said(), 'D#4 at 1.1, empty');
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

  await t.test('tracks and patterns are added, named, moved and deleted, and it can all be undone', async () => {
    await fresh();
    await page.click('#btn-track-add');
    let s = await now();
    assert.deepEqual([s.tracks, s.at.track], [['Synth', 'Synth 2'], 5]);
    const before = s.undo;
    await page.keyboard.press('Alt+T');
    await page.click('#track-name');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Big bass z');
    s = await now();
    assert.deepEqual([s.tracks, s.notes.length, s.playing], [['Synth', 'Big bass z'], 0, false], 'a space and letters in a name are only that');
    await page.keyboard.press('Enter');
    assert.equal((await now()).undo, before + 1, 'a name is one undo step');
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

  await t.test('a number box follows as one types, and refuses what it cannot be', async () => {
    await fresh();
    await page.click('#song-tempo');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('1');
    assert.equal((await now()).tempo, 120, 'on its way to 165');
    await page.keyboard.type('65');
    let s = await now();
    assert.deepEqual([s.tempo, await page.inputValue('#song-tempo')], [165, '165']);
    await page.keyboard.press('ArrowUp');
    await page.click('#song-place');
    s = await now();
    assert.deepEqual([s.tempo, s.undo], [166, 1], 'all of it is one step');
    await page.fill('#song-tempo', '9999');
    await page.click('#song-place');
    assert.deepEqual([(await now()).tempo, await page.inputValue('#song-tempo')], [166, '166']);
    // Saving while one still types has it all.
    await page.fill('#song-tempo', '90');
    await page.evaluate(() => window.WaveApp.keepChange());
    assert.equal((await now()).undo, 2);
  });

  await t.test('mute, solo and the sliders of a lane, and a click on a narrow lane makes it the wide one', async () => {
    await fresh();
    await page.click('#btn-track-add');
    await now();
    const mix = () => page.evaluate(() => window.WaveApp.song().tracks.map((one) => [one.mix.mute, one.mix.solo, one.mix.volume]));
    await page.click('.lane-head.wide button[aria-label="Solo Synth 2"]');
    await page.click('.lane-head:not(.wide) button.ic-speaker-high');
    assert.deepEqual(await mix(), [[true, false, -6], [false, true, -6]]);
    await page.click('#menu-song > summary');
    assert.equal(await page.textContent('#render-note'), 'Not heard (mute and solo): Synth');
    await page.keyboard.press('Escape');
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

  // A tempo so high that a bar is 0.6 s.
  const fast = () => page.evaluate(() => {
    const { WaveApp: App, WaveSong } = window;
    App.changeSong('x', (s) => WaveSong.changePattern({ ...s, tempo: 400 }, 2, () => ({ bars: 2 })));
  });
  const play = async (code, ms) => {
    await page.keyboard.down(code);
    await page.waitForTimeout(ms);
    await page.keyboard.up(code);
  };

  await t.test('Record counts in, writes what is played on the nearest rows, and is one undo step', async () => {
    await fresh();
    await fast();
    await page.click('#btn-record');
    await page.waitForFunction(() => window.WaveApp.isRecording());
    assert.equal(await page.getAttribute('#btn-record', 'aria-pressed'), 'true');
    assert.ok(await page.evaluate(() => window.WaveApp.countingIn(window.WaveApp.heardTick())) > 0);
    await play('KeyX', 30); // in the count-in
    await page.waitForFunction(() => window.WaveApp.at().tick > 400);
    await play('KeyZ', 120);
    await play('KeyC', 60);
    await page.waitForFunction(() => window.WaveApp.at().tick < 400); // once round, and what was played is kept
    await page.keyboard.press('Control+R');
    const s = await now();
    assert.deepEqual([s.recording, s.playing, s.status], [false, true, 'Recorded 2 notes']);
    assert.deepEqual(s.notes.map((n) => n.key), [60, 64]);
    assert.ok(s.notes.every((n) => n.start % STEP === 0 && n.length > 60), JSON.stringify(s.notes));
    // 120 ms at 400 beats a minute is 768 ticks.
    assert.ok(Math.abs(s.notes[0].length - 768) < 400, String(s.notes[0].length));
    assert.equal(s.undo, 2);
    await page.keyboard.press('Control+Z');
    assert.equal((await now()).notes.length, 0);
    await page.keyboard.press('Escape');
    assert.equal((await now()).playing, false);
  });

  await t.test('a key that is held when the recording ends is written, and what is recorded does not go away in the next round', async () => {
    await fresh();
    await fast();
    await page.click('#count-in'); // off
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
    assert.deepEqual([s.notes.map((n) => n.key), s.recording, s.playing, s.status], [[60, 69], false, false, 'Recorded 2 notes']);
    await page.keyboard.press('Control+Z');
    assert.deepEqual((await now()).notes.map((n) => n.key), [72, 72, 72, 72]);
    await page.selectOption('#record-how', 'add');
    await page.click('#count-in');
  });

  await t.test('going somewhere else while recording with Replace removes nothing in between', async () => {
    await fresh();
    await fast();
    await page.click('#count-in');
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
    await page.click('#count-in');
  });

  await t.test('going to another track or pattern with a key held ends the recording: its note is written once, where it was played', async () => {
    for (const what of ['track', 'pattern', 'mode']) {
      await fresh();
      await fast();
      await page.click('#btn-track-add');
      await page.click('#btn-pattern-add');
      await page.evaluate(() => window.WaveApp.visit({ track: 1, pattern: 2 }));
      const { undo } = await now();
      await page.click('#count-in');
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
      await page.click('#count-in');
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
      const watch = new MutationObserver((list) => { for (const { target } of list) { const el = target.id ? target : target.parentElement; seen.set(el.id, (seen.get(el.id) || 0) + 1); } });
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
    await page.click('#menu-song > summary');
    await page.selectOption('#render-what', 'pattern');
    await page.selectOption('#render-end', 'loop');
    await page.click('#btn-render');
    await page.waitForFunction(() => /^Rendered Pattern\.wav/.test(document.getElementById('status').textContent));
    const sound = await page.evaluate(() => {
      const { doc, name, mode } = window.AudioEditor.state;
      return { name, mode, sr: doc.sr, channels: doc.chs.length, length: doc.chs[0].length, peak: doc.chs[0].reduce((most, x) => Math.max(most, Math.abs(x)), 0) };
    });
    assert.deepEqual({ ...sound, peak: 0 }, { name: 'Pattern.wav', mode: 'edit', sr: 44100, channels: 2, length: Math.round((8 * 60 * 44100) / 400), peak: 0 });
    assert.ok(sound.peak > 0.02 && sound.peak < 0.95, String(sound.peak));
    assert.equal(await page.evaluate(() => document.querySelectorAll('details.menu[open]').length), 0);
    // Undo is the sound's own here, and the song is as it was.
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('F3');
    assert.equal((await now()).notes.length, 1);
    await page.keyboard.press('Control+Shift+E');
    assert.match((await now()).status, /^Only sounds are exported/);
  });

  await t.test('a render can be cancelled, and leaves nothing behind', async () => {
    const before = await page.evaluate(() => window.AudioEditor.state.work.sounds.length);
    await page.evaluate(() => window.WaveApp.changeSong('x', (s) => window.WaveSong.setOrder({ ...s, tempo: 20 }, Array(40).fill(2))));
    await page.click('#menu-song > summary');
    await page.selectOption('#render-what', 'song');
    await page.click('#btn-render');
    await page.waitForFunction(() => /%/.test(document.getElementById('status').textContent));
    assert.equal(await page.textContent('#btn-render'), 'Cancel');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Render cancelled');
    assert.deepEqual(await page.evaluate(() => [window.AudioEditor.state.work.sounds.length, window.AudioEditor.state.busy]), [before, false]);
    assert.equal(await page.textContent('#btn-render'), 'Render');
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
    await page.keyboard.press('Space');
    await page.waitForTimeout(600);
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => window.last > 0.0001), 'it rings again');
    await page.evaluate(() => window.WaveApp.showWork(window.WaveApp.newWork()));
    await quiet();
  });

  await t.test('a song with far too many notes to see is still drawn at once', async () => {
    await fresh();
    const ms = await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song } = window;
      const notes = Array.from({ length: 5000 }, (_, i) => ({ start: (i % 64) * 240, length: 15000, key: 36 + (i % 48), strength: 0.5, repeat: 64 }));
      App.changeSong('x', (song) => {
        let s = song;
        while (s.tracks.length < 12) s = Song.addTrack(s, 'synth').song;
        for (const { id } of s.tracks) s = Song.setNotes(s, 2, id, notes);
        return s;
      });
      App.showNow();
      const start = performance.now();
      for (let i = 0; i < 5; i++) App.drawGrid();
      return (performance.now() - start) / 5;
    });
    assert.ok(ms < 60, ms + ' ms');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

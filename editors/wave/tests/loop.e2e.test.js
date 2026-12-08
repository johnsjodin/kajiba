'use strict';
// Intro and loop in the real app (Kajiba's docs/wave-loop.md): Loop from here in the Song list, Play song as a game plays it, Render
// with Loop and the sound's loop points, which an edit keeps, moves or loses, Export WAV writes and a project keeps. Every file is
// read on disk. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs } = require('../../../tests/helpers/app.js');

// Three patterns of a bar at 400 beats a minute: a bar is 0.6 s, 26460 samples.
const RATE = 44100, BAR = Math.round(4 * 960 * (RATE * 60) / (400 * 960));

// The chunks of a RIFF file: { id: { at, size } }.
function chunksOf(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = {};
  for (let off = 12; off + 8 <= bytes.byteLength;) {
    const id = String.fromCharCode(...bytes.subarray(off, off + 4)), size = v.getUint32(off + 4, true);
    out[id] = { at: off + 8, size };
    off += 8 + size + (size & 1);
  }
  return { v, out };
}

test('intro and loop in the real app', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-loop-'));
  const projects = path.join(work, 'projects');
  fs.mkdirSync(projects);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  const open = async (name) => {
    await page.goto('kajiba://app/editors/wave/index.html' + (name ? '?project=' + encodeURIComponent(name) : ''));
    await page.waitForFunction(() => window.AudioEditor && !window.AudioEditor.state.busy);
    await page.evaluate(() => window.AudioEditor.ready);
  };
  await open();

  const status = () => page.textContent('#status');
  const until = async (pattern) => {
    await page.waitForFunction((re) => !window.AudioEditor.state.busy && new RegExp(re).test(document.getElementById('status').textContent), pattern.source, { timeout: 60000 });
    return status();
  };
  const song = () => page.evaluate(() => { const s = window.WaveApp.song(); return { order: s.order, loopFrom: s.loopFrom, version: window.WaveSong.fileOf(s).version }; });
  // The page is read once a change has been drawn, with the next picture (compose/lanes.js): on GitHub's slower runner the marks were
  // read before it (2026-12-08; KAJIBA_SLOW_FRAMES in tests/helpers/app.js shows it here).
  const frame = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const marks = async () => { await frame(); return page.$$eval('#order-list .loop-mark', (all) => all.map((mark) => !mark.hidden)); };
  // The contrast of the mark that is shown against its place's row (an icon needs 3:1, tests/theme.test.js).
  const markContrast = () => page.evaluate(() => {
    const mark = document.querySelector('#order-list .loop-mark:not([hidden])'), pick = mark.closest('.pick');
    const lum = (css) => {
      const [r, g, b] = css.match(/\d+(\.\d+)?/g).slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [light, dark] = [lum(getComputedStyle(mark).color), lum(getComputedStyle(pick).backgroundColor)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  });
  const pressed = async () => { await frame(); return page.getAttribute('#btn-order-loop', 'aria-pressed'); };
  const doc = () => page.evaluate(() => { const { doc } = window.AudioEditor.state; return doc && { length: doc.chs[0].length, loop: doc.loop, name: window.AudioEditor.state.name }; });
  const readout = () => page.textContent('#ro-loop');
  // The bar along the foot of the ruler (src/edit/screen.js): is it there, in the accent, at a sixth and at three fifths of the width?
  const bar = () => page.evaluate(() => {
    window.AudioEditor.draw();
    const canvas = document.getElementById('wave'), g = canvas.getContext('2d'), y = Math.floor(20.5 * (window.devicePixelRatio || 1));
    const probe = document.createElement('canvas').getContext('2d');
    probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    probe.fillRect(0, 0, 1, 1);
    const accent = probe.getImageData(0, 0, 1, 1).data.join();
    return [1 / 6, 3 / 5].map((part) => g.getImageData(Math.floor(canvas.width * part), y, 1, 1).data.join() === accent);
  });

  // Intro, verse and chorus, a note in each.
  const ids = await page.evaluate(() => {
    const { WaveApp: App, WaveSong: Song, AudioEditor } = window;
    AudioEditor.setMode('compose');
    let made;
    App.changeSong('x', (song) => {
      let s = Song.addPattern(Song.addPattern(song, 2).song, 2).song;
      s = { ...s, tempo: 400, patterns: s.patterns.map((p) => ({ ...p, bars: 1 })) };
      made = s.patterns.map((p) => p.id);
      made.forEach((id, i) => { s = Song.setNotes(s, id, s.tracks[0].id, [{ start: 0, length: 960, key: 60 + 4 * i, strength: 0.8 }]); });
      return Song.setOrder(s, made);
    });
    App.visit({ place: 1 });
    AudioEditor.showNow();
    return made;
  });

  await t.test('Loop from here marks the place, goes with it when the order changes, and a click again takes it away', async () => {
    assert.deepEqual([await song(), await pressed(), await marks()], [{ order: ids, loopFrom: null, version: 1 }, 'false', [false, false, false]]);
    // A lone toggle is a Tab stop, pressed or not, so the keyboard can switch it on.
    const tabbed = async () => {
      await page.focus('#btn-order-add');
      await page.keyboard.press('Tab');
      return page.evaluate(() => document.activeElement.id);
    };
    assert.equal(await tabbed(), 'btn-order-loop');
    await page.click('#btn-order-loop');
    assert.equal(await tabbed(), 'btn-order-loop');
    assert.deepEqual([await song(), await pressed(), await marks()], [{ order: ids, loopFrom: 1, version: 3 }, 'true', [false, true, false]]);
    // The place is the chosen one, whose row is filled with the accent: the mark is seen there too.
    assert.ok(await markContrast() >= 3, 'the mark in the chosen place: ' + (await markContrast()).toFixed(2) + ':1');
    // Loop pattern was pressed (as when Wave starts), and goes: with it Play song would only ever play the pattern (John, 2026-12-07).
    assert.deepEqual([await status(), await page.getAttribute('#btn-song-loop', 'aria-pressed')],
      ['The song goes round from place 2. Place 1 is its intro, played once. Loop pattern is not pressed any more, so Play song plays the song', 'false']);
    // Undo takes the loop away and leaves Loop pattern as it is, as the help says (code review 2026-12-07-4, note 3); redo brings the loop back.
    await page.focus('#order-list li:nth-child(2) .pick');
    await page.keyboard.press('Control+z');
    assert.deepEqual([(await song()).loopFrom, await page.getAttribute('#btn-song-loop', 'aria-pressed')], [null, 'false']);
    await page.keyboard.press('Control+y');
    assert.deepEqual([(await song()).loopFrom, await page.getAttribute('#btn-song-loop', 'aria-pressed')], [1, 'false']);
    assert.match(await page.getAttribute('#order-list li:nth-child(2) .pick', 'title'), /plays .*\. The song goes round from here\. Drag it/);
    // Moved with Shift and an arrow it goes with its place, and undo takes it back.
    await page.focus('#order-list li:nth-child(2) .pick');
    await page.keyboard.press('Shift+ArrowRight');
    assert.deepEqual([(await song()).loopFrom, await marks(), await pressed()], [2, [false, false, true], 'true']);
    await page.keyboard.press('Control+z');
    assert.deepEqual([(await song()).loopFrom, await marks()], [1, [false, true, false]]);
    // Something added after it leaves it; the place before it taken out moves it; its own place taken out takes it away.
    await page.click('#btn-order-add');
    assert.equal((await song()).loopFrom, 1);
    await page.evaluate(() => window.WaveApp.visit({ place: 0 }));
    await page.click('#btn-order-remove');
    assert.deepEqual([(await song()).loopFrom, await marks()], [0, [true, false, false]]);
    assert.match(await status(), /The pattern itself is still there$/);
    // Taking it away is said, as Edit says it of a sound's loop points (UX review 2026-12-07-2, L2).
    await page.click('#btn-order-remove');
    assert.deepEqual([await song(), await pressed()], [{ order: [ids[2], ids[1]], loopFrom: null, version: 1 }, 'false']);
    assert.match(await status(), /^Removed .+ from place 1\. The pattern itself is still there\. The song plays straight through again$/);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
    assert.deepEqual(await song(), { order: ids, loopFrom: 1, version: 3 });
    // A click on its own place takes it away, and another brings it back. Taking it away leaves Loop pattern as it is, and one
    // made while Loop pattern is not pressed says nothing of it.
    await page.evaluate(() => { window.WaveApp.visit({ place: 1 }); window.WaveApp.setLoop(true); });
    await page.click('#btn-order-loop');
    assert.deepEqual([(await song()).loopFrom, await pressed(), await marks(), await status(), await page.getAttribute('#btn-song-loop', 'aria-pressed')],
      [null, 'false', [false, false, false], 'The song plays straight through again', 'true']);
    await page.evaluate(() => window.WaveApp.setLoop(false));
    await page.click('#btn-order-loop');
    assert.deepEqual([(await song()).loopFrom, await status()], [1, 'The song goes round from place 2. Place 1 is its intro, played once']);
    // Deleting the pattern at the place takes it away too, and says so.
    await page.evaluate((id) => { window.WaveApp.visit({ pattern: id }); document.getElementById('btn-pattern-delete').click(); }, ids[1]);
    assert.deepEqual(await song(), { order: [ids[0], ids[2]], loopFrom: null, version: 1 });
    assert.match(await status(), /^Deleted .+\. Undo brings it back \(Ctrl\+Z\)\. The song plays straight through again$/);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await song(), { order: ids, loopFrom: 1, version: 3 });
    // A mouse click acts on the place chosen when the button went down, though Play song chooses the next one before it comes
    // up: the loop is taken away, not moved there (UX review 2026-12-07-2, L4).
    await page.evaluate(() => { window.WaveApp.visit({ place: 1 }); window.AudioEditor.showNow(); });
    const box = await page.locator('#btn-order-loop').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => { window.WaveApp.visit({ place: 2 }); window.AudioEditor.showNow(); });
    await page.mouse.up();
    assert.deepEqual([(await song()).loopFrom, await status()], [null, 'The song plays straight through again']);
    await page.keyboard.press('Control+z');
    assert.equal((await song()).loopFrom, 1);
    // Enter acts at once, on the place chosen now, and not on the one where the mouse last went down.
    await page.evaluate(() => { window.WaveApp.visit({ place: 2 }); window.AudioEditor.showNow(); });
    await page.focus('#btn-order-loop');
    await page.keyboard.press('Enter');
    assert.equal((await song()).loopFrom, 2);
    await page.keyboard.press('Control+z');
    assert.equal((await song()).loopFrom, 1);
    // With no place chosen (a new pattern, not in the song) there is nothing to go round from.
    await page.click('#btn-pattern-add');
    await page.evaluate(() => window.AudioEditor.showNow());
    assert.equal(await page.isDisabled('#btn-order-loop'), true);
    await page.evaluate(() => { window.WaveApp.visit({ place: 1 }); window.AudioEditor.showNow(); });
    assert.equal(await page.isDisabled('#btn-order-loop'), false);
  });

  // The help's example, click for click (UX review 2026-12-07-2, H1: as it was written, it played place 2 round and round).
  await t.test('Play song plays the intro once and then goes round from the place, as the game does, clicked as the help says', async () => {
    // As when Wave starts: no loop, and Loop pattern pressed. Then the help's clicks: place 2, Loop from here, place 1, Play song.
    await page.evaluate(() => { window.WaveApp.changeSong('x', (s) => window.WaveSong.setLoopFrom(s, null)); window.WaveApp.setLoop(true); });
    assert.deepEqual([(await song()).loopFrom, await page.getAttribute('#btn-song-loop', 'aria-pressed')], [null, 'true']);
    await page.click('#order-list li:nth-child(2) .pick');
    await page.click('#btn-order-loop');
    await page.click('#order-list li:nth-child(1) .pick');
    await page.evaluate(() => {
      window.heard = [];
      window.watching = setInterval(() => { const at = window.WaveApp.at().place; if (window.heard[window.heard.length - 1] !== at) window.heard.push(at); }, 10);
    });
    await page.click('#btn-song-play');
    await page.waitForFunction(() => window.heard.length >= 6, null, { timeout: 20000 });
    const { heard, looping } = await page.evaluate(() => ({ heard: window.heard.slice(), looping: window.WaveApp.isLooping() }));
    await page.click('#btn-song-play');
    await page.evaluate(() => clearInterval(window.watching));
    assert.deepEqual(heard.slice(0, 6), [0, 1, 2, 1, 2, 1]);
    assert.equal(looping, false, 'a song that goes round from a place is not Loop pattern');
  });

  await t.test('Render with Loop makes the intro and one turn of the rest, with loop points where the rest starts', async () => {
    await page.evaluate(() => window.AudioEditor.setMode('mix'));
    for (const id of ['render-song', 'render-loop', 'render-mix']) await page.click('#' + id);
    await page.click('#btn-render');
    // It says where its loop points start, as the readout does (UX review 2026-12-07-2, L5).
    assert.match(await until(/^Rendered /), /^Rendered .+\.wav, with loop points from 0:00\.600$/);
    assert.deepEqual(await doc(), { length: 3 * BAR, loop: { start: BAR }, name: (await doc()).name });
    assert.equal(await readout(), 'from 0:00.600');
    assert.deepEqual(await bar(), [false, true], 'the bar is over the loop, from a third of the sound, and not over its intro');
    // Without a place to go round from, the loop points are the whole sound.
    await page.evaluate(() => { window.AudioEditor.setMode('compose'); window.WaveApp.changeSong('x', (s) => window.WaveSong.setLoopFrom(s, null)); window.AudioEditor.setMode('mix'); });
    await page.click('#btn-render');
    assert.match(await until(/^Rendered /), /, with loop points from the start$/);
    assert.deepEqual(await doc(), { length: 3 * BAR, loop: { start: 0 }, name: (await doc()).name });
    await page.evaluate(() => { window.AudioEditor.setMode('compose'); window.WaveApp.changeSong('x', (s) => window.WaveSong.setLoopFrom(s, 1)); window.AudioEditor.setMode('edit'); });
    await page.click('#tabs [role="tab"]:nth-last-child(2)');
    assert.deepEqual((await doc()).loop, { start: BAR });
  });

  await t.test('an edit before the loop moves its start, one that keeps the length keeps it, and one at its seam loses it and says so', async () => {
    const edit = async (s, e, button) => {
      await page.evaluate(([from, to]) => window.AudioEditor.select(from, to), [s, e]);
      await page.evaluate((id) => document.getElementById(id).click(), button);
      return until(/ done/);
    };
    assert.equal(await edit(1000, 2000, 'btn-delete'), 'Delete done');
    assert.deepEqual((await doc()).loop, { start: BAR - 1000 });
    assert.equal(await edit(0, 0, 'btn-swap'), 'Swap left and right done');
    assert.deepEqual((await doc()).loop, { start: BAR - 1000 });
    assert.equal(await edit(BAR - 1500, BAR - 500, 'btn-delete'), 'Delete done. It changed where the loop meets itself, so the sound has no loop points now');
    assert.deepEqual([(await doc()).loop, await readout(), await bar()], [null, 'none', [false, false]]);
    for (let i = 0; i < 3; i++) await page.evaluate(() => window.AudioEditor.undo());
    assert.deepEqual([(await doc()).loop, await readout()], [{ start: BAR }, 'from 0:00.600']);
    // The last sample is the seam too.
    await edit(3 * BAR - 10, 3 * BAR, 'btn-delete');
    assert.equal((await doc()).loop, null);
    await page.evaluate(() => window.AudioEditor.undo());
  });

  await t.test('Make seamless loop on a selection that goes to the end gives an intro and a loop, and on all of the sound a loop', async () => {
    await page.fill('#loop-seconds', '0.05');
    await page.evaluate((at) => window.AudioEditor.select(at, window.AudioEditor.state.doc.chs[0].length), BAR);
    await page.click('#btn-seamless');
    await until(/^Seamless loop done$/);
    assert.deepEqual((await doc()).loop, { start: BAR });
    await page.evaluate(() => window.AudioEditor.undo());
    await page.evaluate(() => window.AudioEditor.select(0, 0));
    await page.click('#btn-seamless');
    await until(/^Seamless loop done$/);
    assert.deepEqual((await doc()).loop, { start: 0 });
    await page.evaluate(() => window.AudioEditor.undo());
    assert.deepEqual((await doc()).loop, { start: BAR });
  });

  // Edit's Loop box with loop points (John, 2026-12-07): as the game plays the sound, to its end and then round from the loop start.
  await t.test("Edit's Loop goes round from the loop start when nothing is selected, and round a selection when there is one", async () => {
    assert.deepEqual((await doc()).loop, { start: BAR });
    const ticked = await page.isChecked('#loop');
    if (!ticked) await page.check('#loop');
    const played = async () => {
      await page.click('#btn-play');
      const p = await page.evaluate(() => {
        const { playing, doc } = window.AudioEditor.state;
        return playing && { loop: playing.loop, from: playing.from, ls: playing.ls, le: playing.le, round: [playing.src.loopStart * doc.sr, playing.src.loopEnd * doc.sr].map(Math.round) };
      });
      await page.click('#btn-play');
      return p;
    };
    await page.evaluate(() => window.AudioEditor.select(0, 0));
    assert.deepEqual(await played(), { loop: true, from: 0, ls: BAR, le: 3 * BAR, round: [BAR, 3 * BAR] });
    await page.evaluate(() => window.AudioEditor.select(1000, 2000));
    assert.deepEqual(await played(), { loop: true, from: 1000, ls: 1000, le: 2000, round: [1000, 2000] });
    if (!ticked) await page.uncheck('#loop');
    await page.evaluate(() => window.AudioEditor.select(0, 0));
  });

  await t.test('Export WAV writes the loop points as Godot and Redot read them, an OGG says the offset to type in, and an MP3 its gap', async () => {
    const wav = path.join(work, 'tune.wav'), mp3 = path.join(work, 'tune.mp3'), ogg = path.join(work, 'tune.ogg');
    await page.evaluate(() => window.AudioEditor.select(0, 0));
    await answerDialogs(app, { file: wav });
    await page.click('#btn-export-wav');
    assert.match(await until(/^Exported /), /^Exported .*tune\.wav \(\d+ kB\)$/);
    const bytes = fs.readFileSync(wav), { v, out } = chunksOf(bytes), length = 3 * BAR, channels = 2;
    assert.ok(out.smpl, Object.keys(out).join());
    assert.equal(out.data.size, (length + 1) * channels * 2, 'one sample more, a copy of the loop\'s first');
    assert.deepEqual([v.getUint32(out.smpl.at + 28, true), v.getUint32(out.smpl.at + 44, true), v.getUint32(out.smpl.at + 48, true)], [1, BAR, length]);
    for (let c = 0; c < channels; c++) assert.equal(v.getInt16(out.data.at + (length * channels + c) * 2, true), v.getInt16(out.data.at + (BAR * channels + c) * 2, true));
    const built = await page.evaluate(async () => (await window.AudioEditor.build('wav').arrayBuffer()).byteLength);
    assert.equal(built, bytes.length, 'build() makes what Export writes');
    await answerDialogs(app, { file: mp3 });
    await page.click('#btn-export-mp3');
    // Its encoder's silence before and after the sound plays too in Godot (measured in Redot, docs/wave-loop.md).
    assert.match(await until(/^Exported .*mp3/), /^Exported .*tune\.mp3 \(\d+ kB\)\. An MP3 loops with a gap in Godot: export OGG or WAV for a loop$/);
    await answerDialogs(app, { file: ogg });
    await page.click('#btn-export-ogg');
    assert.match(await until(/^Exported .*ogg/), /^Exported .*tune\.ogg \(\d+ kB\)\. Loop offset for Godot: 0\.600 s$/);
    // Of the selection there are none.
    await page.evaluate(() => window.AudioEditor.select(100, 200));
    await page.selectOption('#export-what', 'selection');
    await answerDialogs(app, { file: path.join(work, 'part.wav') });
    await page.click('#btn-export-wav');
    await until(/^Exported .*part\.wav/);
    assert.equal(chunksOf(fs.readFileSync(path.join(work, 'part.wav'))).out.smpl, undefined);
    await page.selectOption('#export-what', 'sound');
  });

  await t.test('a copy has the same loop points, and a project keeps them, in project.json and not in its own WAV', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 0));
    await page.click('#btn-duplicate');
    assert.deepEqual((await doc()).loop, { start: BAR });
    const name = (await doc()).name;
    await page.keyboard.press('Control+S');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.type('dialog.kajiba-dialog form input', 'Loops');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await until(/^Saved the project/);
    const folder = path.join(projects, 'Loops', 'audio'), saved = JSON.parse(fs.readFileSync(path.join(folder, 'project.json'), 'utf8'));
    const entry = saved.sounds.find((s) => s.name === name);
    assert.deepEqual([saved.version, entry.loop], [2, { start: BAR }]);
    assert.equal(chunksOf(fs.readFileSync(path.join(folder, entry.edit.name))).out.smpl, undefined, 'the project\'s own WAV is the sound as it is');
    await open('Loops');
    const opened = await page.evaluate((n) => window.AudioEditor.state.work.sounds.filter((s) => s.name === n).map((s) => s.doc.loop), name);
    assert.deepEqual(opened, [{ start: BAR }]);
  });

  await t.test('Export of every sound as OGG says each one\'s loop offset, a missing sound keeps its loop points, and a source has none', async () => {
    const folder = path.join(projects, 'Loops', 'audio'), json = () => JSON.parse(fs.readFileSync(path.join(folder, 'project.json'), 'utf8'));
    await page.evaluate(() => window.AudioEditor.setMode('edit')); // a project with a song opens in Compose
    await page.selectOption('#export-what', 'all');
    await page.click('#btn-export-ogg');
    const said = await until(/^Exported \d+ sounds as OGG/);
    await page.click('#btn-export-mp3');
    const gap = await until(/^Exported \d+ sounds as MP3/);
    await page.selectOption('#export-what', 'sound');
    // The two renders (one from place 2, one from the start) and the copy, each with its offset, in their order.
    const looped = json().sounds.filter((s) => s.loop);
    assert.deepEqual(looped.map((s) => s.loop.start), [BAR, 0, BAR]);
    assert.match(said, /\. Loop offset for Godot: [^,]+\.ogg 0\.600 s, [^,]+\.ogg 0\.000 s, [^,]+\.ogg 0\.600 s\.$/);
    assert.match(gap, /\. An MP3 loops with a gap in Godot: export OGG or WAV for a loop\.$/);
    // Its WAV gone, the project keeps what it said about the sound when it is saved again.
    const gone = looped[2], away = path.join(work, 'away.wav');
    fs.renameSync(path.join(folder, gone.edit.name), away);
    await open('Loops');
    await page.keyboard.press('Control+S');
    await until(/^Saved the project Loops/);
    assert.deepEqual(json().sounds.find((s) => s.id === gone.id).loop, { start: BAR });
    fs.renameSync(away, path.join(folder, gone.edit.name));
    // A sound opened from a file gets loop points from Make seamless loop; with its own WAV gone, its source is opened, without them.
    await answerDialogs(app, { paths: [path.join(work, 'tune.wav')] });
    await page.keyboard.press('Control+O');
    await until(/^Loaded tune\.wav/);
    await page.evaluate(() => { window.AudioEditor.setMode('edit'); window.AudioEditor.select(0, 0); });
    await page.click('#btn-seamless');
    await until(/^Seamless loop done$/);
    assert.deepEqual((await doc()).loop, { start: 0 });
    await page.keyboard.press('Control+S');
    await until(/^Saved the project Loops/);
    const tune = json().sounds.find((s) => s.name === 'tune.wav');
    assert.deepEqual([tune.loop, !!tune.source], [{ start: 0 }, true]);
    fs.rmSync(path.join(folder, tune.edit.name));
    await open('Loops');
    assert.match(await status(), /the edited sound .+ is missing, so the source tune\.wav was opened instead/);
    const opened = await page.evaluate(() => window.AudioEditor.state.work.sounds.filter((s) => s.name === 'tune.wav').map((s) => s.doc && s.doc.loop));
    assert.deepEqual(opened, [null]);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

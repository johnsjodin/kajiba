'use strict';
// Make sample, Merge tracks, Update and Unpack in the real app, with a real mouse and real keys, also in a project. (Test apps
// are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sizePage, answerDialogs } = require('../../../tests/helpers/app.js');
const mixPage = require('./mix-page.js');

test('what is made from notes and tracks, in the real app', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-pack-')), projects = path.join(work, 'projects');
  fs.mkdirSync(projects);
  const { app, page, errors } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  await answerDialogs(app, {});
  page.setDefaultTimeout(5000);
  const ready = async () => {
    await page.waitForFunction(() => window.AudioEditor && window.WaveApp && !window.AudioEditor.state.busy);
    await page.evaluate(() => window.AudioEditor.ready);
  };
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await ready();
  await sizePage(app, page);
  const { now, at, song, status, steps, undoSteps, track, play, click, spot, tick } = { ...mixPage(page), ...require('./compose-page.js')(page) };
  const sounds = () => page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ id, name }) => [id, name]));
  const names = async () => (await song()).tracks.map(({ name }) => name);
  // The Edit menu's note buttons run their command a task later (commands.js), so that task goes first: otherwise a busy
  // computer let this pass before the job had begun (the suite, 2026-12-07: "Make sample..." read as what it said).
  const idle = async () => {
    await page.evaluate(() => new Promise((r) => setTimeout(r)));
    await page.waitForFunction(() => !window.AudioEditor.state.busy, null, { timeout: 30000 });
    await now();
  };
  const row = (name) => page.locator('#track-list li', { has: page.locator(`[role=img][aria-label="${name}"]`) });
  const small = (name) => row(name).locator('small').textContent();

  // A synth with four notes, a bass and a beat, in Compose.
  const compose = async () => {
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      App.stopSong();
      App.showWork(App.newWork());
      window.AudioEditor.setMode('compose');
      App.changeSong('test', (s) => {
        let next = WaveSong.addTrack(WaveSong.addTrack(s, 'synth').song, 'drums').song;
        const [one, two, kit] = next.tracks.map(({ id }) => id), note = (start, key) => ({ start, length: 400, key, strength: 0.8 });
        next = WaveSong.changeTrack(WaveSong.changeTrack(next, one, () => ({ name: 'Lead' })), two, () => ({ name: 'Bass' }));
        next = WaveSong.changePattern(next, 2, () => ({ bars: 1 }));
        next = WaveSong.setNotes(next, 2, one, [0, 480, 960, 1440].map((start, i) => note(start, 60 + 2 * i)));
        next = WaveSong.setNotes(next, 2, two, [note(0, 40), note(1920, 43)]);
        return WaveSong.setNotes(next, 2, kit, [note(0, 0), note(1920, 1)]);
      });
      App.visit({ track: App.song().tracks[0].id, chosen: [] });
    });
    await now();
  };

  // ---------- a sample ----------

  await t.test('Ctrl+M makes the chosen notes one sound and one note on a track of its own, as one step that undo takes back with its sound', async () => {
    await compose();
    const [{ id }] = (await song()).tracks, before = await undoSteps(), notes = (await now()).notes;
    await page.evaluate(() => window.WaveApp.visit({ chosen: [1, 2] }));
    await page.focus('#grid');
    await page.keyboard.press('Control+m');
    await idle();
    assert.equal(await status(), 'Made Lead sample from 2 of 4 notes. Unpack brings them back');
    assert.deepEqual([await names(), await undoSteps(), await sounds()], [['Lead', 'Lead sample', 'Bass', 'Drums'], before + 1, [[1, 'Lead sample.wav']]]);
    const made = await track(), s = await now();
    assert.deepEqual([made.name, made.instrument.sampler.zones.map(({ sound }) => sound), s.notes.map(({ start, length, key }) => [start, length, key]), (await at()).chosen], ['Lead sample', [1], [[480, 880, 60]], [0]]);
    assert.deepEqual([await small('Lead sample'), await row('Lead sample').locator('.ic-waveform').count(), await page.evaluate((one) => window.WaveSong.notesOf(window.WaveApp.song(), 2, one).length, id)], ['Made from 2 notes', 1, 2]);
    // It plays at once.
    await play();
    await page.keyboard.press('Space');
    await page.keyboard.press('Control+z');
    await steps(before);
    await now();
    assert.deepEqual([await names(), await sounds(), await page.evaluate(() => window.WaveSong.notesOf(window.WaveApp.song(), 2, window.WaveApp.song().tracks[0].id).length)], [['Lead', 'Bass', 'Drums'], [], notes.length]);
    await page.keyboard.press('Control+y');
    await steps(before + 1);
    assert.deepEqual(await sounds(), [[1, 'Lead sample.wav']]);
  });

  await t.test('with none chosen all of them become one, with the button above the lane or in the Edit menu, also the hits of a kit', async () => {
    await compose();
    assert.equal(await page.locator('.lane-head:not(.wide) .sample:visible').count(), 0);
    await page.click('.lane-head.wide .sample');
    await idle();
    assert.deepEqual([await status(), (await now()).notes.length], ['Made Lead sample from 4 notes. Unpack brings them back', 1]);
    await page.evaluate(() => window.WaveApp.visit({ track: window.WaveApp.song().tracks.at(-1).id }));
    await page.keyboard.press('Alt+e');
    await page.click('#btn-note-sample');
    await idle();
    assert.deepEqual([await status(), await small('Drums sample')], ['Made Drums sample from 2 hits. Unpack brings them back', 'Made from 2 hits']);
    await page.evaluate(() => window.WaveApp.visit({ track: window.WaveApp.song().tracks[0].id }));
    await now();
    assert.equal((await now()).notes.length, 0);
    await page.click('.lane-head.wide .sample');
    await idle();
    assert.equal(await status(), 'Make sample failed: there are no notes to make it from.');
  });

  await t.test('it sounds as the notes did, as the app renders it', async () => {
    await compose();
    const heard = () => page.evaluate(async () => {
      const { WaveApp: App, WaveParts, EngineHost } = window, sounds1 = WaveParts.played(App.song(), window.AudioEditor.state.work.sounds).map(({ id, doc }) => ({ id, ...doc }));
      return [...(await EngineHost.render(App.song(), { sounds: sounds1 }).done).left];
    });
    const before = await heard();
    await page.evaluate(() => window.WaveApp.visit({ chosen: [0, 3] }));
    await page.click('.lane-head.wide .sample');
    await idle();
    const after = await heard();
    let off = 0, all = 0;
    for (let i = 0; i < before.length; i++) { off += (before[i] - after[i]) ** 2; all += before[i] ** 2; }
    assert.ok(10 * Math.log10(off / all) < -45, String(10 * Math.log10(off / all)));
  });

  await t.test('a note that plays such a sound has its wave in it, as long as it lasts', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.evaluate(() => window.WaveApp.visit({ chosen: [], tick: 0 }));
    await now();
    const { x, y } = await spot(60, 200), far = await spot(60, 1780);
    const lit = (px, py) => page.evaluate(([cx, cy]) => {
      const grid = document.getElementById('grid'), box = grid.getBoundingClientRect(), dpr = grid.width / box.width;
      const { data } = grid.getContext('2d').getImageData(0, Math.round((cy - box.y) * dpr), grid.width, 1), from = Math.round((cx - box.x) * dpr);
      let width = 0;
      const bright = (i) => data[4 * i] + data[4 * i + 1] + data[4 * i + 2] > 380;
      for (let i = from; bright(i); i++) width++;
      for (let i = from - 1; bright(i); i--) width++;
      return width;
    }, [px, py]);
    const widths = [];
    for (let py = y; py < far.y; py++) widths.push(await lit(x, py));
    assert.ok(Math.max(...widths) > 6 && Math.min(...widths) < Math.max(...widths) - 3, 'it is wide, and narrower between two notes: ' + widths);
  });

  await t.test('the waves in very many notes are only drawn as far as there is time for', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    const drawn = () => page.evaluate(() => {
      const of = CanvasRenderingContext2D.prototype, usual = of.fillRect;
      let count = 0;
      of.fillRect = function counting(...args) { count++; return usual.apply(this, args); };
      const began = performance.now();
      window.WaveApp.showNow();
      const ms = performance.now() - began;
      of.fillRect = usual;
      return { count, ms };
    });
    const few = await drawn();
    assert.ok(few.count > 100 && few.count < 5000, JSON.stringify(few));
    await page.evaluate(() => { const { WaveApp: App, WaveSong } = window; App.changeSong('test', (s) => WaveSong.setNotes(s, 2, App.at().track, Array.from({ length: 2000 }, () => ({ start: 0, length: 3800, key: 60, strength: 1 })))); });
    await now();
    const many = await drawn();
    assert.ok(many.count < 30000, JSON.stringify(many));
  });

  await t.test('nothing is made when a sound it plays is missing, and the list is shown whatever goes wrong', async () => {
    await compose();
    const before = await undoSteps();
    const id = await page.evaluate(() => {
      const { WaveApp: App, WaveSong, WaveParts } = window;
      const one = window.AudioEditor.setDoc([new Float32Array(1000).fill(0.1)], 44100, 'gone.wav', { show: false });
      App.changeSong('test', (s) => {
        const made = WaveSong.addTrack(s, 'sampler'), next = WaveParts.addZone(made.song, { track: made.id, layer: 0 }, one.id).song;
        return WaveSong.setNotes(next, 2, made.id, [{ start: 0, length: 500, key: 60, strength: 1 }]);
      });
      one.doc = null; // as when its file is gone
      App.visit({ track: App.song().tracks.at(-1).id, chosen: [] });
      return App.at().track;
    });
    await now();
    await page.focus('#grid');
    await page.keyboard.press('Control+m');
    await idle();
    assert.equal(await status(), 'Make sample failed: some of its sounds are missing: ' + (await page.evaluate((one) => window.WaveSong.trackOf(window.WaveApp.song(), one).name, id)) + '.');
    assert.equal(await undoSteps(), before + 1);
    // When it cannot be told whether a track is out of date, it can still be unpacked.
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.evaluate(() => { window.usual = window.WavePacking.nextStale; window.WavePacking.nextStale = () => { throw new Error('test'); }; window.WaveApp.showCompose(); });
    await now();
    assert.deepEqual([await small('Lead sample'), await page.locator('#track-list li').count()], ['Out of date', 4]);
    await page.evaluate(() => { window.WavePacking.nextStale = window.usual; window.WaveApp.showCompose(); });
    await now();
    assert.equal(await small('Lead sample'), 'Made from 4 notes');
  });

  // ---------- merging ----------

  await t.test('Merge tracks: the tracks are ticked in a box, with the mouse or the keyboard, and Escape or a click elsewhere changes nothing', async () => {
    await compose();
    const before = await undoSteps(), isOpen = () => page.isVisible('#merge-box'), tick = (name) => page.locator('#merge-list li', { has: page.locator(`[role=img][aria-label="${name}"]`) }).locator('input');
    await page.focus('#btn-merge');
    await page.keyboard.press('Enter');
    assert.deepEqual([await isOpen(), await tick('Lead').isChecked(), await tick('Bass').isChecked(), await tick('Lead').evaluate((el) => el === document.activeElement), await page.getAttribute('#btn-merge', 'aria-expanded')], [true, true, false, true, 'true']);
    await page.keyboard.press('Space');
    assert.deepEqual([await tick('Lead').isChecked(), await page.isDisabled('#btn-merge-tracks'), await page.textContent('#merge-note'), await page.evaluate(() => window.WaveApp.isPlaying())], [false, true, 'Choose the tracks to merge.', false]);
    await page.keyboard.press('Escape');
    assert.deepEqual([await isOpen(), (await now()).focus, await undoSteps()], [false, 'btn-merge', before]);
    await page.click('#btn-merge');
    await page.click('#btn-merge');
    assert.equal(await isOpen(), false);
    await page.click('#btn-merge');
    const { x, y } = await spot(60, 2400);
    await page.mouse.click(x, y);
    assert.equal(await isOpen(), false);
    await page.keyboard.press('Control+z');
    await now();
    // A muted one is told of, and so is an effect that works on everything together.
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => {
      const [, two] = s.tracks, next = window.WaveEffects.add(s, 'reverb', 'compressor').song;
      return window.WaveSong.changeTrack(next, two.id, (one) => ({ mix: { ...one.mix, mute: true }, sends: { reverb: 0.5, delay: 0 } }));
    }));
    await page.click('#btn-merge');
    await tick('Bass').check();
    assert.equal(await page.textContent('#merge-note'), 'One sound for each pattern. Silent now, but heard in it: Bass. It may sound a little different, because of Compressor on Reverb.');
    assert.ok(await page.evaluate(() => { const b = document.getElementById('merge-box').getBoundingClientRect(); return b.left > 0 && b.right < innerWidth && b.bottom < innerHeight; }));
    const was = await undoSteps();
    await page.click('#btn-merge-tracks');
    await idle();
    assert.deepEqual([await names(), await undoSteps(), await sounds()], [['Lead and Bass', 'Drums'], was + 1, [[1, 'Lead and Bass.wav']]]);
    assert.match(await status(), /^Made Lead and Bass from 2 tracks\. Unpack brings them back\. It may sound a little different from before, because of Compressor on Reverb$/);
    assert.deepEqual([await small('Lead and Bass'), (await song()).hidden.map(({ name }) => name)], ['Made from 2 tracks', ['Lead', 'Bass']]);
  });

  await t.test('the box has room for 32 tracks with long names, and one sound for each pattern gets that pattern\'s name', async () => {
    await compose();
    await page.evaluate((name) => window.WaveApp.changeSong('test', (s) => {
      let next = window.WaveSong.addPattern(s, 2).song;
      const second = next.patterns[1].id;
      next = window.WaveSong.changePattern(window.WaveSong.setNotes(next, second, next.tracks[0].id, [{ start: 0, length: 500, key: 72, strength: 1 }]), second, () => ({ name: 'Chorus' }));
      while (next.tracks.length < 32) next = window.WaveSong.addTrack(next, 'synth').song;
      return { ...next, tracks: next.tracks.map((one, i) => (i > 3 ? { ...one, name: name + i } : one)) };
    }), 'W'.repeat(78));
    await now();
    await page.click('#btn-merge');
    assert.ok(await page.evaluate(() => {
      const b = document.getElementById('merge-box').getBoundingClientRect(), inside = [...document.querySelectorAll('#merge-box button, #merge-note')].every((el) => { const r = el.getBoundingClientRect(); return r.right <= b.right && r.bottom <= b.bottom; });
      return inside && b.bottom < innerHeight && document.getElementById('merge-list').scrollWidth <= document.getElementById('merge-list').clientWidth;
    }));
    await page.click('#btn-merge-tracks');
    await idle();
    assert.deepEqual((await sounds()).map(([, name]) => name), ['Lead merged - Pattern.wav', 'Lead merged - Chorus.wav']);
  });

  // ---------- out of date ----------

  await t.test('another tempo makes it out of date, and Update makes it again in its place, as one step', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    const update = row('Lead sample').locator('.update');
    assert.equal(await update.isVisible(), false);
    const length = () => page.evaluate(() => window.AudioEditor.state.work.sounds[0].doc.chs[0].length), before = await length();
    await page.fill('#song-tempo', '90');
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual([await small('Lead sample'), await update.isVisible(), await row('Lead sample').locator('.show').count()], ['Out of date', true, 3]);
    assert.match(await row('Lead sample').locator('.pick').getAttribute('title'), /^Out of date\. Lead sample \(sampler, made from 4 notes\)/);
    const notes = JSON.stringify((await now()).notes), undo = await undoSteps();
    await update.click();
    await idle();
    assert.deepEqual([await status(), await undoSteps(), await small('Lead sample'), await update.isVisible()], ['Updated Lead sample', undo + 1, 'Made from 4 notes', false]);
    assert.deepEqual([await sounds(), JSON.stringify((await now()).notes), (await length()) > before], [[[2, 'Lead sample.wav']], notes, true]);
    await page.keyboard.press('Control+z');
    await steps(undo);
    await now();
    assert.deepEqual([await sounds(), await small('Lead sample'), await length()], [[[1, 'Lead sample.wav']], 'Out of date', before]);
    await page.keyboard.press('Control+y');
    await steps(undo + 1);
    assert.deepEqual(await sounds(), [[2, 'Lead sample.wav']]);
  });

  await t.test('what has been changed in Edit is not lost when it is made again, and what it was only looked at in is', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    // What Wave makes has no tab until Edit sound (John, 2026-12-06: "Ja, samma regel").
    assert.equal(await page.locator('#tabs .sound-tab').count(), 0);
    await page.keyboard.press('F4');
    await now();
    await page.click('#zone-edit');
    assert.deepEqual([(await now()).mode, await page.locator('#tabs .sound-tab').count()], ['edit', 1]);
    await page.click('#btn-normalize');
    await idle();
    await page.keyboard.press('F3');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, swing: 0.5 })));
    await now();
    await row('Lead sample').locator('.update').click();
    await idle();
    assert.equal(await status(), 'Updated Lead sample. What you had changed in Edit is still there: Lead sample.wav');
    assert.deepEqual(await sounds(), [[1, 'Lead sample.wav'], [2, 'Lead sample_2.wav']]);
    await page.keyboard.press('F2');
    await page.keyboard.press('F3');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, swing: 0 })));
    await now();
    await row('Lead sample').locator('.update').click();
    await idle();
    assert.deepEqual((await sounds()).map(([id]) => id), [1, 3]);
  });

  await t.test('a change that has nothing to do with it leaves it as it is, and one that is taken back does too', async () => {
    await compose();
    await page.evaluate(() => window.WaveApp.visit({ chosen: [0] }));
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, tracks: s.tracks.map((one) => ({ ...one, mix: { ...one.mix, volume: -12 } })), master: { ...s.master, mix: { ...s.master.mix, volume: -3 } } })));
    await now();
    assert.equal(await small('Lead sample'), 'Made from 1 note');
    await page.fill('#song-tempo', '121');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await small('Lead sample'), 'Out of date');
    await page.keyboard.press('Control+z');
    await now();
    assert.equal(await small('Lead sample'), 'Made from 1 note');
  });

  // ---------- and back ----------

  await t.test('Unpack brings the notes back to their own track, and takes the sound away, and undo packs them again', async () => {
    await compose();
    const before = JSON.stringify((await song()).patterns);
    await page.evaluate(() => window.WaveApp.visit({ chosen: [1, 2] }));
    await page.click('.lane-head.wide .sample');
    await idle();
    const steps1 = await undoSteps();
    await row('Lead sample').getByRole('button', { name: 'Unpack Lead sample' }).click();
    await now();
    assert.deepEqual([await status(), await names(), await sounds(), (await track()).name, await undoSteps()], ['Unpacked Lead sample: 2 notes are back. Undo packs it again (Ctrl+Z)', ['Lead', 'Bass', 'Drums'], [], 'Lead', steps1 + 1]);
    const sorted = (text) => JSON.stringify(JSON.parse(text).map((p) => ({ ...p, notes: Object.fromEntries(Object.entries(p.notes).map(([id, list]) => [id, list.sort((a, b) => a.start - b.start)])) })));
    assert.equal(sorted(JSON.stringify((await song()).patterns)), sorted(before));
    await page.keyboard.press('Control+z');
    await steps(steps1);
    await now();
    assert.deepEqual([await names(), await sounds()], [['Lead', 'Lead sample', 'Bass', 'Drums'], [[1, 'Lead sample.wav']]]);
    // With a note of its own on it, it stays.
    await page.evaluate(() => window.WaveApp.visit({ track: window.WaveApp.song().tracks[1].id, chosen: [] }));
    await click(64, 3000);
    await now();
    await row('Lead sample').getByRole('button', { name: 'Unpack Lead sample' }).click();
    await now();
    assert.deepEqual([await status(), await names(), await small('Lead sample')], ['Unpacked Lead sample: 2 notes are back. It stays, as it has 1 note of its own, so both are heard. Undo packs it again (Ctrl+Z)', ['Lead', 'Lead sample', 'Bass', 'Drums'], 'Sampler']);
  });

  await t.test('a sound that only what something was made from would play is in use, and goes nowhere', async () => {
    await compose();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong, WaveParts } = window;
      const { id } = window.AudioEditor.setDoc([Float32Array.from({ length: 20000 }, (_, i) => 0.4 * Math.sin(i / 15))], 44100, 'cello.wav', { show: false });
      let made;
      App.changeSong('test', (s) => {
        made = WaveSong.addTrack(s, 'sampler');
        return WaveSong.setNotes(WaveParts.addZone(made.song, { track: made.id, layer: 0 }, id).song, 2, made.id, [{ start: 0, length: 900, key: 60, strength: 1 }]);
      });
      App.visit({ track: made.id });
    });
    await now();
    await page.click('#btn-merge');
    await page.click('#btn-merge-tracks');
    await idle();
    assert.deepEqual((await sounds()).map(([, name]) => name), ['cello.wav', 'Sampler merged.wav']);
    await page.keyboard.press('F2');
    await page.evaluate(() => window.WaveApp.showSound(window.AudioEditor.state.work.sounds[0]));
    assert.equal(await page.textContent('#used-by'), 'Sampler in Sampler merged');
    // It was made here and is saved nowhere, so its tab asks first (code review 2026-12-06-6, finding 1); Don't save closes the tab.
    await page.keyboard.press('Control+w');
    await page.waitForSelector('#leave-box[open]');
    assert.equal(await page.textContent('#leave-box h2'), 'Save changes to cello.wav before closing its tab?');
    await page.click('#btn-leave-discard');
    await page.waitForSelector('#leave-box', { state: 'detached' });
    await now();
    assert.equal((await sounds()).length, 2, 'only its tab is closed');
    assert.match(await status(), /^cello\.wav is still played by Sampler in Sampler merged/);
    // An edit of it makes what was made of it out of date.
    await page.evaluate(() => window.WaveApp.showSound(window.AudioEditor.state.work.sounds[0]));
    await page.click('#btn-reverse');
    await idle();
    await page.keyboard.press('F3');
    await now();
    assert.equal(await small('Sampler merged'), 'Out of date');
  });

  await t.test('what is going on when it begins is a part of it: a drag, and a key that is held while one records', async () => {
    await compose();
    const before = (await now()).notes.length, from = await spot(60, 0), to = await spot(62, 0);
    await page.mouse.move(from.x, from.y + 4);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y + 4, { steps: 3 });
    await page.keyboard.press('Control+m');
    await idle();
    await page.mouse.up();
    const packed = await page.evaluate(() => { const { WaveApp: App } = window, [one] = App.song().hidden; return App.song().patterns[0].notes[one.id].map(({ start, key }) => [start, key]); });
    assert.deepEqual(packed, [[0, 62]], 'the note that was dragged, where it was dragged to');
    assert.equal(before, 4);
    // A take that has nothing else in it.
    await compose();
    await tick('count-in', false);
    await page.focus('#grid');
    await page.keyboard.press('Control+r');
    await page.waitForFunction(() => window.WaveApp.isRecording());
    await page.keyboard.down('v');
    await page.waitForTimeout(400);
    await page.keyboard.press('Control+m');
    await idle();
    await page.keyboard.up('v');
    await tick('count-in', true);
    const all = await page.evaluate(() => { const { WaveApp: App } = window; return App.song().patterns[0].notes[App.song().hidden[0].id].length; });
    assert.equal(all, 5, 'the four notes, and the one that was held');
  });

  await t.test('what had the keyboard has it afterwards, or what is nearest', async () => {
    await compose();
    const focused = async () => (await now()).focus, label = () => page.evaluate(() => document.activeElement.querySelector('[role=img]').getAttribute('aria-label'));
    await page.focus('#grid');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+m');
    await idle();
    assert.equal(await focused(), 'grid');
    await page.fill('#song-tempo', '90');
    await page.keyboard.press('Enter');
    await now();
    for (const key of ['Update', 'Unpack']) {
      await row('Lead sample').getByRole('button', { name: key }).focus();
      await page.keyboard.press('Enter');
      await idle();
      assert.equal(await label(), key === 'Update' ? 'Lead sample' : 'Lead', key);
    }
    await page.focus('#btn-merge');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.focus('#btn-merge-tracks');
    await page.keyboard.press('Enter');
    await idle();
    assert.equal(await focused(), 'btn-merge');
    // After the mouse the keys are for the notes.
    await page.click('.lane-head.wide .sample');
    await idle();
    assert.equal(await focused(), 'BODY');
  });

  await t.test('the wave in a note is of what it plays: its strength, its part, and backwards', async () => {
    await compose();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      App.changeSong('test', (s) => WaveSong.setNotes(s, 2, s.tracks[0].id, [{ start: 0, length: 200, key: 60, strength: 1 }, { start: 960, length: 900, key: 67, strength: 0.4 }]));
    });
    await now();
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.evaluate(() => window.WaveApp.visit({ chosen: [], tick: 0 }));
    await page.mouse.move(5, 5);
    const { x, y } = await spot(60, 0), picture = async () => { await now(); return (await page.screenshot({ clip: { x: x - 12, y: y + 2, width: 24, height: 80 }, scale: 'device' })).toString('base64'); };
    const usual = await picture(), zone = (change) => page.evaluate((given) => { const { WaveApp: App, WaveParts } = window; App.changeSong('test', (s) => WaveParts.changeZone(s, { ...App.at(), zone: 0 }, () => given)); }, change);
    const seen = new Set([usual]);
    for (const change of [{ reverse: true }, { reverse: false, start: 12000 }, { start: 0, end: 15000 }]) {
      await zone(change);
      seen.add(await picture());
    }
    await zone({ start: 0, end: 0 });
    assert.equal(await picture(), usual);
    await page.evaluate(() => { const { WaveApp: App } = window; App.changeSong('test', (s) => window.WaveSong.setNotes(s, 2, App.at().track, App.notes().map((note) => ({ ...note, strength: 0.1 })))); });
    seen.add(await picture());
    assert.equal(seen.size, 5, 'each is another picture');
  });

  await t.test('what is out of date is told in Mix too, and what goes with a track when it is deleted', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.keyboard.press('F5');
    await now();
    assert.equal(await page.textContent('#render-note'), 'All tracks are heard.');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, tempo: 77 })));
    await now();
    assert.equal(await page.textContent('#render-note'), 'Out of date: Lead sample.');
    assert.match(await page.locator('.strip[aria-label="Lead sample"] [title^="Lead sample. Out of date"]').first().getAttribute('title'), /Update in Compose/);
    await page.keyboard.press('F3');
    await now();
    assert.match(await page.getAttribute('#btn-track-delete', 'title'), /and the 4 notes it was made from\. Unpack brings those back instead/);
    await page.keyboard.press('Alt+t');
    await page.click('#btn-track-delete');
    assert.equal(await status(), 'Deleted Lead sample, and the 4 notes it was made from. Undo brings them back (Ctrl+Z)');
    // Something else is made of its notes.
    await compose();
    await page.evaluate(() => window.WaveApp.visit({ track: window.WaveApp.song().tracks[0].id }));
    for (let i = 0; i < 2; i++) {
      await page.click('.lane-head.wide .sample');
      await idle();
    }
    await row('Lead sample').getByRole('button', { name: 'Unpack' }).click();
    assert.match(await status(), /Lead sample sample is made of its notes\. Unpack that first\./);
  });

  await t.test('the Merge box is as high whatever it says, and a track without notes cannot be merged', async () => {
    await compose();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong: Song, WaveEffects } = window;
      App.changeSong('test', (song) => {
        let s = song;
        while (s.tracks.length < 32) s = Song.addTrack(s, 'synth').song;
        s = { ...s, tracks: s.tracks.map((one, i) => ({ ...one, name: 'W'.repeat(76) + i, mix: { ...one.mix, mute: i % 2 === 0 }, sends: { reverb: 0.5, delay: 0.5 } })) };
        for (const type of ['compressor', 'drive']) s = WaveEffects.add(s, 'reverb', type).song;
        return s;
      });
    });
    await now();
    await page.click('#btn-merge');
    const places = () => page.evaluate(() => JSON.stringify(['btn-merge-tracks', 'btn-merge-cancel', 'merge-box'].map((id) => { const { x, y, bottom } = document.getElementById(id).getBoundingClientRect(); return [x, y, bottom]; })));
    const ticks = page.locator('#merge-list input');
    for (let i = 0; i < 32; i++) await ticks.nth(i).uncheck();
    const before = await places();
    for (let i = 0; i < 32; i++) {
      await ticks.nth(i).check();
      assert.equal(await places(), before, String(i));
    }
    const { bottom, over, note } = await page.evaluate(() => ({ bottom: document.getElementById('merge-box').getBoundingClientRect().bottom, over: document.documentElement.scrollHeight - innerHeight, note: document.getElementById('merge-note') && [document.getElementById('merge-note').scrollHeight, document.getElementById('merge-note').clientHeight] }));
    assert.ok(bottom < 880 && over <= 0 && note[0] <= note[1], JSON.stringify([bottom, over, note]));
    assert.match(await page.getAttribute('#merge-note', 'title'), /W{76}30/);
    for (let i = 0; i < 32; i++) if (i !== 20) await ticks.nth(i).uncheck();
    assert.deepEqual([await page.textContent('#merge-note'), await page.isDisabled('#btn-merge-tracks')], ['There are no notes to make it from.', true]);
    await page.keyboard.press('Escape');
  });

  await t.test('with Play to the end there is no loop to set', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.keyboard.press('F4');
    await now();
    const loop = page.locator('#set-zone-loop-on'), label = page.locator('label:has(#set-zone-loop-on)');
    assert.deepEqual([await loop.isDisabled(), await label.getAttribute('title'), await page.isDisabled('#zone-fade')], [true, 'Not used with Play to the end', true]);
    await page.uncheck('#set-sampler-whole');
    await loop.check();
    await now();
    assert.equal(await page.locator('.line.loopStart').isVisible(), true);
    await page.check('#set-sampler-whole');
    await now();
    assert.deepEqual([await loop.isDisabled(), await page.locator('.line.loopStart').isVisible()], [true, false]);
  });

  await t.test('a tempo that cannot be used stops it, and is told when it is saved without it', async () => {
    await compose();
    const before = await undoSteps();
    await page.fill('#song-tempo', '999');
    await page.click('.lane-head.wide .sample');
    await now();
    assert.match(await status(), /Tempo must be between 20 and 400/);
    assert.equal(await undoSteps(), before);
    await page.fill('#song-tempo', '999');
    await page.keyboard.press('Control+s');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.type('dialog.kajiba-dialog form input', 'Tempo');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await page.waitForFunction(() => /^Saved the project.* Not used: Tempo must be between 20 and 400\.$/.test(document.getElementById('status').textContent));
    await page.goto('kajiba://app/editors/wave/index.html');
    await ready();
  });

  await t.test('it can be stopped with the mouse, and nothing moves for the button', async () => {
    await compose();
    const place = () => page.evaluate(() => JSON.stringify(['grid', 'status', 'song-list', 'btn-merge'].map((id) => { const { x, y, width, height } = (document.getElementById(id) || document.body).getBoundingClientRect(); return [x, y, width, height]; })));
    const before = await undoSteps(), where = await place();
    assert.ok(!await page.isVisible('#btn-stop-job'));
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      App.changeSong('test', (s) => WaveSong.setNotes({ ...WaveSong.changePattern(s, 2, () => ({ bars: 16 })), tempo: 20 }, 2, s.tracks[0].id, [{ start: 0, length: 61000, key: 50, strength: 1 }]));
      App.makeSample();
    });
    await page.waitForSelector('#btn-stop-job', { state: 'visible' });
    assert.equal(await place(), where);
    await page.click('#btn-stop-job');
    await idle();
    assert.deepEqual([await status(), await undoSteps(), await page.isVisible('#btn-stop-job')], ['Make sample cancelled', before + 1, false]);
  });

  await t.test('it can be stopped with Escape, and then nothing has changed', async () => {
    await compose();
    const before = await undoSteps(), all = JSON.stringify(await song());
    // A long pattern, so that there is time.
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      App.changeSong('test', (s) => WaveSong.setNotes({ ...WaveSong.changePattern(s, 2, () => ({ bars: 16 })), tempo: 20 }, 2, s.tracks[0].id, [{ start: 0, length: 61000, key: 50, strength: 1 }]));
      App.makeSample();
    });
    assert.equal(await page.evaluate(() => [window.AudioEditor.state.busy, document.getElementById('lane-area').inert].join()), 'true,true');
    await page.keyboard.press('Escape');
    await idle();
    assert.deepEqual([await status(), await names(), await sounds(), await undoSteps(), await page.evaluate(() => document.getElementById('lane-area').inert)], ['Make sample cancelled', ['Lead', 'Bass', 'Drums'], [], before + 1, false]);
    await page.keyboard.press('Control+z');
    await steps(before);
    assert.equal(JSON.stringify(await song()), all);
  });

  await t.test('"Play to the end" is a sampler\'s own, and turns off and on as one step', async () => {
    await compose();
    await page.click('.lane-head.wide .sample');
    await idle();
    await page.keyboard.press('F4');
    await now();
    assert.equal(await page.isChecked('#set-sampler-whole'), true);
    const before = await undoSteps();
    await page.uncheck('#set-sampler-whole');
    assert.deepEqual([(await track()).instrument.sampler.whole, await undoSteps()], [false, before + 1]);
    await page.evaluate(() => window.WaveApp.visit({ track: window.WaveApp.song().tracks[0].id }));
    await now();
    assert.equal(await page.isVisible('#set-sampler-whole'), false);
    await page.keyboard.press('F3');
  });

  await t.test('the help\'s example: a tune that goes backwards, and higher and faster', async () => {
    await page.evaluate(() => {
      const { WaveApp: App } = window;
      App.stopSong();
      App.showWork(App.newWork());
      window.AudioEditor.setMode('compose');
    });
    await now();
    for (const [key, tick] of [[60, 0], [64, 480], [67, 960]]) {
      await click(key, tick + 20);
      await now();
    }
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+m');
    await idle();
    assert.equal(await status(), 'Made Synth sample from 3 notes. Unpack brings them back');
    await page.keyboard.press('F4');
    await now();
    await page.check('#set-zone-reverse');
    await now(); // what is clicked lets go of the keyboard right after the click: Space was faster than that 9 times of 60
    await play();
    await page.keyboard.press('Space');
    await page.keyboard.press('F3');
    await now();
    await click(72, 1920 + 20);
    await now();
    const s = await now();
    assert.deepEqual([s.notes.map(({ key }) => key), (await track()).instrument.sampler.zones[0].reverse], [[60, 72], true]);
  });

  // ---------- in a project ----------

  await t.test('in a project it is as it was when it is opened again, and can still be updated and unpacked, and no file is lost', async () => {
    await compose();
    await page.evaluate(() => window.WaveApp.visit({ chosen: [1, 2] }));
    await page.click('.lane-head.wide .sample');
    await idle();
    const save = async () => {
      await page.evaluate(() => window.WaveApp.setStatus('...'));
      await page.keyboard.press('Control+s');
    };
    const saved = async () => { await page.waitForFunction(() => !window.AudioEditor.state.busy && /^Saved the project/.test(document.getElementById('status').textContent)); await now(); };
    await save();
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.type('dialog.kajiba-dialog form input', 'Pack');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await saved();
    const audio = path.join(projects, 'Pack', 'audio'), wavs = () => fs.readdirSync(audio).filter((name) => name.endsWith('.wav')).sort(), all = await song();
    assert.equal(wavs().length, 1);
    const open = async () => {
      await page.goto('kajiba://app/editors/wave/index.html?project=Pack');
      await ready();
      await now();
    };
    await open();
    assert.deepEqual(await song(), all);
    assert.deepEqual([await small('Lead sample'), (await sounds()).map(([, name]) => name), await page.evaluate(() => window.AudioEditor.unsaved())], ['Made from 2 notes', ['Lead sample.wav'], false]);
    // Made again, the old one is not among the sounds any more, but its file is still there.
    await page.fill('#song-tempo', '100');
    await page.keyboard.press('Enter');
    await now();
    await row('Lead sample').locator('.update').click();
    await idle();
    assert.deepEqual(await sounds(), [[2, 'Lead sample.wav']]);
    const [first] = wavs(), size = fs.statSync(path.join(audio, first)).size;
    await save();
    await saved();
    assert.deepEqual([wavs().length, fs.statSync(path.join(audio, first)).size], [2, size]);
    // Undo to before that, saved, is the first one again.
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Control+z');
    await now();
    assert.deepEqual([await sounds(), await small('Lead sample')], [[[1, 'Lead sample.wav']], 'Out of date']);
    await page.keyboard.press('Control+y');
    await now();
    await save();
    await saved();
    await open();
    assert.deepEqual([await small('Lead sample'), (await sounds()).length], ['Made from 2 notes', 1]);
    await row('Lead sample').getByRole('button', { name: 'Unpack Lead sample' }).click();
    await now();
    assert.deepEqual([await names(), (await sounds()).length, await page.evaluate(() => window.WaveSong.notesOf(window.WaveApp.song(), 2, 1).length)], [['Lead', 'Bass', 'Drums'], 0, 4]);
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

'use strict';
// Drum kits and samplers in the real app: the drum lane, playing and recording it, and the sounds the song
// plays as they are edited, closed and missing. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, answerDialogs } = require('../../../tests/helpers/app.js');
const composePage = require('./compose-page.js');

const STEP = 240;

test('drum kits and samplers in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await answerDialogs(app, {});
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  const { now, keysOf, spot, click, drag, fresh, tick } = composePage(page);
  const setSong = async (fn, arg) => { await page.evaluate(([code, value]) => { const change = new Function('s', 'W', 'v', 'return (' + code + ')(s, W, v)'); window.WaveApp.changeSong('test', (s) => change(s, window, value)); }, [fn.toString(), arg]); return now(); };
  const pads = () => page.evaluate(() => window.WaveSong.padsOf(window.WaveApp.track()).map(({ id, name, clip, moved }) => ({ id, name, clip, moved })));
  // A new song in Compose, with a kit chosen.
  const withKit = async () => {
    await fresh();
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    await page.click('#btn-add-drums');
    return now();
  };
  // A sound in the project's list, `seconds` long. Gives its id. Edit shows it.
  const sound = (name, seconds = 1) => page.evaluate(([file, n]) => window.AudioEditor.setDoc([Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 20))], 44100, file).id, [name, seconds * 44100]);

  await t.test('a kit is added with its sounds, and a click turns a hit on and off', async () => {
    let s = await withKit();
    assert.deepEqual([s.tracks, s.status, s.at.kit, s.at.key], [['Synth', 'Drums'], 'Added Drums', true, 0]);
    assert.equal(await page.evaluate(() => window.WaveApp.wideLane().keys.length), 10);
    assert.equal(await page.isVisible('.lane-head.wide .octave'), false);
    assert.match(await page.textContent('.lane-head.wide .keys'), /10 drums/);
    await click(1, 4 * STEP + 60);
    s = await now();
    assert.deepEqual([keysOf(s), s.undo, s.at.key], [[[4 * STEP, 1, STEP]], 2, 1]);
    await click(1, 4 * STEP + 60);
    s = await now();
    assert.deepEqual([keysOf(s), s.undo], [[], 3]);
    // Two clicks in a row, as quick as a double-click: on and off, and no box.
    const { x, y } = await spot(3, 100);
    await page.mouse.dblclick(x, y);
    s = await now();
    assert.deepEqual([keysOf(s), await page.isVisible('#note-box')], [[], false]);
    await click(3, 100);
    await click(3, 100, { button: 'right' });
    assert.deepEqual(keysOf(await now()), []);
    assert.match(await page.getAttribute('#grid', 'title'), /add a hit, or remove it/);
  });

  await t.test('a hit is in one row whichever rows there are, and can be dragged to another sound but not out of the kit', async () => {
    await withKit();
    await click(0, 60);
    await page.keyboard.press('+');
    let s = await now();
    await click(0, 3 * 160 + 20); // six rows per beat: another row than the hit's own
    s = await now();
    assert.deepEqual(keysOf(s).map(([start]) => start), [0, 480]);
    await page.keyboard.press('-');
    await now();
    await drag([0, 60], [9, 60 + STEP]);
    s = await now();
    assert.deepEqual(keysOf(s)[0].slice(0, 2), [STEP, 9]);
    assert.equal(s.notes.length, 2, 'a drag removes nothing');
    const shift = async (from, to) => { await page.keyboard.down('Shift'); await drag(from, to); await page.keyboard.up('Shift'); };
    await shift([9, STEP + 60], [9, 4 * STEP]);
    s = await now();
    assert.ok(s.notes[0].strength < 0.7, String(s.notes[0].strength));
    assert.equal(s.notes.length, 2);
    // Both are chosen and moved as far as the one at the edge can go.
    await page.keyboard.press('Control+A');
    await page.keyboard.press('ArrowRight');
    assert.deepEqual(keysOf(await now()).map(([, key]) => key), [9, 0]);
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual(keysOf(await now()).map(([, key]) => key), [9, 0], 'the other one is at the other edge');
    await page.keyboard.press('Shift+ArrowRight');
    s = await now();
    assert.deepEqual([keysOf(s).map(([, key]) => key), s.status], [[9, 0], 'A drum kit has no octaves. Left and Right go to the sound beside.']);
    await page.keyboard.press('Shift+ArrowDown');
    s = await now();
    assert.match(s.status, /A drum sounds to its end/);
    assert.ok(s.notes.every((n) => n.length <= STEP));
  });

  await t.test('hits are chosen with Ctrl, repeated in their box without a slide, and said by the sound\'s name', async () => {
    await withKit();
    await click(1, 60);
    await click(3, 60);
    await page.keyboard.down('Control');
    await click(1, 60);
    await page.keyboard.up('Control');
    let s = await now();
    assert.deepEqual([s.notes.length, s.at.chosen], [2, [0]]);
    await page.keyboard.press('F6');
    await now();
    assert.equal(await page.textContent('#grid-text'), 'Snare at 1.1, row 1 of 4, strength 80 %, chosen');
    await page.keyboard.press('Enter');
    assert.equal(await page.isVisible('#note-box'), true);
    assert.deepEqual([await page.textContent('#note-count'), await page.isVisible('#note-slide'), await page.isVisible('#note-repeat')], ['1 hit', false, true]);
    await page.fill('#note-repeat', '4');
    await page.fill('#note-length', '2');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([s.notes[0].repeat, s.notes[0].length], [4, 2 * STEP]);
    assert.equal(await page.textContent('#grid-text'), 'Snare at 1.1, row 1 of 4, 4 times over 2 rows, strength 80 %, chosen');
    await page.keyboard.press('Shift+ArrowDown');
    assert.equal((await now()).notes[0].length, 3 * STEP, 'what is repeated has a length');
    await page.keyboard.press('Shift+ArrowUp');
    // The cursor, and Insert as a click.
    await page.keyboard.press('Escape');
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
    s = await now();
    assert.equal(s.at.key, 9, 'it stays in the kit');
    assert.match(await page.textContent('#grid-text'), /^Tom low at 1\.1, row 1 of 4, empty$/);
    await page.keyboard.press('Insert');
    assert.equal((await now()).notes.length, 3);
    await page.keyboard.press('Insert');
    assert.equal((await now()).notes.length, 2);
    // A synth has its box as before, and its own cursor.
    await page.keyboard.press('Control+Shift+Tab');
    s = await now();
    assert.deepEqual([s.at.kit, s.at.key], [false, 60]);
    await page.keyboard.press('Insert');
    await page.keyboard.press('Enter');
    assert.equal(await page.isVisible('#note-slide'), true);
    await page.keyboard.press('Escape');
  });

  await t.test('copied hits go by their sounds in their kit and by their places in another, and never to a synth', async () => {
    await withKit();
    await click(1, 60);
    await click(3, STEP + 60);
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Control+C');
    assert.equal((await now()).status, 'Copied 2 hits');
    const all = await pads();
    await setSong((s, W, [hat, snare]) => W.WaveSong.removePad(W.WaveSong.movePad(s, W.WaveApp.at().track, hat, 0), W.WaveApp.at().track, snare), [all[3].id, all[1].id]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Control+V');
    let s = await now();
    assert.match(s.status, /^Pasted 1 hit, but not 1 hit on drums this kit does not have$/);
    assert.equal(s.notes[s.at.chosen[0]].key, 0, 'the hat is first now');
    await page.click('#btn-add-drums');
    await now();
    await page.keyboard.press('Control+V');
    s = await now();
    assert.deepEqual([s.notes.map((n) => n.key), s.status], [[1, 3], 'Pasted 2 hits']);
    await page.locator('#track-list .pick').first().click();
    await now();
    await page.keyboard.press('Control+V');
    s = await now();
    assert.deepEqual([s.notes.length, s.status], [0, 'Those are drum hits, so they can only be pasted in a drum kit.']);
    await page.keyboard.press('Home');
    await now();
    await click(60, 60);
    await page.keyboard.press('Control+C');
    assert.equal((await now()).status, 'Copied 1 note');
    await page.locator('#track-list .pick').last().click();
    await now();
    await page.keyboard.press('Control+V');
    s = await now();
    assert.deepEqual([s.notes.length, s.status], [2, 'Those are notes, so they cannot be pasted in a drum kit.']);
  });

  await t.test('the letters play the kit\'s sounds in order, also the last ones of a large kit, and they are recorded', async () => {
    let s = await withKit();
    const held = () => page.evaluate(() => window.WaveApp.heldKeys());
    await page.keyboard.down('KeyS');
    assert.deepEqual(await held(), [1]);
    await page.keyboard.up('KeyS');
    await page.keyboard.down('KeyQ');
    assert.deepEqual(await held(), [], 'there are only ten');
    await page.keyboard.up('KeyQ');
    await page.keyboard.press('PageUp');
    assert.match((await now()).status, /already play the last drums/);
    await setSong((song, W) => { let out = song; for (let i = 0; i < 25; i++) out = W.WaveSong.addPad(out, W.WaveApp.at().track).song; return out; });
    await page.keyboard.press('PageUp');
    assert.match((await now()).status, /^Z now plays Drum 3, and the keys after it the drums after that$/);
    await page.keyboard.down('KeyZ');
    assert.deepEqual(await held(), [12]);
    await page.keyboard.up('KeyZ');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('Control+Z');

    await tick('count-in', false);
    await page.click('#btn-record');
    await page.waitForFunction(() => window.WaveApp.isRecording() && window.WaveApp.heardTick() > 300);
    await page.keyboard.down('KeyD');
    await page.waitForFunction((tick) => window.WaveApp.heardTick() > tick, 1400);
    await page.keyboard.up('KeyD');
    await page.click('#btn-record');
    s = await now();
    assert.equal(s.status, 'Recorded 1 hit');
    assert.deepEqual(s.notes.map(({ key, length, start }) => [key, length, start % STEP]), [[3, STEP, 0]]);
    await page.keyboard.press('Space');
    await tick('count-in', true);
  });

  await t.test('a kit and a sampler play what is in the song, and Render has the same sounds', async () => {
    await withKit();
    const id = await sound('tone.wav');
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    await setSong((s, W, one) => {
      const kit = W.WaveApp.at().track, made = W.WaveSong.addTrack(s, 'sampler');
      let song = W.WaveParts.addZone(made.song, { track: made.id, layer: 0 }, one).song;
      song = W.WaveSong.setNotes(song, song.patterns[0].id, made.id, [{ start: 0, length: 960, key: 60, strength: 1 }]);
      return W.WaveSong.changeTrack(song, kit, (track) => ({ mix: { ...track.mix, mute: true } }));
    }, id);
    const peakOf = async () => {
      await page.keyboard.press('F5');
      await page.click('#render-pattern');
      await page.click('#btn-render');
      await page.waitForFunction(() => window.AudioEditor.state.mode === 'edit' && !window.AudioEditor.state.busy);
      const peak = await page.evaluate(() => { let p = 0; for (const x of window.AudioEditor.state.doc.chs[0]) p = Math.max(p, Math.abs(x)); return p; });
      await page.evaluate(() => window.AudioEditor.setMode('compose'));
      return peak;
    };
    assert.ok((await peakOf()) > 0.02);
    // Live: the sampler's strip moves.
    await page.evaluate(() => {
      const { live } = window.WaveApp, send = live.onAt;
      window.loudest = 0;
      live.onAt = (at) => { window.loudest = Math.max(window.loudest, at.peaks[2]); send(at); };
    });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.loudest > 0.02);
    await page.keyboard.press('Space');
    assert.deepEqual(await page.evaluate(() => [...window.WaveApp.live.given.keys()].length), 1);
  });

  await t.test('sounds that are too long together are said, and the rest of the song plays at the first press', async () => {
    await withKit();
    const id = await sound('long.wav');
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    const most = await page.evaluate(() => { const { MOST } = window.EngineSong, before = MOST.sounds; MOST.sounds = 1000; return before; });
    await setSong((s, W, one) => { const kit = W.WaveApp.at().track; return W.WaveParts.setPadSound(s, kit, W.WaveSong.padsOf(W.WaveSong.trackOf(s, kit))[1].id, one); }, id);
    assert.match((await now()).status, /^The recorded sounds in the song are too long/);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying() && window.WaveApp.heardTick() > 300);
    // Said again while it plays and a key is held, after there has been room: it plays on, and the key comes up.
    await page.locator('#track-list .pick').first().click();
    await page.evaluate(() => {
      const { live } = window.WaveApp, send = live.send.bind(live);
      window.sent = [];
      live.send = (message, ...rest) => { window.sent.push([message.type, message.id]); send(message, ...rest); };
    });
    const room = (samples) => page.evaluate((n) => { window.EngineSong.MOST.sounds = n; }, samples);
    await room(most);
    await setSong((s) => ({ ...s, tempo: 130 }));
    await room(1000);
    await page.keyboard.down('KeyZ');
    assert.match((await now()).status, /^The recorded sounds in the song are too long/);
    assert.equal((await now()).playing, true);
    await page.keyboard.up('KeyZ');
    const notes = () => page.evaluate(() => window.sent.filter(([type]) => type === 'on' || type === 'off').map(([type]) => type).join());
    assert.equal(await notes(), 'on,off');
    // Something that does stop the engine, with a key held: every note that was sent is ended.
    await page.keyboard.down('KeyX');
    await page.evaluate(() => window.WaveApp.live.onError('It stopped.'));
    await page.keyboard.up('KeyX');
    assert.deepEqual([(await now()).playing, await notes()], [false, 'on,off,on,off']);
    // Also when nothing plays.
    await page.keyboard.down('KeyC');
    await page.evaluate(() => window.WaveApp.live.onError('It stopped.'));
    await page.keyboard.up('KeyC');
    assert.equal(await notes(), 'on,off,on,off,on,off');
    await page.evaluate(() => { delete window.WaveApp.live.send; });
    await page.evaluate((before) => { window.EngineSong.MOST.sounds = before; }, most);
  });

  await t.test('what rings at the end of a song rings out, as in Render, and a key that is held is not let go', async () => {
    await withKit();
    await setSong((s, W) => {
      const kit = W.WaveApp.at().track, crash = W.WaveSong.padsOf(W.WaveSong.trackOf(s, kit)).findIndex((pad) => pad.name === 'Crash'), pattern = s.patterns[0].id;
      const song = W.WaveSong.changePattern({ ...s, tempo: 240 }, pattern, () => ({ bars: 1 }));
      return W.WaveSong.setNotes(song, pattern, kit, [{ start: 3 * 960, length: 240, key: crash, strength: 1 }]);
    });
    await page.evaluate(() => {
      const { live } = window.WaveApp, send = live.send.bind(live), told = live.onAt;
      window.sent = [];
      window.after = [];
      live.send = (message, ...rest) => { window.sent.push(message.type); send(message, ...rest); };
      live.onAt = (at) => { if (!at.playing && window.sent.includes('play')) window.after.push(at.peaks[1]); told(at); };
    });
    await page.click('#btn-song-loop');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.heardTick() > 1000);
    await page.keyboard.down('KeyZ');
    await page.waitForFunction(() => !window.WaveApp.isPlaying() && window.after.length > 25);
    const { sent, after, held } = await page.evaluate(() => ({ sent: window.sent, after: window.after, held: window.WaveApp.heldKeys() }));
    assert.equal(sent.includes('stop'), false, sent.join());
    assert.ok(after[20] > after[0] / 10 && after[20] > 0.005, 'about half a second later it still rings: ' + after.slice(0, 25).map((x) => x.toFixed(3)));
    assert.deepEqual(held, [0]);
    await page.keyboard.up('KeyZ');
    // One's own Stop lets the notes go, as before. With Loop pattern on again: the song has ended, and from there it would
    // end by itself a few ms later, before a slow runner's Space (2026-12-09).
    await page.click('#btn-song-loop');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => window.sent.includes('stop')), true);
    await page.evaluate(() => { delete window.WaveApp.live.send; });
  });

  await t.test('the keys play the kit that is chosen, also after a larger one where they played the last drums', async () => {
    await withKit();
    await setSong((song, W) => { let out = song; for (let i = 0; i < 40; i++) out = W.WaveSong.addPad(out, W.WaveApp.at().track).song; return out; });
    await page.keyboard.press('PageUp');
    await page.keyboard.press('PageUp');
    assert.match((await now()).status, /^Z now plays/);
    await page.click('#btn-add-drums');
    await now();
    await page.keyboard.down('KeyZ');
    assert.deepEqual(await page.evaluate(() => window.WaveApp.heldKeys()), [0]);
    await page.keyboard.up('KeyZ');
    await page.keyboard.press('F4');
    await now();
    assert.equal(await page.locator('.tile').count(), 10);
    // Also when the kit itself gets smaller.
    await page.keyboard.press('Control+Shift+Tab');
    await page.keyboard.press('PageUp');
    await page.keyboard.press('PageUp');
    await setSong((song, W) => { const { track } = W.WaveApp.at(); let out = song; for (const pad of W.WaveSong.padsOf(W.WaveSong.trackOf(song, track)).slice(5)) out = W.WaveSong.removePad(out, track, pad.id); return out; });
    assert.equal(await page.locator('.tile').count(), 5);
  });

  await t.test('a sound that is edited takes its places in the song with it, and undo brings the very same song back', async () => {
    await withKit();
    const id = await sound('tone.wav');
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    await setSong((s, W, one) => {
      const kit = W.WaveApp.at().track, [, snare] = W.WaveSong.padsOf(W.WaveSong.trackOf(s, kit));
      return W.WaveSong.changePad(W.WaveParts.setPadSound(s, kit, snare.id, one), kit, snare.id, (pad) => ({ clip: { ...pad.clip, start: 10000, end: 30000 } }));
    }, id);
    // A step that undo can go back to has places in the sound too.
    await setSong((s) => ({ ...s, tempo: 99 }));
    const places = async () => { const [, { clip, moved }] = await pads(); return [clip.start, clip.end, moved]; };
    const given = () => page.evaluate(() => [...window.WaveApp.live.given.values()][0].doc === window.AudioEditor.state.work.sounds[0].doc);
    const first = await page.evaluate(() => { window.firstSong = window.WaveApp.song(); return window.firstSong.tempo; });
    assert.equal(first, 99);
    await page.keyboard.press('F2');
    assert.match(await page.textContent('#used-by-group'), /^Used by: Drums \(Snare\)$/);
    assert.match(await page.getAttribute('#used-by-group', 'title'), /heard there too/);
    const idle = () => page.waitForFunction(() => !window.AudioEditor.state.busy);
    const edits = [
      ['Delete before it', async () => { await page.evaluate(() => window.AudioEditor.select(0, 4000)); await page.click('#btn-delete'); }, [6000, 26000, false]],
      ['Delete its start', async () => { await page.evaluate(() => window.AudioEditor.select(9000, 12000)); await page.click('#btn-delete'); }, [9000, 27000, true]],
      ['Keep a part', async () => { await page.evaluate(() => window.AudioEditor.select(5000, 35000)); await page.click('#btn-crop'); }, [5000, 25000, false]],
      ['Reverse', async () => { await page.evaluate(() => window.AudioEditor.select(3, 3)); await page.click('#btn-reverse'); }, [14100, 34100, false]],
      ['Insert silence', async () => { await page.evaluate(() => window.AudioEditor.select(0, 0)); await page.fill('#silence-seconds', '1'); await page.click('#btn-insert-silence'); }, [54100, 74100, false]],
      ['Length', async () => { await page.evaluate(() => window.AudioEditor.select(0, 0)); await page.uncheck('#len-keep-pitch'); await page.fill('#len-percent', '200'); await page.click('#btn-length'); }, [20000, 60000, false]],
      ['Seamless loop', async () => { await page.evaluate(() => window.AudioEditor.select(0, 0)); await page.fill('#loop-seconds', '0.5'); await page.click('#btn-seamless'); }, [10000, 22050, true]],
      ['Fade in', async () => { await page.evaluate(() => window.AudioEditor.select(0, 44100)); await page.click('#btn-fade-in'); }, [10000, 30000, false]],
      ['Echo that rings out', async () => { await page.click('#btn-echo'); }, [10000, 30000, false]],
      // Cut is copy and delete; what it copied stays for the pastes after it (undo does not take it back).
      ['Cut before it', async () => { await page.evaluate(() => window.AudioEditor.select(0, 4000)); await page.keyboard.press('Control+X'); }, [6000, 26000, false]],
      ['Paste in its middle', async () => { await page.evaluate(() => window.AudioEditor.select(15000, 15000)); await page.keyboard.press('Control+V'); }, [10000, 34000, false]],
      // Its start was in what the paste replaced: it goes on after what is put in, and is marked.
      ['Paste over its start', async () => { await page.evaluate(() => window.AudioEditor.select(9000, 12000)); await page.keyboard.press('Control+V'); }, [13000, 31000, true]],
      ['Paste as mix', async () => { await page.evaluate(() => window.AudioEditor.select(0, 0)); await page.keyboard.press('Control+Shift+V'); }, [10000, 30000, false]],
    ];
    for (const [name, act, after] of edits) {
      await page.evaluate(() => { const { state } = window.AudioEditor; window.before = state.doc; });
      await act();
      await page.waitForFunction(() => window.AudioEditor.state.doc !== window.before);
      await idle();
      assert.deepEqual(await places(), after, name);
      assert.equal(await given(), true, name + ': the engine has it as it is now');
      await page.keyboard.press('Control+Z');
      assert.deepEqual(await places(), [10000, 30000, false], name);
      assert.equal(await page.evaluate(() => window.WaveApp.song() === window.firstSong), true, name);
      await page.keyboard.press('Control+Y');
      assert.deepEqual(await places(), after, name + ', again');
      await page.keyboard.press('Control+Z');
      assert.equal(await given(), true, name);
    }
    // Undo in Compose while the sound is edited: the song one comes back to fits it.
    await page.evaluate(() => { window.before = window.AudioEditor.state.doc; window.AudioEditor.select(0, 4000); });
    await page.click('#btn-delete');
    await page.waitForFunction(() => window.AudioEditor.state.doc !== window.before);
    await idle();
    await page.keyboard.press('F3');
    await page.keyboard.press('Control+Z');
    assert.deepEqual([(await now()).tempo, await places()], [120, [6000, 26000, false]]);
    await page.keyboard.press('F2');
    await page.keyboard.press('Control+Z');
    assert.deepEqual(await places(), [10000, 30000, false]);
  });

  await t.test('the cross on a sound the song uses closes only its tab, it goes when nothing plays it, and one that is missing is said', async () => {
    await withKit();
    const id = await sound('crack.wav'), other = await sound('other.wav');
    await setSong((s, W, one) => { const kit = W.WaveApp.at().track; return W.WaveParts.setPadSound(s, kit, W.WaveSong.padsOf(W.WaveSong.trackOf(s, kit))[1].id, one); }, id);
    await page.evaluate(() => { for (const s of window.AudioEditor.state.work.sounds) s.savedDoc = s.doc; });
    // A drum that is calculated does not use the sound it played before.
    await setSong((song, W) => { const kit = W.WaveApp.at().track; return W.WaveSong.changePad(song, kit, W.WaveSong.padsOf(W.WaveSong.trackOf(song, kit))[1].id, () => ({ source: 'synth' })); });
    await page.keyboard.press('F2');
    assert.equal(await page.isVisible('#used-by-group'), false);
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('F3');
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('F2');
    await page.click('#tabs .sound-tab >> nth=0');
    await page.keyboard.press('Control+w');
    const count = () => page.evaluate(() => window.AudioEditor.state.work.sounds.length);
    const tabs = () => page.$$eval('#tabs .sound-tab [role="tab"]', (all) => all.map((one) => one.textContent));
    let s = await now();
    assert.deepEqual([await count(), await tabs(), s.status], [2, ['other.wav'], 'crack.wav is still played by Drums (Snare), in Sound (F4). Edit sound there opens it again']);
    assert.equal(await page.evaluate(() => window.AudioEditor.state.work.shown.name), 'other.wav');
    await page.keyboard.press('F3');
    assert.equal(await page.isVisible('#track-list li.silent'), false, 'the snare still plays it');
    // A sound the project does not have: its save was interrupted, or the song is from somewhere else. crack.wav has no tab, and nothing plays it now.
    await setSong((song, W, gone) => { const kit = W.WaveApp.at().track; return W.WaveParts.setPadSound(song, kit, W.WaveSong.padsOf(W.WaveSong.trackOf(song, kit))[1].id, gone); }, other + 50);
    assert.deepEqual(await page.evaluate(() => window.AudioEditor.state.work.sounds.map(({ name }) => name)), ['other.wav'], 'a sound with no tab goes with the last drum that played it');
    assert.equal(await page.textContent('#track-list li.silent small'), '1 drum has no sound');
    assert.match(await page.getAttribute('#track-list li.silent .pick', 'title'), /^These have no sound: Snare\./);
    assert.equal(await page.getAttribute('.lane-head.silent .top .ic', 'title'), 'These have no sound: Snare');
    await click(1, 60);
    await page.keyboard.press('Space');
    s = await now();
    assert.equal(s.playing, true, 'the rest is heard');
    await page.keyboard.press('Space');
    await page.keyboard.press('F2');
    assert.equal(await page.isVisible('#used-by-group'), false);
    // Undo (the hit, then the sound that is not there) brings back the snare's sound, still with no tab.
    await page.keyboard.press('F3');
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    assert.deepEqual(await page.evaluate(() => [...window.WaveParts.needed(window.WaveApp.song())]), [id]);
    assert.deepEqual([await count(), await tabs()], [2, ['other.wav']]);
    await now(); // the list shows it with the next picture
    assert.equal(await page.isVisible('#track-list li.silent'), false);
  });

  await t.test('the drum beat in the help, step by step', async () => {
    await fresh();
    await page.evaluate(() => {
      window.AudioEditor.setMode('edit');
      // Silence, and then a hit.
      window.AudioEditor.setDoc([Float32Array.from({ length: 44100 }, (_, i) => (i < 8000 ? 0 : 0.8 * Math.sin(i / 8) * Math.exp(-(i - 8000) / 4000)))], 44100, 'door.wav');
    });
    await page.click('#btn-trim');
    await page.waitForFunction(() => window.AudioEditor.state.doc.chs[0].length < 40000 && !window.AudioEditor.state.busy);
    await page.keyboard.press('F3');
    await page.click('#btn-add-drums');
    await now();
    const BEAT = 4 * STEP, column = async (name) => (await pads()).findIndex((pad) => pad.name === name);
    for (const [name, rows] of [['Kick', [0, 8]], ['Snare', [4, 12]], ['Hat', [0, 2, 4, 6, 8, 10, 12, 14]]]) {
      for (const row of rows) await click(await column(name), row * STEP + 60);
    }
    let s = await now();
    const bar = s.notes.map((n) => [n.start, n.key]);
    assert.equal(bar.length, 12);
    await page.keyboard.press('Space');
    assert.equal((await now()).playing, true);
    await page.keyboard.press('Control+A');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+D');
    s = await now();
    assert.deepEqual(s.notes.map((n) => [n.start, n.key]), [0, 1, 2, 3].flatMap((n) => bar.map(([start, key]) => [start + n * 4 * BEAT, key])));
    await page.keyboard.press('Escape');
    assert.equal((await now()).playing, true, 'that let go of the copy, and nothing else');
    await page.keyboard.press('Space');
    const last = 3 * 4 * BEAT;
    await page.evaluate((tick) => window.WaveApp.visit({ tick }), last);
    await now();
    await page.keyboard.down('Shift');
    await drag([3, last + 2 * STEP + 60], [3, last + 4 * STEP + 60]);
    await page.keyboard.up('Shift');
    s = await now();
    assert.deepEqual(s.notes.filter((n) => n.strength < 0.7).map((n) => [n.key, n.start]), [[3, last + 2 * STEP]]);
    await page.keyboard.press('Escape');
    assert.equal(s.notes.length, 48);
    await page.keyboard.press('F4');
    await page.click('#pad-list .pick >> text=Snare');
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', { label: 'door.wav' });
    s = await now();
    assert.equal(s.status, 'It plays door.wav now');
    const { x, y } = await page.locator('#pad-start').boundingBox();
    await page.mouse.move(x + 14, y + 20);
    await page.mouse.down();
    await page.mouse.move(x + 38, y + 20);
    await page.mouse.up();
    assert.ok((await pads())[1].clip.start > 500);
    await page.focus('#set-pad-tune');
    await page.keyboard.press('ArrowUp');
    await page.focus('#set-pad-sends-reverb');
    await page.keyboard.press('PageUp');
    await page.keyboard.press('Space');
    await page.click('#pad-edit');
    s = await now();
    assert.deepEqual([s.mode, s.playing, await page.evaluate(() => window.AudioEditor.state.name)], ['edit', true, 'door.wav']);
    await page.click('#btn-filter');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && [...window.WaveApp.live.given.values()][0].doc === window.AudioEditor.state.doc);
    assert.equal((await now()).playing, true);
    await page.keyboard.press('F4');
    await page.keyboard.press('Space');
    await page.keyboard.press('F3');
    await page.keyboard.press('Home');
    await now();
    await page.keyboard.down('Control');
    await click(1, 12 * STEP + 60);
    await page.keyboard.up('Control');
    await now();
    await page.keyboard.press('Enter');
    await page.fill('#note-repeat', '4');
    await page.fill('#note-length', '2');
    await page.keyboard.press('Enter');
    s = await now();
    const roll = s.notes.filter((n) => n.repeat);
    assert.deepEqual(roll.map((n) => [n.key, n.start, n.repeat, n.length]), [[1, 12 * STEP, 4, 2 * STEP]]);
    assert.equal(await page.isVisible('#note-box'), false);
  });

  assert.deepEqual(errors, []);
});

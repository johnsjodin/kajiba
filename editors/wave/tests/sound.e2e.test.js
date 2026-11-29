'use strict';
// Sound in the real app: the knobs, the pictures, the kit's drums and the recorded sounds, with a real mouse and
// keyboard, also while something is going on. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs, sizePage } = require('../../../tests/helpers/app.js');
const WAV = require('../src/wav.js');
const Controls = require('../src/controls.js');
const composePage = require('./compose-page.js');

test('Sound in the real app', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-sound-'));
  const file = path.join(folder, 'crash.wav');
  fs.writeFileSync(file, Buffer.from(WAV.encodeWav([Float32Array.from({ length: 22050 }, (_, i) => Math.sin(i / 9) * 0.4)], 44100)));
  const { app, page, errors } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  await answerDialogs(app, { paths: [file] });
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await sizePage(app, page);
  const { now, fresh } = composePage(page);

  const track = () => page.evaluate(() => window.WaveApp.track());
  const at = () => page.evaluate(() => window.WaveApp.at());
  const pads = () => page.evaluate(() => window.WaveSong.padsOf(window.WaveApp.track()));
  const undoSteps = async () => (await now()).undo;
  const sound = (name, seconds = 1) => page.evaluate(([called, n]) => window.AudioEditor.setDoc([Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 20))], 44100, called, { show: false }).id, [name, seconds * 44100]);
  // A new song with one more track of a kind, which is shown in Sound.
  const open = async (kind) => {
    await fresh();
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    if (kind !== 'synth') await page.click('#btn-add-' + kind);
    await page.keyboard.press('F4');
    await now();
  };
  const middle = async (selector) => { const box = await page.locator(selector).boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  // (What is clicked lets go of the keyboard right after the click: now() waits for that.)
  const grab = async (selector, dx, dy, { drop = true } = {}) => {
    const { x, y } = await middle(selector);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2);
    await page.mouse.move(x + dx, y + dy);
    if (!drop) return;
    await page.mouse.up();
    await now();
  };
  const CUTOFF = '#set-voice-filter-cutoff';
  const cutoff = async () => (await track()).instrument.synth.filter.cutoff;

  await t.test('F4 shows the chosen track\'s instrument, and the letters play it', async () => {
    await open('drums');
    const seen = () => page.evaluate(() => ['instrument', 'pads', 'compose', 'menu-track', 'btn-piano', 'btn-record', 'sound-keys', 'sound-tiles'].filter((id) => document.getElementById(id).checkVisibility()));
    assert.deepEqual(await seen(), ['instrument', 'pads', 'btn-piano', 'sound-tiles']);
    assert.equal(await page.getAttribute('#mode-sound', 'aria-current'), 'true');
    assert.equal(await page.inputValue('#sound-track'), String((await at()).track));
    await page.keyboard.down('KeyS');
    await page.waitForSelector('.tile.lit');
    assert.equal(await page.textContent('.tile.lit span'), 'Snare');
    await page.keyboard.up('KeyS');
    await page.click('#btn-previous-track');
    await now();
    assert.deepEqual(await seen(), ['instrument', 'btn-piano', 'sound-keys']);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.card h2')].filter((el) => el.checkVisibility()).map((el) => el.textContent)), ['Oscillators', 'Filter', 'Formant', 'Envelopes', 'LFO', 'Output']);
    await page.keyboard.press('Control+Tab');
    await now();
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.card h2')].filter((el) => el.checkVisibility()).map((el) => el.textContent)), ['Kick', 'Filter', 'Drive', 'Volume envelope', 'Pitch', 'Output']);
    await page.selectOption('#sound-track', { index: 0 });
    await page.keyboard.press('PageUp');
    assert.match(await page.textContent('#sound-keys-text'), /octave 5/);
    await page.keyboard.press('PageDown');
    // A double-click on a lane's head in Compose gets here too.
    await page.keyboard.press('F3');
    await now();
    await page.locator('.lane-head:not(.wide) .name').dblclick();
    assert.equal((await now()).mode, 'sound');
    assert.equal((await track()).kind, 'drums');
  });

  await t.test('a knob is dragged, turned with the wheel and the keys, and goes back with a double-click', async () => {
    await open('synth');
    assert.equal(await cutoff(), 8000);
    await grab(CUTOFF, 0, 60);
    const low = await cutoff();
    assert.ok(low < 1500 && low > 300, String(low));
    assert.equal(await undoSteps(), 1);
    assert.equal(await page.textContent(CUTOFF + ' text'), low >= 1000 ? (low / 1000).toFixed(2) + 'k' : String(low));
    // With Shift it goes a fifth as far.
    await page.keyboard.down('Shift');
    await grab(CUTOFF, 0, 60);
    await page.keyboard.up('Shift');
    assert.ok(Math.log2(low / (await cutoff())) < Math.log2(8000 / low) / 4);
    await page.keyboard.press('Control+Z');
    assert.equal(await cutoff(), low);
    const { x, y } = await middle(CUTOFF);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -100);
    await page.mouse.wheel(0, -100);
    await page.waitForFunction((before) => window.WaveApp.track().instrument.synth.filter.cutoff > before * 1.1, low);
    await page.waitForFunction(() => window.AudioEditor.state.work.songHistory.undo.length === 2);
    await page.focus(CUTOFF);
    const before = await cutoff();
    for (let i = 0; i < 3; i++) await page.keyboard.down('ArrowUp');
    await page.keyboard.up('ArrowUp');
    assert.ok(Math.abs((await cutoff()) / before - 2 ** (3 / 12)) < 0.01);
    assert.equal(await undoSteps(), 3, 'a held key is one step');
    await page.keyboard.press('End');
    assert.equal(await cutoff(), 20000);
    await page.keyboard.press('Home');
    assert.equal(await cutoff(), 20);
    await page.mouse.dblclick(x, y);
    assert.equal(await cutoff(), 8000);
    assert.match(await page.getAttribute(CUTOFF, 'title'), /^Cutoff: 8\.00 kHz\. .*A double-click: 8\.00 kHz$/);
    assert.deepEqual([await page.getAttribute(CUTOFF, 'role'), await page.getAttribute(CUTOFF, 'aria-label'), await page.getAttribute(CUTOFF, 'aria-valuetext')], ['slider', 'Cutoff of Synth', '8.00 kHz']);
  });

  await t.test('Escape takes back what is being turned, and then nothing more is changed by that drag', async () => {
    await open('synth');
    await grab(CUTOFF, 0, 60, { drop: false });
    assert.ok((await cutoff()) < 2000);
    await page.keyboard.press('Escape');
    assert.equal(await cutoff(), 8000);
    const { x, y } = await middle(CUTOFF);
    await page.mouse.move(x, y + 90);
    await page.mouse.up();
    assert.deepEqual([await cutoff(), await undoSteps()], [8000, 0]);
  });

  await t.test('what is turned stays with the track where it began, and a saved song has it', async () => {
    await open('synth');
    await page.keyboard.press('F3');
    await page.click('#btn-add-synth');
    await page.keyboard.press('F4');
    await now();
    const first = (await track()).id;
    await grab(CUTOFF, 0, 40, { drop: false });
    const turned = await cutoff();
    await page.keyboard.press('Control+Tab');
    const { x, y } = await middle(CUTOFF);
    await page.mouse.move(x, y + 80);
    await page.mouse.up();
    const values = await page.evaluate(() => window.WaveApp.song().tracks.map((one) => [one.id, one.instrument.synth.filter.cutoff]));
    assert.notEqual((await at()).track, first);
    for (const [id, value] of values) assert.ok(id === first ? value < 2000 : value === 8000, JSON.stringify(values));
    assert.equal(values.find(([id]) => id === first)[1], turned, 'the drag ended when another track was chosen');
    // The track goes away in the middle of a drag: nothing happens, and nothing breaks.
    await page.keyboard.press('Control+Tab');
    await grab(CUTOFF, 0, -10, { drop: false });
    for (let i = 0; i < 5; i++) await page.keyboard.press('Control+Z');
    await page.mouse.move(x, y - 60);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.WaveApp.song().tracks.length), 1);
    assert.equal(await cutoff(), 8000);
  });

  await t.test('a drag ends when its knob goes away, with another kind of track or another mode, and the next one works', async () => {
    await open('drums');
    await page.keyboard.press('Control+Shift+Tab');
    await now();
    for (const [away, back] of [['Control+Tab', 'Control+Shift+Tab'], ['F3', 'F4']]) {
      await page.mouse.dblclick(...Object.values(await middle(CUTOFF)));
      await now();
      await grab(CUTOFF, 0, 40, { drop: false });
      const value = await cutoff();
      assert.ok(value < 5000, String(value));
      await page.keyboard.press(away);
      await now();
      await page.mouse.move(900, 300);
      await page.mouse.up();
      await page.keyboard.press(back);
      await now();
      assert.equal(await cutoff(), value, away + ': nothing more was changed');
      await grab(CUTOFF, 0, -30);
      assert.ok((await cutoff()) > value * 1.5, away + ': the next drag works');
    }
  });

  await t.test('undo in the middle of a drag ends it: nothing more is changed, and redo is still there', async () => {
    await open('sampler');
    const ids = [await sound('a.wav'), await sound('b.wav')];
    await page.selectOption('#zone-sound', String(ids[0]));
    await page.selectOption('#zone-add', String(ids[1]));
    await page.click('.zone >> nth=0');
    await page.click('#zone-remove');
    await now();
    const zones = async () => (await track()).instrument.sampler.zones.map((zone) => [zone.sound, zone.start, zone.level]);
    const redo = () => page.evaluate(() => window.AudioEditor.state.work.songHistory.redo.length);
    const both = [[ids[0], 0, 1], [ids[1], 0, 1]];
    const DRAGS = {
      line: ['#zone-start', 60, 0],
      knob: ['#set-voice-filter-cutoff', 0, 60],
      slider: ['#set-zone-level', -60, 0],
    };
    for (const [what, [selector, dx, dy]] of Object.entries(DRAGS)) {
      const before = JSON.stringify(await track());
      // A slider is taken where its handle is: at its right end.
      const box = await page.locator(selector).boundingBox();
      const x = what === 'slider' ? box.x + box.width - 3 : box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx / 2, y + dy / 2);
      await page.mouse.move(x + dx, y + dy);
      assert.notEqual(JSON.stringify(await track()), before, what);
      await page.keyboard.press('Control+Z');
      assert.equal(JSON.stringify(await track()), before, what + ' is taken back');
      await page.keyboard.press('Control+Z');
      assert.deepEqual(await zones(), both, what + ': the one that was removed is back');
      const steps = await redo();
      await page.mouse.move(x + 2 * dx, y + 2 * dy);
      await page.mouse.move(x + 3 * dx, y + 3 * dy);
      await page.mouse.up();
      await now();
      assert.deepEqual([await zones(), await redo()], [both, steps], what);
      await page.keyboard.press('Control+Y');
      await page.mouse.move(5, 5);
      await page.evaluate(() => document.activeElement.blur());
    }
    // And in other work, with the same track.
    const { x, y } = await middle('#zone-start');
    await grab('#zone-start', 60, 0, { drop: false });
    const other = await page.evaluate(() => {
      const { WaveApp: App } = window, work = App.newWork();
      work.song = { ...App.song() };
      work.sounds = App.state.work.sounds;
      window.otherSong = work.song;
      App.showWork(work);
      return App.song() === window.otherSong;
    });
    assert.equal(other, true);
    await page.mouse.move(x + 90, y);
    await page.mouse.move(x + 120, y);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.WaveApp.song() === window.otherSong), true);
  });

  await t.test('one drag of a knob is one undo step, also when the song goes on to another pattern meanwhile', async () => {
    await open('synth');
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window;
      App.changeSong('test', (s) => {
        const made = WaveSong.addPattern({ ...s, tempo: 400 }, s.patterns[0].id), first = s.patterns[0].id;
        let song = WaveSong.changePattern(WaveSong.changePattern(made.song, first, () => ({ bars: 1 })), made.id, () => ({ bars: 1 }));
        song = WaveSong.setOrder(song, Array.from({ length: 20 }, (_, i) => (i % 2 ? made.id : first)));
        return song;
      });
    });
    await page.click('#btn-song-loop');
    await page.keyboard.press('Space');
    const before = await undoSteps(), place = async () => (await at()).place;
    const from = await place();
    await grab(CUTOFF, 0, 30, { drop: false });
    const middleValue = await cutoff();
    await page.waitForFunction((p) => window.WaveApp.at().place > p + 1, from);
    const { x, y } = await middle(CUTOFF);
    await page.mouse.move(x, y + 70);
    await page.mouse.up();
    await now();
    assert.ok((await cutoff()) < middleValue);
    assert.equal(await undoSteps(), before + 1);
    await page.keyboard.press('Space');
    await page.click('#btn-song-loop');
  });

  await t.test('the handles in the pictures turn the knobs', async () => {
    await open('synth');
    await grab('#path .card:nth-of-type(2) .handle', -120, 0);
    assert.ok((await cutoff()) < 6000, String(await cutoff()));
    await grab('#path .card:nth-of-type(2) .handle', 0, -40);
    const { synth } = (await track()).instrument;
    assert.ok(synth.filter.resonance > 0.3, String(synth.filter.resonance));
    const handles = page.locator('#movement .card').first().locator('.handle');
    const drag = async (n, dx, dy) => {
      const box = await handles.nth(n).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy);
      await page.mouse.up();
      const after = await handles.nth(n).boundingBox();
      return [after.x - box.x, after.y - box.y];
    };
    const [dx] = await drag(0, 60, 0);
    assert.ok(Math.abs(dx - 60) < 3, 'the handle follows the pointer: ' + dx);
    assert.ok((await track()).instrument.synth.volumeEnvelope.attack > 0.05);
    const [, dy] = await drag(1, 0, 25);
    assert.ok(Math.abs(dy - 25) < 3, String(dy));
    assert.ok((await track()).instrument.synth.volumeEnvelope.sustain < 0.6);
  });

  await t.test('choices, ticks, what the LFO moves, and the two envelopes', async () => {
    await open('synth');
    await page.click('#set-voice-filter-type >> text=High pass');
    await page.click('#set-voice-oscillators-1-wave >> [aria-label="Triangle"]');
    await page.check('#set-voice-oscillators-1-on');
    await page.click('#set-track-instrument-lfo-moves-pitch');
    await page.click('#set-track-instrument-lfo-moves-cutoff');
    await page.click('#set-track-instrument-lfo-shape >> text=Random');
    assert.deepEqual([await page.isVisible('#set-track-instrument-lfo-rate'), await page.isVisible('#set-track-instrument-lfo-beats')], [true, false]);
    await page.check('#set-track-instrument-lfo-sync');
    await now();
    assert.deepEqual([await page.isVisible('#set-track-instrument-lfo-rate'), await page.isVisible('#set-track-instrument-lfo-beats')], [false, true]);
    await page.click('.vowels >> text=O');
    const { instrument } = await track();
    assert.deepEqual([instrument.synth.filter.type, instrument.synth.oscillators[1].wave, instrument.synth.oscillators[1].on], ['high', 'triangle', true]);
    assert.deepEqual([instrument.lfo.moves, instrument.lfo.shape, instrument.lfo.sync, instrument.formant.vowel], [['pitch'], 'random', true, 3]);
    assert.equal(await undoSteps(), 8);
    assert.equal(await page.isVisible('#set-voice-filterEnvelope-attack'), false);
    await page.click('#movement .choice >> text="Filter"');
    await now();
    assert.deepEqual([await page.isVisible('#set-voice-filterEnvelope-attack'), await page.isVisible('#set-voice-volumeEnvelope-attack'), await undoSteps()], [true, false, 8]);
    await page.click('#movement .choice >> text="Volume"');
    // Undo goes back through them, and the page says so.
    for (let i = 0; i < 8; i++) await page.keyboard.press('Control+Z');
    await now();
    assert.equal(await page.getAttribute('#set-voice-filter-type >> text=Low pass', 'aria-pressed'), 'true');
    assert.equal(await page.isChecked('#set-track-instrument-lfo-sync'), false);
  });

  await t.test('the kit\'s drums are added, copied, named, moved and deleted, and the chosen one is the one that is changed', async () => {
    await open('drums');
    const names = async () => (await pads()).map((one) => one.name);
    await page.click('#pad-list .pick >> nth=1');
    await now();
    assert.deepEqual([await page.textContent('#card-padSource'), await page.inputValue('#pad-name')], ['Snare', 'Snare']);
    await grab('#set-pad-drive', 0, -50);
    assert.deepEqual((await pads()).slice(0, 3).map((one) => one.drive > 0.2), [false, true, false]);
    await page.click('#btn-pad-copy');
    let s = await now();
    assert.deepEqual([(await names()).slice(0, 4), s.status, (await at()).key], [['Kick', 'Snare', 'Snare 2', 'Ghost'], 'Made Snare 2', 2]);
    // A name that is half typed stays with its drum.
    await page.fill('#pad-name', 'Cra');
    await page.locator('.tile').first().click();
    await now();
    assert.deepEqual([(await names())[2], (await names())[0], (await at()).key, await page.inputValue('#pad-name')], ['Cra', 'Kick', 0, 'Kick']);
    await page.click('#pad-list .pick >> nth=2');
    await now();
    await page.focus('#pad-list .chosen .pick');
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Shift+ArrowUp');
    s = await now();
    assert.deepEqual([(await names()).slice(0, 3), (await at()).key, s.status], [['Cra', 'Kick', 'Snare'], 0, 'Moved Cra to place 1']);
    assert.equal(await page.evaluate(() => document.activeElement.textContent.includes('Cra')), true);
    await page.keyboard.press('ArrowDown');
    await now();
    assert.equal((await at()).key, 1);
    await page.dragAndDrop('#pad-list li >> nth=0', '#pad-list li >> nth=2', { targetPosition: { x: 60, y: 30 } });
    await now();
    assert.deepEqual([(await names()).slice(0, 3), (await at()).key], [['Kick', 'Snare', 'Cra'], 0], 'the Kick is still the chosen one');
    await page.click('#btn-pad-add');
    assert.equal((await names())[1], 'Pad');
    await page.click('#btn-pad-delete');
    s = await now();
    assert.equal(s.status, 'Deleted Pad, and its hits in every pattern. Undo brings it back (Ctrl+Z)');
    assert.equal((await names()).length, 11);
    await page.selectOption('#set-pad-choke', '3');
    assert.equal((await pads())[(await at()).key].choke, 3);
  });

  await t.test('a drum plays a sound from the project or a file, from its start to its end line', async () => {
    await open('drums');
    const id = await sound('one.wav');
    await page.click('#pad-list .pick >> nth=1');
    await page.click('#set-pad-source >> text=Sound');
    await now();
    assert.equal(await page.isVisible('#pad-start'), false);
    assert.match(await page.textContent('.wave-box .none >> visible=true'), /No sound yet/);
    assert.equal(await page.textContent('#sound-silent'), 'These have no sound: Snare');
    await page.selectOption('#pad-sound', String(id));
    let s = await now();
    assert.equal(s.status, 'It plays one.wav now');
    const clip = async () => (await pads())[1].clip;
    assert.deepEqual([(await clip()).sound, await page.textContent('#sound-silent'), await page.textContent('.used-by b >> visible=true')], [id, '', 'Drums (Snare)']);
    await grab('#pad-start', 100, 0);
    const { start } = await clip();
    assert.ok(Math.abs(start / 44100 - 100 / 558) < 0.01, String(start));
    await page.focus('#pad-start');
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal((await clip()).start, start + 1);
    await page.keyboard.press('ArrowLeft');
    assert.equal((await clip()).start, start + 1 - Math.round(44100 / 558));
    await grab('#pad-end', -300, 0);
    const { end } = await clip();
    assert.ok(end > start && end < 22050, String(end));
    await grab('#pad-end', -500, 0);
    assert.ok((await clip()).end > (await clip()).start, 'it stops at the start');
    await grab('#pad-end', 600, 0);
    assert.equal((await clip()).end, 0, 'at the sound\'s own end it is that end');
    await page.check('#set-pad-clip-reverse');
    assert.equal((await clip()).reverse, true);

    // A copy of its own, with the same lines. The other drum keeps the first one.
    await page.click('#btn-pad-copy');
    await now();
    await page.click('#pad-copy');
    s = await now();
    assert.equal(s.status, 'It plays a copy of its own now: one_2.wav');
    const [, first, second] = await pads();
    assert.deepEqual([first.clip.sound, second.clip.sound === id, second.clip.start], [id, false, first.clip.start]);
    assert.equal(await page.inputValue('#pad-sound'), String(second.clip.sound));
    assert.equal(s.mode, 'sound');

    // A file is opened without leaving Sound.
    await page.selectOption('#pad-sound', 'open');
    await page.waitForFunction(() => document.getElementById('status').textContent === 'It plays crash.wav now');
    s = await now();
    assert.equal(s.mode, 'sound');
    assert.equal(await page.evaluate(() => { const { sounds } = window.AudioEditor.state.work; return sounds[sounds.length - 1].name; }), 'crash.wav');

    // An edit takes away what a line was at: it says so until one has looked.
    await page.click('#pad-edit');
    s = await now();
    assert.deepEqual([s.mode, await page.evaluate(() => window.AudioEditor.state.work.shown.name)], ['edit', 'crash.wav']);
    await page.keyboard.press('F4');
    await grab('#pad-start', 60, 0);
    await page.click('#pad-edit');
    await page.evaluate(() => { window.before = window.AudioEditor.state.doc; window.AudioEditor.select(0, 10000); });
    await page.click('#btn-delete');
    await page.waitForFunction(() => window.AudioEditor.state.doc !== window.before && !window.AudioEditor.state.busy);
    await page.keyboard.press('F4');
    await now();
    assert.equal(await page.isVisible('#pad-seen'), true);
    assert.equal(await page.locator('#pad-list li.moved').count(), 1);
    await page.click('#pad-seen');
    await now();
    assert.deepEqual([await page.isVisible('#pad-seen'), await page.locator('#pad-list li.moved').count()], [false, 0]);
  });

  await t.test('a sampler: its sounds share the keys, loop, and can be taken out', async () => {
    await open('sampler');
    const one = await sound('low.wav', 2), two = await sound('high.wav');
    const zones = async () => (await track()).instrument.sampler.zones;
    assert.equal(await page.textContent('#sound-silent'), 'It has no sound yet');
    assert.equal(await page.isDisabled('#zone-add'), true);
    await page.selectOption('#zone-sound', String(one));
    await now();
    assert.deepEqual((await zones()).map((zone) => [zone.sound, zone.low, zone.high]), [[one, 0, 127]]);
    await page.selectOption('#zone-add', String(two));
    let s = await now();
    assert.deepEqual([(await zones()).map((zone) => [zone.sound, zone.low, zone.high]), (await at()).zone, s.status], [[[one, 0, 63], [two, 64, 127]], 1, 'Added high.wav, over E4 to G9']);
    assert.equal(await page.inputValue('#zone-add'), '');
    assert.equal(await page.getAttribute('.zone >> nth=1', 'aria-pressed'), 'true');
    await page.selectOption('#zone-low', '72');
    assert.deepEqual((await zones()).map((zone) => [zone.low, zone.high]), [[0, 71], [72, 127]]);
    await page.selectOption('#zone-low', '0');
    await now();
    assert.equal(await page.inputValue('#zone-low'), '1', 'the other one keeps a key');
    await page.selectOption('#zone-root', '76');
    assert.equal((await zones())[1].root, 76);

    await page.click('.zone >> nth=0');
    await now();
    assert.deepEqual([await page.inputValue('#zone-sound'), await page.isVisible('#zone-loopStart'), await page.isDisabled('#zone-fade')], [String(one), false, true]);
    await page.check('#set-zone-loop-on');
    await now();
    assert.deepEqual([await page.isVisible('#zone-loopStart'), await page.isVisible('#zone-loopEnd')], [true, true]);
    await grab('#zone-loopEnd', -150, 0);
    await grab('#zone-loopStart', 80, 0);
    const { loop } = (await zones())[0];
    assert.ok(loop.start > 10000 && loop.end > loop.start && loop.end < 88200, JSON.stringify(loop));
    await page.focus('#zone-fade');
    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
    assert.ok((await zones())[0].loop.fade > 0);
    await page.focus('#set-zone-tune');
    await page.keyboard.press('ArrowRight');
    assert.deepEqual((await zones()).map((zone) => zone.tune), [1, 0]);

    await page.click('#zone-remove');
    s = await now();
    assert.deepEqual([(await zones()).map((zone) => [zone.sound, zone.low, zone.high]), s.status], [[[two, 0, 127]], 'Took it out of the sampler. The sound is still in the project']);
    await page.keyboard.press('Control+Z');
    assert.equal((await zones()).length, 2);
    // It can be heard: the piano at the bottom, and the level in Output.
    const { x, y } = await middle('#sound-keys');
    await page.mouse.move(x, y + 30);
    await page.mouse.down();
    await page.waitForFunction(() => { const m = /scaleX\(([\d.]+)\)/.exec([...document.querySelectorAll('.meter i')].find((el) => el.checkVisibility()).style.transform); return m && Number(m[1]) > 0.1; });
    assert.equal((await page.evaluate(() => window.WaveApp.heldKeys())).length, 1);
    await page.mouse.up();
    assert.equal((await page.evaluate(() => window.WaveApp.heldKeys())).length, 0);
  });

  await t.test('every control in the tables is on the page, with a name and a hover text', async () => {
    const seen = new Map();
    for (const kind of ['synth', 'sampler', 'drums']) {
      await open(kind);
      if (kind === 'sampler') await page.selectOption('#zone-sound', String(await sound('a.wav')));
      if (kind === 'drums') {
        await page.click('#set-pad-source >> text=Sound');
        await page.selectOption('#pad-sound', String(await sound('a.wav')));
      }
      await now();
      for (const [id, title, label] of await page.evaluate(() => [...document.querySelectorAll('#cards [id]')].map((el) => [el.id, (el.closest('[title]') || el).title, el.getAttribute('aria-label') || (el.closest('label') || el).textContent]))) seen.set(id, [title, label]);
    }
    for (const [id, name] of Controls.everyElement()) {
      if (id === 'set-track-instrument-drums-tune') continue; // it is in Compose, in the lane's head
      assert.ok(seen.has(id), id + ' (' + name + ') is not on the page');
      const [title, label] = seen.get(id);
      assert.ok(label.includes(name) || /-(type|wave|shape|source)$/.test(id), `${id} is ${name} in the table and "${label}" on the page`);
      if (!id.endsWith('-type') && !id.endsWith('-wave') && !id.endsWith('-shape') && id !== 'set-pad-source') assert.ok(title.length > 10, id + ' has no hover text: ' + title);
    }
  });

  await t.test('nothing is too large for its place, with long names, many drums and many sounds', async () => {
    const long = 'a-name-with-no-spaces-as-the-ones-from-forge-and-wan-often-are-0123456789-abcdef';
    await open('drums');
    const id = await sound(long + '.wav');
    await page.evaluate(([name, one]) => {
      const { WaveApp: App, WaveSong, WaveParts } = window;
      App.changeSong('test', (s) => {
        const kit = App.at().track, pads = WaveSong.padsOf(WaveSong.trackOf(s, kit));
        let song = WaveSong.changeTrack(s, kit, () => ({ name }));
        song = WaveSong.changePad(WaveParts.setPadSound(song, kit, pads[0].id, one), kit, pads[0].id, () => ({ name, moved: true }));
        for (let i = 0; i < 54; i++) song = WaveSong.addPad(song, kit, pads[0].id, true).song;
        const made = WaveSong.addTrack(song, 'sampler');
        song = made.song;
        for (let i = 0; i < 20; i++) song = WaveParts.addZone(song, made.id, one, 0).song === null ? song : WaveParts.addZone(song, made.id, one, WaveParts.zonesOf(WaveSong.trackOf(song, made.id)).length > 5 ? 99 : 0).song;
        return song;
      });
    }, [long, id]);
    const tooLarge = () => page.evaluate(() => [...document.querySelectorAll('#modebar, #instrument, #pads, #cards, .band, .card, .card-body, .card-body > *, #sound-play')]
      .filter((el) => el.checkVisibility() && !el.matches('.zones, .wave-box') && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && !(el instanceof SVGElement) && getComputedStyle(el).display !== 'inline')
      .map((el) => `${el.id || el.className}: ${el.scrollWidth} x ${el.scrollHeight} in ${el.clientWidth} x ${el.clientHeight}`));
    for (const index of [0, 1, 2]) {
      await page.selectOption('#sound-track', { index });
      await now();
      assert.deepEqual(await tooLarge(), [], 'track ' + index);
      if (index === 1) {
        for (const source of ['Synth', 'Sound']) {
          await page.click(`#set-pad-source >> text=${source}`);
          await now();
          assert.deepEqual(await tooLarge(), [], source);
        }
        assert.equal(await page.locator('.tile').count(), 29);
      }
    }
    assert.ok((await page.locator('.zone').count()) > 10);
    const { scrollWidth, width } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, width: innerWidth }));
    assert.equal(scrollWidth, width);
  });

  await t.test('Escape silences, and Space plays, also from a knob', async () => {
    await open('synth');
    await page.focus(CUTOFF);
    await page.keyboard.press('Space');
    assert.equal((await now()).playing, true);
    await page.keyboard.press('Escape');
    assert.equal((await now()).playing, false);
    await page.click('#btn-sound-solo');
    await now();
    assert.equal((await track()).mix.solo, true);
    await page.keyboard.press('Enter');
    assert.equal((await track()).mix.solo, true, 'a button that was clicked lets go of the keyboard');
    await page.click('#btn-sound-solo');
  });

  assert.deepEqual(errors, []);
});

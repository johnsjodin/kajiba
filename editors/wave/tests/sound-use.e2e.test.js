'use strict';
// Using Sound, in the real app with a real mouse and keyboard: what the help says one can do, what can be undone and
// taken back, what things are called, and that nothing moves. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');

test('using Sound in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await sizePage(app, page);
  const { pick, now, fresh, track, at, pads, undoSteps, sound, open, middle, grab } = soundPage(page);

  const zones = async () => (await track()).instrument.sampler.zones;
  const boxOf = (selector) => page.locator(selector).boundingBox();
  const status = () => page.textContent('#status');
  const CUTOFF = '#set-voice-filter-cutoff', NOISE = '#set-voice-noise', TRACK = '#set-voice-filter-keyTrack';
  const key = (name) => { const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']; return names.indexOf(name.slice(0, -1)) + 12 * (Number(name.slice(-1)) + 1); };
  // What the browser calls what there is on the page, as it tells a screen reader.
  async function called(selector) {
    const session = await page.context().newCDPSession(page);
    try {
      const { root } = await session.send('DOM.getDocument');
      const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
      const out = [];
      for (const nodeId of nodeIds) {
        const { nodes: [node] } = await session.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
        if (!node.ignored) out.push(node.name ? node.name.value : '');
      }
      return out;
    } finally {
      await session.detach();
    }
  }

  await t.test('the sampler in the help: a cello recorded on C2, C3 and C4 plays each note from its own recording', async () => {
    await open('sampler');
    const ids = [];
    for (const name of ['C2', 'C3', 'C4']) ids.push(await sound('cello ' + name + '.wav'));
    await page.selectOption('#zone-sound', { label: 'cello C2.wav' });
    await page.selectOption('#zone-root', { label: 'C2' });
    await pick('#zone-add', { label: 'cello C3.wav' });
    await now();
    assert.equal(await page.inputValue('#zone-root'), String(key('C3')));
    await pick('#zone-add', { label: 'cello C4.wav' });
    await now();
    assert.equal(await page.inputValue('#zone-root'), String(key('C4')));
    assert.deepEqual((await zones()).map((zone) => [zone.sound, zone.low, zone.high]), [[ids[0], 0, key('F#2')], [ids[1], key('G2'), key('F#3')], [ids[2], key('G3'), 127]]);
    assert.deepEqual(await page.locator('.zone small').allTextContents(), ['C-1 to F#2', 'G2 to F#3', 'G3 to G9']);
    // All three are seen, and so is the chosen one when there are more. The row is as high as before.
    const inRow = async (n) => { const row = await boxOf('.zones'), zone = await boxOf('.zone >> nth=' + n); return zone.x >= row.x - 1 && zone.x + zone.width <= row.x + row.width + 1; };
    for (const n of [0, 1, 2]) assert.ok(await inRow(n), 'sound ' + n);
    const before = [await boxOf('.zone >> nth=0'), await boxOf('#zone-sound')];
    for (let i = 0; i < 5; i++) {
      await pick('#zone-add', { label: 'cello C2.wav' });
      await now();
      assert.ok(await inRow((await at()).zone), 'the new one is seen');
    }
    await page.locator('.zones').evaluate((el) => { el.scrollLeft = 0; });
    assert.deepEqual([await boxOf('.zone >> nth=0'), await boxOf('#zone-sound')], before, 'nothing has moved');
    assert.equal(await page.locator('.zones [tabindex="0"]').count(), 1, 'one stop for Tab');
    await page.keyboard.press('Control+Z');
    await now();
    assert.ok(await inRow((await at()).zone));
  });

  await t.test('a new root goes on with the sound that is chosen, and so does undo', async () => {
    await open('sampler');
    for (const name of ['a.wav', 'b.wav']) await sound(name);
    await page.selectOption('#zone-sound', { label: 'a.wav' });
    await pick('#zone-add', { label: 'b.wav' });
    await now();
    await page.selectOption('#zone-root', { label: 'C2' });
    await now();
    const shown = () => page.locator('#zone-sound').evaluate((el) => el.selectedOptions[0].text);
    assert.deepEqual([(await at()).zone, await shown(), await page.textContent('.zone >> nth=0 >> small')], [0, 'b.wav', 'C-1 to C3']);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual([(await at()).zone, await shown()], [1, 'b.wav']);
    await page.keyboard.press('Control+Y');
    await now();
    assert.deepEqual(await page.locator('.zone [role=img]').evaluateAll((all) => all.map((el) => el.textContent)), ['b.wav', 'a.wav']);
    // The arrows go between them.
    await page.focus('.zone >> nth=0');
    await page.keyboard.press('ArrowRight');
    await now();
    assert.deepEqual([(await at()).zone, await shown(), await page.evaluate(() => document.activeElement.textContent.startsWith('a.wav'))], [1, 'a.wav', true]);
  });

  await t.test('an edge that cannot be there is said', async () => {
    await open('sampler');
    for (const name of ['a.wav', 'b.wav']) await sound(name);
    await page.selectOption('#zone-sound', { label: 'a.wav' });
    await pick('#zone-add', { label: 'b.wav' });
    await now();
    await page.selectOption('#zone-low', { label: 'C5' });
    await page.selectOption('#zone-high', { label: 'C3' });
    await now();
    assert.deepEqual([await status(), await page.inputValue('#zone-high')], ['to cannot be C3: every sound keeps at least one key, so it is C5', String(key('C5'))]);
    await page.selectOption('#zone-high', { label: 'C7' });
    await page.selectOption('#zone-low', { label: 'D7' });
    await now();
    assert.equal(await status(), 'From cannot be D7: every sound keeps at least one key, so it is C7');
  });

  await t.test('a drum lets go of its sound with No sound, and then the sound can be closed', async () => {
    await open('drums');
    const id = await sound('snare.wav');
    await page.click('#pad-list .pick >> nth=1');
    await page.click('#set-pad-source >> text=Sound');
    await now();
    assert.equal(await status(), 'Snare plays a recorded sound now');
    assert.equal(await page.locator('#pad-sound').evaluate((el) => el.selectedOptions[0].text), 'No sound');
    await page.selectOption('#pad-sound', String(id));
    await now();
    assert.equal(await page.getAttribute('#pad-sound', 'title'), 'snare.wav. Which of the project\'s sounds it plays. Or open a file to add one');
    await page.selectOption('#pad-sound', { label: 'No sound' });
    await now();
    assert.deepEqual([await status(), (await pads())[1].clip.sound, await page.textContent('#sound-silent')], ['It plays no sound now', 0, 'These have no sound: Snare']);
    await page.keyboard.press('F2');
    await page.evaluate((one) => {
      const { WaveApp: App } = window, sound1 = App.soundById(one);
      sound1.savedDoc = sound1.doc; // or it would be asked about
      App.showSound(sound1);
    }, id);
    await page.keyboard.press('Control+W');
    await page.waitForFunction(() => !window.AudioEditor.state.work.sounds.some((one) => one.name === 'snare.wav'));
    // What is missing is also said before one renders. The rest of the kit can be heard, and the list says so.
    await page.keyboard.press('F3');
    await now();
    await page.keyboard.press('F5');
    await now();
    assert.match(await page.textContent('#render-note'), /No sound: Drums \(Snare\)\.$/);
    await page.keyboard.press('F3');
    await now();
    assert.deepEqual(await page.locator('#track-list small').allTextContents(), ['Synth', '1 drum has no sound']);
    assert.match(await page.getAttribute('#track-list .chosen .pick', 'title'), /^These have no sound: Snare\. Drums \(drum kit\)/);
    await page.keyboard.press('F4');
    await page.click('#set-pad-source >> text=Synth');
    await now();
    assert.equal(await status(), 'Snare is calculated now');
    await page.keyboard.press('F5');
    await now();
    assert.equal(await page.textContent('#render-note'), 'Nothing is heard: there are no notes.');
  });

  await t.test('after a drag with the mouse, Page Up is the piano\'s, and a knob one got to with Tab keeps it', async () => {
    await open('synth');
    const octave = () => page.evaluate(() => window.AudioEditor.state.octave), from = await octave();
    const lines = [[CUTOFF, 0, 30], [NOISE, 40, 0], ['#path .card:nth-of-type(2) .handle', -30, 0]];
    for (const [selector, dx, dy] of lines) {
      await grab(selector, dx, dy);
      const before = JSON.stringify(await track());
      await page.keyboard.press('PageUp');
      assert.deepEqual([await octave(), JSON.stringify(await track()) === before], [from + 1, true], selector);
      await page.keyboard.press('PageDown');
    }
    // Also when another knob had the keyboard before.
    await page.focus('#set-voice-filter-resonance');
    await grab(CUTOFF, 0, -10);
    await page.keyboard.press('PageUp');
    assert.equal(await octave(), from + 1);
    await page.click('#btn-keys-lower');
    await now();
    assert.equal(await octave(), from);
    await page.focus(CUTOFF);
    const value = (await track()).instrument.synth.filter.cutoff;
    await page.keyboard.press('PageDown');
    assert.deepEqual([await octave(), (await track()).instrument.synth.filter.cutoff < value * 0.6], [from, true]);
  });

  await t.test('Escape takes back a slider that is being dragged, and the song plays on', async () => {
    await open('synth');
    await page.keyboard.press('Space');
    const noise = async () => (await track()).instrument.synth.noise;
    const slide = async (selector) => {
      const box = await boxOf(selector), y = box.y + box.height / 2;
      await page.mouse.move(box.x + 4, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, y);
      return { x: box.x + box.width * 0.8, y };
    };
    const to = await slide(NOISE);
    assert.ok((await noise()) > 0.4);
    await page.keyboard.press('Escape');
    let s = await now();
    assert.deepEqual([await noise(), s.playing, s.undo], [0, true, 0]);
    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    s = await now();
    assert.deepEqual([await noise(), s.undo], [0, 0], 'nothing more is changed by that drag');
    await slide(NOISE);
    await page.mouse.up();
    await page.waitForFunction(() => window.AudioEditor.state.work.songHistory.undo.length === 1);
    assert.ok((await noise()) > 0.4, 'the next one works');
    // The same in a lane's head in Compose.
    await page.keyboard.press('F3');
    await now();
    const volume = async () => (await track()).mix.volume, before = await volume();
    await slide('.lane-head.wide .volume input');
    assert.notEqual(await volume(), before);
    await page.keyboard.press('Escape');
    s = await now();
    assert.deepEqual([await volume(), s.playing, s.undo], [before, true, 1]);
    await page.mouse.up();
    await page.keyboard.press('Escape');
    assert.equal((await now()).playing, false);
    await page.keyboard.press('F4');
  });

  await t.test('a double-click on a slider is one step, back to what it was before the first click', async () => {
    await open('synth');
    const value = async () => (await track()).instrument.synth.filter.keyTrack;
    await page.focus(TRACK);
    await page.keyboard.press('End');
    await page.evaluate(() => document.activeElement.blur());
    assert.deepEqual([await value(), await undoSteps()], [1, 1]);
    const box = await boxOf(TRACK);
    for (const delay of [0, 60]) { // a hand takes its time
      await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2, { clickCount: 1, delay });
      await page.waitForTimeout(2 * delay);
      await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2, { clickCount: 2, delay });
      await now();
      assert.deepEqual([await value(), await undoSteps()], [0, 2]);
      await page.keyboard.press('Control+Z');
      assert.equal(await value(), 1);
    }
    // A single click is a step of its own, and two of them after each other are two.
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
    await page.waitForFunction(() => window.AudioEditor.state.work.songHistory.undo.length === 2);
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height / 2);
    await page.waitForFunction(() => window.AudioEditor.state.work.songHistory.undo.length === 3);
  });

  await t.test('what is done with one control is never part of what is done with another', async () => {
    await open('synth');
    const levels = async () => (await track()).instrument.synth.oscillators.map((one) => one.level), first = await levels();
    for (const n of [0, 1]) {
      const { x, y } = await middle(`#set-voice-oscillators-${n}-level`);
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 100);
      await page.waitForFunction(([one, before]) => window.WaveApp.track().instrument.synth.oscillators[one].level !== before, [n, first[n]]);
    }
    const both = await levels();
    await page.keyboard.press('Control+Z');
    assert.deepEqual(await levels(), [both[0], first[1]]);
    await page.keyboard.press('Control+Z');
    assert.deepEqual(await levels(), first);
    // A turn of the wheel that is done a while after does not cut a drag in two.
    const { x, y } = await middle(NOISE);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => window.WaveApp.track().instrument.synth.noise > 0);
    await grab(CUTOFF, 0, 20, { drop: false });
    await page.waitForTimeout(700);
    const at1 = await middle(CUTOFF);
    await page.mouse.move(at1.x, at1.y + 60);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual([(await track()).instrument.synth.filter.cutoff, await undoSteps()], [8000, 1]);
  });

  await t.test('a value is typed: from a knob\'s name, a slider\'s value or with Enter', async () => {
    await open('synth');
    const synth = async () => (await track()).instrument.synth;
    await page.click(CUTOFF + ' > span');
    assert.deepEqual([await page.inputValue('#typed-value'), (await now()).focus, await page.getAttribute('#typed-value', 'aria-label')], ['8.00 kHz', 'typed-value', 'Cutoff, Filter of Synth']);
    await page.keyboard.type('440');
    assert.equal((await page.evaluate(() => window.WaveApp.heldKeys())).length, 0, 'it plays nothing');
    await page.keyboard.press('Enter');
    let s = await now();
    assert.deepEqual([(await synth()).filter.cutoff, s.undo, s.focus, await page.isVisible('#typed-value')], [440, 1, 'BODY', false]);
    // What it cannot be is said, and it can be put right.
    await page.locator('label', { has: page.locator(NOISE) }).locator('.value').click();
    await page.fill('#typed-value', '140');
    await page.keyboard.press('Enter');
    assert.deepEqual([await status(), await page.getAttribute('#typed-value', 'aria-invalid')], ['Noise can be from 0 % to 100 %.', 'true']);
    await page.fill('#typed-value', '40');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([(await synth()).noise, s.status, s.undo], [0.4, 'Ready', 2]);
    // Escape keeps the old one, and so does what is wrong when one goes somewhere else.
    await page.focus(CUTOFF);
    await page.keyboard.press('Enter');
    await page.fill('#typed-value', '99');
    await page.keyboard.press('Escape');
    s = await now();
    assert.deepEqual([(await synth()).filter.cutoff, s.undo, s.focus], [440, 2, 'set-voice-filter-cutoff']);
    await page.keyboard.press('Enter');
    await page.fill('#typed-value', 'x');
    await page.click('#movement-name');
    assert.deepEqual([(await synth()).filter.cutoff, await page.isVisible('#typed-value')], [440, false]);
    // Half typed, it is kept when one goes to another track or mode, and it is that track's.
    await page.keyboard.press('F3');
    await page.click('#btn-add-synth');
    await page.keyboard.press('F4');
    await now();
    const second = (await at()).track;
    await page.click(CUTOFF + ' > span');
    await page.fill('#typed-value', '1.5k');
    await page.click('#btn-previous-track');
    await now();
    const values = await page.evaluate(() => window.WaveApp.song().tracks.map((one) => [one.id, one.instrument.synth.filter.cutoff]));
    assert.notEqual((await at()).track, second);
    assert.deepEqual(values.map(([id, value]) => [id === second, value]), [[false, 440], [true, 1500]]);
    assert.equal(await page.isVisible('#typed-value'), false);
    await page.click(CUTOFF + ' > span');
    await page.fill('#typed-value', '600');
    await page.keyboard.press('F2');
    assert.deepEqual([(await synth()).filter.cutoff, await page.isVisible('#typed-value')], [600, false]);
    await page.keyboard.press('F4');
  });

  await t.test('a value that is typed is kept before anything else is changed, as a step of its own', async () => {
    await open('synth');
    const values = () => page.evaluate(() => { const { filter, noise } = window.WaveApp.track().instrument.synth; return [filter.cutoff, noise]; });
    const type = async (text) => {
      await page.click(CUTOFF + ' > span');
      await page.fill('#typed-value', text);
    };
    const isOpen = () => page.isVisible('#typed-value');
    await type('300');
    // Something else changes the song, with the keyboard still in the box.
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => window.WaveSong.changeTrack(s, window.WaveApp.at().track, (one) => window.WaveKnobs.set(one, ['instrument', 'synth', 'noise'], 0.5))));
    assert.deepEqual([await values(), await undoSteps(), await isOpen()], [[300, 0.5], 2, false]);
    await page.keyboard.press('Control+Z');
    assert.deepEqual(await values(), [300, 0]);
    await type('700');
    await page.evaluate(() => window.WaveApp.undo());
    await now();
    assert.deepEqual([await values(), await isOpen()], [[300, 0], false], 'undo takes back what was typed, and nothing more');
    await type('900');
    await page.evaluate(() => window.WaveApp.takeTyped());
    assert.deepEqual([await values(), await isOpen()], [[900, 0], false], 'and a save has it');
  });

  await t.test('a slider that is taken again right after a click is one drag, however long it is held', async () => {
    await open('synth');
    const box = await boxOf(NOISE), y = box.y + box.height / 2, noise = async () => (await track()).instrument.synth.noise;
    await page.mouse.click(box.x + box.width * 0.3, y);
    await page.mouse.move(box.x + box.width * 0.3, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, y);
    // The keyboard can leave it meanwhile: the click before lets go of it a moment later, and so does going to another window.
    await page.focus(NOISE);
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(700); // longer than a click is waited for
    assert.equal((await now()).undo, 0, 'it is still going on');
    await page.mouse.move(box.x + box.width * 0.8, y);
    await page.mouse.up();
    await page.waitForFunction(() => window.AudioEditor.state.work.songHistory.undo.length === 1);
    assert.ok((await noise()) > 0.6);
    // Taken and let go of where it was: that too is kept, and nothing is left open.
    await page.mouse.click(box.x + box.width * 0.3, y);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(() => window.AudioEditor.state.work.songHistory.undo.length === 2);
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    assert.equal(await noise(), 0);
  });

  await t.test('things are called what they are, with nothing cut in two, and no two controls are called the same', async () => {
    await open('drums');
    await page.keyboard.press('F3');
    await now();
    const patterns = await called('#pattern-list .pick'), order = await called('#order-list .pick');
    assert.deepEqual([await called('#track-list .pick'), patterns[0], order[0]], [['Synth Synth', 'Drums Drum kit'], 'Pattern 4 bars', '01 Pattern']);
    await page.keyboard.press('F4');
    await now();
    assert.deepEqual((await called('#pad-list .pick')).slice(0, 2), ['Kick Synth Z', 'Snare Synth S']);
    assert.deepEqual((await called('.tile')).slice(0, 2), ['Z Kick', 'S Snare']);
    assert.deepEqual(await called('#card-padSource'), ['Kick']);
    assert.deepEqual(await called('.drum-part'), ['Body', 'Noise and metal', 'Click']);
    const CONTROLS = '#cards .knob, #cards input, #cards select, #cards .line, #cards [role="group"]';
    for (const kind of ['drums', 'sampler', 'synth']) {
      await open(kind);
      if (kind === 'sampler') {
        await sound('cello.wav');
        await page.selectOption('#zone-sound', { label: 'cello.wav' });
        await page.check('#set-zone-loop-on');
        await now();
        assert.deepEqual(await called('.zone'), ['cello.wav C-1 to G9']);
      }
      const names = (await called(CONTROLS)).filter((name) => name !== 'Filter');
      assert.deepEqual(names.filter((name, i) => !name || names.indexOf(name) !== i), [], kind);
      if (kind === 'sampler') for (const name of ['Start of cello.wav', 'Loop to of cello.wav']) assert.ok(names.includes(name), name + ' in ' + names.join('; '));
    }
  });

  await t.test('the ring round a ticked box is outside it, where it can be seen', async () => {
    await open('synth');
    for (const [mode, id, menu] of [['F4', 'set-voice-oscillators-0-on'], ['F3', 'count-in', 'Alt+d']]) {
      await page.keyboard.press(mode);
      await now();
      if (menu) await page.keyboard.press(menu); // the menu opens with the keyboard there
      else await page.focus('#' + id);
      await page.keyboard.press('Shift');
      const ring = await page.evaluate((one) => { const el = document.getElementById(one), { outlineStyle, outlineOffset, outlineWidth } = getComputedStyle(el); return [el.checked, el.matches(':focus-visible'), outlineStyle, outlineWidth, parseFloat(outlineOffset) > 0]; }, id);
      assert.deepEqual([ring[0], ring[1], ring[2], parseFloat(ring[3]) > 1, ring[4]], [true, true, 'solid', true, true], id);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('F4');
  });

  await t.test('a drum is moved with the buttons, and the arrows go through the tiles', async () => {
    await open('drums');
    const names = async () => (await pads()).map((one) => one.name).slice(0, 3);
    assert.equal(await page.isDisabled('#btn-pad-up'), true);
    await page.click('#btn-pad-down');
    let s = await now();
    assert.deepEqual([await names(), (await at()).key, s.status], [['Snare', 'Kick', 'Ghost'], 1, 'Moved Kick to place 2']);
    await page.click('#btn-pad-up');
    await now();
    assert.deepEqual([await names(), (await at()).key], [['Kick', 'Snare', 'Ghost'], 0]);
    await page.click('#pad-list .pick >> nth=9');
    await now();
    assert.equal(await page.isDisabled('#btn-pad-down'), true);
    const colours = await page.evaluate(() => [...document.querySelectorAll('#pad-list .chosen .pick > *:not(.ic)')].map((el) => getComputedStyle(el).color));
    assert.equal(new Set(colours).size, 1, 'all of the chosen row reads under the pointer: ' + colours);
    assert.deepEqual([await page.locator('.tile[aria-current]').count(), await page.locator('#sound-tiles [tabindex="0"]').count()], [1, 1]);
    await page.focus('.tile.chosen');
    await page.keyboard.press('Home');
    s = await now();
    assert.deepEqual([(await at()).key, await page.textContent('.tile.chosen span')], [0, 'Kick']);
  });

  await t.test('any drum of a large kit can be heard with the mouse and the keys, and the tiles never move', async () => {
    await open('drums');
    const tile = () => boxOf('.tile >> nth=0'), one = await tile();
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window, id = App.at().track;
      App.changeSong('test', (s) => { let song = s; for (let i = 0; i < 54; i++) song = WaveSong.addPad(song, id).song; return song; });
    });
    for (const place of [0, 31, 63, 5]) {
      await page.click('#pad-list .pick >> nth=' + place);
      await now();
      const name = (await pads())[place].name;
      assert.equal(await page.textContent('.tile.chosen span'), name, String(place));
      assert.match(await page.textContent('.tile.chosen b'), /^[A-Z0-9]$/);
    }
    const z = () => page.textContent('.tile >> nth=0 >> span'), first = await z();
    await page.click('#btn-keys-higher');
    await now();
    assert.notEqual(await z(), first);
    assert.equal(await page.locator('#sound-tiles [tabindex="0"]').count(), 1, 'Tab gets there also when the chosen one is not there');
    await page.click('#btn-keys-lower');
    await now();
    assert.equal(await z(), first);
    // One more than there is room for in a row makes two rows, as wide, until there are too many for those: then they
    // are narrower. Otherwise they stay where they are.
    await open('drums');
    assert.deepEqual(await tile(), one);
    await page.click('#btn-pad-add');
    await now();
    let two = await tile();
    assert.equal(two.width, one.width);
    for (let count = 12; count <= 29; count++) {
      await page.click('#btn-pad-add');
      await now();
      if (count === 21) {
        assert.ok((await tile()).width < two.width);
        two = { ...two, width: (await tile()).width };
      }
      assert.deepEqual(await tile(), two, count + ' drums');
    }
    await page.click('#btn-pad-delete');
    assert.equal(await page.isDisabled('#btn-keys-higher'), true, 'all of them have a key');
  });

  await t.test('nothing moves when a value is longer, or when the keyboard is no piano', async () => {
    await open('drums');
    const level = '#set-pad-synth-body', width = async () => (await boxOf(level)).width, play = () => boxOf('#sound-play-name');
    await page.focus(level);
    await page.keyboard.press('Home');
    const short = await width(), heading = await play();
    await page.keyboard.press('End');
    await now();
    assert.equal(await page.locator('label', { has: page.locator(level) }).locator('.value').textContent(), '100 %');
    assert.equal(await width(), short);
    await page.click('#btn-piano');
    await now();
    assert.deepEqual(await play(), heading);
    await page.keyboard.press('Control+Tab');
    await now();
    assert.equal((await play()).y, heading.y);
    await page.click('#btn-piano');
    await now();
    assert.equal((await play()).y, heading.y);
  });

  await t.test('a click in the wave moves the nearest line, and each can always be taken back', async () => {
    await open('drums');
    await sound('tone.wav');
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', { label: 'tone.wav' });
    await now();
    const clip = async () => (await pads())[0].clip, wave = await boxOf('.wave-box >> visible=true');
    const press = async (x, y) => { await page.mouse.click(wave.x + x, wave.y + y); await now(); };
    const near = (value, x) => assert.ok(Math.abs(value - (x / wave.width) * 44100) < 60, value + ' is not at ' + x);
    const steps = await undoSteps();
    await press(100, 30);
    near((await clip()).start, 100);
    await press(400, 120);
    near((await clip()).end, 400);
    assert.equal(await undoSteps(), steps + 2);
    const { start } = await clip();
    await press(106, 30);
    assert.equal((await clip()).start, start, 'a click on a line does not move it');
    // Start is dragged past End and back, at both ends of the wave.
    await press(555, 30);
    const drag = async (from, to) => {
      await page.mouse.move(wave.x + from, wave.y + 30);
      await page.mouse.down();
      await page.mouse.move(wave.x + (from + to) / 2, wave.y + 30);
      await page.mouse.move(wave.x + to, wave.y + 30);
      await page.mouse.up();
      await now();
    };
    await drag(100, 556);
    assert.ok((await clip()).start > 43000);
    await drag(554, 300);
    near((await clip()).start, 301);
    await drag(556, 2);
    assert.ok((await clip()).end > 0 && (await clip()).end < (await clip()).start + 100);
    await page.keyboard.press('Control+Z');
    await drag(301, 2);
    await drag(556, 2);
    await drag(3, 200);
    near((await clip()).end, 199);
    // The keys of a slider.
    await page.focus('#pad-end');
    await page.keyboard.press('End');
    assert.equal((await clip()).end, 0);
    await page.focus('#pad-start');
    for (const [name, way] of [['ArrowUp', 1], ['ArrowDown', -1]]) {
      const before = (await clip()).start;
      await page.keyboard.press(name);
      assert.equal(Math.sign((await clip()).start - before), way, name);
    }
    await page.keyboard.press('Home');
    assert.equal((await clip()).start, 0);

    // In a sampler the lower half is for the loop, when there is one.
    await open('sampler');
    await sound('tone.wav');
    await page.selectOption('#zone-sound', { label: 'tone.wav' });
    await page.check('#set-zone-loop-on');
    await now();
    const box = await boxOf('.wave-box >> visible=true');
    await page.mouse.click(box.x + 120, box.y + box.height - 12);
    await page.mouse.click(box.x + 60, box.y + 12);
    await page.mouse.click(box.x + 300, box.y + box.height - 12);
    await now();
    const [zone] = await zones(), across = (value) => Math.round((value / 44100) * box.width);
    assert.deepEqual([zone.start, zone.loop.start, zone.loop.end].map(across), [60, 120, 300]);
    assert.equal(zone.end, 0);
  });

  await t.test('Crossfade is as the other sliders: the wheel, a double-click, typing, and off without a loop', async () => {
    await open('sampler');
    await sound('tone.wav');
    await page.selectOption('#zone-sound', { label: 'tone.wav' });
    await now();
    const fade = async () => (await zones())[0].loop.fade, label = page.locator('label', { has: page.locator('#zone-fade') });
    await label.locator('.value').click({ force: true });
    assert.deepEqual([await page.isVisible('#typed-value'), await page.isDisabled('#zone-fade')], [false, true]);
    await page.check('#set-zone-loop-on');
    await now();
    const { x, y } = await middle('#zone-fade');
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => window.WaveApp.track().instrument.sampler.zones[0].loop.fade > 0);
    await label.locator('.value').click();
    await page.fill('#typed-value', '100 ms');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await fade(), 4410);
    assert.match(await page.getAttribute('#zone-fade', 'title'), /^Crossfade: 0\.10 s\. Blends .*A double-click: 0 ms$/);
    await page.mouse.dblclick(x, y);
    await now();
    assert.equal(await fade(), 0);
  });

  await t.test('the handles follow the pointer, also up and down and after it has been outside', async () => {
    await open('synth');
    const handle = '#path .card:nth-of-type(2) .handle';
    for (const type of ['Low pass', 'High pass']) {
      await page.click('#set-voice-filter-type >> text=' + type);
      for (const dy of [-20, -40, -60]) {
        await page.focus('#set-voice-filter-resonance');
        await page.keyboard.press('Home');
        await now();
        const before = await middle(handle);
        await page.mouse.move(before.x, before.y);
        await page.mouse.down();
        await page.mouse.move(before.x - 10, before.y - 300); // far outside
        await page.mouse.move(before.x - 40, before.y + dy);
        const after = await (async () => { await now(); return middle(handle); })();
        await page.mouse.up();
        assert.ok(Math.abs(after.y - before.y - dy) < 2.5 && Math.abs(after.x - before.x + 40) < 2, `${type}, ${dy}: ${after.x - before.x}, ${after.y - before.y}`);
        await page.click('#set-voice-filter-type >> text=' + type);
        await page.mouse.dblclick(...Object.values(await middle(CUTOFF)));
      }
    }
    // A new drum's attack and hold are both 0 ms, and both handles can be taken.
    await open('drums');
    await page.click('#btn-pad-add');
    await now();
    const handles = page.locator('#movement .card').first().locator('.handle');
    const times = async () => { const { attack, hold } = (await pads())[1].envelope; return [attack > 0, hold > 0]; };
    for (const [n, after] of [[0, [true, false]], [1, [true, true]]]) {
      const box = await handles.nth(n).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2);
      await page.mouse.up();
      assert.deepEqual(await times(), after);
    }
  });

  await t.test('a row of buttons is one stop for Tab, and the arrows choose in it', async () => {
    await open('synth');
    for (const row of ['#set-voice-filter-type', '#set-voice-oscillators-0-wave', '.vowels', '#set-track-instrument-lfo-shape']) {
      assert.equal(await page.locator(row + ' [tabindex="0"]').count(), 1, row);
      assert.equal(await page.locator(row + ' [aria-pressed="true"]').count(), 1, row);
    }
    await page.focus('#set-voice-filter-type >> text=Low pass');
    await page.keyboard.press('ArrowRight');
    await now();
    assert.deepEqual([(await track()).instrument.synth.filter.type, await page.evaluate(() => document.activeElement.textContent)], ['high', 'High pass']);
    await page.focus('.vowels >> text=A');
    await page.keyboard.press('End');
    await now();
    assert.equal((await track()).instrument.formant.vowel, 4);
    assert.equal(await page.getAttribute('.vowels >> text=U', 'aria-pressed'), 'true');
  });

  await t.test('what is not heard is dim, and the pictures say where in the sound they are', async () => {
    await open('synth');
    const off = () => page.locator('.picture.dim').count();
    const dim = await off();
    assert.deepEqual(await page.locator('.picture.dim, .mark').evaluateAll((all) => [...new Set(all.map((el) => getComputedStyle(el).opacity))]), ['1'], 'only the curve is dim');
    await page.focus('#set-track-instrument-formant-mix');
    await page.keyboard.press('End');
    await page.check('#set-voice-oscillators-1-on');
    await page.focus('#set-track-instrument-lfo-depth');
    await page.keyboard.press('End');
    await now();
    assert.deepEqual([dim, await off()], [3, 0]);
    assert.deepEqual(await page.locator('.mark').allTextContents(), ['100 Hz', '1 kHz', '10 kHz', '500 Hz', '1 kHz', '2 kHz', '4 kHz']);
    const picture = await boxOf('#path .card:nth-of-type(2) .picture'), mark = await middle('.mark >> nth=1');
    assert.ok(Math.abs((mark.x - picture.x) / picture.width - Math.log(50) / Math.log(1000)) < 0.01);
  });

  await t.test('the drums light up as the song plays them', async () => {
    await open('drums');
    await page.evaluate(() => {
      const { WaveApp: App } = window;
      App.changeNotes('test', () => ({ notes: Array.from({ length: 16 }, (_, i) => ({ start: i * 960, key: 1, length: 900, strength: 0.8 })), chosen: [] }));
    });
    await page.keyboard.press('Space');
    await page.waitForSelector('.tile.lit');
    assert.equal(await page.textContent('.tile.lit span'), 'Snare');
    // While it plays, the cards are not shown again for each picture.
    const shown = await page.evaluate(() => new Promise((resolve) => {
      const { WaveApp: App } = window, whole = App.showInstrument;
      let n = 0, frames = 0;
      App.showInstrument = () => { n++; whole(); };
      const step = () => {
        if (++frames < 60) {
          requestAnimationFrame(step);
          return;
        }
        App.showInstrument = whole;
        resolve(n);
      };
      requestAnimationFrame(step);
    }));
    assert.ok(shown < 3, shown + ' times in 60 pictures');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !document.querySelector('.tile.lit'));
  });

  await t.test('the keys are always as they are, whichever way they were shown last', async () => {
    await open('synth');
    const text = () => page.textContent('#sound-keys-text'), from = await page.evaluate(() => window.AudioEditor.state.octave);
    await page.keyboard.press('PageUp');
    await now();
    assert.match(await text(), new RegExp('octave ' + (from + 1)));
    // The octave goes back as all of Sound is shown again, and then up once more.
    await page.evaluate(() => { window.WaveApp.SOUND_DOES.octaveDown(); window.WaveApp.showCompose(); });
    await now();
    assert.match(await text(), new RegExp('octave ' + from));
    await page.keyboard.press('PageUp');
    await now();
    assert.match(await text(), new RegExp('octave ' + (from + 1)));
    await page.keyboard.press('PageDown');
    // The same for a drum that is played again.
    await open('drums');
    const lit = () => page.locator('.tile.lit').count();
    for (let i = 0; i < 2; i++) {
      await page.keyboard.down('KeyS');
      await now();
      assert.equal(await lit(), 1, 'time ' + (i + 1));
      await page.evaluate(() => window.WaveApp.showCompose());
      await page.keyboard.up('KeyS');
      await page.evaluate(() => window.WaveApp.showCompose());
      await now();
      assert.equal(await lit(), 0);
    }
  });

  await t.test('Escape in a name takes back what was typed, and leaves the box or closes its menu', async () => {
    await open('drums');
    await page.fill('#pad-name', 'zz');
    assert.equal((await pads())[0].name, 'zz');
    await page.keyboard.press('Escape');
    let s = await now();
    assert.deepEqual([(await pads())[0].name, await page.inputValue('#pad-name'), s.focus, s.undo], ['Kick', 'Kick', 'BODY', 1]);
    await page.fill('#pad-name', 'Boom');
    await page.keyboard.press('Enter');
    s = await now();
    assert.deepEqual([(await pads())[0].name, s.undo], ['Boom', 2]);
    await page.keyboard.press('F3');
    await page.keyboard.press('Alt+t');
    await page.keyboard.type('Other');
    assert.equal((await now()).tracks[1], 'Other');
    await page.keyboard.press('Escape');
    s = await now();
    assert.deepEqual([s.tracks[1], s.undo, await page.evaluate(() => document.getElementById('menu-track').open)], ['Drums', 2, false]);
    await page.keyboard.press('F4');
  });

  await t.test('an error goes away with the next change, but not one that the change leads to', async () => {
    await open('synth');
    await page.evaluate(() => window.WaveApp.setStatus('Those are notes.', true));
    await grab(CUTOFF, 0, 20);
    assert.equal(await status(), 'Ready');
    await page.evaluate(() => window.WaveApp.changeSong('It', () => { throw new Error('it is too much.'); }));
    assert.equal(await status(), 'It failed: it is too much.');
    await page.evaluate(() => window.WaveApp.setStatus('Saved', false));
    await grab(CUTOFF, 0, 20);
    assert.equal(await status(), 'Saved');
  });

  await t.test('in Compose, a drum\'s name and key are said where one points, and its column is never very wide', async () => {
    await open('drums');
    await page.keyboard.press('F3');
    await now();
    const column = (n) => page.evaluate((i) => {
      const { WaveApp: App } = window, lane = App.wideLane(), one = lane.keys[i], canvas = document.getElementById('keyboard').getBoundingClientRect(), grid = document.getElementById('grid').getBoundingClientRect();
      return { x: canvas.x + lane.x + one.x + one.width / 2, keys: canvas.y + 20, grid: grid.y + App.headY() + 8, width: one.width };
    }, n);
    const snare = await column(1);
    await page.mouse.move(snare.x, snare.keys);
    assert.equal(await page.getAttribute('#keyboard', 'title'), 'Snare, key S: click to hear it');
    await page.mouse.move(snare.x, snare.grid);
    await now();
    assert.match(await page.getAttribute('#grid', 'title'), /^Snare, key S\. Click: add a hit/);
    assert.equal(await page.textContent('.lane-head.wide .keys'), '10 drums');
    await page.evaluate(() => {
      const { WaveApp: App, WaveSong } = window, id = App.at().track;
      App.changeSong('test', (s) => { let song = s; for (const pad of WaveSong.padsOf(WaveSong.trackOf(s, id)).slice(2)) song = WaveSong.removePad(song, id, pad.id); return song; });
    });
    await now();
    assert.ok((await column(1)).width <= 90);
    // Beside the columns there is no drum to put a hit in.
    const { x, width, grid } = await column(1), hits = async () => (await now()).notes.length;
    await page.mouse.click(x + width, grid);
    assert.equal(await hits(), 0);
    await page.mouse.click(x, grid);
    assert.equal(await hits(), 1);
    await page.keyboard.press('Control+Shift+Tab');
    await now();
    assert.ok(await page.evaluate(() => window.WaveApp.lanes().find((lane) => lane.kit).keys.every((one) => one.width <= 56)));
    await fresh();
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

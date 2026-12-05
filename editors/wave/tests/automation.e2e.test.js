'use strict';
// Automation in the real app, with a real mouse and real keys: the lane beside the chosen one, its points, and what says that a
// setting has a curve. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');

test('automation in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, track, at, fresh, middle, undoSteps, open } = soundPage(page);

  const CUTOFF = 'instrument.synth.filter.cutoff', STEP = 240;
  const status = () => page.textContent('#status');
  const points = (id = CUTOFF, trackId = null, pattern = 0) => page.evaluate(([which, one, p]) => {
    const { WaveApp: App, WaveAutomation } = window;
    return WaveAutomation.pointsOf(App.song(), App.song().patterns[p].id, one || App.at().track, which);
  }, [id, trackId, pattern]);
  const ticks = async (id) => (await points(id)).map(({ tick }) => tick);
  // Where a tick and a place across are on the page.
  const spot = (tick, place) => page.evaluate(([when, across]) => {
    const { WaveApp: App } = window, box = document.getElementById('curve').getBoundingClientRect();
    return { x: box.x + 10 + across * (box.width - 20), y: box.y + App.headY() + (when - App.at().tick) * App.perTickY() };
  }, [tick, place]);
  const click = async (tick, place, options) => { const { x, y } = await spot(tick, place); await page.mouse.click(x, y, options); };
  const drag = async (from, to, { drop = true } = {}) => {
    const a = await spot(...from), b = await spot(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    if (drop) await page.mouse.up();
  };
  const compose = async () => {
    await fresh();
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    await now();
  };
  const withLane = async () => {
    await compose();
    await page.click('.lane-head.wide .automate');
    await now();
  };
  const set = (list, id = CUTOFF) => page.evaluate(([all, which]) => {
    const { WaveApp: App, WaveAutomation } = window;
    App.changeSong('test', (s) => WaveAutomation.setPoints(s, App.at().pattern, App.at().track, which, all));
  }, [list, id]);
  // As a hand puts it: within a pixel.
  const isNear = async (point, tick, place, what) => {
    assert.equal(point.tick, tick, what);
    const there = await page.evaluate((value) => window.WaveKnobs.placeOf('cutoff', value), point.value);
    assert.ok(Math.abs(there - place) < 0.01, `${what}: ${there} and ${place}`);
  };
  const hz = (place) => page.evaluate((p) => window.WaveKnobs.valueAt('cutoff', p), place);

  // ---------- the lane ----------

  await t.test('the button opens the lane beside the chosen one, which stays where it is, and the cross closes it', async () => {
    await compose();
    await page.click('#btn-add-synth');
    await page.click('#btn-add-drums');
    await page.click('#track-list li:nth-child(2) .pick');
    await now();
    const where = (selector) => page.evaluate((one) => { const { x, y, width, height } = document.querySelector(one).getBoundingClientRect(); return [x, y, width, height].map(Math.round); }, selector);
    assert.deepEqual([await page.isVisible('#curve'), await page.isVisible('#curve-head'), await page.getAttribute('.lane-head.wide .automate', 'aria-pressed')], [false, false, 'false']);
    await page.click('.lane-head.wide .automate');
    await now();
    assert.equal(await page.getAttribute('.lane-head.wide .automate', 'aria-pressed'), 'true');
    const wide = await where('.lane-head.wide'), head = await where('#curve-head'), curve = await where('#curve'), grid = await where('#grid'), next = await where('.lane-head:nth-child(3)');
    assert.deepEqual([wide[2], head[0], head[1], head[2]], [560, wide[0] + 561, wide[1], 120]);
    assert.deepEqual([curve[0], curve[1], curve[2], curve[3]], [head[0], grid[1], 120, grid[3]]);
    assert.equal(next[0], head[0] + 121);
    // There it is in another mode and back, about another track, and for a kit.
    await page.keyboard.press('F4');
    await now();
    assert.equal(await page.isVisible('#curve'), false);
    await page.keyboard.press('F3');
    await page.keyboard.press('Control+Tab');
    await now();
    assert.deepEqual([await page.isVisible('#curve'), await page.inputValue('#curve-control')], [true, 'instrument.drums.tune']);
    assert.equal((await where('#curve-head'))[0], (await where('.lane-head.wide'))[0] + 561);
    await page.click('#btn-curve-close');
    await now();
    assert.deepEqual([await page.isVisible('#curve'), (await at()).automating, await undoSteps()], [false, false, 2]);
    const wideLane = await where('.lane-head.wide');
    assert.ok(wideLane[0] + wideLane[2] <= 1707);
  });

  await t.test('the list has the track\'s settings, with a mark at those with a curve here or elsewhere', async () => {
    await withLane();
    const options = () => page.evaluate(() => [...document.querySelectorAll('#curve-control optgroup')].map((group) => [group.label, ...[...group.children].map((one) => one.text)]));
    let list = await options();
    assert.deepEqual([list[0], list.find(([of]) => of === 'Filter')], [['Mix', 'Volume', 'Pan', 'Reverb', 'Delay'], ['Filter', 'Cutoff', 'Resonance', 'Envelope', 'Key track']]);
    assert.deepEqual([await page.inputValue('#curve-control'), await page.textContent('#curve-low'), await page.textContent('#curve-high')], [CUTOFF, '20', '20.0k']);
    assert.match(await page.getAttribute('#curve-control', 'title'), /^Cutoff, Filter\. It has no curve yet\./);
    await set([{ tick: 0, value: 500 }]);
    await set([{ tick: 0, value: -6 }], 'mix.volume');
    await page.click('#btn-pattern-add');
    await set([{ tick: 0, value: 0.5 }], 'mix.pan');
    await now();
    list = await options();
    assert.deepEqual(list[0], ['Mix', '○ Volume', '● Pan', 'Reverb', 'Delay']);
    assert.equal(list.find(([of]) => of === 'Filter')[1], '○ Cutoff');
    assert.match(await page.getAttribute('#curve-control', 'title'), /It has a curve in Pattern\./);
    await page.selectOption('#curve-control', 'mix.pan');
    await now();
    assert.deepEqual([await page.textContent('#curve-low'), await page.textContent('#curve-high'), await page.getAttribute('#curve', 'aria-label')], ['L100', 'R100', 'Automation of Pan in Synth']);
    // It is remembered for each track. A kit has its chosen drum's, and the others that have a curve.
    await page.click('#btn-add-drums');
    await now();
    list = await options();
    assert.deepEqual(list.map(([of]) => of), ['Mix', 'Whole kit', ...['Body', 'Noise and metal', 'Click', 'Filter', 'Drive', 'Volume envelope', 'Pitch', 'Output'].map((part) => 'Kick, ' + part)]);
    const snare = await page.evaluate(() => { const { WaveApp: App, WaveSong } = window; return WaveSong.padsOf(App.track())[1].id; });
    await set([{ tick: 0, value: 2 }], `instrument.drums.pads.${snare}.tune`);
    await now();
    list = await options();
    assert.deepEqual([list.length, list.at(-1)], [11, ['Snare, Pitch', '● Tune']]);
    await page.keyboard.press('Control+Tab');
    await now();
    assert.equal(await page.inputValue('#curve-control'), 'mix.pan');
  });

  // ---------- the mouse ----------

  await t.test('a click adds a point on the nearest row, where the value is across, and it is heard as the setting\'s', async () => {
    await withLane();
    const before = await undoSteps();
    await click(2 * STEP + 40, 0.5);
    await now();
    assert.deepEqual([await points(), await undoSteps(), (await at()).point], [[{ tick: 2 * STEP, value: await hz(0.5) }], before + 1, 0]);
    // It can be dragged at once, which is one undo step, and with Alt it is between the rows.
    await drag([6 * STEP, 0.25], [9 * STEP, 0.75]);
    await now();
    assert.deepEqual([(await points())[1], await undoSteps()], [{ tick: 9 * STEP, value: await hz(0.75) }, before + 2]);
    await page.keyboard.down('Alt');
    await click(4.4 * STEP, 0);
    await page.keyboard.up('Alt');
    await now();
    const between = (await ticks())[1];
    assert.ok(Math.abs(between - 4.4 * STEP) < STEP / 8 && between % STEP, String(between));
    assert.equal((await points())[1].value, 20);
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Z');
    assert.deepEqual([await points(), (await at()).point], [[], null]);
    // Nothing is added outside the pattern.
    await click(-3 * STEP, 0.5);
    await now();
    assert.deepEqual(await points(), []);
  });

  await t.test('a point is moved with the mouse: never past those beside it, with Shift only its value, and back is no step', async () => {
    await withLane();
    const [low, middle1, high] = [await hz(0.2), await hz(0.5), await hz(0.8)];
    await set([{ tick: 0, value: low }, { tick: 8 * STEP, value: middle1 }, { tick: 16 * STEP, value: high }]);
    const before = await undoSteps();
    await drag([8 * STEP, 0.5], [12 * STEP, 0.9]);
    await now();
    await isNear((await points())[1], 12 * STEP, 0.9);
    assert.deepEqual([await undoSteps(), (await at()).point], [before + 1, 1]);
    await drag([12 * STEP, 0.9], [24 * STEP, 0.9]);
    await now();
    assert.equal((await ticks())[1], 16 * STEP - 1);
    await page.keyboard.press('Control+Z');
    await page.keyboard.down('Shift');
    await drag([12 * STEP, 0.9], [2 * STEP, 0.1]);
    await page.keyboard.up('Shift');
    await now();
    await isNear((await points())[1], 12 * STEP, 0.1);
    // A click on one chooses it. A click is never quite still, and moves nothing.
    const steps = await undoSteps(), { x, y } = await spot(16 * STEP, 0.8);
    await page.mouse.move(x + 3, y - 4);
    await page.mouse.down();
    await page.mouse.move(x + 5, y - 3);
    await page.mouse.up();
    await now();
    assert.deepEqual([(await at()).point, (await points())[2], await undoSteps()], [2, { tick: 16 * STEP, value: high }, steps]);
    // Away and back again.
    const a = await spot(16 * STEP, 0.8), b = await spot(20 * STEP, 0.4);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y);
    await page.mouse.move(a.x, a.y);
    await page.mouse.up();
    await now();
    assert.deepEqual([(await points())[2], await undoSteps()], [{ tick: 16 * STEP, value: high }, steps]);
  });

  await t.test('a right click removes a point, and a double-click opens its settings, but not for one it has just added', async () => {
    await withLane();
    const a = await hz(0.3), b = await hz(0.7);
    await set([{ tick: 0, value: a }, { tick: 8 * STEP, value: b }]);
    await click(0, 0.3, { button: 'right' });
    await now();
    assert.deepEqual(await points(), [{ tick: 8 * STEP, value: b }]);
    await click(0, 0.3, { button: 'right' });
    await now();
    assert.equal((await points()).length, 1, 'where there is none, nothing is done');
    const { x, y } = await spot(8 * STEP, 0.7);
    for (let i = 1; i <= 2; i++) {
      await page.mouse.click(x, y, { clickCount: i });
      await page.waitForTimeout(90);
    }
    await now();
    assert.deepEqual([await page.isVisible('#point-box'), (await now()).focus, await page.textContent('#point-name')], [true, 'point-value', 'Cutoff, Filter']);
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#point-box'), false);
    const far = await spot(14 * STEP, 0.2);
    for (let i = 1; i <= 2; i++) {
      await page.mouse.click(far.x, far.y, { clickCount: i });
      await page.waitForTimeout(90);
    }
    await now();
    assert.deepEqual([await page.isVisible('#point-box'), await ticks()], [false, [8 * STEP, 14 * STEP]]);
  });

  await t.test('what is dragged is about the setting, the track and the pattern where it began', async () => {
    for (const [what, go] of [['track', () => page.keyboard.press('Control+Tab')], ['mode', () => page.keyboard.press('F4')], ['undo', () => page.keyboard.press('Control+Z')],
      ['pattern', () => page.evaluate(() => { const { WaveApp: App } = window; App.visit({ pattern: App.song().patterns[1].id }); })],
      ['setting', () => page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, tempo: 99 })))]]) {
      await compose();
      await page.click('#btn-add-synth');
      await page.click('#btn-pattern-add');
      await page.click('#pattern-list li:first-child .pick');
      await page.click('#track-list li:first-child .pick');
      await now(); // until then the wide lane is another one
      await page.click('.lane-head.wide .automate');
      await now();
      const one = (await track()).id;
      await set([{ tick: 0, value: await hz(0.5) }]);
      await drag([0, 0.5], [4 * STEP, 0.8], { drop: false });
      await now();
      await go();
      await now();
      const after = JSON.stringify(await page.evaluate(() => window.WaveApp.song().patterns.map(({ automation }) => automation)));
      const here = await middle('body');
      await page.mouse.move(here.x, here.y + 100);
      await page.mouse.move(here.x + 5, here.y + 40);
      await page.mouse.up();
      await now();
      assert.equal(JSON.stringify(await page.evaluate(() => window.WaveApp.song().patterns.map(({ automation }) => automation))), after, what);
      const [point] = await points(CUTOFF, one);
      if (what === 'undo') assert.equal(point.tick, 0);
      else await isNear(point, 4 * STEP, 0.8, what);
      assert.deepEqual(await points(CUTOFF, one, 1), []);
    }
    // Escape takes it back, and the mouse does no more.
    await withLane();
    await set([{ tick: 0, value: await hz(0.5) }]);
    const before = await undoSteps();
    await drag([0, 0.5], [4 * STEP, 0.8], { drop: false });
    await page.keyboard.press('Escape');
    const { x, y } = await spot(9 * STEP, 0.2);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await now();
    assert.deepEqual([await points(), await undoSteps()], [[{ tick: 0, value: await hz(0.5) }], before]);
  });

  // ---------- the keyboard ----------

  await t.test('with the keyboard points are added, chosen, moved, changed and removed, and the notes are left alone', async () => {
    await withLane();
    await page.evaluate(() => window.WaveApp.changeNotes('test', () => ({ notes: [{ start: 0, length: 240, key: 60, strength: 0.8 }], chosen: [0] })));
    const notes = JSON.stringify((await now()).notes), usual = (await track()).instrument.synth.filter.cutoff;
    await page.focus('#grid');
    await page.keyboard.press('Tab');
    while (!['curve', 'BODY'].includes((await now()).focus)) await page.keyboard.press('Tab');
    assert.equal((await now()).focus, 'curve');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    assert.equal((await at()).tick, 4 * STEP);
    await page.keyboard.press('ArrowRight');
    assert.equal(await status(), 'There is no point at the playhead. Press Insert to add one.');
    const steps = await undoSteps();
    await page.keyboard.press('Insert');
    await now();
    assert.deepEqual([await points(), (await at()).point, await page.textContent('#curve-text')], [[{ tick: 4 * STEP, value: usual }], 0, '8.00 kHz at 1.2, row 1 of 4, chosen']);
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.up('ArrowLeft');
    await now();
    const down = await page.evaluate((x) => window.WaveKnobs.stepped('cutoff', window.WaveKnobs.stepped('cutoff', x, -1, false), -1, false), usual);
    assert.deepEqual([(await points())[0].value, await undoSteps()], [down, steps + 2], 'what is held is one step');
    await page.keyboard.press('Shift+ArrowLeft');
    assert.equal((await points())[0].value, await page.evaluate((x) => window.WaveKnobs.stepped('cutoff', x, -1, true), down));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    assert.deepEqual([(await ticks())[0], (await at()).tick], [5 * STEP, 4 * STEP], 'the point goes, and not the playhead');
    const kept = JSON.stringify([await points(), (await at()).chosen]);
    for (const key of ['Shift+ArrowUp', 'Shift+ArrowDown', 'Control+A', 'Control+C', 'Control+X', 'Control+V', 'Control+D', 'Control+Q']) {
      await page.keyboard.press(key);
      await now();
      assert.equal(await status(), 'That is for notes, and the keyboard is in the automation lane. F6 goes to the notes.', key);
      assert.deepEqual([JSON.stringify((await now()).notes), JSON.stringify([await points(), (await at()).chosen])], [notes, kept], key);
    }
    await page.keyboard.press('Escape');
    assert.deepEqual([(await at()).point, (await at()).chosen], [null, [0]]);
    await page.keyboard.press('ArrowDown');
    await now();
    assert.match(await page.textContent('#curve-text'), /^\d+ Hz at 1\.2, row 2 of 4$|kHz at 1\.2, row 2 of 4$/);
    await page.keyboard.press('Control+Enter');
    assert.equal((await at()).point, 0);
    await page.keyboard.press('Control+Enter');
    assert.equal((await at()).point, null);
    await page.keyboard.press('ArrowDown');
    await now();
    assert.match(await page.textContent('#curve-text'), /^1\.2, row 3 of 4, no point, the curve is at /);
    await page.keyboard.press('Insert');
    await page.keyboard.press('Insert');
    assert.equal((await points()).length, 1, 'Insert on a point removes it');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Delete');
    await now();
    assert.deepEqual([await points(), JSON.stringify((await now()).notes)], [[], notes]);
    await page.keyboard.press('Delete');
    assert.equal(JSON.stringify((await now()).notes), notes, 'the notes are not for Delete here');
    // Space plays, and letters are notes.
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    await page.keyboard.press('Space');
    await page.keyboard.down('KeyZ');
    assert.equal((await page.evaluate(() => window.WaveApp.heldKeys())).length, 1);
    await page.keyboard.up('KeyZ');
  });

  await t.test('a point\'s settings: its value is typed with its unit, it can stay until the next one, and be removed', async () => {
    await withLane();
    await set([{ tick: 0, value: 1000 }, { tick: 8 * STEP, value: 4000 }]);
    await page.focus('#curve');
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual([(await now()).focus, await page.inputValue('#point-value'), (await at()).point], ['point-value', '1.00 kHz', 0]);
    const steps = await undoSteps();
    await page.fill('#point-value', '2.5k');
    assert.equal((await page.evaluate(() => window.WaveApp.heldKeys())).length, 0);
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual([(await points())[0], await undoSteps(), await page.isVisible('#point-box'), (await now()).focus], [{ tick: 0, value: 2500 }, steps + 1, false, 'curve']);
    await page.keyboard.press('Enter');
    await page.fill('#point-value', '99 kHz');
    await page.keyboard.press('Enter');
    assert.deepEqual([await status(), await page.getAttribute('#point-value', 'aria-invalid'), (await points())[0].value], ['Cutoff can be from 20 Hz to 20.0 kHz.', 'true', 2500]);
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#point-value'), '2.50 kHz');
    await page.check('#point-step');
    await now();
    assert.deepEqual([(await points())[0], await page.isVisible('#point-box')], [{ tick: 0, value: 2500, step: true }, true]);
    await page.uncheck('#point-step');
    assert.deepEqual((await points())[0], { tick: 0, value: 2500 });
    // A time that can be two things is asked about.
    await page.selectOption('#curve-control', 'instrument.synth.volumeEnvelope.attack');
    await now();
    assert.equal(await page.isVisible('#point-box'), false, 'the point is not there any more');
    await set([{ tick: 0, value: 0.1 }], 'instrument.synth.volumeEnvelope.attack');
    await page.focus('#curve');
    await page.keyboard.press('Enter');
    await page.fill('#point-value', '5');
    await page.keyboard.press('Enter');
    assert.equal(await status(), 'Attack: type 5 s or 5 ms.');
    await page.fill('#point-value', '5 ms');
    await page.keyboard.press('Enter');
    assert.equal((await points('instrument.synth.volumeEnvelope.attack'))[0].value, 0.005);
    await page.keyboard.press('Enter');
    await page.click('#btn-point-delete');
    await now();
    assert.deepEqual([await points('instrument.synth.volumeEnvelope.attack'), await page.isVisible('#point-box'), (await now()).focus], [[], false, 'curve']);
  });

  // ---------- the knobs ----------

  await t.test('a whole curve is removed from a point\'s settings, also what comes after the pattern\'s end, and undo brings it back', async () => {
    await withLane();
    const all = [{ tick: 0, value: 500 }, { tick: 4 * STEP, value: 900 }, { tick: 30000, value: 700 }];
    await set(all);
    const steps = await undoSteps();
    await page.focus('#curve');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await page.isVisible('#point-box'), true);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('#point-box button')].every((el) => el.getBoundingClientRect().right < document.getElementById('point-box').getBoundingClientRect().right - 8 && el.getBoundingClientRect().height < 34)
      && document.getElementById('btn-point-delete').getBoundingClientRect().top === document.getElementById('btn-curve-delete').getBoundingClientRect().top));
    await page.click('#btn-curve-delete');
    await now();
    assert.deepEqual([await points(), await undoSteps(), await page.isVisible('#point-box'), await status()], [[], steps + 1, false, 'Removed the curve for Cutoff in Pattern. Undo brings it back (Ctrl+Z)']);
    await page.keyboard.press('Control+Z');
    await now();
    assert.deepEqual(await points(), all);
  });

  await t.test('with more points than can be told apart only the line is drawn, and no more of it than is seen', async () => {
    await withLane();
    const drawn = () => page.evaluate(() => {
      const of = CanvasRenderingContext2D.prototype, usual = { lineTo: of.lineTo, arc: of.arc }, count = { lineTo: 0, arc: 0 };
      for (const name of Object.keys(usual)) of[name] = function counting(...args) { count[name]++; return usual[name].apply(this, args); };
      window.WaveApp.drawCurve();
      Object.assign(of, usual);
      return count;
    });
    await set(Array.from({ length: 10 }, (_, i) => ({ tick: 200 * i, value: i % 2 ? 20 : 20000 })));
    await now();
    const few = await drawn();
    assert.ok(few.arc === 10 && few.lineTo >= 10 && few.lineTo <= 24, JSON.stringify(few));
    await set(Array.from({ length: 15000 }, (_, i) => ({ tick: i, value: i % 2 ? 20 : 20000 })));
    await now();
    const many = await drawn(), height = await page.evaluate(() => document.getElementById('curve').clientHeight);
    assert.ok(many.arc === 0 && many.lineTo > height / 2 && many.lineTo <= 3 * (height + 4), JSON.stringify(many));
    // One of them can still be taken.
    const box = await (await page.$('#curve')).boundingBox();
    await page.evaluate(() => window.WaveApp.visit({ point: 5 }));
    await now();
    assert.equal((await drawn()).arc, 1);
    await page.mouse.move(box.x + 10, box.y + box.height / 2 + 100);
    await now();
    assert.equal(await page.evaluate(() => document.getElementById('curve').style.cursor), 'move');
  });

  await t.test('what is typed for a point is used, and then the click is done, each as one step', async () => {
    const first = { tick: 0, value: 632 }, second = { tick: 4 * STEP, value: 2000 };
    const acts = {
      'a click on an empty place': async () => { await click(8 * STEP, 0.3); },
      'the other one is dragged': async () => { await drag([4 * STEP, await place(2000)], [6 * STEP, 0.4]); },
      'the other one is removed': async () => { await click(4 * STEP, await place(2000), { button: 'right' }); },
      'it is dragged itself': async () => { await drag([0, await place(632)], [2 * STEP, 0.3]); },
    };
    const place = (value) => page.evaluate((v) => window.WaveKnobs.placeOf('cutoff', v), value);
    for (const [name, act] of Object.entries(acts)) {
      await withLane();
      await set([first, second]);
      await now();
      const steps = await undoSteps();
      await page.evaluate(() => window.WaveApp.visit({ point: 0 }));
      await page.focus('#curve');
      await page.keyboard.press('Enter');
      await page.fill('#point-value', '5 kHz');
      await act();
      await now();
      assert.deepEqual([await undoSteps(), await page.isVisible('#point-box')], [steps + 2, false], name);
      if (name === 'it is dragged itself') assert.deepEqual([(await ticks())[0], (await points()).length], [2 * STEP, 2], name);
      else assert.equal((await points())[0].value, 5000, name);
      assert.notDeepEqual(await points(), [{ ...first, value: 5000 }, second], name);
      await page.keyboard.press('Control+Z');
      await now();
      assert.deepEqual(await points(), [{ ...first, value: 5000 }, second], name + ', and undo');
    }
    // A press in the grid closes the box too.
    await page.focus('#curve');
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.WaveApp.visit({ point: 0 }));
    const grid = await page.locator('#grid').boundingBox();
    await page.mouse.click(grid.x + 400, grid.y + grid.height / 2 + 150);
    await now();
    assert.equal(await page.isVisible('#point-box'), false);
  });

  await t.test('a point is always on a row, also from the upper half of the first one and the lower half of the last', async () => {
    await withLane();
    const y = async (tick) => (await spot(tick, 0.5)).y, { x } = await spot(0, 0.5);
    const cursor = () => page.evaluate(() => document.getElementById('curve').style.cursor);
    await page.mouse.move(x, (await y(0)) - 4);
    await now();
    assert.equal(await cursor(), 'crosshair');
    await page.mouse.click(x, (await y(0)) - 4);
    await now();
    assert.deepEqual(await ticks(), [0]);
    await page.mouse.click(x + 30, (await y(-STEP)) - 4);
    await now();
    assert.deepEqual(await ticks(), [0], 'but not far above it');
    await page.keyboard.press('End');
    await now();
    const last = 16 * 960 - STEP;
    await page.mouse.click(x, (await y(last)) + 0.8 * ((await y(last + STEP)) - (await y(last))));
    await now();
    assert.deepEqual(await ticks(), [0, last]);
    await page.keyboard.down('Alt');
    await page.mouse.click(x + 20, (await y(last)) + 0.8 * ((await y(last + STEP)) - (await y(last))));
    await page.keyboard.up('Alt');
    await now();
    assert.ok((await ticks())[2] > last && (await ticks())[2] < 16 * 960);
  });

  await t.test('the lane says which part of the sound, which drum or which effect its setting is in', async () => {
    const of = async () => { await now(); return page.getAttribute('#curve-of', 'aria-label'); };
    await withLane();
    assert.equal(await of(), 'Filter');
    await page.selectOption('#curve-control', 'instrument.synth.volumeEnvelope.attack');
    assert.equal(await of(), 'Volume envelope');
    await page.selectOption('#curve-control', 'instrument.synth.filterEnvelope.attack');
    assert.equal(await of(), 'Filter envelope');
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ['eq', 'eq'].reduce((next, type) => window.WaveEffects.add(next, 1, type).song, s)));
    await now();
    const second = await page.evaluate(() => window.WaveApp.track().effects[1].id);
    await page.selectOption('#curve-control', 'effects.' + second + '.low');
    assert.equal(await of(), 'EQ 2');
    await page.click('#btn-add-drums');
    await now();
    const [kick, snare] = await page.evaluate(() => window.WaveSong.padsOf(window.WaveApp.track()).map(({ id }) => id));
    await page.selectOption('#curve-control', 'instrument.drums.pads.' + kick + '.synth.tone');
    assert.equal(await of(), 'Kick, Body');
    assert.equal(await page.evaluate(() => document.getElementById('curve-control').selectedOptions[0].text), 'Pitch');
    await set([{ tick: 0, value: 100 }], 'instrument.drums.pads.' + kick + '.synth.tone');
    await page.evaluate(() => window.WaveApp.visit({ key: 1 }));
    assert.equal(await of(), 'Kick, Body', 'also when another drum is chosen');
    await page.evaluate(([pad, name]) => window.WaveApp.changeSong('test', (s) => window.WaveSong.changePad(s, window.WaveApp.at().track, pad, () => ({ name }))), [kick, 'W'.repeat(80)]);
    await now();
    assert.ok(snare && await page.evaluate(() => { const b = document.getElementById('curve-of').getBoundingClientRect(), head = document.getElementById('curve-head').getBoundingClientRect(), ends = document.querySelector('#curve-head .ends').getBoundingClientRect(); return b.right <= head.right && b.height < 20 && b.bottom <= ends.top + 1; }));
  });

  await t.test('a right click on a slider in a lane\'s head goes to its curve too', async () => {
    await compose();
    for (const [className, id] of [['main', CUTOFF], ['volume', 'mix.volume']]) {
      await page.locator('.lane-head.wide .' + className + ' input').click({ button: 'right' });
      await now();
      assert.deepEqual([await page.isVisible('#curve'), await page.inputValue('#curve-control')], [true, id]);
    }
    assert.match(await page.getAttribute('.lane-head.wide .volume', 'title'), /Right click: draw a curve for it$/);
  });

  await t.test('Space in the middle of a point\'s or a note\'s drag plays, and the drag is still one step', async () => {
    await withLane();
    await set([{ tick: 8 * STEP, value: 632 }]);
    await now();
    const steps = await undoSteps(), at632 = await page.evaluate(() => window.WaveKnobs.placeOf('cutoff', 632));
    await drag([8 * STEP, at632], [8 * STEP, 0.7], { drop: false });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    const { x, y } = await spot(8 * STEP, 0.9);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await now();
    assert.equal(await undoSteps(), steps + 1);
    await page.keyboard.press('Space');
  });

  await t.test('a knob with a curve has a dot and says where, and a right click goes to its curve', async () => {
    await open('synth');
    const said = (id) => page.evaluate((one) => { const el = document.getElementById(one), box = el.closest('label') || el; return [box.classList.contains('curved'), el.title.includes('Its automation curve decides instead in Pattern'), el.getAttribute('aria-label').endsWith(', automated')]; }, id);
    const IDS = ['set-voice-filter-cutoff', 'set-track-mix-volume', 'set-voice-noise', 'set-track-instrument-formant-vowel'];
    for (const id of IDS) assert.deepEqual(await said(id), [false, false, false], id);
    for (const id of [CUTOFF, 'mix.volume', 'instrument.synth.noise', 'instrument.formant.vowel']) await set([{ tick: 0, value: 1 }], id);
    await now();
    for (const id of IDS) assert.deepEqual(await said(id), [true, true, true], id);
    assert.deepEqual(await said('set-voice-filter-resonance'), [false, false, false]);
    await page.keyboard.press('F3');
    await now();
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.lane-head.wide label')].map((el) => [el.classList.contains('curved'), el.title.includes('automation')])), [[true, true], [true, true]]);
    await page.keyboard.press('F4');
    await now();
    await page.click('#set-voice-filter-resonance', { button: 'right' });
    const s = await now();
    assert.deepEqual([s.mode, s.at.automating, await page.inputValue('#curve-control'), s.focus], ['compose', true, 'instrument.synth.filter.resonance', 'curve']);
    await page.keyboard.press('F4');
    await page.click('#set-voice-unison', { button: 'right' });
    assert.deepEqual([(await now()).mode, await status()], ['sound', 'Unison cannot be automated.']);
    // A drum's own.
    await open('drums');
    await page.click('#pad-list li:nth-child(2) .pick');
    await page.click('#set-pad-tune', { button: 'right' });
    await now();
    const snare = await page.evaluate(() => { const { WaveApp: App, WaveSong } = window; return WaveSong.padsOf(App.track())[1].id; });
    assert.equal(await page.inputValue('#curve-control'), `instrument.drums.pads.${snare}.tune`);
  });

  await t.test('the help\'s examples: a sound that opens, and a robot that says one vowel on each beat', async () => {
    const { spot: place } = require('./compose-page.js')(page);
    const note = async (key, length) => {
      await page.evaluate((ticks) => { window.WaveApp.state.newNote.notes = ticks / window.WaveApp.step(); }, length); // the box in the bar
      const { x, y } = await place(key, 20);
      await page.mouse.click(x, y);
      await now();
    };
    await compose();
    const first = await place(60, 20);
    await page.mouse.click(first.x, first.y);
    await now();
    await page.keyboard.press('Enter');
    await page.fill('#note-length', '64');
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual((await now()).notes.map(({ start, length }) => [start, length]), [[0, 15360]]);
    await page.click('.lane-head.wide .automate');
    await now();
    assert.equal(await page.inputValue('#curve-control'), CUTOFF);
    await click(10, 0.15);
    await page.evaluate(() => window.WaveApp.visit({ tick: 15360 - 240 }));
    await now();
    await click(15360 - 240, 0.95);
    await now();
    assert.deepEqual(await ticks(), [0, 15360 - 240]);
    const [dark, bright] = await page.evaluate(async () => {
      const { WaveApp: App, EngineHost } = window, { left } = await EngineHost.render(App.song(), { order: [App.at().pattern] }).done;
      // How much it changes from sample to sample, beside how loud it is: more is brighter.
      const bright1 = (from) => { let change = 0, all = 0; for (let i = from; i < from + 22050; i++) { change += (left[i] - left[i - 1]) ** 2; all += left[i] ** 2; } return Math.sqrt(change / all); };
      return [bright1(22050), bright1(7 * 44100)];
    });
    assert.ok(bright > 2 * dark && dark > 0, dark + ' ' + bright);

    await compose();
    await page.keyboard.press('F4');
    await page.click('.pick[aria-label="Choir ahh"]');
    await page.keyboard.press('F3');
    await now();
    await note(60, 3840);
    await now();
    await page.click('.lane-head.wide .automate');
    await page.selectOption('#curve-control', { label: 'Vowel' });
    await now();
    const vowel = 'instrument.formant.vowel', places = [0.1, 0.6, 0.3, 0.9];
    for (const [beat, across] of places.entries()) {
      await click(beat * 960, across);
      await page.waitForTimeout(600); // (a click and a double-click on a point it has just added are not for its settings)
    }
    for (const [beat, across] of places.entries()) {
      const { x, y } = await spot(beat * 960, across);
      await page.mouse.dblclick(x, y);
      await page.check('#point-step');
      await page.click('#btn-point-done');
      await now();
    }
    assert.deepEqual((await points(vowel)).map(({ tick, step }) => [tick, step]), [[0, true], [960, true], [1920, true], [2880, true]]);
    const said = (await points(vowel)).map(({ value }) => Math.round(value));
    assert.deepEqual(said, [0, 2, 1, 4]);
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

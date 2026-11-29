'use strict';
// Mix as one uses it, in the real app, with a real mouse and real keys: what is seen, what stays where it is, and what one
// does in the middle of something else. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const mixPage = require('./mix-page.js');

test('using Mix in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, at, pick, middle, undoSteps, grab, status, song, effects, types, strip, rowOf, steps, mix, grow, play, open } = mixPage(page);

  const focus = () => page.evaluate(() => { const el = document.activeElement; return el.id || el.getAttribute('aria-label') || el.textContent; });
  const where = (...selectors) => page.evaluate((all) => all.map((one) => { const { x, y, width, height } = document.querySelector(one).getBoundingClientRect(); return [x, y, width, height].map((n) => Math.round(10 * n) / 10); }), selectors);
  // How many pixels round an element are another colour when it has the keyboard, and how clear they are (contrast).
  const ring = async (selector) => {
    const el = page.locator(selector), box = await el.boundingBox(), clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
    const shot = async () => (await page.screenshot({ clip, scale: 'device' })).toString('base64');
    await page.evaluate(() => document.activeElement.blur());
    const before = await shot();
    await page.keyboard.press('Tab'); // the keyboard was used last, so the ring is shown
    await el.focus();
    const after = await shot();
    return page.evaluate(async (two) => {
      const [a, b] = await Promise.all(two.map(async (data) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
        c.drawImage(image, 0, 0);
        return c.getImageData(0, 0, image.width, image.height).data;
      }));
      const light = (d, i) => [0.2126, 0.7152, 0.0722].reduce((sum, part, k) => { const x = d[i + k] / 255; return sum + part * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); }, 0.05);
      let clear = 0;
      for (let i = 0; i < a.length; i += 4) { const [x, y] = [light(a, i), light(b, i)]; if (Math.max(x, y) / Math.min(x, y) >= 3) clear++; }
      return clear;
    }, [before, after]);
  };

  // ---------- what is seen ----------

  await t.test('one sees where the keyboard is, also on the Render button and on what is ticked', async () => {
    await mix();
    await pick(strip('Synth').locator('.add-effect'), 'delay');
    await now();
    await page.check('#fx-delay-sync');
    const seen = {};
    for (const selector of ['#btn-render', '.strip[aria-label="Synth"] .chain input', '#fx-delay-sync', '#fx-delay-pingPong', '#render-loop', '.strip[aria-label="Synth"] .add-effect']) seen[selector] = await ring(selector);
    for (const [selector, pixels] of Object.entries(seen)) assert.ok(pixels > 100, selector + ': ' + JSON.stringify(seen));
  });

  await t.test('before anything has been played the meters show nothing, with Hold peaks or without', async () => {
    const shown = () => page.evaluate(() => [...document.querySelectorAll('.levels b')].filter((el) => el.checkVisibility()).length);
    for (const held of [true, false]) {
      await page.evaluate((on) => localStorage.setItem('wave-hold-peaks', on ? 'yes' : 'no'), held);
      await page.reload();
      await page.waitForFunction(() => window.AudioEditor && window.WaveApp);
      await page.evaluate(() => window.AudioEditor.ready);
      await page.keyboard.press('F5');
      await now();
      assert.deepEqual([await page.isChecked('#hold-peaks'), await shown()], [held, 0]);
    }
    await mix();
    await page.check('#hold-peaks');
    await play();
    await page.waitForFunction(() => [...document.querySelectorAll('.levels b')].some((el) => el.checkVisibility()));
    await page.uncheck('#hold-peaks');
    assert.equal(await shown(), 0, 'at once, also between two reports');
    await page.keyboard.press('Space');
    await page.check('#hold-peaks');
  });

  await t.test('with more tracks than there is room for, nothing is lower than in Master, and one sees that there are more', async () => {
    await mix();
    await grow(6);
    const parts = ['.fader', '.level-text', '.strip-buttons'], of = (name) => parts.map((one) => `.strip[aria-label="${name}"] ${one}`);
    const before = await where(...of('Synth'), ...of('Reverb'));
    const heights = (list) => list.map(([, y, , height]) => [y, height]);
    for (const count of [7, 8, 32]) {
      await grow(count);
      const now1 = await where(...of('Synth'), ...of('Reverb'));
      assert.deepEqual(heights(now1), heights(before), count + ' tracks');
      assert.deepEqual(heights(now1).slice(0, 3), heights(now1).slice(3), 'a track beside a return');
    }
    const peek = await page.evaluate(() => {
      const area = document.getElementById('mix-tracks').getBoundingClientRect(), strips = [...document.querySelectorAll('#mix-tracks .strip')].map((el) => el.getBoundingClientRect());
      return strips.map(({ left, right }) => Math.min(right, area.right) - Math.max(left, area.left)).filter((width) => width > 0 && width < 120);
    });
    assert.ok(peek.length === 1 && peek[0] > 20, JSON.stringify(peek));
    // The wheel rolls them where there is nothing to turn, and with Shift wherever it is.
    const left = () => page.evaluate(() => document.getElementById('mix-tracks').scrollLeft);
    const [name, fader] = [await middle('.strip[aria-label="Synth"] .strip-name'), await middle('.strip[aria-label="Synth"] .fader')];
    await page.mouse.move(name.x, name.y);
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => document.getElementById('mix-tracks').scrollLeft >= 199);
    await page.mouse.wheel(0, -400);
    await page.waitForFunction(() => document.getElementById('mix-tracks').scrollLeft === 0);
    await page.mouse.move(fader.x, fader.y);
    const { volume } = (await song()).tracks[0].mix, undo = await undoSteps();
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => document.getElementById('mix-tracks').scrollLeft > 100);
    await page.keyboard.up('Shift');
    assert.deepEqual([(await song()).tracks[0].mix.volume, await undoSteps()], [volume, undo]);
    await page.mouse.move(name.x, name.y);
    await page.mouse.wheel(0, -2000);
    await page.waitForFunction(() => document.getElementById('mix-tracks').scrollLeft === 0);
    // What is typed over a strip is used when they roll, since the box would be over another one.
    await strip('Synth 2').locator('.level-text .value').click();
    await page.keyboard.type('-9');
    await page.mouse.move(name.x, name.y);
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => document.getElementById('typed-value').hidden);
    assert.deepEqual([(await song()).tracks[1].mix.volume, await left() > 0], [-9, true]);
  });

  await t.test('a dot says that there is a curve, in Compose, Sound and Mix, also for a volume, and it moves nothing', async () => {
    await mix();
    const [{ id }] = (await song()).tracks;
    const IDS = ['mix.volume', 'mix.pan', 'sends.reverb', 'instrument.synth.filter.cutoff', 'instrument.synth.filter.keyTrack', 'instrument.formant.vowel', 'instrument.synth.volumeEnvelope.attack'];
    const boxes = () => page.evaluate(() => [...document.querySelectorAll('.knob, .knob > *, .fader, .level-text .value, label.setting > *, .quick label, .quick label > *, .setting-name')].filter((el) => el.checkVisibility())
      .map((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height].join(); }));
    const dots = () => page.evaluate(() => [...document.querySelectorAll('.knob, label, .level-text .value')].filter((el) => el.checkVisibility() && getComputedStyle(el, '::before').content !== 'none' && getComputedStyle(el, '::before').width === '6px')
      .filter((el) => { const c = getComputedStyle(el, '::before'); return c.position === 'absolute' && c.backgroundColor !== 'rgba(0, 0, 0, 0)'; }).length);
    const before = {}, after = {}, counts = {};
    for (const key of ['F5', 'F4', 'F3']) {
      await page.keyboard.press(key);
      await now();
      before[key] = await boxes();
      assert.equal(await dots(), 0, key);
    }
    await page.evaluate(([track, ids]) => window.WaveApp.changeSong('test', (s) => ids.reduce((next, one) => {
      const target = window.WaveAutomation.targetOf(next.tracks[0], one);
      return window.WaveAutomation.setPoints(next, 2, track, one, [{ tick: 0, value: target.holder[target.key] }]);
    }, s)), [id, IDS]);
    for (const key of ['F5', 'F4', 'F3']) {
      await page.keyboard.press(key);
      await now();
      after[key] = await boxes();
      counts[key] = await dots();
    }
    for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key], key);
    assert.deepEqual(counts, { F5: 3, F4: 6, F3: 2 });
  });

  await t.test('what Render says before one begins has room, and all of it is in its hover text', async () => {
    await mix();
    const fits = () => page.evaluate(() => { const el = document.getElementById('render-note'), button = document.getElementById('btn-render').getBoundingClientRect(), panel = document.getElementById('render-panel').getBoundingClientRect(); return [el.scrollHeight <= el.clientHeight, el.scrollWidth <= el.clientWidth, button.bottom < panel.bottom]; });
    for (const names of [['Bass line', 'Melody high', 'Drums', 'Strings low', 'Choir', 'Arpeggio', 'Pad warm'], Array(7).fill('W'.repeat(80))]) {
      await page.evaluate((all) => window.WaveApp.changeSong('test', (s) => {
        let next = s;
        for (let n = next.tracks.length; n < 7; n++) next = window.WaveSong.addTrack(next, n % 2 ? 'sampler' : 'synth').song;
        for (const name of ['reverb', 'delay']) for (const type of ['compressor', 'drive']) next = window.WaveEffects.add(next, name, type).song;
        return { ...next, tracks: next.tracks.map((track, i) => ({ ...track, name: all[i], mix: { ...track.mix, mute: i % 2 === 1 } })) };
      }), names);
      await page.click('#render-tracks');
      await now();
      assert.deepEqual(await fits(), [true, true, true], await page.textContent('#render-note'));
      assert.match(await page.textContent('#render-note'), /^Together not exactly the mix: [2-9] effects on returns\. /);
      const title = await page.getAttribute('#render-note', 'title');
      assert.ok(title.includes('Compressor on Reverb') && title.includes(names[1]) && title.includes(names[5]), title);
    }
    await page.evaluate(() => window.WaveApp.changeSong('test', (s) => ({ ...s, order: [], tracks: s.tracks.map((track) => ({ ...track, mix: { ...track.mix, mute: true } })) })));
    await now();
    await page.click('#render-mix');
    await now();
    assert.equal(await page.textContent('#render-note'), 'Nothing is heard: every track is silent because of mute and solo.');
    assert.equal(await page.getAttribute('#render-song', 'title'), 'There is nothing in the song yet. Add patterns to it in Compose');
  });

  await t.test('the chosen effect\'s head is a heading, says the whole name and where it is, and its row looks chosen', async () => {
    await mix();
    const long = 'Awan2_1-i2v-480p_' + 'x'.repeat(58) + '_last';
    await page.evaluate((name) => window.WaveApp.changeSong('test', (s) => window.WaveSong.changeTrack(s, s.tracks[0].id, () => ({ name }))), long);
    await now();
    await pick(page.locator('#mix-tracks .add-effect').first(), 'eq');
    await now();
    assert.equal(await page.getByRole('heading', { name: 'EQ', exact: true }).count(), 1);
    assert.match(await page.getAttribute('#effect-head', 'title'), new RegExp('^EQ on ' + long + ': '));
    assert.equal(await page.evaluate(() => { const end = document.getElementById('effect-on').lastElementChild.getBoundingClientRect(), bin = document.getElementById('btn-effect-earlier').getBoundingClientRect(); return end.width > 0 && end.right <= bin.left; }), true);
    // It looks chosen also under the pointer, and the tick is easy to click beside.
    const row = '#mix-tracks .chain li', colours = () => page.evaluate((one) => { const li = document.querySelector(one); return [getComputedStyle(li).backgroundColor, getComputedStyle(li.querySelector('.pick')).backgroundColor]; }, row);
    const { x, y } = await middle(row + ' .pick');
    await page.mouse.move(x, y);
    await now();
    const [over, name] = await colours();
    await page.mouse.move(900, 20);
    const [away] = await colours();
    assert.ok(name === 'rgba(0, 0, 0, 0)' && over !== 'rgb(47, 47, 47)' && away !== over, JSON.stringify([over, name, away]));
    const box = await page.locator(row + ' input').boundingBox(), area = await page.locator(row + ' label').boundingBox();
    assert.ok(area.width >= 24 && area.height >= 24);
    await page.mouse.click(box.x + box.width / 2 - 9, box.y + box.height / 2 + 9);
    await now();
    const [{ id }] = (await song()).tracks;
    assert.equal((await effects(id))[0].on, false);
  });

  // ---------- the list one adds from ----------

  await t.test('nothing is added before it is chosen: the arrows and letters go through all of them, Enter adds one, and Escape none', async () => {
    await mix();
    const [{ id }] = (await song()).tracks, adds = strip('Synth').locator('.add-effect'), before = await undoSteps();
    const isOpen = () => page.isVisible('#pick-menu');
    await adds.focus();
    for (const key of ['ArrowDown', 'ArrowUp', 'End', 'ArrowDown']) await page.keyboard.press(key);
    await now();
    assert.deepEqual([await types(id), await isOpen(), await undoSteps()], [[], false, before]);
    await page.keyboard.press('Enter');
    assert.deepEqual([await isOpen(), await focus(), await adds.getAttribute('aria-expanded')], [true, 'EQ', 'true']);
    const seen = [];
    for (let i = 0; i < 7; i++) {
      seen.push(await focus());
      await page.keyboard.press('ArrowDown');
    }
    assert.deepEqual([seen, await focus()], [['EQ', 'Compressor', 'Drive', 'Chorus', 'Filter', 'Delay', 'Reverb'], 'EQ']);
    const presses = [['r', 'Reverb'], ['d', 'Drive'], ['d', 'Delay'], ['d', 'Drive'], ['Home', 'EQ'], ['ArrowUp', 'Reverb'], ['End', 'Reverb']];
    for (const [key, name] of presses) {
      await page.keyboard.press(key);
      assert.equal(await focus(), name, key);
    }
    assert.deepEqual(await page.evaluate(() => [window.WaveApp.heldKeys().length, window.WaveApp.isPlaying()]), [0, false], 'the letters are not for the piano');
    for (const key of ['Escape', 'Tab']) {
      if (!(await isOpen())) await page.keyboard.press('Enter');
      await page.keyboard.press(key);
      assert.deepEqual([await isOpen(), await adds.evaluate((el) => el === document.activeElement), await types(id)], [false, true, []], key);
    }
    for (const [key, name] of [['Enter', 'compressor'], ['Space', 'drive']]) {
      await adds.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press(name[0]);
      await page.keyboard.press(key);
      await now();
      assert.deepEqual([(await types(id)).pop(), await isOpen(), await page.evaluate(() => window.WaveApp.isPlaying())], [name, false, false]);
      assert.equal(await adds.evaluate((el) => el === document.activeElement), true);
    }
    assert.equal(await undoSteps(), before + 2);
    // With the mouse it is closed by a click on its button, or anywhere else.
    for (const button of [adds, strip('Drums').locator('.strip-name')]) {
      await adds.click();
      assert.equal(await isOpen(), true);
      await button.click();
      assert.equal(await isOpen(), false);
    }
    // It is always inside the window, and what it is about is the strip where it was opened.
    await grow(32);
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Shift+Tab');
    await now();
    await page.locator('.strip.chosen .add-effect').click();
    const inside = await page.evaluate(() => { const b = document.getElementById('pick-menu').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; });
    assert.equal(inside, true);
    await page.keyboard.press('Escape');
  });

  await t.test('a sampler\'s Add sound is such a list too', async () => {
    await open('sampler');
    await page.evaluate(() => { for (const name of ['one.wav', 'two.wav']) window.AudioEditor.setDoc([new Float32Array(4000).fill(0.1)], 44100, name, { show: false }); });
    await now();
    await page.selectOption('#zone-sound', { label: 'one.wav' });
    await now();
    const zones = () => page.evaluate(() => window.WaveApp.track().instrument.sampler.zones.length);
    await page.focus('#zone-add');
    for (const key of ['ArrowDown', 'ArrowDown', 't']) await page.keyboard.press(key);
    await now();
    assert.equal(await zones(), 1);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('#pick-menu button').allTextContents(), ['one.wav', 'two.wav', 'Open a file...']);
    await page.keyboard.press('t');
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual([await zones(), await status()], [2, 'Added two.wav, over G4 to G9']);
    await page.keyboard.press('F5');
  });

  // ---------- with the keyboard ----------

  await t.test('Enter goes from an effect to its knobs, and F6 there and back, however many tracks there are', async () => {
    await mix();
    for (const type of ['compressor', 'delay']) await pick(strip('Synth').locator('.add-effect'), type);
    await grow(32);
    await page.keyboard.press('F6');
    assert.equal(await page.evaluate(() => document.getElementById('effect-body').contains(document.activeElement)), true);
    await page.keyboard.press('F6');
    await page.keyboard.press('ArrowUp');
    await now();
    assert.equal(await focus(), 'Compressor', 'the arrows choose, and stay in the list');
    await page.keyboard.press('Enter');
    assert.equal(await focus(), 'fx-compressor-threshold');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('F6');
    assert.equal(await focus(), 'Compressor');
    // From Sound too.
    await page.keyboard.press('F4');
    await now();
    await page.locator('.card .chain .pick >> visible=true').last().focus();
    await page.keyboard.press('Enter');
    await now();
    assert.deepEqual([(await now()).mode, await page.evaluate(() => document.getElementById('effect-body').contains(document.activeElement))], ['mix', true]);
    await strip('Drums').locator('.strip-name').click();
    await page.keyboard.press('F6');
    assert.equal(await status(), 'No effect is chosen. Choose one in a strip first.');
  });

  // ---------- what one does ----------

  await t.test('on a return, the room and the echoes are all that is heard, also in a new one and after a double-click', async () => {
    await mix();
    for (const [name, type] of [['Reverb', 'reverb'], ['Delay', 'delay']]) {
      const key = name.toLowerCase(), mixOf = async () => (await effects(key)).find((one) => one.type === type).settings.mix;
      await rowOf(name, name).locator('.pick').click();
      await now();
      await grab(`#fx-${type}-mix`, 0, 60);
      assert.ok((await mixOf()) < 0.9);
      const { x, y } = await middle(`#fx-${type}-mix`);
      for (let i = 1; i <= 2; i++) {
        await page.mouse.click(x, y, { clickCount: i });
        await page.waitForTimeout(90);
      }
      await now();
      assert.equal(await mixOf(), 1, name);
      assert.match(await page.getAttribute(`#fx-${type}-mix`, 'title'), /A double-click: 100 %/);
      await page.click('#btn-effect-remove');
      await pick(strip(name).locator('.add-effect'), type);
      await now();
      assert.equal(await mixOf(), 1, 'a new one');
      await pick(strip('Synth').locator('.add-effect'), type);
      await now();
      assert.ok((await effects((await song()).tracks[0].id)).pop().settings.mix < 0.5, 'but not in a track');
    }
    await page.click('#fx-delay-mix', { button: 'right' });
    await now();
    assert.equal((await now()).mode, 'compose');
    await page.keyboard.press('F5');
    await page.click('#mix-reverb-mix-volume', { button: 'right' });
    assert.equal(await status(), 'The returns and Master have no automation curves.');
  });

  await t.test('Space in the middle of a drag plays, and the drag is still one step', async () => {
    await mix();
    const [{ id }] = (await song()).tracks;
    for (const selector of [`#mix-${id}-mix-volume`, `#mix-${id}-mix-pan`]) {
      const before = await undoSteps(), { mix: usual } = (await song()).tracks[0];
      await grab(selector, 0, -40, { drop: false });
      await page.keyboard.press('Space');
      await page.waitForFunction(() => window.WaveApp.isPlaying());
      const { x, y } = await middle(selector);
      await page.mouse.move(x, y - 60);
      await page.mouse.up();
      await now();
      assert.equal(await undoSteps(), before + 1, selector);
      assert.notDeepEqual((await song()).tracks[0].mix, usual);
      await page.keyboard.press('Space');
      await page.keyboard.press('Control+Z');
      await now();
      assert.deepEqual((await song()).tracks[0].mix, usual);
    }
  });

  await t.test('undo after Remove effect brings it back, and it is the chosen one again', async () => {
    await mix();
    for (const type of ['eq', 'drive']) await pick(strip('Synth').locator('.add-effect'), type);
    await now();
    const { effect } = await at(), before = await undoSteps();
    await page.click('#btn-effect-remove');
    await now();
    assert.deepEqual([(await at()).effect, await page.isVisible('#effect-none')], [null, true]);
    await page.keyboard.press('Control+Z');
    await steps(before);
    await now();
    assert.deepEqual([(await at()).effect, await page.getAttribute('#effect-name', 'aria-label')], [effect, 'Drive']);
  });

  await t.test('the list of presets says "changed" when an effect has been, and not when that is undone', async () => {
    await mix();
    await page.keyboard.press('F4');
    const says = () => page.evaluate(() => document.querySelector('#preset-list .chosen small').textContent);
    await page.locator('#preset-list .pick', { hasText: 'Strings to choir' }).or(page.locator('#preset-list .pick[aria-label^="Warm pad"]')).first().click();
    await now();
    await page.waitForTimeout(600); // the loading is kept
    assert.equal(await says(), '');
    const id = (await song()).tracks[0].id, count = (await effects(id)).length, before = await undoSteps();
    assert.ok(count > 0);
    await pick(page.locator('.card .add-effect >> visible=true'), 'drive');
    await now();
    assert.equal(await says(), 'changed');
    await page.keyboard.press('Control+Z');
    await steps(before);
    await now();
    assert.equal(await says(), '');
    await page.locator('.card .chain label >> visible=true').first().click();
    await now();
    assert.equal(await says(), 'changed');
  });

  await t.test('no page error', () => assert.deepEqual(errors, []));
});

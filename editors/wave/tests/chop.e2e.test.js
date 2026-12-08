'use strict';
// Chop in the real app, with a real mouse and real keys, and the help's example click by click. (Test apps are silent:
// main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, sizePage, answerDialogs } = require('../../../tests/helpers/app.js');
const WAV = require('../src/wav.js');
const { beat, JUNGLE, RATE } = require('./beat.js');
const soundPage = require('./sound-page.js');

const { doc } = beat(JUNGLE);

test('a sound is chopped, and its slices become drums, in the real app', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-chop-')), file = path.join(work, 'break.wav');
  fs.writeFileSync(file, Buffer.from(WAV.encodeWav(doc.chs, RATE)));
  const { app, page, errors } = await launch();
  t.after(async () => { await app.close(); fs.rmSync(work, { recursive: true, force: true }); });
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, settled, at, pads, sound, open, undoSteps } = soundPage(page);
  const status = async () => (await now()).status;
  // The beat among the sounds.
  const addBeat = (name = 'break.wav', rate = RATE) => page.evaluate(([chs, sr, called]) => window.AudioEditor.setDoc(chs.map((ch) => Float32Array.from(ch)), sr, called, { show: false }).id, [doc.chs.map((ch) => Array.from(ch)), rate, name]);
  // Where the lines are (samples, the last one is End), and which slice is chosen (from 1).
  const lines = async () => { await now(); return page.$$eval('#chop-lines .slice-line', (all) => all.map((el) => Number(el.getAttribute('aria-valuenow')))); };
  const chosen = async () => { await now(); return page.$$eval('#chop-slots .slice', (all) => all.findIndex((el) => el.classList.contains('chosen')) + 1); };
  const shown = async () => { await now(); return page.isVisible('#chop'); };
  // What has been played since the last time, as [from, seconds].
  const listen = () => page.evaluate(() => {
    if (window.heardParts) return;
    window.heardParts = [];
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function begin(...how) { window.heardParts.push(how.slice(1)); return start.apply(this, how); };
  });
  const heard = async () => { await now(); return page.evaluate(() => window.heardParts.splice(0).map((part) => part.map((x) => Math.round(x * 44100)))); };
  const plot = () => page.locator('#chop-plot').boundingBox();
  const whole = doc.chs[0].length;
  const spot = async (sample, down = 0.5) => { const box = await plot(); return { x: box.x + (sample / whole) * box.width, y: box.y + box.height * down }; };
  const drag = async (from, to, { drop = true } = {}) => {
    const a = await spot(from), b = await spot(to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    if (drop) await page.mouse.up();
  };
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 1.1 * (whole / 1400), a + ' is not ' + b);
  const openChop = async () => {
    await open('drums');
    await addBeat();
    await page.click('#btn-chop');
    assert.ok(await shown());
  };
  await listen();

  await t.test('nothing is opened for sound before something is played', async () => {
    await page.addInitScript(() => {
      window.opened = 0;
      const Usual = window.AudioContext;
      window.AudioContext = class extends Usual { constructor(...how) { super(...how); if (!how.length) window.opened++; } }; // (the song engine's has settings)
    });
    await page.reload();
    await page.waitForFunction(() => window.AudioEditor);
    await page.evaluate(() => window.AudioEditor.ready);
    for (const key of ['F3', 'Escape', 'F4', 'Escape', 'F5', 'Escape', 'F2', 'Escape']) await page.keyboard.press(key);
    await now();
    assert.equal(await page.evaluate(() => window.opened), 0);
    await listen();
  });

  await t.test('only a kit has it, and without a sound it says what to do', async () => {
    await open('synth');
    assert.ok(!await page.isVisible('#btn-chop'));
    await open('drums');
    await page.click('#btn-chop');
    assert.ok(await shown() && !await page.isVisible('#path') && !await page.isVisible('#movement') && !await page.isVisible('#sound-tiles'));
    assert.match(await page.textContent('#chop-none'), /Choose a sound/);
    for (const id of ['btn-make-drums', 'btn-write-beat', 'btn-chop-edit', 'chop-bars', 'chop-sense']) assert.ok(await page.isDisabled('#' + id), id);
    // The letters and Space do nothing strange.
    await page.keyboard.press('z');
    await page.keyboard.press('PageDown');
    assert.deepEqual(await heard(), []);
    assert.equal(await page.getAttribute('#btn-chop', 'aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.ok(!await shown() && await page.isVisible('#path') && await page.isVisible('#sound-tiles'));
    assert.equal(await page.getAttribute('#btn-chop', 'aria-pressed'), 'false');
    // Another kind of track closes it, and it stays closed.
    await page.click('#btn-chop');
    await page.click('#btn-previous-track');
    assert.ok(!await shown());
    await page.click('#btn-next-track');
    assert.ok(!await shown() && await page.isVisible('#path'));
  });

  await t.test('it is cut at the hits, more of them with a higher sensitivity, or into equal parts', async () => {
    await openChop();
    const first = await lines();
    assert.equal(first.length - 1, 20);
    assert.equal(first[20], whole);
    assert.equal(await page.textContent('#chop-slices'), '20 slices');
    assert.deepEqual([await page.inputValue('#chop-bars'), await page.textContent('#chop-tempo')], ['2', 'Played at 165 BPM']);
    await page.focus('#chop-sense');
    await page.keyboard.press('End');
    assert.ok((await lines()).length > 22);
    await page.keyboard.press('Home');
    assert.ok((await lines()).length < 8);
    const places = async () => { await now(); return page.evaluate(() => ['chop-sound', 'btn-chop-edit', 'chop-bars', 'chop-hits', 'chop-parts', 'chop-plot', 'btn-cut-add', 'btn-write-beat'].map((id) => { const { x, y, width } = document.getElementById(id).getBoundingClientRect(); return [id, x, y, width].join(' '); })); };
    const before = await places();
    await page.click('#chop-parts');
    assert.equal((await lines()).length - 1, 8);
    assert.deepEqual(await places(), before, 'nothing moves');
    await page.fill('#chop-count', '64');
    await page.keyboard.press('Enter');
    assert.equal((await lines()).length - 1, 64);
    assert.deepEqual(await places(), before, 'nothing moves');
    await page.fill('#chop-count', '65');
    await page.keyboard.press('Enter');
    assert.match(await status(), /Parts.*1.*64/);
    assert.equal((await lines()).length - 1, 64);
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#chop-count'), '64');
    assert.ok(await shown(), 'that Escape was for the box');
    await page.fill('#chop-bars', '4');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await page.textContent('#chop-tempo'), 'Played at 330 BPM');
    await page.fill('#chop-bars', '0.1');
    await page.keyboard.press('Enter');
    assert.match(await status(), /Length.*0\.25.*16/);
    await page.keyboard.press('Escape');
    assert.equal(await undoSteps(), 1, 'nothing has changed in the song since the kit was added');
  });

  await t.test('a slice is heard when it is clicked or its letter is pressed, and it alone', async () => {
    await openChop();
    const all = await lines(), part = (n) => [[all[n - 1], all[n] - all[n - 1]]];
    const there = await spot((all[2] + all[3]) / 2);
    await heard();
    await page.mouse.click(there.x, there.y);
    assert.deepEqual([await heard(), await chosen()], [part(3), 3]);
    assert.match(await page.textContent('#chop-foot'), /Slice 3 of 20/);
    await page.keyboard.press('s');
    assert.deepEqual([await heard(), await chosen()], [part(2), 2]);
    await page.keyboard.press('t'); // the 20th
    assert.deepEqual([await heard(), await chosen()], [part(20), 20]);
    await page.keyboard.press('p'); // the 29th
    assert.deepEqual(await heard(), []);
    await page.click('#chop-tiles .tile:nth-child(5)');
    assert.deepEqual([await heard(), await chosen()], [part(5), 5]);
    // With more slices than letters they go on.
    await page.click('#chop-parts');
    await page.fill('#chop-count', '64');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await page.locator('#chop-tiles .tile').count(), 29);
    await page.keyboard.press('PageUp');
    assert.match(await status(), /Z now plays slice 13/);
    await heard();
    await page.keyboard.press('z');
    assert.equal(await chosen(), 13);
    assert.equal((await heard()).length, 1);
    for (let i = 0; i < 6; i++) await page.keyboard.press('PageUp');
    assert.match(await status(), /already play the last slices/);
    await page.keyboard.press('PageDown');
    // The kit's own drums have not been played, or paged.
    assert.deepEqual([(await at()).key, (await at()).firstPad], [0, 0]);
    await page.keyboard.press('F3');
    await page.keyboard.press('F4');
    assert.ok(await shown(), 'it is as it was');
  });

  await t.test('the lines are dragged, added and removed with the mouse', async () => {
    await openChop();
    const all = await lines(), middle = (n) => Math.round((all[n - 1] + all[n]) / 2);
    await drag(all[2], middle(3));
    let next = await lines();
    near(next[2], middle(3));
    assert.deepEqual([next.filter((_, i) => i !== 2), await chosen()], [all.filter((_, i) => i !== 2), 3]);
    // It stops at the next one.
    await drag(next[2], whole);
    next = await lines();
    assert.ok(next[2] < all[3] && next[2] > all[3] - 1000);
    // The first one, and the end. They go past the others, and those come back when one drags back, or undoes.
    const lined = await lines();
    await drag(all[0], middle(5), { drop: false });
    near((await lines())[0], middle(5));
    assert.equal((await lines()).length, lined.length - 4);
    const back = await spot(middle(1));
    await page.mouse.move(back.x, back.y);
    assert.equal((await lines()).length, lined.length);
    await page.mouse.move((await spot(middle(6))).x, back.y);
    await page.mouse.up();
    assert.equal((await lines()).length, lined.length - 5);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await lines(), lined);
    await drag(whole, middle(18));
    assert.equal((await lines()).length, lined.length - 2);
    assert.match(await page.textContent('#chop-said'), /What is after End is left out/);
    await page.keyboard.press('Control+z');
    await drag(all[0], middle(1));
    await drag(whole, middle(20));
    next = await lines();
    near(next[0], middle(1));
    near(next[20], middle(20));
    assert.notEqual(await page.textContent('#chop-tempo'), 'Played at 165 BPM');
    // What is left out is not played.
    await heard();
    const out = await spot(middle(1) / 2);
    await page.mouse.click(out.x, out.y);
    assert.deepEqual(await heard(), []);
    // A right click removes one, and two clicks add one, as a hand makes them.
    const line = await spot(all[9]);
    await page.mouse.click(line.x, line.y, { button: 'right' });
    assert.deepEqual([(await lines()).length, (await lines()).includes(all[9])], [20, false]);
    const place = await spot(middle(9));
    await page.mouse.click(place.x, place.y);
    await page.waitForTimeout(90);
    await page.mouse.click(place.x, place.y, { clickCount: 2 });
    assert.equal((await lines()).length, 21);
    assert.ok((await lines()).some((x) => Math.abs(x - middle(9)) < 120));
    // Cut anew, it starts and ends where the lines were.
    const { length } = next, from = (await lines())[0], to = (await lines()).at(-1);
    await page.click('#chop-parts');
    next = await lines();
    assert.deepEqual([next[0], next.at(-1), next.length < length], [from, to, true]);
  });

  await t.test('the keyboard can do all of that', async () => {
    await openChop();
    const all = await lines();
    // From the list, Tab goes on to the line of the chosen slice, the end, and the slices.
    await page.focus('#chop-sense');
    const stops = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      stops.push(await page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent));
    }
    assert.deepEqual(stops.slice(0, 6), ['Start of slice 1', 'End', 'Cut in two', 'Remove line', 'End with this slice', 'Make drums']);
    assert.ok(await page.isDisabled('#btn-cut-start'), 'it starts with this one');
    await page.focus('#chop-lines .slice-line');
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal((await lines())[0], all[0] + 1);
    await page.keyboard.press('ArrowRight');
    const step = (await lines())[0] - all[0] - 1;
    assert.ok(step > 50 && step < 200, String(step));
    await page.keyboard.press('PageUp');
    assert.equal((await lines())[0], all[0] + 1 + 21 * step);
    assert.match(await page.getAttribute('#chop-lines .slice-line', 'aria-valuetext'), /^\d+:\d\d\.\d+$/);
    await page.focus('#chop-lines .end');
    await page.keyboard.press('ArrowLeft');
    assert.equal((await lines()).at(-1), whole - step);
    await page.keyboard.press('Delete');
    assert.equal((await lines()).length, 21, 'the end stays');
    // The slices.
    await page.focus('#chop-tiles .chosen');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.equal(await chosen(), 3);
    assert.equal(await page.evaluate(() => document.activeElement.lastElementChild.textContent), 'Slice 3');
    await page.keyboard.press('Insert');
    assert.deepEqual([(await lines()).length, await chosen()], [22, 4]);
    assert.equal(await page.evaluate(() => document.activeElement.lastElementChild.textContent), 'Slice 4');
    await page.keyboard.press('Delete');
    assert.deepEqual([(await lines()).length, await chosen()], [21, 3]);
    assert.deepEqual((await lines()).slice(1, -1), all.slice(1, -1), 'the same ones as before');
    assert.equal(await page.evaluate(() => document.activeElement.lastElementChild.textContent), 'Slice 3');
    // A key that is held down does it once, as in Compose, on a slice and on a line.
    const hold = async (key) => {
      const before = (await lines()).length;
      for (let i = 0; i < 4; i++) await page.keyboard.down(key); // the second and later ones are repeats
      await page.keyboard.up(key);
      return (await lines()).length - before;
    };
    assert.deepEqual([await hold('Insert'), await hold('Delete')], [1, -1], 'on a slice');
    await page.focus('#chop-lines .slice-line:nth-child(3)');
    assert.equal(await hold('Delete'), -1, 'on a line');
    await page.focus('#chop-tiles .chosen');
    await page.keyboard.press('Escape');
    assert.ok(!await shown());
    assert.equal((await pads()).length, 10, 'and no drum was deleted');
    assert.equal((await now()).focus, 'btn-chop');
  });

  await t.test('the last line cannot be removed, and there can be 64', async () => {
    await openChop();
    await page.click('#chop-parts');
    await page.fill('#chop-count', '1');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await page.textContent('#chop-slices'), '1 slice');
    assert.ok(await page.isDisabled('#btn-cut-remove'));
    const line = await spot(0);
    await page.mouse.click(line.x + 2, line.y, { button: 'right' });
    assert.equal(await status(), 'There is always one slice.');
    await page.fill('#chop-count', '64');
    await page.keyboard.press('Enter');
    await now();
    await page.click('#btn-cut-add');
    assert.equal(await status(), 'There can be 64 slices.');
    assert.equal((await lines()).length, 65);
  });

  await t.test('a drag is over when there are other lines, or another sound', async () => {
    await openChop();
    const all = await lines();
    // Escape takes back what is dragged, and Chop stays. Once more closes it.
    for (const [which, place] of [[4, (all[4] + all[5]) / 2], [0, all[1] / 2], [20, (all[19] + all[20]) / 2]]) {
      await drag(all[which], place, { drop: false });
      assert.notDeepEqual(await lines(), all);
      await page.keyboard.press('Escape');
      assert.deepEqual([await lines(), await shown()], [all, true], 'line ' + which);
      await page.mouse.move(400, 400);
      await page.mouse.up();
      assert.deepEqual(await lines(), all);
    }
    await page.keyboard.press('Escape');
    assert.ok(!await shown());
    await page.click('#btn-chop');
    assert.deepEqual(await lines(), all);
    await drag(all[8], (all[8] + all[9]) / 2, { drop: false });
    await page.evaluate(() => document.getElementById('btn-cut-remove').click());
    const left = await lines(), to = await spot(whole);
    await page.mouse.move(to.x, to.y);
    assert.deepEqual(await lines(), left);
    await page.mouse.up();
    // The sound is changed in Edit: it is cut anew. And when it is closed, there is nothing to cut.
    await page.click('#btn-chop-edit');
    await page.evaluate(() => window.AudioEditor.select(0, 60000));
    await page.click('#btn-crop');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && window.AudioEditor.state.doc.chs[0].length === 60000);
    await page.keyboard.press('F4');
    const short = await lines();
    assert.ok(short.length > 5 && short.length < 15 && short.at(-1) === 60000, String(short));
    await page.evaluate(() => window.WaveApp.removeSound(window.AudioEditor.state.work.sounds.find(({ name }) => name === 'break.wav')));
    assert.deepEqual([await lines(), await page.isVisible('#chop-none'), await page.isDisabled('#btn-write-beat')], [[], true, true]);
    // Other work has none of it, also when it has a kit and a sound with the same ids.
    await openChop();
    await page.evaluate(() => window.WaveApp.showWork({ ...window.AudioEditor.state.work }));
    assert.ok(!await shown());
  });

  await t.test('undo and redo are about Chop while it is open, one step for each thing, and never change the song', async () => {
    await openChop();
    await page.click('#btn-write-beat');
    await page.click('#btn-chop');
    const songNow = () => page.evaluate(() => JSON.stringify(window.WaveApp.song())), before = await songNow(), steps = await undoSteps(), all = await lines();
    assert.ok(await page.isDisabled('#btn-undo'), 'nothing has been done here');
    await page.keyboard.press('Control+z');
    assert.equal(await status(), 'There is nothing more to undo in Chop. Close it to undo in the song (Escape).');
    const seen = [], look = async () => JSON.stringify([await lines(), await page.inputValue('#chop-bars'), await page.inputValue('#chop-sense'), await page.getAttribute('#chop-hits', 'aria-pressed')]);
    const acts = [
      () => drag(all[2], (all[2] + all[3]) / 2),
      () => drag(all[20], (all[19] + all[20]) / 2),
      async () => { const { x, y } = await spot(all[9]); await page.mouse.click(x, y, { button: 'right' }); },
      async () => { await page.click('#btn-cut-add'); },
      async () => { await page.focus('#chop-tiles .chosen'); await page.keyboard.press('Delete'); },
      async () => { await page.focus('#chop-lines .end'); for (let i = 0; i < 5; i++) await page.keyboard.down('ArrowLeft'); await page.keyboard.up('ArrowLeft'); },
      async () => { await page.fill('#chop-bars', '4'); await page.keyboard.press('Enter'); },
      async () => { await page.focus('#chop-sense'); for (let i = 0; i < 9; i++) await page.keyboard.down('ArrowLeft'); await page.keyboard.up('ArrowLeft'); },
      () => page.click('#chop-parts'),
      async () => { await page.click('#chop-slots .slice:nth-child(2)', { position: { x: 20, y: 300 } }); await page.click('#btn-cut-end'); },
    ];
    for (const act of acts) {
      seen.push(await look());
      await act();
      assert.notEqual(await look(), seen.at(-1), 'it changed something: ' + act);
    }
    const last = await look();
    for (let i = seen.length - 1; i >= 0; i--) {
      await page.keyboard.press('Control+z');
      assert.equal(await look(), seen[i], 'undo ' + i);
    }
    assert.ok(await page.isDisabled('#btn-undo'));
    for (let i = 1; i <= seen.length; i++) {
      await page.keyboard.press('Control+y');
      assert.equal(await look(), seen[i] || last, 'redo ' + i);
    }
    // What is begun is a step too, and the menu does the same.
    await page.keyboard.press('Control+z');
    const here = await lines();
    await drag(here[1], (here[1] + here[2]) / 2, { drop: false });
    await page.keyboard.press('Control+z');
    assert.deepEqual(await lines(), here);
    await page.mouse.up();
    await page.keyboard.press('Alt+e');
    await page.click('#btn-undo');
    assert.equal(await status(), 'Undo in Chop');
    assert.deepEqual([await songNow(), await undoSteps()], [before, steps], 'the song is as it was');
    // Closed, it is the song that is undone.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    assert.equal((await pads()).length, 10);
  });

  await t.test('what is played, said and shown while one chops is about the slices', async () => {
    await openChop();
    const letters = () => page.$$eval('#pad-list kbd', (all) => all.map((el) => el.textContent).join('')), tiles = () => page.$$eval('#chop-tiles b', (all) => all.map((el) => el.textContent).join(''));
    assert.deepEqual([await letters(), (await tiles()).slice(0, 4)], ['', 'ZSXD']);
    assert.match(await page.getAttribute('#btn-keys-higher', 'title'), /^The slices after these/);
    for (const id of ['btn-pad-add', 'btn-pad-copy', 'btn-pad-delete', 'btn-pad-down', 'pad-name']) assert.ok(await page.isDisabled('#' + id), id);
    await page.click('#btn-piano');
    await now();
    assert.equal(await tiles(), '');
    await page.click('#btn-piano');
    await now();
    assert.equal((await tiles()).slice(0, 4), 'ZSXD');
    // The first slice is not a part of any other.
    assert.match(await page.getAttribute('#btn-cut-remove', 'title'), /it is left out/);
    assert.match(await page.getAttribute('#chop-tiles .tile:first-child', 'title'), /Delete leaves it out/);
    assert.match(await page.getAttribute('#chop-tiles .tile:nth-child(2)', 'title'), /a part of the one before/);
    await page.focus('#chop-tiles .tile:first-child');
    await page.keyboard.press('Delete');
    assert.equal(await status(), 'Slice 1 is left out, and the beat starts at the next one. Played at 176 BPM.');
    // End without a drag: with the button, and with two clicks further on.
    const all = await lines(), there = await spot((all[3] + all[4]) / 2, 0.8);
    await page.mouse.click(there.x, there.y);
    await page.click('#btn-cut-end');
    assert.deepEqual(await lines(), all.slice(0, 5));
    assert.ok(await page.isDisabled('#btn-cut-end'));
    const far = await spot(all[8]);
    await page.mouse.click(far.x, far.y);
    await page.waitForTimeout(90);
    await page.mouse.click(far.x, far.y, { clickCount: 2 });
    near((await lines()).at(-1), all[8]);
    // And the start.
    const some = await lines(), third = await spot((some[2] + some[3]) / 2, 0.8);
    await page.mouse.click(third.x, third.y);
    await page.click('#btn-cut-start');
    assert.deepEqual([await lines(), await chosen()], [some.slice(2), 1]);
    // With the keyboard it goes to the slice when the button has turned itself off.
    for (const id of ['btn-cut-end', 'btn-cut-remove']) {
      await openChop();
      if (id === 'btn-cut-remove') await page.click('#chop-parts');
      if (id === 'btn-cut-remove') { await page.fill('#chop-count', '2'); await page.keyboard.press('Enter'); await now(); }
      await page.focus('#' + id);
      await page.keyboard.press('Enter');
      await now();
      assert.equal(await page.evaluate(() => document.activeElement.className), 'tile chosen', id);
    }
    // After an edit of the sound there is nothing to undo, and it looks like that.
    await openChop();
    await page.click('#chop-parts');
    assert.ok(!await page.isDisabled('#btn-undo'));
    await page.click('#btn-chop-edit');
    await page.evaluate(() => window.AudioEditor.select(0, 60000));
    await page.click('#btn-crop');
    await page.waitForFunction(() => !window.AudioEditor.state.busy && window.AudioEditor.state.doc.chs[0].length === 60000);
    await page.keyboard.press('F4');
    await now();
    assert.ok(await page.isDisabled('#btn-undo'));
    // A click on a drum shows it.
    await openChop();
    await page.click('#pad-list li:nth-child(3) .pick');
    assert.deepEqual([await shown(), (await at()).key, await letters()], [false, 2, 'ZSXDCVGBHN']);
  });

  await t.test('a slice is as loud as its drum will be', async () => {
    await openChop();
    await page.evaluate(() => {
      window.levels = [];
      const { linearRampToValueAtTime: ramp } = AudioParam.prototype;
      AudioParam.prototype.linearRampToValueAtTime = function spied(value, ...more) { window.levels.push(value); return ramp.call(this, value, ...more); };
    });
    await page.keyboard.press('x');
    assert.ok(Math.abs(Math.max(...await page.evaluate(() => window.levels)) - 0.5 * 10 ** (-6 / 20)) < 0.001);
  });

  await t.test('the help\'s example: only the first bar of a beat', async () => {
    const four = beat(JUNGLE.map(([name, places2, strength]) => [name, places2.flatMap((place) => [place, place + 32]), strength]), { tempo: 120, bars: 4 }).doc;
    await open('drums');
    await page.evaluate(([chs]) => window.AudioEditor.setDoc(chs.map((ch) => Float32Array.from(ch)), 44100, 'four.wav', { show: false }).id, [four.chs.map((ch) => Array.from(ch))]);
    await page.click('#btn-chop');
    const all = await lines(), bar = 4 * 22050, last = all.filter((place) => place < bar - 2000).length;
    assert.equal(await page.inputValue('#chop-bars'), '4');
    const box = await plot();
    await page.mouse.click(box.x + ((all[last - 1] + 600) / four.chs[0].length) * box.width, box.y + box.height * 0.8);
    await page.click('#btn-cut-end');
    assert.equal(await status(), 'It ends with slice ' + last + '. Too short for 4 bars.');
    await page.fill('#chop-bars', '1');
    await page.keyboard.press('Enter');
    await now();
    assert.match(await page.textContent('#chop-tempo'), /^Played at 1(19|20|21) BPM$/);
  });

  await t.test('with very many hits it says so, and ends after the last one there is a slice for', async () => {
    await open('drums');
    const clicks = (count, name) => page.evaluate(([n, called]) => window.AudioEditor.setDoc([Float32Array.from({ length: n * 9000 }, (_, i) => Math.sin(i * i) * Math.exp(-(i % 9000) / 500))], 44100, called, { show: false }).id, [count, name]);
    await clicks(200, 'long-' + 'x'.repeat(70) + '.wav');
    await page.click('#btn-chop');
    assert.equal((await lines()).length, 65);
    assert.ok(Math.abs((await lines()).at(-1) - 64 * 9000) < 400);
    assert.match(await page.textContent('#chop-said'), /There are more hits: move the first line and End to choose a part, and click At the hits/);
    assert.equal(await page.$eval('#chop-foot p', (el) => el.scrollWidth <= el.clientWidth), true, 'there is room for it');
    // Not any more when one has chosen a part.
    await page.click('#chop-tiles .tile:nth-child(8)');
    await page.click('#btn-cut-end');
    await now();
    assert.match(await page.textContent('#chop-said'), /^ of 8\. What is after End is left out/);
    assert.match(await page.getAttribute('#chop-sound', 'title'), /^long-x+\.wav\. /);
    await page.selectOption('#chop-sound', String(await page.evaluate(() => window.AudioEditor.setDoc([new Float32Array(500).fill(0.1)], 44100, 'short.wav', { show: false }).id)));
    await now();
    assert.deepEqual([await page.textContent('#chop-tempo'), await page.textContent('#chop-slices')], ['Too short for 0.25 bars', '1 slice']);
    // As the help says it: the first line and End are moved to the part one wants, and it is cut there.
    await page.selectOption('#chop-sound', { index: 1 });
    assert.equal((await lines()).length, 65);
    const size = 200 * 9000, at200 = async (hit) => { const box = await plot(); return { x: box.x + ((hit * 9000) / size) * box.width, y: box.y + box.height / 2 }; };
    const far = await at200(150.5);
    await page.mouse.click(far.x, far.y);
    await page.waitForTimeout(90);
    await page.mouse.click(far.x, far.y, { clickCount: 2 });
    const zero = await at200(0), from = await at200(110.5);
    await page.mouse.move(zero.x + 1, zero.y);
    await page.mouse.down();
    await page.mouse.move((zero.x + from.x) / 2, from.y);
    await page.mouse.move(from.x + 1, from.y);
    await page.mouse.up();
    assert.equal((await lines()).length, 2);
    await page.click('#chop-hits');
    assert.equal((await lines()).length - 1, 41, 'the 40 hits that are there, after the first line');
    assert.doesNotMatch(await page.textContent('#chop-said'), /more hits/);
  });

  await t.test('a length that is wrong stops it, and says why', async () => {
    await openChop();
    const steps = await undoSteps();
    for (const wrong of ['99', '0', '']) {
      await page.fill('#chop-bars', wrong);
      await page.click('#btn-write-beat');
      assert.match(await status(), /Length.*0\.25.*16/, wrong);
      assert.deepEqual([await shown(), await undoSteps(), (await pads()).length], [true, steps, 10], wrong);
    }
    await page.click('#btn-write-beat');
    assert.match(await status(), /^Made 20 drums/);
  });

  await t.test('the keyboard goes to the new drum, and the mouse to nothing', async () => {
    await openChop();
    await page.focus('#btn-make-drums');
    await page.keyboard.press('Enter');
    await now();
    assert.equal(await page.evaluate(() => document.activeElement.closest('#pad-list') && document.activeElement.querySelector('[role=img]').getAttribute('aria-label')), 'Slice 1');
    await page.click('#btn-chop');
    await page.click('#btn-make-drums');
    assert.equal((await now()).focus, 'BODY');
  });

  await t.test('it starts with the chosen drum\'s sound, or else the one in Edit', async () => {
    await open('drums');
    const a = await sound('a.wav'), b = await addBeat('b.wav');
    await page.evaluate((id) => window.WaveApp.showSound(window.AudioEditor.state.work.sounds.find((one) => one.id === id)), b);
    await page.evaluate((id) => {
      const { WaveApp: App, WaveSong: Song } = window, pad = App.pad();
      App.changeSong('x', (s) => Song.changePad(s, App.track().id, pad.id, () => ({ source: 'sound', clip: { ...pad.clip, sound: id } })));
    }, a);
    await page.click('#btn-chop');
    await now();
    assert.equal(await page.inputValue('#chop-sound'), String(a));
    assert.deepEqual([await page.textContent('#chop-slices'), (await lines()).length], ['1 slice', 2]);
    await page.selectOption('#chop-sound', String(b));
    assert.equal((await lines()).length, 21);
    // It is the same one when it is opened again.
    await page.keyboard.press('Escape');
    await page.click('#btn-chop');
    await now();
    assert.equal(await page.inputValue('#chop-sound'), String(b));
    await page.click('#btn-chop-edit');
    const { mode } = await now();
    assert.deepEqual([mode, await page.evaluate(() => window.AudioEditor.state.work.shown.name)], ['edit', 'b.wav']);
    // A file that is opened there becomes one of the sounds, and is cut.
    await page.keyboard.press('F4');
    await answerDialogs(app, { paths: [file] });
    await page.selectOption('#chop-sound', 'open');
    await page.waitForFunction(() => window.AudioEditor.state.work.sounds.some(({ name }) => name === 'break.wav') && !window.AudioEditor.state.busy);
    assert.equal((await lines()).length, 21);
    assert.equal(await page.$eval('#chop-sound', (el) => el.selectedOptions[0].textContent), 'break.wav');
    assert.equal((await now()).mode, 'sound');
  });

  await t.test('the slices become drums, and the beat is written, in one undo step', async () => {
    await openChop();
    const steps = await undoSteps(), all = await lines();
    await page.click('#btn-make-drums');
    assert.equal(await status(), 'Made 20 drums from break.wav');
    assert.deepEqual([await shown(), (await pads()).length, (await at()).key, await undoSteps()], [false, 30, 10, steps + 1]);
    const slices = (await pads()).slice(10);
    assert.deepEqual(slices.map(({ name }) => name), all.slice(1).map((_, i) => 'Slice ' + (i + 1)));
    assert.deepEqual(slices.map(({ clip }) => clip.start), all.slice(0, -1));
    assert.ok(slices.every(({ choke, source }) => choke === 2 && source === 'sound'));
    await page.keyboard.press('Control+z');
    assert.deepEqual([(await pads()).length, await undoSteps()], [10, steps]);
    await page.keyboard.press('Control+y');
    assert.equal((await pads()).length, 30);
    // Once more they go on from there, and there is no room for a fourth time.
    for (let n = 2; n < 4; n++) {
      await page.click('#btn-chop');
      await page.click('#btn-write-beat');
      if (n === 2) assert.match(await status(), /^Made 20 drums and wrote the beat in Pattern, 2 times\. It was played at 165 BPM, and the song goes at \d+\. F3 shows it$/);
    }
    assert.match(await status(), /room for 14 more/);
    assert.ok(await shown(), 'what was chopped is still there');
    assert.equal((await pads()).at(-1).name, 'Slice 40');
    assert.equal((await now()).notes.length, 40);
    // A pattern that is too short becomes longer.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await page.evaluate(() => { const { WaveApp: App, WaveSong } = window; App.changeSong('x', (s) => ({ ...WaveSong.changePattern(s, App.at().pattern, () => ({ bars: 1 })), tempo: 165 })); });
    await page.click('#btn-chop');
    await page.click('#btn-write-beat');
    assert.equal(await status(), 'Made 20 drums and wrote the beat in Pattern, which has 2 bars now. F3 shows it');
  });

  await t.test('what is typed counts when the drums are made', async () => {
    await openChop();
    await page.fill('#chop-bars', '4');
    await page.click('#btn-write-beat');
    const { notes } = await now();
    assert.ok(notes.length === 20 && notes.at(-1).start > 2 * 4 * 960, 'it was written as four bars');
    // At another rate it goes at another tempo, which is what it says too.
    await open('drums');
    await addBeat('fast.wav', 48000);
    await page.click('#btn-chop');
    await now();
    assert.equal(await page.textContent('#chop-tempo'), 'Played at 90 BPM');
    await page.click('#btn-write-beat');
    assert.match(await status(), /It was played at 90 BPM/);
  });

  await t.test('the help\'s example: jungle from an old drum beat', async () => {
    await page.evaluate(() => window.WaveApp.showWork(window.WaveApp.newWork()));
    await page.keyboard.press('F2');
    await answerDialogs(app, { paths: [file] });
    await page.keyboard.press('Control+o');
    await page.waitForFunction(() => window.AudioEditor.state.name === 'break.wav' || window.AudioEditor.state.work.sounds.some(({ name }) => name === 'break.wav'));
    await page.waitForFunction(() => !window.AudioEditor.state.busy);
    await page.keyboard.press('F3');
    await page.click('#btn-add-drums');
    await page.fill('#song-tempo', '165');
    await page.keyboard.press('Enter');
    await page.keyboard.press('F4');
    await page.click('#btn-chop');
    await now();
    assert.deepEqual([await page.inputValue('#chop-bars'), await page.textContent('#chop-tempo')], ['2', 'Played at 165 BPM']);
    await page.click('#btn-write-beat');
    assert.equal(await status(), 'Made 20 drums and wrote the beat in Pattern, 2 times. F3 shows it');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.WaveApp.isPlaying());
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !window.WaveApp.isPlaying());
    // And the one about the snare: the slice in the list, and its Tune.
    await page.click('#pad-list li:nth-child(13) .pick');
    await settled(); // the click lets go of the keyboard after a timeout: on GitHub's runner that came among the presses
    await page.locator('#set-pad-tune').focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
    await now();
    assert.deepEqual((await pads()).slice(10).filter(({ tune }) => tune !== 0).map(({ name, tune }) => [name, tune]), [['Slice 3', -5]]);
  });

  await t.test('no page reported an error', () => assert.deepEqual(errors, []));
});

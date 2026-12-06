'use strict';
// Edit's long changes, Length and Pitch, in the real app. They are worked out on the Worker (App.away in shell/job.js), so
// the page goes on drawing, the status line says how far they have got, and Cancel or Escape stops them with nothing
// changed. Their Preview goes the same way. (Wave review 2026-12-06, 3.4: a minute of Pitch froze the page for 5.7 s.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('../../../tests/helpers/app.js');

const SR = 44100;

test('Wave: Length and Pitch on the Worker', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');

  // A tone of `seconds` in `channels`, shown in Edit. window.__before is the sound as it was.
  const load = (seconds, channels) => page.evaluate(([n, sr, count]) => {
    const chs = Array.from({ length: count }, (_, c) => {
      const ch = new Float32Array(n);
      for (let i = 0; i < n; i++) ch[i] = Math.sin(i / (20 + c)) * 0.5;
      return ch;
    });
    window.AudioEditor.setDoc(chs, sr, 'tone.wav');
    window.__before = window.AudioEditor.state.doc;
  }, [Math.round(seconds * SR), SR, channels]);
  const now = () => page.evaluate(() => {
    const s = window.AudioEditor.state;
    return {
      same: s.doc === window.__before, length: s.doc.chs[0].length, steps: s.history.undo.length, busy: s.busy,
      playing: !!s.playing, status: document.getElementById('status').textContent, cancel: !document.getElementById('btn-stop-job').hidden,
    };
  });
  const idle = () => page.waitForFunction(() => !window.AudioEditor.state.busy);
  // The status line says how far it has got (it never did while the page stood still).
  const counting = (label) => page.waitForFunction((l) => document.getElementById('status').textContent.startsWith(l + ': ')
    && / %\. Press Cancel or Escape to stop\.$/.test(document.getElementById('status').textContent), label, { timeout: 5000 });
  // The frames the page draws from now on, until framesSeen().
  const countFrames = () => page.evaluate(() => {
    window.__frames = [];
    window.__counting = true;
    const tick = (time) => { if (!window.__counting) return; window.__frames.push(time); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const framesSeen = () => page.evaluate(() => {
    window.__counting = false;
    const f = window.__frames;
    return { count: f.length, gap: Math.max(...f.slice(1).map((time, i) => time - f[i])) };
  });

  await t.test('Pitch on a minute of stereo: the page goes on drawing, and Escape stops it with nothing changed', async () => {
    await load(60, 2);
    await page.fill('#pitch-semitones', '5');
    const before = await now();
    await countFrames();
    await page.click('#btn-pitch');
    await counting('Change pitch');
    assert.ok((await now()).cancel, 'Cancel is shown while it works');
    await page.waitForTimeout(800);
    const frames = await framesSeen();
    assert.ok(frames.count >= 10 && frames.gap < 300, 'the page went on drawing: ' + JSON.stringify(frames));
    await page.keyboard.press('Escape');
    await idle();
    const after = await now();
    assert.deepEqual([after.same, after.steps, after.cancel, after.status], [true, before.steps, false, 'Change pitch cancelled. Nothing was changed.']);
    assert.equal(await page.inputValue('#pitch-semitones'), '5', 'what was set stays, to try again');
  });

  await t.test('Cancel stops Length the same way', async () => {
    await load(60, 2);
    assert.ok(await page.isChecked('#len-keep-pitch'));
    await page.fill('#len-percent', '150');
    const before = await now();
    await page.click('#btn-length');
    await counting('Change length (pitch kept)');
    await page.click('#btn-stop-job');
    await idle();
    const after = await now();
    assert.deepEqual([after.same, after.steps, after.status], [true, before.steps, 'Change length (pitch kept) cancelled. Nothing was changed.']);
    assert.equal(await page.inputValue('#len-percent'), '150');
  });

  // The Worker runs the same functions of dsp.js as the page would: what it gives is the same to the sample.
  const madeHere = (name, extra) => page.evaluate(([fn, more]) => {
    const { chs, sr } = window.__before, made = window.AudioEditor.state.doc.chs;
    const args = fn === 'resample' ? [Math.max(1, Math.round(chs[0].length * more))] : [more, sr];
    const want = window.DSP[fn](chs, ...args);
    return want.length === made.length && want.every((ch, c) => ch.length === made[c].length && ch.every((v, i) => v === made[c][i]));
  }, [name, extra]);

  await t.test('applied, Pitch and Length make one undo step each, the same to the sample as dsp.js', async () => {
    await load(3, 1);
    const n = (await now()).length, steps = (await now()).steps;
    await page.fill('#pitch-semitones', '5');
    await page.click('#btn-pitch');
    await idle();
    let after = await now();
    assert.deepEqual([after.steps, after.length, after.status], [steps + 1, n, 'Change pitch done']);
    assert.equal(await page.inputValue('#pitch-semitones'), '0');
    assert.ok(await madeHere('pitchShift', 5), 'Pitch as dsp.js makes it');

    await load(3, 1);
    await page.uncheck('#len-keep-pitch');
    await page.fill('#len-percent', '50');
    await page.click('#btn-length');
    await idle();
    after = await now();
    assert.deepEqual([after.steps, after.length, after.status], [1, Math.round(n * 0.5), 'Change length (pitch follows) done']);
    assert.ok(await madeHere('resample', 0.5), 'Length (pitch follows) as dsp.js makes it');
    await page.check('#len-keep-pitch');
  });

  await t.test('Preview plays Pitch and Length without changing the sound, and Escape stops one that works', async () => {
    await load(20, 2);
    await page.fill('#pitch-semitones', '3');
    await page.click('#btn-pitch-preview');
    await page.waitForFunction(() => !!window.AudioEditor.state.playing);
    let after = await now();
    assert.deepEqual([after.same, after.steps, after.status], [true, 0, 'Preview: Change pitch (the first 15 seconds). Nothing is changed until you apply.']);
    await page.evaluate(() => window.WaveApp.stop());

    await page.fill('#len-percent', '200');
    await page.click('#btn-length-preview');
    await page.waitForFunction(() => !!window.AudioEditor.state.playing);
    after = await now();
    assert.deepEqual([after.same, after.steps, after.status], [true, 0, 'Preview: Change length (pitch kept) (the first 15 seconds). Nothing is changed until you apply.']);
    await page.evaluate(() => window.WaveApp.stop());
    assert.equal(await page.inputValue('#len-percent'), '200', 'a preview leaves what is set');

    await page.fill('#pitch-semitones', '7');
    await page.click('#btn-pitch-preview');
    await counting('Preview: Change pitch');
    await page.keyboard.press('Escape');
    await idle();
    after = await now();
    assert.deepEqual([after.same, after.steps, after.playing, after.status], [true, 0, false, 'Preview cancelled.']);
  });

  assert.deepEqual(errors, []);
});

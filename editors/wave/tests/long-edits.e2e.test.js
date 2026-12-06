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

  // A preview makes as much of what it plays as Apply would, so it is refused in the same way, before anything is made
  // (security review 2026-12-06-3: it was not). Here more than 16 seconds is too long; a preview plays the first 15.
  await t.test('Preview refuses what would be too long to hold, as Apply does, for the part it plays', async () => {
    await load(20, 2);
    await page.evaluate((most) => {
      window.__tooLarge = window.FX.tooLarge;
      window.FX.tooLarge = (samples) => samples > most;
    }, 16 * SR);
    const refused = 'That would make the sound too long to hold in memory.';
    try {
      for (const [box, value, button] of [['#pitch-semitones', '12', '#btn-pitch-preview'], ['#len-percent', '200', '#btn-length-preview'], ['#pitch-semitones', '12', '#btn-pitch'], ['#len-percent', '200', '#btn-length']]) {
        await page.fill(box, value);
        await page.click(button);
        const after = await now();
        assert.deepEqual([after.same, after.steps, after.busy, after.playing, after.status], [true, 0, false, false, refused], button);
      }
      // 105 percent of the whole sound is 21 seconds, and of what a preview plays 15.75.
      await page.fill('#len-percent', '105');
      await page.click('#btn-length');
      assert.equal((await now()).status, refused);
      await page.click('#btn-length-preview');
      await page.waitForFunction(() => !!window.AudioEditor.state.playing);
      assert.equal((await now()).status, 'Preview: Change length (pitch kept) (the first 15 seconds). Nothing is changed until you apply.');
      await page.evaluate(() => window.WaveApp.stop());
    } finally {
      await page.evaluate(() => { window.FX.tooLarge = window.__tooLarge; });
    }
  });

  // A Worker that cannot be started is no job that goes on: nothing is left waiting for a Cancel that would stop nothing,
  // and the rest of Wave is not held still (code review 2026-12-06-3).
  await t.test('when the Worker cannot be started, it says so, and nothing is left waiting', async () => {
    await load(3, 1);
    await page.evaluate(() => {
      window.__change = window.EngineHost.change;
      window.EngineHost.change = () => { throw new Error('no Worker here'); };
    });
    const left = () => page.evaluate(() => ({
      rendering: document.body.classList.contains('rendering'), working: window.WaveApp.isWorking(), held: document.getElementById('lane-area').inert,
    }));
    const free = { rendering: false, working: false, held: false };
    try {
      await page.fill('#pitch-semitones', '5');
      for (const [button, said] of [['#btn-pitch', 'Change pitch failed: no Worker here'], ['#btn-pitch-preview', 'Preview failed: no Worker here']]) {
        await page.click(button);
        await idle();
        const after = await now();
        assert.deepEqual([after.same, after.steps, after.cancel, after.playing, after.status, await left()], [true, 0, false, false, said, free], button);
      }
    } finally {
      await page.evaluate(() => { window.EngineHost.change = window.__change; });
    }
    await page.click('#btn-pitch');
    await idle();
    assert.equal((await now()).status, 'Change pitch done', 'and it can be tried again');
  });

  // On a selection, only it is changed, and it stays selected, as long as it is now.
  await t.test('on a selection, Pitch and Length change only it, and keep it selected', async () => {
    const s = Math.round(0.5 * SR), e = Math.round(1.5 * SR);
    const madeIn = (name, extra) => page.evaluate(([fn, more, from, to]) => {
      const { chs, sr } = window.__before, { state } = window.AudioEditor, made = state.doc.chs;
      const seg = window.DSP[fn](window.DSP.crop(chs, from, to), more, sr);
      const want = window.DSP.replaceRange(chs, from, to, seg);
      const same = want.length === made.length && want.every((ch, c) => ch.length === made[c].length && ch.every((v, i) => v === made[c][i]));
      return { same, sel: state.sel && [state.sel.s, state.sel.e], made: seg[0].length };
    }, [name, extra, s, e]);
    const select = () => page.evaluate(([from, to]) => window.AudioEditor.select(from, to), [s, e]);

    await load(3, 2);
    await select();
    await page.fill('#pitch-semitones', '-4');
    await page.click('#btn-pitch');
    await idle();
    let made = await madeIn('pitchShift', -4);
    assert.deepEqual([made.same, made.sel, (await now()).steps], [true, [s, e], 1]);

    await load(3, 2);
    await select();
    assert.ok(await page.isChecked('#len-keep-pitch'));
    await page.fill('#len-percent', '150');
    await page.click('#btn-length');
    await idle();
    made = await madeIn('stretch', 1.5);
    assert.deepEqual([made.same, made.sel, made.made > e - s], [true, [s, s + made.made], true]);
  });

  assert.deepEqual(errors, []);
});

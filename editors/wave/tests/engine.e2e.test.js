'use strict';
// The song engine in the real app: live on the audio thread, and Render in its Worker. All sound goes
// through a volume of 0.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('../../../tests/helpers/app.js');
const { bigSong } = require('./engine/songs.js');

test('the song engine in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  for (const file of ['files.js', 'score.js', 'host.js']) await page.addScriptTag({ url: `kajiba://app/editors/wave/src/engine/${file}` });
  await page.click('#wave', { position: { x: 5, y: 5 } }); // sound may only start after a click
  await page.evaluate(async () => {
    window.seen = [];
    window.live = new window.EngineHost.Live({ onAt: (at) => window.seen.push(at) });
    await window.live.open();
    window.live.volume.gain.value = 0;
  });

  await t.test('what is heard live is what Render gives, to the last bit', async () => {
    const seconds = 6;
    const result = await page.evaluate(async ([song, n]) => {
      const { live, EngineHost } = window;
      const heard = () => new Promise((resolve) => { live.onTap = resolve; live.send({ type: 'play', from: 0, loop: null, tap: n }); });
      const rendered = await EngineHost.render(song, {}, () => {}).done;
      live.setSong(song);
      live.setScore(song);
      // Not from a fresh start: it has been on for a while, and something has been played.
      live.noteOn(2, 1, 60, 1);
      await new Promise((r) => setTimeout(r, 300));
      const out = [];
      for (let turn = 0; turn < 2; turn++) {
        const tap = await heard();
        let differ = 0, most = 0;
        for (let i = 0; i < n; i++) {
          if (tap.left[i] !== rendered.left[i] || tap.right[i] !== rendered.right[i]) differ++;
          most = Math.max(most, Math.abs(tap.left[i]));
        }
        out.push({ differ, most });
      }
      live.stop();
      // The comparison can tell two songs apart: another seed is nearly never the same.
      const other = await EngineHost.render({ ...song, seed: song.seed + 1 }).done;
      let same = 0;
      for (let i = 0; i < n; i++) if (other.left[i] === rendered.left[i]) same++;
      return { out, same: same / n, rate: live.context.sampleRate, length: rendered.left.length };
    }, [bigSong(), seconds * 44100]);
    assert.ok(result.same < 0.1, 'another seed is the same in ' + result.same);
    assert.equal(result.rate, 44100);
    assert.ok(result.length > seconds * 44100);
    for (const { differ, most } of result.out) {
      assert.equal(differ, 0, 'samples that differ');
      assert.ok(most > 0.1, 'and it was not silence');
    }
  });

  await t.test('it says where it is and how loud each strip is', async () => {
    const seen = await page.evaluate(async () => {
      window.seen.length = 0;
      window.live.play(960, [960, 3840]);
      await new Promise((r) => setTimeout(r, 600));
      window.live.stop();
      return window.seen.filter((at) => at.playing).map((at) => ({ ...at, peaks: [...at.peaks] }));
    });
    assert.ok(seen.length > 5);
    for (let i = 1; i < seen.length; i++) {
      assert.ok(seen[i].tick > seen[i - 1].tick && seen[i].tick < 3840);
      // 120 beats a minute: 1920 ticks for each second.
      assert.ok(Math.abs((seen[i].tick - seen[i - 1].tick) / (seen[i].frame - seen[i - 1].frame) - 1920 / 44100) < 1e-6);
    }
    assert.equal(seen[0].peaks.length, 6 + 3);
    assert.ok(seen.some((at) => at.peaks.every((p) => p > 0)));
  });

  await t.test('Render says how far it has got, can be stopped, and says what went wrong', async () => {
    const result = await page.evaluate(async (song) => {
      const { EngineHost } = window, steps = [];
      await EngineHost.render(song, { end: 'loop' }, (p) => steps.push(p)).done;
      const stopped = EngineHost.render(song);
      stopped.stop();
      const name = await stopped.done.catch((err) => err.name);
      const wrong = await EngineHost.render({ ...song, tracks: [{ ...song.tracks[0], kind: 'kazoo' }] }).done.catch((err) => err.message);
      return { steps, name, wrong };
    }, bigSong());
    assert.ok(result.steps.length > 5 && result.steps.at(-1) > 0.9);
    assert.equal(result.name, 'AbortError');
    assert.equal(result.wrong, 'no such instrument: kazoo');
  });

  await page.evaluate(() => window.live.close());
  assert.deepEqual(errors, []);
});

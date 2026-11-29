'use strict';
// The song engine in the real app: live on the audio thread, and Render in its Worker. All sound goes
// through a volume of 0.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('../../../tests/helpers/app.js');
const { create } = require('../src/engine/effects.js');
const { openWave } = require('./engine/page.js');
const { bigSong, recordedSong, withCurves, song, track, strip } = require('./engine/songs.js');

const LATE = create('limiter', 44100).latency;

test('the song engine in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await openWave(page);
  await page.evaluate(async () => {
    window.seen = [];
    window.told = [];
    window.live = new window.EngineHost.Live({ onAt: (at) => window.seen.push(at), onError: (message) => window.told.push(message), onWarning: (message) => window.told.push(message) });
    await window.live.open();
    window.live.volume.gain.value = 0;
  });

  for (const [what, played] of [['', bigSong()], [', also with automation', withCurves(bigSong()).song]]) await t.test('what is heard live is what Render gives, to the last bit' + what, async () => {
    const seconds = 6;
    const result = await page.evaluate(async ([song, n, late]) => {
      const { live, EngineHost } = window;
      const heard = () => new Promise((resolve) => { live.onTap = resolve; live.play(0, null, {}, { tap: n }); });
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
        // Live is as late as the limiter holds it back; Render has cut that away.
        for (let i = 0; i + late < n; i++) {
          if (tap.left[i + late] !== rendered.left[i] || tap.right[i + late] !== rendered.right[i]) differ++;
          most = Math.max(most, Math.abs(rendered.left[i]));
        }
        out.push({ differ, most });
      }
      live.stop();
      // The comparison can tell two songs apart: another seed is nearly never the same.
      const other = await EngineHost.render({ ...song, seed: song.seed + 1 }).done;
      let same = 0;
      for (let i = 0; i < n; i++) if (other.left[i] === rendered.left[i]) same++;
      return { out, same: same / n, rate: live.context.sampleRate, length: rendered.left.length };
    }, [played, seconds * 44100, LATE]);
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
      return window.seen.filter((at) => at.playing).map((at) => ({ ...at, peaks: [...at.peaks], sides: [...at.sides] }));
    });
    assert.ok(seen.length > 5);
    for (let i = 1; i < seen.length; i++) {
      assert.ok(seen[i].tick > seen[i - 1].tick && seen[i].tick < 3840);
      // 120 beats a minute: 1920 ticks for each second.
      assert.ok(Math.abs((seen[i].tick - seen[i - 1].tick) / (seen[i].frame - seen[i - 1].frame) - 1920 / 44100) < 1e-6);
    }
    assert.equal(seen[0].peaks.length, 6 + 3);
    assert.equal(seen[0].sides.length, 2 * (6 + 3));
    // The two sides of each strip: the louder one is its peak. Master's are after the limiter.
    for (const { peaks, sides } of seen) for (let i = 0; i < 8; i++) assert.equal(Math.max(sides[2 * i], sides[2 * i + 1]), peaks[i]);
    assert.ok(seen.some(({ sides }) => Math.abs(sides[0] - sides[1]) > 0.001), 'the first track is panned');
    assert.ok(seen.every(({ sides }) => Math.max(sides[16], sides[17]) < 0.9), 'the limiter keeps it under -1 dB');
    assert.ok(seen.some((at) => at.peaks.every((p) => p > 0)));
  });

  await t.test('nothing above full scale reaches the volume, whatever the song says', async () => {
    const loud = { mix: { volume: 12 } };
    const s = song([1, 2, 3, 4].map((id) => track(id, loud)), Object.fromEntries([1, 2, 3, 4].map((id) => [id, [[0, 4, 57], [0, 4, 69]]])),
      { master: { ...strip({ mix: { volume: 12 } }), limiter: { on: false, ceiling: 0 } } });
    const most = await page.evaluate(async (loudSong) => {
      const { live } = window;
      live.setSong(loudSong);
      live.setScore(loudSong);
      const tap = await new Promise((resolve) => { live.onTap = resolve; live.send({ type: 'play', from: 0, loop: null, tap: 22050 }); });
      live.silence();
      return [Math.max(...tap.left), Math.min(...tap.left)];
    }, s);
    assert.deepEqual(most, [1, -1]);
  });

  await t.test('a song it cannot play is said, and the one before goes on', async () => {
    const result = await page.evaluate(async (good) => {
      const { live, told } = window;
      live.setSong(good);
      live.setScore(good);
      live.play();
      live.setSong({ ...good, tracks: [{ id: 1, kind: 'kazoo' }] });
      await new Promise((r) => setTimeout(r, 300));
      const [at] = window.seen.slice(-1);
      live.silence();
      await new Promise((r) => setTimeout(r, 200));
      window.seen.length = 0;
      await new Promise((r) => setTimeout(r, 200));
      return { told: told.slice(), playing: at.playing, peaks: [...at.peaks], failures: at.failures, after: window.seen.map((one) => Math.max(...one.peaks)) };
    }, bigSong());
    assert.deepEqual(result.told, ['no such instrument: kazoo']);
    assert.equal(result.playing, true);
    assert.equal(result.peaks.length, 9);
    assert.ok(Math.max(...result.peaks) > 0 && result.failures === 0);
    assert.ok(result.after.length > 3 && result.after.every((p) => p === 0), 'and silence is silent');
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

  await t.test('also with recorded sounds and drums, which are made ready without stopping the page', async () => {
    const { song: played, sounds } = recordedSong();
    const result = await page.evaluate(async ([s, list, n, late]) => {
      const { live, EngineHost } = window;
      const docs = list.map(({ id, sr, chs }) => ({ id, doc: { sr, chs: chs.map((x) => Float32Array.from(Object.values(x))) } }));
      const rendered = await EngineHost.render(s, { sounds: docs.map(({ id, doc }) => ({ id, ...doc })) }, () => {}).done;
      live.setSong(s);
      live.setScore(s);
      await live.setSounds(docs);
      const tap = await new Promise((resolve) => { live.onTap = resolve; live.play(0, null, {}, { tap: n }); });
      live.stop();
      let differ = 0, most = 0;
      for (let i = 0; i + late < n; i++) {
        if (tap.left[i + late] !== rendered.left[i] || tap.right[i + late] !== rendered.right[i]) differ++;
        most = Math.max(most, Math.abs(rendered.left[i]));
      }
      const kept = docs.every(({ doc }) => doc.chs.every((x) => x.length > 0)); // the page's own are copied, not taken
      // A long sound, a minute in stereo: the page goes on meanwhile.
      const long = { sr: 44100, chs: [0, 1].map(() => new Float32Array(44100 * 60)) };
      let longest = 0, last = performance.now(), going = true;
      const look = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (going) setTimeout(look, 5); };
      look();
      await live.setSounds([...docs, { id: 9, doc: long }]);
      going = false;
      const had = [...live.given.keys()];
      // Taken away again, and changed while it is made ready: only the last one counts.
      const first = live.setSounds([{ id: 5, doc: docs[1].doc }]), again = live.setSounds([{ id: 5, doc: docs[1].doc }]);
      const order = [];
      first.then(() => order.push('first'));
      await again; // it waits for what the first call began with
      const waited = order.join();
      await Promise.all([live.setSounds([{ id: 5, doc: long }]), live.setSounds([])]);
      // Sounds that there is no room for are said once, and again only after there has been room.
      window.told.length = 0;
      const huge = { sr: 44100, chs: [0, 1].map(() => new Float32Array(44100 * 60 * 15)) };
      for (let k = 0; k < 3; k++) await live.setSounds([{ id: 11, doc: huge }]);
      await live.setSounds([]);
      await live.setSounds([{ id: 11, doc: huge }]);
      const noRoom = window.told.length;
      await live.setSounds([]);
      return { differ, most, kept, longest, had, waited, noRoom, left: live.given.size };
    }, [played, sounds, 2 * 44100, LATE]);
    assert.equal(result.differ, 0, 'samples that differ');
    assert.ok(result.most > 0.1 && result.kept);
    assert.deepEqual([result.had, result.waited, result.left], [[5, 6, 9], 'first', 0]);
    assert.equal(result.noRoom, 2);
    assert.ok(result.longest < 400, 'the page stood still for ' + result.longest + ' ms');
  });

  await t.test('Render refuses what is too large before anything is copied, and sends no more channels than are used', async () => {
    const result = await page.evaluate(async (s) => {
      const { post } = { post: Worker.prototype.postMessage }, sent = [];
      Worker.prototype.postMessage = function (message, ...rest) { sent.push(message); return post.call(this, message, ...rest); };
      const { EngineHost } = window, chs = Array.from({ length: 8 }, () => new Float32Array(1000));
      try {
        await EngineHost.render(s, { sounds: [{ id: 5, sr: 44100, chs }] }).done;
        const channels = sent[0].options.sounds[0].chs.length;
        sent.length = 0;
        const huge = Array.from({ length: 2 }, () => new Float32Array(44100 * 60 * 15));
        const refused = await EngineHost.render(s, { sounds: [{ id: 5, sr: 44100, chs: huge }] }).done.then(() => 'rendered', (err) => err.message);
        return { channels, refused, sent: sent.length };
      } finally {
        Worker.prototype.postMessage = post;
      }
    }, recordedSong().song);
    assert.match(result.refused, /too long to be played together/);
    assert.deepEqual([result.channels, result.sent], [2, 0]);
  });

  await t.test('it can be closed and opened again, also while it opens', async () => {
    const state = await page.evaluate(async () => {
      const { live } = window;
      await live.close();
      live.play(); // nothing to send it to
      const first = live.open().catch((err) => err.name);
      await live.close();
      await live.open();
      live.volume.gain.value = 0;
      return [await first, live.context.state];
    });
    assert.deepEqual(state, ['AbortError', 'running']);
  });

  await page.evaluate(() => window.live.close());
  assert.deepEqual(errors, []);
});

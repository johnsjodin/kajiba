'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/loudness.js');

const sine = (sr, seconds, f, a) => Float32Array.from({ length: Math.round(sr * seconds) }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / sr));
const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got}, not ${want}`);

// What FFmpeg's ebur128 filter (FFmpeg 7, in out/Kajiba/resources/ffmpeg) said of the same signals as 16-bit WAVs,
// 2026-12-06. It prints one decimal, so 0.06 is its rounding and no more. 28 signals at four rates were compared then,
// noise and a gated sound among them, the worst 0.05 apart (the script is in the session log, docs/session-log/2026-12-06-3.md).
const FFMPEG = [
  // [rate, frequency, amplitude, channels, LUFS]
  [44100, 1000, 0.1, 2, -20.0],
  [44100, 1000, 0.1, 1, -23.0],
  [48000, 60, 0.5, 2, -9.6],
  [48000, 8000, 0.25, 1, -11.7],
  [22050, 8000, 0.25, 1, -11.7],
  [96000, 60, 0.5, 2, -9.6],
];

test('the loudness of tones is what FFmpeg\'s ebur128 measures, at any rate', () => {
  for (const [sr, f, a, count, want] of FFMPEG) {
    const ch = sine(sr, 5, f, a);
    near(L.integrated(new Array(count).fill(ch), sr), want, 0.06, `${f} Hz at ${sr}, ${count} channel(s)`);
  }
});

test('the K-weighting at 48 kHz is the standard\'s own table', () => {
  const { shelf, highPass } = L.kWeighting(48000);
  // ITU-R BS.1770-4, tables 1 and 2.
  const want = [[shelf, [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]], [highPass, [1, -2, 1, -1.99004745483398, 0.99007225036621]]];
  for (const [got, table] of want) ['b0', 'b1', 'b2', 'a1', 'a2'].forEach((k, i) => near(got[k], table[i], 1e-8, k));
});

// (The three blocks that lie across the tone's end count, as the standard says: for a tone of 3 s that is 0.2 LU, of 20 s 0.03.)
test('pauses and quiet parts do not make a sound quieter, and louder is as much louder', () => {
  const sr = 44100, tone = sine(sr, 20, 440, 0.3), level = L.integrated([tone], sr);
  const withPause = new Float32Array(tone.length + 5 * sr);
  withPause.set(tone);
  near(L.integrated([withPause], sr), level, 0.05, 'five seconds of silence after it');
  const quiet = Float32Array.from(withPause, (x, i) => (i < tone.length ? x : 0.003 * Math.sin(i / 7)));
  near(L.integrated([quiet], sr), level, 0.05, 'and a quiet hum instead');
  near(L.integrated([Float32Array.from(tone, (x) => x * 2)], sr), level + 6.02, 0.01, 'twice as strong');
  near(L.integrated([tone, tone], sr), level + 3.01, 0.01, 'in both channels');
});

test('a sound shorter than a block has a loudness too, and silence has none', () => {
  const sr = 44100, click = sine(sr, 0.05, 1000, 0.5);
  const level = L.integrated([click], sr);
  assert.ok(Number.isFinite(level) && level > -12 && level < -8, String(level));
  near(L.integrated([sine(sr, 1, 1000, 0.5)], sr), level, 0.2, 'about what a long one of the same tone is');
  assert.equal(L.integrated([new Float32Array(sr)], sr), L.SILENT);
  assert.equal(L.integrated([Float32Array.from({ length: sr }, () => 1e-5)], sr), L.SILENT, 'below -70 is nothing');
  assert.equal(L.integrated([], sr), L.SILENT);
  assert.equal(L.integrated([new Float32Array(0)], sr), L.SILENT);
});

// The K-weighting's shelf at 1.7 kHz needs room under half the rate: under 3364 Hz the filter does not hold (3300 Hz
// read as silent, or as +2393 LUFS, and Normalize then made the sound silent; security review 2026-12-06). Measured
// against the same tone at 48 kHz: 0.22 dB apart at 8000 Hz, 0.30 at 6000, 0.56 at 3400 (scratch lufs-low-rate.js).
test('a sound under 8000 Hz has no loudness, and Normalize to LUFS says why', () => {
  const at = (sr) => L.integrated([sine(sr, 5, 440, 0.5)], sr);
  near(at(8000), at(48000), 0.25, 'at 8000 Hz');
  const tone = sine(8000, 5, 440, 0.5);
  for (const sr of [7999, 6000, 3300, 3000, 0, NaN]) assert.equal(L.integrated([tone], sr), null, sr + ' Hz');
  assert.equal(L.say(null), 'not measured');
  assert.equal(L.normalizing([tone], 3300, -23, 'lufs').why, 'how loud it sounds is not measured under 8000 Hz, and this sound is 3300 Hz. Normalize it in dB peak instead');
  near(20 * Math.log10(L.peakOf([tone]) * L.normalizing([tone], 3300, -1, 'peak').factor), -1, 1e-9, 'a peak is a peak at any rate');
});

// The page measures a long sound a piece at a time between frames (edit/controls.js).
test('measured a piece at a time, the loudness is the same to the last bit', () => {
  const sr = 44100, tone = sine(sr, 3, 440, 0.3), withPause = new Float32Array(5 * sr);
  withPause.set(tone);
  for (const chs of [[withPause, withPause.map((x) => x / 2)], [sine(sr, 0.05, 1000, 0.5)], [new Float32Array(sr)], [new Float32Array(0)]]) {
    const whole = L.integrated(chs, sr), n = chs[0].length;
    for (const count of [1, 999, 4410, 44100, Infinity]) {
      const work = L.measuring(chs, sr);
      let steps = 1;
      while (!work.step(count)) steps++;
      assert.equal(work.result(), whole, n + ' samples in pieces of ' + count);
      assert.equal(steps, Math.max(1, Math.ceil(n / count)), 'in so many steps');
    }
  }
  const low = L.measuring([tone], 4000);
  assert.deepEqual([low.step(1), low.result()], [true, null], 'under 8000 Hz at once');
});

test('a sample that is not a number is silence, and nothing is changed', () => {
  const sr = 44100, tone = sine(sr, 2, 440, 0.3), copy = tone.slice();
  const level = L.integrated([tone], sr);
  assert.deepEqual(tone, copy);
  const broken = tone.slice();
  broken[100] = NaN;
  broken[200] = Infinity;
  assert.ok(Number.isFinite(L.integrated([broken], sr)));
  near(L.integrated([broken], sr), level, 0.01, 'two samples less');
});

test('the factor to a target, and how a loudness is said', () => {
  near(L.factorTo(-20, -14), 2, 0.01, '6 dB up');
  near(L.factorTo(-3, -9), 0.5, 0.01, '6 dB down');
  assert.equal(L.factorTo(L.SILENT, -14), null);
  assert.equal(L.say(-18.26), '-18.3 LUFS');
  assert.equal(L.say(-9), '-9.0 LUFS');
  assert.equal(L.say(L.SILENT), 'silent');
});

test('Normalize: to a peak, or to a loudness when that does not clip, and never on silence', () => {
  const sr = 44100, tone = sine(sr, 5, 1000, 0.1);
  const dB = (x) => 20 * Math.log10(x);
  // dB peak: the loudest sample, wherever it is, and also above full level (a render without a limiter is).
  near(dB(L.peakOf([tone]) * L.normalizing([tone], sr, -1, 'peak').factor), -1, 1e-9, '-1 dB peak');
  near(dB(2 * L.normalizing([Float32Array.of(0, -2, 0.5)], sr, -6, 'peak').factor), -6, 1e-9, 'a negative peak over full level');
  // LUFS: a tone at -23 LUFS (mono 0.1 at 1 kHz) is brought to -14, which is 9 dB louder.
  const { factor } = L.normalizing([tone], sr, -14, 'lufs');
  near(dB(factor), 9, 0.06, 'to -14 LUFS');
  near(L.integrated([tone.map((x) => x * factor)], sr), -14, 0.01, 'measured after');
  // -1 LUFS would put the tone's peak 2 dB or so over full level: refused, and it says by how much, and the highest target
  // in tenths that fits, which does, where a tenth more does not.
  const loud = L.normalizing([tone], sr, -1, 'lufs');
  assert.equal(loud.factor, undefined);
  const [, fits] = /^-1 LUFS would clip by \d+\.\d\d dB\. (-\d+\.\d) LUFS or lower fits$/.exec(loud.why) || [];
  assert.ok(fits, loud.why);
  assert.ok(L.normalizing([tone], sr, Number(fits), 'lufs').factor > 0, fits + ' fits');
  assert.ok(L.normalizing([tone], sr, Number(fits) + 0.1, 'lufs').why, 'a tenth more does not');
  // Silence, a sound under the gate, and samples that are not numbers.
  for (const chs of [[new Float32Array(sr)], [Float32Array.of(NaN, Infinity, -Infinity)]]) assert.match(L.normalizing(chs, sr, -1, 'peak').why, /silence/);
  assert.match(L.normalizing([sine(sr, 2, 1000, 0.0001)], sr, -23, 'lufs').why, /too quiet/);
  assert.equal(L.peakOf([Float32Array.of(0.25, NaN, -0.75), Float32Array.of(0.5)]), 0.75);
});

// Against one plain pass over the same samples (peakOf), not against the clock, so that a busy computer (the whole suite
// at once) does not make it red: measured about 4 times one pass (2026-12-06, 360 ms for ten minutes alone). Filtering
// each block of its own again, or going over all blocks for each, would be 16 times or more. The best of three runs of each.
test('ten minutes of stereo are measured in a few plain passes over them', () => {
  const sr = 44100, ch = Float32Array.from({ length: 600 * sr }, (_, i) => ((i * 7919) % 2000) / 1000 - 1);
  const best = (f) => Math.min(...[0, 1, 2].map(() => { const t0 = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t0); }));
  const ratio = best(() => L.integrated([ch, ch], sr)) / best(() => L.peakOf([ch, ch]));
  assert.ok(ratio < 10, ratio.toFixed(2) + ' passes');
});

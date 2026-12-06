// How loud a sound sounds, as the ear hears it: integrated loudness in LUFS (ITU-R BS.1770-4, as EBU R 128 and game
// audio guidelines use it), and what Normalize does with a target in LUFS or in dB of peak. No browser APIs, so the same
// file runs in the page (classic script) and in node tests. Functions never change their input.
//
// The ear is less sure of the deepest and brightest sounds, so each channel goes through the K-weighting first (a shelf
// that lifts what is above about 1.5 kHz by 4 dB, and a high pass at 38 Hz), worked out for any sample rate the way
// libebur128 does it. The mean square is then taken in blocks of 400 ms that start every 100 ms. Blocks quieter than
// -70 LUFS do not count, and nor do those more than 10 LU below the loudness of the rest: pauses and a long fade do not
// make a sound quieter. A sound shorter than one block is measured as one block of its own length, so that a click or a
// footstep has a loudness too (the standard gives none). Checked against FFmpeg's ebur128 (tests/loudness.test.js).
// A sound under LOWEST_RATE has none: the shelf needs room under half the rate.
(function (root) {
  'use strict';

  const SILENT = -Infinity;
  // Under 3364 Hz the shelf at 1.7 kHz is above half the rate and the filter does not hold. At 8000 Hz (the lowest rate
  // in common use) a tone reads 0.22 dB from the same tone at 48 kHz, at 6000 Hz 0.30 and at 3400 Hz 0.56 (2026-12-06).
  const LOWEST_RATE = 8000;
  const BLOCK = 0.4, HOP = 0.1; // seconds
  const ABSOLUTE = -70, RELATIVE = -10; // LUFS, and LU below the ungated loudness
  const OFFSET = -0.691; // so that a 997 Hz sine at full level in one channel of the two is -3.01 LUFS

  // The K-weighting's two filters at `sr`, as biquads { b0, b1, b2, a1, a2 } (libebur128's way, the standard's numbers at 48 kHz).
  function kWeighting(sr) {
    let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    let K = Math.tan((Math.PI * f0) / sr);
    const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const shelf = {
      b0: (Vh + (Vb * K) / Q + K * K) / a0, b1: (2 * (K * K - Vh)) / a0, b2: (Vh - (Vb * K) / Q + K * K) / a0,
      a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0,
    };
    f0 = 38.13547087602444;
    Q = 0.5003270373238773;
    K = Math.tan((Math.PI * f0) / sr);
    a0 = 1 + K / Q + K * K;
    const highPass = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
    return { shelf, highPass };
  }

  // How much each channel counts: 5.1 (L, R, C, LFE, Ls, Rs) as the standard says, the LFE not at all; any other layout
  // (mono, stereo) evenly.
  const weightsOf = (count) => (count === 6 ? [1, 1, 1, 0, 1.41, 1.41] : new Array(count).fill(1));

  // K-weights the samples [from, to) of a channel, and puts the sum of their squares in each stretch of `hop` samples
  // from the start in `f.sums` (the last stretch may be shorter). The filter's state stays in `f`, so that the next
  // piece goes on where this one ended.
  function weighOn(ch, f, from, to, k, hop) {
    const { shelf: s, highPass: h } = k, last = ch.length - 1;
    let { x1, x2, y1, y2, z1, z2, sum } = f;
    for (let i = from; i < to; i++) {
      const x = Number.isFinite(ch[i]) ? ch[i] : 0; // a sample that is not a number counts as silence
      const y = s.b0 * x + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2;
      const z = h.b0 * y + h.b1 * y1 + h.b2 * y2 - h.a1 * z1 - h.a2 * z2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z;
      sum += z * z;
      if ((i + 1) % hop === 0 || i === last) {
        f.sums[Math.floor(i / hop)] = sum;
        sum = 0;
      }
    }
    Object.assign(f, { x1, x2, y1, y2, z1, z2, sum });
  }

  const lufsOf = (power) => (power > 0 ? OFFSET + 10 * Math.log10(power) : SILENT);

  // The integrated loudness of channels at `sr`, in LUFS: SILENT when there is nothing to hear, and null under
  // LOWEST_RATE.
  function integrated(chs, sr) {
    const work = measuring(chs, sr);
    work.step(Infinity);
    return work.result();
  }

  // The same measured a piece at a time, so that a page can measure a long sound between its frames: step(count) goes
  // through up to `count` more samples of each channel and says whether that was all of them. result() is then what
  // integrated() gives.
  function measuring(chs, sr) {
    const n = chs.length ? chs[0].length : 0;
    const answer = (value) => ({ step: () => true, result: () => value });
    if (!(sr >= LOWEST_RATE)) return answer(null);
    if (!n) return answer(SILENT);
    const hop = Math.max(1, Math.round(HOP * sr)), k = kWeighting(sr);
    const filters = chs.map(() => ({ x1: 0, x2: 0, y1: 0, y2: 0, z1: 0, z2: 0, sum: 0, sums: new Float64Array(Math.ceil(n / hop)) }));
    let at = 0;
    return {
      step(count) {
        const to = Math.min(n, at + Math.max(1, Math.floor(count)));
        chs.forEach((ch, c) => weighOn(ch, filters[c], at, to, k, hop));
        at = to;
        return at >= n;
      },
      result: () => (at >= n ? gated(filters.map((f) => f.sums), n, hop) : undefined),
    };
  }

  // The loudness of channels of n samples from the sums of their K-weighted squares in each hop: in blocks, gated.
  function gated(squares, n, hop) {
    const per = Math.round(BLOCK / HOP), weights = weightsOf(squares.length);
    const blocks = [];
    if (n < per * hop) {
      blocks.push(squares.reduce((sum, sq, c) => sum + (weights[c] * sq.reduce((a, b) => a + b, 0)) / n, 0));
    } else {
      for (let j = 0; (j + per) * hop <= n; j++) {
        let power = 0;
        for (let c = 0; c < squares.length; c++) {
          let sq = 0;
          for (let k = j; k < j + per; k++) sq += squares[c][k];
          power += (weights[c] * sq) / (per * hop);
        }
        blocks.push(power);
      }
    }
    const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    const loud = blocks.filter((p) => lufsOf(p) > ABSOLUTE);
    if (!loud.length) return SILENT;
    const gate = lufsOf(mean(loud)) + RELATIVE;
    return lufsOf(mean(loud.filter((p) => lufsOf(p) > gate)));
  }

  // The factor that brings a sound from `now` to `target` (both in dB, of LUFS or of peak); null when it is silent.
  const factorTo = (now, target) => (Number.isFinite(now) ? Math.pow(10, (target - now) / 20) : null);

  // A loudness as the readout and the status line say it: -18.3 LUFS, silent, or not measured at the sound's rate (the
  // readout's hover text says why; UX review 2026-12-06-4, L3).
  const say = (lufs) => (lufs === null ? 'not measured' : Number.isFinite(lufs) ? (Math.round(lufs * 10) / 10).toFixed(1) + ' LUFS' : 'silent');

  // The loudest sample of channels, as a level (1 is full). What is not a finite number counts as silence.
  function peakOf(chs) {
    let peak = 0;
    for (const ch of chs) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak && a < Infinity) peak = a; }
    return peak;
  }

  // What Normalize does to channels: the factor that puts them at `target` dB, of their loudest sample (unit 'peak')
  // or of how loud they sound ('lufs'), or why it cannot (`why`): there is nothing to hear, the rate is too low to
  // measure, or at that loudness the loudest sample would go over full level and clip (an export is 16 bits).
  function normalizing(chs, sr, target, unit) {
    const peak = peakOf(chs);
    if (!peak) return { why: 'there is nothing but silence here' };
    if (unit !== 'lufs') return { factor: Math.pow(10, target / 20) / peak };
    const lufs = integrated(chs, sr);
    // A refusal says what does work (UX review 2026-12-06-4, L2).
    if (lufs === null) return { why: 'how loud it sounds is not measured under ' + LOWEST_RATE + ' Hz, and this sound is ' + sr + ' Hz. Normalize it in dB peak instead' };
    const factor = factorTo(lufs, target);
    if (factor === null) return { why: 'it is too quiet here to tell how loud it sounds' };
    const over = 20 * Math.log10(peak * factor);
    // The highest target in tenths that does not clip.
    if (over > 0) return { why: target + ' LUFS would clip by ' + over.toFixed(2) + ' dB. ' + (Math.floor((target - over) * 10) / 10).toFixed(1) + ' LUFS or lower fits' };
    return { factor };
  }

  const api = { SILENT, LOWEST_RATE, kWeighting, integrated, measuring, factorTo, say, peakOf, normalizing };
  root.WaveLoudness = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

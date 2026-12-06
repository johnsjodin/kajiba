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
(function (root) {
  'use strict';

  const SILENT = -Infinity;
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

  // The sum of the K-weighted squares of a channel in each stretch of `hop` samples, from the start: the last one may be
  // shorter.
  function squaresOf(ch, sr, hop) {
    const { shelf: s, highPass: h } = kWeighting(sr);
    const sums = new Float64Array(Math.ceil(ch.length / hop));
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0, sum = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = Number.isFinite(ch[i]) ? ch[i] : 0; // a sample that is not a number counts as silence
      const y = s.b0 * x + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2;
      const z = h.b0 * y + h.b1 * y1 + h.b2 * y2 - h.a1 * z1 - h.a2 * z2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z;
      sum += z * z;
      if ((i + 1) % hop === 0 || i === ch.length - 1) {
        sums[Math.floor(i / hop)] = sum;
        sum = 0;
      }
    }
    return sums;
  }

  const lufsOf = (power) => (power > 0 ? OFFSET + 10 * Math.log10(power) : SILENT);

  // The integrated loudness of channels at `sr`, in LUFS: SILENT when there is nothing to hear.
  function integrated(chs, sr) {
    const n = chs.length ? chs[0].length : 0;
    if (!n || !(sr > 0)) return SILENT;
    const hop = Math.max(1, Math.round(HOP * sr)), per = Math.round(BLOCK / HOP), weights = weightsOf(chs.length);
    const squares = chs.map((ch) => squaresOf(ch, sr, hop));
    const blocks = [];
    if (n < per * hop) {
      blocks.push(squares.reduce((sum, sq, c) => sum + (weights[c] * sq.reduce((a, b) => a + b, 0)) / n, 0));
    } else {
      for (let j = 0; (j + per) * hop <= n; j++) {
        let power = 0;
        for (let c = 0; c < chs.length; c++) {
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

  // A loudness as the readout and the status line say it: -18.3 LUFS, or silent.
  const say = (lufs) => (Number.isFinite(lufs) ? (Math.round(lufs * 10) / 10).toFixed(1) + ' LUFS' : 'silent');

  // The loudest sample of channels, as a level (1 is full). What is not a finite number counts as silence.
  function peakOf(chs) {
    let peak = 0;
    for (const ch of chs) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak && a < Infinity) peak = a; }
    return peak;
  }

  // What Normalize does to channels: the factor that puts them at `target` dB, of their loudest sample (unit 'peak')
  // or of how loud they sound ('lufs'), or why it cannot (`why`): there is nothing to hear, or at that loudness the
  // loudest sample would go over full level and clip (an export is 16 bits).
  function normalizing(chs, sr, target, unit) {
    const peak = peakOf(chs);
    if (!peak) return { why: 'there is nothing but silence here' };
    if (unit !== 'lufs') return { factor: Math.pow(10, target / 20) / peak };
    const factor = factorTo(integrated(chs, sr), target);
    if (factor === null) return { why: 'it is too quiet here to tell how loud it sounds' };
    const over = 20 * Math.log10(peak * factor);
    if (over > 0) return { why: 'at ' + target + ' LUFS its loudest sample would be ' + over.toFixed(2) + ' dB over full level and clip. Choose a quieter target' };
    return { factor };
  }

  const api = { SILENT, kWeighting, integrated, factorTo, say, peakOf, normalizing };
  root.WaveLoudness = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

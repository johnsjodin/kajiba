// Pure signal processing on arrays of Float32Array channels. No browser APIs,
// so the same file runs in the page (classic script) and in node tests.
(function (root) {
  'use strict';

  const empty = (chs) => chs.map(() => new Float32Array(0));

  // Replace samples [s, e) in every channel with the matching segment.
  function replaceRange(chs, s, e, segs) {
    return chs.map((ch, c) => {
      const seg = segs[c];
      const out = new Float32Array(ch.length - (e - s) + seg.length);
      out.set(ch.subarray(0, s), 0);
      out.set(seg, s);
      out.set(ch.subarray(e), s + seg.length);
      return out;
    });
  }

  const deleteRange = (chs, s, e) => replaceRange(chs, s, e, empty(chs));
  const crop = (chs, s, e) => chs.map((ch) => ch.slice(s, e));

  // Run fn on the segment [s, e) and splice its result back in.
  function mapRange(chs, s, e, fn) {
    return replaceRange(chs, s, e, fn(crop(chs, s, e)));
  }

  const reverse = (chs) => chs.map((ch) => ch.slice().reverse());

  function gain(chs, factor) {
    return chs.map((ch) => {
      const out = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) out[i] = ch[i] * factor;
      return out;
    });
  }

  function fade(chs, fadeIn) {
    return chs.map((ch) => {
      const n = ch.length;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) : 1;
        out[i] = ch[i] * (fadeIn ? t : 1 - t);
      }
      return out;
    });
  }

  function peak(chs) {
    let p = 0;
    for (const ch of chs) {
      for (let i = 0; i < ch.length; i++) {
        const a = ch[i] < 0 ? -ch[i] : ch[i];
        if (a > p) p = a;
      }
    }
    return p;
  }

  // Windowed-sinc resampling of one channel to outLen samples. Changes length
  // and pitch together (like changing tape speed). Low-passes when shortening.
  function resampleChannel(x, outLen) {
    const n = x.length;
    const out = new Float32Array(Math.max(0, outLen));
    if (!n || outLen <= 0) return out;
    const step = n / outLen;
    const fc = Math.min(1, 1 / step);
    const half = 8 / fc;
    for (let j = 0; j < outLen; j++) {
      const t = j * step;
      const i0 = Math.max(0, Math.ceil(t - half));
      const i1 = Math.min(n - 1, Math.floor(t + half));
      let acc = 0;
      let wsum = 0;
      for (let i = i0; i <= i1; i++) {
        const d = i - t;
        const a = Math.PI * d * fc;
        const sinc = a === 0 ? 1 : Math.sin(a) / a;
        const k = sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / half));
        acc += k * x[i];
        wsum += k;
      }
      out[j] = Math.abs(wsum) > 1e-6 ? acc / wsum : 0;
    }
    return out;
  }

  const resample = (chs, outLen) => chs.map((ch) => resampleChannel(ch, outLen));

  // WSOLA time stretch: changes length by `factor`, keeps pitch. Frame offsets
  // are chosen on the mono mix and shared by all channels to keep stereo phase.
  function stretch(chs, factor, sampleRate) {
    const n = chs[0].length;
    if (!n) return empty(chs);
    const outLen = Math.max(1, Math.round(n * factor));
    const hs = Math.max(16, Math.round(sampleRate * 0.02));
    const N = hs * 2;
    const delta = Math.max(8, Math.round(sampleRate * 0.01));
    const pad = hs + delta;
    const plen = n + pad + N + delta + hs;

    const padded = chs.map((ch) => {
      const p = new Float32Array(plen);
      p.set(ch, pad);
      return p;
    });
    const mono = new Float32Array(plen);
    for (const p of padded) for (let i = 0; i < plen; i++) mono[i] += p[i] / chs.length;

    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

    const frames = Math.ceil(outLen / hs) + 1;
    const acc = chs.map(() => new Float32Array(frames * hs + N));
    const wacc = new Float32Array(frames * hs + N);
    const maxStart = plen - N;

    // Above 48 kHz the search looks at every stride-th sample, so that it costs
    // the same per second at any rate (it grew with the square of the rate:
    // ten seconds at 768 kHz took minutes), and then sharpens the best place
    // sample by sample. At 48 kHz and below the stride is 1.
    const stride = Math.max(1, Math.floor(sampleRate / 48000));
    const corr = (target, cand) => {
      let dot = 0;
      let en = 0;
      for (let i = 0; i < hs; i += 2 * stride) {
        const v = mono[cand + i];
        dot += mono[target + i] * v;
        en += v * v;
      }
      return dot / Math.sqrt(en + 1e-9);
    };

    let prev = -1;
    for (let k = 0; k < frames; k++) {
      // Frame k is centred on output sample k*hs, so on input sample k*hs/factor.
      const ideal = Math.min(maxStart, Math.max(0, Math.round((k * hs) / factor) - hs + pad));
      let start = ideal;
      if (prev >= 0) {
        // Pick the candidate that best continues the previous frame.
        const target = Math.min(prev + hs, maxStart);
        let best = corr(target, ideal) + 1e-9;
        const lo = Math.max(0, ideal - delta);
        const hi = Math.min(maxStart, ideal + delta);
        for (let cand = lo; cand <= hi; cand += stride) {
          const c = corr(target, cand);
          if (c > best) {
            best = c;
            start = cand;
          }
        }
        const centre = start;
        for (let cand = Math.max(lo, centre - stride + 1); cand < Math.min(hi + 1, centre + stride); cand++) {
          if (cand === centre) continue;
          const c = corr(target, cand);
          if (c > best) {
            best = c;
            start = cand;
          }
        }
      }
      const o = k * hs;
      for (let c = 0; c < chs.length; c++) {
        const src = padded[c];
        const dst = acc[c];
        for (let i = 0; i < N; i++) dst[o + i] += src[start + i] * win[i];
      }
      for (let i = 0; i < N; i++) wacc[o + i] += win[i];
      prev = start;
    }

    return acc.map((a) => {
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const w = wacc[hs + i];
        out[i] = w > 1e-4 ? a[hs + i] / w : 0;
      }
      return out;
    });
  }

  // Shift pitch by semitones, keeping length: stretch, then resample back.
  function pitchShift(chs, semitones, sampleRate) {
    const n = chs[0].length;
    if (!n || !semitones) return chs.map((ch) => ch.slice());
    return resample(stretch(chs, Math.pow(2, semitones / 12), sampleRate), n);
  }

  // Bytes held by the channel arrays in `lists` (each a list of channels, such
  // as the undo steps' sounds) that are not among `inUse`. An array that
  // several lists share counts once.
  function heldBytes(lists, inUse) {
    const skip = new Set(inUse);
    let bytes = 0;
    for (const chs of lists) {
      for (const ch of chs) {
        if (skip.has(ch)) continue;
        skip.add(ch);
        bytes += ch.byteLength;
      }
    }
    return bytes;
  }

  const api = {
    replaceRange, deleteRange, crop, mapRange, reverse, gain, fade, peak,
    resample, stretch, pitchShift, heldBytes,
  };
  root.DSP = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Effects and generators: pure functions on arrays of Float32Array channels,
// like dsp.js. No browser APIs. Nothing here changes its input, and nothing
// here throws on bad input: numbers are clamped, and a sample that is not a
// finite number counts as silence.
(function (root) {
  'use strict';

  const DSP = root.DSP || (typeof require === 'function' ? require('./dsp.js') : null);

  const MAX_SECONDS = 600; // the longest silence or tone the app asks for
  // What one call adds at most, whatever it is asked for: a silence of ten
  // minutes at 192 kHz, and a tail of thirty seconds at that rate.
  const MAX_INSERT = MAX_SECONDS * 192000;
  const MAX_TAIL = 30 * 192000;
  const MAX_PIECES = 999; // more pieces than this is a wrong setting, not a split
  const MAX_TOTAL = 2 ** 28; // samples in all channels together (a gigabyte of floats)
  const SPLIT_PAD = 0.005; // seconds of room kept around each piece
  const SPLIT_SHORTEST = 0.01; // a piece shorter than this is a click, not a sound
  const FREEVERB_COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const FREEVERB_ALLPASS = [556, 441, 341, 225];
  const FREEVERB_SPREAD = 23;

  // v as a number within [lo, hi]; fallback when it is not a number at all.
  function num(v, lo, hi, fallback) {
    v = Number(v);
    if (Number.isNaN(v)) return fallback;
    return Math.min(hi, Math.max(lo, v));
  }

  const whole = (v, lo, hi, fallback) => Math.round(num(v, lo, hi, fallback));
  const lengthOf = (chs) => (chs.length ? chs[0].length : 0);
  const copy = (chs) => chs.map((ch) => ch.slice());
  const dbToLevel = (db) => Math.pow(10, db / 20);

  // One channel with everything that is not a finite number set to 0, and
  // anything absurdly loud held at LIMIT. A filter with memory would otherwise
  // carry one bad sample through the rest of the file.
  const LIMIT = 1e6;
  function clean(ch) {
    const out = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i];
      out[i] = Number.isFinite(v) ? (v > LIMIT ? LIMIT : v < -LIMIT ? -LIMIT : v) : 0;
    }
    return out;
  }

  // ---------- silence ----------

  // The stretches of sound in chs, as [{ s, e }] in samples. A sample is sound
  // when any channel is above the threshold; a quiet stretch shorter than
  // minSilence samples does not end a piece. Each piece gets `pad` samples of
  // room on both sides, never past the middle of the gap to its neighbour.
  function findSounds(chs, opts) {
    const o = opts || {};
    const n = lengthOf(chs);
    const thr = dbToLevel(num(o.thresholdDb, -120, 0, -50));
    const minSilence = whole(o.minSilence, 1, Infinity, 1);
    const minPiece = whole(o.minPiece, 1, Infinity, 1);
    const pad = whole(o.pad, 0, Infinity, 0);
    const raw = [];
    let start = -1;
    let last = -1;
    for (let i = 0; i < n; i++) {
      let loud = false;
      for (let c = 0; c < chs.length; c++) {
        const v = chs[c][i];
        if (v > thr || v < -thr) { loud = true; break; }
      }
      if (loud) {
        if (start < 0) start = i;
        last = i;
      } else if (start >= 0 && i - last >= minSilence) {
        raw.push({ s: start, e: last + 1 });
        start = -1;
      }
    }
    if (start >= 0) raw.push({ s: start, e: last + 1 });
    const kept = raw.filter((p) => p.e - p.s >= minPiece);
    return kept.map((p, k) => {
      const lo = k ? Math.ceil((kept[k - 1].e + p.s) / 2) : 0;
      const hi = k < kept.length - 1 ? Math.floor((p.e + kept[k + 1].s) / 2) : n;
      return { s: Math.max(lo, p.s - pad), e: Math.min(hi, p.e + pad) };
    });
  }

  // From the first sample above the threshold to the last one, or null when
  // there is nothing but silence.
  function soundBounds(chs, thresholdDb) {
    const all = findSounds(chs, { thresholdDb, minSilence: Infinity });
    return all.length ? all[0] : null;
  }

  // chs without the silence before the first sound and after the last one.
  // Nothing but silence gives channels of length 0.
  function trimSilence(chs, thresholdDb) {
    const b = soundBounds(chs, thresholdDb);
    return chs.map((ch) => (b ? ch.slice(b.s, b.e) : new Float32Array(0)));
  }

  // n samples of silence put in at sample `at`.
  function insertSilence(chs, at, n) {
    const len = lengthOf(chs);
    at = whole(at, 0, len, 0);
    n = whole(n, 0, MAX_INSERT, 0);
    return chs.map((ch) => {
      const out = new Float32Array(len + n);
      out.set(ch.subarray(0, at), 0);
      out.set(ch.subarray(at), at + n);
      return out;
    });
  }

  const mute = (chs) => chs.map((ch) => new Float32Array(ch.length));

  // ---------- channels ----------

  function toMono(chs) {
    if (chs.length < 2) return copy(chs);
    const n = lengthOf(chs);
    const out = new Float32Array(n);
    for (const ch of chs) for (let i = 0; i < n; i++) out[i] += ch[i] / chs.length;
    return [out];
  }

  // Mono becomes two equal channels; more than two are mixed down first.
  function toStereo(chs) {
    if (!chs.length || chs.length === 2) return copy(chs);
    const mono = toMono(chs)[0];
    return [mono, mono.slice()];
  }

  // Left and right change places. Anything but stereo comes back as it was.
  const swapChannels = (chs) => (chs.length === 2 ? [chs[1].slice(), chs[0].slice()] : copy(chs));

  // chs as `count` channels: the same sound, mixed down or doubled as needed.
  function fitChannels(chs, count) {
    count = whole(count, 1, 32, 1);
    if (!chs.length || chs.length === count) return copy(chs);
    const mono = toMono(chs)[0];
    const out = [];
    for (let c = 0; c < count; c++) out.push(mono.slice());
    return out;
  }

  // ---------- seamless loop ----------

  // Makes the sound go round without a click: the last `fade` samples are
  // faded out on top of the first `fade` samples as they fade in, and cut off
  // the end. The result is `fade` samples shorter, and its last sample is
  // followed by its first one the way two neighbours in the original were.
  // Equal power, since the two ends of a background sound are unrelated.
  function seamlessLoop(chs, fade) {
    const n = lengthOf(chs);
    fade = whole(fade, 0, maxLoopFade(n), 0);
    if (!fade) return copy(chs);
    return chs.map((ch) => {
      const out = ch.slice(0, n - fade);
      for (let i = 0; i < fade; i++) {
        const t = (i / fade) * (Math.PI / 2);
        out[i] = ch[i] * Math.sin(t) + ch[n - fade + i] * Math.cos(t);
      }
      return out;
    });
  }

  // ---------- filters ----------

  // One second-order section (RBJ cookbook), run over x into a new array.
  function biquad(x, high, w0, q) {
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    const b1 = (high ? -(1 + cos) : 1 - cos) / a0;
    const b0 = Math.abs(b1) / 2;
    const a1 = (-2 * cos) / a0;
    const a2 = (1 - alpha) / a0;
    const out = new Float32Array(x.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      const y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = y;
      out[i] = y;
    }
    return out;
  }

  // Fourth-order Butterworth: 3 dB down at the cutoff, 24 dB per octave beyond it.
  function butterworth(chs, hz, sampleRate, high) {
    const sr = num(sampleRate, 1, 1e7, 44100);
    const w0 = (2 * Math.PI * num(hz, 1, sr * 0.49, high ? 1 : sr * 0.49)) / sr;
    return chs.map((ch) => biquad(biquad(clean(ch), high, w0, 0.5412), high, w0, 1.3066));
  }

  // Cuts the treble: what is below hz passes.
  const lowpass = (chs, hz, sampleRate) => butterworth(chs, hz, sampleRate, false);
  // Cuts the bass: what is above hz passes.
  const highpass = (chs, hz, sampleRate) => butterworth(chs, hz, sampleRate, true);

  // ---------- bit crush ----------

  // Fewer bits per sample (1 to 16) and a lower sample rate, the sound of an
  // old machine. `rate` is the new rate as a part of the real one (0 to 1): each
  // sample is held until the next one at that rate. The file keeps its real rate.
  function crush(chs, bits, rate) {
    const levels = Math.pow(2, whole(bits, 1, 16, 16) - 1);
    const ratio = num(rate, 0.001, 1, 1);
    return chs.map((ch) => {
      const out = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        const src = ratio >= 1 ? i : Math.min(i, Math.ceil(Math.floor(i * ratio) / ratio));
        const v = Number.isFinite(ch[src]) ? Math.max(-1, Math.min(1, ch[src])) : 0;
        out[i] = Math.round(v * levels) / levels;
      }
      return out;
    });
  }

  // ---------- echo ----------

  // How many samples an echo needs to ring out (60 dB down), at most ten seconds.
  function echoTail(delay, feedback, sampleRate) {
    const d = whole(delay, 1, 2 ** 31, 1);
    const fb = num(feedback, 0, 0.95, 0);
    const repeats = fb > 0 ? Math.ceil(Math.log(0.001) / Math.log(fb)) : 1;
    return Math.min(d * repeats, Math.round(num(sampleRate, 1, 1e7, 44100) * 10));
  }

  // Repeats of the sound `delay` samples apart, each `feedback` times as loud
  // as the one before, added at `mix` times the level. `tail` samples are added
  // at the end for the repeats to ring out in.
  function echo(chs, delay, feedback, mix, tail) {
    const n = lengthOf(chs);
    const d = whole(delay, 1, 2 ** 31, 1);
    const fb = num(feedback, 0, 0.95, 0);
    const wet = num(mix, 0, 1, 0.5);
    const extra = n ? whole(tail, 0, MAX_TAIL, 0) : 0;
    return chs.map((ch) => {
      const x = clean(ch);
      const w = new Float32Array(n + extra); // the repeats alone
      const out = new Float32Array(n + extra);
      for (let i = 0; i < n + extra; i++) {
        if (i >= d) w[i] = (i - d < n ? x[i - d] : 0) + fb * w[i - d];
        out[i] = (i < n ? x[i] : 0) + wet * w[i];
      }
      return out;
    });
  }

  // ---------- reverb ----------

  // Room sound, after Freeverb: eight damped comb filters side by side, then
  // four all-pass filters in a row. `decay` is the seconds it takes to fall
  // 60 dB, `size` scales the room (0.5 to 2), `damp` is how fast the treble
  // dies (0 to 1), `mix` goes from 0 (dry) to 1 (only the room). Every channel
  // hears the same room from a slightly different place, so stereo stays wide.
  function reverb(chs, sampleRate, opts) {
    const o = opts || {};
    const n = lengthOf(chs);
    if (!n) return copy(chs);
    const sr = num(sampleRate, 1000, 1e6, 44100);
    const decay = num(o.decay, 0.1, 20, 1.5);
    const size = num(o.size, 0.5, 2, 1);
    const damp = num(o.damp, 0, 0.95, 0.3);
    const mix = num(o.mix, 0, 1, 0.3);
    const total = n + whole(o.tail, 0, MAX_TAIL, 0);
    const scale = (sr / 44100) * size;

    const cleaned = chs.map(clean);
    const input = new Float32Array(n);
    for (const ch of cleaned) for (let i = 0; i < n; i++) input[i] += ch[i] / chs.length;

    return cleaned.map((ch, c) => {
      const wet = new Float32Array(total);
      for (const tuning of FREEVERB_COMBS) {
        const len = Math.max(1, Math.round((tuning + c * FREEVERB_SPREAD) * scale));
        const g = Math.pow(10, (-3 * len) / (decay * sr));
        // Scaled so that eight combs fed with noise give out what went in.
        const level = Math.sqrt((1 - g * g) / FREEVERB_COMBS.length);
        const buf = new Float32Array(len);
        let pos = 0;
        let low = 0;
        for (let i = 0; i < total; i++) {
          const y = buf[pos];
          low = y * (1 - damp) + low * damp;
          buf[pos] = (i < n ? input[i] : 0) + low * g;
          wet[i] += y * level;
          if (++pos === len) pos = 0;
        }
      }
      for (const tuning of FREEVERB_ALLPASS) {
        const len = Math.max(1, Math.round((tuning + c * FREEVERB_SPREAD) * scale));
        const buf = new Float32Array(len);
        let pos = 0;
        for (let i = 0; i < total; i++) {
          const delayed = buf[pos];
          const fed = wet[i] + delayed * 0.5;
          buf[pos] = fed;
          wet[i] = delayed - fed * 0.5;
          if (++pos === len) pos = 0;
        }
      }
      const out = new Float32Array(total);
      for (let i = 0; i < total; i++) {
        out[i] = (i < n ? ch[i] : 0) * (1 - mix) + wet[i] * mix;
      }
      return out;
    });
  }

  // ---------- mixing in another sound ----------

  // `other` laid on top of chs from sample `at`, at `level` times its own
  // level. The result is longer when the other sound runs past the end. Both
  // must have the same number of channels and the same rate (see conform).
  function mixIn(chs, at, other, level) {
    const n = lengthOf(chs);
    const m = lengthOf(other);
    if (!m) return copy(chs);
    at = whole(at, 0, n, 0);
    const k = num(level, 0, 100, 1);
    return chs.map((ch, c) => {
      const out = new Float32Array(Math.max(n, at + m));
      out.set(ch, 0);
      const add = clean(other[c] || other[0]);
      for (let i = 0; i < m; i++) out[at + i] += add[i] * k;
      return out;
    });
  }

  // How long `n` samples at otherRate are at sampleRate, as conform makes them: never none of a sound that has some.
  const conformedLength = (n, otherRate, sampleRate) => (n > 0 ? Math.max(1, Math.round((n * num(sampleRate, 1, 1e7, 44100)) / num(otherRate, 1, 1e7, 44100))) : 0);

  // Another sound made to fit this one: its rate changed from otherRate to
  // sampleRate, and its channels mixed down or doubled to `count`. Of the two,
  // what makes it smaller is done first, so that nothing on the way is larger
  // than the other sound or the result, which is what the callers check.
  function conform(other, otherRate, count, sampleRate) {
    const from = num(otherRate, 1, 1e7, 44100);
    const to = num(sampleRate, 1, 1e7, 44100);
    const n = lengthOf(other);
    if (from === to || !n) return fitChannels(other, count);
    const rated = (chs) => DSP.resample(chs, conformedLength(n, from, to));
    return whole(count, 1, 32, 1) > other.length ? fitChannels(rated(other), count) : rated(fitChannels(other, count));
  }

  // The samples [s, e) of chs replaced by `processed`, an effect's result for
  // that range. What the effect added past the range's own length (an echo
  // ringing out) is laid on top of what follows, and makes the sound longer
  // only when it runs past the end.
  function spliceWithTail(chs, s, e, processed) {
    const n = lengthOf(chs);
    s = whole(s, 0, n, 0);
    e = whole(e, s, n, n);
    const span = e - s;
    const m = lengthOf(processed);
    if (m <= span) return DSP.replaceRange(chs, s, e, processed);
    return chs.map((ch, c) => {
      const p = processed[c] || processed[0];
      const out = new Float32Array(Math.max(n, s + m));
      out.set(ch, 0);
      out.set(p.subarray(0, span), s);
      for (let i = span; i < m; i++) out[s + i] += p[i];
      return out;
    });
  }

  // The pieces Split at silence saves: the sounds in chs with pauses of at
  // least `pause` seconds between them, each with a little room around it.
  // Short clicks are not pieces.
  function findPieces(chs, sampleRate, thresholdDb, pause) {
    const sr = num(sampleRate, 1, 1e7, 44100);
    return findSounds(chs, {
      thresholdDb,
      minSilence: num(pause, 0, MAX_SECONDS, 0.2) * sr,
      minPiece: SPLIT_SHORTEST * sr,
      pad: SPLIT_PAD * sr,
    });
  }

  // Bass cut, treble cut or both, in that order; 0 leaves that end alone.
  function filterChain(chs, bass, treble, sampleRate) {
    const cut = bass > 0 ? highpass(chs, bass, sampleRate) : copy(chs);
    return treble > 0 ? lowpass(cut, treble, sampleRate) : cut;
  }

  // What is wrong with a pair of filter settings (0 is off), or '' when they are fine.
  function filterProblem(bass, treble) {
    if (!(bass > 0) && !(treble > 0)) return 'Tick Cut bass, Cut treble or both.';
    if (bass > 0 && treble > 0 && bass >= treble) return 'Nothing would be left: the bass cut is above the treble cut.';
    return '';
  }

  // The highest cutoff a filter or a generated tone may have at this rate.
  const topFrequency = (sampleRate) => Math.floor(num(sampleRate, 1, 1e7, 44100) * 0.45);

  // The tail a room needs to ring out: as long as its decay.
  const roomTail = (decay, sampleRate) => Math.min(MAX_TAIL, Math.round(num(decay, 0, 20, 0) * num(sampleRate, 1, 1e7, 44100)));

  // The longest crossfade a seamless loop of n samples can have.
  const maxLoopFade = (n) => Math.floor(whole(n, 0, Infinity, 0) / 2);

  // Whether a sound of this many samples in this many channels is more than
  // the app should try to hold in memory.
  const tooLarge = (samples, channels) => !(num(samples, 0, Infinity, Infinity) * whole(channels, 1, 64, 1) <= MAX_TOTAL);

  // How long a sound gets when `other` (otherLength samples at otherRate) is
  // mixed into n samples at sampleRate from sample `at`.
  function mixedLength(n, at, otherLength, otherRate, sampleRate) {
    return Math.max(n, whole(at, 0, n, 0) + conformedLength(num(otherLength, 0, Infinity, 0), otherRate, sampleRate));
  }

  // File names for the pieces of a sound that was split: the sound's own name
  // without its ending, a number with leading zeros, and the new ending.
  // Anything a file name cannot hold is replaced, since the name goes to disk.
  function pieceNames(name, count, ext) {
    const base = String(name === undefined || name === null ? '' : name)
      .replace(/\.[^.]*$/, '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/^[\s.]+|[\s.]+$/g, '')
      .slice(0, 100) || 'audio';
    const n = whole(count, 0, MAX_PIECES, 0);
    const digits = Math.max(2, String(n).length);
    const ending = String(ext || 'wav').replace(/[^A-Za-z0-9]/g, '') || 'wav';
    const out = [];
    for (let i = 1; i <= n; i++) out.push(base + '-' + String(i).padStart(digits, '0') + '.' + ending);
    return out;
  }

  // What is typed in a number box, as a number within [lo, hi], or null when
  // it is empty, not a number or outside.
  function inRange(value, lo, hi) {
    if (value === '' || value === null || value === undefined) return null;
    const v = Number(value);
    return Number.isFinite(v) && v >= lo && v <= hi ? v : null;
  }

  // ---------- generator ----------

  // A small random number generator with a seed, so a noise can be tested.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const WAVES = ['sine', 'square', 'saw', 'triangle', 'noise'];

  // One channel of a tone, a sweep or noise. opts: wave (one of WAVES), freq
  // and freqEnd in Hz (different values give a sweep, even in pitch), seconds,
  // level (0 to 1), seed (noise). Both ends get a fade of two milliseconds, so
  // the sound does not start or stop with a click of its own.
  function generate(sampleRate, opts) {
    const o = opts || {};
    const sr = num(sampleRate, 1000, 1e6, 44100);
    const wave = WAVES.includes(o.wave) ? o.wave : 'sine';
    const n = Math.round(num(o.seconds, 0, MAX_SECONDS, 0) * sr);
    const level = num(o.level, 0, 1, 0.5);
    const f0 = num(o.freq, 1, sr / 2, 440);
    const f1 = o.freqEnd === undefined || o.freqEnd === null || o.freqEnd === '' ? f0 : num(o.freqEnd, 1, sr / 2, f0);
    const out = new Float32Array(n);
    const rand = mulberry32(whole(o.seed, 0, 2 ** 32 - 1, 1));
    const ratio = f1 / f0;
    let phase = 0; // in turns, 0 to 1
    for (let i = 0; i < n; i++) {
      let v;
      if (wave === 'noise') v = rand() * 2 - 1;
      else if (wave === 'sine') v = Math.sin(2 * Math.PI * phase);
      else if (wave === 'square') v = phase < 0.5 ? 1 : -1;
      else if (wave === 'saw') v = 2 * phase - 1;
      else v = phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase;
      out[i] = v * level;
      phase += (ratio === 1 ? f0 : f0 * Math.pow(ratio, i / n)) / sr;
      phase -= Math.floor(phase);
    }
    const edge = Math.min(Math.floor(n / 2), Math.round(sr * 0.002));
    for (let i = 0; i < edge; i++) {
      out[i] *= i / edge;
      out[n - 1 - i] *= i / edge;
    }
    return out;
  }

  const api = {
    MAX_SECONDS, MAX_PIECES, WAVES, num, dbToLevel,
    findPieces, filterChain, filterProblem, topFrequency, roomTail, maxLoopFade, tooLarge, mixedLength,
    findSounds, soundBounds, trimSilence, insertSilence, mute,
    toMono, toStereo, swapChannels, fitChannels,
    seamlessLoop, lowpass, highpass, crush, echoTail, echo, reverb,
    mixIn, conform, conformedLength, spliceWithTail, pieceNames, inRange, generate,
  };
  root.FX = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

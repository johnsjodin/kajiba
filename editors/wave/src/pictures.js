// The pictures of the mixer's effects as numbers, as curves.js has those of the instruments: what each effect does with
// the settings it has, and the handles one can drag in it. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Svf, gainOf } = need('EngineFilters', './engine/filters.js');
  const { placeOfHz, hzAt, filterCurve, filterHandle } = need('WaveCurves', './curves.js');

  const RATE = 44100; // songs always have this
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const points = (n, at) => Array.from({ length: n + 1 }, (_, i) => [i / n, at(i / n)]);
  const N = 160; // how many points a curve has

  // ---------- EQ

  const MOST = 24; // dB, up and down in its picture: as much as its knobs
  const heightOf = (dB) => clamp((dB + MOST) / (2 * MOST), 0, 1);

  // How much one of the engine's filters lets a tone through, worked out from what the filter itself has been set to.
  function gainOfFilter(svf, hz) {
    const [g, k, m0, m1, m2] = svf.goal, w = Math.tan((Math.PI * hz) / RATE) / g; // as it lies beside the filter's own place
    // m0 + (m1 s + m2) / (s s + k s + 1), where s is w on the imaginary axis.
    const re = 1 - w * w, im = k * w, size = re * re + im * im;
    return Math.hypot(m0 + (m2 * re + m1 * w * im) / size, (m1 * w * re - m2 * im) / size);
  }

  // As in effects.js: the low cut, the two shelves, and the bell between them.
  function eqGain({ lowCut, low, mid, midHz, high }) {
    const bands = Array.from({ length: 4 }, () => new Svf(RATE));
    if (lowCut > 0) bands[0].setK('high', lowCut, Math.SQRT2);
    else bands[0].pass();
    bands[1].setEq('lowshelf', 150, Math.SQRT1_2, low);
    bands[2].setEq('bell', midHz, 0.9, mid);
    bands[3].setEq('highshelf', 7000, Math.SQRT1_2, high);
    return (hz) => bands.reduce((gain, band) => gain * gainOfFilter(band, hz), 1);
  }

  // ---------- what is loud

  const QUIETEST = -60, KNEE = 6; // dB

  // What a sound this loud (dB) becomes.
  function compressed({ threshold, ratio, makeUp, mix }, dB) {
    const over = dB - threshold, hard = 1 - 1 / ratio;
    const down = over <= -KNEE / 2 ? 0 : over >= KNEE / 2 ? over * hard : (hard * (over + KNEE / 2) ** 2) / (2 * KNEE);
    return dB + 20 * Math.log10(1 + (gainOf(makeUp - down) - 1) * mix);
  }

  const levelAt = (x, quietest) => quietest * (1 - x);
  const placeOfLevel = (dB, quietest) => clamp(1 - dB / quietest, 0, 1);
  const inAndOut = (quietest, becomes) => points(N, (x) => placeOfLevel(becomes(levelAt(x, quietest)), quietest));

  // ---------- what is pushed, and what repeats

  // The soft bend of the Drive effect (effects.js).
  const bend = (x) => { const y = clamp(x, -1, 1); return 1.5 * y - 0.5 * y * y * y; };
  function driven({ drive, mix }, x) {
    const push = gainOf(36 * drive) / 1.5, back = 0.25 / bend(push * 0.25);
    return x + (bend(push * x) * back - x) * mix;
  }

  const SPAN = { beats: 8, seconds: 4, ring: 8 }; // what the pictures show: beats or seconds of echoes, and seconds of a room
  const THIN = 0.003; // how wide an echo is drawn, to each side
  function echoes({ sync, beats, seconds, feedback }) {
    const apart = sync ? beats / SPAN.beats : seconds / SPAN.seconds, out = [[0, 0], [0, 1], [THIN, 0]];
    for (let x = apart, loud = 1; x < 1 - THIN && loud > 0.02 && out.length < 600; x += apart, loud *= feedback) {
      const from = Math.max(out[out.length - 1][0], x - THIN);
      out.push([from, 0], [Math.max(from, x), loud], [Math.max(from, x) + THIN, 0]);
    }
    return [...out, [1, 0]];
  }

  // ---------- all of them

  // Across the picture of an EQ or a filter a pitch goes from 20 Hz to 20 kHz. What its knob goes over is less.
  const across = (low, high) => Math.log(1000) / Math.log(high / low);
  const HZ = [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']].map(([hz, text]) => [placeOfHz(hz), text]);
  const SAME = [[0, 0], [1, 1]], LOUD = { marks: [[0.1, 'Quiet in'], [0.9, 'Loud in']], above: 'Loud out', guide: SAME, filled: false };
  const LOW_AT = placeOfHz(60), HIGH_AT = placeOfHz(13000); // where the shelves' handles are

  // Each effect's picture: of(settings) gives { curve, handles: { name: [x, y] } }, and `low`, `filled` and `marks` are as in
  // controls.js, as are `above` and `guide`: where the curve would be if the effect did nothing. `drags` is { handle: [its hover text, { a control's id: how far its knob goes when the handle goes all the way
  // across (x), or up (y) }] }. The filter is dragged in a way of its own.
  const PICTURES = {
    eq: {
      of: (s) => {
        const gain = eqGain(s);
        return { curve: points(N, (x) => heightOf(20 * Math.log10(Math.max(1e-6, gain(hzAt(x)))))), handles: { low: [LOW_AT, heightOf(s.low)], mid: [placeOfHz(s.midHz), heightOf(s.mid)], high: [HIGH_AT, heightOf(s.high)] } };
      },
      marks: HZ, guide: [[0, 0.5], [1, 0.5]], filled: false,
      drags: {
        low: ['Low: drag up or down', { low: { y: 1 } }],
        mid: ['Mid: drag sideways for its pitch, and up or down', { midHz: { x: across(50, 16000) }, mid: { y: 1 } }],
        high: ['High: drag up or down', { high: { y: 1 } }],
      },
    },
    compressor: {
      of: (s) => ({ curve: inAndOut(QUIETEST, (dB) => compressed(s, dB)), handles: { threshold: [placeOfLevel(s.threshold, QUIETEST), placeOfLevel(compressed(s, s.threshold), QUIETEST)] } }),
      ...LOUD,
      drags: { threshold: ['Threshold: drag sideways. What is louder is turned down', { threshold: { x: 1 } }] },
    },
    drive: { of: (s) => ({ curve: points(N, (x) => clamp(driven(s, 2 * x - 1), -1, 1)) }), low: -1, filled: false },
    chorus: { of: (s) => ({ curve: points(N, (x) => s.depth * Math.sin(4 * Math.PI * x)) }), low: -1, filled: false },
    filter: { of: (s) => ({ curve: filterCurve(s, N), handles: { cutoff: filterHandle(s) } }), marks: HZ },
    delay: { of: (s) => ({ curve: echoes(s) }), filled: false },
    reverb: {
      of: (s) => {
        const start = s.preDelay / SPAN.ring, end = start + s.decay / SPAN.ring, loud = (x) => (end > start ? clamp(1 - (x - start) / (end - start), 0, 1) : 0);
        return { curve: [[0, 0], [start, 0], [start, 1], ...(end < 1 ? [[end, 0]] : []), [1, loud(1)]] };
      },
    },
    limiter: {
      of: (s) => ({ curve: inAndOut(-24, (dB) => Math.min(dB, s.ceiling)), handles: { ceiling: [placeOfLevel(s.ceiling, -24), placeOfLevel(s.ceiling, -24)] } }),
      ...LOUD,
      drags: { ceiling: ['Ceiling: drag sideways. No peak is louder than this', { ceiling: { x: 1 } }] },
    },
  };

  const api = { PICTURES, eqGain, compressed, driven };
  root.WavePictures = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

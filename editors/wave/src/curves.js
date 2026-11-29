// The pictures of an instrument as numbers: what a filter lets through, how a sound rises and falls, the waves, a
// recorded sound, and a knob. Everything goes from 0 to 1 across and from 0 (below) to 1 (above) up, unless
// something else is said. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { gainOf } = need('EngineFilters', './engine/filters.js');
  const { openedTo } = need('EngineVoices', './engine/voices.js');
  const { bandsAt } = need('EngineFormant', './engine/formant.js');
  const { valueAt: lfoAt } = need('EngineLfo', './engine/lfo.js');

  const RATE = 44100; // of a song
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const points = (n, at) => Array.from({ length: n + 1 }, (_, i) => [i / n, at(i / n)]);

  // ---- what is let through

  const LOWEST = 20, HIGHEST = 20000; // Hz, of the filter's picture
  const placeOfHz = (hz, low = LOWEST, high = HIGHEST) => Math.log(hz / low) / Math.log(high / low);
  const hzAt = (place, low = LOWEST, high = HIGHEST) => low * (high / low) ** place;

  // How much of a tone the engine's filter lets through (1 is all of it). It opens more for a recorded sound (voices.js), and
  // so near half the sample rate what is there is closer to it than it looks.
  const bent = (hz) => Math.tan((Math.PI * Math.min(0.499 * RATE, hz)) / RATE);
  function filterGain({ type, cutoff, resonance, isRecorded = false }, hz) {
    const r = isRecorded ? bent(hz) / bent(openedTo(cutoff, RATE)) : hz / cutoff, k = 2 - 1.96 * clamp(resonance, 0, 1);
    const under = Math.sqrt((1 - r * r) ** 2 + (k * r) ** 2);
    return (type === 'high' ? r * r : type === 'band' ? k * r : 1) / under;
  }

  const FLOOR = -36, CEILING = 30; // dB, of the pictures
  const heightOf = (gain) => clamp((20 * Math.log10(Math.max(gain, 1e-6)) - FLOOR) / (CEILING - FLOOR), 0, 1);
  const filterCurve = (filter, n) => points(n, (x) => heightOf(filterGain(filter, hzAt(x))));
  // The place to take hold of: on the curve at its cutoff. For a recorded sound it is where it would be without that it opens
  // more: there the curve is as flat whatever the resonance is, and the handle follows the hand.
  const filterHandle = ({ type, cutoff, resonance }) => [placeOfHz(cutoff), heightOf(filterGain({ type, cutoff, resonance }, cutoff))];

  // The resonance that puts the handle at a height. (With band pass it is always at 0 dB, so there it is `usual`.)
  function resonanceAt(type, height, usual) {
    if (type === 'band') return usual;
    const gain = 10 ** ((FLOOR + clamp(height, 0, 1) * (CEILING - FLOOR)) / 20);
    return clamp((2 - 1 / gain) / 1.96, 0, 1);
  }

  // What the vowel lets through, from 200 Hz to 5 kHz.
  const VOICE = [200, 5000], // Hz
    BANDS = new Float64Array(15);
  function formantCurve({ vowel, size }, n) {
    bandsAt(vowel, size, BANDS);
    return points(n, (x) => {
      const hz = hzAt(x, ...VOICE);
      let sum = 0;
      for (let b = 0; b < BANDS.length; b += 3) sum += BANDS[b + 1] / Math.sqrt(1 + (((hz / BANDS[b] - BANDS[b] / hz) * BANDS[b]) / BANDS[b + 2]) ** 2);
      return clamp((20 * Math.log10(sum) + 42) / 45, 0, 1);
    });
  }

  // ---- how it rises and falls

  // The parts of an envelope across its picture. A time is drawn as far as its knob is turned, not by the clock:
  // what is dragged stays under the pointer, and nothing else moves. `p` has each time's place (0 to 1).
  const FALL = Math.log(100);
  const falling = (from, to, x0, x1, n = 24) => Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / n;
    return [x0 + (x1 - x0) * t, to + (from - to) * (Math.exp(-FALL * t) - 0.01 * t)];
  });

  // { curve, handles: { name: [x, y] } } of attack, decay, sustain and release.
  function envelopeCurve(p) {
    const top = 0.24 * p.attack, held = top + 0.26 * p.decay, go = 0.7, end = go + 0.3 * p.release;
    return {
      curve: [[0, 0], [top, 1], ...falling(1, p.sustain, top, held), [go, p.sustain], ...falling(p.sustain, 0, go, end), [1, 0]],
      handles: { attack: [top, 1], decay: [held, p.sustain], release: [end, 0] },
    };
  }
  const BESIDE = 0.05; // how far beside its place Hold's handle is
  // The same for a hit: attack, hold and decay. It always falls to nothing.
  function hitCurve(p) {
    const top = 0.2 * p.attack, held = top + 0.2 * p.hold, end = held + 0.6 * p.decay;
    return {
      curve: [[0, 0], [top, 1], [held, 1], ...falling(1, 0, held, end), [1, 0]],
      handles: { attack: [top, 1], hold: [Math.min(1, held + BESIDE), 1], decay: [end, 0] }, // so that both can be taken at 0
    };
  }
  // How far each of them goes across, to drag them by.
  const WIDTHS = { envelope: { attack: 0.24, decay: 0.26, release: 0.3 }, hit: { attack: 0.2, hold: 0.2, decay: 0.6 } };

  // How a hit falls to its own pitch, which is in the middle.
  function dropCurve({ amount, time }, n) {
    const seconds = 0.4;
    return points(n, (x) => 0.5 + (amount / 48) * 0.48 * Math.exp((-FALL * x * seconds) / Math.max(0.001, time)));
  }

  // ---- waves (from -1 to 1 up)

  const WAVES = {
    saw: (t) => 1 - 2 * t,
    square: (t) => (t < 0.5 ? 1 : -1),
    triangle: (t) => (t < 0.25 ? 4 * t : t < 0.75 ? 2 - 4 * t : 4 * t - 4),
    sine: (t) => Math.sin(2 * Math.PI * t),
  };
  const waveCurve = (wave, turns, n) => points(n, (x) => WAVES[wave]((x * turns) % 1));
  const lfoCurve = (shape, turns, n) => points(n, (x) => lfoAt(shape, x * turns, 5));

  // What drive makes of a sound that goes from its lowest to its highest.
  const bend = (x) => x / Math.sqrt(1 + x * x);
  function driveCurve({ drive, driveMix }, n) {
    const push = gainOf(36 * drive), made = 0.5 / bend(push * 0.5), wet = drive > 0 ? driveMix : 0;
    return points(n, (x) => {
      const y = 2 * x - 1;
      return clamp(y + (bend(push * y) * made - y) * wet, -1, 1);
    });
  }

  // The lowest and the highest of all a sound's channels in each of `n` parts: [[low, high]]. (Remembered for
  // each sound, since a sound is never changed in place.)
  const known = new WeakMap();
  function outline(doc, n) {
    const before = known.get(doc);
    if (before && before.length === n) return before;
    const length = doc.chs[0].length, out = [];
    for (let i = 0; i < n; i++) {
      const from = Math.floor((i * length) / n), to = Math.max(from + 1, Math.floor(((i + 1) * length) / n));
      let low = 0, high = 0;
      for (const ch of doc.chs) {
        for (let k = from; k < to && k < length; k++) {
          if (ch[k] < low) low = ch[k];
          if (ch[k] > high) high = ch[k];
        }
      }
      out.push([Math.max(-1, low), Math.min(1, high)]);
    }
    known.set(doc, out);
    return out;
  }

  // ---- as a path

  const round = (x) => Math.round(x * 10) / 10;
  // A curve as an SVG path, `width` by `height`. `low` is what is at its lower edge: 0, or -1 for a wave.
  function pathOf(curve, width, height, { low = 0, margin = 4 } = {}) {
    return curve.map(([x, y], i) => (i ? 'L' : 'M') + round(x * width) + ' ' + round(height - margin - ((y - low) / (1 - low)) * (height - 2 * margin))).join('');
  }
  const areaOf = (path, width, height) => path + `L${width} ${height}L0 ${height}Z`;

  // A knob of this size: the whole way round, the way to `place` (0 to 1), and its dot.
  const START = 0.75 * Math.PI, TURN = 1.5 * Math.PI;
  function knobShape(size, place) {
    const c = size / 2, r = c - 5;
    const spot = (p) => [round(c + r * Math.cos(START + p * TURN)), round(c + r * Math.sin(START + p * TURN))];
    const arc = (from, to) => `M${spot(from).join(' ')}A${r} ${r} 0 ${(to - from) * TURN > Math.PI ? 1 : 0} 1 ${spot(to).join(' ')}`;
    return { whole: arc(0, 1), way: place > 0.001 ? arc(0, place) : '', dot: spot(place) };
  }

  const api = { WAVES, WIDTHS, VOICE, placeOfHz, hzAt, filterGain, heightOf, filterCurve, filterHandle, resonanceAt, formantCurve, envelopeCurve, hitCurve, dropCurve, waveCurve, lfoCurve, driveCurve, outline, pathOf, areaOf, knobShape };
  root.WaveCurves = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// What a slider or a knob does: from where it stands (0 to 1) to the value in the song and back, and the
// value as text. The same for every control that shows the same value. The ranges are the engine's
// (engine/song.js). No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { RANGES } = need('EngineSong', './engine/song.js');

  // How the value goes from its lowest to its highest: [from 0 to 1, and back].
  const CURVES = {
    even: [(x) => x, (p) => p],
    level: [(x) => x ** 1.7, (p) => p ** (1 / 1.7)], // half way is -12 dB: most of it is where one mixes
    times: [(x) => Math.cbrt(x), (p) => p ** 3], // half way is an eighth of the longest: most of it is short times
  };

  const hertz = (x) => (x >= 1000 ? (x / 1000).toFixed(x >= 10000 ? 1 : 2) + ' kHz' : Math.round(x) + ' Hz');
  const SILENT = RANGES.mix.volume[0]; // as in the engine, the lowest level is silence
  const level = (x) => (x <= SILENT ? 'silent' : (x > 0 ? '+' : '') + x + ' dB');
  const signed = (x) => (x > 0 ? '+' : '') + x;
  const semitones = (x) => signed(x) + ' st';
  const percent = (x) => Math.round(x * 100) + ' %';
  const time = (x) => (x < 0.0005 ? '0 ms' : x < 0.01 ? (x * 1000).toFixed(1) + ' ms' : x < 0.1 ? Math.round(x * 1000) + ' ms' : x.toFixed(x < 9.995 ? 2 : 1) + ' s');
  const side = (x) => (Math.abs(x) < 0.005 ? 'C' : (x < 0 ? 'L' : 'R') + Math.round(Math.abs(x) * 100));
  const VOWELS = ['A', 'E', 'I', 'O', 'U'];
  const between = (x) => (Number.isInteger(x) ? VOWELS[x] : VOWELS[Math.floor(x)] + ' to ' + VOWELS[Math.floor(x) + 1]);
  // Kinds that are used for many values. Where there is no step, a key goes a fiftieth of the way, or a tenth.
  const PART = { range: [0, 1], curve: 'even', digits: 3, step: 0.01, page: 0.1, text: percent };
  const times = (range) => ({ range, curve: 'times', digits: 4, text: time });
  const pitch = (range) => ({ range, curve: 'log', digits: 0, step: 1 / 12, page: 1, text: hertz });
  const even = (range, text, digits = 0, page = 10) => ({ range, curve: 'even', digits, step: 10 ** -digits, page, text });
  const inDecibels = (range) => ({ range, curve: 'even', digits: 1, step: 0.5, page: 3, text: (x) => signed(x) + ' dB' }); // in the same steps as the volume
  const cut = (x) => (x < 1 ? 'off' : hertz(x)); // what is 0 takes nothing away
  const toOne = (x) => Number(x.toFixed(x < 10 ? 1 : 0)) + ':1';
  const beatsText = (x) => Number(x.toFixed(x < 1 ? 3 : 2)) + (x === 1 ? ' beat' : ' beats');
  const perSecond = (x) => Number(x.toFixed(x < 10 ? 2 : 1)) + ' Hz';
  const { synth: SYNTH, pad: PAD, formant: FORMANT, lfo: LFO, eq: EQ, compressor: COMPRESSOR, chorus: CHORUS, delay: DELAY, reverb: REVERB, limiter: LIMITER } = RANGES;
  const KNOBS = {
    volume: { range: RANGES.mix.volume, curve: 'level', digits: 1, step: 0.5, page: 3, text: level },
    listen: { range: [SILENT, 0], curve: 'level', digits: 0, step: 1, page: 3, text: level }, // how loud Wave plays: in no file
    cutoff: pitch(SYNTH.filter.cutoff), // its steps are octaves, as are those of all that are pitches
    tune: even(RANGES.drums.tune, semitones, 0, 12),
    part: PART,
    opening: even(SYNTH.filter.envelope, (x) => signed(x) + ' oct', 1, 1),
    stage: times(SYNTH.volumeEnvelope.attack),
    octave: even(RANGES.oscillator.octave, signed, 0, 1),
    unison: even(SYNTH.unison, String, 0, 1),
    detune: even(SYNTH.detune, (x) => x + ' ct'),
    cents: even(RANGES.zone.tune, (x) => signed(x) + ' ct'),
    pan: even(RANGES.mix.pan, side, 2, 0.1),
    padTune: even(PAD.tune, semitones, 0, 12),
    dropTime: times(PAD.drop.time),
    hitDecay: times(PAD.envelope.decay),
    tone: pitch(PAD.synth.tone),
    clickTone: pitch(PAD.synth.clickTone),
    clickDecay: times(PAD.synth.clickDecay),
    vowel: even(FORMANT.vowel, between, 2, 1),
    size: even(FORMANT.size, signed, 1, 1),
    glide: times(FORMANT.glide),
    fade: times([0, 1]), // the crossfade of a loop, in seconds
    rate: { range: LFO.rate, curve: 'log', digits: 3, text: perSecond },
    beats: { range: LFO.beats, curve: 'log', digits: 4, text: beatsText },
    // The effects' (effects.js).
    gain: inDecibels(EQ.mid),
    lowCut: { range: EQ.lowCut, curve: 'times', digits: 0, text: cut },
    midHz: pitch(EQ.midHz),
    threshold: inDecibels(COMPRESSOR.threshold),
    ratio: { range: COMPRESSOR.ratio, curve: 'log', digits: 2, text: toOne },
    makeUp: inDecibels(COMPRESSOR.makeUp),
    squeeze: times(COMPRESSOR.attack),
    letGo: times(COMPRESSOR.release),
    drift: { range: CHORUS.rate, curve: 'log', digits: 3, text: perSecond },
    echoBeats: { range: DELAY.beats, curve: 'log', digits: 4, text: beatsText },
    echoTime: times(DELAY.seconds),
    feedback: { ...PART, range: DELAY.feedback },
    echoTone: pitch(DELAY.tone),
    ringOut: times(REVERB.decay),
    preDelay: times(REVERB.preDelay),
    roomTone: pitch(REVERB.tone),
    ceiling: inDecibels(LIMITER.ceiling),
  };

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  function placeOf(name, value) {
    const { range: [low, high], curve } = KNOBS[name];
    const x = clamp(value, low, high);
    return curve === 'log' ? Math.log(x / low) / Math.log(high / low) : CURVES[curve][0]((x - low) / (high - low));
  }

  function valueAt(name, place) {
    const { range: [low, high], curve, digits } = KNOBS[name];
    const p = clamp(place, 0, 1);
    const x = curve === 'log' ? low * (high / low) ** p : low + CURVES[curve][1](p) * (high - low);
    return clamp(Number(x.toFixed(digits)), low, high);
  }

  // The value a key press gives: `way` up (1) or down (-1), a step or a page. Those of a `log` knob are octaves.
  function stepped(name, value, way, page) {
    const { range: [low, high], curve, digits, step, page: large } = KNOBS[name], by = way * (page ? large : step);
    if (!step) {
      const next = valueAt(name, placeOf(name, value) + way * (page ? 0.1 : 0.02)), least = 10 ** -digits;
      return Math.abs(next - value) >= least / 2 ? next : clamp(Number((value + way * least).toFixed(digits)), low, high);
    }
    const x = curve === 'log' ? value * 2 ** by : value + by;
    return clamp(Number(x.toFixed(digits)), low, high);
  }

  // How much a level turns a sound down or up (1 is as it is).
  function gainAt(name, place) {
    const dB = valueAt(name, place);
    return dB <= SILENT ? 0 : 10 ** (dB / 20);
  }

  const textOf = (name, value) => KNOBS[name].text(Number(value.toFixed(KNOBS[name].digits)));

  // The same where there is little room, as in a knob, with its name beside it: 8.00k, +30, -2.5.
  function shortOf(name, value) {
    const text = textOf(name, value).replace(' kHz', 'k').replace(/ (Hz|st|oct|ct|beats?)$/, '');
    return text.length > 6 ? text.replace(' dB', '') : text;
  }

  // A value that is typed, as a number with its unit or as it is written: 5.5, 70 ms, 1.2k, 50 %, L32, A, silent. With
  // no unit, a time is in the only one it can be in: seconds below 1, and ms when it would be too long in
  // seconds (see `unclear`). Below what is possible (or of any use, for a low cut) in Hz it is kHz. Null when it is none of these, or is not in
  // the knob's range.
  const UNITS = { ms: 0.001, s: 1, k: 1000, khz: 1000, hz: 1, '%': 0.01 };
  function parse(name, typed) {
    const { range: [low, high], digits, text } = KNOBS[name], written = typed.trim().toLowerCase().replace(',', '.');
    const inRange = (x) => (Number.isFinite(x) && x >= low - 1e-9 && x <= high + 1e-9 ? clamp(Number(x.toFixed(digits)), low, high) : null);
    if ((text === level && written === 'silent') || (text === cut && written === 'off')) return low;
    if (text === toOne) return inRange(Number(written.replace(/\s*:\s*1$/, '') || NaN));
    if (text === between && VOWELS.includes(written.toUpperCase())) return VOWELS.indexOf(written.toUpperCase());
    const [, letter, amount] = /^([clr])\s*(\d*\.?\d*)$/.exec(written) || [];
    if (text === side && letter) return letter === 'c' ? inRange(0) : inRange((letter === 'l' ? -1 : 1) * Number(amount || 100) / 100);
    const [, number, unit] = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(%|[a-z]*)$/.exec(written) || [];
    if (number === undefined) return null;
    const x = Number(number);
    if (text === percent || text === side) return unit === '' || unit === '%' ? inRange(x / 100) : null;
    if (text === time) return unit === '' ? (unclear(name, typed) ? null : inRange(x < 1 ? x : x / 1000)) : inRange(x * (unit === 'ms' || unit === 's' ? UNITS[unit] : NaN));
    if (text === hertz || text === cut) return inRange(x * (unit === '' ? (x < (text === cut ? 20 : low) ? 1000 : 1) : ['k', 'khz', 'hz'].includes(unit) ? UNITS[unit] : NaN));
    return unit === '' || textOf(name, low).toLowerCase().includes(unit) || textOf(name, high).toLowerCase().includes(unit) ? inRange(x) : null;
  }

  // A time that can be in seconds as well as in ms, as the two it can be: '2 s or 2 ms'. Otherwise ''.
  function unclear(name, typed) {
    const { range: [, high], text } = KNOBS[name], written = typed.trim().replace(',', '.');
    if (text !== time || !/^(\d+\.?\d*|\.\d+)$/.test(written)) return '';
    return Number(written) >= 1 && Number(written) <= high ? written + ' s or ' + written + ' ms' : '';
  }

  // What can be typed, in words.
  const rangeText = (name) => KNOBS[name].range.map((value) => textOf(name, value)).join(' to ');

  // The control each kind of instrument has beside its volume in Compose: its name, which knob it is, and
  // where its value is in the track.
  const MAIN = {
    synth: { name: 'Cutoff', knob: 'cutoff', path: ['instrument', 'synth', 'filter', 'cutoff'] },
    sampler: { name: 'Cutoff', knob: 'cutoff', path: ['instrument', 'sampler', 'filter', 'cutoff'] },
    drums: { name: 'Tune', knob: 'tune', path: ['instrument', 'drums', 'tune'] },
  };

  const get = (thing, path) => path.reduce((part, key) => part[key], thing);

  // `thing` with another value at `path`. What is not on the way there stays the same object.
  function set(thing, [key, ...rest], value) {
    const next = rest.length ? set(thing[key], rest, value) : value;
    if (!Array.isArray(thing)) return { ...thing, [key]: next };
    const copy = thing.slice();
    copy[key] = next;
    return copy;
  }

  const api = { KNOBS, MAIN, placeOf, valueAt, gainAt, stepped, textOf, shortOf, parse, unclear, rangeText, get, set };
  root.WaveKnobs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

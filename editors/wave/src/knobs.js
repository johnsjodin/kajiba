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
  };

  const hertz = (x) => (x >= 1000 ? (x / 1000).toFixed(x >= 10000 ? 1 : 2) + ' kHz' : Math.round(x) + ' Hz');
  const SILENT = RANGES.mix.volume[0]; // as in the engine, the lowest level is silence
  const level = (x) => (x <= SILENT ? 'silent' : (x > 0 ? '+' : '') + x + ' dB');
  const semitones = (x) => (x > 0 ? '+' : '') + x + ' st';
  const KNOBS = {
    volume: { range: RANGES.mix.volume, curve: 'level', digits: 1, step: 0.5, page: 3, text: level },
    listen: { range: [SILENT, 0], curve: 'level', digits: 0, step: 1, page: 3, text: level }, // how loud Wave plays: in no file
    cutoff: { range: RANGES.synth.filter.cutoff, curve: 'log', digits: 0, step: 1 / 12, page: 1, text: hertz }, // octaves
    tune: { range: RANGES.drums.tune, curve: 'even', digits: 0, step: 1, page: 12, text: semitones },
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
    const x = curve === 'log' ? value * 2 ** by : value + by;
    return clamp(Number(x.toFixed(digits)), low, high);
  }

  // How much a level turns a sound down or up (1 is as it is).
  function gainAt(name, place) {
    const dB = valueAt(name, place);
    return dB <= SILENT ? 0 : 10 ** (dB / 20);
  }

  const textOf = (name, value) => KNOBS[name].text(Number(value.toFixed(KNOBS[name].digits)));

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

  const api = { KNOBS, MAIN, placeOf, valueAt, gainAt, stepped, textOf, get, set };
  root.WaveKnobs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

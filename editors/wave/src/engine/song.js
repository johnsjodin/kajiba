// What a song's sound may be: the range of every number, the names there are, and how much of everything.
// The knobs, the presets and the song file use the same table. The engine makes a checked copy of each song
// it is given (soundOf) before it changes anything, so nothing in a song can make it freeze, run out of
// memory or put out what is not sound (the security review of 2026-11-29 did all three).
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { NAMES: WAVES } = need('EngineWaves', './waves.js');
  const { DEFAULTS: SYNTH, MAX_UNISON } = need('EngineSynth', './synth.js');
  const { DEFAULTS: FORMANT, VOWELS } = need('EngineFormant', './formant.js');
  const { DEFAULTS: LFO, SHAPES, REACH } = need('EngineLfo', './lfo.js');
  const { DEFAULTS: EFFECTS } = need('EngineEffects', './effects.js');
  const { clamp } = need('EngineFilters', './filters.js');

  // The most of everything. An effect can hold four megabytes.
  const MOST = { tracks: 32, effects: 8, allEffects: 96, order: 1000, rows: 200000, repeat: 64, samples: 268435456, looked: 400000, together: 32, id: 1e9 };
  // Anything smaller than this is 0: it cannot be heard, and numbers far below it make the processor slow.
  const INAUDIBLE = 1e-6;

  // [lowest, highest], or the names there are. Levels and mixes are 0 to 1.
  const ENVELOPE = { attack: [0, 10], decay: [0, 10], sustain: [0, 1], release: [0, 10] };
  const FILTERS = ['low', 'high', 'band'];
  const RANGES = {
    song: { tempo: [20, 400], swing: [0, 1], beatsPerBar: [2, 7], bars: [1, 16] },
    note: { key: [0, 127], strength: [0, 1], slide: [-48, 48] },
    mix: { volume: [-60, 12], pan: [-1, 1] },
    sends: { reverb: [0, 1], delay: [0, 1] },
    oscillator: { wave: WAVES, octave: [-3, 3], level: [0, 1] },
    synth: {
      noise: [0, 1], unison: [1, MAX_UNISON], detune: [0, 100],
      filter: { type: FILTERS, cutoff: [20, 20000], resonance: [0, 1], envelope: [-8, 8], keyTrack: [0, 1] },
      volumeEnvelope: ENVELOPE, filterEnvelope: ENVELOPE,
    },
    formant: { mix: [0, 1], vowel: [0, VOWELS.length - 1], size: [-12, 12], glide: [0, 5] },
    lfo: { shape: SHAPES, rate: [0.01, 30], beats: [1 / 16, 64], depth: [0, 1] },
    eq: { lowCut: [0, 2000], low: [-24, 24], mid: [-24, 24], midHz: [50, 16000], high: [-24, 24] },
    compressor: { threshold: [-60, 0], ratio: [1, 20], attack: [0, 0.5], release: [0.01, 3], makeUp: [0, 24], mix: [0, 1] },
    drive: { drive: [0, 1], mix: [0, 1] },
    chorus: { rate: [0.01, 10], depth: [0, 1], mix: [0, 1] },
    filter: { type: FILTERS, cutoff: [20, 20000], resonance: [0, 1] },
    delay: { beats: [1 / 16, 4], seconds: [0.001, 4], feedback: [0, 0.95], tone: [100, 20000], mix: [0, 1] },
    reverb: { decay: [0.1, 20], size: [0, 1], preDelay: [0, 0.2], tone: [200, 20000], mix: [0, 1] },
    limiter: { ceiling: [-24, 0] },
  };
  const MIX = { volume: 0, pan: 0, mute: false };

  const own = (thing, key) => (thing !== null && typeof thing === 'object' && Object.hasOwn(thing, key) ? thing[key] : undefined);
  const listOf = (thing) => (Array.isArray(thing) ? thing : []);

  // A number in its range, or `usual` when it is not a number at all (or not a finite one).
  function number(value, usual, [lowest, highest]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return usual;
    const x = clamp(value, lowest, highest);
    return Math.abs(x) < INAUDIBLE && lowest <= 0 ? 0 : x;
  }

  // A new group of settings with everything in `usual` and nothing else: what is missing or of the wrong
  // kind is as usual, and numbers are in their range.
  function group(data, usual, ranges) {
    const out = {};
    for (const key of Object.keys(usual)) {
      const value = own(data, key), range = ranges[key];
      if (typeof usual[key] === 'number') out[key] = number(value, usual[key], range);
      else if (typeof usual[key] === 'boolean') out[key] = typeof value === 'boolean' ? value : usual[key];
      else if (typeof usual[key] === 'string') out[key] = range.includes(value) ? value : usual[key];
      else out[key] = group(value, usual[key], range);
    }
    return out;
  }

  function synth(data) {
    const { oscillators, ...rest } = SYNTH;
    const out = group(data, rest, RANGES.synth);
    const given = listOf(own(data, 'oscillators'));
    out.unison = Math.round(out.unison);
    out.oscillators = oscillators.map((usual, i) => {
      const osc = group(given[i], usual, RANGES.oscillator);
      osc.octave = Math.round(osc.octave);
      return osc;
    });
    return out;
  }

  function lfo(data) {
    const { moves: usual, ...rest } = LFO;
    const out = group(data, rest, RANGES.lfo), moves = own(data, 'moves');
    out.moves = Array.isArray(moves) ? Object.keys(REACH).filter((name) => moves.includes(name)) : usual.slice();
    return out;
  }

  const INSTRUMENTS = { synth };

  function idOf(thing, seen, what) {
    const id = own(thing, 'id');
    if (!Number.isInteger(id) || id < 1 || id > MOST.id || seen.has(id)) throw new Error('The song numbers its ' + what + ' wrongly.');
    seen.add(id);
    return id;
  }

  // One effect's settings, checked. (Throws for one there is no such effect as.)
  function effectOf(type, data) {
    if (typeof type !== 'string' || type === 'limiter' || !Object.hasOwn(EFFECTS, type)) throw new Error('no such effect: ' + type);
    return group(data, EFFECTS[type], RANGES[type]);
  }

  function strip(data, count) {
    const effects = listOf(own(data, 'effects')), ids = new Set();
    count.effects += effects.length;
    if (effects.length > MOST.effects || count.effects > MOST.allEffects) throw new Error('The song has too many effects.');
    return {
      effects: effects.map((effect) => {
        const type = own(effect, 'type');
        return { id: idOf(effect, ids, 'effects'), type, on: own(effect, 'on') !== false, settings: effectOf(type, own(effect, 'settings')) };
      }),
      mix: group(own(data, 'mix'), MIX, RANGES.mix),
    };
  }

  function trackOf(data, ids, count) {
    const id = idOf(data, ids, 'tracks'), kind = own(data, 'kind'), instrument = own(data, 'instrument');
    if (typeof kind !== 'string' || !Object.hasOwn(INSTRUMENTS, kind)) throw new Error('no such instrument: ' + kind);
    const out = strip(data, count);
    out.mix.solo = own(own(data, 'mix'), 'solo') === true;
    return {
      id, kind, ...out,
      sends: group(own(data, 'sends'), { reverb: 0, delay: 0 }, RANGES.sends),
      instrument: {
        [kind]: INSTRUMENTS[kind](own(instrument, kind)),
        formant: group(own(instrument, 'formant'), FORMANT, RANGES.formant),
        lfo: lfo(own(instrument, 'lfo')),
      },
    };
  }

  // Everything in a song but its notes, as a new object with nothing missing, nothing more and nothing out of
  // range. Throws a sentence when there is too much of something, or it names what there is not.
  function soundOf(song) {
    const tracks = listOf(own(song, 'tracks')), ids = new Set(), count = { effects: 0 };
    if (tracks.length > MOST.tracks) throw new Error('The song has more than ' + MOST.tracks + ' tracks.');
    const seed = own(song, 'seed'), returns = own(song, 'returns'), master = own(song, 'master');
    const limiter = own(master, 'limiter');
    return {
      seed: Number.isSafeInteger(seed) ? seed : 1,
      tempo: number(own(song, 'tempo'), 120, RANGES.song.tempo),
      beatsPerBar: Math.round(number(own(song, 'beatsPerBar'), 4, RANGES.song.beatsPerBar)),
      tracks: tracks.map((track) => trackOf(track, ids, count)),
      returns: { reverb: strip(own(returns, 'reverb'), count), delay: strip(own(returns, 'delay'), count) },
      master: { ...strip(master, count), limiter: { on: own(limiter, 'on') !== false, ...group(limiter, EFFECTS.limiter, RANGES.limiter) } },
    };
  }

  const api = { MOST, RANGES, number, group, effectOf, soundOf, own, listOf };
  root.EngineSong = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

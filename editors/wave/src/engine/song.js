// What a song's sound may be: the range of every number, the names there are, and how much of everything.
// The knobs, the presets and the song file use the same table. The engine makes a checked copy of each song
// it is given (soundOf) before it changes anything, so nothing in a song can make it freeze, run out of
// memory or put out what is not sound (the security review of 2026-11-29 did all three).
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { NAMES: WAVES } = need('EngineWaves', './waves.js');
  const { DEFAULTS: SYNTH, MAX_UNISON } = need('EngineSynth', './synth.js');
  const EngineRecorded = need('EngineRecorded', './recorded.js');
  const { DEFAULTS: SAMPLER, ZONE, TAKE, CLIP_TAKE, layersOf, withLayers, takesIn } = need('EngineSampler', './sampler.js');
  const { DEFAULTS: DRUMS, PAD, padLayersOf, padWithLayers } = need('EngineDrums', './drums.js');
  const { DEFAULTS: FORMANT, VOWELS } = need('EngineFormant', './formant.js');
  const { DEFAULTS: LFO, SHAPES, REACH } = need('EngineLfo', './lfo.js');
  const { DEFAULTS: EFFECTS } = need('EngineEffects', './effects.js');
  const { clamp } = need('EngineFilters', './filters.js');

  // The most of everything: of zones and pads, in one track and in all (each change sends them all to the
  // audio thread). An effect can hold four megabytes. `sounds` is how many samples the recorded
  // sounds of a song may hold in all, made ready to be played (recorded.js): 600 MB. `curves` and `points`
  // are of automation, in one song, and `curveRows` how many parts of curves a score may have.
  const MOST = { tracks: 32, effects: 8, allEffects: 96, order: 1000, rows: 200000, repeat: 64, samples: 268435456, looked: 400000, together: 32, id: 1e9, zones: 512, allZones: 2048, layers: 128, takes: 16, pads: 64, allPads: 512, sounds: 150000000, curves: 256, points: 20000, curveRows: 200000 };
  // Anything smaller than this is 0: it cannot be heard, and numbers far below it make the processor slow.
  const INAUDIBLE = 1e-6;

  // [lowest, highest], or the names there are. Levels and mixes are 0 to 1.
  const ENVELOPE = { attack: [0, 10], decay: [0, 10], sustain: [0, 1], release: [0, 10] };
  const FILTERS = ['low', 'high', 'band'];
  const FILTER = { type: FILTERS, cutoff: [20, 20000], resonance: [0, 1], envelope: [-8, 8], keyTrack: [0, 1] };
  const PLACE = [0, 1e9]; // a sound's id, or a place in it (samples)
  const RANGES = {
    song: { tempo: [20, 400], swing: [0, 1], beatsPerBar: [2, 7], bars: [1, 16] },
    note: { key: [0, 127], strength: [0, 1], slide: [-48, 48] },
    mix: { volume: [-60, 12], pan: [-1, 1] },
    sends: { reverb: [0, 1], delay: [0, 1] },
    oscillator: { wave: WAVES, octave: [-3, 3], level: [0, 1] },
    synth: {
      noise: [0, 1], unison: [1, MAX_UNISON], detune: [0, 100],
      filter: FILTER, volumeEnvelope: ENVELOPE, filterEnvelope: ENVELOPE,
    },
    sampler: { filter: FILTER, volumeEnvelope: ENVELOPE, filterEnvelope: ENVELOPE },
    zone: {
      sound: PLACE, low: [0, 127], high: [0, 127], root: [0, 127], tune: [-100, 100], level: [0, 1], start: PLACE, end: PLACE,
      loop: { start: PLACE, end: PLACE, fade: PLACE },
    },
    drums: { tune: [-24, 24] },
    pad: {
      source: ['synth', 'sound'], choke: [0, 16], tune: [-48, 48], drive: [0, 1], driveMix: [0, 1], volume: [-60, 12], pan: [-1, 1],
      clip: { sound: PLACE, start: PLACE, end: PLACE },
      synth: { tone: [20, 8000], body: [0, 1], bodyDecay: [0, 10], noise: [0, 1], metal: [0, 1], bright: [20, 20000], noiseDecay: [0, 10], click: [0, 1], clickTone: [200, 12000], clickDecay: [0.001, 0.1] },
      drop: { amount: [-48, 48], time: [0, 2] },
      filter: { type: FILTERS, cutoff: [20, 20000], resonance: [0, 1] },
      envelope: { attack: [0, 10], hold: [0, 10], decay: [0, 30], release: [0, 10] },
      sends: { reverb: [0, 1], delay: [0, 1] },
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

  const TOO_MANY = {
    pads: 'A song can have ' + MOST.allPads + ' drums in all.',
    zones: 'A song can have ' + MOST.allZones + ' sampler sounds in all.',
    clips: 'A song can have ' + MOST.allZones + ' drum sounds in all.',
  };

  const NO_ROOM = 'The recorded sounds in the song are too long to be played together: at most about 14 minutes in stereo, or 28 in mono.';

  // Those of the recorded sounds (each with its `chs`) that there is room for, the first ones first.
  function soundsWithRoom(sounds) {
    let room = MOST.sounds;
    return sounds.filter(({ chs }) => {
      const needs = EngineRecorded.roomOf(chs);
      if (needs > room) return false;
      room -= needs;
      return true;
    });
  }

  // Ids, keys and places are whole numbers.
  function whole(thing, names) {
    for (const name of names) thing[name] = Math.round(thing[name]);
    return thing;
  }

  // A zone's or a clip's other takes (sampler.js), when it has any: each a sound and its places, and for a zone its tune, level
  // and loop.
  function withTakes(part, given, usual, ranges) {
    const takes = listOf(own(given, 'takes'));
    if (takes.length > MOST.takes) throw new Error('A sound can have ' + (MOST.takes + 1) + ' takes.'); // (its own and MOST.takes more)
    if (!takes.length) return part;
    return {
      ...part,
      takes: takes.map((given) => {
        const take = whole(group(given, usual, ranges), ['sound', 'start', 'end']);
        if (take.loop) whole(take.loop, ['start', 'end', 'fade']);
        return take;
      }),
    };
  }
  const ZONE_TAKE = { sound: RANGES.zone.sound, tune: RANGES.zone.tune, level: RANGES.zone.level, start: PLACE, end: PLACE, loop: RANGES.zone.loop };

  function zoneOf(given) {
    const zone = whole(group(given, ZONE, RANGES.zone), ['sound', 'low', 'high', 'root', 'start', 'end']);
    whole(zone.loop, ['start', 'end', 'fade']);
    return withTakes(zone, given, TAKE, ZONE_TAKE);
  }

  // Layers of strength (sampler.js, drums.js) in `data`, or the one that `one` gives when it has none: in order, each up to a
  // higher strength than the one before, and the last up to 1. `part(layer)` checks what a layer has.
  function layersIn(data, what, one, part) {
    const given = own(data, 'layers'), layers = Array.isArray(given) && given.length ? given : [one];
    if (layers.length > MOST.layers) throw new Error('A ' + what + ' can have ' + MOST.layers + ' layers.');
    let below = -1;
    return layers.map((layer, i) => {
      const last = i === layers.length - 1, to = last ? 1 : own(layer, 'to'), made = part(layer);
      if (!last && !(typeof to === 'number' && to >= 0 && to > below && to < 1)) throw new Error('The song has a ' + what + ' whose layers are out of order.');
      below = to;
      return { to, ...made };
    });
  }

  // Its zones, or its layers of them. One layer is its zones. Each take is a sound too, and counts as a zone.
  function sampler(data) {
    let count = 0;
    const made = layersIn(data, 'sampler', { zones: own(data, 'zones') }, (layer) => {
      const zones = listOf(own(layer, 'zones'));
      if ((count += zones.length) > MOST.zones) throw new Error('A sampler can have ' + MOST.zones + ' zones.');
      const read = zones.map(zoneOf);
      if ((count += read.reduce((sum, zone) => sum + takesIn(zone) - 1, 0)) > MOST.zones) throw new Error('A sampler can have ' + MOST.zones + ' zones and takes.');
      return { zones: read };
    });
    return withLayers(group(data, SAMPLER, RANGES.sampler), made);
  }

  // Each pad's clip, or its layers of clips. One layer is its clip. The kit's sounds are the clips of all its pads.
  function drums(data) {
    const pads = listOf(own(data, 'pads')), ids = new Set();
    if (pads.length > MOST.pads) throw new Error('A drum kit can have ' + MOST.pads + ' drums.');
    let count = 0;
    const clipOf = (layer) => {
      if (++count > MOST.zones) throw new Error('A drum kit can have ' + MOST.zones + ' sounds.');
      const given = own(layer, 'clip'), clip = withTakes(whole(group(given, PAD.clip, RANGES.pad.clip), ['sound', 'start', 'end']), given, CLIP_TAKE, RANGES.pad.clip);
      if ((count += takesIn(clip) - 1) > MOST.zones) throw new Error('A drum kit can have ' + MOST.zones + ' sounds and takes.');
      return { clip };
    };
    return {
      ...group(data, DRUMS, RANGES.drums),
      pads: pads.map((given) => {
        const id = idOf(given, ids, 'pads'), pad = whole(group(given, PAD, RANGES.pad), ['choke']);
        return { id, ...padWithLayers(pad, layersIn(given, 'drum', { clip: own(given, 'clip') }, clipOf)) };
      }),
    };
  }

  function lfo(data) {
    const { moves: usual, ...rest } = LFO;
    const out = group(data, rest, RANGES.lfo), moves = own(data, 'moves');
    out.moves = Array.isArray(moves) ? Object.keys(REACH).filter((name) => moves.includes(name)) : usual.slice();
    return out;
  }

  const INSTRUMENTS = { synth, sampler, drums };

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

  // How many of its parts it has that count towards the song's most: zones in all a sampler's layers, drums, and the clips in
  // all their layers, each with its takes. [[what, the most in a song, how many it has]]
  const PARTS = {
    sampler: [['zones', MOST.allZones, (made) => layersOf(made).reduce((sum, { zones }) => zones.reduce((all, zone) => all + takesIn(zone), sum), 0)]],
    drums: [['pads', MOST.allPads, (made) => made.pads.length], ['clips', MOST.allZones, (made) => made.pads.reduce((sum, pad) => padLayersOf(pad).reduce((all, { clip }) => all + takesIn(clip), sum), 0)]],
  };

  function trackOf(data, ids, count) {
    const id = idOf(data, ids, 'tracks'), kind = own(data, 'kind'), instrument = own(data, 'instrument');
    if (typeof kind !== 'string' || !Object.hasOwn(INSTRUMENTS, kind)) throw new Error('no such instrument: ' + kind);
    // Each instrument has at most so many of them, so it is checked before it is counted.
    const made = INSTRUMENTS[kind](own(instrument, kind));
    for (const [what, most, size] of Object.hasOwn(PARTS, kind) ? PARTS[kind] : []) {
      count[what] += size(made);
      if (count[what] > most) throw new Error(TOO_MANY[what]);
    }
    const out = strip(data, count);
    out.mix.solo = own(own(data, 'mix'), 'solo') === true;
    return {
      id, kind, ...out,
      sends: group(own(data, 'sends'), { reverb: 0, delay: 0 }, RANGES.sends),
      instrument: {
        [kind]: made,
        formant: group(own(instrument, 'formant'), FORMANT, RANGES.formant),
        lfo: lfo(own(instrument, 'lfo')),
      },
    };
  }

  // Everything in a song but its notes, as a new object with nothing missing, nothing more and nothing out of
  // range. Throws a sentence when there is too much of something, or it names what there is not. (A song's file may have
  // more tracks than are played: `most`.)
  function soundOf(song, most = MOST.tracks) {
    const tracks = listOf(own(song, 'tracks')), ids = new Set(), count = { effects: 0, zones: 0, pads: 0, clips: 0 };
    if (tracks.length > most) throw new Error('The song has more than ' + most + ' tracks.');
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

  const api = { MOST, TOO_MANY, RANGES, NO_ROOM, soundsWithRoom, number, group, effectOf, soundOf, own, listOf };
  root.EngineSong = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

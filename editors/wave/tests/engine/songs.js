'use strict';
// Songs for the engine's tests.
const { DEFAULTS: SYNTH } = require('../../src/engine/synth.js');
const { DEFAULTS: FORMANT } = require('../../src/engine/formant.js');
const { DEFAULTS: LFO } = require('../../src/engine/lfo.js');
const { PPQ } = require('../../src/engine/score.js');
const { Random } = require('../../src/engine/random.js');
const { soundOf, MOST } = require('../../src/engine/song.js');
const { targetOf, valueOf } = require('../../src/engine/automation.js');

// A plain track: one sine with no slow edges, in the middle, with no effects. `more` is put over it.
function track(id, more = {}) {
  return {
    id, kind: 'synth', effects: [], sends: { reverb: 0, delay: 0 }, ...more,
    mix: { volume: 0, pan: 0, mute: false, solo: false, ...more.mix },
    instrument: {
      synth: { ...SYNTH, oscillators: [{ on: true, wave: 'sine', octave: 0, level: 1 }], filter: { type: 'low', cutoff: 20000, resonance: 0, envelope: 0, keyTrack: 0 },
        volumeEnvelope: { attack: 0.001, decay: 0.01, sustain: 1, release: 0.01 }, ...more.synth },
      formant: { ...FORMANT, ...more.formant },
      lfo: { ...LFO, ...more.lfo },
    },
  };
}

const strip = (more = {}) => ({ effects: [], ...more, mix: { volume: 0, pan: 0, mute: false, ...more.mix } });

// A song at 120 beats a minute (a beat is 22050 samples) with one pattern of 4 beats. `notes` is
// { track id: [[start, length, key, strength, the rest]] } with times in beats.
function song(tracks, notes = {}, more = {}) {
  const list = (rows) => rows.map(([start, length, key, strength = 1, rest = {}]) => ({ start: start * PPQ, length: length * PPQ, key, strength, ...rest }));
  return {
    seed: 7, tempo: 120, beatsPerBar: 4, swing: 0, tracks,
    patterns: [{ id: 1, bars: 1, notes: Object.fromEntries(Object.entries(notes).map(([id, rows]) => [id, list(rows)])), hits: {} }],
    order: [1],
    returns: { reverb: strip(), delay: strip() },
    master: { ...strip(), limiter: { on: false, ceiling: -1 } },
    ...more,
  };
}

const EFFECTS = [['eq', { lowCut: 80, low: 2, mid: -2, high: 2 }], ['compressor', {}], ['drive', { drive: 0.4 }], ['chorus', {}], ['filter', { cutoff: 9000 }], ['delay', {}], ['reverb', {}]];

// Everything at once: six tracks with all the effects, the formant and LFOs of each shape, sends, two
// returns, and four bars of notes from a seed.
function bigSong(more = {}) {
  const r = new Random(11), shapes = ['sine', 'triangle', 'square', 'random', 'sine', 'random'];
  const tracks = shapes.map((shape, k) => track(k + 1, {
    mix: { volume: -9, pan: (k - 2.5) / 3 },
    sends: { reverb: 0.2 + k * 0.05, delay: 0.15 },
    synth: { ...SYNTH, unison: 4, detune: 24, noise: k === 3 ? 0.2 : 0,
      oscillators: [{ on: true, wave: 'saw', octave: 0, level: 0.8 }, { on: true, wave: 'square', octave: 1, level: 0.5 }],
      filter: { type: 'low', cutoff: 1500, resonance: 0.4, envelope: 2, keyTrack: 0.5 } },
    formant: { mix: k % 2 ? 0.7 : 0, vowel: k * 0.6 },
    lfo: { shape, rate: 0.7 + k, sync: k === 2, beats: 1, depth: 0.5, restart: k === 4, moves: [['vowel', 'cutoff'], ['pitch'], ['volume'], ['cutoff', 'pan'], ['cutoff'], ['pan']][k] },
    effects: EFFECTS.slice(k % 3, (k % 3) + 5).map(([type, settings], i) => ({ id: i + 1, type, on: true, settings })),
  }));
  const notes = Object.fromEntries(tracks.map((t, k) => [t.id, Array.from({ length: 48 }, () => [Math.floor(r.next() * 64) / 4, 0.25 + r.next() * 2, 40 + k * 4 + Math.floor(r.next() * 24), 0.3 + r.next() * 0.7,
    { slide: r.next() < 0.1 ? 5 : 0, repeat: r.next() < 0.1 ? 3 : 1 }])]));
  const base = song(tracks, notes, { swing: 0.3,
    returns: { reverb: strip({ effects: [{ id: 1, type: 'reverb', on: true, settings: { mix: 1 } }], mix: { volume: -6 } }), delay: strip({ effects: [{ id: 1, type: 'delay', on: true, settings: { mix: 1, pingPong: true } }] }) },
    master: { ...strip({ effects: [{ id: 1, type: 'eq', on: true, settings: { low: 1 } }, { id: 2, type: 'compressor', on: true, settings: { threshold: -12 } }] }), limiter: { on: true, ceiling: -1 } }, ...more });
  base.patterns[0].bars = 4;
  return base;
}

// The most a song may ask for (docs/wave-compose.md): six tracks with all 16 voices sounding all the time, 8
// oscillators each, a filter, the formant and every effect, two returns and Master. Rendering it may take
// at most half of real time on John's computer (tools/engine-load.js).
function worstSong({ unison = 4, bars = 8 } = {}) {
  const s = bigSong();
  s.tracks.forEach((t) => {
    t.instrument.synth.unison = unison;
    t.instrument.formant.mix = 0.7;
    t.sends = { reverb: 0.2, delay: 0.2 };
    t.effects = EFFECTS.map(([type, settings], i) => ({ id: i + 1, type, on: true, settings }));
  });
  s.patterns[0].bars = bars;
  s.patterns[0].notes = Object.fromEntries(s.tracks.map((t, k) => [t.id, Array.from({ length: 16 }, (_, i) => ({ start: 0, length: bars * 4 * PPQ, key: 36 + i * 2 + k, strength: 0.3 }))]));
  return s;
}

// The same with samplers and drum kits: three samplers with 16 looped notes each, from a stereo sound that
// lies far from them, and three kits where 24 hits with everything on sound all the time. Its sounds are `sounds`.
function worstRecordedSong({ bars = 8 } = {}) {
  const s = worstSong({ bars }), BEAT = PPQ;
  s.patterns[0].hits = {};
  s.tracks.forEach((t, k) => {
    const { formant, lfo } = t.instrument, filter = { type: 'low', cutoff: 5000, resonance: 0.5, envelope: 2, keyTrack: 1 };
    if (k % 2 === 0) {
      t.kind = 'sampler';
      t.instrument = { sampler: { filter, volumeEnvelope: { sustain: 1 }, zones: [{ sound: 5, root: 47, loop: { on: true, start: 4000, end: 12000, fade: 4000 } }] }, formant, lfo };
      return;
    }
    t.kind = 'drums';
    const pad = { synth: { tone: 200, body: 1, bodyDecay: 10, noise: 0.5, metal: 0.5, bright: 5000, noiseDecay: 10, click: 1 }, drop: { amount: 12, time: 0.5 }, filter, envelope: { attack: 0, decay: 30, release: 1 },
      drive: 0.5, tune: 3, pan: 0.3, sends: { reverb: 0.3, delay: 0.3 } };
    t.instrument = { drums: { pads: Array.from({ length: 24 }, (_, i) => ({ id: i + 1, ...pad, ...(i % 4 ? {} : { source: 'sound', clip: { sound: 5 } }) })) }, formant, lfo };
    delete s.patterns[0].notes[t.id];
    s.patterns[0].hits[t.id] = Array.from({ length: bars }, (_, bar) => Array.from({ length: 24 }, (__, i) => ({ start: bar * 4 * BEAT, length: 1, pad: i + 1, strength: 0.2 }))).flat();
  });
  const sounds = [{ id: 5, sr: 48000, chs: [0, 1].map((side) => Float32Array.from({ length: 48000 * 6 }, (_, i) => 0.3 * Math.sin(i / (11 + side)))) }];
  return { song: s, sounds };
}

// As many drums as there can be, in eight kits, of which one plays: there is much to send when something is changed.
function largeKits() {
  const s = song(Array.from({ length: 8 }, (_, k) => {
    const one = track(k + 1, { mix: { volume: -6 } });
    return { ...one, kind: 'drums', instrument: { drums: { pads: Array.from({ length: 64 }, (__, i) => ({ id: i + 1 })) } } };
  }), {}, { master: { ...strip(), limiter: { on: true, ceiling: -1 } } });
  s.patterns[0].bars = 4;
  s.patterns[0].hits = { 1: Array.from({ length: 64 }, (_, i) => ({ start: (i * PPQ) / 4, length: 1, pad: (i % 64) + 1, strength: 0.5 })) };
  return s;
}

// As many sounds as samplers can have together (MOST.allZones), each sampler with as many layers as it has room for: a note looks for
// its layer and its key among them, and there is much to send when something is changed. Its notes go through all the strengths,
// and play the sound of worstRecordedSong (id 5).
function largeSamplers() {
  const layers = MOST.zones / 128, count = MOST.allZones / MOST.zones;
  const zones = Array.from({ length: 128 }, (_, key) => ({ sound: 5, low: key, high: key, root: key, loop: { on: true, start: 4000, end: 12000, fade: 4000 } }));
  const tracks = Array.from({ length: count }, (_, k) => {
    const { instrument: { formant, lfo }, ...one } = track(k + 1, { mix: { volume: -12 } });
    return { ...one, kind: 'sampler', instrument: { formant, lfo, sampler: { volumeEnvelope: { sustain: 1 }, layers: Array.from({ length: layers }, (__, l) => ({ to: (l + 1) / layers, zones })) } } };
  });
  const notes = Object.fromEntries(tracks.map((t, k) => [t.id, Array.from({ length: 16 }, (_, i) => [i / 4, 1, 40 + k * 7 + i, (1 + (i % layers)) / layers - 0.05])]));
  return song(tracks, notes);
}

// The ids of all the settings in a track that can have a curve (automation.js).
function automatable(track) {
  const ids = [];
  const look = (thing, way) => {
    for (const [key, value] of Object.entries(thing)) {
      const name = Array.isArray(thing) && value && value.id !== undefined ? String(value.id) : key, id = [...way, name].join('.');
      if (way[0] === 'effects' && name === 'settings') look(value, way);
      else if (value && typeof value === 'object') look(value, [...way, name]);
      else if (targetOf(track, id)) ids.push(id);
    }
  };
  look(track, []);
  return ids;
}

// The song with as many curves as there can be, shared out between its tracks. They all move all the time.
function withCurves(song) {
  const { tracks } = soundOf(song), lists = tracks.map(automatable), automation = Object.fromEntries(tracks.map(({ id }) => [id, {}]));
  const length = song.patterns[0].bars * song.beatsPerBar * PPQ;
  let count = 0;
  for (let n = 0; count < MOST.curves && lists.some((list) => n < list.length); n++) {
    lists.forEach((list, k) => {
      if (n >= list.length || count >= MOST.curves) return;
      const target = targetOf(tracks[k], list[n]);
      automation[tracks[k].id][list[n]] = Array.from({ length: 2 * song.patterns[0].bars }, (_, i) => ({ tick: (i * length) / (2 * song.patterns[0].bars), value: valueOf(target, i % 2 ? 0.75 : 0.35) }));
      count++;
    });
  }
  return { song: { ...song, patterns: [{ ...song.patterns[0], automation }, ...song.patterns.slice(1)] }, count };
}

// A song with everything recorded in it: a sampler with two zones, one of them looped, and a kit with both
// kinds of pads. Its sounds are `sounds`.
function recordedSong(more = {}) {
  const sampler = track(1, { mix: { volume: -6 }, sends: { reverb: 0.3, delay: 0 } });
  sampler.kind = 'sampler';
  sampler.instrument = { sampler: { zones: [{ sound: 5, high: 59, root: 50, loop: { on: true, start: 4000, end: 9000, fade: 700 } }, { sound: 6, root: 72, reverse: true }] },
    formant: { mix: 0.4, vowel: 2 }, lfo: { depth: 0.3, moves: ['pitch', 'cutoff'] } };
  const drums = track(2, { mix: { volume: -3, pan: 0.2 } });
  drums.kind = 'drums';
  drums.instrument = { drums: { pads: [
    { id: 1, synth: { tone: 55, body: 1, bodyDecay: 0.4, click: 0.5 }, drop: { amount: 24, time: 0.06 }, drive: 0.3 },
    { id: 2, source: 'sound', clip: { sound: 5, start: 2000, end: 9000 }, tune: 5, sends: { reverb: 0.4, delay: 0 } },
    { id: 3, synth: { body: 0, noise: 0.5, metal: 0.8, bright: 7000 }, choke: 1, pan: -0.5, sends: { reverb: 0, delay: 0.5 } },
  ] } };
  const base = song([sampler, drums], { 1: [[0, 1, 48], [1, 2, 55, 0.6, { slide: 5 }], [2.5, 1, 74], [3, 0.5, 90]] }, {
    returns: { reverb: strip({ effects: [{ id: 1, type: 'reverb', on: true, settings: { mix: 1, decay: 0.6 } }] }), delay: strip({ effects: [{ id: 2, type: 'delay', on: true, settings: { mix: 1 } }] }) },
    master: { ...strip(), limiter: { on: true, ceiling: -1 } }, ...more });
  base.patterns[0].hits = { 2: Array.from({ length: 16 }, (_, i) => ({ start: (i * PPQ) / 4, length: 1, pad: [1, 3, 2, 3][i % 4], strength: i % 2 ? 0.6 : 1 })) };
  const r = new Random(21);
  const sounds = [
    { id: 5, sr: 44100, chs: [Float32Array.from({ length: 20000 }, (_, i) => 0.5 * Math.sin(i / 20) + 0.1 * (r.next() - 0.5))] },
    { id: 6, sr: 32000, chs: [0, 1].map((side) => Float32Array.from({ length: 30000 }, (_, i) => 0.4 * Math.sin(i / (9 + side)) * (1 - i / 30000))) },
  ];
  return { song: base, sounds };
}

module.exports = { track, strip, song, bigSong, worstSong, worstRecordedSong, largeKits, largeSamplers, recordedSong, automatable, withCurves };

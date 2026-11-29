'use strict';
// Songs for the engine's tests.
const { DEFAULTS: SYNTH } = require('../../src/engine/synth.js');
const { DEFAULTS: FORMANT } = require('../../src/engine/formant.js');
const { DEFAULTS: LFO } = require('../../src/engine/lfo.js');
const { PPQ } = require('../../src/engine/score.js');
const { Random } = require('../../src/engine/random.js');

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

module.exports = { track, strip, song, bigSong, worstSong };

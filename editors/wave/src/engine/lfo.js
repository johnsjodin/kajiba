// The LFO: a slow wave that moves other controls by itself. It is a place on the wave and nothing more, so
// it is always the same at the same place in the song. Its chance comes from a seed.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { seedOf } = need('EngineRandom', './random.js');

  const SHAPES = ['sine', 'triangle', 'square', 'random'];
  // How far a control moves at full depth, up and down.
  const REACH = { vowel: 2, cutoff: 3, pitch: 2, volume: 1, pan: 1 }; // vowels, octaves, semitones, all of it, all the way

  // shape; rate in Hz, or in step with the song: one turn in `beats`; depth 0 to 1; moves: what it moves
  // (names from REACH); restart: start anew with each note, instead of with the song.
  const DEFAULTS = { shape: 'sine', sync: false, rate: 1, beats: 4, depth: 0, moves: ['cutoff'], restart: false };

  // The wave's value, -1 to 1, after this many turns. Sine and triangle rise from 0. Random holds one value
  // for each turn.
  function valueAt(shape, turns, seed) {
    const whole = Math.floor(turns), part = turns - whole;
    if (shape === 'triangle') return part < 0.25 ? part * 4 : part < 0.75 ? 2 - part * 4 : part * 4 - 4;
    if (shape === 'square') return part < 0.5 ? 1 : -1;
    if (shape === 'random') return seedOf(seed, whole) / 2147483648 - 1;
    return Math.sin(2 * Math.PI * part);
  }

  // How many turns it makes in a second.
  const turnsPerSecond = (s, tempo) => (s.sync ? tempo / 60 / Math.max(1 / 64, s.beats) : s.rate);

  const api = { valueAt, turnsPerSecond, DEFAULTS, SHAPES, REACH };
  root.EngineLfo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

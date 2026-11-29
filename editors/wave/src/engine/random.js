// Chance that is the same every time: a seed gives a row of numbers. Nothing in the engine may use
// Math.random or the clock, or a song would not sound the same twice. Like every file in engine/ it has
// no browser APIs: it runs in an AudioWorklet (live), in a Worker (Render) and in node (tests).
(function (root) {
  'use strict';

  // One 32-bit step (mulberry32's mixing), as an unsigned number.
  function mix(x) {
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  // A seed made of several whole numbers, such as the song's seed, the track, where a note starts and its
  // key. It depends only on them, so a note is the same whatever was played before it.
  function seedOf(...parts) {
    let h = 0x9e3779b9;
    for (const part of parts) h = mix((Math.imul(h, 31) + (part | 0) + 0x6d2b79f5) | 0);
    return h;
  }

  // Numbers from 0 up to 1. `state` can be read and set.
  class Random {
    constructor(seed) { this.state = seed >>> 0; }

    next() {
      this.state = (this.state + 0x6d2b79f5) >>> 0;
      return mix(this.state) / 4294967296;
    }
  }

  const api = { Random, seedOf };
  root.EngineRandom = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

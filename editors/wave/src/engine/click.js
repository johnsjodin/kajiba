// The metronome: a short, soft knock, like a stick on wood, and a little higher on the first beat of a bar.
// Only what is played live has it. It comes after Master, so it changes nothing in the song.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { calm } = need('EngineFilters', './filters.js');

  const LEVEL = 0.16, SECONDS = 0.012; // how long it takes to die away to about a third
  const FIRST = 1050, OTHER = 780; // Hz

  class Click {
    constructor(rate) {
      this.rate = rate;
      this.fade = Math.exp(-1 / (SECONDS * rate));
      this.reset();
    }

    reset() {
      this.level = 0;
      this.rise = 0; // it rises for a millisecond, so that it starts with a knock and not a crack
      this.turn = 0;
      this.step = 0;
    }

    strike(first) {
      this.level = LEVEL;
      this.rise = 0;
      this.turn = 0;
      this.step = (2 * Math.PI * (first ? FIRST : OTHER)) / this.rate;
    }

    // Adds it to two arrays.
    render(L, R, from, to) {
      if (this.level === 0) return;
      const up = 1000 / this.rate;
      for (let i = from; i < to; i++) {
        this.rise = Math.min(1, this.rise + up);
        const x = Math.sin(this.turn) * this.level * this.rise;
        L[i] += x;
        R[i] += x;
        this.turn += this.step;
        this.level = calm(this.level * this.fade);
      }
    }
  }

  const api = { Click };
  root.EngineClick = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

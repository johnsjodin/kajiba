// How a sound rises when a key is pressed and falls when it is let go: attack, decay, sustain, release. (A drum
// also has a hold, between its attack and its decay.)
// Worked out a few samples at a time (`advance`), not for every sample.
(function (root) {
  'use strict';

  // A fall has come this close to where it is going when its time is up.
  const CLOSE = Math.log(100); // within 1 %
  const SILENT = 1e-4; // -80 dB: the note is over
  const CUT_SECONDS = 0.005; // a note cut off early still fades this long, in a straight line: a fall that
  // starts fast, as a release does, is so steep in this short time that it clicks (measured)

  const OFF = 0, ATTACK = 1, DECAY = 2, RELEASE = 3, CUT = 4, HOLD = 5;

  // The part of the way covered in `n` samples of a fall that takes `seconds`.
  const part = (n, seconds, rate) => (seconds > 0 ? 1 - Math.exp((-n * CLOSE) / (seconds * rate)) : 1);

  class Envelope {
    constructor(rate) {
      this.rate = rate;
      this.stage = OFF;
      this.value = 0;
      this.cutFrom = 0; // where it was when it was cut off
      this.held = 0; // how many samples it has been held at the top
    }

    get on() { return this.stage !== OFF; }

    start() {
      this.stage = ATTACK;
      this.value = 0;
    }

    // The key was let go. A note that is already falling keeps falling.
    release() {
      if (this.stage === ATTACK || this.stage === HOLD || this.stage === DECAY) this.stage = RELEASE;
    }

    // Ends as fast as it can without a click.
    cut() {
      if (this.stage === OFF || this.stage === CUT) return;
      this.stage = CUT;
      this.cutFrom = this.value;
    }

    stop() {
      this.stage = OFF;
      this.value = 0;
    }

    // Moves `n` samples on with { attack, hold (or none), decay, sustain, release } (seconds, sustain 0 to 1) and gives the
    // value there. The attack is a straight line; the falls start fast and slow down, as in an instrument.
    advance(n, shape) {
      if (this.stage === ATTACK) {
        this.value += shape.attack > 0 ? n / (shape.attack * this.rate) : 1;
        if (this.value >= 1) {
          this.value = 1;
          this.held = 0;
          this.stage = shape.hold > 0 ? HOLD : DECAY;
        }
      } else if (this.stage === HOLD) {
        this.held += n;
        if (this.held >= shape.hold * this.rate) this.stage = DECAY;
      } else if (this.stage === DECAY) {
        this.value += (shape.sustain - this.value) * part(n, shape.decay, this.rate);
        if (shape.sustain < SILENT && this.value < SILENT) this.stop(); // nothing is left to hold
      } else if (this.stage === RELEASE) {
        this.value -= this.value * part(n, shape.release, this.rate);
        if (this.value < SILENT) this.stop();
      } else if (this.stage === CUT) {
        this.value -= (this.cutFrom * n) / (CUT_SECONDS * this.rate);
        if (this.value < SILENT) this.stop();
      }
      return this.value;
    }
  }

  const api = { Envelope, SILENT, CUT_SECONDS };
  root.EngineEnvelope = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

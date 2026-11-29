// The vowel filter: five bands where a throat makes a voice louder, for A, E, I, O and U. It is what makes
// strings or a synth sound like a choir. One for each track, in stereo.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Svf, Ramp, SLOW, BLOCK, STEP, clamp, gainOf } = need('EngineFilters', './filters.js');

  const VOWELS = ['A', 'E', 'I', 'O', 'U'];
  const BANDS = 5;
  // The tenor in the Csound manual's "Formant Values" (csound.com/docs/manual/MiscFormants.html, checked
  // 2026-11-29): each band's middle (Hz), level (dB) and width (Hz).
  const TABLE = {
    A: [[650, 0, 80], [1080, -6, 90], [2650, -7, 120], [2900, -8, 130], [3250, -22, 140]],
    E: [[400, 0, 70], [1700, -14, 80], [2600, -12, 100], [3200, -14, 120], [3580, -20, 120]],
    I: [[290, 0, 40], [1870, -15, 90], [2800, -18, 100], [3250, -20, 120], [3540, -30, 120]],
    O: [[400, 0, 70], [800, -10, 80], [2600, -12, 100], [2800, -12, 130], [3000, -26, 135]],
    U: [[350, 0, 40], [600, -20, 60], [2700, -17, 100], [2900, -14, 120], [3300, -26, 120]],
  };
  // The bands take most of the sound away, so they are lifted to sound about as loud as what went in
  // (measured with a saw from A2 to A4, the mean over the vowels: tests/engine/effects.test.js).
  const LIFT = gainOf(12);

  // mix 0 to 1, vowel 0 (A) to 4 (U) and between, size in semitones (below 0 is a larger throat),
  // glide in seconds: how long a change of vowel takes.
  const DEFAULTS = { mix: 0, vowel: 0, size: 0, glide: 0.1 };

  // The bands at a place between two vowels: their middles and widths move evenly in pitch, levels in dB.
  // Puts [hz, gain, width] for each band after each other in `out`.
  function bandsAt(vowel, size, out) {
    const at = clamp(vowel, 0, VOWELS.length - 1), low = Math.min(VOWELS.length - 2, Math.floor(at)), part = at - low;
    const from = TABLE[VOWELS[low]], to = TABLE[VOWELS[low + 1]], scale = Math.pow(2, size / 12);
    for (let b = 0; b < BANDS; b++) {
      out[b * 3] = from[b][0] * Math.pow(to[b][0] / from[b][0], part) * scale;
      out[b * 3 + 1] = gainOf(from[b][1] + (to[b][1] - from[b][1]) * part);
      out[b * 3 + 2] = from[b][2] * Math.pow(to[b][2] / from[b][2], part) * scale;
    }
    return out;
  }

  class Formant {
    constructor(rate, settings = DEFAULTS) {
      this.rate = rate;
      this.left = Array.from({ length: BANDS }, () => new Svf(rate));
      this.right = Array.from({ length: BANDS }, () => new Svf(rate));
      this.wetL = new Float64Array(BLOCK);
      this.wetR = new Float64Array(BLOCK);
      this.bands = new Float64Array(BANDS * 3);
      this.gains = new Float64Array(BANDS); // each band's at the end of the last step
      this.vowelShift = 0; // for the LFO and automation
      this.mix = new Ramp(SLOW); // turned on faster, its narrow bands click as they start in the middle of a sound
      this.set(settings);
      this.reset();
    }

    set(settings) { this.settings = settings; }

    reset() {
      this.vowelShift = 0; // what it was when it was played last would be heard in the next one's start
      this.mix.reset();
      this.empty();
      this.vowel = this.settings.vowel;
      this.shape(this.vowel + this.vowelShift, this.settings.size);
      for (let b = 0; b < BANDS; b++) this.gains[b] = this.bands[b * 3 + 1] * LIFT;
    }

    empty() {
      for (let b = 0; b < BANDS; b++) { this.left[b].reset(); this.right[b].reset(); }
    }

    // Puts the bands where this vowel and size have them.
    shape(vowel, size) {
      const { bands, left, right } = this;
      this.shapedVowel = vowel;
      this.shapedSize = size;
      bandsAt(vowel, size, bands);
      for (let b = 0; b < BANDS; b++) {
        left[b].setBand(bands[b * 3], bands[b * 3 + 2]);
        right[b].setBand(bands[b * 3], bands[b * 3 + 2]);
      }
    }

    process(L, R, from, to) {
      const { settings: s, wetL, wetR } = this;
      const goal = clamp(s.mix, 0, 1), slope = this.mix.slope(goal, to - from);
      let mix = this.mix.value;
      if (goal === 0 && mix === 0) {
        this.vowel = s.vowel;
        return;
      }
      wetL.fill(0, from, to);
      wetR.fill(0, from, to);
      for (let at = from; at < to; at += STEP) this.addBands(L, R, at, Math.min(to, at + STEP));
      for (let i = from; i < to; i++) {
        mix += slope;
        L[i] += (wetL[i] - L[i]) * mix;
        R[i] += (wetR[i] - R[i]) * mix;
      }
      this.mix.done();
      if (this.mix.value === 0) this.empty(); // what they remember is old when it is turned on again
    }

    // One step: the vowel glides on, and the bands are added to the wet sound.
    addBands(L, R, from, to) {
      const { settings: s, wetL, wetR, bands, gains, left, right } = this, n = to - from;
      this.vowel += (s.vowel - this.vowel) * (s.glide > 0 ? 1 - Math.exp((-n * 4.6) / (s.glide * this.rate)) : 1);
      if (Math.abs(s.vowel - this.vowel) < 1e-6) this.vowel = s.vowel;
      const vowel = this.vowel + this.vowelShift;
      if (vowel !== this.shapedVowel || s.size !== this.shapedSize) this.shape(vowel, s.size);
      for (let b = 0; b < BANDS; b++) {
        const gain = gains[b], goal = bands[b * 3 + 1] * LIFT, slope = (goal - gain) / n;
        left[b].add(L, wetL, gain, slope, from, to);
        right[b].add(R, wetR, gain, slope, from, to);
        gains[b] = goal;
      }
    }
  }

  const api = { Formant, DEFAULTS, VOWELS, TABLE, bandsAt };
  root.EngineFormant = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

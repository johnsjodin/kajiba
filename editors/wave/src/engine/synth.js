// The synth: two oscillators with unison and noise for each note, on the voices all instruments have
// (voices.js). Stereo. The formant and the effects come after it and belong to the track.
// Makes no objects while it plays: cleaning up memory on the audio thread is heard as breaks.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const Waves = need('EngineWaves', './waves.js');
  const { Voices, STEP, POLYPHONY, hz } = need('EngineVoices', './voices.js');

  const OSCILLATORS = 2;
  const MAX_UNISON = 7;
  const PER_VOICE = OSCILLATORS * MAX_UNISON;
  const WIDTH = 0.7; // how far out to the sides the outermost unison copies are

  // A new synth's settings. Times in seconds, levels 0 to 1, cutoff in Hz, detune in cents.
  const DEFAULTS = {
    oscillators: [
      { on: true, wave: 'saw', octave: 0, level: 0.8 },
      { on: false, wave: 'square', octave: 0, level: 0.5 },
    ],
    noise: 0,
    unison: 1,
    detune: 12, // from the lowest copy to the highest
    filter: { type: 'low', cutoff: 8000, resonance: 0.1, envelope: 0, keyTrack: 0 }, // envelope: octaves, up or down
    volumeEnvelope: { attack: 0.005, decay: 0.2, sustain: 0.8, release: 0.2 },
    filterEnvelope: { attack: 0.005, decay: 0.3, sustain: 0.3, release: 0.3 },
  };

  class Synth extends Voices {
    constructor(rate, settings = DEFAULTS) {
      super(rate, settings, { phases: PER_VOICE }); // where each copy is in its wave's table
      this.tables = Waves.all();
      this.phases = new Float64Array(PER_VOICE);
      this.state = 0;
    }

    // Chance decides where each copy of a wave starts.
    startSource(v) {
      for (let i = 0; i < PER_VOICE; i++) v.phase[i] = v.random.next() * Waves.SIZE;
    }

    keepSource(v) {
      this.phases.set(v.phase);
      this.state = v.random.state;
    }

    backSource(v) {
      v.phase.set(this.phases);
      v.random.state = this.state;
    }

    // The oscillators and the noise of one voice, as these settings have them, in `left` and `right`.
    addSources(v, s, base, n) {
      const { left, right } = this;
      left.fill(0, 0, n);
      right.fill(0, 0, n);
      const unison = Math.min(MAX_UNISON, Math.max(1, Math.round(s.unison)));
      const even = 1 / Math.sqrt(unison);
      for (let o = 0; o < OSCILLATORS; o++) {
        const osc = s.oscillators[o];
        if (!osc || !osc.on || !(osc.level > 0)) continue;
        const tables = this.tables[osc.wave];
        for (let u = 0; u < unison; u++) {
          const place = unison > 1 ? u / (unison - 1) - 0.5 : 0; // -0.5 to 0.5
          const step = (base * Math.pow(2, osc.octave + (place * s.detune) / 1200) * Waves.SIZE) / this.rate;
          if (step >= Waves.SIZE / 2) continue; // above what can be heard at all
          const side = place * 2 * WIDTH;
          const level = osc.level * even;
          this.addWave(tables[Waves.levelFor(step)], v.phase, o * MAX_UNISON + u, step,
            level * Math.sqrt(1 - side), level * Math.sqrt(1 + side), n);
        }
      }
      if (s.noise > 0) this.addNoise(v.random, s.noise, n);
    }

    // One oscillator added to the voice. The innermost loop of the whole engine.
    addWave(table, phases, index, step, gainL, gainR, n) {
      const { left, right } = this;
      let at = phases[index];
      for (let i = 0; i < n; i++) {
        const k = at | 0;
        const a = table[k];
        const x = a + (table[k + 1] - a) * (at - k);
        left[i] += x * gainL;
        right[i] += x * gainR;
        at += step;
        if (at >= Waves.SIZE) at -= Waves.SIZE;
      }
      phases[index] = at;
    }

    addNoise(random, level, n) {
      const { left, right } = this;
      for (let i = 0; i < n; i++) {
        const x = (random.next() * 2 - 1) * level;
        left[i] += x;
        right[i] += x;
      }
    }
  }

  const api = { Synth, DEFAULTS, STEP, POLYPHONY, MAX_UNISON, hz };
  root.EngineSynth = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

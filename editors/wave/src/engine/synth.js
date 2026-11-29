// The synth: two oscillators with unison, noise, a filter and two envelopes for each note. Stereo.
// The formant and the effects come after it and belong to the track (engine/formant.js, engine/effects).
// Makes no objects while it plays: cleaning up memory on the audio thread is heard as breaks.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Random } = need('EngineRandom', './random.js');
  const Waves = need('EngineWaves', './waves.js');
  const { Envelope } = need('EngineEnvelope', './envelope.js');
  const { calm, BLOCK } = need('EngineFilters', './filters.js');

  const STEP = 16; // the envelopes and the filter are worked out anew this often
  const POLYPHONY = 16; // notes at once
  const SPARE = 8; // more voices, for notes that were cut off and are fading out
  const OSCILLATORS = 2;
  const MAX_UNISON = 7;
  const PER_VOICE = OSCILLATORS * MAX_UNISON;
  const LOUDNESS = 0.25; // one note at full strength, so that a chord has room
  const WIDTH = 0.7; // how far out to the sides the outermost unison copies are
  const LOWEST = 20, HIGHEST = 0.45; // the filter's cutoff: from this many Hz to this part of the sample rate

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

  const hz = (key) => 440 * Math.pow(2, (key - 69) / 12);

  // A filter gives out this much of its input, minus this much (times its k) of the band, plus this much of
  // the low part.
  const inputOf = (type) => (type === 'high' ? 1 : 0);
  const bandOf = (type) => (type === 'high' ? 1 : type === 'band' ? -1 : 0);
  const lowOf = (type) => (type === 'high' ? -1 : type === 'low' ? 1 : 0);

  class Voice {
    constructor(rate) {
      this.volume = new Envelope(rate);
      this.bright = new Envelope(rate);
      this.phase = new Float64Array(PER_VOICE); // in table places
      this.random = new Random(0);
      this.id = -1;
      this.key = 0;
      this.strength = 0;
      this.age = 0; // a higher number is a newer note
      this.held = false;
      this.left = Infinity; // samples until it lets go by itself
      this.length = Infinity;
      this.played = 0; // samples since it started
      this.slide = 0; // semitones its pitch moves over its length
      this.cutOff = false; // made to stop for a newer note
      this.gain = 0; // the volume at the end of the last step
      this.l1 = this.l2 = this.r1 = this.r2 = 0; // the filter's memory, left and right
    }
  }

  class Synth {
    constructor(rate, settings = DEFAULTS) {
      this.rate = rate;
      this.tables = Waves.all();
      this.voices = Array.from({ length: POLYPHONY + SPARE }, () => new Voice(rate));
      this.left = new Float64Array(BLOCK);
      this.right = new Float64Array(BLOCK);
      this.oldL = new Float64Array(BLOCK);
      this.oldR = new Float64Array(BLOCK);
      this.phases = new Float64Array(PER_VOICE);
      this.settings = null;
      this.before = null; // the settings that are fading out, and whether they are in this block
      this.fading = false;
      this.count = 0;
      this.bend = 0; // semitones
      this.shiftFrom = this.shiftTo = 0; // octaves the cutoff is moved, at the start and the end of the block
      this.set(settings);
    }

    // New settings. While it plays (with move() before each block) they take over from the old ones over
    // the next block: at once, another level, wave or number of copies would click.
    set(settings) {
      // What is heard now is what fades out: the old settings, unless a block has already faded them out.
      if (this.settings && (this.fading || !this.before)) this.before = this.settings;
      this.settings = settings;
      this.fading = false;
    }

    // For what moves the sound from outside (the LFO), once before each block: semitones, and octaves the
    // cutoff has moved when the block ends.
    move(bend, cutoffShift) {
      if (this.fading) this.before = null;
      this.fading = this.before !== null;
      this.bend = bend;
      this.shiftFrom = this.shiftTo;
      this.shiftTo = cutoffShift;
    }

    // Notes sounding, not counting those that were cut off.
    get playing() {
      let n = 0;
      for (const v of this.voices) if (v.held) n++;
      return n;
    }

    // Starts a note. `seed` decides where its waves start. It lets go by itself after `length` samples, or
    // when noteOff is given its `id`. Its pitch moves `slide` semitones over its length, of which `played`
    // samples have gone already. With all voices in use the oldest note is cut off, one that has been let
    // go first.
    noteOn(id, key, strength, seed, length = Infinity, slide = 0, played = 0) {
      let sounding = 0, oldest = null, free = null, quietest = this.voices[0];
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (!v.volume.on) { if (!free) free = v; continue; }
        if (v.gain < quietest.gain) quietest = v;
        if (v.cutOff) continue;
        sounding++;
        if (!oldest || (oldest.held && !v.held) || (oldest.held === v.held && v.age < oldest.age)) oldest = v;
      }
      if (sounding >= POLYPHONY) {
        oldest.volume.cut();
        oldest.cutOff = true;
        oldest.held = false;
      }
      const v = free || quietest;
      v.id = id;
      v.key = key;
      v.strength = strength;
      v.age = ++this.count;
      v.held = true;
      v.length = length;
      v.left = length - played;
      v.played = played;
      v.slide = length === Infinity ? 0 : slide;
      v.cutOff = false;
      v.gain = 0;
      v.l1 = v.l2 = v.r1 = v.r2 = 0;
      v.random.state = seed >>> 0;
      for (let i = 0; i < PER_VOICE; i++) v.phase[i] = v.random.next() * Waves.SIZE;
      v.volume.start();
      v.bright.start();
    }

    noteOff(id) {
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (v.id === id && v.held) this.letGo(v);
      }
    }

    letGo(v) {
      v.held = false;
      v.left = Infinity;
      v.volume.release();
      v.bright.release();
    }

    // Lets every note go, as when the keys are released.
    releaseAll() {
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i].held) this.letGo(this.voices[i]);
    }

    // Silent at once, with nothing left in memory.
    reset() {
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        v.volume.stop();
        v.bright.stop();
        v.held = v.cutOff = false;
        v.gain = 0;
      }
      this.count = 0;
      this.bend = this.shiftFrom = this.shiftTo = 0;
      this.before = null;
      this.fading = false;
    }

    // Adds the sound from place `from` up to `to` (at most BLOCK) in two arrays.
    render(outL, outR, from, to) {
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        let at = from;
        if (v.volume.on && v.left <= to - from) {
          at = from + v.left;
          if (at > from) this.renderVoice(v, outL, outR, from, at - from);
          this.letGo(v);
        }
        if (v.volume.on && at < to) this.renderVoice(v, outL, outR, at, to - at);
      }
    }

    renderVoice(v, outL, outR, from, n) {
      const { left, right, settings, before } = this;
      const base = hz(v.key + this.bend + (v.slide ? v.slide * Math.min(1, v.played / v.length) : 0));
      v.played += n;
      v.left -= n;
      if (this.fading) {
        // Both from the same place in their waves, and the noise from the same place in its row.
        const { oldL, oldR, phases } = this, { state } = v.random;
        phases.set(v.phase);
        this.addSources(v, before, base, n);
        for (let i = 0; i < n; i++) {
          oldL[i] = left[i];
          oldR[i] = right[i];
        }
        v.phase.set(phases);
        v.random.state = state;
        this.addSources(v, settings, base, n);
        for (let i = 0; i < n; i++) {
          const now = (from + i + 1) / BLOCK;
          left[i] = oldL[i] + (left[i] - oldL[i]) * now;
          right[i] = oldR[i] + (right[i] - oldR[i]) * now;
        }
      } else {
        this.addSources(v, settings, base, n);
      }
      this.filterAndAdd(v, outL, outR, from, n);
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

    // The filter (a state variable filter, which stays stable while its cutoff moves) and the volume.
    filterAndAdd(v, outL, outR, from, n) {
      const { left, right, rate } = this;
      const { filter, volumeEnvelope, filterEnvelope } = this.settings;
      const old = this.fading ? this.before.filter : filter;
      const loud = LOUDNESS * v.strength;
      const k0 = 2 - 1.96 * Math.min(1, Math.max(0, old.resonance)), k1 = 2 - 1.96 * Math.min(1, Math.max(0, filter.resonance));
      // How much of each part, from the old filter's to the new one's.
      const slope0 = (inputOf(filter.type) - inputOf(old.type)) / BLOCK, slope1 = (bandOf(filter.type) - bandOf(old.type)) / BLOCK, slope2 = (lowOf(filter.type) - lowOf(old.type)) / BLOCK;
      let m0 = inputOf(old.type) + slope0 * from, m1 = bandOf(old.type) + slope1 * from, m2 = lowOf(old.type) + slope2 * from;
      const open0 = Math.log2(Math.max(LOWEST, old.cutoff)) + (old.keyTrack * (v.key - 60)) / 12 + this.shiftFrom;
      const open1 = Math.log2(Math.max(LOWEST, filter.cutoff)) + (filter.keyTrack * (v.key - 60)) / 12 + this.shiftFrom;
      const shift = (this.shiftTo - this.shiftFrom) / BLOCK; // for each sample, from the block's start
      let { gain, l1, l2, r1, r2 } = v;
      for (let start = 0; start < n; start += STEP) {
        const end = Math.min(n, start + STEP);
        const now = (from + end) / BLOCK, k = k0 + (k1 - k0) * now;
        const octaves = old.envelope + (filter.envelope - old.envelope) * now;
        const cutoff = Math.pow(2, open0 + (open1 - open0) * now + shift * (from + end) + octaves * v.bright.advance(end - start, filterEnvelope));
        const g = Math.tan((Math.PI * Math.min(HIGHEST * rate, Math.max(LOWEST, cutoff))) / rate);
        const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
        const slope = (v.volume.advance(end - start, volumeEnvelope) * loud - gain) / (end - start);
        for (let i = start; i < end; i++) {
          gain += slope;
          m0 += slope0;
          m1 += slope1;
          m2 += slope2;
          const xl = left[i], xr = right[i];
          const l3 = xl - l2, bandL = a1 * l1 + a2 * l3, lowL = l2 + a2 * l1 + a3 * l3;
          l1 = 2 * bandL - l1;
          l2 = 2 * lowL - l2;
          const r3 = xr - r2, bandR = a1 * r1 + a2 * r3, lowR = r2 + a2 * r1 + a3 * r3;
          r1 = 2 * bandR - r1;
          r2 = 2 * lowR - r2;
          outL[from + i] += (m0 * xl - m1 * k * bandL + m2 * lowL) * gain;
          outR[from + i] += (m0 * xr - m1 * k * bandR + m2 * lowR) * gain;
        }
        if (!v.volume.on) break; // faded out: the rest is silence
      }
      v.gain = gain;
      v.l1 = calm(l1); v.l2 = calm(l2); v.r1 = calm(r1); v.r2 = calm(r2);
      if (!v.volume.on) { v.held = v.cutOff = false; v.gain = 0; }
    }
  }

  const api = { Synth, DEFAULTS, STEP, POLYPHONY, MAX_UNISON, hz };
  root.EngineSynth = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

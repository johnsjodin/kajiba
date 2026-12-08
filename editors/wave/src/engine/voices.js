// What every instrument is built on: its voices, with an envelope, a filter and the filter's own envelope each.
// Which voice plays a note, when it lets go, and how new settings take over without a click. An instrument
// adds its sources: the synth's waves (synth.js), recorded sounds (sampler.js) or drums (drums.js).
// Makes no objects while it plays: cleaning up memory on the audio thread is heard as breaks.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Random } = need('EngineRandom', './random.js');
  const { Envelope } = need('EngineEnvelope', './envelope.js');
  const { calm, BLOCK } = need('EngineFilters', './filters.js');

  const STEP = 16; // the envelopes and the filter are worked out anew this often
  const POLYPHONY = 16; // notes at once
  const SPARE = 8; // more voices, for notes that were cut off and are fading out
  const LOWEST = 20, HIGHEST = 0.45; // the filter's cutoff: from this many Hz to this part of the sample rate
  // At its highest cutoff (20 kHz) the filter lets a recorded sound through as it is: where it really was there, it took
  // 0.7 dB of 15 kHz (measured 2026-11-29). So from 14 kHz the cutoff goes on evenly to almost half the sample
  // rate. These are octaves (log2 of Hz). What is calculated has far more up there, and stays as it was made.
  const OPENS = Math.log2(14000), OPEN = Math.log2(20000), TOP = 0.499;

  const stretchAt = (rate) => Math.max(0, (Math.log2(TOP * rate) - OPEN) / (OPEN - OPENS)); // how much further it goes on for each octave
  const stretched = (octave, stretch) => (octave > OPENS ? octave + (octave - OPENS) * stretch : octave);
  // Where the filter really is for a recorded sound (Hz).
  const openedTo = (cutoff, rate) => Math.min(TOP * rate, Math.pow(2, stretched(Math.log2(cutoff), stretchAt(rate))));

  const hz = (key) => 440 * Math.pow(2, (key - 69) / 12);

  // A filter gives out this much of its input, minus this much (times its k) of the band, plus this much of
  // the low part.
  const inputOf = (type) => (type === 'high' ? 1 : 0);
  const bandOf = (type) => (type === 'high' ? 1 : type === 'band' ? -1 : 0);
  const lowOf = (type) => (type === 'high' ? -1 : type === 'low' ? 1 : 0);

  class Voice {
    constructor(rate, phases) {
      this.volume = new Envelope(rate);
      this.bright = new Envelope(rate);
      this.phase = new Float64Array(phases); // where its sources are
      this.random = new Random(0);
      this.id = -1;
      this.key = 0;
      this.strength = 0;
      this.age = 0; // a higher number is a newer note
      this.held = false;
      this.whole = false; // it sounds to its end, however long its note is
      this.left = Infinity; // samples until it lets go by itself
      this.length = Infinity;
      this.played = 0; // samples since it started
      this.slide = 0; // semitones its pitch moves over its length
      this.cutOff = false; // made to stop for a newer note, or because its sound has ended
      this.gain = 0; // the volume at the end of the last step
      this.l1 = this.l2 = this.r1 = this.r2 = 0; // the filter's memory, left and right
      this.layer = 0; // the layer of strength it plays a sampler's zone or a pad's clip of (sampler.js, drums.js)
      this.take = 0; // which take of that zone or clip it plays: 0 is its own sound (takeOf, sampler.js)
      this.what = -1; // which of its instrument's parts it plays: a zone, or a pad's id
      this.part = null; // the settings it was played with last (partOf), to fade out with when they are gone
      this.sound = null; // the recorded sound it plays (recorded.js), its id, and which of its sizes
      this.soundId = 0;
      this.size = 0;
      this.ended = false; // it has come to the end of that
    }
  }

  // `settings` has at least filter, volumeEnvelope and filterEnvelope, or partOf() gives what has. An
  // instrument has these of its own:
  //   startSource(v)                    a note starts: where its sources begin
  //   addSources(v, settings, base, n)  puts n samples of them in `left` and `right`, for the pitch `base` (Hz)
  //   keepSource(v), backSource(v)      remembers where they are, and goes back there
  class Voices {
    // `phases` is how many numbers the sources of a voice keep, and `loudness` how loud one note is at full
    // strength, so that a chord has room.
    constructor(rate, settings, { phases = 1, loudness = 0.25, polyphony = POLYPHONY } = {}) {
      this.rate = rate;
      this.stretch = stretchAt(rate);
      this.loudness = loudness;
      this.polyphony = polyphony;
      this.voices = Array.from({ length: polyphony + SPARE }, () => new Voice(rate, phases));
      this.left = new Float64Array(BLOCK);
      this.right = new Float64Array(BLOCK);
      this.oldL = new Float64Array(BLOCK);
      this.oldR = new Float64Array(BLOCK);
      this.settings = null;
      this.before = null; // the settings that are fading out, and whether they are in this block
      this.fading = false;
      this.count = 0;
      this.bend = 0; // semitones
      this.shiftFrom = this.shiftTo = 0; // octaves the cutoff is moved, at the start and the end of the block
      this.set(settings);
    }

    // Settings made ready to be played, and the same ones worked out again after something in `settings` has
    // changed, without making anything. (Most instruments play them as they are.)
    make(settings) { return settings; }
    remake() {}

    set(settings) { this.use(this.make(settings)); }

    // New settings that have been made ready. While it plays (with move() before each block) they take over from
    // the old ones over the next block: at once, another level, wave or number of copies would click. The
    // old ones are not used any more after two blocks.
    use(settings) {
      // What is heard now is what fades out: the old settings, unless a block has already faded them out.
      if (this.settings && (this.fading || !this.before)) this.before = this.settings;
      this.settings = settings;
      this.fading = false;
    }

    // The part of the settings that a voice plays (the same for all of them, unless an instrument says
    // something else), or null when it is not there.
    partOf(settings) { return settings; }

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

    // Starts a note. `seed` decides its chance. It lets go by itself after `length` samples, or when noteOff is
    // given its `id`. Its pitch moves `slide` semitones over its length, of which `played` samples have gone
    // already. With all voices in use the oldest note is cut off, one that has been let go first.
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
      if (sounding >= this.polyphony) this.cut(oldest);
      const v = free || quietest;
      v.id = id;
      v.key = key;
      v.strength = strength;
      v.age = ++this.count;
      v.held = true;
      v.whole = false;
      v.length = length;
      v.left = length - played;
      v.played = played;
      v.slide = length === Infinity ? 0 : slide;
      v.cutOff = false;
      v.ended = false;
      v.part = null;
      v.gain = 0;
      v.l1 = v.l2 = v.r1 = v.r2 = 0;
      v.random.state = seed >>> 0;
      v.volume.start();
      v.bright.start();
      this.startSource(v);
    }

    noteOff(id) {
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (v.id === id && v.held && !v.whole) this.letGo(v);
      }
    }

    letGo(v) {
      v.held = false;
      v.left = Infinity;
      v.volume.release();
      v.bright.release();
    }

    // Ends a voice as fast as it can without a click.
    cut(v) {
      v.volume.cut();
      v.cutOff = true;
      v.held = false;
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
        v.sound = v.part = null;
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

    // The pitch of a voice now, in Hz.
    pitchOf(v) { return hz(v.key + this.bend + (v.slide ? v.slide * Math.min(1, v.played / v.length) : 0)); }

    renderVoice(v, outL, outR, from, n) {
      const { left, right } = this;
      let settings = this.partOf(this.settings, v);
      if (settings) {
        v.part = settings;
      } else {
        settings = v.part;
        if (!v.cutOff) this.cut(v);
      }
      if (!settings) { // it was gone before it was heard
        this.silence(v);
        return;
      }
      const before = (this.fading && this.partOf(this.before, v)) || settings;
      const base = this.pitchOf(v, settings);
      v.played += n;
      v.left -= n;
      if (before !== settings) {
        // Both from the same place in their sources, and the noise from the same place in its row.
        const { oldL, oldR } = this;
        this.keepSource(v);
        this.addSources(v, before, base, n);
        for (let i = 0; i < n; i++) {
          oldL[i] = left[i];
          oldR[i] = right[i];
        }
        this.backSource(v);
        this.addSources(v, settings, base, n);
        for (let i = 0; i < n; i++) {
          const now = (from + i + 1) / BLOCK;
          left[i] = oldL[i] + (left[i] - oldL[i]) * now;
          right[i] = oldR[i] + (right[i] - oldR[i]) * now;
        }
      } else {
        this.addSources(v, settings, base, n);
      }
      this.filterAndAdd(v, settings, before, outL, outR, from, n);
      if (v.ended && !v.cutOff) this.cut(v);
    }

    silence(v) {
      v.volume.stop();
      v.held = v.cutOff = false;
      v.gain = 0;
      v.sound = v.part = null; // a sound that has been replaced can be let go
    }

    // The filter (a state variable filter, which stays stable while its cutoff moves) and the volume.
    filterAndAdd(v, settings, before, outL, outR, from, n) {
      const { left, right, rate } = this;
      const stretch = v.sound ? this.stretch : 0, highest = (v.sound ? TOP : HIGHEST) * rate;
      const { filter, volumeEnvelope, filterEnvelope } = settings;
      const old = before.filter;
      const loud = this.loudness * v.strength;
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
        const octave = open0 + (open1 - open0) * now + shift * (from + end) + octaves * v.bright.advance(end - start, filterEnvelope);
        const cutoff = Math.pow(2, stretched(octave, stretch));
        const g = Math.tan((Math.PI * Math.min(highest, Math.max(LOWEST, cutoff))) / rate);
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
      if (!v.volume.on) this.silence(v);
    }
  }

  const api = { Voices, STEP, POLYPHONY, hz, openedTo };
  root.EngineVoices = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

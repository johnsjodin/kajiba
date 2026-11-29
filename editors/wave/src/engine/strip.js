// A strip of the mixer: a chain of effects, a level and a pan (Strip). A track's strip has its instrument
// first: what plays, the formant and the LFO that moves them (TrackStrip).
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { seedOf } = need('EngineRandom', './random.js');
  const { Synth } = need('EngineSynth', './synth.js');
  const { Sampler } = need('EngineSampler', './sampler.js');
  const { Drums } = need('EngineDrums', './drums.js');
  const { Formant } = need('EngineFormant', './formant.js');
  const { create } = need('EngineEffects', './effects.js');
  const { Ramp, gainOf, clamp, BLOCK } = need('EngineFilters', './filters.js');
  const { valueAt, turnsPerSecond, REACH } = need('EngineLfo', './lfo.js');

  const SILENT = -60; // a level this many dB down or more is off
  // Each kind of instrument. `sounds` are the recorded ones (recorded.js), by their ids.
  const INSTRUMENTS = { synth: (rate) => new Synth(rate), sampler: (rate, sounds) => new Sampler(rate, sounds), drums: (rate, sounds) => new Drums(rate, sounds) };
  // The voices that play what is played live get a seed of their own.
  const LIVE = 0x4c495645;

  const levelOf = (dB) => (dB > SILENT ? gainOf(dB) : 0);

  // One effect in a chain. Turned on or off it fades over a block instead of clicking. One that has never
  // been on is not made, since it may hold megabytes.
  class Slot {
    constructor(id, type, rate) {
      this.id = id;
      this.type = type;
      this.rate = rate;
      this.fx = null;
      this.on = false;
      this.wet = new Ramp();
      this.dryL = new Float64Array(BLOCK);
      this.dryR = new Float64Array(BLOCK);
    }

    set(effect, tempo) {
      this.on = effect.on;
      if (this.fx) this.fx.set(effect.settings, tempo);
      else if (this.on) this.fx = create(this.type, this.rate, effect.settings, tempo);
    }

    reset() {
      if (this.fx) this.fx.reset();
      this.wet.reset();
    }

    process(L, R) {
      const { fx, wet, dryL, dryR } = this, goal = this.on ? 1 : 0, slope = wet.slope(goal, BLOCK);
      if (goal === 0 && wet.value === 0) return;
      if (goal === 1 && wet.value === 1) {
        fx.process(L, R, 0, BLOCK);
      } else {
        dryL.set(L);
        dryR.set(R);
        fx.process(L, R, 0, BLOCK);
        let w = wet.value;
        for (let i = 0; i < BLOCK; i++) {
          w += slope;
          L[i] = dryL[i] + (L[i] - dryL[i]) * w;
          R[i] = dryR[i] + (R[i] - dryR[i]) * w;
        }
      }
      wet.done();
      if (wet.value === 0) fx.reset(); // what it remembers is old when it is turned on again
    }
  }

  class Strip {
    constructor(rate) {
      this.rate = rate;
      this.slots = [];
      this.L = new Float64Array(BLOCK);
      this.R = new Float64Array(BLOCK);
      this.gainL = new Ramp();
      this.gainR = new Ramp();
      this.level = 1;
      this.pan = 0; // -1 (left) to 1
      this.peak = 0; // the highest since the meter last read it
    }

    // `heard` is false when the strip is muted, or when another one is soloed.
    setMix(mix, heard) {
      this.level = heard ? levelOf(mix.volume) : 0;
      this.pan = mix.pan;
    }

    // Effects keep what they remember when they are changed or moved: they are known by their id.
    setEffects(effects, tempo) {
      const old = this.slots;
      this.slots = effects.map((effect) => {
        const slot = old.find((s) => s.id === effect.id && s.type === effect.type) || new Slot(effect.id, effect.type, this.rate);
        slot.set(effect, tempo);
        return slot;
      });
    }

    // As if nothing had ever been played.
    reset() {
      for (const slot of this.slots) slot.reset();
      this.gainL.reset();
      this.gainR.reset();
      this.peak = 0;
    }

    clear() {
      this.L.fill(0);
      this.R.fill(0);
    }

    // The effects, the level and the pan, on what is in L and R.
    finish(volume = 1, panShift = 0) {
      const { L, R, gainL, gainR } = this;
      for (let i = 0; i < this.slots.length; i++) this.slots[i].process(L, R);
      const pan = clamp(this.pan + panShift, -1, 1), level = this.level * volume;
      // In the middle both sides are as they are. Panned, the other side is turned down.
      const slopeL = gainL.slope(level * (pan > 0 ? Math.cos((pan * Math.PI) / 2) : 1), BLOCK);
      const slopeR = gainR.slope(level * (pan < 0 ? Math.cos((pan * Math.PI) / 2) : 1), BLOCK);
      let l = gainL.value, r = gainR.value, { peak } = this;
      for (let i = 0; i < BLOCK; i++) {
        l += slopeL;
        r += slopeR;
        L[i] *= l;
        R[i] *= r;
        const most = Math.max(Math.abs(L[i]), Math.abs(R[i]));
        if (most > peak) peak = most;
      }
      gainL.done();
      gainR.done();
      this.peak = peak;
    }
  }

  // The instrument is { <kind>: its settings, formant, lfo }.
  class TrackStrip extends Strip {
    constructor(rate, track, sounds) {
      super(rate);
      this.id = track.id;
      this.kind = track.kind;
      const make = INSTRUMENTS[track.kind];
      this.song = make(rate, sounds);
      this.live = make(rate, sounds); // what is played by hand has its own voices and never cuts off the song
      this.formant = new Formant(rate);
      this.sendTo = { reverb: 0, delay: 0 };
      this.sends = { reverb: new Ramp(), delay: new Ramp() };
      this.sinceNote = 0; // samples
      this.seed = 0;
      this.at = 0; // how far into the block it has been played
      this.chased = 0; // notes that began before the place it was played from
      this.volume = 1; // from the LFO, with the pan
      this.panShift = 0;
      // Pads have sends of their own, which are taken before the kit's effects but follow the track's level.
      this.pads = track.kind === 'drums';
      this.padLevel = new Ramp();
      this.padFrom = this.padSlope = 0; // in this block
    }

    set(track, songSeed, tempo, heard) {
      const { instrument } = track;
      this.song.set(instrument[track.kind]);
      this.live.set(instrument[track.kind]);
      this.formant.set(instrument.formant);
      this.lfo = instrument.lfo;
      this.lfoTurns = turnsPerSecond(instrument.lfo, tempo) / this.rate; // for each sample
      this.seed = seedOf(songSeed, track.id);
      this.setEffects(track.effects, tempo);
      this.setMix(track.mix, heard);
      this.sendTo.reverb = track.sends.reverb;
      this.sendTo.delay = track.sends.delay;
    }

    reset() {
      super.reset();
      this.song.reset();
      this.live.reset();
      this.formant.reset();
      this.sends.reverb.reset();
      this.sends.delay.reset();
      this.padLevel.reset();
      this.sinceNote = 0;
    }

    // A note of the song. `written` is where it stands in the song, in ticks. `played` samples of its
    // length have gone already.
    noteOn(key, strength, length, slide, written, played) {
      this.sinceNote = 0;
      this.song.noteOn(0, key, strength, seedOf(this.seed, written, key), length, slide, played);
    }

    liveOn(id, key, strength) {
      this.sinceNote = 0;
      this.live.noteOn(id, key, strength, seedOf(this.seed, LIVE, id, key));
    }

    releaseAll() {
      this.song.releaseAll();
      this.live.releaseAll();
    }

    moves(target) { return this.lfo.moves.includes(target) ? REACH[target] : 0; }

    // Before a block: what the LFO moves. `place` is how many samples into the song the block ends.
    begin(place) {
      this.clear();
      if (this.pads) {
        this.song.clearSends();
        this.live.clearSends();
      }
      this.at = 0;
      this.sinceNote += BLOCK;
      const { lfo, formant } = this;
      const value = lfo.depth > 0 ? lfo.depth * valueAt(lfo.shape, (lfo.restart ? this.sinceNote : place) * this.lfoTurns, this.seed) : 0;
      const bend = value * this.moves('pitch'), cutoff = value * this.moves('cutoff');
      this.song.move(bend, cutoff);
      this.live.move(bend, cutoff);
      formant.vowelShift = value * this.moves('vowel');
      // Volume only goes down from its level: at full depth, the wave's lowest point is silence.
      this.volume = this.moves('volume') ? 1 - (lfo.depth - value) / 2 : 1;
      this.panShift = value * this.moves('pan');
    }

    // Plays the song's notes on to a place in the block, where the next one starts.
    playTo(place) {
      if (place <= this.at) return;
      this.song.render(this.L, this.R, this.at, place);
      this.at = place;
    }

    // The rest of the block, what is played live, and everything the sound goes through.
    end() {
      this.playTo(BLOCK);
      this.live.render(this.L, this.R, 0, BLOCK);
      this.formant.process(this.L, this.R, 0, BLOCK);
      this.finish(this.volume, this.panShift);
      if (!this.pads) return;
      this.padSlope = this.padLevel.slope(this.level * this.volume, BLOCK);
      this.padFrom = this.padLevel.value;
      this.padLevel.done();
    }

    // Adds what is sent to a return.
    send(name, bus) {
      if (this.pads) {
        if (this.song.sending[name]) this.sendPads(this.song.sends[name], bus);
        if (this.live.sending[name]) this.sendPads(this.live.sends[name], bus);
      }
      const ramp = this.sends[name], slope = ramp.slope(this.sendTo[name], BLOCK);
      if (ramp.value === 0 && slope === 0) return;
      const { L, R } = this;
      let amount = ramp.value;
      for (let i = 0; i < BLOCK; i++) {
        amount += slope;
        bus.L[i] += L[i] * amount;
        bus.R[i] += R[i] * amount;
      }
      ramp.done();
    }

    sendPads(from, bus) {
      const { L, R } = from, slope = this.padSlope;
      let level = this.padFrom;
      for (let i = 0; i < BLOCK; i++) {
        level += slope;
        bus.L[i] += L[i] * level;
        bus.R[i] += R[i] * level;
      }
    }
  }

  const api = { Strip, TrackStrip, INSTRUMENTS, SILENT };
  root.EngineStrip = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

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
  const { SCALES, targetOf, placeOf, placeAt } = need('EngineAutomation', './automation.js');

  const SILENT = -60; // a level this many dB down or more is off
  // Each kind of instrument. `sounds` are the recorded ones (recorded.js), by their ids.
  const INSTRUMENTS = { synth: (rate) => new Synth(rate), sampler: (rate, sounds) => new Sampler(rate, sounds), drums: (rate, sounds) => new Drums(rate, sounds) };
  // The voices that play what is played live get a seed of their own.
  const LIVE = 0x4c495645;

  // How a curve moves its setting. What the voices play takes over from what they played over a block, which costs
  // as much again, and the old settings must be let go of first. So that is done at most this often.
  const CUTOFF = 0, VOWEL = 1, VOICE = 2, FORMANT = 3, LFO = 4, MIX = 5, SENDS = 6, EFFECT = 7;
  const WAYS = { formant: FORMANT, lfo: LFO, mix: MIX, sends: SENDS, effects: EFFECT };
  const REST = 4; // blocks: about 12 ms
  // An effect's filter clicks when it goes from one end to the other at once. This is how far it goes in a block: all
  // the way takes about 20 ms, and slower is hardly any better (measured 2026-11-29). Nothing else has to wait.
  const LEAP = 0.15;
  // Whether two settings, or two arrays of numbers, are the same.
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) if (!same(a[key], b[key])) return false;
    return true;
  }
  function sameRows(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  const copyOf = (thing) => (Array.isArray(thing) ? thing.map(copyOf) : thing && typeof thing === 'object' ? Object.fromEntries(Object.entries(thing).map(([key, value]) => [key, copyOf(value)])) : thing);

  function wayOf({ part, key, holder }, track) {
    if (part === 'formant' && key === 'vowel') return VOWEL;
    if (part === track.kind && part !== 'drums' && holder === track.instrument[part].filter && key === 'cutoff') return CUTOFF;
    return Object.hasOwn(WAYS, part) ? WAYS[part] : VOICE;
  }

  const levelOf = (dB) => (dB > SILENT ? gainOf(dB) : 0);

  // One effect in a chain. Turned on or off it fades over a block instead of clicking. One that has never
  // been on is not made, since it may hold megabytes.
  class Slot {
    constructor(id, type, rate) {
      this.id = id;
      this.type = type;
      this.rate = rate;
      this.fx = null;
      this.given = null; // its settings
      this.on = false;
      this.wet = new Ramp();
      this.dryL = new Float64Array(BLOCK);
      this.dryR = new Float64Array(BLOCK);
    }

    set(effect, tempo) {
      this.on = effect.on;
      this.given = effect.settings;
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
      this.peakL = this.peakR = 0; // the highest on each side since the meter last read them
    }

    get peak() { return Math.max(this.peakL, this.peakR); }

    // How many dB one of its effects turns down right now. 0 for one that does not.
    downOf(id) {
      for (let i = 0; i < this.slots.length; i++) {
        const { id: one, on, fx } = this.slots[i];
        if (one === id && on && fx && fx.turnedDown) return fx.turnedDown();
      }
      return 0;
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

    // Each time round a loop of `samples`, what sways by itself in the effects is where it was (effects.js, fitSway).
    fitSway(samples) {
      for (const slot of this.slots) if (slot.fx && slot.fx.fitSway) slot.fx.fitSway(samples);
    }

    // As if nothing had ever been played.
    reset() {
      for (const slot of this.slots) slot.reset();
      this.gainL.reset();
      this.gainR.reset();
      this.peakL = this.peakR = 0;
    }

    clear() {
      this.L.fill(0);
      this.R.fill(0);
    }

    // An effect's settings have moved (they are the ones it was given).
    moved(id, tempo) {
      for (let i = 0; i < this.slots.length; i++) {
        const slot = this.slots[i];
        if (slot.id === id && slot.fx) slot.fx.set(slot.given, tempo);
      }
    }

    // The effects, the level and the pan, on what is in L and R.
    finish(volume = 1, panShift = 0) {
      const { L, R, gainL, gainR } = this;
      for (let i = 0; i < this.slots.length; i++) this.slots[i].process(L, R);
      const pan = clamp(this.pan + panShift, -1, 1), level = this.level * volume;
      // In the middle both sides are as they are. Panned, the other side is turned down.
      const slopeL = gainL.slope(level * (pan > 0 ? Math.cos((pan * Math.PI) / 2) : 1), BLOCK);
      const slopeR = gainR.slope(level * (pan < 0 ? Math.cos((pan * Math.PI) / 2) : 1), BLOCK);
      let l = gainL.value, r = gainR.value, { peakL, peakR } = this;
      for (let i = 0; i < BLOCK; i++) {
        l += slopeL;
        r += slopeR;
        L[i] *= l;
        R[i] *= r;
        const a = Math.abs(L[i]), b = Math.abs(R[i]);
        if (a > peakL) peakL = a;
        if (b > peakR) peakR = b;
      }
      gainL.done();
      gainR.done();
      this.peakL = peakL;
      this.peakR = peakR;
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
      this.track = null; // its settings as they were given. Nothing changes them
      this.stale = true; // whether bind() has not used them yet
      this.moving = []; // its curves: see bind()
      this.cutoffMove = this.vowelMove = 0; // from them, in octaves and vowels
    }

    // Its settings. bind() comes after, and uses them when anything is another than it was: every change of a song
    // sends all of it, and making everything anew takes longer than a block (8 large kits, 2026-11-29).
    set(track, songSeed, tempo, heard) {
      this.seed = seedOf(songSeed, track.id);
      if (tempo === this.tempo && heard === this.heard && same(track, this.track)) return;
      this.track = track;
      this.tempo = tempo;
      this.heard = heard;
      this.stale = true;
    }

    // Its curves, [{ id, rows }], and its settings anew. What they move are copies of the settings: two for
    // what the voices play, since they still play the old one when they get a new one. A curve that was there already
    // goes on from where it is: from its knob, which may be far from there, it would be heard going back (19 dB
    // louder, when a knob was dragged all the while, 2026-11-29).
    bind(curves) {
      const { track, moving: old } = this;
      if (!this.stale && curves.length === old.length && curves.every(({ id, rows }, i) => id === old[i].id && sameRows(rows, old[i].rows))) return;
      this.stale = false;
      const copies = curves.length ? [copyOf(track), copyOf(track)] : [track];
      this.moving = curves.map(({ id, rows }) => {
        const targets = copies.map((copy) => targetOf(copy, id)), [target] = targets;
        if (!target) return null;
        const [low, high] = target.range, { holder, key } = target, base = holder[key], basePlace = placeOf(target, base), scale = SCALES[target.scale][0];
        const before = old.find((one) => one.id === id), place = before && before.place !== before.basePlace ? before.place : basePlace;
        const value = place === basePlace ? base : clamp(scale(place, low, high), low, high);
        return {
          id, rows, at: 0, place, basePlace, scale, low, high, key, effect: target.effect,
          // The formant glides to its vowel, so that one stays where it was, and the move makes up for it.
          origin: before ? before.origin : base, way: wayOf(target, copies[0]), base, value, holder, holders: targets.map((one) => one.holder),
        };
      }).filter(Boolean);
      this.cutoffMove = this.vowelMove = 0;
      for (const { way, base, origin, value, key, holders } of this.moving) {
        if (way === CUTOFF) this.cutoffMove = Math.log2(value / base);
        else for (const holder of holders) holder[key] = way === VOWEL ? origin : value;
        if (way === VOWEL) this.vowelMove = value - origin;
      }
      this.late = false; // whether the voices' settings have moved since they got them
      this.rest = 0; // blocks until they can get new ones
      this.using = 0; // which of the copies they have
      this.parts = null;
      if (this.moving.some(({ way }) => way === VOICE)) {
        this.parts = copies.map(({ instrument }) => {
          const given = instrument[this.kind];
          return { given, song: this.song.make(given), live: this.live.make(given) };
        });
        this.song.use(this.parts[0].song);
        this.live.use(this.parts[0].live);
      } else {
        this.song.set(track.instrument[this.kind]);
        this.live.set(track.instrument[this.kind]);
      }
      const [{ instrument, effects, mix, sends }] = copies;
      this.formant.set(instrument.formant);
      this.lfo = instrument.lfo;
      this.lfoTurns = turnsPerSecond(instrument.lfo, this.tempo) / this.rate; // for each sample
      this.setEffects(effects, this.tempo);
      this.mix = mix;
      this.setMix(mix, this.heard);
      this.sendTo = sends;
    }

    // Before a block: moves what has a curve at `tick`. The rest is as it was set. (-1 is nowhere.)
    automate(tick) {
      const { moving } = this;
      if (this.rest > 0) this.rest--;
      for (let i = 0; i < moving.length; i++) {
        const one = moving[i], there = placeAt(one, tick);
        let place = there < 0 ? one.basePlace : there < 1 ? there : 1;
        if (one.way === EFFECT) place = clamp(place, one.place - LEAP, one.place + LEAP);
        if (!(place >= 0)) continue;
        one.place = place;
        const value = place === one.basePlace ? one.base : one.scale(place, one.low, one.high);
        if (value === one.value || !(value >= one.low && value <= one.high)) continue;
        one.value = value;
        if (one.way === CUTOFF) this.cutoffMove = Math.log2(value / one.base);
        else if (one.way === VOWEL) this.vowelMove = value - one.origin;
        else if (one.way === VOICE) this.late = true;
        else one.holder[one.key] = value;
        if (one.way === MIX) this.setMix(this.mix, this.heard);
        else if (one.way === EFFECT) this.moved(one.effect, this.tempo);
      }
      if (this.late && this.rest === 0) this.moveVoices();
    }

    // Everything is as it was set, as if no curve had moved it.
    unmove() {
      const { moving, parts } = this;
      if (!moving.length) return;
      for (let i = 0; i < moving.length; i++) {
        const { holders, key, base, way, effect } = moving[i];
        moving[i].value = moving[i].origin = base;
        moving[i].place = moving[i].basePlace;
        for (let h = 0; h < holders.length; h++) holders[h][key] = base;
        if (way === EFFECT) this.moved(effect, this.tempo);
      }
      this.cutoffMove = this.vowelMove = 0;
      this.setMix(this.mix, this.heard);
      this.late = false;
      this.rest = this.using = 0;
      if (!parts) return;
      for (let p = 0; p < parts.length; p++) {
        this.song.remake(parts[p].song, parts[p].given);
        this.live.remake(parts[p].live, parts[p].given);
      }
      this.song.use(parts[0].song);
      this.live.use(parts[0].live);
    }

    moveVoices() {
      const { moving } = this, next = 1 - this.using, part = this.parts[next];
      for (let i = 0; i < moving.length; i++) if (moving[i].way === VOICE) moving[i].holders[next][moving[i].key] = moving[i].value;
      this.song.remake(part.song, part.given);
      this.live.remake(part.live, part.given);
      this.song.use(part.song);
      this.live.use(part.live);
      this.using = next;
      this.rest = REST;
      this.late = false;
    }

    reset() {
      super.reset();
      this.unmove();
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
      const bend = value * this.moves('pitch'), cutoff = value * this.moves('cutoff') + this.cutoffMove;
      this.song.move(bend, cutoff);
      this.live.move(bend, cutoff);
      formant.vowelShift = value * this.moves('vowel') + this.vowelMove;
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

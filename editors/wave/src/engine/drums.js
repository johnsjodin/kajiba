// The drum kit: a list of pads, each a recorded sound or a small synth of its own, with its own filter, drive,
// pitch, level, pan and sends, on the voices all instruments have (voices.js). A hit always sounds to its
// end, however short its note is. Pads in the same choke group stop each other, as a closed hi-hat stops
// an open one. The formant and the effects come after the whole kit and belong to the track.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Voices, STEP } = need('EngineVoices', './voices.js');
  const { play, sizeFor } = need('EngineRecorded', './recorded.js');
  const { BLOCK, calm, gainOf } = need('EngineFilters', './filters.js');
  const { layerOf, takeOf, readyTakes, keepTake, forgetTakes, pickTake } = need('EngineSampler', './sampler.js');
  const LAYERS = 256; // more than a drum can have (engine/song.js): a clip's spot is its pad's id times this, and its layer

  const CLOSE = Math.log(100); // a fall has come within 1 % when its time is up, as an envelope's
  const OVER = 1e-5; // what is quieter than this (-100 dB) is over
  const SILENT = -60; // a level this many dB down or more is off, as a track's
  // The metal is six square waves with nothing in common, as in the drum machines of 1980.
  const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800]; // Hz, with the usual tone. They go up and down with it
  const USUAL = 0.5; // a drive gives back a sound this loud as loud as it was
  // Where each thing is kept in a voice's phases.
  const PLACE = 0, BODY = 1, RING = 2, FILTER = 8, BENT = 10, PHASES = 14;

  // A new pad. Levels are 0 to 1, times in seconds, `tone` and `bright` in Hz, `tune` and the drop in
  // semitones. `clip` is the part of a recorded sound (its id in the project's list), as a sampler's zone.
  const PAD = {
    source: 'synth', choke: 0, tune: 0, drive: 0, driveMix: 1, volume: 0, pan: 0,
    clip: { sound: 0, start: 0, end: 0, reverse: false },
    synth: { tone: 60, body: 1, bodyDecay: 0.4, noise: 0, metal: 0, bright: 3000, noiseDecay: 0.15, click: 0, clickTone: 2400, clickDecay: 0.005 },
    drop: { amount: 0, time: 0.05 },
    filter: { type: 'low', cutoff: 20000, resonance: 0 },
    envelope: { attack: 0, hold: 0, decay: 10, release: 0.05 },
    sends: { reverb: 0, delay: 0 },
  };
  const DEFAULTS = { tune: 0, pads: [] }; // `tune` is added to each pad's
  const NO_LOOP = { on: false, start: 0, end: 0, fade: 0 };

  // ---- layers of strength (Kajiba's docs/wave-layers.md)
  // A pad that plays a sound has its clip, or layers of clips instead: [{ to, clip }], in order, where `to` is the highest
  // strength (0 to 1) of a hit that plays the layer, and the last one's is 1, as a sampler's layers of zones (sampler.js).

  // The clip of a layer, or none when there is no such layer (any more).
  const clipIn = (pad, layer) => (pad.layers ? (layer < pad.layers.length ? pad.layers[layer].clip : null) : layer === 0 ? pad.clip : null);
  // Its layers, also when it has only its clip.
  const padLayersOf = (pad) => pad.layers || [{ to: 1, clip: pad.clip }];
  // The pad with these layers. One is its clip, as a pad had it before there were layers (where it was among its settings), so
  // that an older Wave opens it.
  function padWithLayers(pad, layers) {
    const { layers: was, ...rest } = pad;
    if (layers.length === 1) return { ...rest, clip: layers[0].clip };
    const { clip, ...others } = rest;
    return { ...others, layers };
  }
  // A clip as a hit plays it: to its end, never round.
  const once = (clip) => readyTakes({ ...clip, loop: NO_LOOP }); // (its takes as they play are made now, not by a hit)

  // How the drive bends a sound, and the area under that: a step between two samples is worked out from how
  // much the area has grown, which keeps tones that are not in the sound out.
  const bend = (x) => x / Math.sqrt(1 + x * x);
  const area = (x) => Math.sqrt(1 + x * x);
  const pushOf = (drive) => gainOf(36 * drive);

  const levelOf = (dB) => (dB > SILENT ? gainOf(dB) : 0);
  const leftOf = (pan) => (pan > 0 ? Math.cos((pan * Math.PI) / 2) : 1);
  const rightOf = (pan) => (pan < 0 ? Math.cos((pan * Math.PI) / 2) : 1);

  // What a voice needs of a pad, worked out once for each pad when the kit is set. `drop` and `synth` are the pad's own.
  const ready = (pad, tune) => work({
    ...pad,
    ...(pad.layers ? { layers: pad.layers.map(({ to, clip }) => ({ to, clip: once(clip) })) } : { clip: once(pad.clip) }),
    filter: { ...pad.filter, envelope: 0, keyTrack: 0 },
    volumeEnvelope: { ...pad.envelope, sustain: 0 },
    filterEnvelope: { attack: 0, decay: 0, sustain: 0, release: 0 },
    push: 0, wet: 0, gainL: 0, gainR: 0, reverb: 0, delay: 0,
  }, pad, tune);

  // The same for one that is there already, without making anything. What cannot be moved by automation stays.
  function work(out, pad, tune) {
    const level = levelOf(pad.volume), { filter, volumeEnvelope } = out, { envelope } = pad;
    out.tune = pad.tune + tune;
    out.drive = pad.drive;
    filter.cutoff = pad.filter.cutoff;
    filter.resonance = pad.filter.resonance;
    volumeEnvelope.attack = envelope.attack;
    volumeEnvelope.hold = envelope.hold;
    volumeEnvelope.decay = envelope.decay;
    volumeEnvelope.release = envelope.release;
    out.push = pushOf(pad.drive);
    out.wet = pad.drive > 0 ? pad.driveMix : 0; // with no drive it is as it is
    out.gainL = level * leftOf(pad.pan);
    out.gainR = level * rightOf(pad.pan);
    out.reverb = level * pad.sends.reverb;
    out.delay = level * pad.sends.delay;
    return out;
  }

  class Drums extends Voices {
    // `sounds` are the prepared ones, by their ids. It is the engine's own Map, which changes.
    constructor(rate, sounds = new Map(), settings = DEFAULTS) {
      super(rate, settings, { phases: PHASES, loudness: 0.5, polyphony: 24 });
      this.sounds = sounds;
      this.phases = new Float64Array(PHASES);
      this.state = 0;
      this.wasEnded = false;
      this.oneL = new Float64Array(BLOCK); // one voice
      this.oneR = new Float64Array(BLOCK);
      // What the pads send, before the kit's effects. It follows the track's level (strip.js).
      this.sends = { reverb: { L: new Float64Array(BLOCK), R: new Float64Array(BLOCK) }, delay: { L: new Float64Array(BLOCK), R: new Float64Array(BLOCK) } };
      this.sending = { reverb: false, delay: false }; // whether there is anything there in this block
    }

    // The pads made ready, and the spots of their clips' takes in `lastTakes` (by pad and layer, as sampler.js keeps them; the
    // constructor of Voices makes the first settings, before this one's own).
    make(settings) {
      if (!this.lastTakes) this.lastTakes = new Map();
      const pads = settings.pads.map((pad) => ready(pad, settings.tune));
      for (const pad of pads) padLayersOf(pad).forEach(({ clip }, layer) => keepTake(this.lastTakes, pad.id * LAYERS + layer, clip));
      return { pads };
    }

    remake(made, settings) {
      for (let i = 0; i < made.pads.length; i++) work(made.pads[i], settings.pads[i], settings.tune);
    }

    // A voice plays its pad by the pad's id, so the pads can be moved while it sounds.
    partOf(settings, v) {
      if (!settings) return null;
      for (let i = 0; i < settings.pads.length; i++) if (settings.pads[i].id === v.what) return settings.pads[i];
      return null;
    }

    clearSends() {
      if (this.sending.reverb) this.clearSend('reverb');
      if (this.sending.delay) this.clearSend('delay');
    }

    clearSend(name) {
      this.sends[name].L.fill(0);
      this.sends[name].R.fill(0);
      this.sending[name] = false;
    }

    reset() {
      super.reset();
      this.clearSend('reverb');
      this.clearSend('delay');
      forgetTakes(this.lastTakes);
    }

    // A hit on the pad at a place in the list. It sounds to its end, so its length does not matter.
    noteOn(id, place, strength, seed, length, slide, played = 0) {
      const pad = this.settings.pads[place];
      if (!pad) return;
      if (pad.choke > 0) {
        for (let i = 0; i < this.voices.length; i++) {
          const v = this.voices[i];
          const other = v.volume.on && !v.cutOff ? this.partOf(this.settings, v) : null;
          if (other && other.choke === pad.choke) this.cut(v);
        }
      }
      this.next = pad;
      super.noteOn(id, place, strength, seed, Infinity, 0, played);
    }

    // A key that comes up does not stop a hit.
    noteOff() {}

    startSource(v) {
      const pad = this.next;
      v.what = pad.id;
      v.phase.fill(0);
      v.phase[BENT + 1] = v.phase[BENT + 3] = area(0);
      if (pad.source !== 'sound') {
        v.sound = null;
        // Where the metal's waves are is chance, so two hits are not quite the same.
        for (let k = 0; k < METAL.length; k++) v.phase[RING + k] = v.random.next();
        return;
      }
      // The layer its strength plays, as a sampler's note (sampler.js).
      const layer = layerOf(pad, v.strength), given = clipIn(pad, layer);
      const take = given ? pickTake(this.lastTakes, pad.id * LAYERS + layer, given, v) : 0;
      const clip = given && takeOf(given, take), sound = clip && this.sounds.get(clip.sound);
      if (!sound) {
        this.silence(v);
        return;
      }
      v.layer = layer;
      v.take = take;
      v.sound = sound;
      v.soundId = clip.sound;
      const step = (Math.pow(2, pad.tune / 12) * sound.rate) / this.rate;
      v.size = sizeFor(sound, step * Math.pow(2, Math.max(0, pad.drop.amount) / 24));
      v.phase[PLACE] = v.played * step;
    }

    keepSource(v) {
      this.phases.set(v.phase);
      this.state = v.random.state;
      this.wasEnded = v.ended;
    }

    backSource(v) {
      // What the drive remembers is not a source's: it has not been there yet.
      for (let k = 0; k < BENT; k++) v.phase[k] = this.phases[k];
      v.random.state = this.state;
      v.ended = this.wasEnded;
    }

    // How many times as high the pitch is, so many samples into the hit.
    bentBy(pad, samples) {
      const { amount, time } = pad.drop;
      const drop = amount === 0 ? 0 : amount * Math.exp((-CLOSE * samples) / (Math.max(0.001, time) * this.rate));
      return Math.pow(2, (pad.tune + this.bend + drop) / 12);
    }

    addSources(v, pad, base, n) {
      const { left, right } = this, began = v.played - n; // it has been counted on already
      if (pad.source === 'sound') {
        const given = clipIn(pad, v.layer), clip = given && takeOf(given, v.take);
        if (!v.sound || !clip || clip.sound !== v.soundId) {
          // The layer has gone, or plays something else now: it fades out.
          left.fill(0, 0, n);
          right.fill(0, 0, n);
          v.ended = true;
          return;
        }
        for (let at = 0; at < n; at += STEP) {
          const part = Math.min(STEP, n - at);
          play(v, clip, (this.bentBy(pad, began + at) * v.sound.rate) / this.rate, 1, left, right, part, at);
        }
        return;
      }
      this.addSynth(v, pad, began, n);
    }

    // The small synth: a body (a sine that falls), noise and metal through one filter that only lets what is
    // bright through, and a click.
    addSynth(v, pad, began, n) {
      const { left, right, rate } = this, { synth } = pad, { phase, random } = v;
      const fallBody = CLOSE / (Math.max(0.002, synth.bodyDecay) * rate), fallNoise = CLOSE / (Math.max(0.002, synth.noiseDecay) * rate);
      const fallClick = CLOSE / (Math.max(0.001, synth.clickDecay) * rate), clickTurn = (2 * Math.PI * synth.clickTone) / rate;
      const bodyEach = Math.exp(-fallBody), noiseEach = Math.exp(-fallNoise), clickEach = Math.exp(-fallClick);
      let body = synth.body * Math.exp(-fallBody * began), tail = Math.exp(-fallNoise * began), click = synth.click * Math.exp(-fallClick * began);
      const noisy = tail > OVER && (synth.noise > 0 || synth.metal > 0);
      // Two poles, without a resonance.
      const g = Math.tan((Math.PI * Math.min(0.45 * rate, synth.bright)) / rate), k = Math.SQRT2, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
      let l1 = phase[FILTER], l2 = phase[FILTER + 1];
      for (let start = 0; start < n; start += STEP) {
        const end = Math.min(n, start + STEP), ratio = this.bentBy(pad, began + start);
        const bodyStep = Math.min(0.45, (synth.tone * ratio) / rate), ringStep = (Math.pow(2, (pad.tune + this.bend) / 12) * (synth.tone / PAD.synth.tone)) / rate;
        for (let i = start; i < end; i++) {
          let x = 0;
          if (body > OVER) {
            x = Math.sin(2 * Math.PI * phase[BODY]) * body;
            phase[BODY] += bodyStep;
            if (phase[BODY] >= 1) phase[BODY] -= 1;
          }
          if (noisy) {
            let y = synth.noise > 0 ? (random.next() * 2 - 1) * synth.noise : 0;
            if (synth.metal > 0) {
              let ring = 0;
              for (let m = 0; m < METAL.length; m++) {
                const at = phase[RING + m], next = at + Math.min(0.45, METAL[m] * ringStep);
                ring += at < 0.5 ? 1 : -1;
                phase[RING + m] = next >= 1 ? next - 1 : next;
              }
              y += (ring / METAL.length) * synth.metal;
            }
            y *= tail;
            const l3 = y - l2, band = a1 * l1 + a2 * l3, low = l2 + a2 * l1 + a3 * l3;
            l1 = 2 * band - l1;
            l2 = 2 * low - l2;
            x += y - k * band - low;
          }
          if (click > OVER) x += Math.sin(clickTurn * (began + i + 1)) * click;
          left[i] = right[i] = x;
          body *= bodyEach;
          tail *= noiseEach;
          click *= clickEach;
        }
      }
      phase[FILTER] = calm(l1);
      phase[FILTER + 1] = calm(l2);
      if (body < OVER && tail < OVER && click < OVER) v.ended = true;
    }

    // After its filter: the drive, the level and the pan, and what is sent.
    filterAndAdd(v, pad, before, outL, outR, from, n) {
      const { oneL, oneR, sends } = this, to = from + n, recorded = !!v.sound; // the voice may be silent after this
      oneL.fill(0, from, to);
      oneR.fill(0, from, to);
      super.filterAndAdd(v, pad, before, oneL, oneR, from, n);
      if (pad.wet > 0 || before.wet > 0) this.drive(v, pad, before, recorded, from, n);
      const each = 1 / BLOCK;
      const slopeL = (pad.gainL - before.gainL) * each, slopeR = (pad.gainR - before.gainR) * each;
      let l = before.gainL + slopeL * from, r = before.gainR + slopeR * from;
      const reverb = pad.reverb > 0 || before.reverb > 0, delay = pad.delay > 0 || before.delay > 0;
      const slopeReverb = (pad.reverb - before.reverb) * each, slopeDelay = (pad.delay - before.delay) * each;
      let toReverb = before.reverb + slopeReverb * from, toDelay = before.delay + slopeDelay * from;
      for (let i = from; i < to; i++) {
        l += slopeL;
        r += slopeR;
        outL[i] += oneL[i] * l;
        outR[i] += oneR[i] * r;
        if (reverb) {
          toReverb += slopeReverb;
          sends.reverb.L[i] += oneL[i] * toReverb;
          sends.reverb.R[i] += oneR[i] * toReverb;
        }
        if (delay) {
          toDelay += slopeDelay;
          sends.delay.L[i] += oneL[i] * toDelay;
          sends.delay.R[i] += oneR[i] * toDelay;
        }
      }
      if (reverb) this.sending.reverb = true;
      if (delay) this.sending.delay = true;
    }

    drive(v, pad, before, recorded, from, n) {
      const slope = (pad.push - before.push) / BLOCK, start = before.push + slope * from;
      const wet0 = before.wet, wetSlope = (pad.wet - wet0) / BLOCK;
      this.driveSide(this.oneL, v.phase, BENT, start, slope, wet0 + wetSlope * from, wetSlope, from, n);
      if (!recorded) { // a calculated drum is the same on both sides
        this.oneR.set(this.oneL);
        v.phase[BENT + 2] = v.phase[BENT];
        v.phase[BENT + 3] = v.phase[BENT + 1];
        return;
      }
      this.driveSide(this.oneR, v.phase, BENT + 2, start, slope, wet0 + wetSlope * from, wetSlope, from, n);
    }

    driveSide(x, memory, at, push, pushSlope, wet, wetSlope, from, n) {
      let last = memory[at], lastArea = memory[at + 1];
      for (let i = from; i < from + n; i++) {
        push += pushSlope;
        wet += wetSlope;
        const y = x[i] * push, now = area(y), step = y - last;
        const bent = Math.abs(step) > 1e-5 ? (now - lastArea) / step : bend((y + last) / 2);
        last = y;
        lastArea = now;
        x[i] += (bent * (USUAL / bend(push * USUAL)) - x[i]) * wet;
      }
      memory[at] = calm(last);
      memory[at + 1] = lastArea;
    }
  }

  const api = { Drums, DEFAULTS, PAD, clipIn, padLayersOf, padWithLayers };
  root.EngineDrums = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

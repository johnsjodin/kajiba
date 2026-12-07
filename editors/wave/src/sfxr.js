// Game sounds made at random, as in sfxr (DrPetter, 2007; MIT, as his page drpetter.se/project_sfxr.html says). Its own code,
// after the model as jsfxr has it (github.com/chr15m/jsfxr, sfxr.js; Unlicense): a sort gives settings at random, Mutate changes
// them a little, and the settings give the samples. Kajiba's docs/wave-sfxr.md.
//
// Where it is not as jsfxr: every chance comes from a seed (EngineRandom), so the same settings give the same samples, noise
// too, and what was heard is what is put in a tab; an envelope part of no length is passed over (jsfxr divides by nought there,
// and a sample is NaN); Mutate leaves out p_vib_delay, which is no setting, and keeps each setting within its slider's range, as
// sfxr's sliders do (jsfxr's mutate does not); the jump in pitch comes its time after the start of each repeat, as in sfxr's
// ResetSample (jsfxr counts it from the start of the sound, so after a repeat it jumps at once, and with a repeat shorter than
// that time it jumps anyway); and a sound that would go over 1 is turned down as a whole, where jsfxr's 16-bit sound is clipped.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Random, seedOf } = need('EngineRandom', './engine/random.js');

  const RATE = 44100; // the model counts its times in samples at this rate
  const OVERSAMPLING = 8;
  const VOLUME = 0.25; // sound_vol, as jsfxr's sfxr.generate has it
  const WAVES = ['square', 'saw', 'sine', 'noise']; // sfxr's numbers for them are their places here

  // The settings, with sfxr's name for each. They go from 0 to 1, those in SIGNED from -1.
  const DEFAULTS = {
    wave: 'square',
    attack: 0, sustain: 0.3, punch: 0, decay: 0.4, // p_env_attack, p_env_sustain, p_env_punch, p_env_decay
    pitch: 0.3, pitchFloor: 0, slide: 0, deltaSlide: 0, // p_base_freq, p_freq_limit, p_freq_ramp, p_freq_dramp
    vibratoDepth: 0, vibratoSpeed: 0, // p_vib_strength, p_vib_speed
    jumpBy: 0, jumpAfter: 0, // p_arp_mod, p_arp_speed: one jump in pitch
    duty: 0, dutySweep: 0, // p_duty, p_duty_ramp
    repeat: 0, // p_repeat_speed
    phaserOffset: 0, phaserSweep: 0, // p_pha_offset, p_pha_ramp
    lowPass: 1, lowPassSweep: 0, resonance: 0, // p_lpf_freq, p_lpf_ramp, p_lpf_resonance
    highPass: 0, highPassSweep: 0, // p_hpf_freq, p_hpf_ramp
    seed: 1, // the noise's
  };
  // What Mutate changes, in sfxr's order.
  const MUTATED = ['pitch', 'slide', 'deltaSlide', 'duty', 'dutySweep', 'vibratoDepth', 'vibratoSpeed', 'attack', 'sustain', 'decay',
    'punch', 'resonance', 'lowPass', 'lowPassSweep', 'highPass', 'highPassSweep', 'phaserOffset', 'phaserSweep', 'repeat', 'jumpAfter', 'jumpBy'];
  // The settings that go from -1 to 1 (jsfxr's params_signed; sfxr's bipolar sliders).
  const SIGNED = ['slide', 'deltaSlide', 'jumpBy', 'dutySweep', 'phaserOffset', 'phaserSweep', 'lowPassSweep', 'highPassSweep'];

  // The sorts, as the buttons name them. Random is any sound at all.
  const SORTS = [['coin', 'Coin'], ['jump', 'Jump'], ['laser', 'Laser'], ['explosion', 'Explosion'], ['powerup', 'Power-up'],
    ['hit', 'Hit'], ['blip', 'Blip'], ['random', 'Random']];
  const nameOf = (sort) => (SORTS.find(([id]) => id === sort) || [])[1];

  const sqr = (x) => x * x;
  const cube = (x) => x * x * x;

  // Each sort's settings, as sfxr makes them (jsfxr's pickupCoin, jump, laserShoot, explosion, powerUp, hitHurt, blipSelect and
  // random).
  const MAKERS = {
    coin(p, { frnd, rnd }) {
      p.wave = 'saw';
      p.pitch = 0.4 + frnd(0.5);
      p.attack = 0;
      p.sustain = frnd(0.1);
      p.decay = 0.1 + frnd(0.4);
      p.punch = 0.3 + frnd(0.3);
      if (rnd(1)) {
        p.jumpAfter = 0.5 + frnd(0.2);
        p.jumpBy = 0.2 + frnd(0.4);
      }
    },
    jump(p, { frnd, rnd }) {
      p.wave = 'square';
      p.duty = frnd(0.6);
      p.pitch = 0.3 + frnd(0.3);
      p.slide = 0.1 + frnd(0.2);
      p.attack = 0;
      p.sustain = 0.1 + frnd(0.3);
      p.decay = 0.1 + frnd(0.2);
      if (rnd(1)) p.highPass = frnd(0.3);
      if (rnd(1)) p.lowPass = 1 - frnd(0.6);
    },
    laser(p, { frnd, rnd }) {
      p.wave = WAVES[rnd(2)];
      if (p.wave === 'sine' && rnd(1)) p.wave = WAVES[rnd(1)];
      if (rnd(2) === 0) {
        p.pitch = 0.3 + frnd(0.6);
        p.pitchFloor = frnd(0.1);
        p.slide = -0.35 - frnd(0.3);
      } else {
        p.pitch = 0.5 + frnd(0.5);
        p.pitchFloor = Math.max(0.2, p.pitch - 0.2 - frnd(0.6));
        p.slide = -0.15 - frnd(0.2);
      }
      if (p.wave === 'saw') p.duty = 1;
      if (rnd(1)) {
        p.duty = frnd(0.5);
        p.dutySweep = frnd(0.2);
      } else {
        p.duty = 0.4 + frnd(0.5);
        p.dutySweep = -frnd(0.7);
      }
      p.attack = 0;
      p.sustain = 0.1 + frnd(0.2);
      p.decay = frnd(0.4);
      if (rnd(1)) p.punch = frnd(0.3);
      if (rnd(2) === 0) {
        p.phaserOffset = frnd(0.2);
        p.phaserSweep = -frnd(0.2);
      }
      p.highPass = frnd(0.3);
    },
    explosion(p, { frnd, rnd }) {
      p.wave = 'noise';
      if (rnd(1)) {
        p.pitch = sqr(0.1 + frnd(0.4));
        p.slide = -0.1 + frnd(0.4);
      } else {
        p.pitch = sqr(0.2 + frnd(0.7));
        p.slide = -0.2 - frnd(0.2);
      }
      if (rnd(4) === 0) p.slide = 0;
      if (rnd(2) === 0) p.repeat = 0.3 + frnd(0.5);
      p.attack = 0;
      p.sustain = 0.1 + frnd(0.3);
      p.decay = frnd(0.5);
      if (rnd(1)) {
        p.phaserOffset = -0.3 + frnd(0.9);
        p.phaserSweep = -frnd(0.3);
      }
      p.punch = 0.2 + frnd(0.6);
      if (rnd(1)) {
        p.vibratoDepth = frnd(0.7);
        p.vibratoSpeed = frnd(0.6);
      }
      if (rnd(2) === 0) {
        p.jumpAfter = 0.6 + frnd(0.3);
        p.jumpBy = 0.8 - frnd(1.6);
      }
    },
    powerup(p, { frnd, rnd }) {
      if (rnd(1)) {
        p.wave = 'saw';
        p.duty = 1;
      } else {
        p.duty = frnd(0.6);
      }
      p.pitch = 0.2 + frnd(0.3);
      if (rnd(1)) {
        p.slide = 0.1 + frnd(0.4);
        p.repeat = 0.4 + frnd(0.4);
      } else {
        p.slide = 0.05 + frnd(0.2);
        if (rnd(1)) {
          p.vibratoDepth = frnd(0.7);
          p.vibratoSpeed = frnd(0.6);
        }
      }
      p.attack = 0;
      p.sustain = frnd(0.4);
      p.decay = 0.1 + frnd(0.4);
    },
    hit(p, { frnd, rnd }) {
      p.wave = WAVES[rnd(2)];
      if (p.wave === 'sine') p.wave = 'noise';
      if (p.wave === 'square') p.duty = frnd(0.6);
      if (p.wave === 'saw') p.duty = 1;
      p.pitch = 0.2 + frnd(0.6);
      p.slide = -0.3 - frnd(0.4);
      p.attack = 0;
      p.sustain = frnd(0.1);
      p.decay = 0.1 + frnd(0.2);
      if (rnd(1)) p.highPass = frnd(0.3);
    },
    blip(p, { frnd, rnd }) {
      p.wave = WAVES[rnd(1)];
      p.duty = p.wave === 'square' ? frnd(0.6) : 1;
      p.pitch = 0.2 + frnd(0.4);
      p.attack = 0;
      p.sustain = 0.1 + frnd(0.1);
      p.decay = frnd(0.2);
      p.highPass = 0.1;
    },
    random(p, { frnd, rnd, rndr }) {
      p.wave = WAVES[rnd(3)];
      p.pitch = rnd(1) ? cube(frnd(2) - 1) + 0.5 : sqr(frnd(1));
      p.pitchFloor = 0;
      p.slide = (frnd(2) - 1) ** 5;
      if (p.pitch > 0.7 && p.slide > 0.2) p.slide = -p.slide;
      if (p.pitch < 0.2 && p.slide < -0.05) p.slide = -p.slide;
      p.deltaSlide = (frnd(2) - 1) ** 3;
      p.duty = frnd(2) - 1;
      p.dutySweep = (frnd(2) - 1) ** 3;
      p.vibratoDepth = (frnd(2) - 1) ** 3;
      p.vibratoSpeed = rndr(-1, 1);
      p.attack = cube(rndr(-1, 1));
      p.sustain = sqr(rndr(-1, 1));
      p.decay = rndr(-1, 1);
      p.punch = frnd(0.8) ** 2;
      if (p.attack + p.sustain + p.decay < 0.2) {
        p.sustain += 0.2 + frnd(0.3);
        p.decay += 0.2 + frnd(0.3);
      }
      p.resonance = rndr(-1, 1);
      p.lowPass = 1 - frnd(1) ** 3;
      p.lowPassSweep = (frnd(2) - 1) ** 3;
      if (p.lowPass < 0.1 && p.lowPassSweep < -0.05) p.lowPassSweep = -p.lowPassSweep;
      p.highPass = frnd(1) ** 5;
      p.highPassSweep = (frnd(2) - 1) ** 5;
      p.phaserOffset = (frnd(2) - 1) ** 3;
      p.phaserSweep = (frnd(2) - 1) ** 3;
      p.repeat = frnd(2) - 1;
      p.jumpAfter = frnd(2) - 1;
      p.jumpBy = frnd(2) - 1;
    },
  };

  // sfxr's three ways to draw a number, here from a seed.
  function chance(seed) {
    const random = new Random(seed >>> 0);
    return {
      frnd: (range) => random.next() * range,
      rnd: (most) => Math.floor(random.next() * (most + 1)),
      rndr: (from, to) => random.next() * (to - from) + from,
    };
  }

  // The settings of a new sound of a sort (one of SORTS), from a seed (a whole number).
  function make(sort, seed) {
    if (!Object.hasOwn(MAKERS, sort)) throw new Error('no such sort of sound: ' + sort);
    const settings = { ...DEFAULTS, seed: seedOf(seed, 1) }; // the noise's own, not the row the settings were drawn from
    MAKERS[sort](settings, chance(seed));
    return settings;
  }

  // A sound like it: each setting is changed by up to 0.05 either way, or not, as a coin falls. The wave and the noise stay.
  // A setting stays within its slider's range, so that many Mutates never drift into what no slider gives (a repeat turned on
  // by a setting below 0); one that Random put outside it goes no further out.
  function mutate(settings, seed) {
    const { frnd, rnd } = chance(seed), next = { ...settings };
    for (const name of MUTATED) {
      if (!rnd(1)) continue;
      const was = next[name], low = Math.min(SIGNED.includes(name) ? -1 : 0, was), high = Math.max(1, was);
      next[name] = Math.min(high, Math.max(low, was + frnd(0.1) - 0.05));
    }
    return next;
  }

  // The samples of a sound, at RATE: a Float32Array, none above 1.
  function render(settings) {
    const p = { ...DEFAULTS, ...settings };
    const wave = WAVES.includes(p.wave) ? p.wave : 'square';
    const noise = new Random(p.seed >>> 0), noiseSample = () => noise.next() * 2 - 1;

    // The pitch, the duty and the jump, which start again at each repeat (jsfxr's initForRepeat).
    let period, periodMax, periodMult, periodMultSlide, duty, dutySlide, jumpBy, jumpAt, sinceRepeat, sinceJump;
    const start = () => {
      sinceRepeat = 0;
      sinceJump = 0; // sfxr's arp_time: the jump is timed from each repeat's start
      period = 100 / (p.pitch * p.pitch + 0.001);
      periodMax = 100 / (p.pitchFloor * p.pitchFloor + 0.001);
      periodMult = 1 - p.slide ** 3 * 0.01;
      periodMultSlide = -(p.deltaSlide ** 3) * 0.000001;
      duty = 0.5 - p.duty * 0.5;
      dutySlide = -p.dutySweep * 0.00005;
      jumpBy = p.jumpBy >= 0 ? 1 - p.jumpBy ** 2 * 0.9 : 1 + p.jumpBy ** 2 * 10;
      jumpAt = p.jumpAfter === 1 ? 0 : Math.floor((1 - p.jumpAfter) ** 2 * 20000 + 32);
    };
    start();
    const floorStops = p.pitchFloor > 0;

    let lowPass = p.lowPass ** 3 * 0.1;
    const lowPassOn = p.lowPass !== 1, lowPassSlide = 1 + p.lowPassSweep * 0.0001;
    const damping = Math.min(0.8, (5 / (1 + p.resonance ** 2 * 20)) * (0.01 + lowPass));
    let highPass = p.highPass ** 2 * 0.1;
    const highPassSlide = 1 + p.highPassSweep * 0.0003;
    const vibratoSpeed = p.vibratoSpeed ** 2 * 0.01, vibratoDepth = p.vibratoDepth * 0.5;
    const stages = [p.attack, p.sustain, p.decay].map((x) => Math.floor(x * x * 100000));
    const punch = p.punch;
    let phaser = p.phaserOffset ** 2 * 1020 * (p.phaserOffset < 0 ? -1 : 1);
    const phaserSlide = p.phaserSweep ** 2 * (p.phaserSweep < 0 ? -1 : 1);
    const repeatEvery = p.repeat === 0 ? 0 : Math.floor((1 - p.repeat) ** 2 * 20000 + 32);
    const gain = Math.exp(VOLUME) - 1;

    const out = new Float32Array(stages[0] + stages[1] + stages[2] + 3);
    const buffer = Array.from({ length: 32 }, noiseSample), phaserBuffer = new Float32Array(1024);
    let n = 0, stage = 0, inStage = 0, vibratoPhase = 0, phase = 0, at = 0, low = 0, lowSpeed = 0, high = 0;
    while (n < out.length) {
      if (repeatEvery && ++sinceRepeat >= repeatEvery) start();
      if (jumpAt !== 0 && ++sinceJump >= jumpAt) {
        jumpAt = 0;
        period *= jumpBy;
      }
      periodMult += periodMultSlide;
      period *= periodMult;
      if (period > periodMax) {
        period = periodMax;
        if (floorStops) break;
      }
      const wobbled = vibratoDepth > 0 ? period * (1 + Math.sin((vibratoPhase += vibratoSpeed)) * vibratoDepth) : period;
      const whole = Math.max(OVERSAMPLING, Math.floor(wobbled));
      duty = Math.min(0.5, Math.max(0, duty + dutySlide));
      // The envelope: attack, sustain (with its punch) and decay. A part of no length is passed over.
      if (++inStage > stages[stage]) {
        inStage = 0;
        do stage++; while (stage <= 2 && stages[stage] === 0);
        if (stage > 2) break;
      }
      const f = inStage / stages[stage];
      const volume = stage === 0 ? f : stage === 1 ? 1 + (1 - f) * 2 * punch : 1 - f;
      phaser += phaserSlide;
      const behind = Math.min(1023, Math.abs(Math.floor(phaser)));
      highPass = Math.min(0.1, Math.max(0.00001, highPass * highPassSlide));

      let sample = 0;
      for (let i = 0; i < OVERSAMPLING; i++) {
        if (++phase >= whole) {
          phase %= whole;
          if (wave === 'noise') for (let j = 0; j < 32; j++) buffer[j] = noiseSample();
        }
        const fp = phase / whole;
        let v;
        if (wave === 'square') v = fp < duty ? 0.5 : -0.5;
        else if (wave === 'saw') v = fp < duty ? -1 + (2 * fp) / duty : 1 - (2 * (fp - duty)) / (1 - duty);
        else if (wave === 'sine') v = Math.sin(fp * 2 * Math.PI);
        else v = buffer[Math.floor((phase * 32) / whole)];
        // Low-pass, then high-pass, then the phaser.
        const before = low;
        lowPass = Math.min(0.1, Math.max(0, lowPass * lowPassSlide));
        if (lowPassOn) {
          lowSpeed += (v - low) * lowPass;
          lowSpeed -= lowSpeed * damping;
        } else {
          low = v;
          lowSpeed = 0;
        }
        low += lowSpeed;
        high += low - before;
        high -= high * highPass;
        v = high;
        phaserBuffer[at & 1023] = v;
        v += phaserBuffer[(at - behind + 1024) & 1023];
        at = (at + 1) & 1023;
        sample += v * volume;
      }
      out[n++] = (sample / OVERSAMPLING) * gain;
    }
    const made = out.subarray(0, n);
    let peak = 0;
    for (const v of made) peak = Math.max(peak, Math.abs(v));
    if (peak > 1) for (let i = 0; i < n; i++) made[i] /= peak;
    return made;
  }

  // Whether a sound cannot be heard: no sample of it reaches -60 dBFS, a thousandth of full, or it has none. Random makes one about
  // once in 300 (UX review 2026-12-07, L3), and Generate does not keep it.
  const HEARD = 0.001;
  const isSilent = (samples) => !samples.some((v) => Math.abs(v) >= HEARD);

  const api = { RATE, WAVES, DEFAULTS, MUTATED, SIGNED, SORTS, nameOf, make, mutate, render, isSilent };
  root.WaveSfxr = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

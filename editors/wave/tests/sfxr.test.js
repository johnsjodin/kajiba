'use strict';
// The game sounds of Generate (src/sfxr.js; Kajiba's docs/wave-sfxr.md): sfxr's model, with every chance from a seed.
const test = require('node:test');
const assert = require('node:assert/strict');
const Sfxr = require('../src/sfxr.js');

const SORTS = Sfxr.SORTS.map(([id]) => id);
const peakOf = (samples) => samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
// How often a sound goes up through nought in a second.
function hertz(samples) {
  let ups = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) ups++;
  return ups / (samples.length / Sfxr.RATE);
}
// The pitch between two samples, from the first to the last way up through nought, each found between its two samples.
function pitchOf(samples, from, to) {
  const ups = [];
  for (let i = Math.max(1, from); i < Math.min(to, samples.length); i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) ups.push(i - 1 + samples[i - 1] / (samples[i - 1] - samples[i]));
  }
  return ups.length < 2 ? 0 : (ups.length - 1) / ((ups[ups.length - 1] - ups[0]) / Sfxr.RATE);
}
const near = (value, want, within, what) => assert.ok(Math.abs(value - want) <= within, what + ': ' + value.toFixed(2) + ', not ' + want.toFixed(2));
// jsfxr's own tone, a sine at 440 Hz for a second (Params.prototype.tone: "p_base_freq = 0.35173364; // 440 Hz").
const A440 = { wave: 'sine', pitch: 0.35173364, attack: 0, sustain: 0.6641, decay: 0, punch: 0 };

test('the sorts are the buttons, each with its name', () => {
  assert.deepEqual(SORTS, ['coin', 'jump', 'laser', 'explosion', 'powerup', 'hit', 'blip', 'random']);
  assert.deepEqual([Sfxr.nameOf('powerup'), Sfxr.nameOf('coin'), Sfxr.nameOf('nothing')], ['Power-up', 'Coin', undefined]);
  assert.throws(() => Sfxr.make('nothing', 1), /no such sort of sound: nothing/);
});

// The longest a sort can be, from its maker: the sorts' sustain and decay are at most 0.4 and 0.5 (0.93 s, Explosion and Power-up),
// so under a second, as the help says; Random's attack is at most 1, and its sustain and decay at most 1.5, as it lifts a short
// sound's by up to 0.5. Each part is its setting squared times 100000 samples.
const LONGEST = (sort) => (sort === 'random' ? (1 + 1.5 ** 2 + 1.5 ** 2) * 100000 + 3 : Sfxr.RATE);

test('every sort makes a sound that is heard, is no longer than its maker allows, and never goes over 1 or is not a number', () => {
  for (const sort of SORTS) {
    for (let seed = 1; seed <= 40; seed++) {
      const samples = Sfxr.render(Sfxr.make(sort, seed)), where = sort + ' ' + seed;
      assert.ok(samples.length > 0 && samples.length <= LONGEST(sort), where + ': ' + samples.length);
      assert.ok(samples.every(Number.isFinite), where + ': a sample that is not a number');
      const peak = peakOf(samples);
      assert.ok(peak <= 1, where + ': ' + peak);
      if (sort !== 'random') assert.ok(peak > 0.02, where + ' is heard: ' + peak); // Random may be anything, as in sfxr
    }
  }
});

test('a sound that cannot be heard is one under -60 dBFS, or one of no length, and Random sometimes makes one', () => {
  assert.equal(Sfxr.isSilent(new Float32Array(0)), true);
  assert.equal(Sfxr.isSilent(Float32Array.of(0, 0.000999, -0.000999)), true);
  assert.equal(Sfxr.isSilent(Float32Array.of(0, 0.000999, -0.001)), false);
  // Measured over 2000 seeds: 579 peaks at -74.4 dBFS, 1343 at -60.1, 1371 at -59.4.
  assert.equal(Sfxr.isSilent(Sfxr.render(Sfxr.make('random', 579))), true);
  assert.equal(Sfxr.isSilent(Sfxr.render(Sfxr.make('random', 1343))), true);
  assert.equal(Sfxr.isSilent(Sfxr.render(Sfxr.make('random', 1371))), false);
  for (const sort of SORTS.filter((one) => one !== 'random')) assert.equal(Sfxr.isSilent(Sfxr.render(Sfxr.make(sort, 579))), false, sort);
});

test('the same seed gives the same settings and the same samples, noise too, and another seed another sound', () => {
  for (const sort of ['explosion', 'coin', 'random']) {
    const a = Sfxr.make(sort, 7), b = Sfxr.make(sort, 7);
    assert.deepEqual(a, b, sort);
    assert.deepEqual(Sfxr.render(a), Sfxr.render(b), sort);
    assert.notDeepEqual(Sfxr.render(Sfxr.make(sort, 8)), Sfxr.render(a), sort + ' with another seed');
  }
  assert.equal(Sfxr.make('explosion', 7).wave, 'noise');
  assert.notEqual(Sfxr.make('coin', 7).seed, 7, 'the noise has a seed of its own');
});

test('the model\'s pitch and envelope: jsfxr\'s own tone is 440 Hz for a second', () => {
  // jsfxr's Params.prototype.tone: "p_base_freq = 0.35173364; // 440 Hz" and "p_env_sustain = 0.6641; // 1 sec".
  const samples = Sfxr.render({ wave: 'sine', pitch: 0.35173364, attack: 0, sustain: 0.6641, decay: 0, punch: 0 });
  assert.ok(Math.abs(samples.length - Sfxr.RATE) < 10, String(samples.length));
  assert.ok(Math.abs(hertz(samples) - 440) < 3, String(hertz(samples)));
  assert.ok(Math.abs(hertz(Sfxr.render({ wave: 'sine', pitch: 0.35173364 * Math.SQRT2, sustain: 0.6641, decay: 0 })) - 880) < 6, 'and an octave up at √2 the setting');
});

// The parts of the loop, each against what its numbers say (sfxr's ResetSample and SynthSample).
test('the jump: after jumpAfter\'s time the pitch is the period times jumpBy\'s factor', () => {
  // jumpAfter 0.5: (1 - 0.5)² × 20000 + 32 = 5032 samples. jumpBy 0.5: the period × (1 - 0.5² × 0.9) = 0.775.
  const samples = Sfxr.render({ ...A440, jumpAfter: 0.5, jumpBy: 0.5 });
  near(pitchOf(samples, 0, 5000), 440, 1, 'before');
  near(pitchOf(samples, 5100, 20000), 440 / 0.775, 1, 'after');
  near(pitchOf(Sfxr.render({ ...A440, jumpAfter: 0.5, jumpBy: -0.5 }), 5100, 20000), 440 / 3.5, 1, 'down: × (1 + 0.5² × 10)');
});

test('a repeat starts the pitch again, and the jump is timed from each repeat\'s start, as in sfxr', () => {
  // repeat 0.5: every 5032 samples. jumpAfter 0.75: 0.25² × 20000 + 32 = 1282 samples into each.
  const samples = Sfxr.render({ ...A440, repeat: 0.5, jumpAfter: 0.75, jumpBy: 0.5 });
  for (const start of [0, 5032, 10064]) {
    near(pitchOf(samples, start + 100, start + 1200), 440, 1, 'before the jump in the repeat at ' + start);
    near(pitchOf(samples, start + 1400, start + 4950), 440 / 0.775, 1, 'after it');
  }
  // A repeat (every 1282) shorter than the jump's time (5032): it never comes. (jsfxr times it from the sound's start.)
  near(pitchOf(Sfxr.render({ ...A440, repeat: 0.75, jumpAfter: 0.5, jumpBy: 0.5 }), 0, 44000), 440, 1, 'no jump');
});

test('a slide goes up or down, and a floor ends the sound when the pitch falls to it', () => {
  const up = Sfxr.render({ ...A440, slide: 0.1 }), down = Sfxr.render({ ...A440, slide: -0.1 });
  near(pitchOf(up, 0, 2000), 445, 3, 'up, at the start');
  assert.ok(pitchOf(up, 40000, 44000) > 650, 'up, at the end: ' + pitchOf(up, 40000, 44000));
  assert.ok(pitchOf(down, 40000, 44000) < 300, 'down, at the end: ' + pitchOf(down, 40000, 44000));
  near(down.length, A440.sustain ** 2 * 100000, 3, 'with no floor it is as long as its envelope');
  assert.ok(Sfxr.render({ ...A440, pitch: 0.5, slide: -0.5, pitchFloor: 0.3 }).length < 2000, 'a floor ends it');
});

test('the filters: a low-pass smooths a square, a high-pass takes away what is off nought, vibrato wobbles the pitch', () => {
  const square = { ...A440, wave: 'square' };
  const steps = (samples) => samples.reduce((sum, v, i) => (i ? sum + (v - samples[i - 1]) ** 2 : 0), 0);
  assert.ok(steps(Sfxr.render({ ...square, lowPass: 0.2 })) < steps(Sfxr.render(square)) / 5, 'low-pass');
  // duty 0.5 makes the square high a quarter of the time, so its average is below nought.
  const mean = (samples) => samples.slice(1000, 5000).reduce((sum, v) => sum + v, 0) / 4000;
  assert.ok(mean(Sfxr.render({ ...square, duty: 0.5 })) < -0.05, 'off nought');
  assert.ok(Math.abs(mean(Sfxr.render({ ...square, duty: 0.5, highPass: 0.3 }))) < 0.005, 'high-pass');
  const wobbled = Sfxr.render({ ...A440, vibratoDepth: 0.3, vibratoSpeed: 0.3 }), parts = [];
  for (let at = 0; at + 2000 <= 44000; at += 2000) parts.push(pitchOf(wobbled, at, at + 2000));
  assert.ok(Math.min(...parts) < 400 && Math.max(...parts) > 490, 'vibrato: ' + Math.min(...parts) + ' to ' + Math.max(...parts));
});

test('the settings that go from -1 are jsfxr\'s params_signed', () => {
  // jsfxr: var params_signed = ["p_freq_ramp", "p_freq_dramp", "p_arp_mod", "p_duty_ramp", "p_pha_offset", "p_pha_ramp",
  // "p_lpf_ramp", "p_hpf_ramp"]; the same eight are sfxr's bipolar sliders.
  assert.deepEqual([...Sfxr.SIGNED].sort(), ['deltaSlide', 'dutySweep', 'highPassSweep', 'jumpBy', 'lowPassSweep', 'phaserOffset', 'phaserSweep', 'slide']);
});

test('Mutate keeps each setting within its slider, and one that Random put outside it goes no further out', () => {
  let laser = Sfxr.make('laser', 3);
  for (let seed = 1; seed <= 300; seed++) laser = Sfxr.mutate(laser, seed);
  for (const name of Sfxr.MUTATED) {
    const low = Sfxr.SIGNED.includes(name) ? -1 : 0;
    assert.ok(laser[name] >= low && laser[name] <= 1, name + ': ' + laser[name]);
  }
  // Random draws a repeat from -1 to 1, where the slider goes from 0: below 0, it may come up, never go further down.
  const seed = [...Array(50).keys()].find((one) => Sfxr.make('random', one + 1).repeat < -0.5) + 1;
  const first = Sfxr.make('random', seed);
  let random = first;
  for (let one = 1; one <= 300; one++) {
    const was = random.repeat;
    random = Sfxr.mutate(random, one);
    assert.ok(random.repeat >= first.repeat && random.repeat <= 1, 'repeat ' + random.repeat + ' from ' + first.repeat);
    assert.ok(Math.abs(random.repeat - was) <= 0.05 + 1e-12, 'a little at a time, not up to the slider at once: ' + was + ' to ' + random.repeat);
  }
  assert.ok(first.repeat < -0.5, 'a seed with a repeat below the slider was found: ' + first.repeat);
});

test('Mutate changes each setting by at most 0.05, some of them, and keeps the wave and the noise', () => {
  const was = Sfxr.make('laser', 3);
  for (let seed = 1; seed <= 20; seed++) {
    const now = Sfxr.mutate(was, seed);
    const moved = Sfxr.MUTATED.filter((name) => now[name] !== was[name]);
    assert.ok(moved.length > 0, 'seed ' + seed);
    for (const name of Sfxr.MUTATED) assert.ok(Math.abs(now[name] - was[name]) <= 0.05 + 1e-12, name);
    for (const name of Object.keys(Sfxr.DEFAULTS).filter((one) => !Sfxr.MUTATED.includes(one))) assert.equal(now[name], was[name], name);
    assert.deepEqual(Sfxr.mutate(was, seed), now, 'the same seed, the same variant');
  }
  assert.notDeepEqual(Sfxr.render(Sfxr.mutate(was, 1)), Sfxr.render(was));
});

test('an envelope part of no length is passed over, so no sample is lost to it, and a sound of no length is empty', () => {
  const samples = Sfxr.render({ wave: 'square', attack: 0, sustain: 0, decay: 0.3 });
  assert.ok(Math.abs(samples.length - 9000) <= 3, String(samples.length));
  assert.ok(samples.every(Number.isFinite));
  assert.ok(peakOf(samples) > 0.1);
  assert.equal(Sfxr.render({ attack: 0, sustain: 0, decay: 0 }).length, 0);
});

test('a sound that would go over 1 is turned down as a whole, not clipped', () => {
  // A saw with all the punch there is: the model goes far over 1 at the start of its sustain.
  const samples = Sfxr.render({ wave: 'saw', duty: 1, pitch: 0.4, sustain: 0.3, punch: 1, decay: 0.3 });
  assert.equal(peakOf(samples), 1);
  const ones = samples.filter((v) => Math.abs(v) === 1).length;
  assert.ok(ones <= 2, 'a peak, not a flat top: ' + ones);
});

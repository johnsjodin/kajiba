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

test('the sorts are the buttons, each with its name', () => {
  assert.deepEqual(SORTS, ['coin', 'jump', 'laser', 'explosion', 'powerup', 'hit', 'blip', 'random']);
  assert.deepEqual([Sfxr.nameOf('powerup'), Sfxr.nameOf('coin'), Sfxr.nameOf('nothing')], ['Power-up', 'Coin', undefined]);
  assert.throws(() => Sfxr.make('nothing', 1), /no such sort of sound: nothing/);
});

test('every sort makes a sound that is heard, is no longer than the model allows, and never goes over 1 or is not a number', () => {
  for (const sort of SORTS) {
    for (let seed = 1; seed <= 40; seed++) {
      const samples = Sfxr.render(Sfxr.make(sort, seed)), where = sort + ' ' + seed;
      assert.ok(samples.length > 0 && samples.length <= 3 * 110250 + 3, where + ': ' + samples.length);
      assert.ok(samples.every(Number.isFinite), where + ': a sample that is not a number');
      const peak = peakOf(samples);
      assert.ok(peak <= 1, where + ': ' + peak);
      if (sort !== 'random') assert.ok(peak > 0.02, where + ' is heard: ' + peak); // Random may be anything, as in sfxr
    }
  }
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

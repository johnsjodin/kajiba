'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Random } = require('../../src/engine/random.js');
const { Synth, DEFAULTS: SYNTH } = require('../../src/engine/synth.js');
const { Svf, DelayLine, gainOf } = require('../../src/engine/filters.js');
const { Formant, VOWELS, TABLE, bandsAt } = require('../../src/engine/formant.js');
const { create, NAMES, DEFAULTS } = require('../../src/engine/effects.js');
const { RATE, dB, tone, rms, peak, jump, play } = require('./listen.js');
const { tiny } = require('./tiny.js');

// Runs an effect over two arrays in blocks of 128, as the mixer does. `at` is { sample: fn }, each fn run
// before the block its sample is in. Returns the sides.
function run(fx, left, right = left.slice(), at = {}) {
  const L = new Float64Array(128), R = new Float64Array(128);
  for (let i = 0; i < left.length; i += 128) {
    const n = Math.min(128, left.length - i);
    for (const key of Object.keys(at)) if (key >= i && key < i + 128) at[key]();
    L.fill(0);
    R.fill(0);
    L.set(left.subarray(i, i + n));
    R.set(right.subarray(i, i + n));
    fx.process(L, R, 0, 128);
    left.set(L.subarray(0, n), i);
    right.set(R.subarray(0, n), i);
  }
  return { left, right };
}

const sine = (hz, seconds, level = 0.5) => Float64Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
const noise = (seconds, level = 0.5, seed = 1) => { const r = new Random(seed); return Float64Array.from({ length: Math.round(seconds * RATE) }, () => (r.next() * 2 - 1) * level); };
const click = (seconds) => { const x = new Float64Array(Math.round(seconds * RATE)); x[0] = 1; return x; };
const near = (a, b, within, what = '') => assert.ok(Math.abs(a - b) <= within, `${what} ${a}, not within ${within} of ${b}`);

// Every effect and the formant, doing something.
const ACTIVE = {
  eq: { lowCut: 80, low: 4, mid: -4, high: 4 },
  compressor: { threshold: -30 },
  drive: { drive: 0.5 },
  chorus: { mix: 0.5 },
  filter: { cutoff: 1000, resonance: 0.5 },
  delay: { sync: false, seconds: 0.05, feedback: 0.3, mix: 0.5 },
  reverb: { decay: 0.3, mix: 0.5 },
  limiter: { ceiling: -12 },
  formant: { mix: 1, vowel: 1.5, size: 2, glide: 0.1 },
};
const ALL = [...NAMES, 'formant'];
const make = (name, more = {}) => (name === 'formant' ? new Formant(RATE, { ...ACTIVE.formant, ...more }) : create(name, RATE, { ...ACTIVE[name], ...more }));

test('every effect is tested here, and an unknown one is refused', () => {
  assert.deepEqual(Object.keys(ACTIVE), ALL);
  assert.deepEqual(Object.keys(DEFAULTS), NAMES);
  assert.throws(() => create('toString', RATE), /no such effect/);
});

for (const name of ALL) {
  test(`${name}: silence stays silent, and a sound is changed`, () => {
    const quiet = run(make(name), new Float64Array(RATE));
    assert.equal(peak(quiet.left) + peak(quiet.right), 0);
    const x = noise(0.5), { left } = run(make(name), x.slice());
    assert.ok(left.some((v, i) => Math.abs(v - x[i]) > 0.01));
  });

  test(`${name}: a reset gives the same sound again, to the last bit`, () => {
    const fx = make(name), first = run(fx, noise(1), noise(1, 0.5, 2));
    fx.reset();
    const again = run(fx, noise(1), noise(1, 0.5, 2));
    assert.deepEqual(again.left, first.left);
    assert.deepEqual(again.right, first.right);
    assert.deepEqual(run(make(name), noise(1), noise(1, 0.5, 2)).left, first.left, 'and so does a new one');
  });

  test(`${name}: a sound that has died away leaves nothing, not numbers too small to work on fast`, () => {
    const fx = make(name), x = new Float64Array(30 * RATE);
    x.set(noise(0.2));
    const { left, right } = run(fx, x);
    assert.deepEqual(tiny(fx), []);
    assert.equal(peak(left, 29 * RATE) + peak(right, 29 * RATE), 0);
    assert.ok(!left.some((v) => v !== 0 && Math.abs(v) < 1e-30), 'a number that small came out');
  });
}

// The settings at their ends: [effect, setting, its ends].
const ENDS = [
  ['eq', 'low', [-24, 24]], ['eq', 'mid', [-24, 24]], ['eq', 'midHz', [20, 20000]], ['eq', 'high', [-24, 24]], ['eq', 'lowCut', [0, 20000]],
  ['compressor', 'threshold', [-60, 0]], ['compressor', 'ratio', [1, 100]], ['compressor', 'attack', [0, 1]], ['compressor', 'release', [0, 3]], ['compressor', 'makeUp', [0, 24]],
  ['drive', 'drive', [0, 1]], ['chorus', 'rate', [0, 10]], ['chorus', 'depth', [0, 1]],
  ['filter', 'cutoff', [1, 30000]], ['filter', 'resonance', [0, 1]], ['filter', 'type', ['low', 'high', 'band']],
  ['delay', 'seconds', [0, 10]], ['delay', 'feedback', [0, 2]], ['delay', 'tone', [1, 30000]], ['delay', 'pingPong', [false, true]],
  ['reverb', 'decay', [0, 30]], ['reverb', 'size', [0, 1]], ['reverb', 'preDelay', [0, 1]], ['reverb', 'tone', [1, 30000]],
  ['limiter', 'ceiling', [-24, 6]], ['formant', 'size', [-24, 24]], ['formant', 'vowel', [-1, 9]], ['formant', 'glide', [0, 2]], ['formant', 'mix', [0, 1]],
];

test('a very loud sound and settings at their ends give numbers that stay in bounds', () => {
  for (const [name, key, ends] of ENDS) {
    for (const end of ends) {
      const { left, right } = run(make(name, { [key]: end }), noise(1, 4), noise(1, 4, 2));
      assert.ok([left, right].every((x) => x.every(Number.isFinite)), `${name} ${key} ${end}`);
      assert.ok(peak(left) < 1000, `${name} ${key} ${end}: ${peak(left)}`);
    }
  }
});

test('a mix of 0 changes nothing, but may hold the sound back by the latency the effect says it has', () => {
  for (const name of ['compressor', 'drive', 'chorus', 'delay', 'reverb', 'formant']) {
    const fx = make(name, { mix: 0 }), x = noise(0.5), { left, right } = run(fx, x.slice()), late = fx.latency || 0;
    assert.deepEqual(left.slice(late), x.slice(0, x.length - late), name);
    assert.deepEqual(right, left, name);
  }
});

test('a setting changed while a tone plays does not click', () => {
  const changes = [['compressor', { makeUp: 12 }], ['drive', { drive: 1 }], ['drive', { mix: 0 }], ['chorus', { mix: 1 }], ['filter', { cutoff: 4000 }],
    ['delay', { mix: 1 }], ['reverb', { mix: 1 }], ['limiter', { ceiling: -24 }], ['limiter', { ceiling: 0 }], ['formant', { mix: 0 }], ['formant', { vowel: 4 }],
    ['eq', { low: -12 }], ['eq', { mid: 12 }], ['eq', { lowCut: 0 }], ['delay', { feedback: 0.9 }], ['delay', { seconds: 0.2 }], ['reverb', { size: 1 }], ['reverb', { decay: 3 }], ['reverb', { preDelay: 0.1 }], ['filter', { resonance: 0.9 }], ['filter', { type: 'high' }]];
  const heard = [];
  for (const [name, change] of changes) {
    const fx = make(name), settings = { ...DEFAULTS[name], ...ACTIVE[name], ...change };
    const { left } = run(fx, sine(110, 2), undefined, { [RATE]: () => fx.set(settings, 120) });
    const own = Math.max(jump(left, RATE / 2, RATE - 256), jump(left, RATE * 1.5, RATE * 2));
    const there = jump(left, RATE - 256, RATE * 1.5);
    if (there > own * 1.5) heard.push(`${name} ${JSON.stringify(change)}: ${(there / own).toFixed(1)} times the tone's own`);
  }
  assert.deepEqual(heard, []);
});

// ---- the filters

test('a filter, a cut and a shelf let through what they say', () => {
  const svf = (type, hz) => { const f = new Svf(RATE); f.set(type, 1000, 0); const x = sine(hz, 0.5); f.process(x, 0, x.length); return dB(tone(x, hz, RATE / 4) / 0.5); };
  near(svf('low', 100), 0, 0.2, 'low');
  assert.ok(svf('low', 10000) < -38 && svf('high', 100) < -38);
  near(svf('high', 10000), 0, 0.3, 'high');
  near(svf('band', 1000), 0, 0.1, 'band');
  const eq = (type, q, gain, hz) => { const f = new Svf(RATE); f.setEq(type, 1000, q, gain); const x = sine(hz, 0.5); f.process(x, 0, x.length); return dB(tone(x, hz, RATE / 4) / 0.5); };
  for (const gain of [6, -6]) {
    near(eq('bell', 1, gain, 1000), gain, 0.1, 'bell');
    near(eq('bell', 1, gain, 50), 0, 0.1, 'bell, far away');
    near(eq('lowshelf', Math.SQRT1_2, gain, 50), gain, 0.1, 'lowshelf');
    near(eq('lowshelf', Math.SQRT1_2, gain, 1000), gain / 2, 0.1, 'lowshelf, at its middle');
    near(eq('lowshelf', Math.SQRT1_2, gain, 15000), 0, 0.1, 'lowshelf, above');
    near(eq('highshelf', Math.SQRT1_2, gain, 18000), gain, 0.1, 'highshelf');
    near(eq('highshelf', Math.SQRT1_2, gain, 50), 0, 0.1, 'highshelf, below');
  }
  assert.throws(() => new Svf(RATE).set('notch', 1000, 0), /no such filter/);
  assert.throws(() => new Svf(RATE).setEq('notch', 1000, 1, 1), /no such filter/);
});

test('a band filter is as wide as it is told', () => {
  for (const [hz, width] of [[1000, 100], [3000, 300]]) {
    const at = (f) => { const b = new Svf(RATE); b.setBand(hz, width); const x = sine(f, 1); b.process(x, 0, x.length); return dB(tone(x, f, RATE / 2) / 0.5); };
    near(at(hz), 0, 0.1);
    near(at(Math.sqrt(hz * hz + (width * width) / 4) + width / 2), -3, 0.2, `${hz} Hz, above`);
    near(at(Math.sqrt(hz * hz + (width * width) / 4) - width / 2), -3, 0.2, `${hz} Hz, below`);
  }
});

test('a delay line gives back what was written, also between two samples', () => {
  const line = new DelayLine(100);
  for (let i = 0; i < 1000; i++) line.write(i);
  assert.equal(line.read(1), 999);
  assert.equal(line.read(100), 900);
  assert.equal(line.read(10.25), 989.75);
});

// ---- the formant

const voiceOf = (key) => {
  const synth = new Synth(RATE, { ...SYNTH, filter: { ...SYNTH.filter, cutoff: 20000 }, volumeEnvelope: { attack: 0.01, decay: 0.1, sustain: 1, release: 0.1 } });
  synth.noteOn(1, key, 1, 3);
  return play(synth, 1);
};

test('each vowel is loudest at its first band, with its other bands at their levels', () => {
  for (const [v, vowel] of VOWELS.entries()) {
    const at = (hz) => { const { left } = run(new Formant(RATE, { mix: 1, vowel: v, size: 0, glide: 0 }), sine(hz, 0.5)); return dB(tone(left, hz, RATE / 4) / 0.5); };
    const first = at(TABLE[vowel][0][0]);
    // The first band is so loud that its edge adds a little to the others (3.3 dB to U's second).
    for (const [hz, level] of TABLE[vowel].slice(1, 3)) near(at(hz) - first, level, 4, `${vowel} at ${hz} Hz:`);
    const between = Math.sqrt(TABLE[vowel][1][0] * TABLE[vowel][2][0]);
    assert.ok(at(between) < first - 15, `${vowel}: ${between.toFixed(0)} Hz is ${(at(between) - first).toFixed(1)} dB from the top`);
  }
});

test('a vowel between two lies between them, and a larger throat moves the bands down', () => {
  const out = new Float64Array(15);
  const middle = bandsAt(0.5, 0, out)[0];
  near(middle, Math.sqrt(TABLE.A[0][0] * TABLE.E[0][0]), 0.001);
  near(bandsAt(0, -12, out)[0], TABLE.A[0][0] / 2, 0.001);
  near(bandsAt(99, 0, out)[0], TABLE.U[0][0], 0.001);
});

test('the formant is on average as loud as what goes in, over vowels and keys', () => {
  const all = [];
  for (const key of [45, 52, 57, 64, 69]) {
    const { left } = voiceOf(key), dry = rms(left, RATE / 4);
    for (const v of VOWELS.keys()) all.push(dB(rms(run(new Formant(RATE, { mix: 1, vowel: v, size: 0, glide: 0 }), left.slice()).left, RATE / 4) / dry));
  }
  near(all.reduce((a, b) => a + b) / all.length, 0, 1, 'the mean');
  assert.ok(Math.min(...all) > -8 && Math.max(...all) < 8, `${Math.min(...all)} to ${Math.max(...all)}`);
});

test('the vowel glides for as long as it is told', () => {
  const f = new Formant(RATE, { mix: 1, vowel: 0, size: 0, glide: 0.5 });
  f.set({ mix: 1, vowel: 4, size: 0, glide: 0.5 });
  run(f, new Float64Array(RATE / 4));
  assert.ok(f.vowel > 3 && f.vowel < 3.8, String(f.vowel));
  run(f, new Float64Array(RATE / 4));
  near(f.vowel, 4, 0.05);
});

// ---- the effects, one at a time

test('the EQ lifts and cuts what it says', () => {
  const at = (settings, hz) => dB(tone(run(create('eq', RATE, settings), sine(hz, 1)).left, hz, RATE / 2) / 0.5);
  near(at({}, 1000), 0, 1e-9, 'flat');
  near(at({ low: 6 }, 30), 6, 0.3, 'low');
  near(at({ mid: -9, midHz: 2000 }, 2000), -9, 0.1, 'mid');
  near(at({ high: 5 }, 18000), 5, 0.3, 'high');
  near(at({ lowCut: 100 }, 100), -3, 0.1, 'lowCut');
  assert.ok(at({ lowCut: 100 }, 25) < -20);
});

test('the compressor turns down what is over the threshold by its ratio, both sides alike', () => {
  const steady = (level, settings = {}) => {
    const fx = create('compressor', RATE, { threshold: -20, ratio: 4, attack: 0, release: 0.5, ...settings });
    // A square holds one level, so what it is turned down by can be worked out exactly.
    const x = Float64Array.from({ length: RATE }, (_, i) => (i % 100 < 50 ? level : -level));
    return { ...run(fx, x, x.map((v) => v / 2)), fx };
  };
  near(dB(peak(steady(gainOf(-8)).left, RATE / 2)), -17, 0.05, '12 dB over by 4 to 1: ');
  near(steady(gainOf(-8)).fx.turnedDown(), 9, 0.05, 'the meter: ');
  near(steady(gainOf(-8), { mix: 0 }).fx.turnedDown(), 0, 1e-9, 'the meter, with none of it heard: ');
  const half = steady(gainOf(-8), { mix: 0.5 });
  near(dB(peak(half.left, RATE / 2)), -8 - half.fx.turnedDown(), 0.05, 'half of it heard: ');
  near(steady(gainOf(-8), { makeUp: 6 }).fx.turnedDown(), 9, 0.05, 'the make-up is not counted: ');
  near(dB(peak(steady(gainOf(-30)).left, RATE / 2)), -30, 1e-6, 'below: ');
  near(dB(peak(steady(gainOf(-30), { makeUp: 6 }).left, RATE / 2)), -24, 1e-6, 'made up: ');
  const { left, right } = steady(gainOf(-8));
  near(peak(left, RATE / 2) / peak(right, RATE / 2), 2, 1e-9);
});

test('the compressor takes its attack and release times', () => {
  const fx = create('compressor', RATE, { threshold: -20, ratio: 1000, attack: 0.05, release: 0.2 });
  const x = new Float64Array(RATE * 2).fill(1);
  x.fill(0.001, RATE);
  const seen = {};
  const look = (at, name) => [Math.round(at * RATE), () => { seen[name] = fx.reduction; }];
  run(fx, x, x.slice(), Object.fromEntries([look(0.05, 'attack'), look(0.99, 'full'), look(1.2, 'release')]));
  near(seen.full, 20, 0.1);
  near(seen.attack / seen.full, 1 - Math.exp(-1), 0.03, 'after the attack: ');
  near(seen.release / seen.full, Math.exp(-1), 0.03, 'after the release: ');
});

// How much of x is not `hz` (k whole turns in x) or an overtone of it, in dB under the whole.
function junk(x, k) {
  const N = x.length;
  let good = 0;
  for (let h = k; h < N / 2; h += k) {
    let re = 0, im = 0;
    for (let i = 0; i < N; i++) { const a = (2 * Math.PI * ((h * i) % N)) / N; re += x[i] * Math.cos(a); im += x[i] * Math.sin(a); }
    good += (2 * (re * re + im * im)) / (N * N);
  }
  const all = rms(x) ** 2;
  return 10 * Math.log10(Math.max(1e-16, (all - good) / all));
}

test('the drive adds overtones but few false notes, and keeps a usual level', () => {
  const N = 8192;
  const driven = (drive, k, level) => {
    const x = Float64Array.from({ length: N * 3 }, (_, i) => level * Math.sin((2 * Math.PI * k * i) / N));
    return run(create('drive', RATE, { drive, mix: 1 }), x).left.slice(N * 2);
  };
  // About 5 kHz, where nearly every overtone is above half the sample rate, and about 1 kHz.
  for (const [drive, k, most] of [[0, 929, -120], [0.35, 929, -50], [1, 929, -36], [0.35, 187, -60], [1, 187, -42]]) {
    const is = junk(driven(drive, k, 0.5), k);
    assert.ok(is < most, `drive ${drive}, ${Math.round((k * RATE) / N)} Hz: ${is.toFixed(0)} dB`);
  }
  for (const drive of [0, 0.3, 0.6, 1]) near(dB(peak(driven(drive, 37, 0.25)) / 0.25), 0, 1.5, `the level at drive ${drive}: `);
  const soft = driven(0.1, 37, 0.25), hard = driven(0.8, 37, 0.25), third = (x) => tone(x, (3 * 37 * RATE) / N) / tone(x, (37 * RATE) / N);
  assert.ok(third(hard) > third(soft) * 5);
});

test('the drive lets through the treble, and says how late it is', () => {
  const at = (hz) => dB(tone(run(create('drive', RATE, { drive: 0, mix: 1 }), sine(hz, 0.5, 0.05)).left, hz, RATE / 4) / 0.05);
  near(at(1000), 0, 0.2);
  near(at(10000), 0, 0.5);
  near(at(15000), 0, 2);
  // Half and half they would hollow each other out if they were not equally late.
  const half = (hz) => dB(tone(run(create('drive', RATE, { drive: 0, mix: 0.5 }), sine(hz, 0.5, 0.05)).left, hz, RATE / 4) / 0.05);
  near(half(15000), 0, 1.2, 'mixed');
  const fx = create('drive', RATE, { drive: 0, mix: 1 }), { left } = run(fx, click(0.01));
  assert.equal(left.indexOf(peak(left)), fx.latency);
});

test('the chorus makes a sound wide, moves its pitch a little and keeps its level', () => {
  const x = noise(3), { left, right } = run(create('chorus', RATE, { rate: 1, depth: 1, mix: 1 }), x.slice());
  let both = 0;
  for (let i = RATE; i < left.length; i++) both += left[i] * right[i];
  const alike = both / (left.length - RATE) / (rms(left, RATE) * rms(right, RATE));
  assert.ok(alike < 0.8, `the sides are ${alike.toFixed(2)} alike`);
  near(dB(rms(left, RATE) / rms(x, RATE)), 0, 3, 'the level');
});

test('the filter effect is a filter', () => {
  const at = (settings, hz) => dB(tone(run(create('filter', RATE, { cutoff: 1000, resonance: 0, ...settings }), sine(hz, 0.5)).left, hz, RATE / 4) / 0.5);
  near(at({}, 100), 0, 0.2);
  assert.ok(at({}, 10000) < -38);
  assert.ok(at({ type: 'high' }, 100) < -38);
});

const loudest = (x, from, to) => { let at = from; for (let i = from; i < to; i++) if (Math.abs(x[i]) > Math.abs(x[at])) at = i; return at; };

test('the delay repeats at its time, each repeat as much softer as the feedback says', () => {
  const { left } = run(create('delay', RATE, { sync: false, seconds: 0.25, feedback: 0.5, tone: 20000, mix: 0.5 }), click(1));
  const first = Math.round(0.25 * RATE), one = loudest(left, 1000, first + 1000), two = loudest(left, first + 1000, 2 * first + 1000);
  near(one, first, 1);
  near(two, 2 * first, 1);
  near(left[0], 0.5, 1e-9, 'the sound itself');
  assert.ok(left[two] / left[one] > 0.4 && left[two] / left[one] < 0.5);
});

test('a synced delay follows the tempo, and ping pong changes side', () => {
  for (const tempo of [60, 120, 174]) {
    const { left } = run(create('delay', RATE, { sync: true, beats: 0.75, mix: 1 }, tempo), click(2));
    near(loudest(left, 100, 2 * RATE), (0.75 * 60 * RATE) / tempo, 1, `${tempo} beats a minute`);
  }
  const { left, right } = run(create('delay', RATE, { sync: false, seconds: 0.1, feedback: 0.6, pingPong: true, mix: 1 }), click(1));
  const t = Math.round(0.1 * RATE);
  for (const [k, loud, soft] of [[1, left, right], [2, right, left], [3, left, right]]) {
    assert.ok(Math.abs(loud[loudest(loud, k * t - 50, k * t + 50)]) > 0.05, `repeat ${k}`);
    assert.ok(peak(soft, k * t - 50, k * t + 50) < 1e-9, `repeat ${k} on the other side`);
  }
});

// The time x takes to fall 60 dB, from how it falls from -5 to -35 dB.
function fallTime(x) {
  const energy = new Float64Array(x.length + 1);
  for (let i = x.length - 1; i >= 0; i--) energy[i] = energy[i + 1] + x[i] * x[i];
  const at = (level) => energy.findIndex((e) => 10 * Math.log10(e / energy[0]) < level) / RATE;
  return (at(-35) - at(-5)) * 2;
}

test('the reverb dies away in its decay time (500 Hz to 1 kHz), and treble sooner with a darker tone', () => {
  const band = (settings, hz) => {
    const { left } = run(create('reverb', RATE, { preDelay: 0, mix: 1, ...settings }), click(settings.decay + 1));
    for (let k = 0; k < 2; k++) { const f = new Svf(RATE); f.setBand(hz, hz * 0.7); f.process(left, 0, left.length); }
    return fallTime(left) / settings.decay;
  };
  for (const decay of [0.5, 2, 5]) {
    for (const size of [0, 0.5, 1]) {
      for (const hz of [500, 1000]) near(band({ decay, size, tone: 20000 }, hz), 1, 0.08, `decay ${decay}, size ${size}, ${hz} Hz:`);
    }
  }
  assert.ok(band({ decay: 2, tone: 2000 }, 4000) < band({ decay: 2, tone: 20000 }, 4000) * 0.5);
});

test('the reverb is about as loud as what goes in, wide, smooth and as late as its pre-delay', () => {
  const x = noise(6), { left, right } = run(create('reverb', RATE, { decay: 2, size: 0.5, tone: 20000, mix: 1 }), x.slice(), noise(6, 0.5, 2));
  near(dB(rms(left, 4 * RATE) / rms(x)), 0, 2, 'the level');
  let both = 0;
  for (let i = 3 * RATE; i < left.length; i++) both += left[i] * right[i];
  assert.ok(Math.abs(both / (left.length - 3 * RATE) / (rms(left, 3 * RATE) * rms(right, 3 * RATE))) < 0.2);
  const start = (preDelay) => run(create('reverb', RATE, { preDelay, mix: 1 }), click(0.5)).left.findIndex((v) => Math.abs(v) > 1e-6);
  near(start(0.1) - start(0.01), 0.09 * RATE, 2, 'the pre-delay');
  // Dense: a tenth of a second in, no single sample stands far above the sound around it.
  const tail = run(create('reverb', RATE, { decay: 3, preDelay: 0, mix: 1 }), click(0.5)).left;
  const crest = peak(tail, 0.2 * RATE, 0.3 * RATE) / rms(tail, 0.2 * RATE, 0.3 * RATE);
  assert.ok(crest < 6, `the peak is ${crest.toFixed(1)} times the mean`);
});

// The reverb sways by itself, so two times round a loop rendered with it were not the same, and the file had a seam (Kajiba's
// docs/session-log/2026-12-07.md). Fitted to a time round, it sways a whole number of times in each.
test('a reverb fitted to a loop sways the same in each time round, sample by sample, and a loop too short for a slow sway holds it still', () => {
  const rounds = (samples, fit) => {
    const x = new Float64Array(4 * samples), burst = noise(0.1);
    for (let k = 0; k < 4; k++) x.set(burst, k * samples);
    const fx = create('reverb', RATE, { decay: 0.1, mix: 1 }); // what one time round leaves in the next has died away
    if (fit) fx.fitSway(samples);
    const { left } = run(fx, x);
    let most = 0;
    for (let i = 0; i < samples; i++) most = Math.max(most, Math.abs(left[2 * samples + i] - left[3 * samples + i]));
    return dB(most / peak(left));
  };
  // The blocks of 128 fall differently each time round (none of these is a whole number of them): the sway must not follow them.
  for (const samples of [2 * RATE, 1.7 * RATE, 0.5 * RATE, 0.2 * RATE]) {
    assert.ok(rounds(samples, false) > -40, `${samples}: without it, two times round are not the same`);
    assert.ok(rounds(samples, true) < -120, `${samples}: fitted, ${rounds(samples, true).toFixed(1)} dB apart`);
  }
  // How many times a second it sways: 0.7 on its own, as near that as a whole number each time round, never over 3 (a warble).
  const pace = (seconds) => { const fx = create('reverb', RATE); if (seconds !== null) fx.fitSway(seconds * RATE); return Math.round(fx.step * RATE * 1000) / 1000; };
  assert.deepEqual([null, 2, 1.7, 5, 0.5, 1 / 3, 0.2, 0].map(pace), [0.7, 0.5, 0.588, 0.8, 2, 3, 0, 0.7]);
});

test('nothing gets past the limiter, and it works evenly', () => {
  const cases = {
    'loud noise': [noise(1, 4), noise(1, 4, 2)],
    'one sample far over': [click(0.2).map((v, i) => (i === 5000 ? -9 : 0.01)), new Float64Array(Math.round(0.2 * RATE))],
    'a low tone far over': [sine(50, 1, 5), sine(50, 1, 5)],
    'a sudden loud start': [sine(200, 1, 3).map((v, i) => (i < RATE / 2 ? 0 : v)), noise(1, 0.1)],
    'many peaks close together': [noise(1, 1).map((v, i) => (i % 37 === 0 ? v * 8 : v * 0.2)), noise(1, 1, 3)],
  };
  for (const ceiling of [-1, -12]) {
    for (const [name, [l, r]] of Object.entries(cases)) {
      const fx = create('limiter', RATE, { ceiling }), { left, right } = run(fx, l.slice(), r.slice());
      const most = Math.max(peak(left), peak(right));
      assert.ok(most <= gainOf(ceiling), `${name}, ${ceiling} dB: ${dB(most)}`);
      assert.ok(Math.max(peak(l), peak(r)) > gainOf(ceiling) * 1.1, `${name} does not need the limiter`);
    }
  }
  const { left } = run(create('limiter', RATE, { ceiling: -1 }), sine(50, 1, 2));
  assert.ok(jump(left, RATE / 2) < 0.02, 'a low tone is not cut into pieces: ' + jump(left, RATE / 2));
});

test('the limiter turns the level down evenly; it does not cut the peaks off', () => {
  // How much each sample was turned down. It is a mean of many levels, so it can only change a little from
  // one sample to the next. A peak cut off by itself would be a jump.
  const fx = create('limiter', RATE, { ceiling: -6 }), x = noise(1, 4).map((v, i) => (i % 900 < 450 ? v : v * 0.2));
  const late = fx.latency, y = run(fx, x.slice()).left;
  let most = 0, count = 0;
  for (let i = late + 1; i < x.length; i++) {
    const now = x[i - late], before = x[i - late - 1];
    if (Math.abs(now) < 0.05 || Math.abs(before) < 0.05) continue;
    most = Math.max(most, Math.abs(y[i] / now - y[i - 1] / before));
    count++;
  }
  assert.ok(count > RATE / 2);
  assert.ok(most < 1 / late, `the level moved ${most} in one sample`);
});

test('the limiter has already turned down when the peak comes, and it is the peak that meets the ceiling', () => {
  const at = 5000, fx = create('limiter', RATE, { ceiling: -6 }), x = new Float64Array(9000).fill(0.1);
  x[at] = 4;
  const y = run(fx, x.slice()).left, late = fx.latency, gain = (i) => y[i + late] / x[i], need = gainOf(-6) / 4;
  near(gain(at), need, 1e-9, 'at the peak');
  near(gain(at - 1), need, 0.02, 'right before it');
  near(gain(at + 1), need, 0.02, 'right after it');
  assert.ok(gain(at - Math.round(late / 2)) < 0.75 && gain(at - Math.round(late / 2)) > need * 1.5, 'half way down: ' + gain(at - Math.round(late / 2)));
  near(gain(at - late - 2), 1, 1e-9, 'before it can be seen');
});

test('the limiter leaves what is below the ceiling alone, only later, and lets go after a peak', () => {
  const fx = create('limiter', RATE, { ceiling: -1 }), x = noise(0.5, 0.8), { left } = run(fx, x.slice());
  const late = fx.latency;
  assert.ok(late > 0 && late < 0.003 * RATE);
  for (let i = late; i < x.length; i++) near(left[i], x[i - late], 1e-9, `sample ${i}:`);
  const after = run(create('limiter', RATE, { ceiling: -1 }), sine(1000, 2, 0.5).map((v, i) => (i < 1000 ? v * 6 : v))).left;
  near(tone(after, 1000, RATE, 2 * RATE), 0.5, 0.001, 'a second later');
});

test('the chorus does not click as its depth is turned', () => {
  const chorus = create('chorus', RATE, { rate: 0.8, depth: 0, mix: 1 }, 120), L = new Float64Array(128), R = new Float64Array(128);
  let n = 0, last = 0;
  // The largest step between two samples, as the depth goes to `depth` over 20 blocks, or stays there.
  const jumpOf = (from, to) => {
    let most = 0;
    for (let b = 0; b < 20; b++) {
      chorus.set({ rate: 0.8, depth: from + ((to - from) * (b + 1)) / 20, mix: 1 }, 120);
      for (let i = 0; i < 128; i++, n++) L[i] = R[i] = 0.25 * Math.sin((2 * Math.PI * 440 * n) / RATE);
      chorus.process(L, R, 0, 128);
      for (const x of L) {
        most = Math.max(most, Math.abs(x - last));
        last = x;
      }
    }
    return most;
  };
  for (let k = 0; k < 10; k++) jumpOf(0, 0);
  const still = jumpOf(0, 0);
  for (let k = 0; k < 4; k++) {
    for (const [from, to] of [[0, 1], [1, 1], [1, 0], [0, 0]]) {
      const jump1 = jumpOf(from, to);
      assert.ok(jump1 < 1.6 * still, `from ${from} to ${to}: ${(jump1 / still).toFixed(2)} times as large`);
    }
  }
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Random, seedOf } = require('../../src/engine/random.js');
const Waves = require('../../src/engine/waves.js');
const { Envelope } = require('../../src/engine/envelope.js');
const { Synth, DEFAULTS, POLYPHONY, MAX_UNISON, hz } = require('../../src/engine/synth.js');
const { RATE, dB, tone, rms, peak, jump, play } = require('./listen.js');

// One plain oscillator, wide open and with no slow edges, unless a test says otherwise.
const PLAIN = { ...DEFAULTS, oscillators: [{ on: true, wave: 'sine', octave: 0, level: 1 }],
  filter: { type: 'low', cutoff: 20000, resonance: 0, envelope: 0, keyTrack: 0 },
  volumeEnvelope: { attack: 0.001, decay: 0.01, sustain: 1, release: 0.05 } };
const osc = (wave, more = {}) => [{ on: true, wave, octave: 0, level: 1, ...more }];
const note = (settings, key = 69, seconds = 1, strength = 1) => {
  const synth = new Synth(RATE, { ...PLAIN, ...settings });
  synth.noteOn(1, key, strength, 5);
  return play(synth, seconds);
};

test('chance is the same for the same seed, spread out, and not the same for another', () => {
  const row = (seed) => { const r = new Random(seed); return Array.from({ length: 5000 }, () => r.next()); };
  assert.deepEqual(row(7), row(7));
  assert.notDeepEqual(row(7).slice(0, 5), row(8).slice(0, 5));
  const x = row(1);
  assert.ok(x.every((v) => v >= 0 && v < 1));
  assert.ok(Math.abs(x.reduce((a, b) => a + b) / x.length - 0.5) < 0.02);
});

test('a seed depends on every part and on their order', () => {
  assert.equal(seedOf(1, 2, 3), seedOf(1, 2, 3));
  const all = new Set();
  for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) for (let c = 0; c < 12; c++) all.add(seedOf(a, b, c));
  assert.equal(all.size, 12 * 12 * 12);
});

test('each wave rises from 0, peaks near 1 and has no offset', () => {
  for (const name of Waves.NAMES) {
    const table = Waves.all()[name][Waves.COUNTS.length - 1];
    assert.equal(table.length, Waves.SIZE + 1);
    assert.equal(table[Waves.SIZE], table[0], name + ' goes round');
    assert.ok(Math.abs(table[0]) < 0.01 && table[8] > 0, name + ' rises from 0');
    assert.ok(peak(table) > 0.98 && peak(table) < 1.2, name + ' peaks at ' + peak(table));
    assert.ok(Math.abs(table.subarray(0, Waves.SIZE).reduce((a, b) => a + b, 0) / Waves.SIZE) < 1e-6, name + ' has an offset');
  }
});

test('a tone gets the richest table with no overtone above half the sample rate', () => {
  for (let f = 20; f < 22000; f *= 1.07) {
    const step = (f * Waves.SIZE) / RATE;
    const level = Waves.levelFor(step);
    assert.ok(Waves.COUNTS[level] * f <= RATE / 2, Math.round(f) + ' Hz goes over');
    if (level < Waves.COUNTS.length - 1) assert.ok(Waves.COUNTS[level + 1] * f > RATE / 2, Math.round(f) + ' Hz could be richer');
  }
});

test('what a wave adds that is not an overtone is at least 70 dB below it', () => {
  const N = 8192; // k whole turns in N samples: every overtone is one exact frequency, and the rest is the error
  for (const name of Waves.NAMES) {
    for (const k of [11, 97, 431, 1723]) {
      const step = (k * Waves.SIZE) / N, table = Waves.all()[name][Waves.levelFor(step)], x = new Float64Array(N);
      for (let i = 0, at = 100.37; i < N; i++, at += step) {
        const p = at % Waves.SIZE, j = p | 0;
        x[i] = table[j] + (table[j + 1] - table[j]) * (p - j);
      }
      let overtones = 0;
      for (let h = k; h < N / 2; h += k) {
        let re = 0, im = 0;
        for (let i = 0; i < N; i++) { const a = (2 * Math.PI * ((h * i) % N)) / N; re += x[i] * Math.cos(a); im += x[i] * Math.sin(a); }
        overtones += (2 * (re * re + im * im)) / (N * N);
      }
      const all = rms(x) ** 2;
      const below = 10 * Math.log10(Math.max(1e-16, (all - overtones) / all));
      assert.ok(below < -70, `${name} at ${Math.round((k * RATE) / N)} Hz: ${below.toFixed(1)} dB`);
    }
  }
});

test('an envelope attacks, falls to its level, holds it and dies away in the times it is given', () => {
  const shape = { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3 };
  const e = new Envelope(RATE);
  const run = (seconds) => { for (let i = 0; i < Math.round((seconds * RATE) / 16); i++) e.advance(16, shape); return e.value; };
  assert.equal(e.on, false);
  e.start();
  assert.ok(Math.abs(run(0.05) - 0.5) < 0.01);
  assert.ok(run(0.051) > 0.98);
  assert.ok(Math.abs(run(0.2) - 0.5) < 0.01);
  assert.ok(Math.abs(run(1) - 0.5) < 1e-6);
  e.release();
  assert.ok(run(0.3) < 0.0055);
  run(0.6);
  assert.equal(e.on, false);
  assert.equal(e.value, 0);
});

test('an envelope with nothing to hold ends by itself, and one let go in its attack falls from there', () => {
  const pluck = new Envelope(RATE);
  pluck.start();
  for (let i = 0; i < 2000; i++) pluck.advance(16, { attack: 0, decay: 0.05, sustain: 0, release: 1 });
  assert.equal(pluck.on, false);
  const early = new Envelope(RATE);
  const shape = { attack: 1, decay: 1, sustain: 1, release: 0.1 };
  early.start();
  for (let i = 0; i < 100; i++) early.advance(16, shape);
  const before = early.value;
  early.release();
  assert.ok(early.advance(16, shape) < before);
});

test('a key plays its own pitch, and the octave moves it', () => {
  assert.ok(Math.abs(hz(60) - 261.6256) < 0.001);
  for (const [key, octave, expected] of [[69, 0, 440], [69, 1, 880], [69, -1, 220], [45, 0, 110]]) {
    const { left } = note({ oscillators: osc('sine', { octave }) }, key);
    const at = (f) => tone(left, f, RATE / 4, RATE);
    assert.ok(at(expected) > 0.15, `${key} with octave ${octave}`);
    assert.ok(dB(at(expected * 1.06) / at(expected)) < -60, 'a semitone away is silent');
  }
});

test('a saw has every overtone, a square the odd ones', () => {
  const part = (wave, h) => { const { left } = note({ oscillators: osc(wave) }, 57); return tone(left, 220 * h, RATE / 4, RATE) / tone(left, 220, RATE / 4, RATE); };
  for (const h of [2, 3, 4, 5]) assert.ok(Math.abs(part('saw', h) * h - 1) < 0.02, 'saw ' + h);
  for (const h of [3, 5]) assert.ok(Math.abs(part('square', h) * h - 1) < 0.02, 'square ' + h);
  for (const h of [2, 4]) assert.ok(part('square', h) < 0.001, 'square ' + h);
});

test('the filter lets through what its type says', () => {
  const level = (type, key) => { const { left } = note({ filter: { type, cutoff: 1000, resonance: 0, envelope: 0, keyTrack: 0 } }, key); return dB(tone(left, hz(key), RATE / 4, RATE) / 0.25); };
  const low = 36, mid = 83, high = 119; // 65, 988 and 7902 Hz
  assert.ok(level('low', low) > -1 && level('low', high) < -30);
  assert.ok(level('high', low) < -30 && level('high', high) > -1);
  assert.ok(level('band', mid) > -7 && level('band', low) < level('band', mid) - 10 && level('band', high) < level('band', mid) - 10);
});

test('resonance lifts what is at the cutoff, and stays in bounds at its most', () => {
  const at = (resonance) => { const { left } = note({ filter: { type: 'low', cutoff: hz(84), resonance, envelope: 0, keyTrack: 0 } }, 84); return tone(left, hz(84), RATE / 2, RATE); };
  assert.ok(at(0.8) > at(0) * 3);
  const { left } = note({ oscillators: osc('saw'), filter: { type: 'low', cutoff: 1200, resonance: 1, envelope: 4, keyTrack: 1 } }, 40, 2);
  assert.ok(left.every(Number.isFinite) && peak(left) < 20);
});

test('the filter envelope opens the filter and closes it again, and key tracking opens it for high notes', () => {
  const moving = note({ oscillators: osc('saw'), filter: { type: 'low', cutoff: 300, resonance: 0, envelope: 5, keyTrack: 0 },
    filterEnvelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.1 } }, 45).left;
  const overtone = (from) => tone(moving, 20 * 110, from, from + 2000) / tone(moving, 110, from, from + 2000);
  assert.ok(overtone(500) > overtone(30000) * 10);
  const tracked = (keyTrack) => { const { left } = note({ filter: { type: 'low', cutoff: 1000, resonance: 0, envelope: 0, keyTrack } }, 96); return tone(left, hz(96), RATE / 4, RATE); };
  assert.ok(tracked(1) > tracked(0) * 3);
});

test('strength is loudness, and noise has no pitch', () => {
  const half = note({}, 69, 1, 0.5).left, full = note({}, 69, 1, 1).left;
  assert.ok(Math.abs(rms(half, RATE / 4) / rms(full, RATE / 4) - 0.5) < 0.001);
  const hiss = note({ oscillators: [], noise: 1 }).left;
  assert.ok(rms(hiss, RATE / 4) > 0.1);
  assert.ok(tone(hiss, 440, RATE / 4, RATE) < 0.01);
});

test('unison makes the sound wide without making it much louder, and one copy is in the middle', () => {
  const one = note({ oscillators: osc('saw') }, 57, 2);
  assert.deepEqual(one.left, one.right);
  for (const unison of [2, 4, MAX_UNISON]) {
    const { left, right } = note({ oscillators: osc('saw'), unison, detune: 20 }, 57, 2);
    let lr = 0;
    for (let i = RATE / 4; i < left.length; i++) lr += left[i] * right[i];
    const alike = lr / (left.length - RATE / 4) / (rms(left, RATE / 4) * rms(right, RATE / 4));
    assert.ok(alike < 0.97, `${unison} copies: the sides are ${alike.toFixed(3)} alike`);
    const louder = dB(Math.hypot(rms(left, RATE / 4), rms(right, RATE / 4)) / Math.hypot(rms(one.left, RATE / 4), rms(one.right, RATE / 4)));
    assert.ok(Math.abs(louder) < 3, `${unison} copies are ${louder.toFixed(1)} dB louder`);
  }
});

test('a note starts exactly where it should, and is silent before', () => {
  const synth = new Synth(RATE, PLAIN);
  const at = 1000; // not at the start of a block or of a step
  const { left } = play(synth, 0.1, [[at / RATE, () => synth.noteOn(1, 69, 1, 5)]]);
  assert.equal(peak(left, 0, at), 0);
  assert.ok(peak(left, at, at + 8) > 0);
});

test('a note that is let go dies away and frees its voice', () => {
  const synth = new Synth(RATE, PLAIN);
  synth.noteOn(1, 69, 1, 5);
  synth.noteOn(2, 72, 1, 6);
  assert.equal(synth.playing, 2);
  const { left } = play(synth, 1, [[0.3, () => synth.noteOff(1)], [0.5, () => synth.releaseAll()]]);
  assert.equal(synth.playing, 0);
  assert.equal(peak(left, RATE * 0.8), 0);
  assert.ok(synth.voices.every((v) => !v.volume.on));
});

test('a note with a length lets go by itself, exactly there, as if its key had been let go', () => {
  const at = 5001; // not at the start of a block or of a step
  const own = new Synth(RATE, PLAIN), key = new Synth(RATE, PLAIN);
  own.noteOn(1, 69, 1, 5, at);
  key.noteOn(1, 69, 1, 5);
  const a = play(own, 0.5).left, b = play(key, 0.5, [[at / RATE, () => key.noteOff(1)]]).left;
  assert.deepEqual(a.slice(0, at), b.slice(0, at));
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-9));
  assert.equal(own.playing, 0);
  assert.equal(peak(a, 0.4 * RATE), 0);
  const early = new Synth(RATE, PLAIN); // let go by its key first: nothing more happens at its length
  early.noteOn(1, 69, 1, 5, at);
  const same = new Synth(RATE, PLAIN);
  same.noteOn(1, 69, 1, 5);
  const off = (synth) => play(synth, 0.5, [[0.01, () => synth.noteOff(1)]]).left;
  assert.deepEqual(off(early), off(same));
});

test('a slide moves the pitch over the length of the note', () => {
  const synth = new Synth(RATE, PLAIN);
  synth.noteOn(1, 57, 1, 5, RATE, 12);
  const { left } = play(synth, 1);
  const turns = (from, to) => { let n = 0; for (let i = from + 1; i < to; i++) if (left[i - 1] < 0 && left[i] >= 0) n++; return (n * RATE) / (to - from); };
  assert.ok(Math.abs(turns(0, RATE / 10) - 220 * 2 ** 0.05) < 12);
  assert.ok(Math.abs(turns(RATE * 0.45, RATE * 0.55) - 220 * 2 ** 0.5) < 12);
  assert.ok(Math.abs(turns(RATE * 0.9, RATE) - 220 * 2 ** 0.95) < 12);
});

test('what moves the synth from outside bends the pitch and opens the filter, with no steps', () => {
  const bent = new Synth(RATE, PLAIN);
  bent.move(12, 0);
  bent.noteOn(1, 57, 1, 5);
  assert.ok(tone(play(bent, 0.5).left, 440, RATE / 4) > 0.2);
  const run = (shift) => {
    const synth = new Synth(RATE, { ...PLAIN, filter: { ...PLAIN.filter, cutoff: 500 } }), out = new Float64Array(RATE), L = new Float64Array(128);
    synth.noteOn(1, 57, 1, 5);
    for (let i = 0; i + 128 <= RATE; i += 128) { synth.move(0, i > RATE / 2 ? shift : 0); L.fill(0); synth.render(L, new Float64Array(128), 0, 128); out.set(L, i); }
    return out;
  };
  const still = run(0), moved = run(3);
  assert.ok(rms(moved, RATE * 0.75, RATE * 0.99) > rms(still, RATE * 0.75, RATE * 0.99) * 1.05);
  assert.ok(jump(moved, RATE * 0.49, RATE * 0.6) < jump(moved, RATE * 0.75, RATE * 0.99) * 1.5); // at once: 5.9 times
});

test('one note too many cuts off the oldest, one already let go first, with no click', () => {
  const synth = new Synth(RATE, PLAIN);
  for (let i = 0; i < POLYPHONY; i++) synth.noteOn(i, 48 + i, 0.5, i);
  synth.noteOff(5);
  synth.noteOn(100, 80, 0.5, 100);
  assert.equal(synth.voices.find((v) => v.id === 5).cutOff, true);
  synth.noteOn(101, 81, 0.5, 101);
  assert.equal(synth.voices.find((v) => v.id === 0).cutOff, true);
  assert.equal(synth.playing, POLYPHONY);

  // A steady low tone that is cut off by a burst of silent notes: its own jumps are the largest.
  const cut = new Synth(RATE, PLAIN);
  cut.noteOn(0, 45, 1, 0);
  const { left } = play(cut, 0.5, [[0.25, () => { for (let i = 1; i <= POLYPHONY; i++) cut.noteOn(i, 60, 0, i); }]]);
  assert.ok(rms(left, RATE * 0.1, RATE * 0.2) > 0.1 && peak(left, RATE * 0.3) < 1e-4);
  assert.ok(jump(left, RATE * 0.24) < jump(left, RATE * 0.1, RATE * 0.2) * 1.5, 'it clicked');
});

test('a flood of notes never breaks it', () => {
  const synth = new Synth(RATE, { ...PLAIN, oscillators: osc('saw') });
  const r = new Random(3);
  const events = Array.from({ length: 600 }, (_, i) => [r.next() * 0.9, () => (i % 3 ? synth.noteOn(i, Math.floor(r.next() * 128), r.next(), i) : synth.noteOff(i - 1))]);
  const { left, right } = play(synth, 1, events);
  assert.ok(left.every(Number.isFinite) && right.every(Number.isFinite));
  assert.ok(peak(left) < 20);
});

test('the same notes give the same sound to the last bit, also after a reset', () => {
  const settings = { ...PLAIN, oscillators: osc('saw'), unison: 5, noise: 0.2 };
  const synth = new Synth(RATE, settings);
  const go = () => play(synth, 0.5, [[0.01, () => synth.noteOn(1, 57, 1, seedOf(1, 2, 3))], [0.2, () => synth.noteOn(2, 64, 0.6, seedOf(1, 2, 4))], [0.3, () => synth.noteOff(1)]]);
  const first = go();
  synth.reset();
  assert.deepEqual(go(), first);
  assert.notDeepEqual(note(settings, 57, 0.1).left, note({ ...settings, unison: 4 }, 57, 0.1).left);
});

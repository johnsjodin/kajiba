'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/transport.js');

const RATE = 44100, PER = T.samplesPerTick(120, RATE);

test('what is heard is behind the engine by the time the sound takes to come out', () => {
  assert.equal(PER, 22050 / 960);
  const at = { tick: 960, frame: 100000 };
  assert.equal(T.tickAt(at, 100000, PER, null), 960);
  assert.ok(Math.abs(T.tickAt(at, 100000 - 22050, PER, null)) < 1e-9);
  const heard = T.heardFrame(10, 0.05, 0.1, RATE);
  assert.equal(heard, (10 - 0.15) * RATE);
});

test('in a loop it goes round both ways, but not before it has gone round once', () => {
  const loop = [960, 1920], tick = (t, frames, round = true) => T.tickAt({ tick: t, frame: 0, round }, frames * PER, PER, loop);
  assert.equal(tick(1000, 100), 1100);
  assert.equal(tick(1900, 30), 970, 'the engine has not told of the new turn yet');
  assert.equal(tick(970, -30), 1900, 'one still hears the end of the turn before');
  assert.equal(tick(970, -30, false), 940, 'in the first turn there was none');
  assert.equal(tick(1900, 960 * 3 + 30), 970);
});

test('a place in the song, from its ticks and back', () => {
  const order = [2, 6, 2], lengths = { 2: 1000, 6: 500 }, lengthOf = (id) => lengths[id];
  assert.deepEqual(T.placeOf(order, lengthOf, 0), { place: 0, pattern: 2, tick: 0 });
  assert.deepEqual(T.placeOf(order, lengthOf, 1000), { place: 1, pattern: 6, tick: 0 });
  assert.deepEqual(T.placeOf(order, lengthOf, 1700), { place: 2, pattern: 2, tick: 200 });
  assert.deepEqual(T.placeOf(order, lengthOf, 99999), { place: 2, pattern: 2, tick: 1000 });
  assert.deepEqual(T.placeOf(order, lengthOf, -50), { place: 0, pattern: 2, tick: 0 });
  assert.equal(T.placeOf([], lengthOf, 0), null);
  assert.deepEqual([0, 1, 2, 3, 9].map((place) => T.startOf(order, lengthOf, place)), [0, 1000, 1500, 2500, 2500]);
});

test('a recorded note starts where it was heard, or at the nearest step, and is as long as it was held', () => {
  const rec = (from, held, step = 0) => { const { start, length } = T.recorded({ key: 60, strength: 0.8, from, held, length: 3840, step }); return [start, length]; };
  assert.deepEqual(rec(100.4, 249.8), [100, 250]);
  assert.deepEqual(rec(100, 250, 240), [0, 250]);
  assert.deepEqual(rec(130, 220, 240), [240, 220]);
  assert.deepEqual(rec(3800, 30, 240), [0, 60], 'nearest to the end is the start, and a touch is not too short');
  assert.deepEqual(rec(3000, 1040), [3000, 1040], 'held past the end');
  assert.deepEqual(rec(3000, 99999), [3000, 3840], 'never longer than the pattern');
  assert.deepEqual(rec(-5, 15), [0, 15]);
  assert.deepEqual(T.recorded({ key: 61, strength: 0.5, from: 0, held: 10, length: 100, step: 0 }), { start: 0, length: 10, key: 61, strength: 0.5 });
});

test('what is played in the count-in is not recorded, but a first note a little too early is', () => {
  assert.deepEqual([-960, -121, -120, -1, 0, 500].map((tick) => T.isRecorded(tick, 240)), [false, false, true, true, true, true]);
  assert.deepEqual([-241, -240].map((tick) => T.isRecorded(tick, 0)), [false, true], 'a sixteenth without Quantize');
});

test('what was passed since the last time, also round the end', () => {
  assert.deepEqual([99, 100, 199, 200].map((t) => T.passed(t, 100, 200)), [false, true, true, false]);
  assert.deepEqual([3700, 3800, 0, 50, 100].map((t) => T.passed(t, 3800, 100)), [false, true, true, true, false]);
  assert.equal(T.passed(100, 100, 100), false, 'nothing is passed while it stands still');
});

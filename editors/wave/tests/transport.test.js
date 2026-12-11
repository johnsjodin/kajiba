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

test('started in the middle of a loop, it is heard from its start once it has gone round', () => {
  const loop = [0, 1920], heard = (tick, frames, round) => T.heardTick(900, { tick, frame: 0, round }, frames * PER, PER, loop);
  assert.equal(T.heardTick(900, null, 0, PER, loop), 900, 'before the engine has said anything');
  assert.equal(heard(900, -30, false), 900, 'what is heard has not reached where it starts');
  assert.equal(heard(1000, 0, false), 1000);
  assert.equal(heard(0, 100, true), 100, 'the second turn starts at 0, not at 900');
  assert.equal(heard(10, -30, true), 1900, 'the end of the turn before');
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

test('what plays, and from where: the pattern round and round, or the song from its chosen place', () => {
  const Song = require('../src/song.js'), Compose = require('../src/compose.js');
  let s = Song.addPattern(Song.blank(1)).song; // 2 has four bars (15360 ticks), and 5 as many
  s = Song.setOrder(Song.changePattern(s, 5, () => ({ bars: 1 })), [2, 5, 2]);
  const plan = (song, loop, change) => { const { lengths, ...rest } = T.planOf(song, Compose.settle(song, undefined, change), loop); return rest; };
  assert.deepEqual(plan(s, true, { pattern: 5, tick: 960 }), { whole: false, order: [5], loop: [0, 3840], from: 960 });
  assert.deepEqual(plan(s, false, { place: 1, tick: 960 }), { whole: true, order: [2, 5, 2], loop: null, from: 15360 + 960 });
  assert.deepEqual(plan(s, false, { place: 2, tick: 0 }), { whole: true, order: [2, 5, 2], loop: null, from: 15360 + 3840 });
  const only2 = Song.setOrder(s, [2]);
  assert.deepEqual(plan(only2, false, { pattern: 5, tick: 960 }), { whole: true, order: [2], loop: null, from: 0 }, 'a pattern that is not in it');
  assert.deepEqual(plan(Song.setOrder(s, []), false, { pattern: 5, tick: 960 }), { whole: false, order: [5], loop: null, from: 960 }, 'nothing in the song: the pattern once');
  assert.deepEqual([...T.planOf(s, Compose.settle(s), true).lengths], [[2, 15360], [5, 3840]]);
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

test('what a recording did, also when it only removed notes', () => {
  const { counted } = require('../src/compose.js');
  const text = (added, removed, kit = false) => T.takenText(added, removed, (n) => counted(n, kit));
  assert.deepEqual([text(0, 0), text(1, 0), text(3, 0)], ['Nothing was recorded', 'Recorded 1 note', 'Recorded 3 notes']);
  assert.equal(text(1, 2, true), 'Recorded 1 hit and removed 2 hits. Undo takes it back (Ctrl+Z)');
  assert.equal(text(2, 1), 'Recorded 2 notes and removed 1 note. Undo takes it back (Ctrl+Z)');
  assert.equal(text(0, 2), 'Removed 2 notes and recorded none. Undo takes it back (Ctrl+Z)');
});

test('what was passed since the last time, also round the end', () => {
  assert.deepEqual([99, 100, 199, 200].map((t) => T.passed(t, 100, 200, 3840)), [false, true, true, false]);
  assert.deepEqual([3700, 3800, 0, 50, 100].map((t) => T.passed(t, 3800, 100, 3840)), [false, true, true, true, false]);
  assert.equal(T.passed(100, 100, 100, 3840), false, 'nothing is passed while it stands still');
  // The engine's reports can disagree by a fraction of a tick, and after the page has stood still several come at once: what
  // is heard can go back a little. That is not a round (Replace took every note in the pattern, 2026-12-11).
  assert.deepEqual([0, 1428, 2880, 6720].map((t) => T.passed(t, 1428.4, 1428.1, 7680)), [false, false, false, false]);
  assert.deepEqual([0, 2880, 6720].map((t) => T.passed(t, 1428, 1000, 7680)), [false, false, false], 'nor a step back of a few hundred');
  assert.deepEqual([7000, 0, 500].map((t) => T.passed(t, 6000, 600, 7680)), [true, true, true], 'more than half the way back is round the end');
});

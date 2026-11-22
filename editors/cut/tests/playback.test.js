'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Playback = require('../src/playback.js');

test('clamp keeps a position on a frame of the sequence', () => {
  assert.equal(Playback.clamp(5, 10), 5);
  assert.equal(Playback.clamp(-3, 10), 0);
  assert.equal(Playback.clamp(10, 10), 9);
  assert.equal(Playback.clamp(42, 10), 9);
  assert.equal(Playback.clamp(4.6, 10), 5);
  assert.equal(Playback.clamp(4.4, 10), 4);
  assert.equal(Playback.clamp(NaN, 10), 0);
  assert.equal(Playback.clamp(undefined, 10), 0);
  assert.equal(Playback.clamp(7, 0), 0, 'an empty sequence is at 0');
});

test('playback starts at the frame shown, or from the first when that is the last', () => {
  assert.equal(Playback.startFrom(0, 10), 0);
  assert.equal(Playback.startFrom(4, 10), 4);
  assert.equal(Playback.startFrom(8, 10), 8);
  assert.equal(Playback.startFrom(9, 10), 0);
  assert.equal(Playback.startFrom(0, 1), 0);
});

test('position counts whole frames since the start, at the frame rate', () => {
  assert.deepEqual(Playback.position(0, 0, 16, 81, false), { pos: 0, ended: false });
  assert.deepEqual(Playback.position(0, 62, 16, 81, false), { pos: 0, ended: false });
  assert.deepEqual(Playback.position(0, 62.5, 16, 81, false), { pos: 1, ended: false });
  assert.deepEqual(Playback.position(10, 1000, 16, 81, false), { pos: 26, ended: false });
  assert.deepEqual(Playback.position(3, 1001, 24, 81, false), { pos: 27, ended: false });
});

test('past the end, playback stops on the last frame, or starts again with loop', () => {
  assert.deepEqual(Playback.position(0, 5000, 16, 80, false), { pos: 79, ended: true });
  assert.deepEqual(Playback.position(0, 4999, 16, 80, false), { pos: 79, ended: false });
  assert.deepEqual(Playback.position(0, 5000, 16, 80, true), { pos: 0, ended: false });
  assert.deepEqual(Playback.position(70, 1000, 16, 80, true), { pos: 6, ended: false });
  assert.deepEqual(Playback.position(0, 10000, 16, 80, true), { pos: 0, ended: false });
  assert.deepEqual(Playback.position(0, 10062.5, 16, 80, true), { pos: 1, ended: false });
});

test('stripPos is the frame under the pointer, counted from the strip left edge', () => {
  assert.equal(Playback.stripPos(100, 100, 800, 80), 0);
  assert.equal(Playback.stripPos(109.9, 100, 800, 80), 0);
  assert.equal(Playback.stripPos(110, 100, 800, 80), 1);
  assert.equal(Playback.stripPos(500, 100, 800, 80), 40);
  assert.equal(Playback.stripPos(899, 100, 800, 80), 79);
  assert.equal(Playback.stripPos(900, 100, 800, 80), 80, 'past the end; setPos keeps it inside');
  assert.equal(Playback.stripPos(50, 100, 800, 80), -5, 'before the start likewise');
});

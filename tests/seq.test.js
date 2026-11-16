'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Seq = require('../src/seq.js');

const clip = (frames, extra = {}) => ({ frames, first: 0, last: frames - 1, reverse: false, ...extra });

test('total and starts add up the used frames', () => {
  const clips = [clip(81), clip(81, { first: 10, last: 19 }), clip(5)];
  assert.strictEqual(Seq.total(clips), 96);
  assert.deepStrictEqual(Seq.starts(clips), [0, 81, 91]);
  assert.strictEqual(Seq.total([]), 0);
});

test('locate walks forwards through a trimmed clip', () => {
  const clips = [clip(4), clip(10, { first: 3, last: 5 })];
  assert.deepStrictEqual(Seq.locate(clips, 0), { clip: 0, frame: 0 });
  assert.deepStrictEqual(Seq.locate(clips, 3), { clip: 0, frame: 3 });
  assert.deepStrictEqual(Seq.locate(clips, 4), { clip: 1, frame: 3 });
  assert.deepStrictEqual(Seq.locate(clips, 6), { clip: 1, frame: 5 });
});

test('locate walks a reversed clip from its last frame down', () => {
  const clips = [clip(10, { first: 3, last: 5, reverse: true })];
  assert.deepStrictEqual([0, 1, 2].map((p) => Seq.locate(clips, p).frame), [5, 4, 3]);
});

test('locate returns null outside the sequence', () => {
  const clips = [clip(4)];
  for (const pos of [-1, 4, 1.5, NaN, undefined]) assert.strictEqual(Seq.locate(clips, pos), null);
  assert.strictEqual(Seq.locate([], 0), null);
});

test('positionOf is the inverse of locate, also for reversed clips', () => {
  const clips = [clip(7), clip(9, { first: 2, last: 6, reverse: true }), clip(3)];
  for (let pos = 0; pos < Seq.total(clips); pos++) {
    const at = Seq.locate(clips, pos);
    assert.strictEqual(Seq.positionOf(clips, at.clip, at.frame), pos);
  }
});

test('positionOf clamps a frame that is no longer used', () => {
  const clips = [clip(4), clip(10, { first: 3, last: 5 })];
  assert.strictEqual(Seq.positionOf(clips, 1, 0), 4);
  assert.strictEqual(Seq.positionOf(clips, 1, 9), 6);
});

test('trim clamps to the source and keeps first at or below last', () => {
  const c = clip(10, { first: 2, last: 7 });
  assert.deepStrictEqual(Seq.trim(c, -5, 99), { ...c, first: 0, last: 9 });
  assert.deepStrictEqual(Seq.trim(c, 9, 7), { ...c, first: 9, last: 9 }, 'a moved first end pushes last');
  assert.deepStrictEqual(Seq.trim(c, 2, 0), { ...c, first: 0, last: 0 }, 'a moved last end pulls first');
  assert.deepStrictEqual(Seq.trim(c, 'x', null), { ...c, first: 0, last: 0 });
});

test('trim does not change its input', () => {
  const c = clip(10);
  Seq.trim(c, 3, 4);
  assert.deepStrictEqual(c, clip(10));
});

test('startAt and endAt follow what is shown, not the source order', () => {
  const forward = clip(10);
  assert.deepStrictEqual(Seq.startAt(forward, 4), { ...forward, first: 4 });
  assert.deepStrictEqual(Seq.endAt(forward, 4), { ...forward, last: 4 });
  const backward = clip(10, { reverse: true });
  assert.deepStrictEqual(Seq.startAt(backward, 4), { ...backward, last: 4 });
  assert.deepStrictEqual(Seq.endAt(backward, 4), { ...backward, first: 4 });
  // the frame the playhead was on is now the first, or the last, frame shown
  assert.strictEqual(Seq.locate([Seq.startAt(backward, 4)], 0).frame, 4);
  const ended = Seq.endAt(backward, 4);
  assert.strictEqual(Seq.locate([ended], Seq.used(ended) - 1).frame, 4);
});

test('grid lays frames out row by row, as square as it gets', () => {
  assert.deepStrictEqual(Seq.grid(81, 480, 480, 16384), { cols: 9, rows: 9, width: 4320, height: 4320 });
  assert.deepStrictEqual(Seq.grid(49, 100, 50, 16384), { cols: 7, rows: 7, width: 700, height: 350 });
  assert.deepStrictEqual(Seq.grid(10, 8, 8, 16384), { cols: 4, rows: 3, width: 32, height: 24 });
  assert.deepStrictEqual(Seq.grid(1, 8, 8, 16384), { cols: 1, rows: 1, width: 8, height: 8 });
  for (let n = 1; n < 300; n++) {
    const g = Seq.grid(n, 1, 1, 16384);
    assert.ok(g.cols * g.rows >= n && g.cols * (g.rows - 1) < n, 'no empty row for ' + n);
  }
});

test('grid refuses a sheet that is too large, and nonsense input', () => {
  assert.strictEqual(Seq.grid(81, 2048, 2048, 16384), null);
  assert.strictEqual(Seq.grid(0, 8, 8, 16384), null);
  assert.strictEqual(Seq.grid(4, 0, 8, 16384), null);
  assert.strictEqual(Seq.grid(NaN, 8, 8, 16384), null);
});

test('move, remove and duplicate return new lists', () => {
  const a = clip(1);
  const b = clip(2);
  const c = clip(3);
  const clips = [a, b, c];
  assert.deepStrictEqual(Seq.move(clips, 0, 2), [b, c, a]);
  assert.deepStrictEqual(Seq.move(clips, 2, 0), [c, a, b]);
  assert.deepStrictEqual(Seq.move(clips, 0, -1), clips);
  assert.deepStrictEqual(Seq.move(clips, 5, 0), clips);
  assert.deepStrictEqual(Seq.remove(clips, 1), [a, c]);
  const doubled = Seq.duplicate(clips, 1);
  assert.strictEqual(doubled.length, 4);
  assert.deepStrictEqual(doubled[2], b);
  assert.notStrictEqual(doubled[2], b, 'the copy is its own object');
  assert.deepStrictEqual(clips, [a, b, c]);
});

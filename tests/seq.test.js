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

// The frames a list of clips shows, as [clip index, source frame] pairs.
const shown = (clips) => Array.from({ length: Seq.total(clips) }, (_, pos) => {
  const at = Seq.locate(clips, pos);
  return [at.clip, at.frame];
});

test('outAndBack adds the way back without repeating the turning frame or the first', () => {
  const clips = Seq.outAndBack([clip(5)], 0);
  assert.deepStrictEqual(shown(clips).map((s) => s[1]), [0, 1, 2, 3, 4, 3, 2, 1]);
  // Looped, the next frame is 0 again: no frame is shown twice in a row.
  const frames = shown(clips).map((s) => s[1]);
  assert.notStrictEqual(frames[frames.length - 1], frames[0]);
});

test('outAndBack follows a trimmed and a reversed clip', () => {
  const trimmed = Seq.outAndBack([clip(20, { first: 5, last: 9 })], 0);
  assert.deepStrictEqual(shown(trimmed).map((s) => s[1]), [5, 6, 7, 8, 9, 8, 7, 6]);
  const reversed = Seq.outAndBack([clip(20, { first: 5, last: 9, reverse: true })], 0);
  assert.deepStrictEqual(shown(reversed).map((s) => s[1]), [9, 8, 7, 6, 5, 6, 7, 8]);
});

test('outAndBack puts the copy right after its clip and leaves the others alone', () => {
  const a = clip(4);
  const b = clip(6);
  const c = clip(3);
  const clips = [a, b, c];
  const out = Seq.outAndBack(clips, 1);
  assert.strictEqual(out.length, 4);
  assert.strictEqual(out[0], a);
  assert.strictEqual(out[1], b);
  assert.deepStrictEqual(out[2], clip(6, { first: 1, last: 4, reverse: true }));
  assert.strictEqual(out[3], c);
  assert.deepStrictEqual(clips, [a, b, c], 'the input list is unchanged');
});

test('outAndBack needs three frames to have a way back', () => {
  assert.strictEqual(Seq.outAndBack([clip(2)], 0), null);
  assert.strictEqual(Seq.outAndBack([clip(10, { first: 4, last: 5 })], 0), null);
  assert.strictEqual(Seq.outAndBack([clip(10)], 3), null);
  assert.deepStrictEqual(shown(Seq.outAndBack([clip(3)], 0)).map((s) => s[1]), [0, 1, 2, 1]);
});

test('grid refuses a sheet that is too wide even when it is short enough', () => {
  // 4 frames of 600 x 10 make a 2 x 2 grid, 1200 wide and 20 high.
  assert.strictEqual(Seq.grid(4, 600, 10, 1000), null);
  assert.strictEqual(Seq.grid(4, 10, 600, 1000), null);
  assert.deepStrictEqual(Seq.grid(4, 500, 10, 1000), { cols: 2, rows: 2, width: 1000, height: 20 });
});

test('trimTyped reads frame numbers from 1', () => {
  assert.deepStrictEqual(Seq.trimTyped(clip(49), '11', '40'), clip(49, { first: 10, last: 39 }));
  assert.deepStrictEqual(Seq.trimTyped(clip(49), ' 2.6 ', '30'), clip(49, { first: 2, last: 29 }));
});

test('an emptied or non-numeric trim box leaves the trim alone', () => {
  const trimmed = clip(49, { first: 10, last: 39 });
  assert.strictEqual(Seq.trimTyped(trimmed, '11', ''), null);
  assert.strictEqual(Seq.trimTyped(trimmed, '', '40'), null);
  assert.strictEqual(Seq.trimTyped(trimmed, '   ', '40'), null);
  assert.strictEqual(Seq.trimTyped(trimmed, 'abc', '40'), null);
});

test('trimTyped keeps numbers outside the clip inside it', () => {
  assert.deepStrictEqual(Seq.trimTyped(clip(49), '0', '9999'), clip(49));
  assert.deepStrictEqual(Seq.trimTyped(clip(49), '-5', '49'), clip(49));
});

test('sameUse compares the frames a clip shows, not the object', () => {
  assert.strictEqual(Seq.sameUse(clip(10), clip(10)), true);
  assert.strictEqual(Seq.sameUse(clip(10), clip(10, { last: 8 })), false);
  assert.strictEqual(Seq.sameUse(clip(10), clip(10, { first: 1 })), false);
  assert.strictEqual(Seq.sameUse(clip(10), clip(10, { reverse: true })), false);
});

test('rate takes a value in range as it is, to two decimals', () => {
  assert.deepStrictEqual(Seq.rate('24', 16), { value: 24, adjusted: null });
  assert.deepStrictEqual(Seq.rate('12.5', 16), { value: 12.5, adjusted: null });
  assert.deepStrictEqual(Seq.rate('16.004', 16), { value: 16, adjusted: null });
  assert.deepStrictEqual(Seq.rate(23.976023976, 16), { value: 23.98, adjusted: null });
  assert.deepStrictEqual(Seq.rate('1', 16), { value: 1, adjusted: null });
  assert.deepStrictEqual(Seq.rate('120', 16), { value: 120, adjusted: null });
});

test('rate brings a value outside 1 to 120 into range', () => {
  assert.deepStrictEqual(Seq.rate('0', 16), { value: 1, adjusted: 'limited' });
  assert.deepStrictEqual(Seq.rate('-3', 16), { value: 1, adjusted: 'limited' });
  assert.deepStrictEqual(Seq.rate('999', 16), { value: 120, adjusted: 'limited' });
  // What a crafted file header can claim: far below one, or absurdly high.
  assert.deepStrictEqual(Seq.rate(0.001, 16), { value: 1, adjusted: 'limited' });
  assert.deepStrictEqual(Seq.rate(1.6e19, 16), { value: 120, adjusted: 'limited' });
});

test('rate keeps the current value when there is no number', () => {
  for (const nothing of ['', '   ', 'abc', NaN, Infinity, null, undefined]) {
    assert.deepStrictEqual(Seq.rate(nothing, 24), { value: 24, adjusted: 'kept' }, String(nothing));
  }
});

test('unusedSources lists what no clip in any list uses', () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  const c = { name: 'c' };
  const lists = [[{ source: a }], [{ source: a }, { source: b }]];
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b, c]), lists), [c]);
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b, c]), []), [a, b, c]);
});

test('room drops the undo steps only when that lets the new clip in', () => {
  assert.strictEqual(Seq.room(600, 300, 400, 1000), 'fits');
  assert.strictEqual(Seq.room(600, 600, 400, 1000), 'fits');
  // 800 held, of which 300 is the sequence: without undo the 500 fit.
  assert.strictEqual(Seq.room(800, 300, 500, 1000), 'drop-history');
  // Too large even with the undo steps gone: they are left alone.
  assert.strictEqual(Seq.room(800, 300, 800, 1000), 'too-large');
  assert.strictEqual(Seq.room(0, 0, 1001, 1000), 'too-large');
});

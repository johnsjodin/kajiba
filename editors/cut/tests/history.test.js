'use strict';
const test = require('node:test');
const assert = require('node:assert');
const History = require('../../../shared/history.js');
const Seq = require('../src/seq.js');

test('back returns the last step and keeps the current state for redo', () => {
  let h = History.create(50);
  h = History.push(h, 'a');
  h = History.push(h, 'b');
  const back = History.back(h, 'c');
  assert.strictEqual(back.step, 'b');
  assert.deepStrictEqual(back.history.undo, ['a']);
  assert.deepStrictEqual(back.history.redo, ['c']);
});

test('forward is the mirror of back', () => {
  let h = History.push(History.push(History.create(50), 'a'), 'b');
  const back = History.back(h, 'c');
  const forward = History.forward(back.history, back.step);
  assert.strictEqual(forward.step, 'c');
  assert.deepStrictEqual(forward.history.undo, ['a', 'b']);
  assert.deepStrictEqual(forward.history.redo, []);
});

test('a walk all the way back and forward again visits every state in order', () => {
  let h = History.create(50);
  let state = 0;
  for (let next = 1; next <= 5; next++) {
    h = History.push(h, state);
    state = next;
  }
  const seen = [];
  for (let moved = History.back(h, state); moved; moved = History.back(h, state)) {
    h = moved.history;
    state = moved.step;
    seen.push(state);
  }
  assert.deepStrictEqual(seen, [4, 3, 2, 1, 0]);
  for (let moved = History.forward(h, state); moved; moved = History.forward(h, state)) {
    h = moved.history;
    state = moved.step;
    seen.push(state);
  }
  assert.deepStrictEqual(seen, [4, 3, 2, 1, 0, 1, 2, 3, 4, 5]);
});

test('there is nothing to go back or forward to in an empty history', () => {
  const h = History.create(50);
  assert.strictEqual(History.back(h, 'x'), null);
  assert.strictEqual(History.forward(h, 'x'), null);
});

test('a new change drops what could be redone', () => {
  let h = History.push(History.push(History.create(50), 'a'), 'b');
  h = History.back(h, 'c').history;
  h = History.push(h, 'b');
  assert.deepStrictEqual(h.redo, []);
  assert.deepStrictEqual(h.undo, ['a', 'b']);
});

test('the oldest step falls off past the limit', () => {
  let h = History.create(3);
  for (const step of ['a', 'b', 'c', 'd', 'e']) h = History.push(h, step);
  assert.deepStrictEqual(h.undo, ['c', 'd', 'e']);
});

test('history functions do not change their input', () => {
  const h = Object.freeze({ limit: 2, undo: Object.freeze(['a', 'b']), redo: Object.freeze(['z']) });
  History.push(h, 'c');
  History.back(h, 'x');
  History.forward(h, 'x');
  assert.deepStrictEqual(History.steps(h), ['a', 'b', 'z']);
});

// The rule the app's memory handling stands on: frames are freed only when no
// clip in the sequence and no undo or redo step uses their source.

const clipOf = (source) => ({ source, frames: 10, first: 0, last: 9, reverse: false });
const listsOf = (clips, h) => [clips].concat(History.steps(h).map((step) => step.clips));

test('a removed clip keeps its source while an undo step still uses it', () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  const before = [clipOf(a), clipOf(b)];
  const h = History.push(History.create(50), { clips: before, pos: 0 });
  const after = Seq.remove(before, 1);
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b]), listsOf(after, h)), []);
});

test('a source used only by a redo step is kept, and freed once that step is gone', () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  const withBoth = [clipOf(a), clipOf(b)];
  // Added b (undo step holds the list without it), then undid the add.
  let h = History.push(History.create(50), { clips: [clipOf(a)], pos: 0 });
  const undone = History.back(h, { clips: withBoth, pos: 0 });
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b]), listsOf(undone.step.clips, undone.history)), []);
  // A new change drops the redo step, and with it the last use of b.
  h = History.push(undone.history, { clips: undone.step.clips, pos: 0 });
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b]), listsOf([clipOf(a), clipOf(a)], h)), [b]);
});

test('a source falls out of memory when the step that held it passes the limit', () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  let h = History.push(History.create(2), { clips: [clipOf(a), clipOf(b)], pos: 0 });
  const now = [clipOf(a)];
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b]), listsOf(now, h)), []);
  h = History.push(History.push(h, { clips: now, pos: 0 }), { clips: now, pos: 1 });
  assert.deepStrictEqual(Seq.unusedSources(new Set([a, b]), listsOf(now, h)), [b]);
});

test('a duplicated clip shares its source, so removing one copy frees nothing', () => {
  const a = { name: 'a' };
  const clips = Seq.remove(Seq.duplicate([clipOf(a)], 0), 0);
  assert.deepStrictEqual(Seq.unusedSources(new Set([a]), [clips]), []);
});

test('fit drops the oldest undo steps until what they hold is within the limit', () => {
  let h = History.create(50);
  for (const s of ['a', 'b', 'c', 'd']) h = History.push(h, s);
  const cost = (steps) => steps.length * 100;
  assert.deepStrictEqual(History.fit(h, cost, 250).undo, ['c', 'd']);
  assert.deepStrictEqual(History.fit(h, cost, 200).undo, ['c', 'd']);
  assert.strictEqual(History.fit(h, cost, 400), h, 'within the limit: the same history');
  assert.deepStrictEqual(History.fit(h, cost, 50).undo, []);
  assert.deepStrictEqual(h.undo, ['a', 'b', 'c', 'd'], 'the input is not changed');
  assert.strictEqual(History.fit(h, cost, 250).limit, 50);
});

test('fit leaves a history alone while something can be redone', () => {
  let h = History.create(50);
  for (const s of ['a', 'b', 'c']) h = History.push(h, s);
  const back = History.back(h, 'd').history;
  assert.strictEqual(History.fit(back, (steps) => steps.length * 100, 50), back);
});

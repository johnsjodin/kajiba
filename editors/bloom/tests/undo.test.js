'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Undo = require('../src/undo.js');

const MB = 1024 * 1024;
const snap = (name) => ({ name });
const entry = (label, ...keys) => ({ label, state: label, items: keys.map((key) => ({ key, bytes: 4 * MB })) });
const labels = (h) => h.entries.map((e) => e.label);

function filled() {
  const a = snap('a');
  const b = snap('b');
  const c = snap('c');
  let h = Undo.create(100 * MB, 50);
  h = Undo.push(h, entry('one', a));
  h = Undo.push(h, entry('two', a, b));
  h = Undo.push(h, entry('three', a, c));
  return { h, a, b, c };
}

test('an empty history has nothing to show or undo', () => {
  const h = Undo.create(MB, 10);
  assert.equal(Undo.current(h), null);
  assert.equal(Undo.canUndo(h), false);
  assert.equal(Undo.canRedo(h), false);
  assert.equal(Undo.undo(h), h);
  assert.equal(Undo.redo(h), h);
  assert.equal(Undo.bytes(h), 0);
});

test('undo and redo walk the states', () => {
  const { h } = filled();
  assert.equal(Undo.current(h).label, 'three');
  const back = Undo.undo(h);
  assert.equal(Undo.current(back).label, 'two');
  assert.equal(Undo.canRedo(back), true);
  assert.equal(Undo.current(Undo.redo(back)).label, 'three');
  const first = Undo.undo(back);
  assert.equal(Undo.current(first).label, 'one');
  assert.equal(Undo.canUndo(first), false);
  assert.equal(Undo.undo(first), first);
});

test('a new state drops what could be redone', () => {
  const { h, a } = filled();
  const out = Undo.push(Undo.undo(Undo.undo(h)), entry('other', a));
  assert.deepEqual(labels(out), ['one', 'other']);
  assert.equal(Undo.canRedo(out), false);
});

test('the state shown can be amended: still one step, and what could be redone is dropped', () => {
  const { h, a, b } = filled();
  const other = snap('other');
  const out = Undo.amend(Undo.undo(h), entry('two again', a, other));
  assert.deepEqual(labels(out), ['one', 'two again']);
  assert.equal(out.index, 1);
  assert.equal(Undo.canRedo(out), false);
  assert.ok(Undo.dropped(h, out).includes(b), 'the pixels it had are let go');
  assert.deepEqual(labels(h), ['one', 'two', 'three'], 'the history given is left as it was');
  const earlier = Undo.amend(h, entry('two again', a, other), 1);
  assert.deepEqual([labels(earlier), earlier.index], [['one', 'two again'], 1], 'an earlier state, and what came after it goes');
  assert.deepEqual(labels(Undo.amend(Undo.push(Undo.create(MB, 10), entry('only', a)), entry('first', b))), ['first']);
});

test('shared snapshots are counted once', () => {
  const { h } = filled();
  assert.equal(Undo.bytes(h), 12 * MB);
});

test('the oldest states go when the memory limit is passed', () => {
  let h = Undo.create(10 * MB, 50);
  for (let i = 0; i < 5; i++) h = Undo.push(h, entry('s' + i, snap(i)));
  assert.deepEqual(labels(h), ['s3', 's4']);
  assert.equal(Undo.current(h).label, 's4');
  assert.ok(Undo.bytes(h) <= 10 * MB);
});

test('the newest state stays even when it alone passes the limit', () => {
  let h = Undo.create(1 * MB, 50);
  h = Undo.push(h, entry('big', snap('x')));
  h = Undo.push(h, entry('bigger', snap('y')));
  assert.deepEqual(labels(h), ['bigger']);
  assert.equal(Undo.canUndo(h), false);
});

test('the step limit holds', () => {
  let h = Undo.create(Infinity, 3);
  for (let i = 0; i < 10; i++) h = Undo.push(h, entry('s' + i));
  assert.deepEqual(labels(h), ['s7', 's8', 's9']);
});

test('dropped lists the snapshots no state holds any more', () => {
  const { h, a, b, c } = filled();
  const back = Undo.undo(h);
  const d = snap('d');
  const out = Undo.push(back, entry('four', a, d));
  assert.deepEqual(Undo.dropped(h, out), [c]);
  assert.deepEqual(Undo.dropped(h, back), []);
  assert.ok(!Undo.dropped(h, out).includes(b));
});

test('odd limits and sizes do not break it', () => {
  let h = Undo.create(-5, 0);
  h = Undo.push(h, { label: 'no items', state: 1 });
  h = Undo.push(h, { label: 'bad bytes', state: 2, items: [{ key: snap('z'), bytes: NaN }, { key: snap('q'), bytes: -4 }] });
  assert.deepEqual(labels(h), ['no items', 'bad bytes']);
  assert.equal(Undo.bytes(h), 0);
});

test('functions leave their input alone', () => {
  const { h } = filled();
  Object.freeze(h);
  Object.freeze(h.entries);
  const out = Undo.push(h, entry('four'));
  assert.equal(h.entries.length, 3);
  assert.equal(out.entries.length, 4);
  Undo.undo(h);
  Undo.redo(h);
});

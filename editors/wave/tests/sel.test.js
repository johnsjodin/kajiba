'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Sel = require('../src/sel.js');

const LEN = 1000;
const at = (cursor) => ({ sel: null, head: 'e', cursor });
const selected = (s, e, head = 'e') => ({ sel: { s, e }, head, cursor: s });

test('between orders the two ends and says which one moved', () => {
  assert.deepStrictEqual(Sel.between(100, 300), { sel: { s: 100, e: 300 }, head: 'e' });
  assert.deepStrictEqual(Sel.between(300, 100), { sel: { s: 100, e: 300 }, head: 's' });
  assert.deepStrictEqual(Sel.between(200, 200), { sel: null, head: 'e' });
});

test('the anchor is the end that does not move', () => {
  assert.strictEqual(Sel.anchor(selected(100, 300, 'e')), 100);
  assert.strictEqual(Sel.moving(selected(100, 300, 'e')), 300);
  assert.strictEqual(Sel.anchor(selected(100, 300, 's')), 300);
  assert.strictEqual(Sel.moving(selected(100, 300, 's')), 100);
  assert.strictEqual(Sel.anchor(at(42)), 42);
  assert.strictEqual(Sel.moving(at(42)), 42);
});

test('Shift + click selects from the cursor to the click, either way', () => {
  assert.deepStrictEqual(Sel.extendTo(at(200), 500, LEN), selected(200, 500, 'e'));
  assert.deepStrictEqual(Sel.extendTo(at(200), 50, LEN), { sel: { s: 50, e: 200 }, head: 's', cursor: 50 });
});

test('Shift + click on a selection moves the end that moved last', () => {
  assert.deepStrictEqual(Sel.extendTo(selected(200, 500, 'e'), 700, LEN), selected(200, 700, 'e'));
  assert.deepStrictEqual(Sel.extendTo(selected(200, 500, 's'), 100, LEN), selected(100, 500, 's'));
});

test('extending across the anchor turns the selection around it', () => {
  assert.deepStrictEqual(Sel.extendTo(selected(200, 500, 'e'), 100, LEN), { sel: { s: 100, e: 200 }, head: 's', cursor: 100 });
  assert.deepStrictEqual(Sel.extendTo(selected(200, 500, 's'), 900, LEN), { sel: { s: 500, e: 900 }, head: 'e', cursor: 500 });
});

test('extending back to the anchor leaves the cursor there and nothing selected', () => {
  assert.deepStrictEqual(Sel.extendTo(selected(200, 500, 'e'), 200, LEN), { sel: null, head: 'e', cursor: 200 });
});

test('an arrow moves a bare cursor one step and stops at the ends', () => {
  assert.deepStrictEqual(Sel.arrow(at(100), 1, 8, false, LEN), at(108));
  assert.deepStrictEqual(Sel.arrow(at(100), -1, 8, false, LEN), at(92));
  assert.deepStrictEqual(Sel.arrow(at(3), -1, 8, false, LEN), at(0));
  assert.deepStrictEqual(Sel.arrow(at(997), 1, 8, false, LEN), at(LEN));
});

test('an arrow without Shift collapses a selection to the edge on that side', () => {
  assert.deepStrictEqual(Sel.arrow(selected(200, 500), -1, 8, false, LEN), at(200));
  assert.deepStrictEqual(Sel.arrow(selected(200, 500), 1, 8, false, LEN), at(500));
  assert.deepStrictEqual(Sel.arrow(selected(200, 500, 's'), 1, 8, false, LEN), at(500));
});

test('Shift + arrow grows a selection from the cursor and shrinks it again', () => {
  let place = at(100);
  place = Sel.arrow(place, 1, 8, true, LEN);
  place = Sel.arrow(place, 1, 8, true, LEN);
  assert.deepStrictEqual(place, selected(100, 116, 'e'));
  place = Sel.arrow(place, -1, 8, true, LEN);
  assert.deepStrictEqual(place, selected(100, 108, 'e'));
  place = Sel.arrow(place, -1, 8, true, LEN);
  assert.deepStrictEqual(place, at(100));
  place = Sel.arrow(place, -1, 8, true, LEN);
  assert.deepStrictEqual(place, { sel: { s: 92, e: 100 }, head: 's', cursor: 92 });
});

test('a selection cannot be extended past the ends of the sound', () => {
  assert.deepStrictEqual(Sel.extendTo(at(990), 5000, LEN), selected(990, LEN, 'e'));
  assert.deepStrictEqual(Sel.extendTo(at(10), -5000, LEN), { sel: { s: 0, e: 10 }, head: 's', cursor: 0 });
  assert.deepStrictEqual(Sel.arrow(selected(900, 998), 1, 8, true, LEN), selected(900, LEN, 'e'));
});

test('positions are whole samples', () => {
  assert.deepStrictEqual(Sel.cursorTo(12.6, LEN), at(13));
  assert.deepStrictEqual(Sel.extendTo(at(10), 20.4, LEN), selected(10, 20, 'e'));
});

test('a tool works on the selection, or on the whole sound', () => {
  assert.deepStrictEqual(Sel.range(null, LEN), { s: 0, e: LEN });
  const sel = { s: 5, e: 9 };
  assert.deepStrictEqual(Sel.range(sel, LEN), { s: 5, e: 9 });
  assert.notStrictEqual(Sel.range(sel, LEN), sel, 'a copy, not the selection itself');
});

test('after an edit: what the edit gives, else what was; the cursor within the new length', () => {
  const before = selected(200, 500, 's');
  assert.deepStrictEqual(Sel.afterEdit(before, {}, LEN), selected(200, 500, 'e'), 'kept, and Shift moves the end again');
  assert.deepStrictEqual(Sel.afterEdit(before, { sel: null, cursor: 50 }, LEN), at(50));
  assert.deepStrictEqual(Sel.afterEdit(before, { sel: null }, LEN), at(200), 'a selection taken away even when nothing else is given');
  assert.deepStrictEqual(Sel.afterEdit(before, { sel: { s: 1, e: 2 } }, LEN), { sel: { s: 1, e: 2 }, head: 'e', cursor: 200 });
  assert.deepStrictEqual(Sel.afterEdit(before, { cursor: 0 }, LEN).cursor, 0, 'a cursor of 0 is a cursor');
  assert.deepStrictEqual(Sel.afterEdit(at(900), {}, 600), at(600), 'the sound got shorter than the cursor');
  assert.deepStrictEqual(Sel.afterEdit(at(100), { cursor: 900 }, 600), at(600));
});

test('selection functions do not change their input', () => {
  const place = Object.freeze({ sel: Object.freeze({ s: 200, e: 500 }), head: 'e', cursor: 200 });
  Sel.extendTo(place, 700, LEN);
  Sel.arrow(place, 1, 8, true, LEN);
  Sel.arrow(place, -1, 8, false, LEN);
  assert.deepStrictEqual(place, selected(200, 500, 'e'));
});

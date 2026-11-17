'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Len = require('../src/len.js');

test('typed seconds are applied exactly, not through the rounded percent', () => {
  // 7.777 s of a minute is 12.96 percent; the box shows 13, which would give 7.8 s.
  const memory = Len.typed('7.777', 60);
  assert.strictEqual(Len.percentOf(memory.seconds, 60), 13);
  const factor = Len.factor(memory, '13', 60);
  assert.ok(Math.abs(factor * 60 - 7.777) < 1e-9, 'got ' + factor * 60);
});

test('without typed seconds the percent decides', () => {
  assert.strictEqual(Len.factor(Len.none(60), '150', 60), 1.5);
  assert.strictEqual(Len.factor(Len.none(60), '12.5', 60), 0.125);
});

test('an empty, zero or negative Seconds box is not a length', () => {
  for (const text of ['', '0', '-1', 'abc']) {
    assert.strictEqual(Len.typed(text, 60).seconds, null, JSON.stringify(text));
  }
  assert.strictEqual(Len.typed('2', 0).seconds, null, 'nothing to stretch');
});

test('typed seconds stay while the selection is the same length', () => {
  const memory = Len.typed('5', 10);
  assert.strictEqual(Len.refresh(memory, 10), memory);
});

test('typed seconds are dropped when the selection or the file changes', () => {
  const memory = Len.typed('5', 10);
  assert.deepStrictEqual(Len.refresh(memory, 1), Len.none(1));
  // Without them Apply goes by the percent again, so a 1 s selection is not stretched to 5 s.
  assert.strictEqual(Len.factor(Len.refresh(memory, 1), '100', 1), 1);
});

test('the factor is allowed from a tenth to ten times, ends included', () => {
  assert.strictEqual(Len.allowed(0.1), true);
  assert.strictEqual(Len.allowed(10), true);
  assert.strictEqual(Len.allowed(1), true);
  assert.strictEqual(Len.allowed(0.0999), false);
  assert.strictEqual(Len.allowed(10.001), false);
  assert.strictEqual(Len.allowed(NaN), false);
  assert.strictEqual(Len.allowed(0), false);
});

test('range gives the allowed lengths in seconds for a selection', () => {
  assert.deepStrictEqual(Len.range(7.777), { min: '0.778', max: '77.770' });
});

test('the two boxes show each other with fixed decimals', () => {
  assert.strictEqual(Len.percentOf(1.5, 3), 50);
  assert.strictEqual(Len.percentOf(1, 3), 33.3);
  assert.strictEqual(Len.secondsOf(50, 3), '1.500');
  assert.strictEqual(Len.secondsOf(33.3, 3), '0.999');
});

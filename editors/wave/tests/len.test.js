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

test('lengthAfter is the whole sound once the selection has a new length', () => {
  assert.strictEqual(Len.lengthAfter(1000, 100, 10), 1900);
  assert.strictEqual(Len.lengthAfter(1000, 1000, 0.5), 500);
  assert.strictEqual(Len.lengthAfter(1000, 100, 1), 1000);
  assert.strictEqual(Len.lengthAfter(1000, 1, 0.1), 1000, 'never shorter than one sample');
});

test('pitchPeak is the longest the selection gets on the way to a new pitch', () => {
  // Up: stretched by the pitch ratio first, then resampled back.
  assert.strictEqual(Len.pitchPeak(1000, 100, 12), 1100);
  assert.strictEqual(Len.pitchPeak(1000, 100, 24), 1300);
  // Down: stretched shorter, so the sound itself is the most there is.
  assert.strictEqual(Len.pitchPeak(1000, 100, -12), 1000);
});

test('a redraw writes the boxes again only for another length, so half-typed seconds stay', () => {
  // "0" typed on the way to "0.5" is no length yet, but it is what the box must keep showing.
  assert.strictEqual(Len.stale(Len.typed('0', 2), 2), false);
  assert.strictEqual(Len.stale(Len.none(2), 2), false);
  assert.strictEqual(Len.stale(Len.typed('1.5', 2), 2), false);
  assert.strictEqual(Len.stale(Len.none(2), 3), true, 'another selection');
  assert.strictEqual(Len.stale(Len.none(0), 2), true, 'the first sound opened');
});

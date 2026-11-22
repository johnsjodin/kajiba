'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Clock = require('../src/clock.js');

test('a time is minutes, seconds and thousandths', () => {
  assert.strictEqual(Clock.format(0, 48000), '0:00.000');
  assert.strictEqual(Clock.format(48000 * 1.5, 48000), '0:01.500');
  assert.strictEqual(Clock.format(48000 * 75.25, 48000), '1:15.250');
  assert.strictEqual(Clock.format(44100 * 3600, 44100), '60:00.000');
});

test('a time that rounds up to a whole minute carries over', () => {
  // 59.9996 s rounds to 60.000: it is one minute, not 0:60.000.
  assert.strictEqual(Clock.format(599996, 10000), '1:00.000');
  assert.strictEqual(Clock.format(99996, 10000), '0:10.000');
  assert.strictEqual(Clock.format(1199999, 10000), '2:00.000');
});

test('a time that is not a number shows as zero', () => {
  assert.strictEqual(Clock.format(NaN, 48000), '0:00.000');
  assert.strictEqual(Clock.format(100, 0), '0:00.000');
  assert.strictEqual(Clock.format(-5, 48000), '0:00.000');
});

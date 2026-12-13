'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Tabs = require('../shared/tabs.js');

test('Left and Right go round the tabs, Home and End to the ends, and no other key does anything', () => {
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'Home', 'End'].map((k) => Tabs.next(k, 2, 3)), [0, 1, 0, 2]);
  assert.deepEqual(['ArrowRight', 'ArrowLeft'].map((k) => Tabs.next(k, 0, 1)), [0, 0], 'one tab');
  for (const k of ['ArrowDown', 'Enter', 'a', 'Tab']) assert.equal(Tabs.next(k, 0, 3), null, k);
});

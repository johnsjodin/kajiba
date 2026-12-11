'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../src/viewer-form.js');
const { VIEWER_KEYS, BLOOM_KEYS } = require('../src/keys.js');

test('step goes through the row and stops at its ends', () => {
  assert.equal(V.step(5, 2, 'previous'), 1);
  assert.equal(V.step(5, 2, 'next'), 3);
  assert.equal(V.step(5, 0, 'previous'), 0);
  assert.equal(V.step(5, 4, 'next'), 4);
  assert.equal(V.step(5, 2, 'first'), 0);
  assert.equal(V.step(5, 2, 'last'), 4);
  assert.equal(V.step(5, 2, 'close'), 2);
});

test('step from a picture no longer in the row goes on from the first; an empty row goes nowhere', () => {
  for (const action of ['previous', 'next', 'first']) assert.equal(V.step(3, -1, action), 0, action);
  assert.equal(V.step(3, -1, 'last'), 2);
  assert.equal(V.step(0, -1, 'next'), -1);
});

test('the title is the file name, the seed and where in the row', () => {
  assert.equal(V.titleOf({ file: 'C:\\p\\output\\2026-12-11\\00012-123.png', seed: 123 }, 1, 5), '00012-123.png, seed 123, 2 of 5');
  assert.equal(V.titleOf({ file: 'a/b.png', seed: 0 }, 0, 1), 'b.png, seed 0');
  assert.equal(V.titleOf({ file: 'b.png', seed: 7 }, -1, 4), 'b.png, seed 7');
  assert.equal(V.titleOf(null, -1, 0), 'Picture');
});

test('every key of the viewer is named once in its table, and each action is one step understands', () => {
  const seen = new Set();
  for (const [action, { keys }] of Object.entries(VIEWER_KEYS)) {
    for (const k of keys) {
      assert.ok(!seen.has(k), k);
      seen.add(k);
    }
    if (action !== 'close') assert.notEqual(V.step(5, 2, action), undefined, action);
  }
  assert.ok(!('previous' in BLOOM_KEYS), 'the viewer\'s keys are its own, not Bloom\'s page\'s');
});

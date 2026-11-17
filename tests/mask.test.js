'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Mask = require('../src/mask.js');

const px = (...values) => Uint8ClampedArray.from(values);
// Three pixels: painted, half painted, not painted (the colour does not matter).
const painted = px(255, 0, 0, 255, 0, 255, 0, 128, 9, 9, 9, 0);

test('toImage: white where it is painted, black where it is not, always opaque', () => {
  assert.deepEqual(Array.from(Mask.toImage(painted, false)), [255, 255, 255, 255, 128, 128, 128, 255, 0, 0, 0, 255]);
  assert.deepEqual(Array.from(Mask.toImage(painted, true)), [0, 0, 0, 255, 127, 127, 127, 255, 255, 255, 255, 255]);
});

test('toImage leaves its input alone and can write into a given array', () => {
  const copy = Array.from(painted);
  const out = new Uint8ClampedArray(12);
  assert.equal(Mask.toImage(painted, false, out), out);
  assert.deepEqual(Array.from(painted), copy);
  assert.equal(Mask.toImage(px(), false).length, 0);
  assert.deepEqual(Array.from(Mask.toImage(px(1, 2, 3, 200, 7, 7), false)), [200, 200, 200, 255, 0, 0], 'a ragged end is left');
});

test('cut: the painted area out of a layer, or only that area kept', () => {
  const layer = px(10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 200);
  assert.deepEqual(Array.from(Mask.cut(layer, painted, false)), [10, 20, 30, 0, 40, 50, 60, 127, 70, 80, 90, 200]);
  assert.deepEqual(Array.from(Mask.cut(layer, painted, true)), [10, 20, 30, 255, 40, 50, 60, 128, 70, 80, 90, 0]);
  assert.equal(layer[3], 255, 'the layer is left alone');
});

test('cut with a mask of another size, or none, changes nothing', () => {
  const layer = px(10, 20, 30, 255, 40, 50, 60, 255);
  assert.deepEqual(Array.from(Mask.cut(layer, painted, false)), Array.from(layer));
  assert.deepEqual(Array.from(Mask.cut(layer, null, true)), Array.from(layer));
  assert.notEqual(Mask.cut(layer, null, true), layer);
});

test('coverage in percent', () => {
  assert.equal(Mask.coverage(px(0, 0, 0, 255, 0, 0, 0, 0)), 50);
  assert.equal(Mask.coverage(px(0, 0, 0, 0)), 0);
  assert.equal(Mask.coverage(px()), 0);
  assert.ok(Math.abs(Mask.coverage(painted) - 50.07) < 0.1);
});

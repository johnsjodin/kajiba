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

test('hole: alpha 230 and up rises steeply to whole, below that is nothing; colours stay', () => {
  const alphas = [0, 128, 229, 230, 231, 240, 250, 254, 255];
  const src = Uint8ClampedArray.from(alphas.flatMap((a, i) => [i, 100 + i, 200 + i, a]));
  const out = Mask.hole(src);
  assert.deepEqual(Array.from(out).filter((_, i) => i % 4 === 3), [0, 0, 0, 5, 15, 105, 205, 245, 255]);
  assert.deepEqual(Array.from(out).filter((_, i) => i % 4 === 0), alphas.map((_, i) => i), 'the colour is kept');
  assert.deepEqual(Array.from(src).filter((_, i) => i % 4 === 3), alphas, 'the input is left alone');
  const same = px(1, 2, 3, 240);
  assert.equal(Mask.hole(same, same), same);
  assert.deepEqual(Array.from(same), [1, 2, 3, 105], 'done in place when asked');
});

test('tint: the stroke is the brush colour, as opaque as the coverage mask is light', () => {
  const coverage = px(0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255, 77, 1, 2, 255);
  assert.deepEqual(Array.from(Mask.tint(coverage, [10, 20, 30])), [10, 20, 30, 0, 10, 20, 30, 128, 10, 20, 30, 255, 10, 20, 30, 77]);
  assert.deepEqual(Array.from(coverage).slice(0, 4), [0, 0, 0, 255], 'the input is left alone');
  assert.equal(Mask.tint(coverage, [1, 2, 3], coverage), coverage);
  assert.deepEqual(Array.from(coverage).slice(4, 8), [1, 2, 3, 128], 'done in place when asked: the red channel is read before it is written');
});

'use strict';
// What the filters and the background removal cost in memory, and the one call
// that runs either of them in the page or in the worker (src/work.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Filters = require('../src/filters.js');
const Matte = require('../src/matte.js');
const Work = require('../src/work.js');

test('Filters.bytes counts the copies of the image as numbers that apply holds at once', () => {
  const n = 100 * 50;
  assert.equal(Filters.bytes(100, 50, Filters.defaults()), 0, 'nothing to do');
  assert.equal(Filters.bytes(100, 50, { noise: 10 }), n * 16);
  assert.equal(Filters.bytes(100, 50, { scanlines: 40 }), n * 16);
  assert.equal(Filters.bytes(100, 50, { pixel: 2 }), n * 32);
  assert.equal(Filters.bytes(100, 50, { pixel: 8, noise: 5 }), n * 32);
  assert.equal(Filters.bytes(100, 50, { blur: 1 }), n * 48);
  assert.equal(Filters.bytes(100, 50, { sharpen: 1 }), n * 48);
  assert.equal(Filters.bytes(100, 50, { pixel: 4, blur: 50, sharpen: 100, noise: 100, scanlines: 100 }), n * 48);
  assert.equal(Filters.bytes(100, 50, { blur: -5, pixel: 0.4 }), 0, 'settings are cleaned first');
});

test('Matte.bytes counts the tables apply makes, per pixel', () => {
  const n = 100 * 50;
  assert.equal(Matte.bytes(100, 50, { mode: 'all', softness: 0 }), n * 5);
  assert.equal(Matte.bytes(100, 50, { mode: 'edges', softness: 0 }), n * 10);
  assert.equal(Matte.bytes(100, 50, { mode: 'all', softness: 10 }), n * 10);
  assert.equal(Matte.bytes(100, 50, Matte.defaults()), n * 15, 'from the border, soft: the most');
});

test('Work.run does what the page did: the filters, and the background removal with its count', () => {
  const width = 6;
  const height = 5;
  const src = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < src.length; i += 4) src.set([i % 256, (i * 3) % 256, 255, i < 40 ? 255 : 200], i);
  const out = new Uint8ClampedArray(src.length);
  assert.equal(Work.run('filter', src, width, height, { blur: 2, noise: 20 }, out), null);
  assert.deepEqual(out, Filters.apply(src, width, height, { blur: 2, noise: 20 }));
  const settings = { key: { r: 0, g: 0, b: 255 }, tolerance: 30, softness: 10, mode: 'all' };
  const count = Work.run('matte', src, width, height, settings, out);
  const want = Matte.apply(src, width, height, settings);
  assert.deepEqual(out, want);
  assert.deepEqual(count, Matte.count(want));
  assert.throws(() => Work.run('colour', src, width, height, {}, out), /There is no change called colour/);
  assert.deepEqual(Work.KINDS, ['filter', 'matte']);
});

test('Work.bytes adds four copies of the layer to what the kind needs, and the limit is 2 GiB', () => {
  assert.equal(Work.LIMIT, 2147483648);
  assert.equal(Work.bytes('filter', 10, 10, { blur: 3 }), 100 * 16 + 100 * 48);
  assert.equal(Work.bytes('matte', 10, 10, Matte.defaults()), 100 * 16 + 100 * 15);
  assert.equal(Work.bytes('filter', 10, 10, Filters.defaults()), 100 * 16);
  assert.equal(Work.bytes('colour', 10, 10, {}), 0, 'light and colour does not run on its own thread');
  // What the limit lets through: the sizes the help gives.
  const fits = (kind, side, settings) => Work.bytes(kind, side, side, settings) <= Work.LIMIT;
  assert.equal(Work.bytes('filter', 8192, 8192, { blur: 10 }), 4 * 1024 * 1024 * 1024, 'blur at the largest size: 4 GiB');
  assert.equal(fits('filter', 5792, { blur: 10 }), true);
  assert.equal(fits('filter', 5793, { blur: 10 }), false);
  assert.equal(fits('filter', 5792, { sharpen: 10 }), true);
  assert.equal(fits('filter', 5793, { sharpen: 10 }), false);
  assert.equal(fits('filter', 6688, { pixel: 4 }), true);
  assert.equal(fits('filter', 6689, { pixel: 4 }), false);
  assert.equal(fits('filter', 8192, { noise: 100, scanlines: 100 }), true);
  assert.equal(fits('matte', 8192, Matte.defaults()), true);
});

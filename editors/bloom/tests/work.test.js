'use strict';
// What the shown changes (light and colour with the filters, and the background
// removal) cost in memory, and the one call that runs either of them in the page or in the worker (src/work.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Adjust = require('../src/adjust.js');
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

test('Work.run: light and colour, then the filters; and the background removal with its count', () => {
  const width = 6;
  const height = 5;
  const src = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < src.length; i += 4) src.set([i % 256, (i * 3) % 256, 255, i < 40 ? 255 : 200], i);
  const out = new Uint8ClampedArray(src.length);
  const filter = { blur: 2, noise: 20 };
  const colour = { brightness: 20, hue: 40 };
  const before = src.slice();
  assert.equal(Work.run('look', src, width, height, { filter }, out), null);
  assert.deepEqual(out, Filters.apply(src, width, height, filter), 'the filters alone');
  Work.run('look', src, width, height, { colour }, out);
  assert.deepEqual(out, Adjust.apply(src, colour), 'light and colour alone');
  Work.run('look', src, width, height, { colour, filter }, out);
  assert.deepEqual(out, Filters.apply(Adjust.apply(src, colour), width, height, filter), 'the filters work on the light as it is set');
  assert.deepEqual(src, before, 'the layer itself is not touched');
  const settings = { key: { r: 0, g: 0, b: 255 }, tolerance: 30, softness: 10, mode: 'all' };
  const count = Work.run('matte', src, width, height, settings, out);
  const want = Matte.apply(src, width, height, settings);
  assert.deepEqual(out, want);
  assert.deepEqual(count, Matte.count(want));
  assert.throws(() => Work.run('colour', src, width, height, {}, out), /There is no change called colour/);
  assert.deepEqual(Work.KINDS, ['look', 'matte']);
});

test('Work.bytes adds four copies of the layer to what the kind needs, and the limit is 2 GiB', () => {
  assert.equal(Work.LIMIT, 2147483648);
  assert.equal(Work.bytes('look', 10, 10, { filter: { blur: 3 } }), 100 * 16 + 100 * 48);
  assert.equal(Work.bytes('look', 10, 10, { colour: { hue: 9 }, filter: { blur: 3 } }), 100 * 16 + 100 * 48 + 100 * 4, 'a copy with the light changed, for the filters');
  assert.equal(Work.bytes('look', 10, 10, { colour: { hue: 9 } }), 100 * 16, 'light and colour alone writes straight into the result');
  assert.equal(Work.bytes('matte', 10, 10, Matte.defaults()), 100 * 16 + 100 * 15);
  assert.equal(Work.bytes('look', 10, 10, { colour: Adjust.defaults(), filter: Filters.defaults() }), 100 * 16);
  assert.equal(Work.bytes('colour', 10, 10, {}), 0, 'there is no kind called colour');
  // What the limit lets through: the sizes the help gives.
  const fits = (kind, side, settings) => Work.bytes(kind, side, side, settings) <= Work.LIMIT;
  assert.equal(Work.bytes('look', 8192, 8192, { filter: { blur: 10 } }), 4 * 1024 * 1024 * 1024, 'blur at the largest size: 4 GiB');
  assert.equal(fits('look', 5792, { filter: { blur: 10 } }), true);
  assert.equal(fits('look', 5793, { filter: { blur: 10 } }), false);
  assert.equal(fits('look', 5792, { filter: { sharpen: 10 } }), true);
  assert.equal(fits('look', 5793, { filter: { sharpen: 10 } }), false);
  assert.equal(fits('look', 6688, { filter: { pixel: 4 } }), true);
  assert.equal(fits('look', 6689, { filter: { pixel: 4 } }), false);
  assert.equal(fits('look', 8192, { filter: { noise: 100, scanlines: 100 } }), true);
  assert.equal(fits('matte', 8192, Matte.defaults()), true);
});

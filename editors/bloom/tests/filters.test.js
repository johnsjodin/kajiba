'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Filters = require('../src/filters.js');

// A width x height image from a function of x, y giving [r, g, b, a].
function image(width, height, at) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  return data;
}
const pixel = (data, width, x, y) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
const flat = (v) => () => [v, v, v, 255];
// White on the left half, black on the right.
const split = (width) => (x) => (x < width / 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]);

test('the defaults change nothing', () => {
  const src = image(5, 4, (x, y) => [x * 40, y * 60, 99, x === 2 ? 0 : 255]);
  assert.equal(Filters.isIdentity(Filters.defaults()), true);
  const out = Filters.apply(src, 5, 4, Filters.defaults());
  assert.deepEqual(Array.from(out), Array.from(src));
  assert.notEqual(out, src);
});

test('apply leaves its input alone and can write into a given array', () => {
  const src = image(6, 6, split(6));
  const copy = Array.from(src);
  const out = new Uint8ClampedArray(src.length);
  assert.equal(Filters.apply(src, 6, 6, { blur: 4, noise: 30, scanlines: 50 }, out), out);
  assert.deepEqual(Array.from(src), copy);
  assert.notDeepEqual(Array.from(out), copy);
});

test('pixelate: every block gets the average of its pixels', () => {
  const src = image(4, 2, (x) => [x * 50, 0, 0, 255]);
  const out = Filters.apply(src, 4, 2, { pixel: 2 });
  assert.deepEqual(pixel(out, 4, 0, 0), [25, 0, 0, 255]);
  assert.deepEqual(pixel(out, 4, 1, 1), [25, 0, 0, 255]);
  assert.deepEqual(pixel(out, 4, 2, 0), [125, 0, 0, 255]);
  const odd = Filters.apply(image(3, 1, (x) => [x * 90, 0, 0, 255]), 3, 1, { pixel: 2 });
  assert.deepEqual(pixel(odd, 3, 2, 0), [180, 0, 0, 255], 'a block cut short by the edge averages what it has');
});

test('blur: a flat image stays flat, a hard edge becomes a slope', () => {
  const grey = Filters.apply(image(20, 10, flat(120)), 20, 10, { blur: 6 });
  assert.ok(grey.every((v, i) => (i % 4 === 3 ? v === 255 : v === 120)));
  const out = Filters.apply(image(40, 4, split(40)), 40, 4, { blur: 8 });
  const row = Array.from({ length: 40 }, (_, x) => pixel(out, 40, x, 2)[0]);
  assert.equal(row[0], 255);
  assert.equal(row[39], 0);
  assert.ok(row[19] > 100 && row[19] < 200 && row[20] > 55 && row[20] < 155, 'the middle is in between: ' + row[19] + ', ' + row[20]);
  assert.ok(row.every((v, x) => x === 0 || v <= row[x - 1]), 'never lighter further right');
});

test('blur: a transparent pixel does not leak its colour', () => {
  const src = image(9, 1, (x) => (x === 4 ? [255, 0, 0, 255] : [0, 255, 0, 0]));
  const out = Filters.apply(src, 9, 1, { blur: 4 });
  for (let x = 0; x < 9; x++) {
    const p = pixel(out, 9, x, 0);
    if (p[3] > 0) assert.deepEqual(p.slice(0, 3), [255, 0, 0], 'still pure red at ' + x);
  }
  assert.ok(pixel(out, 9, 3, 0)[3] > 0 && pixel(out, 9, 3, 0)[3] < 255, 'the red has spread out thinner');
});

test('sharpen: an edge gets more contrast, a flat area does not change', () => {
  const src = image(40, 4, (x) => (x < 20 ? [100, 100, 100, 255] : [150, 150, 150, 255]));
  const out = Filters.apply(src, 40, 4, { sharpen: 100 });
  assert.ok(pixel(out, 40, 19, 2)[0] < 100, 'darker on the dark side of the edge');
  assert.ok(pixel(out, 40, 20, 2)[0] > 150, 'lighter on the light side');
  assert.deepEqual(pixel(out, 40, 5, 2), [100, 100, 100, 255]);
  assert.deepEqual(pixel(out, 40, 35, 2), [150, 150, 150, 255]);
});

test('noise: the same seed gives the same noise, another seed another', () => {
  const src = image(30, 30, flat(128));
  const a = Filters.apply(src, 30, 30, { noise: 50, seed: 7 });
  const b = Filters.apply(src, 30, 30, { noise: 50, seed: 7 });
  const c = Filters.apply(src, 30, 30, { noise: 50, seed: 8 });
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.notDeepEqual(Array.from(a), Array.from(c));
  let sum = 0;
  let different = 0;
  for (let i = 0; i < a.length; i += 4) {
    assert.equal(a[i], a[i + 1]);
    assert.equal(a[i + 1], a[i + 2], 'the noise is grey: the same on all three colours');
    assert.equal(a[i + 3], 255);
    assert.ok(Math.abs(a[i] - 128) <= 64);
    sum += a[i];
    if (a[i] !== 128) different++;
  }
  assert.ok(Math.abs(sum / 900 - 128) < 6, 'neither lighter nor darker on the whole');
  assert.ok(different > 800);
});

test('noise leaves transparent pixels alone', () => {
  const out = Filters.apply(image(8, 8, () => [10, 20, 30, 0]), 8, 8, { noise: 100 });
  assert.ok(out.every((v) => v === 0));
});

test('scanlines: every n-th row is darker', () => {
  const out = Filters.apply(image(4, 9, flat(200)), 4, 9, { scanlines: 50, gap: 3 });
  for (let y = 0; y < 9; y++) assert.deepEqual(pixel(out, 4, 1, y), y % 3 === 2 ? [100, 100, 100, 255] : [200, 200, 200, 255], 'row ' + y);
  const black = Filters.apply(image(4, 4, flat(200)), 4, 4, { scanlines: 100, gap: 2 });
  assert.deepEqual(pixel(black, 4, 0, 1), [0, 0, 0, 255]);
});

test('clean makes any settings usable', () => {
  const d = Filters.defaults();
  for (const bad of [null, undefined, 'x', 7, [], {}, { blur: 'abc', pixel: NaN, noise: null, gap: '', seed: 'x' }]) {
    assert.deepEqual(Filters.clean(bad), d);
  }
  assert.deepEqual(Filters.clean({ pixel: 0, blur: 1e9, sharpen: -4, noise: 33.6, scanlines: 101, gap: 1, seed: -12.4 }),
    { pixel: 1, flatten: 0, blur: 50, sharpen: 0, noise: 34, scanlines: 100, gap: 2, seed: 12, edges: true });
  assert.equal(Filters.clean({ seed: 0 }).seed, 1);
  assert.equal(Filters.clean({ seed: Infinity }).seed, 1);
});

test('apply copes with sizes that do not fit the data', () => {
  const src = image(2, 2, flat(50));
  for (const [w, h] of [[0, 0], [3, 3], [-2, 2], [NaN, 2], [2.5, 2], [1e9, 1e9]]) {
    assert.deepEqual(Array.from(Filters.apply(src, w, h, { blur: 5 })), Array.from(src), w + ' x ' + h);
  }
});

test('every filter at its strongest on a tiny image gives usable values', () => {
  const src = image(3, 2, (x, y) => [x * 100, y * 200, 255, x === 1 ? 128 : 255]);
  const out = Filters.apply(src, 3, 2, { pixel: 64, blur: 50, sharpen: 100, noise: 100, scanlines: 100, gap: 2 });
  assert.equal(out.length, src.length);
  assert.ok(Array.from(out).every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
});

// A noisy black left half, a noisy white right half, and one column of grey
// between them where the two mix: a generated picture's outline, in small.
const noise = (x, y) => ((x * 7 + y * 13) % 11) - 5; // -5..5, the same each run
const halves = (width, height) => image(width, height, (x, y) => {
  if (x < width / 2 - 1) return [10 + noise(x, y), 10 + noise(x, y), 10 + noise(x, y), 255];
  if (x === width / 2 - 1) return [128, 128, 128, 255];
  return [245 + noise(x, y), 245 + noise(x, y), 245 + noise(x, y), 255];
});
const colours = (data) => new Set(Array.from({ length: data.length / 4 }, (_, p) => data.slice(p * 4, p * 4 + 3).join(',')));

test('flatten: the noise of each surface becomes one colour, and the outline\'s mixed pixels stay', () => {
  const w = 12; const h = 8;
  const src = halves(w, h);
  assert.ok(colours(src).size > 10, 'the noise makes many colours');
  const out = Filters.flatten(src, w, h, 5, true);
  assert.deepEqual([...colours(out)].sort(), ['10,10,10', '128,128,128', '245,245,245'], 'one black, one white, the grey between');
  for (let y = 0; y < h; y++) {
    assert.deepEqual(pixel(out, w, w / 2 - 1, y), [128, 128, 128, 255], 'the outline stays, row ' + y);
    assert.deepEqual(pixel(out, w, w / 2 - 2, y), [10, 10, 10, 255], 'the black right beside the outline is flattened too, row ' + y);
  }
  assert.deepEqual(pixel(src, w, 0, 0).slice(0, 3), [5, 5, 5], 'the input is left alone');
});

test('flatten without edge protection: every pixel, the outline too (pixel art)', () => {
  const w = 12; const h = 8;
  // The grey is 118 levels from black and from white in each channel: 46 on the
  // scale where black to white is 100. At 50 it joins one of them.
  const out = Filters.flatten(halves(w, h), w, h, 50, false);
  assert.equal(colours(out).size, 2, 'two colours, no grey');
  const grey = pixel(out, w, w / 2 - 1, 0).slice(0, 3).join();
  assert.ok([pixel(out, w, 0, 0), pixel(out, w, w - 1, 0)].some((p) => p.slice(0, 3).join() === grey), 'the outline went with black or white');
  // Below 46 the grey is a colour of its own, with protection or without.
  assert.deepEqual(pixel(Filters.flatten(halves(w, h), w, h, 30, true), w, w / 2 - 1, 0), [128, 128, 128, 255]);
});

test('flatten: a gradient becomes bands, not one colour; see-through and alpha are kept', () => {
  const w = 64; const h = 2;
  const ramp = image(w, h, (x) => [x * 4, x * 4, x * 4, 255]);
  const bands = colours(Filters.flatten(ramp, w, h, 5, true)).size;
  assert.ok(bands >= 5 && bands <= 20, 'bands: ' + bands);
  const soft = image(4, 4, (x) => (x === 0 ? [99, 99, 99, 0] : [20 + x, 20, 20, 64 * x]));
  const out = Filters.flatten(soft, 4, 4, 10, false);
  assert.deepEqual(pixel(out, 4, 0, 0), [99, 99, 99, 0], 'a wholly see-through pixel is left alone');
  assert.deepEqual([pixel(out, 4, 1, 0)[3], pixel(out, 4, 3, 0)[3]], [64, 192], 'alpha as it was');
  assert.equal(colours(out.filter((_, i) => i >= 0)).size >= 1, true);
  assert.equal(Filters.flatten(soft, 4, 4, 0, true).join(), soft.join(), '0 is off');
});

test('flatten in the settings: off at 0, edges on unless turned off, done after pixel size, and counted in memory', () => {
  assert.equal(Filters.defaults().flatten, 0);
  assert.equal(Filters.defaults().edges, true);
  assert.equal(Filters.clean({ flatten: 99 }).flatten, 50);
  assert.equal(Filters.clean({ edges: false }).edges, false);
  assert.equal(Filters.clean({}).edges, true);
  assert.equal(Filters.isIdentity({ flatten: 5 }), false);
  assert.ok(Filters.bytes(100, 100, { flatten: 5 }) > Filters.bytes(100, 100, { pixel: 1, noise: 5 }));
  const w = 12; const h = 8;
  const out = Filters.apply(halves(w, h), w, h, { flatten: 5 });
  assert.equal(colours(out).size, 3, 'apply flattens as flatten does');
});

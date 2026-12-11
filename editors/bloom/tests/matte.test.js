'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Matte = require('../src/matte.js');

const WHITE = [255, 255, 255, 255];
const RED = [200, 30, 30, 255];
const GREY = [128, 128, 128, 255];

// An image from rows of letters: w white, r red, g grey, . transparent.
function image(rows) {
  const colours = { w: WHITE, r: RED, g: GREY, '.': [0, 0, 0, 0] };
  const height = rows.length;
  const width = rows[0].length;
  const data = new Uint8ClampedArray(width * height * 4);
  rows.forEach((row, y) => Array.from(row).forEach((ch, x) => data.set(colours[ch], (y * width + x) * 4)));
  return { data, width, height };
}

// The alpha of every pixel, row by row, as 0 (clear), 1 (solid) or s (soft).
function alphas(data, width) {
  const rows = [];
  for (let i = 3, row = ''; i < data.length; i += 4) {
    row += data[i] === 0 ? '0' : data[i] === 255 ? '1' : 's';
    if (row.length === width) {
      rows.push(row);
      row = '';
    }
  }
  return rows;
}

const hard = { key: { r: 255, g: 255, b: 255 }, tolerance: 5, softness: 0 };

test('distance and keep', () => {
  assert.equal(Matte.distance(255, 255, 255, { r: 255, g: 255, b: 255 }), 0);
  assert.ok(Math.abs(Matte.distance(0, 0, 0, { r: 255, g: 255, b: 255 }) - 100) < 1e-9);
  assert.equal(Matte.keep(3, 5, 10), 0);
  assert.equal(Matte.keep(5, 5, 10), 0);
  assert.equal(Matte.keep(10, 5, 10), 0.5);
  assert.equal(Matte.keep(15, 5, 10), 1);
  assert.equal(Matte.keep(99, 5, 10), 1);
  assert.equal(Matte.keep(5.01, 5, 0), 1);
});

test('from the edges: the background goes, the same colour inside the figure stays', () => {
  const img = image([
    'wwwwwww',
    'wrrrrrw',
    'wrwwwrw',
    'wrwwwrw',
    'wrrrrrw',
    'wwwwwww',
  ]);
  const out = Matte.apply(img.data, img.width, img.height, { ...hard, mode: 'edges' });
  assert.deepEqual(alphas(out, img.width), ['0000000', '0111110', '0111110', '0111110', '0111110', '0000000']);
  assert.deepEqual(Array.from(out.slice((2 * 7 + 3) * 4, (2 * 7 + 3) * 4 + 4)), WHITE, 'the white inside is untouched');
});

test('everywhere: the same colour inside the figure goes too', () => {
  const img = image(['wwwww', 'wrrrw', 'wrwrw', 'wrrrw', 'wwwww']);
  const out = Matte.apply(img.data, img.width, img.height, { ...hard, mode: 'all' });
  assert.deepEqual(alphas(out, img.width), ['00000', '01110', '01010', '01110', '00000']);
});

test('from the edges: a gap in the figure lets the background in', () => {
  const img = image(['wwwww', 'wrwrw', 'wrwrw', 'wrrrw', 'wwwww']);
  const out = Matte.apply(img.data, img.width, img.height, { ...hard, mode: 'edges' });
  assert.deepEqual(alphas(out, img.width), ['00000', '01010', '01010', '01110', '00000']);
});

test('a figure that fills the image to its edges loses nothing', () => {
  const img = image(['rrr', 'rwr', 'rrr']);
  const out = Matte.apply(img.data, img.width, img.height, { ...hard, mode: 'edges' });
  assert.deepEqual(Array.from(out), Array.from(img.data));
});

test('tolerance decides how near the key a colour must be', () => {
  const img = image(['wgw']);
  const grey = Matte.distance(128, 128, 128, hard.key); // about 49.8
  assert.ok(grey > 49 && grey < 51);
  assert.deepEqual(alphas(Matte.apply(img.data, 3, 1, { ...hard, tolerance: 40 }), 3), ['010']);
  assert.deepEqual(alphas(Matte.apply(img.data, 3, 1, { ...hard, tolerance: 60 }), 3), ['000']);
});

test('the soft edge: half kept, and the key colour is taken out of it', () => {
  const img = image(['wgw']);
  const settings = { key: hard.key, tolerance: 40, softness: 20, mode: 'all' };
  const soft = Matte.apply(img.data, 3, 1, { ...settings, clean: false });
  assert.deepEqual(alphas(soft, 3), ['0s0']);
  assert.ok(Math.abs(soft[7] - 125) <= 2, 'about half of the alpha: ' + soft[7]);
  assert.deepEqual(Array.from(soft.slice(4, 7)), [128, 128, 128], 'without cleaning the colour stays');
  const cleaned = Matte.apply(img.data, 3, 1, { ...settings, clean: true });
  assert.equal(cleaned[7], soft[7]);
  assert.ok(cleaned[4] < 10, 'grey that was half white is nearly black once the white is out: ' + cleaned[4]);
});

test('the soft edge fades the outline only: a part of the figure near the colour is not thinned', () => {
  // w white, g grey (about 50 from white), r red. The grey block in the middle is cut off from the background by red.
  const img = image(['wwwwwwwww', 'wgrrrrrgw', 'wgrgggrgw', 'wgrrrrrgw', 'wwwwwwwww']);
  const want = ['000000000', '0s11111s0', '0s11111s0', '0s11111s0', '000000000'];
  const out = Matte.apply(img.data, 9, 5, { key: { r: 255, g: 255, b: 255 }, tolerance: 5, softness: 60, mode: 'edges', clean: false });
  assert.deepEqual(alphas(out, 9), want, 'grey next to the removed white fades, grey inside the red does not');
  const everywhere = Matte.apply(img.data, 9, 5, { key: { r: 255, g: 255, b: 255 }, tolerance: 5, softness: 60, mode: 'all', clean: false });
  assert.deepEqual(alphas(everywhere, 9), want, 'everywhere too: nothing white is next to the inner grey');
});

test('from the edges: the colour does not spread through pixels that are only within the soft reach', () => {
  // A white room inside the figure, joined to the background by a grey doorway.
  const img = image(['wwwwwww', 'wrrgrrw', 'wrwwwrw', 'wrwwwrw', 'wrwwwrw', 'wrrrrrw', 'wwwwwww']);
  const out = Matte.apply(img.data, 7, 7, { key: { r: 255, g: 255, b: 255 }, tolerance: 5, softness: 60, mode: 'edges', clean: false });
  assert.deepEqual(alphas(out, 7), ['0000000', '011s110', '0100010', '0111110', '0111110', '0111110', '0000000'],
    'the doorway fades and the row right behind it goes, the room beyond stays');
});

test('the soft reach is two pixels deep and no more', () => {
  const img = image(['wgggggr']);
  const out = Matte.apply(img.data, 7, 1, { key: { r: 255, g: 255, b: 255 }, tolerance: 5, softness: 60, mode: 'all', clean: false });
  assert.deepEqual(alphas(out, 7), ['0ss1111']);
});

test('a pixel that is already transparent stays so and lets the background through', () => {
  const img = image(['w.w', 'r.r', 'www']);
  const out = Matte.apply(img.data, 3, 3, { ...hard, mode: 'edges' });
  assert.deepEqual(alphas(out, 3), ['000', '101', '000']);
  const again = Matte.apply(out, 3, 3, { ...hard, mode: 'edges' });
  assert.deepEqual(Array.from(again), Array.from(out), 'doing it twice changes nothing more');
});

test('apply leaves its input alone and can write into a given array', () => {
  const img = image(['wr', 'rw']);
  const copy = Array.from(img.data);
  const out = new Uint8ClampedArray(img.data.length);
  assert.equal(Matte.apply(img.data, 2, 2, hard, out), out);
  assert.deepEqual(Array.from(img.data), copy);
});

test('guessKey: the most common colour along the sides', () => {
  const img = image(['wwwwr', 'wrrrw', 'wwwww']);
  assert.deepEqual(Matte.guessKey(img.data, 5, 3), { r: 255, g: 255, b: 255 });
  const red = image(['rrr', 'rwr', 'rrr']);
  assert.deepEqual(Matte.guessKey(red.data, 3, 3), { r: 200, g: 30, b: 30 });
  const clear = image(['...', '.r.', '...']);
  assert.equal(Matte.guessKey(clear.data, 3, 3), null);
  const one = image(['g']);
  assert.deepEqual(Matte.guessKey(one.data, 1, 1), { r: 128, g: 128, b: 128 });
});

test('guessKey gives nothing when no colour covers a good part of the border', () => {
  // Mostly see-through, with a little of the figure touching the bottom.
  const cut = image(['......', '..rr..', '..rr..', '..rr..']);
  assert.equal(Matte.guessKey(cut.data, 6, 4), null);
  const stillThere = image(['wwwwww', 'w.rr.w', 'w.rr.w', 'wwrrww']);
  assert.deepEqual(Matte.guessKey(stillThere.data, 6, 4), { r: 255, g: 255, b: 255 });
});

test('guessKey averages colours that are nearly the same', () => {
  const data = Uint8ClampedArray.from([250, 250, 250, 255, 252, 252, 252, 255, 254, 254, 254, 255, 10, 10, 10, 255]);
  assert.deepEqual(Matte.guessKey(data, 4, 1), { r: 252, g: 252, b: 252 });
});

test('copyAlpha: as see-through as the more see-through of the two', () => {
  const src = Uint8ClampedArray.from([10, 20, 30, 255, 40, 50, 60, 128, 70, 80, 90, 255]);
  const mask = Uint8ClampedArray.from([0, 0, 0, 0, 9, 9, 9, 255, 9, 9, 9, 128]);
  const out = Matte.copyAlpha(src, mask);
  assert.deepEqual(Array.from(out), [10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 128]);
  assert.notEqual(out, src);
  assert.deepEqual(Array.from(Matte.copyAlpha(src, mask.slice(0, 4))), Array.from(src), 'a mask of another size is not used');
  assert.deepEqual(Array.from(Matte.copyAlpha(src, null)), Array.from(src));
});

test('cutByGrey: a pixel keeps as much of its alpha as the mask is light there', () => {
  const src = Uint8ClampedArray.from([10, 20, 30, 255, 40, 50, 60, 128, 70, 80, 90, 255]);
  const grey = Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255]);
  const out = Matte.cutByGrey(src, grey);
  assert.deepEqual(Array.from(out), [10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 128]);
  assert.notEqual(out, src);
  assert.deepEqual(Array.from(Matte.cutByGrey(src, grey.slice(0, 4))), Array.from(src), 'a mask of another size is not used');
  assert.deepEqual(Array.from(Matte.cutByGrey(src, null)), Array.from(src));
  // The mask's ends are whole: 252 and above keeps the pixel as it is, 3 and below clears it.
  const ends = Matte.cutByGrey(Uint8ClampedArray.from([1, 1, 1, 255, 1, 1, 1, 255, 1, 1, 1, 200, 1, 1, 1, 255]),
    Uint8ClampedArray.from([252, 0, 0, 255, 3, 0, 0, 255, 254, 0, 0, 255, 4, 0, 0, 255]));
  assert.deepEqual([ends[3], ends[7], ends[11], ends[15]], [255, 0, 200, 4]);
});

test('count', () => {
  assert.deepEqual(Matte.count(Uint8ClampedArray.from([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 7])), { clear: 1, soft: 1, solid: 1 });
});

test('clean makes any settings usable', () => {
  const d = Matte.defaults();
  for (const bad of [null, undefined, 'x', 7, [], {}, { key: 'red', tolerance: 'abc', softness: NaN, mode: 'copy' }, { key: null, tolerance: null, softness: '' }]) {
    assert.deepEqual(Matte.clean(bad), d);
  }
  assert.deepEqual(Matte.clean({ key: { r: 999, g: -5, b: 'x' }, tolerance: 1e9, softness: -3, mode: 'all', clean: 0 }),
    { key: { r: 255, g: 0, b: 0 }, tolerance: 100, softness: 0, mode: 'all', clean: false });
});

test('apply copes with sizes that do not fit the data', () => {
  const img = image(['wr', 'rw']);
  for (const [w, h] of [[0, 0], [3, 3], [-2, 2], [NaN, 2], [2.5, 2], [1e9, 1e9], ['2', undefined]]) {
    assert.deepEqual(Array.from(Matte.apply(img.data, w, h, hard)), Array.from(img.data), w + ' x ' + h);
  }
  assert.equal(Matte.apply(new Uint8ClampedArray(0), 0, 0, hard).length, 0);
});

test('a large flat image does not overflow the stack', () => {
  const width = 600;
  const height = 400;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const out = Matte.apply(data, width, height, { ...hard, mode: 'edges' });
  assert.deepEqual(Matte.count(out), { clear: width * height, soft: 0, solid: 0 });
});

// ---------- the rim: outline pixels that are the figure mixed with the background ----------

// One row: green background, then the given pixels.
function onGreen(pixels) {
  const GREEN = [101, 195, 172, 255];
  const row = [GREEN, GREEN, GREEN, ...pixels];
  const data = new Uint8ClampedArray(row.length * 4);
  row.forEach((px, x) => data.set(px, x * 4));
  return { data, width: row.length };
}
const greenKey = { key: { r: 101, g: 195, b: 172 }, tolerance: 3, softness: 10, mode: 'all', clean: true };
const BLACK = [20, 20, 20, 255];
const mix = (a, b, t) => [0, 1, 2].map((c) => Math.round(a[c] * t + b[c] * (1 - t))).concat(255);

test('an outline pixel that is half figure and half background becomes half see-through, in the figure\'s colour', () => {
  const half = mix(BLACK, [101, 195, 172], 0.5);
  const img = onGreen([half, BLACK, BLACK, BLACK]);
  const out = Matte.apply(img.data, img.width, 1, greenKey);
  const px = Array.from(out.subarray(3 * 4, 4 * 4));
  assert.ok(Math.abs(px[3] - 128) <= 6, 'alpha ' + px[3]);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(px[c] - 20) <= 6, 'the green is out of it: ' + px);
  assert.deepEqual(Array.from(out.subarray(4 * 4, 5 * 4)), BLACK, 'the figure itself is whole');
  const kept = Matte.apply(img.data, img.width, 1, { ...greenKey, softness: 0 });
  assert.equal(kept[3 * 4 + 3], 255, 'no soft outline, no fading');
});

test('a two-pixel rim fades in steps, and the second pixel only when the first one did', () => {
  const img = onGreen([mix(BLACK, [101, 195, 172], 0.3), mix(BLACK, [101, 195, 172], 0.7), BLACK, BLACK]);
  const out = Matte.apply(img.data, img.width, 1, greenKey);
  assert.ok(Math.abs(out[3 * 4 + 3] - 77) <= 6, 'first ' + out[3 * 4 + 3]);
  assert.ok(Math.abs(out[4 * 4 + 3] - 179) <= 6, 'second ' + out[4 * 4 + 3]);
});

test('thin stripes in the key colour do not fill the heap: the outline is marked, not listed', () => {
  // Every other column is the key colour, so nearly every pixel is outline. The
  // outline was kept in lists of numbers, which the memory guard did not count:
  // over a gigabyte at 8192 x 8192 (security review 2026-11-22).
  // At 2048 x 2048 the lists took about 68 MB of heap; the marks take none of it.
  const w = 2048;
  const h = 2048;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) src.set(p % 2 ? [0, 200, 0, 255] : [30, 30, 30, 255], p * 4);
  const settings = { ...Matte.defaults(), key: { r: 0, g: 200, b: 0 }, mode: 'edges', softness: 10, tolerance: 12 };
  const before = process.memoryUsage().heapUsed;
  const out = Matte.apply(src, w, h, settings);
  const grew = process.memoryUsage().heapUsed - before;
  assert.ok(grew < 16 * 1048576, 'the heap grew ' + Math.round(grew / 1048576) + ' MB');
  assert.equal(out[(1 * 4) + 3], 0, 'a key-coloured column goes');
  assert.ok(out[(1024 * w + 1024) * 4 + 3] > 0, 'a dark column stays, at least in part');
});

test('a pixel that is no mix of the background and its neighbours is left alone', () => {
  // A white ribbon beside black hair: white is not on the way from green to black.
  const ribbon = onGreen([WHITE, BLACK, BLACK]);
  assert.deepEqual(Array.from(Matte.apply(ribbon.data, ribbon.width, 1, greenKey).subarray(3 * 4, 4 * 4)), WHITE);
  // A dark outline with a dark green cloth behind it: the cloth is the second pixel in, and the first did not fade.
  const cloth = onGreen([BLACK, mix(BLACK, [101, 195, 172], 0.5), BLACK]);
  const out = Matte.apply(cloth.data, cloth.width, 1, greenKey);
  assert.equal(out[3 * 4 + 3], 255);
  assert.equal(out[4 * 4 + 3], 255);
});

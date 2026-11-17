'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Yuv = require('../src/yuv.js');

// A picture of one colour, or of a colour per pixel: RGBA bytes.
function picture(width, height, colourOf) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const [r, g, b] = colourOf(p % width, Math.floor(p / width));
    rgba.set([r, g, b, 255], p * 4);
  }
  return rgba;
}
const flat = (r, g, b, width = 4, height = 4) => picture(width, height, () => [r, g, b]);

// The three planes of an I420 picture.
function planes(i420, width, height) {
  const y = i420.subarray(0, width * height);
  const u = i420.subarray(width * height, width * height * 1.25);
  const v = i420.subarray(width * height * 1.25);
  return { y, u, v };
}

// What a player does with limited-range YUV, written out separately from the
// module: the standard inverse for each matrix.
const BACK = {
  bt601: (y, u, v) => [1.164 * (y - 16) + 1.596 * (v - 128), 1.164 * (y - 16) - 0.392 * (u - 128) - 0.813 * (v - 128), 1.164 * (y - 16) + 2.017 * (u - 128)],
  bt709: (y, u, v) => [1.164 * (y - 16) + 1.793 * (v - 128), 1.164 * (y - 16) - 0.213 * (u - 128) - 0.533 * (v - 128), 1.164 * (y - 16) + 2.112 * (u - 128)],
};

test('black, white and grey land on the limited range: 16, 235 and in between, with no colour', () => {
  for (const matrix of ['bt601', 'bt709']) {
    for (const [level, luma] of [[0, 16], [255, 235], [128, 126]]) {
      const p = planes(Yuv.fromRgba(flat(level, level, level), 4, 4, matrix), 4, 4);
      assert.ok(p.y.every((v) => v === luma), matrix + ' ' + level + ' gives luma ' + p.y[0]);
      assert.ok(p.u.every((v) => v === 128) && p.v.every((v) => v === 128), matrix + ' grey has no colour');
    }
  }
});

test('the picture is three planes: full size luma, quarter size colour', () => {
  const out = Yuv.fromRgba(flat(10, 20, 30, 6, 4), 6, 4, 'bt601');
  assert.ok(out instanceof Uint8Array);
  assert.strictEqual(out.length, 6 * 4 * 1.5);
});

test('pure red, green and blue get the standard BT.601 values', () => {
  const of = (r, g, b) => { const p = planes(Yuv.fromRgba(flat(r, g, b), 4, 4, 'bt601'), 4, 4); return [p.y[0], p.u[0], p.v[0]]; };
  assert.deepStrictEqual(of(255, 0, 0), [81, 90, 240]);
  assert.deepStrictEqual(of(0, 255, 0), [145, 54, 34]);
  assert.deepStrictEqual(of(0, 0, 255), [41, 240, 110]);
});

test('pure red, green and blue get the standard BT.709 values', () => {
  const of = (r, g, b) => { const p = planes(Yuv.fromRgba(flat(r, g, b), 4, 4, 'bt709'), 4, 4); return [p.y[0], p.u[0], p.v[0]]; };
  assert.deepStrictEqual(of(255, 0, 0), [63, 102, 240]);
  assert.deepStrictEqual(of(0, 255, 0), [173, 42, 26]);
  assert.deepStrictEqual(of(0, 0, 255), [32, 240, 118]);
});

test('a player gets the colours back, within two levels, for both matrices', () => {
  const colours = [[200, 30, 60], [12, 180, 240], [250, 250, 245], [5, 8, 3], [128, 64, 200], [240, 220, 40], [90, 90, 90]];
  for (const matrix of ['bt601', 'bt709']) {
    for (const c of colours) {
      const p = planes(Yuv.fromRgba(flat(...c), 4, 4, matrix), 4, 4);
      const back = BACK[matrix](p.y[0], p.u[0], p.v[0]).map((v) => Math.min(255, Math.max(0, v)));
      back.forEach((v, i) => assert.ok(Math.abs(v - c[i]) <= 2, matrix + ' ' + c + ' came back as ' + back.map(Math.round)));
    }
  }
});

test('colour is the average of each two by two block; luma is kept per pixel', () => {
  // left half red, right half blue, in a 4 x 2 picture: two colour samples, one per half
  const rgba = picture(4, 2, (x) => (x < 2 ? [255, 0, 0] : [0, 0, 255]));
  const p = planes(Yuv.fromRgba(rgba, 4, 2, 'bt601'), 4, 2);
  assert.deepStrictEqual(Array.from(p.y), [81, 81, 41, 41, 81, 81, 41, 41]);
  assert.deepStrictEqual(Array.from(p.u), [90, 240]);
  assert.deepStrictEqual(Array.from(p.v), [240, 110]);
  // a block that is half red, half blue gets the colour in between
  const mixed = picture(2, 2, (x) => (x === 0 ? [255, 0, 0] : [0, 0, 255]));
  const m = planes(Yuv.fromRgba(mixed, 2, 2, 'bt601'), 2, 2);
  assert.deepStrictEqual([m.u[0], m.v[0]], [165, 175]);
});

test('the input is left alone', () => {
  const rgba = flat(1, 2, 3);
  const before = rgba.slice();
  Yuv.fromRgba(rgba, 4, 4, 'bt601');
  assert.deepStrictEqual(rgba, before);
});

test('the matrix follows the picture height, as players guess it: BT.601 below 720 lines, BT.709 from there', () => {
  assert.strictEqual(Yuv.matrixFor(480), 'bt601');
  assert.strictEqual(Yuv.matrixFor(719), 'bt601');
  assert.strictEqual(Yuv.matrixFor(720), 'bt709');
  assert.strictEqual(Yuv.matrixFor(1080), 'bt709');
});

test('each matrix says what it is, for the encoder and for the file', () => {
  assert.deepStrictEqual(Yuv.colourSpace('bt601'), { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'smpte170m', fullRange: false });
  assert.deepStrictEqual(Yuv.colourSpace('bt709'), { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false });
  assert.deepStrictEqual(Yuv.codes('bt601'), { primaries: 1, transfer: 13, matrix: 6, fullRange: false });
  assert.deepStrictEqual(Yuv.codes('bt709'), { primaries: 1, transfer: 13, matrix: 1, fullRange: false });
});

test('odd sizes, wrong lengths and unknown matrices are refused', () => {
  assert.throws(() => Yuv.fromRgba(flat(0, 0, 0, 3, 2), 3, 2, 'bt601'), /even/);
  assert.throws(() => Yuv.fromRgba(flat(0, 0, 0, 2, 3), 2, 3, 'bt601'), /even/);
  assert.throws(() => Yuv.fromRgba(flat(0, 0, 0), 0, 4, 'bt601'), /even/);
  assert.throws(() => Yuv.fromRgba(flat(0, 0, 0), 4, 2, 'bt601'), /size/);
  assert.throws(() => Yuv.fromRgba(null, 4, 4, 'bt601'), /size/);
  assert.throws(() => Yuv.fromRgba(flat(0, 0, 0), 4, 4, 'rec2020'), /matrix/);
  assert.throws(() => Yuv.fromRgba(flat(0, 0, 0), 4, 4), /matrix/);
  assert.throws(() => Yuv.colourSpace('x'), /matrix/);
  assert.throws(() => Yuv.codes(undefined), /matrix/);
});

test('a frame of a megapixel converts quickly', () => {
  const rgba = picture(1024, 1024, (x, y) => [x & 255, y & 255, (x + y) & 255]);
  const began = Date.now();
  Yuv.fromRgba(rgba, 1024, 1024, 'bt709');
  assert.ok(Date.now() - began < 1000, 'took ' + (Date.now() - began) + ' ms');
});

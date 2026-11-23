'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ico } = require('../tools/ico.js');

test('an .ico holds each picture behind a header and an entry that point at it', () => {
  const a = Buffer.from('first png');
  const b = Buffer.from('the second png');
  const out = ico([{ size: 16, png: a }, { size: 256, png: b }]);
  assert.deepEqual([out.readUInt16LE(0), out.readUInt16LE(2), out.readUInt16LE(4)], [0, 1, 2], 'an icon of two pictures');
  // The first entry: 16 x 16, 32 bits, its length and where it starts.
  assert.deepEqual([out[6], out[7], out.readUInt16LE(12), out.readUInt32LE(14), out.readUInt32LE(18)], [16, 16, 32, a.length, 6 + 32]);
  // The second: 256 is written as 0.
  assert.deepEqual([out[22], out[23], out.readUInt32LE(30), out.readUInt32LE(34)], [0, 0, b.length, 6 + 32 + a.length]);
  assert.equal(out.subarray(38, 38 + a.length).toString(), 'first png');
  assert.equal(out.subarray(38 + a.length).toString(), 'the second png');
  assert.throws(() => ico([]), /at least one/);
  assert.throws(() => ico([{ size: 512, png: a }]), /1 to 256/);
});

test('a small size is a 32-bit bitmap, as Windows reads it, bottom row first in BGRA, with an empty mask', () => {
  // Windows reads a PNG inside an .ico only at 256: at 16 to 48 it took the PNG
  // for a bitmap, and the desktop shortcut showed a blank sheet (John, 2026-11-23).
  const rgba = Uint8Array.from([
    255, 0, 0, 255, /**/ 0, 255, 0, 128, // top row: red, half see-through green
    0, 0, 255, 255, /**/ 0, 0, 0, 0, //     bottom row: blue, see-through
  ]);
  const out = ico([{ size: 2, rgba }]);
  const offset = out.readUInt32LE(18);
  const length = out.readUInt32LE(14);
  const dib = out.subarray(offset, offset + length);
  // BITMAPINFOHEADER: 40 bytes, width 2, height 4 (image and mask), 1 plane, 32 bits, no compression.
  assert.deepEqual([dib.readUInt32LE(0), dib.readInt32LE(4), dib.readInt32LE(8), dib.readUInt16LE(12), dib.readUInt16LE(14), dib.readUInt32LE(16)], [40, 2, 4, 1, 32, 0]);
  // The pixels: the bottom row first, each as blue, green, red, alpha.
  assert.deepEqual(Array.from(dib.subarray(40, 56)), [255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 255, 0, 255, 0, 128]);
  // Then the mask: a row of 32 bits (4 bytes) for each of the 2 rows, all clear.
  assert.equal(length, 40 + 16 + 8);
  assert.deepEqual(Array.from(dib.subarray(56)), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(out.readUInt16LE(12), 32, 'the entry says 32 bits');
  assert.throws(() => ico([{ size: 2, rgba: new Uint8Array(3) }]), /2 x 2 pixels/);
});

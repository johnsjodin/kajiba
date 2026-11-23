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

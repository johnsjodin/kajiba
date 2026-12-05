'use strict';
// Where the sound of a WAV file is, read in parts without reading the sound (WAV.layoutOf).
const test = require('node:test');
const assert = require('node:assert/strict');
const WAV = require('../src/wav.js');
const { makeWav, readerOf } = require('./wavs.js');

const ramp = (n) => Float32Array.from({ length: n }, (_, i) => i / n);

test('the sound of any kind of WAV, after the other chunks there are, and what it needs when it is open', async () => {
  for (const [bits, float] of [[8, false], [16, false], [24, false], [32, false], [32, true]]) {
    const file = makeWav({ chs: [ramp(1000), ramp(1000)], rate: 48000, bits, float, before: [['bext', Buffer.alloc(602)], ['junk', Buffer.alloc(27)]] });
    const layout = await WAV.layoutOf(readerOf(file));
    assert.deepEqual(layout, { channels: 2, rate: 48000, bits, dataAt: 12 + 24 + 610 + 36 + 8, dataLength: 2000 * bits / 8, bytes: 8000, end: file.length }, bits + ' bits');
  }
});

test('a header that says more than 32 bits is refused, so what is read is never more than there was room for', async () => {
  const file = makeWav({ chs: [ramp(1000)] }), says = (bits) => { const one = Buffer.from(file); one.writeUInt16LE(bits, 34); return one; };
  // 65535 bits would make 1000 bytes of sound a frame of 8 KB: then a small file could ask for gigabytes while it needed little room.
  for (const bits of [33, 64, 65535]) {
    assert.equal(await WAV.layoutOf(readerOf(says(bits))).then(() => 'no error', (err) => err.message), 'its sound has ' + bits + ' bits to a sample, and Wave reads at most 32.');
  }
  const layout = await WAV.layoutOf(readerOf(says(32)));
  assert.ok(layout.dataLength <= layout.bytes, layout.dataLength + ' of ' + layout.bytes);
});

test('it reads only the heads of the chunks', async () => {
  const file = makeWav({ chs: [ramp(100000)], before: [['LIST', Buffer.alloc(1000000)]] }), read = readerOf(file);
  let bytes = 0;
  await WAV.layoutOf(async (from, length) => { bytes += length; return read(from, length); });
  assert.ok(bytes < 100, bytes + ' bytes');
});

test('a file that is not one, or has no sound, says so', async () => {
  const sound = makeWav({ chs: [ramp(10)] }), fails = (file) => WAV.layoutOf(readerOf(file)).then(() => 'no error', (err) => err.message);
  assert.equal(await fails(Buffer.from('RIFF\0\0\0\0AVI LIST')), 'it is not a WAV file.');
  assert.equal(await fails(Buffer.alloc(0)), 'it is not a WAV file.');
  assert.equal(await fails(sound.subarray(0, 30)), 'its header is not whole.');
  assert.equal(await fails(sound.subarray(0, 36)), 'there is no sound in it.', 'it ends before its sound');
  assert.equal(await fails(makeWav({ chs: [new Float32Array(0)] })), 'there is no sound in it.');
  // The sound before the header that says what it is like.
  const swapped = Buffer.concat([sound.subarray(0, 12), sound.subarray(36), sound.subarray(12, 36)]);
  assert.equal(await fails(swapped), 'it does not say what its sound is like.');
  // So many chunks that it is not looked further.
  const many = makeWav({ chs: [ramp(10)], before: Array.from({ length: 100 }, () => ['junk', Buffer.alloc(2)]) });
  assert.equal(await fails(many), 'there is no sound in it.');
  assert.equal(await fails(makeWav({ chs: [ramp(10)], before: Array.from({ length: 98 }, () => ['junk', Buffer.alloc(2)]) })), 'no error');
});

test('a sound that is longer in its header than in the file is as long as the header says, and is read to where the file ends', async () => {
  const file = makeWav({ chs: [ramp(1000)] }), cut = file.subarray(0, file.length - 500), layout = await WAV.layoutOf(readerOf(cut));
  assert.deepEqual([layout.dataLength, layout.end], [2000, file.length]);
});

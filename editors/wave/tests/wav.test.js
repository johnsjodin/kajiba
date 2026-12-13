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

test('only sound that is not compressed, said once: then what is open is as many samples as there are bytes for', async () => {
  for (const float of [false, true]) {
    const layout = await WAV.layoutOf(readerOf(makeWav({ chs: [ramp(1000), ramp(1000)], bits: float ? 32 : 24, float, extensible: true })));
    assert.deepEqual([layout.dataAt, layout.bytes], [12 + 48 + 8, 8000], 'the longer header, ' + (float ? 'floats' : 'PCM'));
  }
  const fails = (file) => WAV.layoutOf(readerOf(file)).then(() => 'no error', (err) => err.message);
  const kindIs = (kind, extensible = false) => { const one = makeWav({ chs: [ramp(100)], extensible }); one.writeUInt16LE(kind, extensible ? 44 : 20); return one; };
  // MP3, ADPCM and A-law in a WAV: a few bytes can be many samples.
  for (const [kind, extensible] of [[0x55, false], [2, false], [6, false], [0x55, true], [0, true]]) {
    assert.equal(await fails(kindIs(kind, extensible)), 'its sound is compressed, and Wave reads only WAV files whose sound is not.', kind + (extensible ? ' in the longer header' : ''));
  }
  const fmt = makeWav({ chs: [ramp(10)], bits: 8 }).subarray(20, 36);
  assert.equal(await fails(makeWav({ chs: [ramp(100)], bits: 32, before: [['fmt ', fmt]] })), 'it says twice what its sound is like.');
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

test('a WAV made a piece at a time is the same file', async () => {
  for (const n of [1, 99, 100, 101, 250]) {
    for (const chs of [[ramp(n)], [ramp(n), ramp(n).map((x) => -x)]]) {
      let pauses = 0;
      const slowly = await WAV.encodeWavSlowly(chs, 48000, async () => { pauses++; }, 100);
      assert.deepEqual(slowly, new Uint8Array(WAV.encodeWav(chs, 48000)), n + ' samples, ' + chs.length + ' channels');
      assert.equal(pauses, Math.ceil(n / 100));
    }
  }
});

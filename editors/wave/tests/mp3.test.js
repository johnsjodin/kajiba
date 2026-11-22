'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Mp3 = require('../src/mp3.js');
const WAV = require('../src/wav.js');

const tone = (n, k = 1) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * k / 10) * 0.5);

// A stand-in for lamejs.Mp3Encoder that writes down what it is given.
// Each frame comes back as two bytes, the flush as one, unless told to give nothing.
function fakeEncoder(log, { empty = false } = {}) {
  return class {
    constructor(channels, rate, kbps) { log.made = [channels, rate, kbps]; log.frames = []; }
    encodeBuffer(left, right) {
      log.frames.push({ left: Array.from(left), right: right ? Array.from(right) : undefined });
      return empty ? [] : [log.frames.length, 0];
    }
    flush() { log.flushed = true; return empty ? [] : [255]; }
  };
}

test('a mono or stereo sound at an MP3 rate is passed on as it is', () => {
  const l = tone(100);
  const r = tone(100, 2);
  for (const rate of Mp3.RATES) {
    const ready = Mp3.prepare([l, r], rate);
    assert.equal(ready.sampleRate, rate);
    assert.equal(ready.chs[0], l);
    assert.equal(ready.chs[1], r);
  }
  assert.deepEqual(Mp3.RATES, [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);
});

test('channels past the second are left out', () => {
  const chs = [tone(10), tone(10, 2), tone(10, 3)];
  const ready = Mp3.prepare(chs, 44100);
  assert.equal(ready.chs.length, 2);
  assert.equal(ready.chs[0], chs[0]);
  assert.equal(ready.chs[1], chs[1]);
});

test('a sound at another rate is resampled to 44100', () => {
  const ready = Mp3.prepare([tone(960), tone(960, 2)], 96000);
  assert.equal(ready.sampleRate, 44100);
  assert.equal(ready.chs.length, 2);
  assert.equal(ready.chs[0].length, 441);
  assert.equal(Mp3.prepare([tone(1000)], 7000).chs[0].length, 6300);
});

test('the encoder is fed one frame of 1152 samples at a time, and flushed', () => {
  const log = {};
  const parts = Mp3.encode([tone(2500)], 48000, 128, fakeEncoder(log));
  assert.deepEqual(log.made, [1, 48000, 128]);
  assert.deepEqual(log.frames.map((f) => f.left.length), [1152, 1152, 196]);
  assert.ok(log.frames.every((f) => f.right === undefined), 'mono has no right channel');
  assert.equal(log.flushed, true);
  assert.deepEqual(parts.map((p) => Array.from(p)), [[1, 0], [2, 0], [3, 0], [255]]);
  assert.ok(parts.every((p) => p instanceof Uint8Array));
});

test('the frames are the sound as 16-bit samples, left and right apart', () => {
  const l = tone(1200);
  const r = tone(1200, 3);
  const log = {};
  Mp3.encode([l, r], 44100, 192, fakeEncoder(log));
  assert.deepEqual(log.made, [2, 44100, 192]);
  const left = WAV.floatToInt16(l);
  const right = WAV.floatToInt16(r);
  assert.deepEqual(log.frames[0].left, Array.from(left.subarray(0, 1152)));
  assert.deepEqual(log.frames[0].right, Array.from(right.subarray(0, 1152)));
  assert.deepEqual(log.frames[1].right, Array.from(right.subarray(1152)));
});

test('what the encoder gives nothing for is not a part', () => {
  const log = {};
  assert.deepEqual(Mp3.encode([tone(100)], 44100, 128, fakeEncoder(log, { empty: true })), []);
  assert.equal(log.frames.length, 1);
});

test('the encoder is made for the sound as an MP3 holds it', () => {
  const log = {};
  Mp3.encode([tone(960), tone(960, 2), tone(960, 3)], 96000, 64, fakeEncoder(log));
  assert.deepEqual(log.made, [2, 44100, 64]);
  assert.deepEqual(log.frames.map((f) => f.left.length), [441]);
});

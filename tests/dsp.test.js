'use strict';
const test = require('node:test');
const assert = require('node:assert');
const DSP = require('../src/dsp.js');
const WAV = require('../src/wav.js');

const SR = 44100;

function sine(freq, seconds, sr = SR) {
  const out = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

// Frequency estimate from upward zero crossings in the middle of the signal.
function estimateFreq(x, sr = SR) {
  const a = Math.floor(x.length * 0.2);
  const b = Math.floor(x.length * 0.8);
  let n = 0;
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
  return (n * sr) / (b - a);
}

function rms(x, a = 0, b = x.length) {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
}

test('deleteRange removes the range from every channel', () => {
  const chs = [Float32Array.from([0, 1, 2, 3, 4]), Float32Array.from([5, 6, 7, 8, 9])];
  const out = DSP.deleteRange(chs, 1, 3);
  assert.deepStrictEqual(Array.from(out[0]), [0, 3, 4]);
  assert.deepStrictEqual(Array.from(out[1]), [5, 8, 9]);
});

test('crop keeps only the range', () => {
  const out = DSP.crop([Float32Array.from([0, 1, 2, 3, 4])], 1, 4);
  assert.deepStrictEqual(Array.from(out[0]), [1, 2, 3]);
});

test('mapRange with reverse only touches the range', () => {
  const out = DSP.mapRange([Float32Array.from([0, 1, 2, 3, 4])], 1, 4, DSP.reverse);
  assert.deepStrictEqual(Array.from(out[0]), [0, 3, 2, 1, 4]);
});

test('operations do not modify their input', () => {
  const ch = Float32Array.from([0.1, 0.2, 0.3]);
  DSP.reverse([ch]); DSP.gain([ch], 2); DSP.fade([ch], true); DSP.deleteRange([ch], 0, 1);
  assert.deepStrictEqual(Array.from(ch), Array.from(Float32Array.from([0.1, 0.2, 0.3])));
});

test('no operation modifies its input, which undo relies on', () => {
  const original = sine(440, 0.2);
  const segment = [Float32Array.from([0.5, -0.5, 0.25])];
  const segmentCopy = Array.from(segment[0]);
  const calls = {
    replaceRange: (chs) => DSP.replaceRange(chs, 100, 200, segment),
    deleteRange: (chs) => DSP.deleteRange(chs, 100, 200),
    crop: (chs) => DSP.crop(chs, 100, 200),
    mapRange: (chs) => DSP.mapRange(chs, 100, 200, DSP.reverse),
    reverse: (chs) => DSP.reverse(chs),
    gain: (chs) => DSP.gain(chs, 2),
    fade: (chs) => DSP.fade(chs, false),
    peak: (chs) => DSP.peak(chs),
    resample: (chs) => DSP.resample(chs, 5000),
    stretch: (chs) => DSP.stretch(chs, 1.5, SR),
    pitchShift: (chs) => DSP.pitchShift(chs, 3, SR),
  };
  assert.deepStrictEqual(Object.keys(calls).sort(), Object.keys(DSP).sort(), 'every exported operation is checked');
  for (const [name, call] of Object.entries(calls)) {
    const ch = original.slice();
    const chs = [ch];
    call(chs);
    assert.strictEqual(chs.length, 1, name + ' changed the channel list');
    assert.strictEqual(chs[0], ch, name + ' swapped a channel in the list');
    assert.deepStrictEqual(Array.from(ch), Array.from(original), name + ' changed the samples');
  }
  assert.deepStrictEqual(Array.from(segment[0]), segmentCopy, 'replaceRange changed the segment');
});

test('fade in starts at zero and ends at full, fade out the opposite', () => {
  const ones = new Float32Array(100).fill(1);
  const fin = DSP.fade([ones], true)[0];
  const fout = DSP.fade([ones], false)[0];
  assert.strictEqual(fin[0], 0);
  assert.strictEqual(fin[99], 1);
  assert.strictEqual(fout[0], 1);
  assert.strictEqual(fout[99], 0);
});

test('gain and peak', () => {
  const out = DSP.gain([Float32Array.from([0.25, -0.5])], 2);
  assert.strictEqual(DSP.peak(out), 1);
});

test('resample changes length and pitch together', () => {
  const x = sine(440, 1);
  const out = DSP.resample([x], x.length / 2)[0];
  assert.strictEqual(out.length, x.length / 2);
  assert.ok(Math.abs(estimateFreq(out) - 880) < 10, 'freq ' + estimateFreq(out));
  assert.ok(Math.abs(rms(out) - rms(x)) < 0.02);
});

test('stretch by 1 gives the signal back', () => {
  const x = new Float32Array(SR / 2);
  let seed = 1;
  for (let i = 0; i < x.length; i++) { seed = (seed * 16807) % 2147483647; x[i] = seed / 2147483647 - 0.5; }
  const out = DSP.stretch([x], 1, SR)[0];
  assert.strictEqual(out.length, x.length);
  let maxErr = 0;
  for (let i = 0; i < x.length; i++) maxErr = Math.max(maxErr, Math.abs(out[i] - x[i]));
  assert.ok(maxErr < 1e-4, 'max error ' + maxErr);
});

for (const factor of [0.5, 0.8, 1.5, 2]) {
  test(`stretch x${factor} changes length but keeps pitch and level`, () => {
    const x = sine(440, 1);
    const out = DSP.stretch([x, x], factor, SR);
    assert.strictEqual(out.length, 2);
    assert.strictEqual(out[0].length, Math.round(x.length * factor));
    const f = estimateFreq(out[0]);
    assert.ok(Math.abs(f - 440) < 5, 'freq ' + f);
    const a = Math.floor(out[0].length * 0.2);
    const b = Math.floor(out[0].length * 0.8);
    assert.ok(Math.abs(rms(out[0], a, b) - rms(x)) < 0.03, 'rms ' + rms(out[0], a, b));
    assert.deepStrictEqual(out[0], out[1]);
  });
}

test('stretch handles very short input', () => {
  const out = DSP.stretch([sine(440, 0.005)], 2, SR)[0];
  assert.strictEqual(out.length, Math.round(0.005 * SR) * 2);
  assert.ok(out.every(Number.isFinite));
});

test('pitchShift up an octave keeps length and doubles frequency', () => {
  const x = sine(440, 1);
  const out = DSP.pitchShift([x], 12, SR)[0];
  assert.strictEqual(out.length, x.length);
  assert.ok(Math.abs(estimateFreq(out) - 880) < 10, 'freq ' + estimateFreq(out));
});

test('encodeWav writes a valid header and interleaved samples', () => {
  const buf = WAV.encodeWav([Float32Array.from([0, 1]), Float32Array.from([-1, 0.5])], 22050);
  const v = new DataView(buf);
  assert.strictEqual(buf.byteLength, 44 + 8);
  assert.strictEqual(WAV.wavSampleRate(buf), 22050);
  assert.strictEqual(v.getUint16(22, true), 2);
  assert.strictEqual(v.getInt16(44, true), 0);
  assert.strictEqual(v.getInt16(46, true), -32768);
  assert.strictEqual(v.getInt16(48, true), 32767);
  assert.strictEqual(v.getInt16(50, true), 16384);
});

test('wavSampleRate returns null for non-WAV data', () => {
  assert.strictEqual(WAV.wavSampleRate(new ArrayBuffer(64)), null);
});

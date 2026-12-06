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
    heldBytes: (chs) => DSP.heldBytes([chs], []),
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

// resample as it was written before its sine and cosine were turned from tap to tap (2026-12-06): each one worked out.
function resampleByFormula(x, outLen) {
  const n = x.length, step = n / outLen, fc = Math.min(1, 1 / step), half = 8 / fc;
  const out = new Float32Array(outLen);
  for (let j = 0; j < outLen; j++) {
    const t = j * step;
    let acc = 0, wsum = 0;
    for (let i = Math.max(0, Math.ceil(t - half)); i <= Math.min(n - 1, Math.floor(t + half)); i++) {
      const a = Math.PI * (i - t) * fc;
      const k = (a === 0 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos((Math.PI * (i - t)) / half));
      acc += k * x[i];
      wsum += k;
    }
    out[j] = Math.abs(wsum) > 1e-6 ? acc / wsum : 0;
  }
  return out;
}

test('resample gives what the formula gives, up or down, also where an output sample falls on an input one', () => {
  const x = new Float32Array(6000);
  for (let i = 0; i < x.length; i++) x[i] = Math.sin(i / 7) * 0.6 + Math.sin(i * 1.3) * 0.3;
  for (const factor of [0.1, 0.37, 0.5, 1, 1.5, 2.9]) {
    const outLen = Math.round(x.length * factor), got = DSP.resample([x], outLen)[0], want = resampleByFormula(x, outLen);
    const worst = got.reduce((most, v, i) => Math.max(most, Math.abs(v - want[i])), 0);
    assert.ok(worst < 1e-6, 'x' + factor + ' is off by ' + worst);
  }
});

test('resample, stretch and pitchShift say how far they have got, from 0 towards 1, and make the same with it as without', () => {
  const x = sine(440, 4), y = sine(660, 4);
  const runs = {
    resample: (progress) => DSP.resample([x, y], Math.round(x.length * 1.5), progress),
    stretch: (progress) => DSP.stretch([x, y], 1.5, SR, progress),
    pitchShift: (progress) => DSP.pitchShift([x, y], 5, SR, progress),
  };
  for (const [name, run] of Object.entries(runs)) {
    const said = [];
    const got = run((done) => said.push(done));
    assert.ok(said.length >= 4, name + ' said it ' + said.length + ' times');
    assert.ok(said.every((done, i) => done >= 0 && done <= 1 && (i === 0 || done >= said[i - 1])), name + ': ' + said.join(', '));
    assert.ok(said[said.length - 1] > 0.8, name + ' got to ' + said[said.length - 1]);
    assert.deepStrictEqual(got, run(), name + ' made something else');
  }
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

// The browser engine reads a 16-bit sample n as n / 32767 when it is positive
// and n / 32768 when it is negative (shown in tests/project.e2e.test.js), the
// same two scales encodeWav writes with: a sound opened and saved again keeps every sample.
test('16-bit samples as the engine reads them are written as the same integers again, every one of them', () => {
  const all = new Float32Array(65536);
  for (let n = -32768; n <= 32767; n++) all[n + 32768] = n < 0 ? n / 32768 : n / 32767;
  const back = WAV.floatToInt16(all);
  const wrong = [];
  for (let n = -32768; n <= 32767; n++) if (back[n + 32768] !== n) wrong.push(n);
  assert.deepStrictEqual(wrong.slice(0, 5), []);
  // Past full scale is clipped; nothing that is not a number becomes noise.
  assert.deepStrictEqual(Array.from(WAV.floatToInt16(Float32Array.from([1, 1.5, -1.5, NaN]))), [32767, 32767, -32768, 0]);
});

test('wavSampleRate returns null for non-WAV data', () => {
  assert.strictEqual(WAV.wavSampleRate(new ArrayBuffer(64)), null);
});

test('wavSampleRate steps over a chunk of odd size before fmt', () => {
  const wav = new Uint8Array(WAV.encodeWav([Float32Array.from([0, 0.5])], 22050));
  // The RIFF header (12 bytes), then a LIST chunk of 3 bytes and its pad byte, then the rest as written.
  const list = Uint8Array.from([0x4c, 0x49, 0x53, 0x54, 3, 0, 0, 0, 1, 2, 3, 0]);
  const out = new Uint8Array(wav.length + list.length);
  out.set(wav.subarray(0, 12), 0);
  out.set(list, 12);
  out.set(wav.subarray(12), 24);
  assert.strictEqual(WAV.wavSampleRate(out.buffer), 22050);
});

test('resample down filters out what the lower rate cannot hold', () => {
  // 15 kHz at 44.1 kHz brought down to a quarter: 11 kHz holds up to 5.5 kHz, so
  // the tone must go, not fold over into a lower one.
  const x = sine(15000, 0.5);
  const out = DSP.resample([x], Math.round(x.length / 4))[0];
  const a = Math.floor(out.length * 0.2);
  const b = Math.floor(out.length * 0.8);
  assert.ok(rms(out, a, b) < 0.05, 'rms ' + rms(out, a, b));
});

test('stretch at a high sample rate costs about as much per second as at 48 kHz', () => {
  // The search for where frames join is measured in time, not in samples: at
  // 768 kHz it used to take a minute for ten seconds of sound.
  const sr = 768000;
  const x = sine(440, 1, sr);
  const began = Date.now();
  const out = DSP.stretch([x], 1.5, sr)[0];
  const took = Date.now() - began;
  assert.ok(took < 1500, 'took ' + took + ' ms');
  assert.ok(Math.abs(estimateFreq(out, sr) - 440) < 5, 'freq ' + estimateFreq(out, sr));
});

test('stretch at 192 kHz keeps pitch and level', () => {
  const sr = 192000;
  const x = sine(440, 0.5, sr);
  const out = DSP.stretch([x], 1.5, sr)[0];
  assert.ok(Math.abs(estimateFreq(out, sr) - 440) < 5, 'freq ' + estimateFreq(out, sr));
  const a = Math.floor(out.length * 0.2);
  const b = Math.floor(out.length * 0.8);
  assert.ok(Math.abs(rms(out, a, b) - rms(x)) < 0.03, 'rms ' + rms(out, a, b));
});

test('heldBytes counts each channel array once, and leaves out the ones in use', () => {
  const a = new Float32Array(10); // 40 bytes
  const b = new Float32Array(5);  // 20 bytes
  const c = new Float32Array(3);  // 12 bytes
  assert.strictEqual(DSP.heldBytes([[a, b], [a, c]], []), 72);
  assert.strictEqual(DSP.heldBytes([[a, b], [a, c]], [a]), 32);
  assert.strictEqual(DSP.heldBytes([[a, b]], [a, b]), 0);
  assert.strictEqual(DSP.heldBytes([], []), 0);
});

test('how much memory a WAV takes when it is open is known from its file, whatever its header says', () => {
  const file = (chs) => WAV.encodeWav(chs, 44100), of = (n, chs = 2) => file(Array.from({ length: chs }, () => new Float32Array(n)));
  assert.equal(WAV.openBytes(of(1000)), 8000);
  assert.equal(WAV.openBytes(of(1000, 1)), 4000);
  const lying = of(1000);
  new DataView(lying).setUint32(40, 0xffffffff, true);
  assert.equal(WAV.openBytes(lying), 8000, 'no more than there is');
  const other = of(1000);
  new DataView(other).setUint16(20, 3, true); // other numbers than whole ones
  assert.equal(WAV.openBytes(other), null);
  const deep = of(1000);
  new DataView(deep).setUint16(34, 24, true);
  assert.equal(WAV.openBytes(deep), null);
  for (const text of ['', 'RIFF', 'OggS and more of it here', 'RIFF1234WAVE', 'RIFF1234WAVEdata', 'RIFF1234WAVEdata1234', 'RIFF1234WAVEfmt 1234']) assert.equal(WAV.openBytes(new TextEncoder().encode(text).buffer), null, text);
});

test('a sound is the same as what its file becomes, also when it has more than 16 bits', () => {
  const rough = Float32Array.from({ length: 500 }, (_, i) => 1.2 * Math.sin(i / 7)), doc = (chs, sr = 44100) => ({ chs, sr });
  const opened = Float32Array.from(WAV.floatToInt16(rough), (n) => n / (n < 0 ? 32768 : 32767));
  assert.equal(WAV.isSame(doc([rough]), doc([opened])), true);
  assert.equal(WAV.isSame(doc([opened]), doc([rough])), true);
  assert.equal(WAV.isSame(doc([rough, rough]), doc([rough])), false);
  assert.equal(WAV.isSame(doc([rough]), doc([opened], 48000)), false);
  assert.equal(WAV.isSame(doc([rough]), doc([opened.slice(1)])), false);
  const other = opened.slice();
  other[499] += 1 / 32767;
  assert.equal(WAV.isSame(doc([rough]), doc([other])), false);
});

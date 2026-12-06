'use strict';
const test = require('node:test');
const assert = require('node:assert');
const FX = require('../src/fx.js');

const SR = 44100;

function sine(freq, seconds, level = 0.5, sr = SR) {
  const out = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < out.length; i++) out[i] = level * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

function noise(n, seed = 1) {
  return FX.generate(SR, { wave: 'noise', seconds: n / SR, level: 1, seed });
}

function rms(x, a = 0, b = x.length) {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
}

const db = (ratio) => 20 * Math.log10(ratio);

function estimateFreq(x, a, b, sr = SR) {
  let n = 0;
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
  return (n * sr) / (b - a);
}

function concat(...parts) {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const silence = (seconds) => new Float32Array(Math.round(seconds * SR));
const allFinite = (chs) => chs.every((ch) => ch.every(Number.isFinite));

// ---------- silence ----------

test('trimSilence removes the silence before and after the sound', () => {
  const x = concat(silence(0.5), sine(440, 1), silence(0.25));
  const out = FX.trimSilence([x], -50);
  const expected = SR; // the tone alone
  assert.ok(Math.abs(out[0].length - expected) <= 4, 'length ' + out[0].length);
  assert.ok(Math.abs(out[0][0]) > 0.003 || Math.abs(out[0][1]) > 0.003);
});

test('trimSilence looks at every channel', () => {
  const left = concat(silence(0.5), sine(440, 0.5), silence(0.5));
  const right = concat(silence(0.2), sine(440, 0.5), silence(0.8));
  const out = FX.trimSilence([left, right], -50);
  assert.strictEqual(out[0].length, out[1].length);
  assert.ok(Math.abs(out[0].length - 0.8 * SR) <= 4, 'length ' + out[0].length);
});

test('trimSilence of nothing but silence gives an empty sound', () => {
  assert.strictEqual(FX.trimSilence([silence(1)], -50)[0].length, 0);
  assert.strictEqual(FX.soundBounds([silence(1)], -50), null);
});

test('a quieter threshold keeps more of a fading sound', () => {
  const x = sine(440, 1);
  for (let i = 0; i < x.length; i++) x[i] *= 1 - i / x.length;
  const loose = FX.trimSilence([x], -20)[0].length;
  const tight = FX.trimSilence([x], -60)[0].length;
  assert.ok(tight > loose);
});

test('insertSilence puts silence in at the place asked for', () => {
  const out = FX.insertSilence([Float32Array.from([1, 2, 3])], 1, 2);
  assert.deepStrictEqual(Array.from(out[0]), [1, 0, 0, 2, 3]);
  assert.deepStrictEqual(Array.from(FX.insertSilence([Float32Array.from([1, 2])], 99, 1)[0]), [1, 2, 0]);
  assert.strictEqual(FX.insertSilence([new Float32Array(0)], 0, 5)[0].length, 5);
});

test('mute keeps the length and silences every channel', () => {
  const out = FX.mute([Float32Array.from([1, 2]), Float32Array.from([3, 4])]);
  assert.deepStrictEqual(out.map((ch) => Array.from(ch)), [[0, 0], [0, 0]]);
});

test('findSounds finds three beeps with pauses between them', () => {
  const x = concat(silence(0.3), sine(880, 0.2), silence(0.4), sine(880, 0.2), silence(0.4), sine(880, 0.2), silence(0.3));
  const pieces = FX.findSounds([x], { thresholdDb: -50, minSilence: 0.1 * SR });
  assert.strictEqual(pieces.length, 3);
  for (const p of pieces) assert.ok(Math.abs(p.e - p.s - 0.2 * SR) <= 4, 'piece of ' + (p.e - p.s));
  assert.ok(Math.abs(pieces[1].s - 0.9 * SR) <= 4);
});

test('findSounds does not split at a pause shorter than the shortest silence', () => {
  const x = concat(sine(880, 0.2), silence(0.05), sine(880, 0.2));
  assert.strictEqual(FX.findSounds([x], { minSilence: 0.1 * SR }).length, 1);
  assert.strictEqual(FX.findSounds([x], { minSilence: 0.01 * SR }).length, 2);
});

test('findSounds drops pieces that are too short, and pads without overlap', () => {
  const click = Float32Array.from([0.9]);
  const x = concat(sine(880, 0.2), silence(0.2), click, silence(0.2), sine(880, 0.2));
  const all = FX.findSounds([x], { minSilence: 0.05 * SR });
  assert.strictEqual(all.length, 3);
  const kept = FX.findSounds([x], { minSilence: 0.05 * SR, minPiece: 0.01 * SR, pad: SR });
  assert.strictEqual(kept.length, 2);
  assert.strictEqual(kept[0].s, 0);
  assert.strictEqual(kept[1].e, x.length);
  assert.ok(kept[0].e <= kept[1].s, 'pieces overlap');
});

// ---------- channels ----------

test('toMono averages, toStereo doubles, swapChannels swaps', () => {
  const l = Float32Array.from([1, 0, -1]);
  const r = Float32Array.from([0, 1, -1]);
  assert.deepStrictEqual(Array.from(FX.toMono([l, r])[0]), [0.5, 0.5, -1]);
  const st = FX.toStereo([l]);
  assert.strictEqual(st.length, 2);
  assert.deepStrictEqual(Array.from(st[1]), [1, 0, -1]);
  assert.notStrictEqual(st[0], st[1]);
  const sw = FX.swapChannels([l, r]);
  assert.deepStrictEqual(Array.from(sw[0]), [0, 1, -1]);
  assert.deepStrictEqual(Array.from(sw[1]), [1, 0, -1]);
  assert.strictEqual(FX.swapChannels([l]).length, 1);
  assert.strictEqual(FX.toMono([l]).length, 1);
  assert.strictEqual(FX.toStereo([l, r]).length, 2);
});

test('fitChannels gives the number of channels asked for', () => {
  const l = Float32Array.from([1, 0]);
  const r = Float32Array.from([0, 1]);
  assert.strictEqual(FX.fitChannels([l], 2).length, 2);
  assert.deepStrictEqual(Array.from(FX.fitChannels([l, r], 1)[0]), [0.5, 0.5]);
  assert.strictEqual(FX.fitChannels([l, r], 2).length, 2);
  assert.strictEqual(FX.fitChannels([l, r], 6).length, 6);
});

test('stereo into stereo keeps left and right apart', () => {
  const l = Float32Array.from([1, 0, 0.5]);
  const r = Float32Array.from([0, 1, -0.5]);
  for (const out of [FX.fitChannels([l, r], 2), FX.conform([l, r], SR, 2, SR)]) {
    assert.deepStrictEqual(Array.from(out[0]), [1, 0, 0.5]);
    assert.deepStrictEqual(Array.from(out[1]), [0, 1, -0.5]);
  }
});

// ---------- seamless loop ----------

test('seamlessLoop is shorter by the fade and has no jump at the seam', () => {
  // A tone whose length is not a whole number of periods: looped as it is, it clicks.
  const x = sine(441.7, 2.003);
  const jumpBefore = Math.abs(x[0] - x[x.length - 1]);
  const fade = Math.round(0.25 * SR);
  const out = FX.seamlessLoop([x], fade)[0];
  assert.strictEqual(out.length, x.length - fade);
  let maxStep = 0;
  for (let i = 1; i < x.length; i++) maxStep = Math.max(maxStep, Math.abs(x[i] - x[i - 1]));
  const seam = Math.abs(out[0] - out[out.length - 1]);
  assert.ok(seam <= maxStep * 1.01, 'seam ' + seam + ' against ' + maxStep);
  assert.ok(jumpBefore > maxStep * 2, 'the test signal should click without the fade');
  // No step anywhere inside the fade is larger than the signal allows either.
  for (let i = 1; i < out.length; i++) {
    assert.ok(Math.abs(out[i] - out[i - 1]) <= maxStep * 2.1, 'step at ' + i);
  }
});

test('seamlessLoop leaves the part after the fade alone and keeps noise level', () => {
  const x = noise(SR * 2);
  const fade = SR / 2;
  const out = FX.seamlessLoop([x], fade)[0];
  for (let i = fade; i < out.length; i += 997) assert.strictEqual(out[i], x[i]);
  // Equal power: the faded part is as loud as the rest.
  assert.ok(Math.abs(db(rms(out, 0, fade) / rms(x))) < 0.5);
});

test('seamlessLoop never fades more than half the sound', () => {
  const x = sine(440, 0.1);
  const out = FX.seamlessLoop([x], x.length * 10)[0];
  assert.strictEqual(out.length, x.length - Math.floor(x.length / 2));
  assert.strictEqual(FX.seamlessLoop([x], 0)[0].length, x.length);
});

// ---------- filters ----------

// Level of a tone after the filter, against before, in dB, measured past the start.
function through(filter, cutoff, freq) {
  const x = sine(freq, 1);
  const y = filter([x], cutoff, SR)[0];
  return db(rms(y, SR / 2, SR) / rms(x, SR / 2, SR));
}

test('lowpass lets the bass through and cuts the treble', () => {
  assert.ok(Math.abs(through(FX.lowpass, 1000, 100)) < 0.1);
  assert.ok(Math.abs(through(FX.lowpass, 1000, 1000) + 3) < 0.3, 'at the cutoff: ' + through(FX.lowpass, 1000, 1000));
  assert.ok(through(FX.lowpass, 1000, 2000) < -22, 'one octave up: ' + through(FX.lowpass, 1000, 2000));
  assert.ok(through(FX.lowpass, 1000, 8000) < -60);
});

test('highpass lets the treble through and cuts the bass', () => {
  assert.ok(Math.abs(through(FX.highpass, 1000, 8000)) < 0.1);
  assert.ok(Math.abs(through(FX.highpass, 1000, 1000) + 3) < 0.3);
  assert.ok(through(FX.highpass, 1000, 500) < -22, 'one octave down: ' + through(FX.highpass, 1000, 500));
  assert.ok(through(FX.highpass, 1000, 100) < -60);
});

test('highpass takes away a constant offset', () => {
  const x = new Float32Array(SR).fill(0.5);
  const y = FX.highpass([x], 80, SR)[0];
  assert.ok(Math.abs(y[SR - 1]) < 1e-4);
});

test('a filter keeps the length and takes a cutoff outside the range', () => {
  const x = sine(440, 0.1);
  for (const hz of [-5, 0, 1e9, NaN, Infinity]) {
    for (const f of [FX.lowpass, FX.highpass]) {
      const y = f([x], hz, SR);
      assert.strictEqual(y[0].length, x.length);
      assert.ok(allFinite(y), f.name + ' at ' + hz);
    }
  }
});

// ---------- bit crush ----------

test('crush to few bits leaves only that many levels', () => {
  const x = sine(440, 0.1, 1);
  const out = FX.crush([x], 3, 1)[0];
  const levels = new Set(out);
  assert.ok(levels.size <= 9, levels.size + ' levels'); // -4/4 to 4/4
  assert.ok(levels.size >= 7);
  for (const v of levels) assert.ok(Number.isInteger(v * 4));
});

test('crush at 16 bits and full rate changes next to nothing', () => {
  const x = sine(440, 0.1);
  const out = FX.crush([x], 16, 1)[0];
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(out[i] - x[i]) <= 1 / 32768);
});

test('crush to a lower rate holds each sample', () => {
  const x = new Float32Array(100);
  for (let i = 0; i < 100; i++) x[i] = i / 100;
  const out = FX.crush([x], 16, 0.25)[0];
  let changes = 0;
  for (let i = 1; i < 100; i++) if (out[i] !== out[i - 1]) changes++;
  assert.strictEqual(changes, 24);
  assert.strictEqual(out[0], out[3]);
  assert.notStrictEqual(out[3], out[4]);
  // A rate that does not divide evenly still gives the right number of steps.
  const odd = FX.crush([x], 16, 0.3)[0];
  changes = 0;
  for (let i = 1; i < 100; i++) if (odd[i] !== odd[i - 1]) changes++;
  assert.strictEqual(changes, 29);
});

test('crush holds the output within -1 and 1', () => {
  const out = FX.crush([Float32Array.from([5, -5, 0.3])], 8, 1)[0];
  assert.deepStrictEqual(Array.from(out.subarray(0, 2)), [1, -1]);
});

// ---------- echo ----------

test('echo repeats a click at the delay, each time quieter', () => {
  const x = new Float32Array(10);
  x[0] = 1;
  const out = FX.echo([x], 4, 0.5, 1, 10)[0];
  assert.strictEqual(out.length, 20);
  assert.strictEqual(out[0], 1);
  assert.strictEqual(out[4], 1);
  assert.strictEqual(out[8], 0.5);
  assert.strictEqual(out[12], 0.25);
  assert.strictEqual(out[16], 0.125);
  assert.strictEqual(out[1], 0);
  assert.strictEqual(out[5], 0);
});

test('echo with mix sets the level of the repeats, and no tail keeps the length', () => {
  const x = new Float32Array(10);
  x[0] = 1;
  const out = FX.echo([x], 4, 0.5, 0.5, 0)[0];
  assert.strictEqual(out.length, 10);
  assert.strictEqual(out[4], 0.5);
  assert.strictEqual(out[8], 0.25);
});

test('echoTail is long enough for the repeats to die away, and capped', () => {
  const d = Math.round(0.25 * SR);
  const tail = FX.echoTail(d, 0.5, SR);
  assert.strictEqual(tail, d * 10); // 0.5^10 is 60 dB down
  assert.strictEqual(FX.echoTail(d, 0, SR), d);
  assert.strictEqual(FX.echoTail(SR, 0.95, SR), SR * 10);
});

test('echo never runs away, whatever feedback is asked for', () => {
  const x = noise(SR);
  for (const fb of [1, 5, -3, NaN, Infinity]) {
    const out = FX.echo([x], 100, fb, 1, SR);
    assert.ok(allFinite(out));
    assert.ok(Math.max(...out[0].subarray(0, 5000).map(Math.abs)) < 50, 'feedback ' + fb);
  }
});

// ---------- reverb ----------

test('reverb leaves a tail that dies away at about the decay asked for', () => {
  const x = concat(noise(SR / 10), silence(0.1));
  const out = FX.reverb([x], SR, { decay: 1, mix: 1, damp: 0, tail: SR * 2 })[0];
  assert.strictEqual(out.length, x.length + SR * 2);
  const at = (t) => rms(out, Math.round(t * SR), Math.round((t + 0.1) * SR));
  const early = at(0.3);
  const late = at(0.8);
  assert.ok(early > 0.001, 'there is a tail: ' + early);
  // Half a second at one second per 60 dB is 30 dB.
  const drop = db(early / late);
  assert.ok(drop > 22 && drop < 38, 'fell ' + drop.toFixed(1) + ' dB in half a second');
});

test('a longer decay rings longer', () => {
  const x = concat(noise(SR / 10), silence(1.5));
  const tailOf = (decay) => rms(FX.reverb([x], SR, { decay, mix: 1 })[0], SR, SR * 1.5);
  assert.ok(tailOf(3) > tailOf(0.5) * 10);
});

test('reverb with mix 0 is the dry sound, and mix 1 on noise is about as loud', () => {
  const x = noise(SR);
  const dry = FX.reverb([x], SR, { mix: 0 })[0];
  for (let i = 0; i < x.length; i += 1013) assert.strictEqual(dry[i], x[i]);
  const wet = FX.reverb([x], SR, { mix: 1, decay: 1.5, damp: 0 })[0];
  const level = db(rms(wet, SR / 2, SR) / rms(x));
  assert.ok(Math.abs(level) < 4, 'wet level ' + level.toFixed(1) + ' dB');
});

test('reverb gives the two channels of a stereo sound different rooms', () => {
  const x = noise(SR / 2);
  const out = FX.reverb([x, x.slice()], SR, { mix: 1 });
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff += Math.abs(out[0][i] - out[1][i]);
  assert.ok(diff / x.length > 0.01);
});

test('reverb works at another sample rate', () => {
  const x = concat(FX.generate(22050, { wave: 'noise', seconds: 0.1, level: 1 }), new Float32Array(22050));
  const out = FX.reverb([x], 22050, { decay: 1, mix: 1 })[0];
  assert.ok(rms(out, 11025, 16000) > 0.001);
});

// ---------- mixing in ----------

test('mixIn adds the other sound at the place and level asked for', () => {
  const a = Float32Array.from([1, 1, 1, 1]);
  const b = Float32Array.from([0.5, 0.5]);
  assert.deepStrictEqual(Array.from(FX.mixIn([a], 1, [b], 1)[0]), [1, 1.5, 1.5, 1]);
  assert.deepStrictEqual(Array.from(FX.mixIn([a], 1, [b], 0.5)[0]), [1, 1.25, 1.25, 1]);
});

test('mixIn makes the sound longer when the other one runs past the end', () => {
  const a = Float32Array.from([1, 1]);
  const b = Float32Array.from([0.5, 0.5, 0.5]);
  assert.deepStrictEqual(Array.from(FX.mixIn([a], 1, [b], 1)[0]), [1, 1.5, 0.5, 0.5]);
  assert.deepStrictEqual(Array.from(FX.mixIn([a], 2, [b], 1)[0]), [1, 1, 0.5, 0.5, 0.5]);
  assert.deepStrictEqual(Array.from(FX.mixIn([a], 99, [b], 1)[0]), [1, 1, 0.5, 0.5, 0.5]);
});

test('mixIn uses the first channel when the other sound has fewer', () => {
  const out = FX.mixIn([new Float32Array(2), new Float32Array(2)], 0, [Float32Array.from([1, 2])], 1);
  assert.deepStrictEqual(Array.from(out[1]), [1, 2]);
});

test('conform changes rate and channels to fit', () => {
  const other = [sine(440, 1, 0.5, 22050)];
  const out = FX.conform(other, 22050, 2, SR);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].length, SR);
  assert.ok(Math.abs(estimateFreq(out[0], 5000, 40000) - 440) < 2);
  const same = FX.conform(other, SR, 1, SR);
  assert.strictEqual(same[0].length, other[0].length);
});

// Paste and Mix in file check the size of the result only, so nothing on the way may be larger than the clip or the
// result: a minute at 768 kHz in mono doubled to 32 channels before it was made 3 kHz was 5.8 GB (security review
// 2026-12-06). So the rate is changed first when there are to be more channels, and the channels first when fewer.
test('conform changes first what makes the clip smaller', () => {
  const DSP = require('../src/dsp.js');
  const real = DSP.resample, given = [];
  DSP.resample = (chs, n) => { given.push(chs.length); return real(chs, n); };
  try {
    const mono = [sine(440, 0.1, 0.5, 96000)];
    const up = FX.conform(mono, 96000, 8, 8000);
    const down = FX.conform([mono[0], mono[0], mono[0]], 96000, 1, 8000);
    assert.deepStrictEqual(given, [1, 1], 'the rate of one channel, each time');
    assert.deepStrictEqual([up.length, up[0].length, down.length, down[0].length], [8, 800, 1, 800]);
    assert.ok(up.every((ch) => ch.every((x, i) => x === up[0][i])), 'eight equal channels');
    assert.strictEqual(new Set(up).size, 8, 'each its own');
  } finally {
    DSP.resample = real;
  }
});

test('spliceWithTail replaces the range and lays the tail over what follows', () => {
  const a = Float32Array.from([1, 1, 1, 1, 1, 1]);
  const fx = Float32Array.from([5, 5, 0.5, 0.25]); // two samples of result, two of tail
  assert.deepStrictEqual(Array.from(FX.spliceWithTail([a], 1, 3, [fx])[0]), [1, 5, 5, 1.5, 1.25, 1]);
  // A tail past the end makes the sound longer.
  assert.deepStrictEqual(Array.from(FX.spliceWithTail([a], 4, 6, [fx])[0]), [1, 1, 1, 1, 5, 5, 0.5, 0.25]);
  // No tail: the same as replacing the range, also when the result is shorter.
  assert.deepStrictEqual(Array.from(FX.spliceWithTail([a], 1, 3, [Float32Array.from([7, 8])])[0]), [1, 7, 8, 1, 1, 1]);
  assert.deepStrictEqual(Array.from(FX.spliceWithTail([a], 1, 4, [Float32Array.from([7])])[0]), [1, 7, 1, 1]);
  assert.deepStrictEqual(Array.from(a), [1, 1, 1, 1, 1, 1]);
});

test('spliceWithTail takes a range outside the sound and no channels', () => {
  const a = Float32Array.from([1, 1]);
  assert.deepStrictEqual(FX.spliceWithTail([], 0, 0, []), []);
  assert.deepStrictEqual(Array.from(FX.spliceWithTail([a], -5, 99, [Float32Array.from([2, 2, 3])])[0]), [2, 2, 3]);
  assert.strictEqual(FX.spliceWithTail([a], NaN, NaN, [a])[0].length, 2);
});

test('pieceNames numbers the pieces after the sound they came from', () => {
  assert.deepStrictEqual(FX.pieceNames('beeps.wav', 3, 'wav'), ['beeps-01.wav', 'beeps-02.wav', 'beeps-03.wav']);
  assert.strictEqual(FX.pieceNames('a.b.mp3', 1, 'wav')[0], 'a.b-01.wav');
  const many = FX.pieceNames('x', 120, 'wav');
  assert.strictEqual(many[0], 'x-001.wav');
  assert.strictEqual(many[119], 'x-120.wav');
  assert.strictEqual(new Set(many).size, 120);
  assert.deepStrictEqual(FX.pieceNames('x', 0, 'wav'), []);
});

test('pieceNames makes a name that is safe to write to disk', () => {
  const bad = ['../../evil.wav', 'C:\\Windows\\system.wav', 'a/b:c*d?e"f<g>h|i.wav', '', null, undefined, '...', '  ', 'x\u0000y\n.wav', 'a'.repeat(500) + '.wav'];
  for (const name of bad) {
    for (const out of FX.pieceNames(name, 2, 'wav')) {
      assert.ok(/^[^\\/:*?"<>|\u0000-\u001f]+-\d\d\.wav$/.test(out), JSON.stringify(out));
      assert.ok(!out.startsWith('.') && !out.startsWith(' '), JSON.stringify(out));
      assert.ok(out.length <= 110);
    }
  }
  assert.strictEqual(FX.pieceNames('', 1, 'wav')[0], 'audio-01.wav');
  assert.strictEqual(FX.pieceNames('x', 1, '../exe')[0], 'x-01.exe');
  assert.strictEqual(FX.pieceNames('x', 1, '')[0], 'x-01.wav');
  assert.strictEqual(FX.pieceNames('x', 1e9, 'wav').length, FX.MAX_PIECES);
  assert.strictEqual(FX.pieceNames('x', NaN, 'wav').length, 0);
});

test('inRange reads a number box: a number inside the limits, or null', () => {
  assert.strictEqual(FX.inRange('0.5', 0, 1), 0.5);
  assert.strictEqual(FX.inRange('1', 0, 1), 1);
  assert.strictEqual(FX.inRange(0, 0, 1), 0);
  for (const bad of ['', null, undefined, 'x', '1.01', '-0.1', NaN, Infinity, '1e99']) {
    assert.strictEqual(FX.inRange(bad, 0, 1), null, String(bad));
  }
});

// ---------- generator ----------

test('generate makes a tone of the frequency, length and level asked for', () => {
  for (const wave of ['sine', 'square', 'saw', 'triangle']) {
    const x = FX.generate(SR, { wave, freq: 440, seconds: 0.5, level: 0.5 });
    assert.strictEqual(x.length, SR / 2);
    assert.ok(Math.abs(estimateFreq(x, 2000, 20000) - 440) < 3, wave);
    let p = 0;
    for (const v of x) p = Math.max(p, Math.abs(v));
    assert.ok(p <= 0.5 + 1e-6 && p > 0.49, wave + ' peak ' + p);
  }
});

test('generate starts and ends at silence', () => {
  const x = FX.generate(SR, { wave: 'square', freq: 440, seconds: 0.2, level: 1 });
  assert.ok(x[0] === 0);
  assert.ok(x[x.length - 1] === 0);
});

test('generate makes a sweep from one frequency to the other', () => {
  const x = FX.generate(SR, { wave: 'sine', freq: 200, freqEnd: 3200, seconds: 2, level: 0.5 });
  const early = estimateFreq(x, 0, 4000);
  const mid = estimateFreq(x, SR - 2000, SR + 2000);
  const late = estimateFreq(x, x.length - 4000, x.length);
  assert.ok(early < 260, 'early ' + early);
  assert.ok(Math.abs(mid - 800) < 60, 'even in pitch: the middle is 800 Hz, got ' + mid);
  assert.ok(late > 2800, 'late ' + late);
});

test('generate makes the same noise from the same seed, and noise fills the range', () => {
  const a = FX.generate(SR, { wave: 'noise', seconds: 0.5, level: 1, seed: 7 });
  const b = FX.generate(SR, { wave: 'noise', seconds: 0.5, level: 1, seed: 7 });
  const c = FX.generate(SR, { wave: 'noise', seconds: 0.5, level: 1, seed: 8 });
  assert.deepStrictEqual(a, b);
  assert.notDeepStrictEqual(a, c);
  assert.ok(Math.abs(rms(a) - 1 / Math.sqrt(3)) < 0.02, 'rms ' + rms(a));
  let mean = 0;
  for (const v of a) mean += v / a.length;
  assert.ok(Math.abs(mean) < 0.02);
});

test('generate takes bad settings without throwing', () => {
  assert.strictEqual(FX.generate(SR, { seconds: -1 }).length, 0);
  assert.strictEqual(FX.generate(SR, { seconds: NaN }).length, 0);
  assert.strictEqual(FX.generate(SR, { seconds: 1e12 }).length, FX.MAX_SECONDS * SR);
  assert.strictEqual(FX.generate(SR).length, 0);
  const x = FX.generate(SR, { wave: 'laser', freq: 1e9, freqEnd: -4, seconds: 0.01, level: 99 });
  assert.ok(x.every(Number.isFinite));
  assert.ok(x.every((v) => Math.abs(v) <= 1));
  assert.strictEqual(FX.generate(SR, { seconds: 1 / SR }).length, 1);
});

// ---------- hostile input, for everything ----------

// Every effect as (chs) => chs, with ordinary settings.
const EFFECTS = {
  trimSilence: (chs) => FX.trimSilence(chs, -50),
  insertSilence: (chs) => FX.insertSilence(chs, 3, 10),
  mute: (chs) => FX.mute(chs),
  toMono: (chs) => FX.toMono(chs),
  toStereo: (chs) => FX.toStereo(chs),
  swapChannels: (chs) => FX.swapChannels(chs),
  fitChannels: (chs) => FX.fitChannels(chs, 2),
  seamlessLoop: (chs) => FX.seamlessLoop(chs, 1000),
  lowpass: (chs) => FX.lowpass(chs, 2000, SR),
  highpass: (chs) => FX.highpass(chs, 200, SR),
  crush: (chs) => FX.crush(chs, 6, 0.25),
  echo: (chs) => FX.echo(chs, 2000, 0.5, 0.5, 4000),
  reverb: (chs) => FX.reverb(chs, SR, { tail: 4000 }),
  mixIn: (chs) => FX.mixIn(chs, 2, [Float32Array.from([0.1, 0.2, 0.3])], 1),
  conform: (chs) => FX.conform(chs, 22050, 2, SR),
};

// The ones that promise finite output whatever comes in.
const CLEANING = ['lowpass', 'highpass', 'crush', 'echo', 'reverb'];

for (const [name, fx] of Object.entries(EFFECTS)) {
  test(name + ' does not change its input', () => {
    const chs = [noise(5000, 3), noise(5000, 4)];
    const before = chs.map((ch) => ch.slice());
    const out = fx(chs);
    assert.deepStrictEqual(chs, before);
    for (const ch of out) for (const src of chs) assert.notStrictEqual(ch, src);
  });

  test(name + ' takes no channels and channels of no length', () => {
    assert.deepStrictEqual(fx([]), []);
    const out = fx([new Float32Array(0)]);
    assert.ok(out.length >= 1);
    assert.ok(allFinite(out));
    const one = fx([Float32Array.from([0.5])]);
    assert.ok(allFinite(one));
  });

  test(name + ' gives every channel the same length', () => {
    const out = fx([noise(3000, 1), noise(3000, 2)]);
    for (const ch of out) assert.strictEqual(ch.length, out[0].length);
  });

  test(name + ' gets through NaN, infinities and enormous values', () => {
    const x = noise(3000, 5);
    x[10] = NaN;
    x[20] = Infinity;
    x[30] = -Infinity;
    x[40] = 3e38;
    x[41] = -3e38;
    const out = fx([x, x.slice()]);
    assert.ok(out.length >= 1);
    if (CLEANING.includes(name)) {
      assert.ok(allFinite(out), 'output is not finite');
      // The bad samples must not be heard for the rest of the sound.
      if (name !== 'echo' && name !== 'reverb') assert.ok(rms(out[0], 2000, 3000) < 5);
    }
  });

  test(name + ' gets through a megabyte of noise in reasonable time', () => {
    const big = noise(1 << 20, 9);
    const t = Date.now();
    const out = fx([big]);
    assert.ok(out.length >= 1);
    assert.ok(Date.now() - t < 5000, 'took ' + (Date.now() - t) + ' ms');
  });
}

test('settings that are not numbers fall back instead of throwing', () => {
  const chs = [noise(2000)];
  const bad = [NaN, undefined, null, 'x', -1e99, 1e99, Infinity, {}];
  for (const v of bad) {
    assert.ok(FX.trimSilence(chs, v));
    assert.strictEqual(FX.insertSilence(chs, v, 1)[0].length, 2001);
    assert.ok(FX.seamlessLoop(chs, v)[0].length >= 1000);
    assert.ok(allFinite(FX.lowpass(chs, v, v)));
    assert.ok(allFinite(FX.crush(chs, v, v)));
    assert.ok(allFinite(FX.echo(chs, v, v, v, 0)));
    assert.ok(allFinite(FX.reverb(chs, v, { decay: v, size: v, damp: v, mix: v })));
    assert.ok(FX.findSounds(chs, { thresholdDb: v, minSilence: v, minPiece: v, pad: v }));
    assert.ok(FX.mixIn(chs, v, chs, v)[0].length >= 2000);
    assert.ok(Number.isFinite(FX.echoTail(v, v, v)));
  }
});

test('an enormous silence or tail is cut down to the most one call adds', () => {
  const tiny = [new Float32Array(4)];
  assert.strictEqual(FX.insertSilence(tiny, 0, SR)[0].length, SR + 4);
  assert.strictEqual(FX.echo([new Float32Array(0)], 10, 0.5, 1, 1e9)[0].length, 0);
  const t = Date.now();
  assert.strictEqual(FX.insertSilence(tiny, 0, 1e12)[0].length, 600 * 192000 + 4);
  assert.strictEqual(FX.echo(tiny, 10, 0.5, 1, 1e12)[0].length, 30 * 192000 + 4);
  assert.strictEqual(FX.reverb(tiny, SR, { tail: 1e12 })[0].length, 30 * 192000 + 4);
  assert.ok(Date.now() - t < 20000, 'took ' + (Date.now() - t) + ' ms');
});

test('findPieces finds the beeps, in seconds, with a little room around each', () => {
  const x = concat(silence(0.3), sine(880, 0.2), silence(0.4), sine(880, 0.2), silence(0.3));
  const pieces = FX.findPieces([x], SR, -50, 0.2);
  assert.strictEqual(pieces.length, 2);
  // Five milliseconds of room on both sides.
  assert.ok(Math.abs(pieces[0].s - (0.3 - 0.005) * SR) <= 4, 'starts at ' + pieces[0].s / SR);
  assert.ok(Math.abs(pieces[0].e - (0.5 + 0.005) * SR) <= 4, 'ends at ' + pieces[0].e / SR);
  // A pause longer than the gap joins them; a click of a few samples is not a piece.
  assert.strictEqual(FX.findPieces([x], SR, -50, 0.5).length, 1);
  const click = concat(silence(0.3), Float32Array.from([0.9, 0.9]), silence(0.3));
  assert.strictEqual(FX.findPieces([click], SR, -50, 0.1).length, 0);
  // The same sound at another rate gives the same times.
  const half = [FX.conform([x], SR, 1, 22050)[0]];
  const slow = FX.findPieces(half, 22050, -50, 0.2);
  assert.strictEqual(slow.length, 2);
  assert.ok(Math.abs(slow[1].s / 22050 - pieces[1].s / SR) < 0.003);
  assert.deepStrictEqual(FX.findPieces([], SR, -50, 0.2), []);
  assert.ok(FX.findPieces([x], NaN, NaN, NaN));
});

test('filterChain cuts the bass, the treble or both', () => {
  const level = (bass, treble, freq) => {
    const x = sine(freq, 1);
    const y = FX.filterChain([x], bass, treble, SR)[0];
    return db(rms(y, SR / 2, SR) / rms(x, SR / 2, SR));
  };
  assert.ok(level(1000, 0, 250) < -40 && Math.abs(level(1000, 0, 4000)) < 0.2);
  assert.ok(level(0, 1000, 4000) < -40 && Math.abs(level(0, 1000, 250)) < 0.2);
  assert.ok(level(500, 2000, 125) < -40 && level(500, 2000, 8000) < -40 && Math.abs(level(500, 2000, 1000)) < 1);
  const x = sine(440, 0.1);
  const same = FX.filterChain([x], 0, 0, SR);
  assert.deepStrictEqual(same[0], x);
  assert.notStrictEqual(same[0], x);
});

test('filterProblem says what is wrong with the settings', () => {
  assert.strictEqual(FX.filterProblem(100, 0), '');
  assert.strictEqual(FX.filterProblem(0, 8000), '');
  assert.strictEqual(FX.filterProblem(100, 8000), '');
  assert.match(FX.filterProblem(0, 0), /Tick/);
  assert.match(FX.filterProblem(NaN, undefined), /Tick/);
  assert.match(FX.filterProblem(8000, 100), /Nothing would be left/);
  assert.match(FX.filterProblem(500, 500), /Nothing would be left/);
});

test('the limits follow the sample rate and the length', () => {
  assert.strictEqual(FX.topFrequency(44100), 19845);
  assert.strictEqual(FX.topFrequency(8000), 3600);
  assert.strictEqual(FX.roomTail(1.5, 44100), 66150);
  assert.strictEqual(FX.roomTail(1e9, 44100), 20 * 44100);
  assert.strictEqual(FX.roomTail(NaN, 44100), 0);
  assert.strictEqual(FX.maxLoopFade(101), 50);
  assert.strictEqual(FX.maxLoopFade(0), 0);
  assert.strictEqual(FX.maxLoopFade(NaN), 0);
});

test('tooLarge refuses more than fits in memory, and anything it cannot count', () => {
  assert.strictEqual(FX.tooLarge(44100 * 600, 2), false);
  assert.strictEqual(FX.tooLarge(2 ** 28, 1), false);
  assert.strictEqual(FX.tooLarge(2 ** 28, 2), true);
  assert.strictEqual(FX.tooLarge(2 ** 27 + 1, 2), true);
  assert.strictEqual(FX.tooLarge(1e12, 1), true);
  assert.strictEqual(FX.tooLarge(NaN, 1), true);
  assert.strictEqual(FX.tooLarge(Infinity, 1), true);
  assert.strictEqual(FX.tooLarge(0, 2), false);
});

test('mixedLength is the length mixIn gives after conform', () => {
  const a = [new Float32Array(1000)];
  const other = [new Float32Array(300)];
  for (const [at, rate] of [[0, SR], [900, SR], [1000, SR], [500, 22050], [990, 88200]]) {
    const out = FX.mixIn(a, at, FX.conform(other, rate, 1, SR), 1);
    assert.strictEqual(FX.mixedLength(1000, at, 300, rate, SR), out[0].length, 'at ' + at + ', rate ' + rate);
  }
  // A clip of a sample or two made so much slower that it would round to none: conform keeps one sample, and Paste
  // takes its selection and the song's places from mixedLength (code review 2026-12-06).
  for (const [n, rate] of [[1, 6 * SR], [2, 8 * SR], [3, 4 * SR], [0, 6 * SR]]) {
    assert.strictEqual(FX.mixedLength(0, 0, n, rate, SR), FX.conform([new Float32Array(n).fill(0.5)], rate, 2, SR)[0].length, n + ' samples at ' + rate);
  }
  // A crafted header: a long file at a very low rate into a very high one.
  assert.ok(FX.tooLarge(FX.mixedLength(1000, 0, 44100 * 3600, 8000, 768000), 32));
});

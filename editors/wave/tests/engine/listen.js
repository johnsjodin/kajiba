'use strict';
// What the engine's tests hear with: how loud a tone is, how loud a sound is, where it clicks.

const RATE = 44100;
// Places are often worked out (1.4 * 22050 is 30869.999999999996), and there is nothing at such a place:
// every number would be NaN. So they are made whole, and kept inside the sound.
const span = (x, from, to) => [Math.max(0, Math.round(from)), Math.min(x.length, Math.round(to))];
const dB = (x) => 20 * Math.log10(Math.max(1e-9, x));

// How loud (as a peak value) the tone of `hz` is in x from `from` up to `to`. A Hann window keeps other
// tones out, so the part should hold many turns of it.
function tone(x, hz, start = 0, end = x.length) {
  const [from, to] = span(x, start, end);
  let re = 0, im = 0, sum = 0;
  for (let i = from; i < to; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from));
    const a = (2 * Math.PI * hz * i) / RATE;
    re += x[i] * w * Math.cos(a);
    im += x[i] * w * Math.sin(a);
    sum += w;
  }
  return (2 * Math.hypot(re, im)) / sum;
}

function rms(x, start = 0, end = x.length) {
  const [from, to] = span(x, start, end);
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

function peak(x, start = 0, end = x.length) {
  const [from, to] = span(x, start, end);
  let most = 0;
  for (let i = from; i < to; i++) most = Math.max(most, Math.abs(x[i]));
  return most;
}

// How loud a sound is to the ear (LUFS) where it is loudest, over so many ms: ITU-R BS.1770, at 44100 Hz. Its two
// filters make what is bright count more, and the deepest less.
function biquad(x, b0, b1, b2, a1, a2) {
  const out = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    out[i] = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = out[i];
  }
  return out;
}
const weighted = (x) => biquad(biquad(x, 1.5308412300498355, -2.6509799951536985, 1.1690790799210682, -1.6636551132560204, 0.7125954280732254), 1, -2, 1, -1.9891696736297957, 0.9891990357870394);
function loudness({ left, right }, ms = 400) {
  const sides = [weighted(left), weighted(right)], length = Math.round((ms / 1000) * RATE);
  let most = 0;
  for (let from = 0; from + length <= left.length; from += length >> 2) most = Math.max(most, sides.reduce((sum, side) => sum + rms(side, from, from + length) ** 2, 0));
  return 10 * Math.log10(Math.max(1e-12, most)) - 0.691;
}

// The largest jump from one sample to the next: a click is one much larger than the sound's own.
function jump(x, start = 1, end = x.length) {
  const [from, to] = span(x, start, end);
  let most = 0;
  for (let i = Math.max(1, from); i < to; i++) most = Math.max(most, Math.abs(x[i] - x[i - 1]));
  return most;
}

// Where two sounds first differ, or -1 when they are the same to the last bit. (An assert.deepEqual of two long sounds that
// differ writes out a diff of them, which once filled 24 GB.)
function apart(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return -1;
}

// Plays an instrument (anything with render(L, R, from, to)) for `seconds`, in blocks of 128. `events` is a list
// of [seconds, fn]: each fn runs exactly at its sample, between two parts of a block.
function play(instrument, seconds, events = []) {
  const length = Math.round(seconds * RATE), left = new Float64Array(length), right = new Float64Array(length);
  const L = new Float64Array(128), R = new Float64Array(128);
  const todo = events.map(([at, fn]) => [Math.round(at * RATE), fn]).sort((a, b) => a[0] - b[0]);
  for (let start = 0; start < length; start += 128) {
    L.fill(0);
    R.fill(0);
    let at = 0;
    while (todo.length && todo[0][0] < start + 128) {
      const [frame, fn] = todo.shift();
      if (frame - start > at) instrument.render(L, R, at, frame - start);
      at = Math.max(at, frame - start);
      fn();
    }
    if (at < 128) instrument.render(L, R, at, 128);
    left.set(L.subarray(0, Math.min(128, length - start)), start);
    right.set(R.subarray(0, Math.min(128, length - start)), start);
  }
  return { left, right };
}

module.exports = { RATE, dB, tone, rms, loudness, peak, jump, apart, play };

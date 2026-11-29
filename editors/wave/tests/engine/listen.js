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

// The largest jump from one sample to the next: a click is one much larger than the sound's own.
function jump(x, start = 1, end = x.length) {
  const [from, to] = span(x, start, end);
  let most = 0;
  for (let i = Math.max(1, from); i < to; i++) most = Math.max(most, Math.abs(x[i] - x[i - 1]));
  return most;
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

module.exports = { RATE, dB, tone, rms, peak, jump, play };

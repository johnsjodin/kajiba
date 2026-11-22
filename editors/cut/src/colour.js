// A clip's colour correction: every pixel's red, green and blue go through
// out = in * gain + offset, one gain and one offset per channel. It is worked
// out by comparing two frames that should look alike (the end of one clip and
// the start of the next), so that the second clip's light and colour land on
// the first's. No browser APIs, so the same file runs in the page and in node
// tests. Functions never change their input.
(function (root) {
  'use strict';

  const MIN_GAIN = 0.5;
  const MAX_GAIN = 2;
  const MAX_OFFSET = 128;
  const FLAT = 1;       // a channel that varies less than this has no contrast to scale
  const SMALL_GAIN = 0.004;
  const SMALL_OFFSET = 0.5;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const round = (v, places) => Math.round(v * places) / places;

  // Mean and spread of each colour channel of an RGBA picture, looking at every
  // `step`-th pixel. Null when there is no pixel to look at.
  function stats(rgba, step) {
    const jump = Math.max(1, Math.floor(step) || 1) * 4;
    const sum = [0, 0, 0];
    const squares = [0, 0, 0];
    let n = 0;
    for (let i = 0; i + 3 < rgba.length; i += jump) {
      for (let c = 0; c < 3; c++) {
        const v = rgba[i + c];
        sum[c] += v;
        squares[c] += v * v;
      }
      n++;
    }
    if (!n) return null;
    const mean = sum.map((s) => s / n);
    const dev = squares.map((s, c) => Math.sqrt(Math.max(0, s / n - mean[c] * mean[c])));
    return { mean, dev };
  }

  // The correction that moves a picture with the stats `from` onto one with the
  // stats `to`: the same spread and the same mean in every channel. Gains and
  // offsets are kept within limits, so two frames that do not show the same
  // thing cannot wreck the clip. Null when the two already agree.
  function match(from, to) {
    if (!from || !to) return null;
    const gain = [];
    const offset = [];
    for (let c = 0; c < 3; c++) {
      const g = from.dev[c] < FLAT || to.dev[c] < FLAT ? 1 : clamp(to.dev[c] / from.dev[c], MIN_GAIN, MAX_GAIN);
      gain.push(round(g, 1000));
      offset.push(round(clamp(to.mean[c] - from.mean[c] * g, -MAX_OFFSET, MAX_OFFSET), 10));
    }
    return clean({ gain, offset });
  }

  const numbers = (list, lo, hi) => Array.isArray(list) && list.length === 3
    && list.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi);

  // Whether a value is a correction this app can use (a project file may hold anything).
  function valid(c) {
    return !!c && typeof c === 'object' && numbers(c.gain, MIN_GAIN, MAX_GAIN) && numbers(c.offset, -MAX_OFFSET, MAX_OFFSET);
  }

  // A copy of the correction, or null when it is missing, unusable, or changes nothing worth seeing.
  function clean(c) {
    if (!valid(c)) return null;
    const idle = c.gain.every((g) => Math.abs(g - 1) < SMALL_GAIN) && c.offset.every((o) => Math.abs(o) < SMALL_OFFSET);
    return idle ? null : { gain: c.gain.slice(), offset: c.offset.slice() };
  }

  // Whether two corrections (or the lack of one) do the same thing.
  function same(a, b) {
    const x = clean(a);
    const y = clean(b);
    if (!x || !y) return !x && !y;
    return x.gain.every((g, i) => g === y.gain[i]) && x.offset.every((o, i) => o === y.offset[i]);
  }

  // The correction as a lookup table: 256 values for red, then green, then blue.
  function table(c) {
    const out = new Uint8ClampedArray(768);
    for (let ch = 0; ch < 3; ch++) {
      for (let v = 0; v < 256; v++) out[ch * 256 + v] = Math.round(v * c.gain[ch] + c.offset[ch]);
    }
    return out;
  }

  // Runs RGBA pixels through a lookup table from table() into `out` (same
  // length; it may be the same array, which is how the app corrects a canvas in
  // place). Alpha is copied as it is. Returns `out`.
  function apply(rgba, lookup, out) {
    if (!out || out.length !== rgba.length) throw new Error('The corrected picture must be as large as the picture');
    for (let i = 0; i + 3 < rgba.length; i += 4) {
      out[i] = lookup[rgba[i]];
      out[i + 1] = lookup[256 + rgba[i + 1]];
      out[i + 2] = lookup[512 + rgba[i + 2]];
      out[i + 3] = rgba[i + 3];
    }
    return out;
  }

  // The correction in words for the status line: how much lighter or darker,
  // and which way the colour moved, as seen on a mid-grey pixel.
  function describe(c) {
    const fixed = clean(c);
    if (!fixed) return 'no change';
    const at = fixed.gain.map((g, i) => 128 * g + fixed.offset[i]);
    const light = (at[0] + at[1] + at[2]) / 3 - 128;
    const lightWords = Math.abs(light) < 1 ? 'same light' : Math.abs(Math.round(light)) + (light > 0 ? ' lighter' : ' darker');
    const names = ['red', 'green', 'blue'];
    const tint = at.map((v) => v - 128 - light);
    const strongest = tint.reduce((best, v, i) => (Math.abs(v) > Math.abs(tint[best]) ? i : best), 0);
    const tintWords = Math.abs(tint[strongest]) < 1 ? 'same colour' : (tint[strongest] > 0 ? 'more ' : 'less ') + names[strongest];
    const contrast = (fixed.gain[0] + fixed.gain[1] + fixed.gain[2]) / 3;
    const contrastWords = Math.abs(contrast - 1) < 0.01 ? '' : ', ' + Math.round(Math.abs(contrast - 1) * 100) + '% ' + (contrast > 1 ? 'more' : 'less') + ' contrast';
    return lightWords + ', ' + tintWords + contrastWords;
  }

  // The status line after the colour match box was ticked for the clip called
  // `name`: what match() gave, or that there was nothing to correct (then the
  // clip keeps no correction and the box goes back to unticked).
  function matchNote(name, c) {
    const fixed = clean(c);
    return fixed ? 'Matched ' + name + ' to the clip before: ' + describe(fixed) + '.'
      : 'The two clips already match where they meet. Nothing was changed.';
  }

  const api = { stats, match, valid, clean, same, table, apply, describe, matchNote, MIN_GAIN, MAX_GAIN, MAX_OFFSET };
  root.Colour = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

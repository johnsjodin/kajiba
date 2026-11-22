'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Colour = require('../src/colour.js');

// A picture from a function of the pixel number: [r, g, b] each 0 to 255.
function picture(pixels, colourOf) {
  const rgba = new Uint8ClampedArray(pixels * 4);
  for (let p = 0; p < pixels; p++) {
    const [r, g, b] = colourOf(p);
    rgba.set([r, g, b, 255], p * 4);
  }
  return rgba;
}

// The same picture after out = in * gain + offset, as a camera or a model might shift it.
const shifted = (rgba, gain, offset) => {
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(rgba[i + c] * gain[c] + offset[c]);
    out[i + 3] = rgba[i + 3];
  }
  return out;
};

const varied = picture(4000, (p) => [40 + (p * 7) % 150, 60 + (p * 13) % 120, 30 + (p * 29) % 170]);
const correct = (rgba, c) => Colour.apply(rgba, Colour.table(c), new Uint8ClampedArray(rgba.length));
const worst = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

test('stats gives the mean and spread of each channel', () => {
  const s = Colour.stats(picture(4, (p) => (p % 2 ? [100, 0, 50] : [200, 0, 50])), 1);
  assert.deepStrictEqual(s.mean, [150, 0, 50]);
  assert.deepStrictEqual(s.dev, [50, 0, 0]);
});

test('stats looks at every step-th pixel, and says so when there is nothing to look at', () => {
  const rgba = picture(8, (p) => (p % 2 ? [255, 255, 255] : [10, 20, 30]));
  assert.deepStrictEqual(Colour.stats(rgba, 2).mean, [10, 20, 30]);
  assert.strictEqual(Colour.stats(new Uint8ClampedArray(0), 1), null);
  assert.strictEqual(Colour.stats(new Uint8ClampedArray(3), 1), null);
  for (const step of [0, -3, NaN, undefined, 1.9]) assert.ok(Colour.stats(rgba, step), 'step ' + step + ' falls back to every pixel');
});

test('a clip that came out darker and bluer is pulled back onto the reference', () => {
  const off = shifted(varied, [0.9, 0.92, 1.05], [-6, -4, 8]);
  const c = Colour.match(Colour.stats(off, 1), Colour.stats(varied, 1));
  assert.ok(c, 'there is something to correct');
  const before = worst(off, varied);
  const after = worst(correct(off, c), varied);
  assert.ok(before > 15, 'the shift is visible: ' + before);
  assert.ok(after <= 2, 'worst pixel after matching is ' + after + ' levels off');
});

test('two pictures that already agree need no correction', () => {
  const s = Colour.stats(varied, 1);
  assert.strictEqual(Colour.match(s, s), null);
  assert.strictEqual(Colour.match(s, Colour.stats(shifted(varied, [1, 1, 1], [0.2, 0, 0]), 1)), null);
  assert.strictEqual(Colour.match(null, s), null);
  assert.strictEqual(Colour.match(s, null), null);
});

test('a flat channel is moved, not stretched', () => {
  const flat = picture(100, () => [80, 80, 80]);
  const c = Colour.match(Colour.stats(flat, 1), Colour.stats(varied, 1));
  assert.deepStrictEqual(c.gain, [1, 1, 1]);
  assert.ok(c.offset.every((o) => o > 0));
});

test('frames that do not show the same thing cannot wreck the clip', () => {
  const black = picture(100, (p) => [p % 3, p % 2, 0]);
  const wild = picture(100, (p) => [(p * 97) % 256, (p * 61) % 256, (p * 37) % 256]);
  for (const [from, to] of [[black, wild], [wild, black]]) {
    const c = Colour.match(Colour.stats(from, 1), Colour.stats(to, 1));
    assert.ok(Colour.valid(c));
    assert.ok(c.gain.every((g) => g >= Colour.MIN_GAIN && g <= Colour.MAX_GAIN), String(c.gain));
    assert.ok(c.offset.every((o) => Math.abs(o) <= Colour.MAX_OFFSET), String(c.offset));
  }
});

test('a gain beyond the limits is held at the limit, not dropped', () => {
  // Spreads well above FLAT, so the gain is worked out (not set to 1 for a flat channel).
  const narrow = picture(100, (p) => [100 + (p % 2) * 10, 100 + (p % 2) * 10, 100 + (p % 2) * 10]); // spread 5
  const wide = picture(100, (p) => [60 + (p % 2) * 100, 60 + (p % 2) * 100, 60 + (p % 2) * 100]);   // spread 50
  assert.deepStrictEqual(Colour.match(Colour.stats(narrow, 1), Colour.stats(wide, 1)).gain, [Colour.MAX_GAIN, Colour.MAX_GAIN, Colour.MAX_GAIN]);
  assert.deepStrictEqual(Colour.match(Colour.stats(wide, 1), Colour.stats(narrow, 1)).gain, [Colour.MIN_GAIN, Colour.MIN_GAIN, Colour.MIN_GAIN]);
});

test('valid accepts only three in-range numbers for gain and for offset', () => {
  assert.strictEqual(Colour.valid({ gain: [1, 1.2, 0.8], offset: [0, -5, 12.5] }), true);
  const bad = [
    null, undefined, 7, 'x', [], {},
    { gain: [1, 1, 1] },
    { gain: [1, 1], offset: [0, 0, 0] },
    { gain: [1, 1, 1, 1], offset: [0, 0, 0] },
    { gain: [1, 1, '1'], offset: [0, 0, 0] },
    { gain: [1, 1, NaN], offset: [0, 0, 0] },
    { gain: [1, 1, Infinity], offset: [0, 0, 0] },
    { gain: [0.1, 1, 1], offset: [0, 0, 0] },
    { gain: [1, 9, 1], offset: [0, 0, 0] },
    { gain: [1, 1, 1], offset: [0, 0, 500] },
    { gain: [1, 1, 1], offset: [0, -500, 0] },
    { gain: { 0: 1, 1: 1, 2: 1, length: 3 }, offset: [0, 0, 0] },
  ];
  for (const c of bad) assert.strictEqual(Colour.valid(c), false, JSON.stringify(c));
});

test('clean copies a correction and drops one that changes nothing', () => {
  const c = { gain: [1.1, 1, 0.9], offset: [3, 0, -3] };
  const copy = Colour.clean(c);
  assert.deepStrictEqual(copy, c);
  assert.notStrictEqual(copy.gain, c.gain);
  assert.strictEqual(Colour.clean({ gain: [1, 1, 1], offset: [0, 0, 0] }), null);
  assert.strictEqual(Colour.clean({ gain: [1.001, 1, 1], offset: [0.2, 0, 0] }), null);
  assert.strictEqual(Colour.clean({ gain: [50, 1, 1], offset: [0, 0, 0] }), null);
  assert.strictEqual(Colour.clean(undefined), null);
});

test('same compares what two corrections do', () => {
  const c = { gain: [1.1, 1, 0.9], offset: [3, 0, -3] };
  assert.strictEqual(Colour.same(c, { gain: [1.1, 1, 0.9], offset: [3, 0, -3] }), true);
  assert.strictEqual(Colour.same(c, { gain: [1.1, 1, 0.9], offset: [3, 0, -4] }), false);
  assert.strictEqual(Colour.same(null, undefined), true);
  assert.strictEqual(Colour.same(null, { gain: [1, 1, 1], offset: [0, 0, 0] }), true);
  assert.strictEqual(Colour.same(c, null), false);
});

test('apply keeps alpha, clamps at black and white, and leaves its input alone', () => {
  const rgba = Uint8ClampedArray.from([0, 128, 255, 77, 250, 5, 100, 0]);
  const before = rgba.slice();
  const out = correct(rgba, { gain: [2, 0.5, 1], offset: [10, -10, 100] });
  assert.deepStrictEqual(Array.from(out), [10, 54, 255, 77, 255, 0, 200, 0]);
  assert.deepStrictEqual(rgba, before);
});

test('apply can write over the picture it reads, and refuses a target of another size', () => {
  const rgba = Uint8ClampedArray.from([10, 20, 30, 255]);
  const lookup = Colour.table({ gain: [1, 1, 1], offset: [5, 5, 5] });
  assert.strictEqual(Colour.apply(rgba, lookup, rgba), rgba);
  assert.deepStrictEqual(Array.from(rgba), [15, 25, 35, 255]);
  assert.throws(() => Colour.apply(rgba, lookup, new Uint8ClampedArray(8)), /as large as/);
  assert.throws(() => Colour.apply(rgba, lookup, null), /as large as/);
});

test('matchNote says what the match did, or that there was nothing to correct', () => {
  const nothing = 'The two clips already match where they meet. Nothing was changed.';
  assert.strictEqual(Colour.matchNote('b.mp4', null), nothing);
  assert.strictEqual(Colour.matchNote('b.mp4', { gain: [1, 1, 1], offset: [0.2, 0, -0.3] }), nothing, 'too small to see');
  assert.strictEqual(Colour.matchNote('b.mp4', { gain: [1, 1, 1], offset: [17, 17, 17] }), 'Matched b.mp4 to the clip before: 17 lighter, same colour.');
  assert.strictEqual(Colour.matchNote('b.mp4', { gain: [1.2, 1.2, 1.2], offset: [-25.6, -25.6, -25.6] }), 'Matched b.mp4 to the clip before: same light, same colour, 20% more contrast.');
});

test('describe says which way the picture moved', () => {
  assert.strictEqual(Colour.describe(null), 'no change');
  assert.match(Colour.describe({ gain: [1, 1, 1], offset: [10, 10, 10] }), /^10 lighter, same colour$/);
  assert.match(Colour.describe({ gain: [1, 1, 1], offset: [-8, -8, -8] }), /^8 darker, same colour$/);
  assert.match(Colour.describe({ gain: [1, 1, 1], offset: [0, 0, 9] }), /lighter, more blue$/);
  assert.match(Colour.describe({ gain: [1, 1, 1], offset: [-9, 0, 0] }), /darker, less red$/);
  assert.match(Colour.describe({ gain: [1.2, 1.2, 1.2], offset: [-25.6, -25.6, -25.6] }), /^same light, same colour, 20% more contrast$/);
});

test('a megabyte picture is measured and corrected quickly', () => {
  const big = picture(1024 * 1024, (p) => [p & 255, (p >> 3) & 255, (p >> 6) & 255]);
  const began = Date.now();
  const c = Colour.match(Colour.stats(big, 4), Colour.stats(shifted(big, [0.9, 1, 1.1], [5, 0, -5]), 4));
  Colour.apply(big, Colour.table(c), big);
  assert.ok(Date.now() - began < 2000, 'took ' + (Date.now() - began) + ' ms');
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Adjust = require('../src/adjust.js');

const px = (...values) => Uint8ClampedArray.from(values);
const one = (settings, r, g, b, a = 255) => Array.from(Adjust.apply(px(r, g, b, a), settings));
const rising = (lut) => lut.every((v, i) => i === 0 || v >= lut[i - 1]);

test('the defaults change nothing', () => {
  const d = Adjust.defaults();
  assert.equal(Adjust.isIdentity(d), true);
  const src = px(0, 1, 2, 3, 250, 128, 7, 0, 255, 255, 255, 255);
  const out = Adjust.apply(src, d);
  assert.deepEqual(Array.from(out), Array.from(src));
  assert.notEqual(out, src);
  const l = Adjust.luts(d);
  for (const ch of ['r', 'g', 'b']) assert.ok(l[ch].every((v, i) => v === i));
});

test('apply leaves its input alone and can write into a given array', () => {
  const src = px(10, 20, 30, 40, 50, 60, 70, 80);
  const copy = Array.from(src);
  const out = new Uint8ClampedArray(8);
  assert.equal(Adjust.apply(src, { brightness: 50, hue: 90 }, out), out);
  assert.deepEqual(Array.from(src), copy);
  assert.notDeepEqual(Array.from(out), copy);
});

test('alpha is never changed', () => {
  const s = { brightness: 80, contrast: -40, saturation: 60, hue: 120, red: 30, curves: { rgb: [{ x: 0, y: 255 }, { x: 255, y: 0 }] } };
  for (const a of [0, 1, 127, 255]) assert.equal(one(s, 200, 100, 50, a)[3], a);
});

test('brightness moves towards white or black without clipping the order', () => {
  assert.deepEqual(one({ brightness: 100 }, 0, 100, 255), [255, 255, 255, 255]);
  assert.deepEqual(one({ brightness: -100 }, 0, 100, 255), [0, 0, 0, 255]);
  assert.deepEqual(one({ brightness: 50 }, 0, 100, 255), [128, 178, 255, 255]);
  assert.deepEqual(one({ brightness: -50 }, 0, 100, 255), [0, 50, 128, 255]);
  for (const b of [-100, -30, 0, 30, 100]) assert.ok(rising(Adjust.toneLut(b, 0)), 'brightness ' + b);
});

test('contrast turns around the middle grey', () => {
  const up = Adjust.toneLut(0, 50);
  const down = Adjust.toneLut(0, -50);
  assert.ok(Math.abs(up[128] - 128) <= 1);
  assert.ok(Math.abs(down[128] - 128) <= 1);
  assert.ok(up[64] < 64 && up[192] > 192);
  assert.ok(down[64] > 64 && down[192] < 192);
  const flat = Adjust.toneLut(0, -100);
  assert.ok(flat[255] - flat[0] <= 2, 'no contrast left');
  const hard = Adjust.toneLut(0, 100);
  assert.equal(hard[100], 0);
  assert.equal(hard[160], 255);
  for (const c of [-100, -50, 0, 50, 100]) assert.ok(rising(Adjust.toneLut(0, c)), 'contrast ' + c);
});

test('colour balance lifts the middle of one channel and keeps black and white', () => {
  const warm = Adjust.luts({ red: 50 });
  assert.equal(warm.r[0], 0);
  assert.equal(warm.r[255], 255);
  assert.ok(warm.r[128] > 128);
  assert.ok(warm.g.every((v, i) => v === i));
  assert.ok(warm.b.every((v, i) => v === i));
  assert.ok(Adjust.luts({ blue: -50 }).b[128] < 128);
  assert.ok(Adjust.luts({ green: 100 }).g[64] > 64);
});

test('saturation: none is grey, and a grey stays grey', () => {
  const [r, g, b] = one({ saturation: -100 }, 200, 100, 50);
  assert.equal(r, g);
  assert.equal(g, b);
  assert.equal(r, 125);
  assert.deepEqual(one({ saturation: 100, hue: 77 }, 90, 90, 90), [90, 90, 90, 255]);
  const strong = one({ saturation: 100 }, 150, 100, 100);
  assert.ok(strong[0] > 150 && strong[1] < 100);
});

test('hue turns the colours round', () => {
  assert.deepEqual(one({ hue: 120 }, 255, 0, 0), [0, 255, 0, 255]);
  assert.deepEqual(one({ hue: -120 }, 255, 0, 0), [0, 0, 255, 255]);
  assert.deepEqual(one({ hue: 180 }, 255, 0, 0), [0, 255, 255, 255]);
  assert.deepEqual(one({ hue: 180 }, 0, 0, 0), [0, 0, 0, 255]);
  assert.deepEqual(one({ hue: 180 }, 255, 255, 255), [255, 255, 255, 255]);
});

test('a curve goes through its points and never turns back between them', () => {
  const points = [{ x: 0, y: 0 }, { x: 64, y: 100 }, { x: 128, y: 120 }, { x: 200, y: 240 }, { x: 255, y: 255 }];
  const lut = Adjust.curveLut(points);
  for (const p of points) assert.equal(lut[p.x], p.y);
  assert.ok(rising(lut));
  const bump = Adjust.curveLut([{ x: 0, y: 0 }, { x: 100, y: 200 }, { x: 150, y: 50 }, { x: 255, y: 255 }]);
  assert.ok(bump.slice(100, 151).every((v) => v <= 200 && v >= 50), 'no overshoot between a peak and a dip');
});

test('a curve is flat outside its first and last point', () => {
  const lut = Adjust.curveLut([{ x: 50, y: 20 }, { x: 200, y: 230 }]);
  assert.equal(lut[0], 20);
  assert.equal(lut[50], 20);
  assert.equal(lut[125], 125);
  assert.equal(lut[200], 230);
  assert.equal(lut[255], 230);
});

test('curves: one for all channels, and one per channel on top', () => {
  const invert = [{ x: 0, y: 255 }, { x: 255, y: 0 }];
  assert.deepEqual(one({ curves: { rgb: invert } }, 10, 100, 250), [245, 155, 5, 255]);
  assert.deepEqual(one({ curves: { g: invert } }, 10, 100, 250), [10, 155, 250, 255]);
  assert.deepEqual(one({ curves: { rgb: invert, r: invert } }, 10, 100, 250), [10, 155, 5, 255]);
  assert.equal(Adjust.isIdentity({ curves: { b: invert } }), false);
});

test('a straight line with extra points on it still changes nothing', () => {
  const straight = [{ x: 0, y: 0 }, { x: 60, y: 60 }, { x: 200, y: 200 }, { x: 255, y: 255 }];
  assert.equal(Adjust.isIdentityCurve(straight), true);
  assert.equal(Adjust.isIdentity({ curves: { rgb: straight, g: straight } }), true);
  assert.equal(Adjust.isIdentityCurve([{ x: 0, y: 0 }, { x: 60, y: 61 }, { x: 255, y: 255 }]), false);
  assert.equal(Adjust.isIdentityCurve([{ x: 1, y: 0 }, { x: 255, y: 255 }]), false);
  assert.equal(Adjust.isIdentityCurve('nonsense'), true);
});

test('cleanCurve makes any list usable', () => {
  const line = Adjust.identityCurve();
  for (const bad of [null, undefined, 'abc', 42, {}, [], [{ x: 5, y: 5 }], [null, 7, 'x'], [{ x: NaN, y: 1 }, { x: 2, y: Infinity }]]) {
    assert.deepEqual(Adjust.cleanCurve(bad), line);
  }
  assert.deepEqual(Adjust.cleanCurve([{ x: 300, y: -20 }, { x: -5, y: 999 }]), [{ x: 0, y: 255 }, { x: 255, y: 0 }]);
  assert.deepEqual(Adjust.cleanCurve([{ x: 200, y: 1 }, { x: 10.4, y: 2.6 }, { x: 200, y: 9 }]), [{ x: 10, y: 3 }, { x: 200, y: 9 }]);
  const many = Array.from({ length: 5000 }, (_, i) => ({ x: i % 256, y: i % 256 }));
  assert.ok(Adjust.cleanCurve(many).length <= Adjust.MAX_POINTS);
  assert.equal(Adjust.curveLut(many).length, 256);
});

test('clean makes any settings usable', () => {
  const d = Adjust.defaults();
  for (const bad of [null, undefined, 'x', 3, [], { brightness: 'abc', hue: NaN, curves: 7 }, { curves: { rgb: 'no', r: null } }]) {
    assert.deepEqual(Adjust.clean(bad), d);
  }
  const s = Adjust.clean({ brightness: 1e9, contrast: -1e9, saturation: 12.6, hue: 720, red: '40', green: Infinity, extra: 1, __proto__: { blue: 5 } });
  assert.deepEqual([s.brightness, s.contrast, s.saturation, s.hue, s.red, s.green], [100, -100, 13, 180, 40, 0]);
  assert.equal('extra' in s, false);
  assert.equal(Adjust.isIdentity({ brightness: 0.2 }), true);
  assert.equal(Adjust.isIdentity({ brightness: 1 }), false);
});

test('apply copes with odd lengths and odd settings', () => {
  assert.equal(Adjust.apply(px(), { hue: 10 }).length, 0);
  const odd = Adjust.apply(px(1, 2, 3, 4, 5, 6), { brightness: 100 });
  assert.deepEqual(Array.from(odd), [255, 255, 255, 4, 0, 0]);
  assert.deepEqual(one('nonsense', 1, 2, 3), [1, 2, 3, 255]);
});

test('every extreme setting gives values inside 0..255 for every colour tried', () => {
  const ends = [-1, 0, 1];
  for (const b of ends) for (const c of ends) for (const s of ends) for (const h of ends) {
    const settings = { brightness: b * 100, contrast: c * 100, saturation: s * 100, hue: h * 180, red: b * 100, blue: c * 100 };
    for (const [r, g, bl] of [[0, 0, 0], [255, 255, 255], [255, 0, 0], [1, 2, 3], [128, 127, 129], [254, 255, 0]]) {
      for (const v of one(settings, r, g, bl)) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255);
    }
  }
});

test('curve editor: hit, add, move and remove', () => {
  const line = Object.freeze(Adjust.identityCurve().map(Object.freeze));
  assert.equal(Adjust.hitPoint(line, 3, 4, 10, 10), 0);
  assert.equal(Adjust.hitPoint(line, 250, 250, 10, 10), 1);
  assert.equal(Adjust.hitPoint(line, 100, 100, 10, 10), -1);
  assert.equal(Adjust.hitPoint([{ x: 100, y: 100 }, { x: 104, y: 100 }], 103, 100, 10, 10), 1);

  const added = Adjust.addPoint(line, 100.4, 150.6);
  assert.deepEqual(added, { points: [{ x: 0, y: 0 }, { x: 100, y: 151 }, { x: 255, y: 255 }], index: 1 });
  assert.equal(line.length, 2);
  assert.deepEqual(Adjust.addPoint(added.points, 100, 9), { points: [{ x: 0, y: 0 }, { x: 100, y: 9 }, { x: 255, y: 255 }], index: 1 });
  assert.deepEqual(Adjust.addPoint(line, -50, 999).points, [{ x: 0, y: 255 }, { x: 255, y: 255 }]);

  const moved = Adjust.movePoint(added.points, 1, 500, -3);
  assert.deepEqual(moved[1], { x: 254, y: 0 }, 'stops one before its neighbour');
  assert.deepEqual(Adjust.movePoint(added.points, 1, -9, 300)[1], { x: 1, y: 255 });
  assert.deepEqual(Adjust.movePoint(added.points, 0, 80, 40)[0], { x: 80, y: 40 });
  assert.deepEqual(Adjust.movePoint(added.points, 2, 0, 40)[2], { x: 101, y: 40 });
  assert.equal(Adjust.movePoint(added.points, 7, 1, 1), added.points);
  assert.deepEqual(Adjust.movePoint(added.points, 1, 'x', NaN)[1], { x: 1, y: 0 });

  assert.deepEqual(Adjust.removePoint(added.points, 1), [{ x: 0, y: 0 }, { x: 255, y: 255 }]);
  assert.equal(Adjust.removePoint(line, 0), line, 'a curve keeps two points');
  assert.equal(Adjust.removePoint(added.points, 9), added.points);
});

test('a full curve takes no more points', () => {
  let points = Adjust.identityCurve();
  for (let i = 1; i < Adjust.MAX_POINTS - 1; i++) points = Adjust.addPoint(points, i * 10, i * 10).points;
  assert.equal(points.length, Adjust.MAX_POINTS);
  const full = Adjust.addPoint(points, 201, 5);
  assert.equal(full.index, -1);
  assert.equal(full.points, points);
  assert.equal(Adjust.addPoint(points, 10, 77).index, 1, 'an x that is taken can still be moved');
});

test('invert: each colour turned into its opposite, the see-through left alone', () => {
  const src = px(0, 0, 0, 255, 255, 128, 10, 40, 200, 100, 50, 0);
  assert.deepEqual(Array.from(Adjust.invert(src, new Uint8ClampedArray(12))), [255, 255, 255, 255, 0, 127, 245, 40, 55, 155, 205, 0]);
  assert.deepEqual(Array.from(src), [0, 0, 0, 255, 255, 128, 10, 40, 200, 100, 50, 0], 'the input is left alone');
  const twice = Adjust.invert(Adjust.invert(src, new Uint8ClampedArray(12)), new Uint8ClampedArray(12));
  assert.deepEqual(Array.from(twice), Array.from(src), 'twice is the picture again');
});

test('fillArea: the Bucket\'s area becomes the colour, solid; the rest is left', () => {
  const src = px(1, 2, 3, 40, 9, 9, 9, 0, 7, 7, 7, 255);
  const out = Adjust.fillArea(src, new Uint8ClampedArray(12), Uint8Array.from([1, 1, 0]), '#ff8000');
  assert.deepEqual(Array.from(out), [255, 128, 0, 255, 255, 128, 0, 255, 7, 7, 7, 255]);
  assert.throws(() => Adjust.fillArea(src, new Uint8ClampedArray(12), Uint8Array.from([1, 1, 0]), 'orange'), /not a colour/);
});

test('fill: the colour everywhere; with keepShape each pixel keeps how see-through it was', () => {
  const src = px(0, 0, 0, 255, 0, 0, 0, 128, 9, 9, 9, 0);
  assert.deepEqual(Array.from(Adjust.fill(src, new Uint8ClampedArray(12), '#ffffff', true)), [255, 255, 255, 255, 255, 255, 255, 128, 255, 255, 255, 0]);
  assert.deepEqual(Array.from(Adjust.fill(src, new Uint8ClampedArray(12), '#C81E1E', false)), [200, 30, 30, 255, 200, 30, 30, 255, 200, 30, 30, 255]);
  assert.throws(() => Adjust.fill(src, new Uint8ClampedArray(12), 'red', true), /not a colour/);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Geom = require('../src/geom.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

test('rectFromPoints covers whole pixels in either drag direction', () => {
  assert.deepEqual(Geom.rectFromPoints({ x: 10.2, y: 20.7 }, { x: 30.1, y: 40.5 }, 100, 100), { x: 10, y: 20, width: 21, height: 21 });
  assert.deepEqual(Geom.rectFromPoints({ x: 30.1, y: 40.5 }, { x: 10.2, y: 20.7 }, 100, 100), { x: 10, y: 20, width: 21, height: 21 });
});

test('rectFromPoints stays inside the image', () => {
  assert.deepEqual(Geom.rectFromPoints({ x: -50, y: -50 }, { x: 500, y: 20 }, 100, 80), { x: 0, y: 0, width: 100, height: 20 });
  assert.equal(Geom.rectFromPoints({ x: -50, y: -50 }, { x: -10, y: 20 }, 100, 80), null);
  assert.equal(Geom.rectFromPoints({ x: 5, y: 5 }, { x: 5, y: 5 }, 100, 80), null);
  assert.equal(Geom.rectFromPoints({ x: NaN, y: 5 }, { x: 50, y: 50 }, 100, 80), null);
});

test('clampRect: the corner wins, the size gives way', () => {
  assert.deepEqual(Geom.clampRect({ x: 90, y: 10, width: 50, height: 20 }, 100, 80), { x: 90, y: 10, width: 10, height: 20 });
  assert.deepEqual(Geom.clampRect({ x: -5, y: 999, width: 0, height: -4 }, 100, 80), { x: 0, y: 79, width: 1, height: 1 });
  assert.deepEqual(Geom.clampRect({ x: 'a', y: null, width: Infinity, height: undefined }, 100, 80), { x: 0, y: 0, width: 100, height: 1 });
  assert.deepEqual(Geom.clampRect({ x: 1.4, y: 1.6, width: 1e12, height: 3.5 }, 100, 80), { x: 1, y: 2, width: 99, height: 4 });
});

test('fitSize keeps the proportions', () => {
  assert.deepEqual(Geom.fitSize(1024, 768, 'width', 512, 8192), { width: 512, height: 384 });
  assert.deepEqual(Geom.fitSize(1024, 768, 'height', 384, 8192), { width: 512, height: 384 });
  assert.deepEqual(Geom.fitSize(1000, 1, 'width', 10, 8192), { width: 10, height: 1 });
  assert.deepEqual(Geom.fitSize(100, 100, 'width', 1e9, 8192), { width: 8192, height: 8192 });
  assert.deepEqual(Geom.fitSize(100, 100, 'width', 'x', 8192), { width: 1, height: 1 });
});

test('expand grows the canvas and says where the picture lands', () => {
  assert.deepEqual(Geom.expand(100, 80, { left: 10, top: 20, right: 30, bottom: 40 }, 8192), { width: 140, height: 140, dx: 10, dy: 20 });
  assert.deepEqual(Geom.expand(100, 80, {}, 8192), { width: 100, height: 80, dx: 0, dy: 0 });
  assert.deepEqual(Geom.expand(100, 80, null, 8192), { width: 100, height: 80, dx: 0, dy: 0 });
  assert.deepEqual(Geom.expand(100, 80, { left: -5, top: 'x', right: NaN, bottom: 1.6 }, 8192), { width: 100, height: 82, dx: 0, dy: 0 });
  assert.equal(Geom.expand(100, 80, { left: 8100 }, 8192), null);
  assert.equal(Geom.expand(100, 80, { bottom: Infinity }, 8192), null);
});

test('outpainting selects the new canvas, and the overlap into the picture only on the sides that grew', () => {
  const pts = (ring) => ring.map((p) => p.x + ',' + p.y).join(' ');
  const plan = Geom.expand(100, 80, { right: 50, bottom: 20 }, 8192);
  const rings = Geom.outpaintRings({ width: 100, height: 80 }, plan, 16);
  assert.deepEqual(rings.map(pts), ['0,0 150,0 150,100 0,100', '0,0 84,0 84,64 0,64']);
  const all = Geom.outpaintRings({ width: 100, height: 80 }, Geom.expand(100, 80, { left: 10, top: 10, right: 10, bottom: 10 }, 8192), 16);
  assert.equal(pts(all[1]), '26,26 94,26 94,74 26,74');
  assert.equal(Geom.outpaintRings({ width: 20, height: 20 }, Geom.expand(20, 20, { left: 5, right: 5 }, 8192), 16).length, 1, 'smaller than the overlap: all of it');
  assert.equal(Geom.outpaintRings({ width: 100, height: 80 }, Geom.expand(100, 80, {}, 8192), 16), null);
});

test('fitView centres the image and never enlarges it', () => {
  assert.deepEqual(Geom.fitView(1000, 500, 500, 500, 0), { zoom: 0.5, x: 0, y: 125 });
  assert.deepEqual(Geom.fitView(100, 100, 500, 300, 0), { zoom: 1, x: 200, y: 100 });
  const tiny = Geom.fitView(1000, 1000, 0, 0, 10);
  assert.equal(tiny.zoom, Geom.MIN_ZOOM);
});

test('zoomAt keeps the point under the pointer still', () => {
  const view = { zoom: 1, x: 40, y: 60 };
  const before = Geom.toImage(view, 300, 200);
  const zoomed = Geom.zoomAt(view, 2.5, 300, 200);
  const after = Geom.toImage(zoomed, 300, 200);
  assert.equal(zoomed.zoom, 2.5);
  near(after.x, before.x);
  near(after.y, before.y);
});

test('zoom stays inside its limits', () => {
  const view = { zoom: 1, x: 0, y: 0 };
  assert.equal(Geom.zoomAt(view, 1e9, 0, 0).zoom, Geom.MAX_ZOOM);
  assert.equal(Geom.zoomAt(view, 1e-9, 0, 0).zoom, Geom.MIN_ZOOM);
  assert.equal(Geom.zoomTo(view, 4, 10, 10).zoom, 4);
  assert.equal(Geom.clampZoom('x'), 1);
});

test('stamps are evenly spaced along the way', () => {
  const out = Geom.stamps({ x: 0, y: 0 }, { x: 10, y: 0 }, 4, 0);
  assert.deepEqual(out.points, [{ x: 4, y: 0 }, { x: 8, y: 0 }]);
  near(out.carry, 2);
});

test('stamps carry the distance over to the next segment', () => {
  const first = Geom.stamps({ x: 0, y: 0 }, { x: 3, y: 0 }, 4, 0);
  assert.deepEqual(first.points, []);
  near(first.carry, 3);
  const second = Geom.stamps({ x: 3, y: 0 }, { x: 3, y: 6 }, 4, first.carry);
  assert.deepEqual(second.points, [{ x: 3, y: 1 }, { x: 3, y: 5 }]);
  near(second.carry, 1);
});

test('stamps cope with bad input without looping forever', () => {
  const a = { x: 0, y: 0 };
  assert.deepEqual(Geom.stamps(a, a, 4, 1), { points: [], carry: 1 });
  assert.deepEqual(Geom.stamps(a, { x: 10, y: 0 }, 0, 0).points, []);
  assert.deepEqual(Geom.stamps(a, { x: 10, y: 0 }, -1, 0).points, []);
  assert.deepEqual(Geom.stamps(a, { x: 10, y: 0 }, NaN, 0).points, []);
  assert.deepEqual(Geom.stamps(a, { x: NaN, y: 0 }, 1, 0).points, []);
  assert.deepEqual(Geom.stamps(a, { x: Infinity, y: 0 }, 1, 0).points, []);
  assert.ok(Geom.stamps(a, { x: 1e9, y: 0 }, 0.001, 0).points.length <= 20000);
  assert.equal(Geom.stamps(a, { x: 10, y: 0 }, 4, NaN).points.length, 2);
  assert.equal(Geom.stamps(a, { x: 10, y: 0 }, 4, 100).points.length, 3);
});

test('functions leave their input alone', () => {
  const view = Object.freeze({ zoom: 1, x: 1, y: 2 });
  const p = Object.freeze({ x: 1, y: 2 });
  const rect = Object.freeze({ x: 1, y: 2, width: 3, height: 4 });
  Geom.zoomAt(view, 2, 0, 0);
  Geom.stamps(p, p, 1, 0);
  Geom.rectFromPoints(p, p, 10, 10);
  Geom.clampRect(rect, 10, 10);
  Geom.expand(10, 10, Object.freeze({ left: 1 }), 100);
});

test('dabBox: the whole pixels the dabs touch, and the stroke\'s box grown by them', () => {
  assert.deepEqual(Geom.dabBox([{ x: 10.5, y: 20.25 }], 3, 100, 100, null), { part: { x0: 7, y0: 17, x1: 14, y1: 24 }, box: { x0: 7, y0: 17, x1: 14, y1: 24 } });
  assert.deepEqual(Geom.dabBox([{ x: 1, y: 1 }, { x: 98, y: 50 }], 4, 100, 60, null), { part: { x0: 0, y0: 0, x1: 100, y1: 54 }, box: { x0: 0, y0: 0, x1: 100, y1: 54 } });
  const box = { x0: 50, y0: 50, x1: 60, y1: 60 };
  assert.deepEqual(Geom.dabBox([{ x: 20, y: 70 }], 2, 100, 100, box), { part: { x0: 18, y0: 68, x1: 22, y1: 72 }, box: { x0: 18, y0: 50, x1: 60, y1: 72 } });
  assert.deepEqual(box, { x0: 50, y0: 50, x1: 60, y1: 60 }, 'the box so far is left alone');
  assert.deepEqual(Geom.dabBox([{ x: -10, y: 5 }], 3, 100, 100, box), { part: null, box }, 'outside the image: nothing new');
  assert.deepEqual(Geom.dabBox([{ x: 5, y: 105 }], 3, 100, 100, null), { part: null, box: null });
  assert.deepEqual(Geom.dabBox([{ x: 0, y: 0 }], 0.5, 10, 10, null).part, { x0: 0, y0: 0, x1: 1, y1: 1 });
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const View = require('../src/view.js');

// A sound of 10 000 samples in a wave 100 pixels wide.
const N = 10000;
const W = 100;
const v = (start, spp) => ({ start, spp });
// Rounded to a billionth, so that floating point dust does not count.
const near = (view) => ({ start: Math.round(view.start * 1e9) / 1e9, spp: Math.round(view.spp * 1e9) / 1e9 });

test('clamp keeps the view inside the sound', () => {
  assert.deepEqual(View.clamp(v(50, 0.001), N, W), v(50, 0.02), 'not closer than fifty pixels a sample');
  assert.deepEqual(View.clamp(v(0, 500), N, W), v(0, 100), 'not further out than the whole sound');
  assert.deepEqual(View.clamp(v(9990, 1), N, W), v(9900, 1), 'not past the end');
  assert.deepEqual(View.clamp(v(-5, 1), N, W), v(0, 1), 'not before the start');
  assert.deepEqual(View.clamp(v(3, 5), 1, W), v(0, 0.02), 'a sound of one sample');
});

test('fit shows the whole sound', () => {
  assert.deepEqual(View.fit(N, W), v(0, 100));
  assert.deepEqual(View.fit(N, 400), v(0, 25));
});

test('around fills the view with a part and a twentieth of room on each side', () => {
  assert.deepEqual(View.around(1000, 2000, N, W), v(950, 11));
  assert.deepEqual(near(View.around(500, 505, N, W)), v(499.2, 0.176), 'a part shorter than 16 samples counts as 16');
  assert.deepEqual(View.around(0, N, N, W), v(0, 100), 'the room is cut at the ends');
});

test('reveal scrolls only when the sample is out of view, and then puts it in the middle', () => {
  const view = v(1000, 10);
  assert.equal(View.reveal(view, 1500, N, W), view);
  assert.equal(View.reveal(view, 1000, N, W), view, 'the left edge is in view');
  assert.equal(View.reveal(view, 2000, N, W), view, 'the right edge is in view');
  assert.deepEqual(View.reveal(view, 3000, N, W), v(2500, 10));
  assert.deepEqual(View.reveal(view, 999, N, W), v(499, 10));
  assert.deepEqual(View.reveal(view, 50, N, W), v(0, 10));
});

test('showsAll: from the start and as far out as the whole sound, give or take a thousandth', () => {
  assert.equal(View.showsAll(v(0, 100), N, W), true);
  assert.equal(View.showsAll(v(0, 99.95), N, W), true);
  assert.equal(View.showsAll(v(0, 99.8), N, W), false);
  assert.equal(View.showsAll(v(1, 100), N, W), false);
});

test('afterChange keeps showing all of a sound that grew, and leaves a zoomed view as it was', () => {
  assert.deepEqual(View.afterChange(v(0, 100), true, 20000, W), v(0, 200));
  assert.deepEqual(View.afterChange(v(0, 100), false, 20000, W), v(0, 100));
  assert.deepEqual(View.afterChange(v(1000, 10), false, 5000, W), v(1000, 10));
  assert.deepEqual(View.afterChange(v(4000, 10), false, 4500, W), v(3500, 10), 'a sound that got shorter');
});

test('zoomAt keeps the sample under the pixel where it was', () => {
  assert.deepEqual(View.zoomAt(v(1000, 10), 50, 0.5, N, W), v(1250, 5));
  assert.deepEqual(View.zoomAt(v(1000, 10), 0, 2, N, W), v(1000, 20));
  assert.deepEqual(View.zoomAt(v(1000, 10), 50, 100, N, W), v(0, 100), 'not further out than the whole sound');
});

test('+ and - zoom a step of 1.25 around the cursor, or the middle when it is out of view', () => {
  assert.equal(View.ZOOM_STEP, 1.25);
  assert.deepEqual(View.zoomStep(v(1000, 10), 1, 1200, N, W), v(1040, 8), 'the cursor stays at pixel 20');
  assert.deepEqual(View.zoomStep(v(1000, 10), -1, 1200, N, W), v(950, 12.5));
  assert.deepEqual(View.zoomStep(v(1000, 10), 1, 9000, N, W), v(1100, 8), 'out of view: around pixel 50');
  assert.deepEqual(View.zoomStep(v(1000, 10), 1, 500, N, W), v(1100, 8), 'out of view to the left');
  assert.deepEqual(View.zoomStep(v(1000, 10), 1, 2000, N, W), v(1200, 8), 'the right edge is in view');
  assert.deepEqual(View.zoomStep(v(0, 0.02), 1, 0, N, W), v(0, 0.02), 'no closer than the closest');
});

test('the wheel zooms by 1.0015 to the power of deltaY around the pointer', () => {
  assert.deepEqual(View.wheelZoom(v(1000, 10), 50, 0, N, W), v(1000, 10));
  const out = View.wheelZoom(v(1000, 10), 50, 100, N, W);
  assert.equal(Math.round(out.spp * 1e9) / 1e9, Math.round(10 * Math.pow(1.0015, 100) * 1e9) / 1e9);
  assert.equal(Math.round((out.start + 50 * out.spp) * 1e6) / 1e6, 1500, 'the sample under the pointer stays');
});

test('pan scrolls by pixels of the view, within the sound', () => {
  assert.deepEqual(View.pan(v(1000, 10), 30, N, W), v(1300, 10));
  assert.deepEqual(View.pan(v(1000, 10), -200, N, W), v(0, 10));
  assert.deepEqual(View.pan(v(1000, 10), 5000, N, W), v(9000, 10));
});

test('pixels and samples', () => {
  assert.equal(View.xOf(v(1000, 10), 1500), 50);
  assert.equal(View.xOf(v(1000, 10), 900), -10);
  assert.equal(View.sampleAt(v(1000, 10), 50.04, N), 1500);
  assert.equal(View.sampleAt(v(1000, 10), 50.06, N), 1501);
  assert.equal(View.sampleAt(v(1000, 10), -500, N), 0);
  assert.equal(View.sampleAt(v(1000, 10), 5000, N), N);
});

test('an arrow steps eight pixels of the view, one with Ctrl, never less than a sample', () => {
  assert.equal(View.arrowStep(10, false), 80);
  assert.equal(View.arrowStep(10, true), 10);
  assert.equal(View.arrowStep(2.7, false), 22);
  assert.equal(View.arrowStep(2.7, true), 3);
  assert.equal(View.arrowStep(0.02, false), 1);
  assert.equal(View.arrowStep(0.1, true), 1);
});

test('the scrollbar is as long as the sound, at most 2000 views', () => {
  assert.deepEqual(View.scrollbar(v(0, 100), N, W), { content: 100, left: 0 });
  assert.deepEqual(View.scrollbar(v(4500, 10), N, W), { content: 1000, left: 450 });
  assert.deepEqual(View.scrollbar(v(9000, 10), N, W), { content: 1000, left: 900 });
  assert.deepEqual(View.scrollbar(v(0, 0.02), N, W), { content: 200000, left: 0 });
  assert.deepEqual(View.scrollbar(v(0, 1), 0, W), { content: 100, left: 0 }, 'no sound');
});

test('the scrollbar dragged gives the view back', () => {
  assert.deepEqual(View.fromScroll(v(0, 10), 450, 900, N, W), v(4500, 10));
  assert.deepEqual(View.fromScroll(v(0, 10), 900, 900, N, W), v(9000, 10));
  assert.equal(View.fromScroll(v(0, 10), 0, 0, N, W), null, 'nothing to scroll');
  assert.equal(View.fromScroll(v(0, 100), 10, 900, N, W), null, 'the whole sound is in view');
});

test('the ruler takes the shortest step that leaves 80 pixels between the marks', () => {
  assert.deepEqual(View.ruler(v(0, 1), 1000, 250), {
    step: 0.1,
    marks: [{ x: 0, text: '0.0 s' }, { x: 100, text: '0.1 s' }, { x: 200, text: '0.2 s' }],
  });
  const later = View.ruler(v(150, 1), 1000, 250);
  assert.deepEqual(later.marks.map((m) => [Math.round(m.x * 1e6) / 1e6, m.text]), [[50, '0.2 s'], [150, '0.3 s'], [250, '0.4 s']],
    'the first mark is the first whole step in view; one right at the edge is drawn');
  assert.equal(View.ruler(v(0, 1000), 1000, 250).step, 120);
  assert.equal(View.ruler(v(0, 79), 1000, 250).step, 10, '0.079 s a pixel: 5 s would be 63 pixels, 10 s is 127');
  assert.equal(View.ruler(v(0, 80), 1000, 250).step, 10);
  assert.equal(View.ruler(v(0, 62.5), 1000, 250).step, 5, '5 s is exactly 80 pixels');
});

test('the ruler: decimals follow the step, and the longest step is ten minutes', () => {
  const close = View.ruler(v(0, 0.02), 48000, 3000);
  assert.equal(close.step, 0.001);
  assert.deepEqual(close.marks.map((m) => m.text), ['0.000 s', '0.001 s'], 'a mark every 2400 pixels');
  assert.deepEqual(View.ruler(v(0, 0.1), 1000, 100).marks.map((m) => m.text), ['0.00 s', '0.01 s']);
  assert.deepEqual(View.ruler(v(0, 10), 1000, 100).marks.map((m) => m.text), ['0 s', '1 s']);
  const far = View.ruler(v(0, 100000), 1000, 20);
  assert.equal(far.step, 600);
  assert.deepEqual(far.marks.map((m) => m.text), ['0 s', '600 s', '1200 s', '1800 s']);
});

test('the ruler gives no marks for a view it cannot measure', () => {
  assert.deepEqual(View.ruler(v(0, 0), 1000, 100).marks, []);
  assert.deepEqual(View.ruler(v(0, 1), 0, 100).marks, []);
});

test('view functions do not change their input', () => {
  const view = Object.freeze(v(1000, 10));
  View.clamp(view, N, W);
  View.reveal(view, 5000, N, W);
  View.zoomAt(view, 50, 2, N, W);
  View.zoomStep(view, 1, 1500, N, W);
  View.pan(view, 10, N, W);
  View.afterChange(view, true, N, W);
  assert.deepEqual(view, v(1000, 10));
});

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Crop = require('../src/crop.js');

test('typed reads the four crop boxes, and an empty or non-numeric box is no crop', () => {
  assert.deepStrictEqual(Crop.typed('120', '40', '240', '240'), { x: 120, y: 40, w: 240, h: 240 });
  assert.deepStrictEqual(Crop.typed(' 10 ', '0', '1e2', '50.5'), { x: 10, y: 0, w: 100, h: 50.5 }, 'fit rounds it later');
  assert.deepStrictEqual(Crop.typed('-4', '0', '2', '2'), { x: -4, y: 0, w: 2, h: 2 }, 'fit keeps it inside later');
  for (const boxes of [['', '0', '2', '2'], ['0', ' ', '2', '2'], ['0', '0', 'wide', '2'], ['0', '0', '2', 'Infinity'], ['0', '0', '2', null]]) {
    assert.strictEqual(Crop.typed(...boxes), null, JSON.stringify(boxes));
  }
});

test('fit keeps a crop that is inside the picture', () => {
  assert.deepStrictEqual(Crop.fit({ x: 100, y: 50, w: 200, h: 120 }, 480, 480), { x: 100, y: 50, w: 200, h: 120 });
});

test('fit makes the sides even and whole', () => {
  assert.deepStrictEqual(Crop.fit({ x: 10.4, y: 20.6, w: 101, h: 99.7 }, 480, 480), { x: 10, y: 21, w: 100, h: 100 });
});

test('fit pulls a crop that sticks out back inside the picture', () => {
  assert.deepStrictEqual(Crop.fit({ x: 400, y: 400, w: 200, h: 200 }, 480, 480), { x: 400, y: 400, w: 80, h: 80 });
  assert.deepStrictEqual(Crop.fit({ x: -50, y: -50, w: 100, h: 100 }, 480, 480), { x: 0, y: 0, w: 100, h: 100 });
  assert.deepStrictEqual(Crop.fit({ x: 9999, y: 9999, w: 10, h: 10 }, 480, 270), { x: 478, y: 268, w: 2, h: 2 });
});

test('fit never gives a side under two pixels', () => {
  assert.deepStrictEqual(Crop.fit({ x: 10, y: 10, w: 0, h: -5 }, 480, 480), { x: 10, y: 10, w: 2, h: 2 });
  assert.deepStrictEqual(Crop.fit({ x: 10, y: 10, w: 1, h: 3 }, 480, 480), { x: 10, y: 10, w: 2, h: 2 });
});

test('a crop of the whole picture, or none, is no crop', () => {
  assert.strictEqual(Crop.fit(null, 480, 480), null);
  assert.strictEqual(Crop.fit({ x: 0, y: 0, w: 480, h: 480 }, 480, 480), null);
  assert.strictEqual(Crop.fit({ x: 0, y: 0, w: 9999, h: 9999 }, 480, 480), null);
  assert.strictEqual(Crop.fit({ x: 0, y: 0, w: 481, h: 271 }, 481, 271), null, 'an odd picture is whole at its even size');
  assert.strictEqual(Crop.fit({ x: 0, y: 0, w: 10, h: 10 }, 0, 0), null);
});

test('a crop made for a larger picture still fits a smaller one', () => {
  // The first clip was 1280 x 720; it was removed and the sequence is now 480 x 480.
  assert.deepStrictEqual(Crop.fit({ x: 600, y: 100, w: 400, h: 500 }, 480, 480), { x: 478, y: 100, w: 2, h: 380 });
});

test('between takes the two corners of a drag in any order', () => {
  const want = { x: 100, y: 50, w: 200, h: 120 };
  assert.deepStrictEqual(Crop.between(100, 50, 300, 170, 480, 480), want);
  assert.deepStrictEqual(Crop.between(300, 170, 100, 50, 480, 480), want);
  assert.deepStrictEqual(Crop.between(300, 50, 100, 170, 480, 480), want);
});

test('a drag that ends outside the picture stops at its edge', () => {
  assert.deepStrictEqual(Crop.between(400, 400, 900, 900, 480, 480), { x: 400, y: 400, w: 80, h: 80 });
  assert.deepStrictEqual(Crop.between(100, 100, -50, -50, 480, 480), { x: 0, y: 0, w: 100, h: 100 });
});

test('a drag too small to be meant is not a crop', () => {
  assert.strictEqual(Crop.between(100, 100, 103, 300, 480, 480), null);
  assert.strictEqual(Crop.between(100, 100, 300, 105, 480, 480), null);
  assert.strictEqual(Crop.between(100, 100, 100, 100, 480, 480), null);
});

test('size is the crop\'s, or the whole picture with even sides', () => {
  assert.deepStrictEqual(Crop.size({ x: 10, y: 10, w: 200, h: 120 }, 480, 480), { width: 200, height: 120 });
  assert.deepStrictEqual(Crop.size(null, 481, 271), { width: 480, height: 270 });
  assert.deepStrictEqual(Crop.size({ x: 400, y: 0, w: 500, h: 500 }, 480, 480), { width: 80, height: 480 });
});

test('without a crop a frame of the picture\'s size fills the box', () => {
  assert.deepStrictEqual(Crop.place(null, 480, 480, 480, 480, 0, 0, 240, 240), { x: 0, y: 0, w: 240, h: 240 });
  assert.deepStrictEqual(Crop.place(null, 480, 480, 480, 480, 100, 50, 480, 480), { x: 100, y: 50, w: 480, h: 480 });
});

test('with a crop the frame is drawn larger and shifted, so the crop fills the box', () => {
  // The right half of a 480 x 480 picture, shown in a 240 x 480 box at 10, 20.
  const at = Crop.place({ x: 240, y: 0, w: 240, h: 480 }, 480, 480, 480, 480, 10, 20, 240, 480);
  assert.deepStrictEqual(at, { x: 10 - 240, y: 20, w: 480, h: 480 });
  // The same crop in a thumbnail a quarter of the size.
  assert.deepStrictEqual(Crop.place({ x: 240, y: 0, w: 240, h: 480 }, 480, 480, 480, 480, 0, 0, 60, 120), { x: -60, y: 0, w: 120, h: 120 });
});

test('the pixel at the crop\'s corner lands on the box\'s corner', () => {
  const crop = { x: 100, y: 60, w: 200, h: 120 };
  const at = Crop.place(crop, 480, 270, 480, 270, 0, 0, 400, 240);
  // Picture pixel (100, 60) is at box (0, 0); picture pixel (300, 180) is at box (400, 240).
  const toBox = (px, py) => [at.x + (px / 480) * at.w, at.y + (py / 270) * at.h];
  assert.deepStrictEqual(toBox(100, 60).map(Math.round), [0, 0]);
  assert.deepStrictEqual(toBox(300, 180).map(Math.round), [400, 240]);
});

test('a clip of another size is fitted into the sequence\'s picture before the crop is taken', () => {
  // A 960 x 540 clip in a 480 x 480 sequence: scaled to 480 x 270, centred, 105 pixels down.
  assert.deepStrictEqual(Crop.place(null, 480, 480, 960, 540, 0, 0, 480, 480), { x: 0, y: 105, w: 480, h: 270 });
  // A tall 540 x 960 clip: scaled to 270 x 480, centred, 105 pixels in from the left.
  assert.deepStrictEqual(Crop.place(null, 480, 480, 540, 960, 0, 0, 480, 480), { x: 105, y: 0, w: 270, h: 480 });
  // Cropped to the middle band, 480 x 270 at y 105: the clip fills the box exactly.
  assert.deepStrictEqual(Crop.place({ x: 0, y: 105, w: 480, h: 270 }, 480, 480, 960, 540, 0, 0, 480, 270), { x: 0, y: 0, w: 480, h: 270 });
});

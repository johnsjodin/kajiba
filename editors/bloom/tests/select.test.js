'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Select = require('../src/select.js');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, (msg || '') + ' ' + a + ' is not ' + b);
const nearPoint = (p, x, y) => { near(p.x, x, 'x'); near(p.y, y, 'y'); };
const square = Object.freeze([{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }].map(Object.freeze));

test('rect: an outline of four corners, either drag direction, inside the image', () => {
  const want = [{ x: 10, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 70 }, { x: 10, y: 70 }];
  assert.deepEqual(Select.rect({ x: 10.2, y: 19.6 }, { x: 60.4, y: 70.3 }, 100, 80), want);
  assert.deepEqual(Select.rect({ x: 60.4, y: 70.3 }, { x: 10.2, y: 19.6 }, 100, 80), want);
  assert.deepEqual(Select.rect({ x: -50, y: -50 }, { x: 500, y: 500 }, 100, 80), Select.all(100, 80));
  assert.equal(Select.rect({ x: 5, y: 5 }, { x: 5.2, y: 40 }, 100, 80), null);
  assert.equal(Select.rect({ x: -9, y: 5 }, { x: -2, y: 40 }, 100, 80), null);
  assert.equal(Select.rect({ x: NaN, y: 5 }, { x: 20, y: 40 }, 100, 80), null);
});

test('area and bounds', () => {
  assert.equal(Select.area(square), 400);
  assert.equal(Select.area(square.slice().reverse()), 400);
  assert.equal(Select.area([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]), 50);
  assert.deepEqual(Select.bounds(square), { x: 10, y: 10, width: 20, height: 20 });
  assert.deepEqual(Select.centre(square), { x: 20, y: 20 });
});

test('lasso: cleans a freehand outline', () => {
  const drawn = [{ x: 10, y: 10 }, { x: 10.2, y: 10.1 }, { x: 50, y: 12 }, { x: 50, y: 12 }, { x: 45, y: 60 }, { x: -20, y: 500 }];
  assert.deepEqual(Select.lasso(drawn, 100, 80), [{ x: 10, y: 10 }, { x: 50, y: 12 }, { x: 45, y: 60 }, { x: 0, y: 80 }]);
});

test('lasso: refuses what encloses nothing or is no outline', () => {
  for (const bad of [null, undefined, 'abc', 7, {}, [], [{ x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: 9, y: 9 }],
    [{ x: 1, y: 1 }, { x: 5, y: 5 }, { x: 9, y: 9 }], [null, 'x', { x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: 1 }],
    [{ x: 1, y: 1 }, { x: 1.2, y: 1 }, { x: 1, y: 1.3 }]]) {
    assert.equal(Select.lasso(bad, 100, 80), null);
  }
});

test('lasso: a very long outline is thinned, not refused', () => {
  const many = [];
  for (let i = 0; i < 50000; i++) {
    const a = (i / 50000) * Math.PI * 2;
    many.push({ x: 500 + 400 * Math.cos(a), y: 500 + 400 * Math.sin(a) });
  }
  const out = Select.lasso(many, 1000, 1000);
  assert.ok(out.length <= Select.MAX_POINTS && out.length > 500);
  assert.ok(Math.abs(Select.area(out) - Math.PI * 160000) < 2000);
  assert.equal(many.length, 50000);
});

test('cleanTransform makes anything usable', () => {
  const id = { angle: 0, scale: 1, dx: 0, dy: 0 };
  for (const bad of [null, undefined, 'x', 5, [], {}, { angle: 'abc', scale: NaN, dx: null, dy: '' }, { scale: Infinity }]) {
    assert.deepEqual(Select.cleanTransform(bad), id);
    assert.equal(Select.isIdentity(bad), true);
  }
  assert.deepEqual(Select.cleanTransform({ angle: 365.04, scale: 99, dx: 1e9, dy: -12.6 }), { angle: 5, scale: 10, dx: 20000, dy: -13 });
  assert.equal(Select.cleanTransform({ angle: 190 }).angle, -170);
  assert.equal(Select.cleanTransform({ angle: -180 }).angle, 180);
  assert.equal(Select.cleanTransform({ angle: 720 }).angle, 0);
  assert.equal(Select.cleanTransform({ scale: 0 }).scale, Select.MIN_SCALE);
  assert.equal(Select.cleanTransform({ scale: -3 }).scale, Select.MIN_SCALE);
  assert.equal(Select.isIdentity({ angle: 0.04 }), true);
  assert.equal(Select.isIdentity({ angle: 0.5 }), false);
  assert.equal(Select.isIdentity({ dx: 1 }), false);
});

test('matrix: turning and scaling keep the centre still, a shift moves it', () => {
  nearPoint(Select.applyMatrix(Select.matrix({ angle: 37, scale: 1.7 }, 20, 20), { x: 20, y: 20 }), 20, 20);
  nearPoint(Select.applyMatrix(Select.matrix({ angle: 37, scale: 1.7, dx: 5, dy: -3 }, 20, 20), { x: 20, y: 20 }), 25, 17);
  assert.deepEqual(Select.matrix({}, 20, 20).map((v) => Math.round(v * 1e9) / 1e9 + 0), [1, 0, 0, 1, 0, 0]);
});

test('matrix: a quarter turn is clockwise on screen (y grows downwards)', () => {
  const m = Select.matrix({ angle: 90 }, 20, 20);
  nearPoint(Select.applyMatrix(m, { x: 30, y: 20 }), 20, 30); // the right-hand point goes down
  nearPoint(Select.applyMatrix(m, { x: 20, y: 10 }), 30, 20); // the top point goes right
});

test('transform: the outline turned, scaled and shifted around its own centre', () => {
  const doubled = Select.transform(square, { scale: 2 });
  assert.deepEqual(Select.bounds(doubled), { x: 0, y: 0, width: 40, height: 40 });
  const moved = Select.transform(square, { dx: 7, dy: -4 });
  assert.deepEqual(moved, [{ x: 17, y: 6 }, { x: 37, y: 6 }, { x: 37, y: 26 }, { x: 17, y: 26 }]);
  const turned = Select.transform(square, { angle: 45 });
  near(Select.area(turned), 400, 'a turn keeps the area');
  near(Select.bounds(turned).width, 20 * Math.SQRT2, 'a square on its corner');
  near(Select.area(Select.transform(square, { angle: 13, scale: 0.5 })), 100, 'half the size is a quarter of the area');
  assert.equal(square[0].x, 10, 'the input is left alone');
});

test('contains: inside an outline, also a lasso with a dent in it', () => {
  assert.equal(Select.contains([square], 20, 20), true);
  assert.equal(Select.contains([square], 5, 20), false);
  assert.equal(Select.contains([square], 31, 20), false);
  // A U shape: the gap in the middle is outside.
  const u = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }];
  assert.equal(Select.contains([u], 15, 10), false, 'in the gap');
  assert.equal(Select.contains([u], 5, 10), true);
  assert.equal(Select.contains([u], 15, 25), true);
});

test('paints: where a stroke changes the layer, and where the pointer shows not-allowed', () => {
  const sel = { rings: [square], feather: 0 };
  assert.equal(Select.paints(null, { x: 500, y: 500 }, true), true, 'no selection: everywhere');
  assert.equal(Select.paints(sel, { x: 20, y: 20 }, true), true);
  assert.equal(Select.paints(sel, { x: 50, y: 20 }, true), false, 'outside the selection');
  assert.equal(Select.paints(sel, { x: 20, y: 20 }, false), false, 'a hidden layer');
  assert.equal(Select.paints({ rings: [square], feather: 4 }, { x: 33, y: 20 }, true), true, 'on the soft edge');
  assert.equal(Select.paints({ rings: [square], feather: 4 }, { x: 36, y: 20 }, true), false, 'past it');
  assert.equal(Select.paints(sel, null, true), false, 'no pointer');
});

// A mask from rows of text: '#' is selected.
const maskOf = (rows) => {
  const w = rows[0].length;
  return { w, h: rows.length, mask: Uint8Array.from(rows.join(''), (c) => (c === '#' ? 1 : 0)) };
};
// Every pixel's centre tested against the rings: the mask they cover.
const covered = (rings, w, h) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (Select.contains(rings, x + 0.5, y + 0.5) ? '#' : '.')).join(''));

test('outline: rings that cover exactly the mask, a hole and a part on its own included', () => {
  const rows = [
    '..........',
    '.#####....',
    '.#...#..#.',
    '.#.#.#..##',
    '.#...#....',
    '.#####....',
    '..........',
  ];
  const { w, h, mask } = maskOf(rows);
  const rings = Select.outline(mask, w, h);
  assert.deepEqual(covered(rings, w, h), rows);
  assert.ok(rings.length >= 4, 'the frame, its hole, the dot in the hole, the part on the right: ' + rings.length);
  // A square is four corners, not one point per pixel.
  const sq = maskOf(['....', '.##.', '.##.', '....']);
  assert.deepEqual(Select.outline(sq.mask, sq.w, sq.h).map((r) => r.length), [4]);
  // Pixels that touch only at a corner.
  const diag = maskOf(['#.', '.#']);
  assert.deepEqual(covered(Select.outline(diag.mask, 2, 2), 2, 2), ['#.', '.#']);
  assert.deepEqual(Select.outline(new Uint8Array(9), 3, 3), [], 'nothing selected');
});

test('rasterize gives back the mask outline traced, and combine adds and takes away', () => {
  const rows = ['........', '.######.', '.#....#.', '.#.##.#.', '.#....#.', '.######.', '........'];
  const { w, h, mask } = maskOf(rows);
  assert.deepEqual(Array.from(Select.rasterize(Select.outline(mask, w, h), w, h)), Array.from(mask), 'there and back');
  const sq = Select.rasterize([[{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 }]], 4, 4);
  assert.deepEqual(Array.from(sq), [0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
  const a = Uint8Array.from([1, 1, 0, 0]);
  const b = Uint8Array.from([0, 1, 1, 0]);
  assert.deepEqual(Array.from(Select.combine(a, b, 'add')), [1, 1, 1, 0]);
  assert.deepEqual(Array.from(Select.combine(a, b, 'take')), [1, 0, 0, 0]);
});

test('transformRings: the rings move together, round the centre of them all', () => {
  const rings = [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], [{ x: 4, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 6 }, { x: 4, y: 6 }]];
  const moved = Select.transformRings(rings, { angle: 0, scale: 1, dx: 5, dy: -2 });
  assert.deepEqual(moved[1][0], { x: 9, y: 2 });
  const turned = Select.transformRings(rings, { angle: 180, scale: 1, dx: 0, dy: 0 });
  nearPoint(turned[1][0], 6, 6);
  nearPoint(turned[0][0], 10, 10);
});

test('similar: the pixels like the clicked one, joined to it or in the whole layer', () => {
  // A white picture with a black bar down the middle and a white square
  // shut in by black on the right; off-white noise near the clicked pixel.
  const w = 9; const h = 5;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const black = x === 4 || (x >= 6 && (y === 0 || y === 4 || x === 6 || x === 8));
    const v = black ? 0 : x === 1 && y === 1 ? 247 : 255;
    data.set([v, v, v, 255], (y * w + x) * 4);
  }
  const rows = (mask) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (mask[y * w + x] ? '#' : '.')).join(''));
  // The off-white is 8 levels off in each channel: 3.1 on the scale.
  assert.deepEqual(rows(Select.similar(data, w, h, 0, 0, 4, true)), ['####.....', '####.....', '####.....', '####.....', '####.....'], 'joined: the left side, the off-white too');
  assert.deepEqual(rows(Select.similar(data, w, h, 0, 0, 1, true))[1], '#.##.....', 'a lower tolerance leaves the off-white out');
  assert.deepEqual(rows(Select.similar(data, w, h, 0, 0, 3, false))[2], '####.#.#.', 'anywhere: the white shut in on the right too');
  assert.equal(Select.similar(data, w, h, -1, 0, 3, true), null, 'off the picture');
  // See-through counts: a see-through pixel is not like an opaque white one.
  data.set([255, 255, 255, 0], 0);
  assert.equal(Select.similar(data, w, h, 1, 0, 3, true)[0], 0);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/char-paint.js');
const { CELL, AIR } = require('../src/char-map.js');
const { mapOf, rowsOf } = require('./char-pictures.js');

const LETTERS = 'hTsRLrl', TONES = '0123', S = CELL.size;
const tonesOf = (rows, options) => rowsOf(P.shadeBody(mapOf(rows, LETTERS, 10, 10), options), TONES, 10, 10, rows[0].length, rows.length);
const A = ['101010', '404040', '808080', 'c0c0c0'], B = ['200000', '600000', 'a00000', 'e00000'];

test('a ramp is four different colours as six small letters', () => {
  assert.ok(P.isRamp(A));
  for (const bad of [null, A.slice(1), [...A.slice(0, 3), 'C0C0C0'], [...A.slice(0, 3), A[0]], [...A.slice(0, 3), '#c0c0c'], [...A.slice(0, 3), 12]]) assert.ok(!P.isRamp(bad));
});

test('shadeBody: darkest under, a line round, and light in the middle of something wide', () => {
  assert.deepEqual(tonesOf(['TTTTT', 'TTTTT', 'TTTTT', 'TTTTT']), ['11111', '13331', '13331', '00000']);
});

test('shadeBody: a wide head is round: the pixels inside its line are a tone darker, and so is the jaw', () => {
  assert.deepEqual(tonesOf(Array(6).fill('hhhhhhhh')), ['11111111', '12333321', '12333321', '12333321', '12222221', '00000000']);
});

test('shadeBody: the nose has a line of its own tone, and the ear is seen', () => {
  const rows = tonesOf(['hhhh.', 'hhhhh', 'hhhh.', 'hhhh.', 'hhhh.'], { ear: 12 * S + 11 });
  assert.equal(rows[1][4], '1');
  assert.equal(rows[2][1], '2');
});

test('shadeBody: a leg two pixels wide is lit on the side nearer to the middle, not a piece of outline', () => {
  const x = S / 2 - 3, map = mapOf(['rr.ll', 'rr.ll', 'rr.ll', 'rr.ll'], LETTERS, x, 20);
  assert.deepEqual(rowsOf(P.shadeBody(map), TONES, x, 20, 5, 4), ['13.31', '13.31', '13.31', '00.00']);
});

test('shadeBody: the far limb is a tone darker, but never darker than its line', () => {
  const near = tonesOf(['LLLLL', 'LLLLL', 'LLLLL', 'LLLLL']), far = tonesOf(['LLLLL', 'LLLLL', 'LLLLL', 'LLLLL'], { far: ['armL'] });
  assert.equal(near[1], '13331');
  assert.equal(far[1], '12221');
  assert.equal(far[3], '00000');
});

test('shadeWear: a sleeve has a line against the rest, folds run straight down, a belt is flat', () => {
  const names = ['main', 'sleeve', 'belt'], wear = (rows, options) => rowsOf(P.shadeWear(mapOf(rows, 'msb', 10, 10), names, options), TONES, 10, 10, rows[0].length, rows.length);
  assert.equal(wear(Array(5).fill('mmmsss'))[2][3], '1', 'the line between the sleeve and the rest');
  assert.deepEqual(wear(Array(5).fill('mmmmmmmm'), { folds: ['main'] }).slice(1, 4).map((row) => row.slice(1, 7)), ['221222', '221222', '221222']);
  assert.equal(wear(['mmmm', 'mmmm', 'bbbb', 'mmmm', 'mmmm', 'mmmm', 'mmmm'], { flat: ['belt'] })[2], '1221');
});

test('shadeWear: a seam in the drawing becomes a line', () => {
  const map = mapOf(Array(6).fill('mmmmmmm'), 'm', 10, 10), line = new Float32Array(map.length), k = 12 * S + 13;
  line[k] = 0.5;
  assert.equal(P.shadeWear(map, ['main'], { line })[k], 1);
  assert.equal(P.shadeWear(map, ['main'])[k], 3);
});

test('paint: the tone of the material of each part, and nothing where there is air', () => {
  const map = mapOf(['hT'], LETTERS, 0, 0), tones = new Int8Array(map.length).fill(AIR);
  tones[0] = 3; tones[1] = 1;
  assert.deepEqual([...P.paint(map, tones, [A, B]).subarray(0, 12)], [192, 192, 192, 255, 96, 0, 0, 255, 0, 0, 0, 0]);
});

test('recolour: exactly the tones of the chosen materials, and a pixel painted by hand stays', () => {
  const data = new Uint8ClampedArray([64, 64, 64, 255, 96, 0, 0, 255, 1, 2, 3, 255, 64, 64, 64, 0]), kept = data.slice();
  const out = P.recolour(data, [{ ramp: A }, { ramp: B }], [['000001', '000002', '000003', '000004'], null]);
  assert.deepEqual([...out], [0, 0, 2, 255, 96, 0, 0, 255, 1, 2, 3, 255, 64, 64, 64, 0]);
  assert.deepEqual(data, kept, 'the picture it got is not changed');
  assert.deepEqual(P.recolour(data, [{ ramp: A }]), data);
});

test('recolour: exchanging two materials with each other does not run one into the other', () => {
  const data = new Uint8ClampedArray([16, 16, 16, 255, 32, 0, 0, 255]);
  assert.deepEqual([...P.recolour(data, [{ ramp: A }, { ramp: B }], [B, A])], [32, 0, 0, 255, 16, 16, 16, 255]);
});

test('shadeBody: a line where an arm lies on the body, under the chin and between the legs, and shade under the shorts', () => {
  assert.equal(tonesOf(['TTTTTTT', 'TTTRTTT', 'TTTTTTT', 'TTTTTTT'])[1][2], '1');
  assert.equal(tonesOf(['hhhhhhh', 'hhhhhhh', 'TTTTTTT', 'TTTTTTT', 'TTTTTTT'])[2], '1111111');
  const legs = tonesOf(['sssssss', 'sssssss', 'rrrrlll', 'rrrrlll', 'rrrrlll', 'rrrrlll']);
  assert.equal(legs[2][1], '2');
  assert.equal(legs[3], '1331131');
  assert.equal(tonesOf(['RRRRR', 'RRRRR', 'RRRRs', 'RRRRR', 'RRRRR'])[2][3], '1', 'an arm over the shorts');
});

test('shadeWear: the far leg is a tone darker', () => {
  const shade = (far) => P.shadeWear(mapOf(Array(4).fill('lllll'), 'l', 10, 10), ['legL'], { far })[11 * S + 12];
  assert.deepEqual([shade([]), shade(['legL'])], [3, 2]);
});

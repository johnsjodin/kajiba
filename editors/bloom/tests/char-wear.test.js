'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../src/char-wear.js');
const { CELL, AIR } = require('../src/char-map.js');
const { mapOf, rowsOf } = require('./char-pictures.js');

const BODY = 'hTsRLrl', WORN = 'mSbrl', S = CELL.size; // WORN: W.CLOTHES, in its order
const DRAWN = 'hdfmSbg', names = ['head', 'hand', 'foot', 'main', 'sleeve', 'belt', 'leg'];
const clothes = (drawn, body, options) => rowsOf(W.clothes({ map: mapOf(drawn, DRAWN, 10, 10), names }, mapOf(body, BODY, 10, 10), options), WORN, 10, 10, drawn[0].length, drawn.length);

test('clothes: the head is in front of the collar, and hands and feet are not clothes', () => {
  assert.deepEqual(clothes(['mmmm', 'mmmm', 'dmmd', '.ff.'], ['ThhT', 'TTTT', 'RTTL', '.rr.']), ['m..m', 'mmmm', '.mm.', '....']);
});

test('clothes: the body never shows beside them, but a bare leg does', () => {
  assert.deepEqual(clothes(['.mm.', '.mm.', '....'], ['RTTL', 'RTTL', '.rl.']), ['SmmS', 'SmmS', '....']);
});

test('clothes: from the front the main cloth over an arm is a sleeve, from the side it is not', () => {
  assert.deepEqual(clothes(['mmmm', 'mmmm'], ['RTTL', 'RTTL']), ['SmmS', 'SmmS']);
  assert.deepEqual(clothes(['mmmm', 'mmmm'], ['RTTL', 'RTTL'], { side: true }), ['mmmm', 'mmmm']);
});

test('clothes: from the side the sleeve sits a pixel lower, as the arm does, and not on the head', () => {
  assert.deepEqual(clothes(['mSm', 'mSm', 'mmm', 'mmm'], ['TTT', 'TRT', 'TRT', 'TTT'], { side: true }), ['mmm', 'mSm', 'mSm', 'mmm']);
});

test('clothes with legs: each leg is its own, also where the cloth is wider than the leg', () => {
  assert.deepEqual(clothes(['mmmm', 'gggg', 'gggg'], ['TTTT', '.rl.', '.rl.'], { legs: true }), ['mmmm', 'rrll', 'rrll']);
  assert.deepEqual(clothes(['mm', 'mm', 'mm'], ['TT', 'rl', 'rl'], { legs: true }), ['mm', 'mm', 'mm'], 'a skirt stays a skirt');
});

test('joined: a pixel with no neighbour goes', () => {
  assert.deepEqual(rowsOf(W.joined(mapOf(['mm..m'], WORN, 10, 10)), WORN, 10, 10, 5, 1), ['mm...']);
});

test('hanging: where it is seen on the bare body, and its collar over the clothes', () => {
  const drawn = { map: mapOf(['.mm.', 'm..m', 'm..m'], 'm', 10, 10), names: ['main'] }, body = mapOf(['.TT.', 'RTTL', '.rl.'], BODY, 10, 10);
  const front = W.hanging(drawn, body), side = W.hanging({ map: mapOf(['mm', 'mm'], 'm', 10, 10), names: ['main'] }, mapOf(['RT', '.T'], BODY, 10, 10), { side: true });
  assert.deepEqual(rowsOf(front.map, 'm', 10, 10, 4, 3), ['.mm.', 'm..m', 'm..m']);
  assert.deepEqual(rowsOf(front.over, 'm', 10, 10, 4, 3), ['.mm.', '....', '....']);
  assert.deepEqual(rowsOf(side.map, 'm', 10, 10, 2, 2), ['.m', 'mm'], 'the near arm is in front of it');
  assert.ok(side.over.every((p) => p === AIR));
});

const head = { top: 10, bottom: 12 };
test('onHead: hair ends at the shoulders, and lies on them only from behind', () => {
  const rows = Array(10).fill('aa'), body = mapOf(['hh', 'hh', 'hh', 'RT', 'RT', 'RT'], BODY, 10, 10), on = (back) => rowsOf(W.onHead({ map: mapOf(rows, 'a', 10, 10), names: ['hair'] }, body, head, { kind: 'hair', parts: ['hair'], back }), 'a', 10, 10, 2, 7);
  assert.deepEqual(on(false), ['aa', 'aa', 'aa', 'aa', '.a', '.a', '..']);
  assert.deepEqual(on(true), ['aa', 'aa', 'aa', 'aa', 'aa', 'aa', '..']);
});

test('onHead: red under the chin is an arm and not a plume, and what the part is not made of is left out', () => {
  const out = W.onHead({ map: mapOf(['pp', 'ee', 'xx', 'pp', 'pp'], 'pex', 10, 10), names: ['plume', 'helmet', 'body'] }, mapOf([], BODY, 0, 0), head, { kind: 'helmet', parts: ['helmet', 'plume'] });
  assert.deepEqual(rowsOf(out, 'ep', 10, 10, 2, 5), ['pp', 'ee', '..', '..', '..']);
});

test('hiddenByHat: everything above the lowest pixel of the hat in each column', () => {
  const hides = W.hiddenByHat(mapOf(['.a.', 'aa.'], 'a', 10, 10));
  assert.deepEqual([9, 10, 11].map((y) => [10, 11, 12].map((x) => hides[y * S + x])), [[1, 1, 0], [1, 1, 0], [0, 0, 0]]);
});

test('hiddenByHelmet: the skull and the ears outside it, but not the face', () => {
  const worn = mapOf(['.aaa.', '.a.a.'], 'a', 10, 10), drawn = { map: mapOf(['.eee.', 'heheh', '..b..'], 'heb', 10, 10), names: ['head', 'helmet', 'body'] }, body = mapOf(['.hhh.', 'hhhhh', '..h..'], BODY, 10, 10);
  const rows = (side) => [10, 11, 12].map((y) => [10, 11, 12, 13, 14].map((x) => W.hiddenByHelmet(worn, 0, drawn, body, { side })[y * S + x]).join(''));
  assert.deepEqual(rows(false), ['01110', '11011', '00000']);
  assert.deepEqual(rows(true), ['01110', '01010', '00000'], 'from the side the face may be outside it');
});

test('clothes: a pixel of cloth away from the rest goes', () => {
  assert.deepEqual(clothes(['mm..m', 'mm...'], ['TT...', 'TT...']), ['mm...', 'mm...']);
});

test('hanging: the head is in front of it', () => {
  const { map } = W.hanging({ map: mapOf(['mmm', 'mmm'], 'm', 10, 10), names: ['main'] }, mapOf(['.h.', '...'], BODY, 10, 10));
  assert.deepEqual(rowsOf(map, 'm', 10, 10, 3, 2), ['m.m', 'mmm']);
});

test('onHead: a beard ends seven rows under the chin: lower down its colour is a leg', () => {
  const out = W.onHead({ map: mapOf(Array(12).fill('bb'), 'b', 10, 10), names: ['beard'] }, mapOf([], BODY, 0, 0), head, { kind: 'beard', parts: ['beard'] });
  assert.equal(rowsOf(out, 'b', 10, 10, 2, 12).filter((row) => row === 'bb').length, 9);
});

test('hiddenByHelmet: a drawing without a helmet is refused, not a figure without a head', () => {
  const drawn = { map: mapOf(['hh'], 'h', 10, 10) }, body = mapOf(['hh'], BODY, 10, 10);
  assert.throws(() => W.hiddenByHelmet(mapOf(['..'], 'a', 10, 10), 0, drawn, body), /no helmet/);
  assert.throws(() => W.hiddenByHelmet(mapOf(['aa'], 'a', 10, 10), -1, drawn, body), /no helmet/);
});

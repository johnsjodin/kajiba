'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../shared/number-box.js');

test('a number box takes digits, one point, and a minus only where a number may be below zero', () => {
  for (const ok of ['', '0', '12', '0.5', '.5', '5.', '100.25']) assert.equal(N.accepts(ok, '0'), true, ok);
  for (const bad of ['a', '1a', '0,5', '1.2.3', '1e5', ' 1', '-1', '-', '+1', '0x1', 'Infinity']) assert.equal(N.accepts(bad, '0'), false, bad);
  for (const ok of ['-', '-1', '-0.25', '-.5']) assert.equal(N.accepts(ok, '-60'), true, ok + ' with a min below zero');
  assert.equal(N.accepts('-3', null), true, 'no min: a minus is fine');
  assert.equal(N.accepts('1-', '-60'), false, 'a minus only first');
});

test('typed: a comma becomes a point, a letter is refused', () => {
  assert.equal(N.typed('0', 1, 1, ','), '0.');
  assert.equal(N.typed('0', 1, 1, ',5'), '0.5');
  assert.equal(N.typed('0.5', 3, 3, 'x'), null);
  assert.equal(N.typed('0.5', 3, 3, '.'), null, 'a second point');
  assert.equal(N.typed('12', 0, 2, ' 3,75 '), '3.75', 'a pasted number in place of the selection');
  assert.equal(N.typed('5', 0, 0, '-', '0'), null, 'no minus when the min is 0');
  assert.equal(N.typed('5', 0, 0, '-', '-60'), '-5');
});

test('stepped: up and down by the step, within min and max, without float noise', () => {
  assert.equal(N.stepped('0.5', 1, { step: '0.1' }), '0.6');
  assert.equal(N.stepped('0.3', -1, { step: '0.1' }), '0.2');
  assert.equal(N.stepped('0.25', 1, { step: '0.05' }), '0.3');
  assert.equal(N.stepped('16', 1, { step: 'any' }), '17', '"any" steps by one');
  assert.equal(N.stepped('0.5', 1, { step: 'any' }), '1.5', 'and keeps the decimals');
  assert.equal(N.stepped('99', 1, { max: '100', times: 10 }), '100', 'Shift: ten steps, up to the max');
  assert.equal(N.stepped('1', -1, { min: '1' }), '1');
  assert.equal(N.stepped('', 1, { min: '2' }), '2', 'an empty box starts from the min');
  assert.equal(N.stepped('-', 1, {}), '0', 'a box with only a minus starts from 0');
});

test('is: a text box with inputmode decimal, and nothing else', () => {
  const box = (inputMode) => ({ tagName: 'INPUT', inputMode });
  assert.equal(N.is(box('decimal')), true);
  assert.equal(N.is(box('')), false);
  assert.equal(N.is({ tagName: 'SELECT', inputMode: 'decimal' }), false);
  assert.equal(N.is(null), false);
});

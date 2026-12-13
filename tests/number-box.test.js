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

test('what a box refuses is said with the numbers it takes; a wrong number is one outside them, or not whole where it must be', () => {
  assert.equal(N.refusal('-', { name: 'Strength', min: '0', max: '1' }), 'Strength takes a number from 0 to 1, so "-" was left out');
  assert.equal(N.refusal(' e ', { name: 'Steps', min: '1', whole: true }), 'Steps takes a whole number from 1, so "e" was left out');
  assert.equal(N.refusal('x'.repeat(40)), 'This box takes a number of any size, so "xxxxxxxxxxxx..." was left out');
  // What the box does take, but not there.
  assert.equal(N.refusal(',', { name: 'CFG', min: '0' }), 'CFG has a point already, so "," was left out');
  assert.equal(N.refusal('-', { name: 'Seed', min: '-1' }), 'A minus goes first in Seed, so "-" was left out');
  assert.equal(N.takes({ name: 'Steps', min: '1', max: '1000', whole: true }), 'Steps takes a whole number from 1 to 1000');
  assert.equal(N.range('-1', String(2 ** 53 - 1)), 'from -1', 'a max nobody reads is not said');
  const bounds = { min: '0', max: '1' };
  for (const ok of ['', '0', '1', '.5', '1.']) assert.equal(N.wrong(ok, bounds), false, ok);
  for (const bad of ['2', '1.01', '-1', '-', '.']) assert.equal(N.wrong(bad, bounds), true, bad);
  assert.equal(N.wrong('', { ...bounds, needed: true }), true, 'empty where a number is needed');
  assert.equal(N.wrong('0', { ...bounds, needed: true }), false);
  assert.equal(N.wrong('12.5', { min: '0', max: '1024' }), false);
  assert.equal(N.wrong('12.5', { min: '0', max: '1024', whole: true }), true);
});

test('is: a text box with inputmode decimal, and nothing else', () => {
  const box = (inputMode) => ({ tagName: 'INPUT', inputMode });
  assert.equal(N.is(box('decimal')), true);
  assert.equal(N.is(box('')), false);
  assert.equal(N.is({ tagName: 'SELECT', inputMode: 'decimal' }), false);
  assert.equal(N.is(null), false);
});

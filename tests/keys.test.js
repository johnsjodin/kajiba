'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Keys = require('../shared/keys.js');

const ev = (key, mods = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

test('a key event is written as in a table', () => {
  assert.equal(Keys.combo(ev('z', { ctrlKey: true })), 'Ctrl+Z');
  assert.equal(Keys.combo(ev('Z', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+Z');
  assert.equal(Keys.combo(ev('z', { metaKey: true })), 'Ctrl+Z', 'Cmd counts as Ctrl');
  assert.equal(Keys.combo(ev('ArrowUp')), 'Up');
  assert.equal(Keys.combo(ev('ArrowLeft', { shiftKey: true })), 'Shift+Left');
  assert.equal(Keys.combo(ev('ArrowRight', { ctrlKey: true })), 'Ctrl+Right');
  assert.equal(Keys.combo(ev(' ')), 'Space');
  assert.equal(Keys.combo(ev('F1')), 'F1');
  assert.equal(Keys.combo(ev('E', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+E');
  assert.equal(Keys.combo(ev('0', { ctrlKey: true })), 'Ctrl+0');
  assert.equal(Keys.combo(ev('[')), '[');
  assert.equal(Keys.combo(ev('i')), 'I');
  assert.equal(Keys.combo(ev('Delete')), 'Delete');
});

test('a character that needs Shift is named by the character, without Shift', () => {
  assert.equal(Keys.combo(ev('+', { shiftKey: true })), '+');
  assert.equal(Keys.combo(ev('-')), '-');
  assert.equal(Keys.combo(ev('}', { shiftKey: true })), '}');
});

test('a character typed with AltGr is the character, not Ctrl+Alt', () => {
  // A Swedish keyboard: [ is AltGr+8, which Chromium on Windows reports with ctrlKey and altKey set.
  const altGr = (key) => ev(key, { ctrlKey: true, altKey: true, getModifierState: (m) => m === 'AltGraph' });
  assert.equal(Keys.combo(altGr('[')), '[');
  assert.equal(Keys.combo(altGr(']')), ']');
  assert.equal(Keys.combo(ev('z', { ctrlKey: true, altKey: true, getModifierState: () => false })), 'Ctrl+Alt+Z', 'a real Ctrl+Alt stays');
  assert.equal(Keys.action({ smaller: { keys: ['['], does: '' } }, altGr('[')), 'smaller');
});

test('a modifier on its own is no combination, and neither is nothing', () => {
  for (const key of ['Control', 'Alt', 'Shift', 'Meta', '', undefined]) assert.equal(Keys.combo(ev(key)), '');
  assert.equal(Keys.combo(null), '');
});

test('action finds which entry of a table a key press is', () => {
  const table = { ...Keys.COMMON, next: { keys: ['Down'], does: 'Next' } };
  assert.equal(Keys.action(table, ev('z', { ctrlKey: true })), 'undo');
  assert.equal(Keys.action(table, ev('y', { ctrlKey: true })), 'redo');
  assert.equal(Keys.action(table, ev('Z', { ctrlKey: true, shiftKey: true })), 'redo');
  assert.equal(Keys.action(table, ev('ArrowDown')), 'next');
  assert.equal(Keys.action(table, ev('ArrowDown', { altKey: true })), null);
  assert.equal(Keys.action(table, ev('q')), null);
  assert.equal(Keys.action(table, ev('Shift', { shiftKey: true })), null);
});

test('the same combination twice in a table is found', () => {
  assert.deepEqual(Keys.clashes(Keys.COMMON), []);
  assert.deepEqual(Keys.clashes({ ...Keys.COMMON, ...Keys.FILES }), [], 'the shared tables go together');
  assert.deepEqual(Keys.FILES.export.keys, ['Ctrl+Shift+E'], 'as in GIMP and Audacity (design.md)');
  assert.deepEqual(Keys.clashes({ a: { keys: ['Up'], does: '' }, b: { keys: ['Down', 'Up'], does: '' } }), ['Up: a and b']);
  assert.deepEqual(Keys.all({ a: { keys: ['Up', 'Down'], does: '' } }), [{ action: 'a', key: 'Up' }, { action: 'a', key: 'Down' }]);
});

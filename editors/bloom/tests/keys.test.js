'use strict';
// Bloom's shortcut table (src/keys.js) on the shared one (shared/keys.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Keys = require('../../../shared/keys.js');
const { BLOOM_KEYS, wheel } = require('../src/keys.js');

const ev = (key, mods = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

test('the table starts from what all three editors share, and has no key twice', () => {
  for (const name of Object.keys(Keys.COMMON)) assert.deepEqual(BLOOM_KEYS[name], Keys.COMMON[name], name);
  for (const name of Object.keys(Keys.FILES)) assert.deepEqual(BLOOM_KEYS[name], Keys.FILES[name], name);
  assert.equal(BLOOM_KEYS.save, undefined, 'Ctrl+S is Save project now; the picture is exported');
  assert.deepEqual(Keys.clashes(BLOOM_KEYS), []);
  for (const [name, entry] of Object.entries(BLOOM_KEYS)) {
    assert.ok(Array.isArray(entry.keys) && entry.keys.length > 0, name + ' has keys');
    assert.ok(typeof entry.does === 'string' && entry.does.length > 3, name + ' says what it does');
  }
});

test('key presses are the actions Photoshop gives them', () => {
  const cases = [
    [ev('z', { ctrlKey: true }), 'undo'], [ev('y', { ctrlKey: true }), 'redo'], [ev('Z', { ctrlKey: true, shiftKey: true }), 'redo'],
    [ev('F1'), 'help'], [ev('c', { ctrlKey: true }), 'copy'],
    [ev('o', { ctrlKey: true }), 'openFile'], [ev('O', { ctrlKey: true, shiftKey: true }), 'openProject'],
    [ev('s', { ctrlKey: true }), 'saveProject'], [ev('S', { ctrlKey: true, shiftKey: true }), 'saveProjectAs'],
    [ev('E', { ctrlKey: true, shiftKey: true }), 'export'], [ev('e', { ctrlKey: true }), 'savePicture'], [ev('v', { ctrlKey: true }), 'paste'],
    [ev('a', { ctrlKey: true }), 'selectAll'], [ev('d', { ctrlKey: true }), 'deselect'], [ev('0', { ctrlKey: true }), 'fit'], [ev('1', { ctrlKey: true }), 'actualSize'],
    [ev('b'), 'brush'], [ev('e'), 'eraser'], [ev('i'), 'pipette'], [ev('v'), 'move'], [ev('m'), 'select'], [ev('l'), 'lasso'], [ev('c'), 'crop'],
    [ev('h'), 'peek'], [ev('['), 'brushSmaller'], [ev(']'), 'brushLarger'], [ev('+', { shiftKey: true }), 'zoomIn'], [ev('+'), 'zoomIn'], [ev('='), 'zoomIn'], [ev('-'), 'zoomOut'],
    [ev('Enter'), 'apply'], [ev('Escape'), 'cancel'], [ev('Delete'), 'clear'], [ev('Backspace'), 'clear'], [ev(' '), 'pan'],
    // Ctrl+Enter is not Enter: it is Generate's own (src/generate.js), and does nothing in Edit.
    [ev('Enter', { ctrlKey: true }), 'generate'],
  ];
  for (const [e, want] of cases) assert.equal(Keys.action(BLOOM_KEYS, e), want, Keys.combo(e));
  for (const e of [ev('b', { altKey: true }), ev('b', { ctrlKey: true }), ev('h', { ctrlKey: true }), ev('s'), ev('o'), ev('l', { ctrlKey: true }), ev('S', { shiftKey: true }), ev('Enter', { ctrlKey: true, shiftKey: true }), ev('F2')]) {
    assert.equal(Keys.action(BLOOM_KEYS, e), null, Keys.combo(e));
  }
});

test('the wheel: alone and with Ctrl (a pinch) it zooms, with Alt it sizes the brush', () => {
  assert.equal(wheel(BLOOM_KEYS, { deltaY: -100 }), 'zoom');
  assert.equal(wheel(BLOOM_KEYS, { deltaY: 100, ctrlKey: true }), 'zoom');
  assert.equal(wheel(BLOOM_KEYS, { deltaY: 100, metaKey: true }), 'zoom', 'Cmd counts as Ctrl');
  assert.equal(wheel(BLOOM_KEYS, { deltaY: 100, shiftKey: true }), 'zoom', 'Shift is left out');
  assert.equal(wheel(BLOOM_KEYS, { deltaY: -100, altKey: true }), 'brushSize');
  assert.equal(wheel(BLOOM_KEYS, { deltaY: -100, altKey: true, shiftKey: true }), 'brushSize');
  assert.equal(wheel(BLOOM_KEYS, { deltaY: -100, altKey: true, ctrlKey: true }), null);
  assert.deepEqual(BLOOM_KEYS.brushSize.keys, ['Alt+Wheel']);
});

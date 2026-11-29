'use strict';
// Wave's shortcut table: which key press is which action. The help page and the
// buttons are checked against the same table in help.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Keys = require('../../../shared/keys.js');
const { WAVE_KEYS, BUTTONS } = require('../src/keys.js');

const ev = (key, mods = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
const is = (key, mods) => Keys.action(WAVE_KEYS, ev(key, mods));

test('the shared shortcuts are Wave\'s too', () => {
  for (const [name, entry] of Object.entries(Keys.COMMON)) assert.deepEqual(WAVE_KEYS[name], entry);
  assert.equal(is('z', { ctrlKey: true }), 'undo');
  assert.equal(is('y', { ctrlKey: true }), 'redo');
  assert.equal(is('Z', { ctrlKey: true, shiftKey: true }), 'redo');
  assert.equal(is('F1'), 'help');
});

test('the files and projects shortcuts are the shared ones', () => {
  for (const [name, entry] of Object.entries(Keys.FILES)) assert.deepEqual(WAVE_KEYS[name], entry);
  assert.equal(is('o', { ctrlKey: true }), 'openFile');
  assert.equal(is('O', { ctrlKey: true, shiftKey: true }), 'openProject');
  assert.equal(is('s', { ctrlKey: true }), 'saveProject');
  assert.equal(is('S', { ctrlKey: true, shiftKey: true }), 'saveProjectAs');
  assert.equal(is('E', { ctrlKey: true, shiftKey: true }), 'export');
  assert.equal(is('e', { ctrlKey: true }), null);
});

test('no combination is in the table twice', () => {
  assert.deepEqual(Keys.clashes(WAVE_KEYS), []);
});

test('Up and Down go to the start and the end, like Home and End; with Shift they select', () => {
  assert.equal(is('ArrowUp'), 'start');
  assert.equal(is('Home'), 'start');
  assert.equal(is('ArrowDown'), 'end');
  assert.equal(is('End'), 'end');
  assert.equal(is('ArrowUp', { shiftKey: true }), 'selectToStart');
  assert.equal(is('Home', { shiftKey: true }), 'selectToStart');
  assert.equal(is('ArrowDown', { shiftKey: true }), 'selectToEnd');
  assert.equal(is('End', { shiftKey: true }), 'selectToEnd');
});

test('Left and Right step, Ctrl makes the step fine, Shift selects', () => {
  assert.equal(is('ArrowLeft'), 'left');
  assert.equal(is('ArrowRight'), 'right');
  assert.equal(is('ArrowLeft', { ctrlKey: true }), 'fineLeft');
  assert.equal(is('ArrowRight', { ctrlKey: true }), 'fineRight');
  assert.equal(is('ArrowLeft', { shiftKey: true }), 'selectLeft');
  assert.equal(is('ArrowRight', { shiftKey: true }), 'selectRight');
  assert.equal(is('ArrowLeft', { ctrlKey: true, shiftKey: true }), 'selectFineLeft');
  assert.equal(is('ArrowRight', { ctrlKey: true, shiftKey: true }), 'selectFineRight');
});

test('+ and - zoom, also = for keyboards where + needs Shift, and Ctrl+0 shows all', () => {
  assert.equal(is('+'), 'zoomIn');
  assert.equal(is('+', { shiftKey: true }), 'zoomIn');
  assert.equal(is('='), 'zoomIn');
  assert.equal(is('-'), 'zoomOut');
  assert.equal(is('0', { ctrlKey: true }), 'zoomAll');
  assert.equal(is('0'), null);
});

test('the rest: Space, Ctrl+A, Delete, Enter, Escape', () => {
  assert.equal(is(' '), 'play');
  assert.equal(is('a', { ctrlKey: true }), 'selectAll');
  assert.equal(is('Delete'), 'delete');
  assert.equal(is('Enter'), 'apply');
  assert.equal(is('Escape'), 'closeMenu');
});

test('Alt and other modifiers make another combination, which is no shortcut', () => {
  assert.equal(is('ArrowUp', { altKey: true }), null);
  assert.equal(is('Home', { ctrlKey: true }), null);
  assert.equal(is(' ', { shiftKey: true }), null);
  assert.equal(is('a'), null);
});

test('every entry says what it does', () => {
  for (const [name, entry] of Object.entries(WAVE_KEYS)) {
    assert.ok(entry.keys.length > 0, name);
    assert.ok(typeof entry.does === 'string' && entry.does.length > 3, name);
  }
});

test('the buttons named here do actions that are in the table', () => {
  for (const [id, action] of Object.entries(BUTTONS)) assert.ok(WAVE_KEYS[action], id + ': ' + action);
});

test('the page does something with every action in the table', () => {
  // The actions on the sound are the keys of SOUND_KEYS; the others have a handler that names them.
  const src = path.join(__dirname, '..', 'src');
  const app = fs.readFileSync(path.join(src, 'app.js'), 'utf8');
  const all = app + fs.readdirSync(path.join(src, 'edit')).map((f) => fs.readFileSync(path.join(src, 'edit', f), 'utf8')).join('\n');
  const block = (/const SOUND_KEYS = \{([\s\S]*?)\n {2}\};/.exec(app) || [])[1] || '';
  const sound = [...block.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
  assert.ok(sound.length >= 10, 'SOUND_KEYS not found in app.js');
  for (const name of sound) assert.ok(WAVE_KEYS[name], 'SOUND_KEYS has ' + name + ', which the table has not');
  // The files and projects keys are in FILE_KEYS, which works from inside a box too.
  const fileBlock = (/const FILE_KEYS = \{([\s\S]*?)\n {2}\};/.exec(app) || [])[1] || '';
  const files = [...fileBlock.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
  assert.deepEqual(files.slice().sort(), Object.keys(Keys.FILES).sort(), 'FILE_KEYS in app.js');
  // And the keys for the row of tabs are in TAB_KEYS.
  const tabBlock = (/const TAB_KEYS = \{([\s\S]*?)\n {2}\};/.exec(app) || [])[1] || '';
  const tabs = [...tabBlock.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
  assert.equal(tabs.length, 3);
  // Alt and a letter open a menu: shared/menubar.js does that from the page's
  // data-access letters (tests/menus.test.js in Kajiba's root holds them to the table).
  const menus = Object.keys(WAVE_KEYS).filter((name) => /^menu[A-Z]/.test(name));
  const missing = Object.keys(WAVE_KEYS).filter((name) => !sound.includes(name) && !files.includes(name) && !tabs.includes(name) && !menus.includes(name) && !all.includes("'" + name + "'"));
  assert.deepEqual(missing, [], 'nothing in the page does these');
});

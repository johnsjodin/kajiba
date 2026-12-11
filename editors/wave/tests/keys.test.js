'use strict';
// Wave's shortcut table: which key press is which action. The help page and the
// buttons are checked against the same table in help.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Keys = require('../../../shared/keys.js');
const { WAVE_KEYS, COMPOSE_KEYS, SOUND_KEYS, MIX_KEYS, TABLES, BUTTONS } = require('../src/keys.js');
const Typing = require('../src/typing.js');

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

test('no combination is in a mode\'s table twice, and what every mode has is the same in all of them', () => {
  assert.deepEqual(Object.keys(TABLES), ['edit', 'compose', 'sound', 'mix']);
  for (const table of Object.values(TABLES)) {
    assert.deepEqual(Keys.clashes(table), []);
    for (const name of [...Object.keys(Keys.COMMON), ...Object.keys(Keys.FILES), ...Object.keys(Keys.MENUS), 'modeEdit', 'modeCompose', 'modeSound', 'playSong', 'closeMenu']) {
      assert.deepEqual(table[name].keys, WAVE_KEYS[name].keys, name);
    }
  }
  // Alt and a letter is the same menu in every mode.
  const menus = new Map();
  for (const table of Object.values(TABLES)) {
    for (const { action, key } of Keys.all(table).filter((one) => /^Alt\+/.test(one.key))) {
      assert.ok(!menus.has(key) || menus.get(key) === action, key);
      menus.set(key, action);
    }
  }
});

test('a key held down in Compose repeats only what moves something', () => {
  const repeats = Object.keys(COMPOSE_KEYS).filter((name) => COMPOSE_KEYS[name].repeats);
  for (const name of ['paste', 'cut', 'duplicate', 'put', 'record', 'noteBox', 'delete', 'quantize', 'play']) assert.ok(!repeats.includes(name), name);
  for (const name of ['earlier', 'higher', 'longer', 'barUp', 'octaveUp']) assert.ok(repeats.includes(name), name);
});

test('in Compose and Sound no letter or digit alone is a shortcut, since they play the piano', () => {
  for (const { key } of [...Keys.all(COMPOSE_KEYS), ...Keys.all(SOUND_KEYS)]) {
    if (/^[A-Z0-9]$/.test(key)) assert.fail(key);
  }
  assert.ok(Typing.stepOf('KeyZ') === 0);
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
  for (const [name, entry] of [...Object.entries(WAVE_KEYS), ...Object.entries(COMPOSE_KEYS)]) {
    assert.ok(entry.keys.length > 0, name);
    assert.ok(typeof entry.does === 'string' && entry.does.length > 3, name);
  }
});

test('the buttons named here do actions that are in the table', () => {
  for (const [id, action] of Object.entries(BUTTONS)) assert.ok(WAVE_KEYS[action] || COMPOSE_KEYS[action], id + ': ' + action);
});

test('the page does something with every action in the table', () => {
  // The actions on the sound are the keys of SOUND_KEYS; the others have a handler that names them.
  const src = path.join(__dirname, '..', 'src');
  const app = fs.readFileSync(path.join(src, 'app.js'), 'utf8');
  const read = (folder) => fs.readdirSync(path.join(src, folder)).map((f) => fs.readFileSync(path.join(src, folder, f), 'utf8')).join('\n');
  const compose = read('compose');
  const all = app + read('edit');
  const namesIn = (code, name) => {
    const block = (new RegExp('const ' + name + ' = \\{([\\s\\S]*?)\\n {2}\\};').exec(code) || [])[1] || '';
    return [...block.matchAll(/^ {4}(\w+)[:,]/gm)].map((m) => m[1]);
  };
  const sound = namesIn(app, 'SOUND_KEYS');
  assert.ok(sound.length >= 10, 'SOUND_KEYS not found in app.js');
  for (const name of sound) assert.ok(WAVE_KEYS[name], 'SOUND_KEYS has ' + name + ', which the table has not');
  // The files and projects keys are in FILE_KEYS, which works from inside a box too.
  const files = namesIn(app, 'FILE_KEYS');
  assert.deepEqual(files.slice().sort(), Object.keys(Keys.FILES).sort(), 'FILE_KEYS in app.js');
  // And the keys for the row of tabs are in TAB_KEYS.
  const tabs = namesIn(app, 'TAB_KEYS');
  assert.equal(tabs.length, 3);
  // The modes and the song are the same in every mode, and what Compose does is in its own list.
  const modes = namesIn(app, 'MODE_KEYS');
  assert.deepEqual(modes, ['modeEdit', 'modeCompose', 'modeSound', 'modeMix', 'playSong']);
  // What Sound does is some of what Compose does, and Mix has the same keys and one more.
  assert.deepEqual(Object.keys(MIX_KEYS).sort(), [...Object.keys(SOUND_KEYS).filter((name) => name !== 'menuPreset'), 'toEffect'].sort());
  assert.match(read('mix'), /\btoEffect: \(\) => App\.toEffect\(true\)/);
  const shared = [.../const SHARED = \[([^\]]*)\]/.exec(compose)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(shared.slice().sort(), Object.keys(SOUND_KEYS).filter((name) => ![...files, ...modes, ...Object.keys(Keys.COMMON), ...Object.keys(Keys.MENUS), 'closeMenu'].includes(name) && !/^menu[A-Z]/.test(name)).sort());
  const does = namesIn(compose, 'DOES');
  // Settings is shared/settings.js's own, in every mode and every editor.
  const elsewhere = new Set([...files, ...modes, 'undo', 'redo', 'help', 'settings', 'closeMenu']);
  assert.deepEqual(does.slice().sort(), Object.keys(COMPOSE_KEYS).filter((name) => !elsewhere.has(name) && !/^menu[A-Z]/.test(name)).sort());
  // Alt and a letter open a menu: shared/menubar.js does that from the page's
  // data-access letters (tests/menus.test.js in Kajiba's root holds them to the table).
  const menus = Object.keys(WAVE_KEYS).filter((name) => /^menu[A-Z]/.test(name));
  const missing = Object.keys(WAVE_KEYS).filter((name) => name !== 'settings' && !sound.includes(name) && !files.includes(name) && !modes.includes(name) && !tabs.includes(name) && !menus.includes(name) && !all.includes("'" + name + "'"));
  assert.deepEqual(missing, [], 'nothing in the page does these');
});

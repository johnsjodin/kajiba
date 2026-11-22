'use strict';
// The shortcut a menu command shows beside it (data-key, drawn by
// shared/kajiba.css) is the one its hover text ends with, and the File menus
// of Bloom and Wave hold the same five commands (design: "Menyn").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const page = (editor) => fs.readFileSync(path.join(__dirname, '..', 'editors', editor, 'index.html'), 'utf8');
const buttons = (html) => [...html.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].map((m) => ({
  id: (/\bid="([^"]+)"/.exec(m[1]) || [])[1],
  key: (/\bdata-key="([^"]+)"/.exec(m[1]) || [])[1],
  title: (/\btitle="([^"]+)"/.exec(m[1]) || [])[1] || '',
  text: m[2],
}));
const fileMenu = (html) => buttons(html.slice(html.indexOf('id="menu-file"'), html.indexOf('</details>', html.indexOf('id="menu-file"'))));

test('a shortcut shown in a menu is the one the hover text ends with', () => {
  for (const editor of ['cut', 'bloom', 'wave']) {
    for (const b of buttons(page(editor)).filter((x) => x.key)) {
      assert.ok(b.title.endsWith('(' + b.key + ')'), editor + ' ' + b.id + ': "' + b.title + '" does not end with (' + b.key + ')');
    }
  }
});

test('Undo and Redo name every key they have, in all three editors', () => {
  const Keys = require('../shared/keys.js');
  for (const editor of ['cut', 'bloom', 'wave']) {
    const all = buttons(page(editor));
    for (const [id, action] of [['btn-undo', 'undo'], ['btn-redo', 'redo']]) {
      const b = all.find((x) => x.id === id);
      for (const key of Keys.COMMON[action].keys) assert.ok(b.title.includes(key), editor + ' ' + id + ': "' + b.title + '" leaves out ' + key);
    }
  }
});

test('the File menus of Bloom and Wave hold the five file commands, each with its shortcut', () => {
  const FIVE = [['Open file', 'Ctrl+O'], ['Open project', 'Ctrl+Shift+O'], ['Save project', 'Ctrl+S'], ['Save project as', 'Ctrl+Shift+S'], ['Export', 'Ctrl+Shift+E']];
  for (const editor of ['bloom', 'wave']) {
    const got = fileMenu(page(editor)).map((b) => [b.text.replace(/^Export \w+$/, 'Export'), b.key]);
    assert.deepEqual(got, FIVE, editor);
  }
});

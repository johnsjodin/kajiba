'use strict';
// The menu bar of the three editors (design: "Menyn"; John, 2026-11-22: file
// commands belong in the menu bar, with the usual Alt shortcuts):
// - the shortcut a command shows beside it (data-key, drawn by shared/kajiba.css)
//   is the first key its hover text names;
// - File holds the same five commands everywhere, Edit has Undo and Redo, and
//   no file or edit command is a button outside the menus any more;
// - the Alt letters on the page (data-access) are the ones in the editor's table.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Keys = require('../shared/keys.js');
const Menus = require('../shared/menubar.js');

const EDITORS = ['cut', 'bloom', 'wave'];
const page = (editor) => fs.readFileSync(path.join(__dirname, '..', 'editors', editor, 'index.html'), 'utf8');
const TABLES = {
  cut: require('../editors/cut/src/keys.js').TABLE,
  bloom: require('../editors/bloom/src/keys.js').BLOOM_KEYS,
  wave: { ...require('../editors/wave/src/keys.js').WAVE_KEYS, ...require('../editors/wave/src/keys.js').COMPOSE_KEYS, ...require('../editors/wave/src/keys.js').SOUND_KEYS }, // the menus of all its modes
};
const buttons = (html) => [...html.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].map((m) => ({
  id: (/\bid="([^"]+)"/.exec(m[1]) || [])[1],
  mode: (/\bdata-mode="([^"]+)"/.exec(m[1]) || [])[1],
  key: (/\bdata-key="([^"]+)"/.exec(m[1]) || [])[1],
  title: (/\btitle="([^"]+)"/.exec(m[1]) || [])[1] || '',
  text: m[2],
}));
const menu = (html, id) => {
  const at = html.indexOf('id="' + id + '"');
  return at < 0 ? '' : html.slice(at, html.indexOf('</details>', at));
};
const bar = (html) => html.slice(html.indexOf('<nav id="menus"'), html.indexOf('</nav>', html.indexOf('<nav id="menus"')));
const header = (html) => html.slice(html.indexOf('<header>'), html.indexOf('</header>'));

test('a shortcut shown in a menu is the first key its hover text names', () => {
  for (const editor of EDITORS) {
    for (const b of buttons(page(editor)).filter((x) => x.key)) {
      const named = (/\(([^()]*)\)$/.exec(b.title) || [])[1] || '';
      assert.equal(named.split(/, | or /)[0], b.key, editor + ' ' + b.id + ': "' + b.title + '"');
    }
  }
});

test('File holds the five file commands and Edit undo and redo, in all three, each with its shortcut', () => {
  const FIVE = [['Open file', 'Ctrl+O'], ['Open project', 'Ctrl+Shift+O'], ['Save project', 'Ctrl+S'], ['Save project as', 'Ctrl+Shift+S'], ['Export', 'Ctrl+Shift+E']];
  for (const editor of EDITORS) {
    const html = page(editor);
    // Bloom's Characters has its own in their place (src/characters.js), and they are held to the same order below.
    const file = buttons(menu(html, 'menu-file')).filter((b) => b.mode !== 'characters').map((b) => [b.text.replace(/^Export \w+$/, 'Export'), b.key]);
    assert.deepEqual(file.slice(0, 5), FIVE, editor + ' File');
    // After them, only other ways to write files (Bloom's Save each layer), then Close project (docs/first-run.md), and Settings
    // last (docs/settings.md).
    assert.deepEqual(file[file.length - 1], ['Settings', 'Ctrl+,'], editor + ' File: Settings last');
    assert.deepEqual(file[file.length - 2], ['Close project', undefined], editor + ' File: Close project before it');
    assert.deepEqual(file.slice(5, -2).map(([text]) => text).filter((text) => !/^Save /.test(text)), [], editor + ' File');
    assert.match(html, /<script src="\.\.\/\.\.\/shared\/settings\.js"><\/script>/, editor + ': the Settings window\'s script');
    const edit = buttons(menu(html, 'menu-edit')).filter((b) => b.mode !== 'characters').map((b) => b.text);
    assert.deepEqual(edit.slice(0, 2), ['Undo', 'Redo'], editor + ' Edit');
  }
});

test('Characters in Bloom has file commands and undo of its own, on the same keys', () => {
  const own = (id) => buttons(menu(page('bloom'), id)).filter((b) => b.mode === 'characters').map((b) => [b.text, b.key]);
  assert.deepEqual(own('menu-file'), [['New character', 'Ctrl+N'], ['Open character', 'Ctrl+O'], ['Save character', 'Ctrl+S'], ['Save character as', 'Ctrl+Shift+S'], ['Export sprites', 'Ctrl+Shift+E']]);
  assert.deepEqual(own('menu-edit'), [['Undo', 'Ctrl+Z'], ['Redo', 'Ctrl+Y']]);
});

test('no file or edit command is a button in the header outside the menu bar', () => {
  const COMMANDS = ['Open file', 'Open project', 'Save project', 'Save project as', 'Export', 'Undo', 'Redo', 'Copy', 'Paste', 'Copy frame'];
  for (const editor of EDITORS) {
    const html = header(page(editor));
    const outside = html.replace(bar(html), '');
    assert.deepEqual(buttons(outside).filter((b) => COMMANDS.includes(b.text)).map((b) => b.id), [], editor);
  }
});

// Help is the last menu in all three: the help (F1) and today's error log (John, 2026-12-09).
test('Help is the last menu in all three, with Help (F1) and Error log', () => {
  for (const editor of EDITORS) {
    const html = bar(page(editor));
    const menus = [...html.matchAll(/<details class="menu"[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(menus[menus.length - 1], 'menu-help', editor + ': Help last');
    assert.match(html, /<\/details>\s*$/, editor + ': nothing after it');
    assert.match(menu(html, 'menu-help'), /<summary [^>]*><span class="ak">H<\/span>elp<\/summary>/, editor);
    assert.deepEqual(buttons(menu(html, 'menu-help')).map((b) => [b.id, b.text, b.key]),
      [['btn-help', 'Help', 'F1'], ['btn-error-log', 'Error log', undefined]], editor);
    assert.match(page(editor), /<script src="\.\.\/\.\.\/shared\/help-menu\.js"><\/script>/, editor + ': the menu\'s script');
  }
});

test('the Alt letters on the page are the ones in the editor\'s table, and none is taken twice', () => {
  for (const editor of EDITORS) {
    const html = bar(page(editor));
    const onPage = [...html.matchAll(/data-access="(\w)"/g)].map((m) => 'Alt+' + m[1].toUpperCase()).sort();
    const inTable = Keys.all(TABLES[editor]).map(({ key }) => key).filter((key) => Menus.letterOf(key)).sort();
    assert.deepEqual(onPage, inTable, editor);
    assert.equal(new Set(onPage).size, onPage.length, editor + ': a letter twice');
    // Each letter is the one underlined in its heading.
    for (const m of html.matchAll(/data-access="(\w)"[^>]*>(?:\s*<summary[^>]*>)?([^<]*)<span class="ak">(\w)<\/span>/g)) {
      assert.equal(m[3].toLowerCase(), m[1], editor + ': ' + m[0].slice(0, 60));
    }
    // Wave has a table for each mode, and its own tests hold them apart.
    if (editor !== 'wave') assert.deepEqual(Keys.clashes(TABLES[editor]), [], editor);
  }
});

test('menubar: Alt and a letter, and stepping round the ends', () => {
  assert.equal(Menus.letterOf('Alt+F'), 'F');
  for (const not of ['F', 'Ctrl+Alt+F', 'Alt+Shift+F', 'Alt+Wheel', 'Alt+Click', '', null]) assert.equal(Menus.letterOf(not), null, String(not));
  assert.equal(Menus.around(0, 3, -1), 2);
  assert.equal(Menus.around(2, 3, 1), 0);
  assert.equal(Menus.around(0, 0, 1), -1);
});

test('menubar: a click right after pointing opened a menu keeps it, a later one closes it', () => {
  assert.equal(Menus.sameMove(0), true);
  assert.equal(Menus.sameMove(Menus.SAME_MOVE_MS - 1), true);
  assert.equal(Menus.sameMove(Menus.SAME_MOVE_MS), false, 'half a second later is a click of its own');
  assert.equal(Menus.sameMove(5000), false);
  assert.equal(Menus.sameMove(-1), false, 'a clock that went back is not the same movement');
});

// Alt and the letter go to the first thing in a menu: a box (data-focus, with its text chosen) or a command the arrows
// go on from. Otherwise the keyboard stays on the heading (UX reviews 2026-12-05 and 2026-12-06: Song, Generate,
// Channels and Split). Read from the pages, so that a new menu is never left out.
test('a menu opens with the keyboard on its first box (data-focus) or on a command, in all three', () => {
  const wrong = [];
  let count = 0;
  for (const editor of EDITORS) {
    const html = bar(page(editor));
    for (const [, attrs, inner] of html.matchAll(/<details\b([^>]*\bclass="menu"[^>]*)>([\s\S]*?)<\/details>/g)) {
      const id = (/\bid="([^"]+)"/.exec(attrs) || [])[1], focus = (/\bdata-focus="([^"]+)"/.exec(attrs) || [])[1];
      const first = /<(input|select|textarea|button)\b([^>]*)>/.exec(inner.slice(inner.indexOf('</summary>')));
      if (!first) continue;
      const firstId = (/\bid="([^"]+)"/.exec(first[2]) || [])[1];
      // A choice first (Wave's Generate: Tone or Game sound) is a place to start, as a box is: data-focus names its pressed button.
      const choice = first[1] === 'button' && /aria-pressed="true"/.test(first[2]) && focus === firstId;
      if (first[1] === 'button' ? !/\bclass="[^"]*\bmenu-item\b/.test(first[2]) && !choice : focus !== firstId) {
        wrong.push(editor + ' ' + id + (first[1] === 'button' ? ': its first button is no command (.menu-item)' : ': data-focus="' + firstId + '"'));
      }
      count++;
    }
  }
  // Bloom's, which nothing is built in unasked (John): put to him 2026-12-06. Any other menu in Bloom is held to it. One that
  // is put right turns this red: take its line away here.
  const ASKED = ['bloom menu-image: data-focus="scale-w"', 'bloom menu-canvas: data-focus="add-left"', 'bloom menu-crop: data-focus="crop-x"',
    'bloom menu-batch: its first button is no command (.menu-item)'];
  assert.deepEqual(wrong, ASKED);
  assert.ok(count > 15, 'it finds the menus: ' + count);
});

test('menubar: every editor closes a menu on a click outside it; Bloom keeps Crop for the picture', () => {
  for (const editor of ['cut', 'bloom', 'wave']) {
    const page = fs.readFileSync(path.join(__dirname, '..', 'editors', editor, 'index.html'), 'utf8');
    assert.match(page, /<nav id="menus"[^>]*data-dismiss="outside"/, editor);
  }
  const bloom = fs.readFileSync(path.join(__dirname, '..', 'editors', 'bloom', 'index.html'), 'utf8');
  assert.match(bloom, /id="menu-crop"[^>]*data-stay-for="#view"/);
});

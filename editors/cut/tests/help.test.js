'use strict';
// Keeps help.html in step with the app: every control in index.html is
// explained in the help under the name it has on the page, and the help does
// not describe controls that are gone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Keys = require('../../../shared/keys.js');
const CutKeys = require('../src/keys.js');

const { TABLE, BUTTONS } = CutKeys;

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');
const page = read('index.html');
const help = fs.existsSync(path.join(__dirname, '..', 'help.html')) ? read('help.html') : '';
const text = (html) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// The controls of the page: buttons, boxes, lists and tick boxes. File pickers
// are hidden helpers of their buttons, and the Help link explains itself.
const controls = [...page.matchAll(/<(button|select|input)\b([^>]*)>/g)]
  .filter((m) => !/type="file"/.test(m[2]))
  .map((m) => (/\bid="([^"]+)"/.exec(m[2]) || [])[1])
  .filter(Boolean);

// The name a control has on the page: a button's own text, or its label's.
function nameOf(id) {
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const button = new RegExp('<button\\b[^>]*\\bid="' + esc + '"[^>]*>([^<]*)</button>').exec(page);
  if (button) return text(button[1]);
  const after = new RegExp('<label\\b[^>]*>\\s*<input\\b[^>]*\\bid="' + esc + '"[^>]*>([^<]*)</label>').exec(page);
  if (after && text(after[1])) return text(after[1]);
  const before = new RegExp('<label\\b[^>]*>([^<]*)<(?:input|select)\\b[^>]*\\bid="' + esc + '"').exec(page);
  if (before && text(before[1])) return text(before[1]);
  const forLabel = new RegExp('<label\\b[^>]*\\bfor="' + esc + '"[^>]*>([^<]*)</label>').exec(page);
  if (forLabel) return text(forLabel[1]);
  return null;
}

// The help's entries: <dt data-for="id id">Name, Name</dt>.
const entries = [...help.matchAll(/<dt\b[^>]*\bdata-for="([^"]+)"[^>]*>([\s\S]*?)<\/dt>/g)]
  .map((m) => ({ ids: m[1].trim().split(/\s+/), names: text(m[2]).split(/,\s+/) }));
const explained = new Set(entries.flatMap((e) => e.ids));

test('there is a help page', () => {
  assert.ok(help.length > 0, 'help.html is missing');
});

test('the page has controls to explain, and this test finds them', () => {
  assert.ok(controls.length >= 30, 'only ' + controls.length + ' controls found in index.html');
  for (const id of ['btn-open', 'fps', 'trim-first', 'reverse', 'speed', 'export-format', 'btn-export']) assert.ok(controls.includes(id), id);
  assert.strictEqual(nameOf('btn-open'), 'Open file');
  assert.strictEqual(nameOf('btn-save-project-as'), 'Save project as');
  assert.strictEqual(nameOf('fps'), 'Frame rate');
  assert.strictEqual(nameOf('trim-first'), 'First frame');
  assert.strictEqual(nameOf('reverse'), 'Play this clip backwards');
  assert.strictEqual(nameOf('speed'), 'Speed of this clip');
});

test('every control on the page is explained in the help', () => {
  const missing = controls.filter((id) => !explained.has(id));
  assert.deepStrictEqual(missing, [], 'not in help.html: ' + missing.join(', '));
});

test('the help explains nothing that is not on the page', () => {
  const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const gone = [...explained].filter((id) => !ids.has(id));
  assert.deepStrictEqual(gone, [], 'in help.html but not on the page: ' + gone.join(', '));
});

test('the help calls every control what the page calls it', () => {
  const wrong = [];
  for (const entry of entries) {
    if (entry.names.length !== entry.ids.length) {
      wrong.push(entry.ids.join(' ') + ': ' + entry.names.length + ' names for ' + entry.ids.length + ' controls');
      continue;
    }
    entry.ids.forEach((id, i) => {
      const name = nameOf(id);
      if (name !== null && name !== entry.names[i]) wrong.push(id + ' is "' + name + '" on the page and "' + entry.names[i] + '" in the help');
    });
  }
  assert.deepStrictEqual(wrong, []);
});

test('every link inside the help leads somewhere, and every section is in the contents', () => {
  const ids = new Set([...help.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const dead = [...help.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((id) => !ids.has(id));
  assert.deepStrictEqual(dead, []);
  const nav = (/<nav\b[\s\S]*?<\/nav>/.exec(help) || [''])[0];
  const sections = [...help.matchAll(/<h2\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(sections.length >= 6, 'sections found: ' + sections.length);
  assert.deepStrictEqual(sections.filter((id) => !nav.includes('href="#' + id + '"')), []);
});

test('the help has worked examples: several workflows, each with numbered steps', () => {
  const flows = [...help.matchAll(/<section\b[^>]*class="flow"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.ok(flows.length >= 5, 'workflows found: ' + flows.length);
  for (const flow of flows) {
    assert.ok(/<h3\b/.test(flow[1]), 'a workflow has no heading');
    const steps = (/<ol\b[\s\S]*?<\/ol>/.exec(flow[1]) || [''])[0].match(/<li\b/g) || [];
    assert.ok(steps.length >= 3, 'a workflow has ' + steps.length + ' steps');
  }
});

test('the page opens the help: Help in the Help menu, and F1', () => {
  assert.match(page, /<details class="menu"[^>]*id="menu-help"[^>]*>[\s\S]*<button id="btn-help"[^>]*>Help<\/button>[\s\S]*<\/details>\s*<\/nav>/);
  assert.deepStrictEqual(TABLE.help.keys, ['F1']);
  assert.deepStrictEqual(TABLE.menuHelp.keys, ['Alt+H']);
  assert.match(read('src/app.js'), /action === 'help'\) \{[^}]*\$\('btn-help'\)\.click\(\)/);
});

// ---------- the keyboard: help.html and the hover texts against src/keys.js ----------

// A key combination as the help writes it: <kbd>Ctrl</kbd>+<kbd>Z</kbd>.
const kbd = (combo) => combo.split('+').map((k) => '<kbd>' + k + '</kbd>').join('+');
const keysSection = (/<h2 id="keys">[\s\S]*?(?=<h2\b)/.exec(help) || [''])[0];
// Keys the help's table names that are not shortcuts of the table: Enter
// belongs to the number box it is pressed in.
const NOT_SHORTCUTS = ['Enter'];

test('Cut\'s shortcut table has no key twice, and every action says what it does', () => {
  assert.deepStrictEqual(Keys.clashes(TABLE), []);
  for (const [action, entry] of Object.entries(TABLE)) assert.ok(entry.does && entry.keys.length, action);
  for (const action of ['undo', 'redo', 'clipStart', 'clipEnd', 'remove']) assert.ok(TABLE[action], action);
  assert.deepStrictEqual(TABLE.redo.keys, ['Ctrl+Y', 'Ctrl+Shift+Z']);
  assert.deepStrictEqual(TABLE.clipStart.keys, ['Up']);
  assert.deepStrictEqual(TABLE.clipEnd.keys, ['Down']);
  assert.deepStrictEqual(TABLE.remove.keys, ['Delete']);
});

test('every key in Cut\'s table is in the help\'s keyboard section', () => {
  assert.ok(keysSection.includes('<table>'), 'no keyboard section found');
  const missing = Keys.all(TABLE).filter(({ key }) => !keysSection.includes(kbd(key))).map(({ action, key }) => action + ': ' + key);
  assert.deepStrictEqual(missing, []);
});

test('the help\'s keyboard table names no key the app does not have', () => {
  const known = new Set(Keys.all(TABLE).map(({ key }) => key).concat(NOT_SHORTCUTS));
  const cells = [...keysSection.matchAll(/<tr><td>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
  assert.ok(cells.length >= 10, 'rows found: ' + cells.length);
  const combos = cells.flatMap((cell) => [...cell.matchAll(/<kbd>[^<]+<\/kbd>(?:\+<kbd>[^<]+<\/kbd>)*/g)].map((m) => text(m[0])));
  assert.deepStrictEqual(combos.filter((c) => !known.has(c)), []);
});

// The hover text of every element, by id.
const titles = new Map([...page.matchAll(/<[a-z]+\b([^>]*\bid="([^"]+)"[^>]*)>/g)]
  .map((m) => [m[2], (/\btitle="([^"]*)"/.exec(m[1]) || [])[1]]).filter(([, title]) => title !== undefined));

test('a button that has a shortcut names it at the end of its hover text', () => {
  const wrong = [];
  for (const [id, action] of Object.entries(BUTTONS)) {
    assert.ok(TABLE[action], id + ' points at ' + action);
    const title = titles.get(id);
    if (!title || !title.endsWith(CutKeys.hint(action))) wrong.push(id + ': "' + title + '" should end with "' + CutKeys.hint(action) + '"');
  }
  assert.deepStrictEqual(wrong, []);
  assert.strictEqual(titles.get('btn-redo'), 'Redo (Ctrl+Y or Ctrl+Shift+Z)');
});

test('no hover text names a shortcut the table does not give its control', () => {
  const combo = /^(?:(?:Ctrl|Alt|Shift)\+)*(?:[A-Z0-9]|F\d+|Space|Left|Right|Up|Down|Home|End|Delete|Enter|Escape)( arrow)?$/;
  const wrong = [];
  for (const [id, title] of titles) {
    const end = /\(([^()]+)\)$/.exec(title);
    if (!end || !end[1].split(' or ').every((k) => combo.test(k))) continue;
    if (!BUTTONS[id] || end[0] !== CutKeys.hint(BUTTONS[id]).trim()) wrong.push(id + ': ' + title);
  }
  assert.deepStrictEqual(wrong, []);
});

test('the help entry of a button with a shortcut names its keys', () => {
  const blocks = [...help.matchAll(/<dt\b[^>]*\bdata-for="([^"]+)"[^>]*>[\s\S]*?<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)];
  const wrong = [];
  for (const [id, action] of Object.entries(BUTTONS)) {
    const block = blocks.find((m) => m[1].split(/\s+/).includes(id));
    if (!block) continue; // the Help link explains itself
    for (const key of TABLE[action].keys) if (!block[2].includes(kbd(key))) wrong.push(id + ': ' + key);
  }
  assert.deepStrictEqual(wrong, []);
});

test('the line under the picture names the keys that move and edit', () => {
  const line = text((/<p id="help">([\s\S]*?)<\/p>/.exec(page) || ['', ''])[1]);
  for (const word of ['Left and Right', 'Shift', 'Up and Down', 'Space', 'I and O', 'Delete', 'Ctrl+Z']) assert.ok(line.includes(word), word);
});

test('the help is written the way the rest of the app is: no long dashes', () => {
  assert.ok(!/—/.test(help));
});

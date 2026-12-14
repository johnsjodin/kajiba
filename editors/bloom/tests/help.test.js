'use strict';
// Keeps help.html in step with the app: every control in index.html is
// explained in the help under the name it has on the page, and the help does
// not describe controls that are gone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Keys = require('../../../shared/keys.js');
const { BLOOM_KEYS, VIEWER_KEYS } = require('../src/keys.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');
const page = read('index.html');
const help = fs.existsSync(path.join(__dirname, '..', 'help.html')) ? read('help.html') : '';
const text = (html) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// The controls of the page: buttons, boxes, sliders, lists and tick boxes.
// File pickers are hidden helpers of their buttons, and the Help link explains
// itself. The rows of the layer list are built by the app, not written in
// index.html; the help describes them in the text under Layers.
const controls = [...page.matchAll(/<(button|select|input)\b([^>]*)>/g)]
  .filter((m) => !/type="file"/.test(m[2]))
  .map((m) => (/\bid="([^"]+)"/.exec(m[2]) || [])[1])
  .filter(Boolean);

// Controls with no name written on the page: each stands right after the
// control it belongs to and is named only for a screen reader (aria-label).
// The help calls them by that name. Nothing else may be listed here: a new
// control gets a label on the page.
const UNNAMED = [
  'export-quality', // the quality box between the Export as list and the % sign
  'color-hex',    // the hex box beside the Colour swatch
];

const esc = (id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The name a control has on the page: a button's own text, or its label's.
function visibleName(id) {
  const e = esc(id);
  const button = new RegExp('<button\\b[^>]*\\bid="' + e + '"[^>]*>((?:[^<]|</?span\\b[^>]*>)*)</button>').exec(page);
  if (button) return text(button[1]);
  // <label><input id> Name</label>: a tick box.
  const after = new RegExp('<label\\b[^>]*>\\s*<input\\b[^>]*\\bid="' + e + '"[^>]*>([^<]*)</label>').exec(page);
  if (after && text(after[1])) return text(after[1]);
  // <label>Name <input id>, <label>Name <select id>, <label>Name <textarea id>, and a slider: <label>Name <span class="slider"><input id>.
  const before = new RegExp('<label\\b[^>]*>([^<]*)(?:<span class="slider">)?<(?:input|select|textarea)\\b[^>]*\\bid="' + e + '"').exec(page);
  if (before && text(before[1])) return text(before[1]);
  // <label><span id="...">Name</span> <input id>: a name the app rewrites (Value, Percent, Pixels).
  const span = new RegExp('<label\\b[^>]*>\\s*<span\\b[^>]*>([^<]*)</span>\\s*<input\\b[^>]*\\bid="' + e + '"').exec(page);
  if (span && text(span[1])) return text(span[1]);
  const forLabel = new RegExp('<label\\b[^>]*\\bfor="' + e + '"[^>]*>([^<]*)</label>').exec(page);
  if (forLabel && text(forLabel[1])) return text(forLabel[1]);
  // <input id aria-labelledby="other">: named by another control's text beside it (a tab's tick, by its tab).
  const tag = new RegExp('<input\\b[^>]*\\bid="' + e + '"[^>]*>').exec(page);
  const by = tag && /\baria-labelledby="([^"\s]+)"/.exec(tag[0]);
  if (by && by[1] !== id) return visibleName(by[1]);
  return null;
}

function ariaName(id) {
  const tag = new RegExp('<(?:input|select|button)\\b[^>]*\\bid="' + esc(id) + '"[^>]*>').exec(page);
  const label = tag && /\baria-label="([^"]+)"/.exec(tag[0]);
  return label ? label[1] : null;
}

const nameOf = (id) => visibleName(id) || (UNNAMED.includes(id) ? ariaName(id) : null);

// The help's entries: <dt data-for="id id">Name, Name</dt>. Some names have a
// comma of their own ("Soft edge, pixels"), so the names are not split: the
// whole heading is compared with the controls' names joined by ", ".
const entries = [...help.matchAll(/<dt\b[^>]*\bdata-for="([^"]+)"[^>]*>([\s\S]*?)<\/dt>/g)]
  .map((m) => ({ ids: m[1].trim().split(/\s+/), heading: text(m[2]) }));
const explained = new Set(entries.flatMap((e) => e.ids));

test('there is a help page', () => {
  assert.ok(help.length > 0, 'help.html is missing');
});

test('the page has controls to explain, and this test finds them and their names', () => {
  assert.ok(controls.length >= 100, 'only ' + controls.length + ' controls found in index.html');
  assert.strictEqual(new Set(controls).size, controls.length, 'an id is used twice');
  const expected = {
    'btn-file-open': 'Open file',                  // a command in the File menu
    'scale-w': 'Width',                       // a box in its label
    'scale-keep': 'Keep proportions',         // a tick box before its text
    'add-fill': 'Fill the new area with',     // a list in its label
    'batch-value': 'Value',                   // a box named by a span the app rewrites
    'export-format': 'Export as',             // a list with a label for= it
    'btn-project-save-as': 'Save project as', // a command in the File menu
    'layer-opacity': 'Opacity',               // a slider
    'layer-blend': 'Blend mode',
    'brush-size': 'Size',
    'color': 'Colour',
    'sel-feather': 'Soft edge, pixels',       // a name with a comma in it
    'xf-angle': 'Turn, degrees',
    'adj-red': 'Cyan to red',
    'curve-channel': 'Channel',
    'mat-mode': 'Remove it',
    'mat-clean': 'Take the colour out of the outline',
    'fx-gap': 'Scanline every',
    'mask-invert': 'Black where it is painted',
    'btn-zoom-100': '100%',
    'export-quality': 'Quality',              // named for a screen reader only
    'color-hex': 'Colour as hex',
  };
  for (const id of Object.keys(expected)) {
    assert.ok(controls.includes(id), id + ' is not found as a control');
    assert.strictEqual(nameOf(id), expected[id], id);
  }
});

test('every control has a name on the page, but for the listed few', () => {
  const nameless = controls.filter((id) => visibleName(id) === null);
  assert.deepStrictEqual(nameless.sort(), UNNAMED.slice().sort());
  for (const id of UNNAMED) assert.ok(ariaName(id), id + ' has no aria-label to be called by');
});

test('every control on the page is explained in the help', () => {
  const missing = controls.filter((id) => !explained.has(id));
  assert.deepStrictEqual(missing, [], 'not in help.html: ' + missing.join(', '));
});

test('the help explains nothing that is not on the page, and nothing twice', () => {
  const ids = new Set([...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const gone = [...explained].filter((id) => !ids.has(id));
  assert.deepStrictEqual(gone, [], 'in help.html but not on the page: ' + gone.join(', '));
  const all = entries.flatMap((e) => e.ids);
  assert.deepStrictEqual(all.filter((id, i) => all.indexOf(id) !== i), [], 'explained twice');
});

// Two controls with one name (Save project in the top bar and in the File
// menu) are explained in one entry, and the name is written once.
test('the help calls every control what the page calls it', () => {
  const wrong = [];
  for (const entry of entries) {
    const names = [...new Set(entry.ids.map(nameOf))];
    if (names.includes(null)) {
      wrong.push(entry.ids.join(' ') + ': a control with no name on the page');
      continue;
    }
    if (names.join(', ') !== entry.heading) wrong.push(entry.ids.join(' ') + ' is "' + names.join(', ') + '" on the page and "' + entry.heading + '" in the help');
  }
  assert.deepStrictEqual(wrong, []);
});

test('a name the help writes as a control is a text on the page', () => {
  // Up to the last section, which is the same in all three editors and names the other editors' buttons.
  const own = help.slice(0, help.indexOf('<h2 id="together"'));
  const names = new Set([...own.matchAll(/<span class="ui">([^<]*)<\/span>/g)].map((m) => text(m[1])));
  assert.ok(names.size >= 40, 'names found: ' + names.size);
  const onPage = new Set([...page.matchAll(/>([^<>]+)</g)].map((m) => text(m[1])).filter(Boolean));
  assert.deepStrictEqual([...names].filter((name) => !onPage.has(name)), []);
});

test('every link inside the help leads somewhere, and every section is in the contents', () => {
  const ids = [...help.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(new Set(ids).size, ids.length, 'an id is used twice in help.html');
  const dead = [...help.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((id) => !ids.includes(id));
  assert.deepStrictEqual(dead, []);
  const nav = (/<nav\b[\s\S]*?<\/nav>/.exec(help) || [''])[0];
  const sections = [...help.matchAll(/<h2\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(sections, ['about', 'start', 'reference', 'workflows', 'formats', 'keys', 'limits', 'together']);
  assert.deepStrictEqual(sections.filter((id) => !nav.includes('href="#' + id + '"')), []);
  // The groups of the reference and the workflows are in the contents too.
  const parts = ids.filter((id) => /^(ref|flow)-/.test(id));
  assert.deepStrictEqual(parts.filter((id) => !nav.includes('href="#' + id + '"')), []);
});

test('the help has worked examples: several workflows, each with numbered steps', () => {
  const flows = [...help.matchAll(/<section\b[^>]*class="flow"[^>]*>([\s\S]*?)<\/section>/g)];
  const own = flows.filter((flow) => /\bid="flow-/.test(flow[0].slice(0, flow[0].indexOf('>'))));
  assert.ok(own.length >= 6, 'workflows found: ' + own.length);
  for (const flow of flows) {
    assert.ok(/<h3\b/.test(flow[1]), 'a workflow has no heading');
    const steps = (/<ol\b[\s\S]*?<\/ol>/.exec(flow[1]) || [''])[0].match(/<li\b/g) || [];
    assert.ok(steps.length >= 3, 'a workflow has ' + steps.length + ' steps');
  }
  const examples = help.match(/<p class="example">/g) || [];
  assert.ok(examples.length >= 40, 'examples found: ' + examples.length);
});

test('the page opens the help: Help in the Help menu, last in the menu bar, and F1', () => {
  assert.match(page, /<details class="menu"[^>]*id="menu-help"[^>]*>[\s\S]*<button id="btn-help"[^>]*>Help<\/button>[\s\S]*<\/details>\s*<\/nav>/);
  assert.deepStrictEqual(BLOOM_KEYS.help.keys, ['F1']);
  assert.deepStrictEqual(BLOOM_KEYS.menuHelp.keys, ['Alt+H']);
  assert.match(read('src/app.js'), /act === 'help'/);
  assert.match(help, /<button type="button" id="help-close"[^>]*>Close help<\/button>/, 'shared/help.js closes the window (the suite\'s test is in tests/shell.e2e.test.js)');
});

// The keyboard section of the help, and a key of the table as the help writes
// it: <kbd>Ctrl</kbd>+<kbd>Z</kbd>; the mouse in plain words, <kbd>Alt</kbd>+wheel.
const keysSection = help.slice(help.indexOf('<h2 id="keys"'), help.indexOf('<h2', help.indexOf('<h2 id="keys"') + 1));
const MOUSE = { Click: 'click', Wheel: 'wheel' };
const parts = (key) => (key === '+' ? ['+'] : key.endsWith('++') ? [...key.slice(0, -2).split('+'), '+'] : key.split('+'));
const asHelp = (key) => parts(key).map((part) => MOUSE[part] || '<kbd>' + part + '</kbd>').join('+');

test('the help writes the keys of the table the way the help does', () => {
  assert.strictEqual(asHelp('Ctrl+Shift+Z'), '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>');
  assert.strictEqual(asHelp('Alt+Wheel'), '<kbd>Alt</kbd>+wheel');
  assert.strictEqual(asHelp('+'), '<kbd>+</kbd>');
  assert.strictEqual(asHelp('Ctrl++'), '<kbd>Ctrl</kbd>+<kbd>+</kbd>');
  assert.ok(keysSection.includes('<table>') && !keysSection.includes('id="limits"'), 'the keyboard section is found');
});

test('every key in Bloom\'s table is in the help\'s keyboard section, and none is there twice in the table', () => {
  const missing = Keys.all(BLOOM_KEYS).filter(({ key }) => !keysSection.includes(asHelp(key)));
  assert.deepStrictEqual(missing, []);
  assert.deepStrictEqual(Keys.clashes(BLOOM_KEYS), []);
  assert.ok(Keys.all(BLOOM_KEYS).some(({ action, key }) => action === 'brushSize' && key === 'Alt+Wheel'));
  assert.deepStrictEqual(BLOOM_KEYS.redo.keys, ['Ctrl+Y', 'Ctrl+Shift+Z']);
});

// The picture viewer's own keys (src/keys.js VIEWER_KEYS; code review 2026-12-11-view, 5): a key changed in the table and not in
// the help goes red.
test('every key of the picture viewer is in the help\'s keyboard section, and the viewer\'s paragraph names them', () => {
  const missing = Keys.all(VIEWER_KEYS).filter(({ key }) => !keysSection.includes(asHelp(key)));
  assert.deepStrictEqual(missing, []);
  const paragraph = help.slice(help.indexOf('<b>The picture in a window of its own.</b>'));
  assert.deepStrictEqual(Keys.all(VIEWER_KEYS).filter(({ key }) => !paragraph.slice(0, paragraph.indexOf('</p>')).includes(asHelp(key))), []);
});

test('every key the help\'s keyboard section names is a key of the table', () => {
  const known = new Set([...Keys.all(BLOOM_KEYS), ...Keys.all(VIEWER_KEYS)].map(({ key }) => key));
  const named = [...keysSection.matchAll(/<kbd>[^<]+<\/kbd>(?:\+<kbd>[^<]+<\/kbd>)*(?:\+(?:click|wheel)\b)?/g)]
    .map((m) => m[0].replace(/<\/?kbd>/g, '').replace(/\+click$/, '+Click').replace(/\+wheel$/, '+Wheel'));
  assert.ok(named.length >= 30, 'keys found: ' + named.length);
  assert.deepStrictEqual([...new Set(named)].filter((key) => !known.has(key)), []);
});

test('the help is written the way the rest of the app is: no long dashes', () => {
  assert.ok(!/—/.test(help));
  assert.ok(!/—/.test(read('README.md')));
});

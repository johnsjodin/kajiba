'use strict';
// Keeps help.html in step with the app: every control in index.html is
// explained in the help under the name it has on the page, and the help does
// not describe controls that are gone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');
const page = read('index.html');
const help = fs.existsSync(path.join(__dirname, '..', 'help.html')) ? read('help.html') : '';
const text = (html) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// The controls of the page: buttons, boxes, sliders, lists and tick boxes. File
// pickers are hidden helpers of their buttons, and the Help link explains itself.
const inPage = [...page.matchAll(/<(button|select|input)\b([^>]*)>/g)]
  .filter((m) => !/type="file"/.test(m[2]))
  .map((m) => (/\bid="([^"]+)"/.exec(m[2]) || [])[1])
  .filter(Boolean);
// Sound makes its knobs and sliders from tables (tests/sound.e2e.test.js checks that they are all there).
const MADE = new Map(require('../src/controls.js').everyElement());
MADE.delete('set-track-instrument-drums-tune'); // it is in a lane's head in Compose
const controls = [...inPage, ...MADE.keys()];

// Controls with no text of their own on the page: each stands right beside the
// named control it belongs to and is read by a screen reader through aria-label.
// The help explains each one in the entry of the control named here, under that
// control's name. A new control does not belong in this list: give it a label.
const UNNAMED = {
  'gain-db': 'gain-slider',           // the number box beside the Volume slider
  'len-slider': 'len-percent',        // the slider beside the Percent box
  'pitch-slider': 'pitch-semitones',  // the slider beside the Semitones box
  'mp3-bitrate': 'btn-export-mp3',    // the list of bitrates beside the MP3 button
  'filter-bass': 'filter-bass-on',    // the number box after the tick box Cut bass below
  'filter-treble': 'filter-treble-on', // the number box after the tick box Cut treble above
};

// The name a control has on the page: a button's own text, or its label's.
function ownName(id) {
  if (MADE.has(id)) return MADE.get(id);
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const button = new RegExp('<button\\b[^>]*\\bid="' + esc + '"[^>]*>([^<]*)</button>').exec(page);
  if (button) return text(button[1]) || null;
  const after = new RegExp('<label\\b[^>]*>\\s*<input\\b[^>]*\\bid="' + esc + '"[^>]*>([^<]*)</label>').exec(page);
  if (after && text(after[1])) return text(after[1]);
  const before = new RegExp('<label\\b[^>]*>([^<]*)<(?:input|select)\\b[^>]*\\bid="' + esc + '"').exec(page);
  if (before && text(before[1])) return text(before[1]);
  const forLabel = new RegExp('<label\\b[^>]*\\bfor="' + esc + '"[^>]*>([^<]*)</label>').exec(page);
  if (forLabel && text(forLabel[1])) return text(forLabel[1]);
  return null;
}

const nameOf = (id) => ownName(id) || (UNNAMED[id] ? ownName(UNNAMED[id]) : null);

// The help's entries: <dt data-for="id id">Name, Name</dt>.
const entries = [...help.matchAll(/<dt\b[^>]*\bdata-for="([^"]+)"[^>]*>([\s\S]*?)<\/dt>/g)]
  .map((m) => ({ ids: m[1].trim().split(/\s+/), names: text(m[2]).split(/,\s+/) }));
const explained = new Set(entries.flatMap((e) => e.ids));

test('there is a help page', () => {
  assert.ok(help.length > 0, 'help.html is missing');
});

test('the page has controls to explain, and this test finds them', () => {
  assert.ok(controls.length >= 70, 'only ' + controls.length + ' controls found in index.html');
  for (const id of ['btn-open', 'gen-wave', 'split-db', 'gain-slider', 'btn-trim', 'len-keep-pitch', 'loop', 'mp3-bitrate', 'filter-bass-on', 'room-mix', 'btn-mix-choose']) assert.ok(controls.includes(id), id);
  assert.ok(!controls.includes('file-input') && !controls.includes('mix-input'), 'a file picker is counted as a control');
  assert.strictEqual(nameOf('btn-open'), 'Open file');
  assert.strictEqual(nameOf('btn-save-as'), 'Save project as');
  assert.strictEqual(nameOf('gen-wave'), 'Wave');
  assert.strictEqual(nameOf('gen-freq'), 'From (Hz)');
  assert.strictEqual(nameOf('gain-slider'), 'Volume');
  assert.strictEqual(nameOf('len-keep-pitch'), 'Keep pitch');
  assert.strictEqual(nameOf('filter-bass-on'), 'Cut bass below');
  assert.strictEqual(nameOf('room-tail'), 'Ring out');
  assert.strictEqual(nameOf('btn-room'), 'Apply');
  assert.strictEqual(nameOf('btn-mix'), 'Mix in at cursor');
});

test('every control has a name on the page, or is in the list of those that have none', () => {
  const nameless = controls.filter((id) => !ownName(id) && !UNNAMED[id]);
  assert.deepStrictEqual(nameless, [], 'no name on the page: ' + nameless.join(', '));
  for (const [id, owner] of Object.entries(UNNAMED)) {
    assert.ok(controls.includes(id), id + ' is in the list but not on the page');
    assert.strictEqual(ownName(id), null, id + ' has a name on the page now: take it out of the list');
    assert.ok(ownName(owner), owner + ', which ' + id + ' stands beside, has no name on the page');
  }
});

test('every control on the page is explained in the help', () => {
  const missing = controls.filter((id) => !explained.has(id));
  assert.deepStrictEqual(missing, [], 'not in help.html: ' + missing.join(', '));
});

test('a control without a name is explained together with the control it stands beside', () => {
  const apart = Object.keys(UNNAMED).filter((id) => !entries.some((e) => e.ids.includes(id) && e.ids.includes(UNNAMED[id])));
  assert.deepStrictEqual(apart, []);
});

test('the help explains nothing that is not on the page', () => {
  const ids = new Set([...[...page.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]), ...MADE.keys()]);
  const gone = [...explained].filter((id) => !ids.has(id));
  assert.deepStrictEqual(gone, [], 'in help.html but not on the page: ' + gone.join(', '));
});

test('the help calls every control what the page calls it', () => {
  const wrong = [];
  for (const entry of entries) {
    // One name per control, in order. A control without a name of its own adds
    // none: it goes under the name of the control it stands beside. Those with the same name
    // (in a drum and in a sampler) need it only once.
    const expected = [...new Set(entry.ids.filter((id) => !UNNAMED[id]).map(nameOf))];
    if (JSON.stringify(expected) !== JSON.stringify(entry.names)) {
      wrong.push(entry.ids.join(' ') + ' is "' + expected.join(', ') + '" on the page and "' + entry.names.join(', ') + '" in the help');
    }
  }
  assert.deepStrictEqual(wrong, []);
});

// "Click <name> (the first icon after <heading>)": the help finds a button by its place, and the place is counted on the page,
// from the heading. (It said "the last icon after the plus beside Tracks" for Add drum kit, with two buttons after it; the plus
// was taken away on 2026-12-06.)
test('a button the help finds by its place is in that place after its heading', () => {
  const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];
  const claims = [...help.matchAll(/<span class="ui">([^<]+)<\/span> \(the (\w+) icon after <span class="ui">([^<]+)<\/span>\)/g)];
  assert.ok(claims.length >= 2, 'the test finds the places the help names: ' + claims.length);
  const wrong = [];
  for (const [, name, ordinal, heading] of claims) {
    const head = new RegExp('<h2[^>]*>' + heading + '</h2>([\\s\\S]*?)</div>').exec(page);
    const buttons = head ? [...head[1].matchAll(/<(\w+)\b[^>]*>([^<]*)<\/\1>/g)].map((m) => (m[1] === 'button' ? text(m[2]) : '<' + m[1] + '>')) : [];
    const at = ordinal === 'last' ? buttons.length - 1 : ORDINALS.indexOf(ordinal);
    if (buttons[at] !== name) wrong.push(`${name} is not the ${ordinal} after ${heading}: ${buttons.join(', ') || 'no such heading'}`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('every link inside the help leads somewhere, and every section is in the contents', () => {
  const ids = new Set([...help.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const dead = [...help.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((id) => !ids.has(id));
  assert.deepStrictEqual(dead, []);
  const nav = (/<nav\b[\s\S]*?<\/nav>/.exec(help) || [''])[0];
  const sections = [...help.matchAll(/<h2\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(sections, ['about', 'start', 'reference', 'workflows', 'formats', 'keys', 'limits', 'together']);
  assert.deepStrictEqual(sections.filter((id) => !nav.includes('href="#' + id + '"')), []);
  const parts = [...help.matchAll(/<(?:h3|section)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(parts.filter((id) => !nav.includes('href="#' + id + '"')), []);
});

test('the help has worked examples: several workflows, each with numbered steps', () => {
  const flows = [...help.matchAll(/<section\b[^>]*class="flow"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.ok(flows.length >= 6, 'workflows found: ' + flows.length);
  for (const flow of flows) {
    assert.ok(/<h3\b/.test(flow[1]), 'a workflow has no heading');
    const steps = (/<ol\b[\s\S]*?<\/ol>/.exec(flow[1]) || [''])[0].match(/<li\b/g) || [];
    assert.ok(steps.length >= 3, 'a workflow has ' + steps.length + ' steps');
  }
});

test('most entries have an example', () => {
  const examples = (help.match(/<p class="example">/g) || []).length;
  assert.ok(examples >= entries.length / 2, examples + ' examples for ' + entries.length + ' entries');
});

test('the page opens the help: Help in the Help menu, last in the header, and F1', () => {
  assert.match(page, /<details class="menu"[^>]*id="menu-help"[^>]*>[\s\S]*<button id="btn-help"[^>]*>Help<\/button>[\s\S]*<\/details>\s*<\/nav>/, 'last in the menu bar');
  assert.deepStrictEqual(require('../src/keys.js').WAVE_KEYS.help.keys, ['F1']);
  assert.deepStrictEqual(require('../src/keys.js').WAVE_KEYS.menuHelp.keys, ['Alt+H']);
  assert.match(read('src/app.js'), /Keys\.action\(keys\(\), ev\) !== 'help'\) return;\s*ev\.preventDefault\(\);\s*\$\('btn-help'\)\.click\(\);/);
});

// The keyboard shortcuts: the help and the hover texts say what the table in src/keys.js does.
const Keys = require('../../../shared/keys.js');
const { WAVE_KEYS, COMPOSE_KEYS, SOUND_KEYS, BUTTONS } = require('../src/keys.js');

// A combination as the help writes it: 'Ctrl+Shift+Z' is <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>.
function written(key) {
  const [, mods, last] = /^((?:(?:Ctrl|Alt|Shift)\+)*)(.+)$/.exec(key);
  return [...(mods ? mods.slice(0, -1).split('+') : []), last].map((k) => '<kbd>' + k + '</kbd>').join('+');
}

const keysSection = (/<h2\b[^>]*\bid="keys"[^>]*>([\s\S]*?)(?=<h2\b)/.exec(help) || [])[1] || '';
// The key column of a table in the section: a key named only in the text around it does not count. The
// first table has the keys of Edit and of every mode, the one headed "Does in Compose" Compose's own.
const keyTables = keysSection.match(/<table\b[\s\S]*?<\/table>/g) || [];
const cellsOf = (table = '') => [...table.matchAll(/<tr>\s*<td>([\s\S]*?)<\/td>/g)].map((m) => m[1]).join('\n');
const keyCells = cellsOf(keyTables[0]);
const composeCells = cellsOf(keyTables.find((table) => table.includes('<th>Does in Compose</th>')));
const COMPOSE_OWN = Object.fromEntries(Object.entries(COMPOSE_KEYS).filter(([name, { keys, does }]) => !WAVE_KEYS[name] || WAVE_KEYS[name].does !== does || WAVE_KEYS[name].keys.join() !== keys.join()));

test('written: how a combination looks in the help', () => {
  assert.strictEqual(written('Ctrl+Shift+Z'), '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>');
  assert.strictEqual(written('Up'), '<kbd>Up</kbd>');
  assert.strictEqual(written('+'), '<kbd>+</kbd>');
  assert.strictEqual(written('Ctrl+0'), '<kbd>Ctrl</kbd>+<kbd>0</kbd>');
});

test('every shortcut in the table is in the key column of the help\'s keyboard table, each on its own', () => {
  assert.ok(keysSection.length > 500, 'the keyboard section was not found');
  assert.ok(/<kbd>Space<\/kbd>/.test(keyCells) && !/Play or stop/.test(keyCells), 'the key column was not found');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // On its own: <kbd>Left</kbd> inside <kbd>Ctrl</kbd>+<kbd>Left</kbd> does not count for Left.
  assert.ok(Object.keys(COMPOSE_OWN).length > 25 && !COMPOSE_OWN.undo && !COMPOSE_OWN.modeEdit);
  for (const [table, cells] of [[WAVE_KEYS, keyCells], [COMPOSE_OWN, composeCells]]) {
    const missing = Keys.all(table)
      .filter(({ key }) => !new RegExp('(?<!\\+)' + esc(written(key)) + '(?!\\+<kbd>)').test(cells))
      .map(({ action, key }) => key + ' (' + action + ')');
    assert.deepStrictEqual(missing, [], 'not in the help: ' + missing.join(', '));
  }
  assert.deepStrictEqual(Keys.clashes(WAVE_KEYS), []);
});

test('a button\'s hover text names the keys that do what the button does', () => {
  const titleOf = (id) => (new RegExp('<(?:button|a)\\b[^>]*\\bid="' + id + '"[^>]*\\btitle="([^"]*)"').exec(page) || [])[1] || '';
  const keysOf = (action) => (WAVE_KEYS[action] || COMPOSE_KEYS[action]).keys.join(', ');
  const wrong = Object.entries(BUTTONS)
    .filter(([id, action]) => !titleOf(id).endsWith('(' + keysOf(action) + ')'))
    .map(([id, action]) => id + ': "' + titleOf(id) + '", but ' + action + ' is ' + keysOf(action));
  assert.deepStrictEqual(wrong, []);
  // A hover text that names a key in brackets is one of those buttons.
  const known = new Set([...Keys.all(WAVE_KEYS), ...Keys.all(COMPOSE_KEYS)].map(({ key }) => key));
  const named = [...page.matchAll(/\bid="([^"]+)"[^>]*\btitle="[^"]*\(([^)"]*)\)"/g)]
    .filter((m) => m[2].split(', ').some((k) => known.has(k) || /^(Ctrl|Alt|Shift)\+/.test(k)))
    .map((m) => m[1]);
  assert.deepStrictEqual(named.filter((id) => !BUTTONS[id]), [], 'a hover text names a key, but the button is not in BUTTONS');
  assert.deepStrictEqual(Object.keys(BUTTONS).filter((id) => !named.includes(id)), []);
});

test('every key in the help says which it is', () => {
  assert.doesNotMatch(help, /<kbd>\s*<\/kbd>/);
});

test('the help is written the way the rest of the app is: no long dashes', () => {
  assert.ok(!/—/.test(help));
});

// 2026-12-07: the limits still said 128 sounds for a sampler after layers made it 512.
test('the limits in the help are the ones a song is checked against', () => {
  const { MOST } = require('../src/engine/song.js');
  const limits = text(/<h2 id="limits">[\s\S]*?<\/ul>/.exec(help)[0]), n = (x) => (x >= 10000 ? x.toLocaleString('en-US') : String(x));
  for (const said of [
    `A song can have ${n(MOST.tracks)} tracks`, `${n(MOST.order)} places`, `${n(MOST.effects)} effects after each other and ${n(MOST.allEffects)} in all`,
    `automation curves for ${n(MOST.curves)} settings, with ${n(MOST.points)} points in all`,
    `A kit can have ${n(MOST.pads)} drums with ${n(MOST.zones)} sounds in all, and a sampler ${n(MOST.zones)} sounds`,
    `A drum or a sampler can have up to ${n(MOST.layers)} layers`,
    `All the kits in a song can have ${n(MOST.allPads)} drums and ${n(MOST.allZones)} sounds together, and all its samplers ${n(MOST.allZones)} sounds`,
  ]) assert.ok(limits.includes(said), said);
});

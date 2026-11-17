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
  assert.strictEqual(nameOf('btn-open'), 'Add clips');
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

test('the page opens the help: a Help link in the header, and F1', () => {
  assert.match(page, /<a\b[^>]*\bid="btn-help"[^>]*\bhref="help\.html"[^>]*\btarget="_blank"/);
  assert.match(read('src/app.js'), /'F1'/);
});

test('the help is written the way the rest of the app is: no long dashes', () => {
  assert.ok(!/—/.test(help));
});

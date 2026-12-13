'use strict';
// The rules of a loaded workflow's own controls in the page (src/own-form.js), in the job (src/gen-form.js) and in PNG Info.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/own-form.js');
const Form = require('../src/gen-form.js');
const Info = require('../src/png-info.js');

const OWN = [
  { id: '1.image', type: 'picture', label: 'Scene', value: '' },
  { id: '2.value', type: 'bool', label: 'Edit', value: true },
  { id: '3.value', type: 'float', label: 'Megapixels', value: 2, min: 0.1, max: 16 },
  { id: '4.steps', type: 'int', label: 'Tiles', value: 4, min: 1, max: 9 },
  { id: '5.fill', type: 'choice', label: 'Fill', value: 'grey' },
  { id: '6.text', type: 'text', label: 'Words', value: 'a fox', multiline: true },
];

test('the column has room for so many: pictures two in a row, a row each, a text of several lines', () => {
  assert.equal(F.height([]), 0);
  assert.equal(F.height(OWN), F.PICTURES + 4 * F.ROW + F.TEXT);
  assert.equal(F.height([OWN[0], OWN[0]]), F.PICTURES);
  assert.equal(F.height([OWN[0], OWN[0], OWN[0]]), 2 * F.PICTURES);
  const rows = Array(40).fill(OWN[1]), some = F.firstThatFit(rows);
  assert.equal(some.length, Math.floor(F.MOST / F.ROW));
  assert.ok(F.fits(some) && !F.fits(some.concat(OWN[1])));
  // One that is too high does not keep out a lower one after it.
  const tall = Array(8).fill(OWN[5]).concat(OWN[5], OWN[1]);
  assert.equal(F.firstThatFit(tall).at(-1), OWN[1]);
});

test('Load workflow lists the fields under their nodes and says what each is', () => {
  const own = [{ group: 'A', label: 'x' }, { group: 'B', label: 'y' }, { group: 'A', label: 'z' }];
  assert.deepEqual(F.groups(own).map((g) => [g.group, g.items.map((i) => i.index)]), [['A', [0, 2]], ['B', [1]]]);
  assert.deepEqual([['bool', 'true'], ['bool', 'false'], ['picture', ''], ['text', ''], ['choice', '"free"'], ['float', '2']].map(([type, value]) => F.what({ type, value })),
    ['on', 'off', 'picture', 'text', 'list, free', 'number, 2']);
});

test('the boxes start with what was last in them, of the right kind, else the workflow\'s own', () => {
  assert.deepEqual(F.values(OWN), { '2.value': true, '3.value': '2', '4.steps': '4', '5.fill': 'grey', '6.text': 'a fox' });
  assert.deepEqual(F.values(OWN, { '2.value': 'yes', '3.value': '', '4.steps': 7, '5.fill': 'black', '6.text': '', 'gone.x': 1 }),
    { '2.value': true, '3.value': '', '4.steps': '7', '5.fill': 'black', '6.text': '' });
});

test('the boxes as the job\'s values, or the first that is wrong with its id', () => {
  const boxes = F.values(OWN);
  assert.deepEqual(F.request(OWN, boxes), { own: { '2.value': true, '3.value': 2, '4.steps': 4, '5.fill': 'grey', '6.text': 'a fox' } });
  const wrong = (id, v) => F.request(OWN, { ...boxes, [id]: v });
  assert.deepEqual(wrong('3.value', ''), { error: 'Megapixels must be a number', id: '3.value' });
  assert.deepEqual(wrong('4.steps', '2.5'), { error: 'Tiles must be a whole number', id: '4.steps' });
  assert.deepEqual(wrong('4.steps', '10'), { error: 'Tiles must be from 1 to 9', id: '4.steps' });
  assert.deepEqual(F.missing(OWN, { ...boxes, '5.fill': 'pink' }, { '5.fill': ['grey'] }), ['Fill pink']);
  assert.deepEqual(F.missing(OWN, boxes, { '5.fill': null }), [], 'not known is not missing');
  // In Create's whole request.
  const d = { name: 'W', family: 'qwen21', kind: 'other', values: { prompt: '' }, own: OWN };
  const form = { values: { prompt: 'x' }, loras: [], styles: [], count: '1', own: boxes };
  assert.equal(Form.request(form, d).request.own['4.steps'], 4);
  const bad = Form.request({ ...form, own: { ...boxes, '4.steps': 'x' } }, d);
  assert.deepEqual([bad.error, bad.field, bad.own], ['Tiles must be a number', 'own', '4.steps']);
  assert.ok(!('own' in Form.request(form, { ...d, own: [] }).request));
});

test('a picture gives back the controls it was made with, to its own workflow only', () => {
  const own = { '2.value': false, '3.value': 4, '4.steps': 'many', '5.fill': 'black', 'gone.x': 1 };
  assert.deepEqual(F.fromRecord(OWN, own), [{ part: 'Workflow controls', said: 'Edit off, Megapixels 4, Fill black', boxes: { '2.value': false, '3.value': '4', '5.fill': 'black' } }]);
  // A text has a line of its own, so that a long one hides nothing and can be left out (security review 2026-12-12).
  const text = { id: '9.text', type: 'text', label: 'Address', value: '' };
  assert.deepEqual(F.fromRecord([...OWN, text], { '2.value': true, '9.text': 'x' }).map((r) => [r.part, r.said, r.boxes]), [['Workflow controls', 'Edit on', { '2.value': true }], ['Address', 'x', { '9.text': 'x' }]]);
  assert.deepEqual(F.fromRecord([text], { '9.text': 'x' }).map((r) => r.part), ['Address']);
  assert.deepEqual(F.fromRecord(OWN, undefined), []);
  assert.deepEqual(F.fromRecord(undefined, own), []);
  const wf = (name) => ({ name, family: 'qwen21', kind: 'other', values: { prompt: '' }, own: OWN });
  const texts = { parameters: 'a fox\nSteps: 4', kajiba: JSON.stringify({ workflow: 'W', template: { prompt: 'a fox', negative: '' }, own }) };
  const plan = Info.plan(texts, { workflows: [wf('W'), wf('V')], current: 'W', lists: {} });
  const row = plan.rows.find((r) => r.part === 'Workflow controls');
  assert.equal(row.value, 'Edit off, Megapixels 4, Fill black');
  assert.deepEqual(Info.picked(plan.rows).own, { '2.value': false, '3.value': '4', '5.fill': 'black' });
  assert.equal(Info.picked(plan.rows, true).own, null, 'Prompt only leaves them');
  const other = Info.plan(texts, { workflows: [wf('V')], current: 'V', lists: {} });
  assert.ok(!other.rows.some((r) => r.part === 'Workflow controls'));
});

test('Load workflow says a pack\'s plain nodes on one line, and the rest on their own', () => {
  const pack = (type, more) => ({ type, pack: 'ausboss-nodes', ...more });
  const lines = Form.foreignLines([pack('A'), pack('B'), pack('A'), pack('Save', { output: true }), { type: 'C', pack: 'one' }, { type: 'Gone', missing: true }]);
  assert.deepEqual(lines[0], { text: 'From the node pack ausboss-nodes: 2 kinds of node', title: 'A, B' });
  assert.equal(lines.length, 4);
  assert.deepEqual(Form.foreignLines([]), []);
});

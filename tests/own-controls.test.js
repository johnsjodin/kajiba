'use strict';
// A loaded workflow's own controls (main/own-controls.js), from a small workflow with a node pack's nodes and a subgraph, like the
// AusBoss ones of 2026-12-12 (docs/bloom-custom-nodes.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const Own = require('../main/own-controls.js');
const Guess = require('../main/guess.js');
const Workflow = require('../main/workflow.js');
const { INFO, API, UI } = require('./helpers/pack-workflow.js');

const draft = () => Guess.guess(API, 'Swap', { info: INFO, ui: JSON.stringify(UI) });
const bad = (what) => { throw new Error(what); };

test('the subgraph inputs the author named are read from ComfyUI\'s own form, to the fields they end in', () => {
  assert.deepEqual(Own.hints(JSON.stringify(UI)), [
    { label: 'Keep the colours', group: 'Make it', at: [{ node: '20:21', input: 'switch' }, { node: '20:22', input: 'keep' }] },
    { label: 'Megapixels', group: 'Make it', at: [{ node: '20:30:31', input: 'value' }] },
  ]);
  assert.deepEqual(Own.hints(JSON.stringify(API)), [], 'the API form has lost them');
  assert.deepEqual(Own.hints('not json'), []);
  // A file whose subgraph holds itself ends.
  const loop = { nodes: [{ id: 1, type: 'a', inputs: [{ name: 'x', widget: {}, link: null }] }], definitions: { subgraphs: [{ id: 'a', nodes: [{ id: 2, type: 'a', inputs: [{ name: 'x' }] }], links: [{ origin_id: -10, origin_slot: 0, target_id: 2, target_slot: 0 }] }] } };
  assert.deepEqual(Own.hints(JSON.stringify(loop)), []);
});

// Security review 2026-12-12: a file of 3 KB took the main process days, and one of 145 KB sent the page 40 MB.
test('a file made to be heavy is read at once: subgraphs that hold each other many times, and one field put forward hundreds of times', () => {
  const links = Array.from({ length: 20 }, () => ({ origin_id: -10, origin_slot: 0, target_id: 2, target_slot: 0 }));
  const sub = (id, inner) => ({ id, nodes: [{ id: 2, type: inner, inputs: [{ name: 'x' }] }], links });
  const top = { id: 1, type: 's0', inputs: [{ name: 'x', widget: {}, link: null }] };
  const itself = { nodes: [top], definitions: { subgraphs: [sub('s0', 's0')] } };
  const deep = { nodes: [top], definitions: { subgraphs: Array.from({ length: 8 }, (_, i) => sub('s' + i, i < 7 ? 's' + (i + 1) : 'Pack Crop')) } };
  const t = Date.now();
  assert.deepEqual(Own.hints(JSON.stringify(itself)), []);
  assert.ok(Own.hints(JSON.stringify(deep)).every((h) => h.at.length <= 10000));
  assert.ok(Date.now() - t < 1000, 'took ' + (Date.now() - t) + ' ms');

  const graph = { 1: { class_type: 'Pack Crop', inputs: { feather: 24 }, _meta: { title: 'T'.repeat(5000) } } };
  const many = Array.from({ length: 400 }, () => ({ label: 'x', group: 'G'.repeat(5000), at: [{ node: '1', input: 'feather' }, { node: '1', input: 'feather' }] }));
  const own = Own.find(graph, INFO, { forward: many, reach: new Set(['1']) });
  assert.deepEqual(own.map((c) => [c.at.length, c.group.length]), [[1, 80]]);
  assert.equal(Own.find(graph, INFO, { reach: new Set(['1']) })[0].group.length, 80);
  const wide = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [i, { class_type: 'Pack Crop', inputs: { feather: 1 } }]));
  assert.equal(Own.find(wide, INFO, { reach: new Set(Object.keys(wide)) }).length, 500);
});

test('a field for a key or a password is never a control: what one types in a control goes into the picture\'s file', () => {
  const names = ['api_key', 'apiKey', 'hf_token', 'token', 'client_secret', 'Password', 'credentials', 'author', 'keyword', 'tokens_text', 'monkey'];
  const info = { Ask: { input: { required: Object.fromEntries(names.map((n) => [n, ['STRING', {}]])) } } };
  const graph = { 1: { class_type: 'Ask', inputs: Object.fromEntries(names.map((n) => [n, ''])) } };
  assert.deepEqual(Own.find(graph, info, { reach: new Set(['1']) }).map((c) => c.at[0].input), ['author', 'keyword', 'tokens_text', 'monkey']);
});

test('the list has what the author put forward ticked first, then every other field a person could set, and nothing that does nothing', () => {
  const own = draft().own, named = (on) => own.filter((c) => c.on === on).map((c) => c.label + ': ' + c.type);
  assert.deepEqual(named(true), ['Keep the colours: bool', 'Megapixels: float', 'Your picture: picture', 'Swap the body: bool']);
  assert.deepEqual(named(false), ['Feather: int', 'Fill: choice', 'Type: choice', 'On missing: choice']);
  // Not there: Bloom's own (the prompt, Steps in its value node), the save node's, a note's, a list kept as JSON, a kind not known.
  const all = JSON.stringify(own);
  for (const gone of ['filename_prefix', 'A note', 'loras', 'curve', 'a fox']) assert.ok(!all.includes(gone), gone);
  const px = own.find((c) => c.label === 'Megapixels');
  assert.deepEqual([px.min, px.max, px.step, px.tip, px.value], [0.1, 16, 0.1, 'How large', 2]);
});

test('the steps are set in the value node that feeds the sampler, so what else it feeds follows', () => {
  const d = draft();
  assert.deepEqual(d.controls.steps, { node: '6', input: 'value' });
  const file = Guess.finish(d, {});
  assert.deepEqual(file.graph[10].inputs.steps, ['6', 0], 'the link stays');
  const made = Workflow.build(Workflow.read(JSON.stringify(file)), { values: { steps: 8 }, loras: [] });
  assert.equal(made[6].inputs.value, 8);
});

test('a pack\'s own save node gives the pictures, and a workflow with a picture of its own is of the other kind', () => {
  const d = draft();
  assert.deepEqual([d.outputs, d.kind], [['12'], 'other']);
  const made = Workflow.build(Workflow.read(JSON.stringify(Guess.finish(d, {}))), { values: {}, loras: [] });
  assert.deepEqual(made[12], { class_type: 'PreviewImage', inputs: { images: ['11', 0] } });
  // Without ComfyUI's word for it, it is no output.
  assert.throws(() => Guess.guess(API, 'x'), /gives no picture/);
});

test('the page answers with indexes; a field one of Bloom\'s controls was given is not one of the workflow\'s own too', () => {
  const d = draft(), at = (label) => d.own.findIndex((c) => c.label === label);
  assert.deepEqual(Guess.finish(d, {}).own.map((c) => c.label), ['Keep the colours', 'Megapixels', 'Your picture', 'Swap the body']);
  assert.deepEqual(Guess.finish(d, { own: [at('Fill'), at('Fill'), 99, '1', -1] }).own.map((c) => c.label), ['Fill']);
  assert.equal(Guess.finish(d, { own: [] }).own, undefined);
  const kept = Guess.finish(d, { own: [at('Fill')] }).own[0];
  assert.deepEqual(kept, { at: [{ node: '2', input: 'fill' }], type: 'choice', label: 'Fill', tip: '' }, 'no value and no choices: those are read when they are used');
  const taken = { ...d, fields: { ...d.fields, seed: { list: [{ node: '5', input: 'value', title: '', value: true }], guess: 0 } } };
  assert.ok(!Guess.finish(taken, {}).own.some((c) => c.label === 'Swap the body'));
});

test('a file\'s own controls are checked against its graph', () => {
  const graph = { 1: { class_type: 'A', inputs: { x: 1 } } }, one = { at: [{ node: '1', input: 'x' }], type: 'int', label: 'X' };
  assert.deepEqual(Own.read(undefined, graph, bad), []);
  assert.deepEqual(Own.read([{ ...one, min: 0, evil: '<b>' }], graph, bad), [{ ...one, tip: '', min: 0 }]);
  const refused = (c, why) => assert.throws(() => Own.read([].concat(c), graph, bad), why);
  refused({ ...one, at: [{ node: '2', input: 'x' }] }, /points at no field/);
  refused({ ...one, at: [{ node: 'constructor', input: 'name' }] }, /points at no field/);
  refused({ ...one, at: [] }, /points at no field/);
  refused({ ...one, type: 'script' }, /no kind Bloom knows/);
  refused({ ...one, label: '' }, /no label/);
  refused({ ...one, max: 'many' }, /its max is not a number/);
  refused([one, one], /there twice/);
  refused(Array(65).fill(one), /at most 64/);
  const pictures = { 1: { class_type: 'A', inputs: Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['p' + i, ''])) } };
  assert.throws(() => Own.read(Array.from({ length: 9 }, (_, i) => ({ at: [{ node: '1', input: 'p' + i }], type: 'picture', label: 'P' })), pictures, bad), /at most 8 pictures/);
});

test('a value is checked by its kind and the node\'s own bounds', () => {
  const ok = (c, v, list) => Own.valueFor({ label: 'X', ...c }, v, list);
  const no = (c, v, why, list) => assert.throws(() => ok(c, v, list), why);
  assert.equal(ok({ type: 'int', min: 1, max: 9 }, 9), 9);
  no({ type: 'int', min: 1, max: 9 }, 10, /X must be a whole number from 1 to 9/);
  no({ type: 'int', min: 1, max: 9 }, 1.5, /whole number/);
  no({ type: 'int', min: 1, max: 9 }, '5', /whole number/);
  no({ type: 'float', min: 0, max: 1 }, NaN, /must be a number from 0 to 1/);
  assert.equal(ok({ type: 'bool' }, false), false);
  no({ type: 'bool' }, 1, /on or off/);
  no({ type: 'choice' }, 'b', /no X called b/, ['a']);
  assert.equal(ok({ type: 'choice' }, 'a', ['a']), 'a');
  no({ type: 'text' }, 'x'.repeat(100001), /at most 100000/);
  no({ type: 'picture' }, 'x', /takes a picture/);
  assert.deepEqual(Own.boundsOf({ max: 2 ** 64 }), { min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
});

test('a job\'s values go in every field the control has; what it does not say, and what Refine has fed, stays', () => {
  const graph = { 1: { class_type: 'A', inputs: { x: true } }, 2: { class_type: 'A', inputs: { x: true, p: '' } }, 3: { class_type: 'A', inputs: { x: ['1', 0] } } };
  const c = [{ at: [{ node: '1', input: 'x' }, { node: '2', input: 'x' }, { node: '3', input: 'x' }, { node: '9', input: 'x' }], type: 'bool', label: 'X' }, { at: [{ node: '2', input: 'p' }], type: 'picture', label: 'P' }];
  Own.fill(graph, c, {}, {});
  assert.equal(graph[1].inputs.x, true);
  Own.fill(graph, c, { '1.x': false, 'no.such': 1 }, { '2.p': 'a.png [temp]' });
  assert.deepEqual([graph[1].inputs.x, graph[2].inputs, graph[3].inputs.x], [false, { x: false, p: 'a.png [temp]' }, ['1', 0]]);
});

test('a picture is needed when its node feeds the pictures, not when a switch leaves it out', () => {
  const graph = (on) => ({
    1: { class_type: 'LoadImage', inputs: { image: '' } }, 2: { class_type: 'LoadImage', inputs: { image: '' } }, 3: { class_type: 'PrimitiveBoolean', inputs: { value: on } },
    4: { class_type: 'ComfySwitchNode', inputs: { switch: ['3', 0], on_false: ['1', 0], on_true: ['2', 0] } }, 5: { class_type: 'SaveImage', inputs: { images: ['4', 0] } },
  });
  const boxes = ['1', '2'].map((node) => ({ at: [{ node, input: 'image' }], type: 'picture', label: node }));
  assert.deepEqual(Own.needed(graph(true), boxes, ['5']), ['2.image']);
  assert.deepEqual(Own.needed(graph(false), boxes, ['5']), ['1.image']);
  const reckoned = graph(true);
  reckoned[3] = { class_type: 'Compare', inputs: { a: 1, b: 2 } };
  assert.deepEqual(Own.needed(reckoned, boxes, ['5']), ['1.image', '2.image'], 'a switch reckoned from something may be either');
  assert.deepEqual(Own.needed({ 1: graph(true)[1], 5: { class_type: 'SaveImage', inputs: { images: ['6', 0] } } }, boxes, ['5']), []);
});

test('the page is told each control with the workflow\'s value, and a number\'s bounds', () => {
  const read = Workflow.read(JSON.stringify(Guess.finish(draft(), {})));
  assert.deepEqual(Workflow.describe(read).own.map((c) => [c.id, c.type, c.value, c.min]), [
    ['20:21.switch', 'bool', false, undefined], ['20:30:31.value', 'float', 2, 0.1], ['2.image', 'picture', '', undefined], ['5.value', 'bool', true, undefined]]);
  assert.deepEqual(Workflow.describe({ ...read, own: undefined }).own, []);
});

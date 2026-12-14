'use strict';
// main/negative.js: a workflow that zeroes its negative gets a text for it instead, wherever a workflow comes in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Negative = require('../main/negative.js');
const Workflow = require('../main/workflow.js');
const Guess = require('../main/guess.js');

const FOLDER = path.join(__dirname, '..', 'main', 'workflows');
const textOf = (file) => fs.readFileSync(path.join(FOLDER, file), 'utf8');
const graphOf = (file) => JSON.parse(textOf(file)).graph;

test('every workflow Bloom makes pictures with has a negative', () => {
  for (const file of fs.readdirSync(FOLDER)) {
    const w = Workflow.read(textOf(file), file);
    assert.ok(w.controls.negative, w.name);
  }
});

test('a zeroed negative becomes a text the same text encoder reads, and the prompt stays as it is', () => {
  for (const [file, clip] of [['krea2-turbo-t2i.json', '11'], ['klein-t2i.json', '71']]) {
    const w = Workflow.read(textOf(file), file), at = w.controls.negative;
    assert.notEqual(at.node, w.controls.prompt.node);
    const graph = Workflow.build(w, { values: { prompt: 'a fox', negative: 'blurry' } });
    assert.deepEqual([graph[at.node].class_type, graph[at.node].inputs], ['CLIPTextEncode', { text: 'blurry', clip: [clip, 0] }]);
    assert.equal(graph[w.controls.prompt.node].inputs.text, 'a fox');
    assert.equal(Workflow.build(w, { values: { prompt: 'a fox' } })[at.node].inputs.text, '', 'none written: an empty text');
  }
});

test('a workflow loaded gets it too, and one saved before this does when it is read', () => {
  const draft = Guess.guess(graphOf('krea2-turbo-t2i.json'), 'mine');
  assert.deepEqual(draft.controls.negative, { node: '13', input: 'text' });
  assert.deepEqual(draft.controls.prompt, { node: '6', input: 'text' });
  const saved = { ...JSON.parse(textOf('krea2-turbo-t2i.json')), name: 'Mine', source: { loaded: 'mine.json' } };
  assert.deepEqual(Workflow.read(JSON.stringify(saved)).controls.negative, { node: '13', input: 'text' });
  // Not shown, chosen in Load workflow, is left so.
  const { negative, ...rest } = draft.controls;
  assert.ok(negative);
  assert.equal(Workflow.read(JSON.stringify({ ...saved, graph: draft.graph, controls: rest })).controls.negative, undefined);
});

test('what is not plainly a zeroed prompt is left alone', () => {
  const krea = graphOf('krea2-turbo-t2i.json');
  const same = (change, why) => {
    const graph = JSON.parse(JSON.stringify(krea));
    change(graph);
    const before = JSON.stringify(graph);
    assert.equal(Negative.open(graph), null, why);
    assert.equal(JSON.stringify(graph), before, why);
  };
  same((g) => { g['20'] = { class_type: 'SomethingElse', inputs: { conditioning: ['13', 0] } }; }, 'used for something else too');
  same((g) => { g['6'].class_type = 'TextEncodeQwenImageEdit'; }, 'the prompt is not a plain text');
  same((g) => { g['14'] = { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['6', 0] } }; g['15'] = { class_type: 'KSampler', inputs: { negative: ['14', 0] } }; }, 'two of them');
  same((g) => { g['3'].inputs.negative = ['6', 0]; }, 'not used');
});

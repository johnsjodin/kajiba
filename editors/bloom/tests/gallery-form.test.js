// src/gallery-form.js: what Create's gallery shows, in what order, and what its cards and Find on Civitai do.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/gallery-form.js');

const lora = (stem, extra = {}) => ({ name: stem + '.safetensors', stem, title: '', activation: '', base: '', label: '', families: ['krea2'], added: 0, ...extra });
const names = (list) => list.map((x) => x.entry.stem || x.entry.name);

test('a tab shows its family by name; one whose family is not known is never hidden', () => {
  const all = [lora('b'), lora('a'), lora('x', { families: ['sdxl', 'illustrious', 'pony'] }), lora('u', { families: null })];
  assert.deepEqual(names(G.shown('loras', all, '', 'krea2', 'krea2')), ['a', 'b', 'u']);
  assert.deepEqual(names(G.shown('loras', all, '', 'pony', 'krea2')), ['u', 'x'], 'an SDXL LoRA works on Pony');
  assert.ok(G.shown('loras', all, '', 'krea2', 'krea2').every((x) => !x.other));
});

test('All families shows every one, those not for the workflow\'s family last and dimmed', () => {
  const all = [lora('b'), lora('x', { families: ['sdxl'] }), lora('a')];
  const got = G.shown('loras', all, '', G.ALL, 'krea2');
  assert.deepEqual(names(got), ['a', 'b', 'x']);
  assert.deepEqual(got.map((x) => x.other), [false, false, true]);
  assert.deepEqual(G.shown('loras', all, '', G.ALL, null).map((x) => x.other), [false, false, false], 'no workflow: nothing dimmed');
});

test('the search finds a file by its name, Civitai name, trigger words or base, and a workflow by its name or family', () => {
  const all = [lora('Detailer', { title: 'Sharp Detail', activation: 'detailtrig' }), lora('Warm', { base: 'Krea 2' })];
  for (const q of ['detail', 'SHARP', 'trig']) assert.deepEqual(names(G.shown('loras', all, q, G.ALL, null)), ['Detailer'], q);
  assert.deepEqual(names(G.shown('loras', all, ' krea ', G.ALL, null)), ['Warm']);
  const workflows = [{ name: 'Krea 2: text to image', family: 'krea2', label: 'Krea 2' }, { name: 'SDXL', family: 'sdxl', label: 'SDXL' }];
  assert.deepEqual(names(G.shown('workflows', workflows, 'krea', G.ALL, null)), ['Krea 2: text to image']);
  assert.deepEqual(names(G.shown('workflows', workflows, '', 'sdxl', 'krea2')), ['SDXL']);
});

test('sorted by name, the newest first or the most used first; the dimmed stay last, and workflows stay by name', () => {
  const shown = G.shown('loras', [lora('b', { added: 3 }), lora('a', { added: 1 }), lora('c', { added: 2 }), lora('z', { added: 9, families: ['sdxl'] })], '', G.ALL, 'krea2');
  const order = (by, used) => names(G.sorted('loras', shown, by, used));
  assert.deepEqual(order('name'), ['a', 'b', 'c', 'z']);
  assert.deepEqual(order('newest'), ['b', 'c', 'a', 'z'], 'the other family last, however new');
  assert.deepEqual(order('used', { 'c.safetensors': 4, 'a.safetensors': 1 }), ['c', 'a', 'b', 'z']);
  const wf = G.shown('workflows', [{ name: 'B', family: 'k' }, { name: 'A', family: 'k' }], '', G.ALL, null);
  assert.deepEqual(names(G.sorted('workflows', wf, 'newest')), ['A', 'B']);
});

test('the Family filter offers each workflow\'s family once, by name, then All families', () => {
  const got = G.families([{ family: 'sdxl', label: 'SDXL' }, { family: 'krea2', label: 'Krea 2' }, { family: 'krea2', label: 'Krea 2' }, { family: null }]);
  assert.deepEqual(got, [{ value: 'krea2', label: 'Krea 2' }, { value: 'sdxl', label: 'SDXL' }, { value: G.ALL, label: 'All families' }]);
});

test('a model card uses the workflow chosen now when it takes it, else one of its family that generates, else the first', () => {
  const workflows = [{ name: 'Edit', family: 'krea2', kind: 'edit' }, { name: 'Krea', family: 'krea2', kind: 'generate' }, { name: 'SDXL', family: 'sdxl', kind: 'generate' }];
  const model = { family: 'krea2', workflows: ['SDXL', 'Edit', 'Krea'] };
  assert.equal(G.workflowFor(model, { name: 'SDXL' }, workflows), 'SDXL');
  assert.equal(G.workflowFor(model, { name: 'Other' }, workflows), 'Krea');
  assert.equal(G.workflowFor({ family: null, workflows: ['Edit', 'SDXL'] }, null, workflows), 'SDXL');
  assert.equal(G.workflowFor({ family: null, workflows: ['Gone'] }, null, workflows), 'Gone');
  assert.equal(G.workflowFor({ workflows: [] }, null, workflows), null);
});

test('Find on Civitai: the files due, and what is said when it is done', () => {
  const list = [{ entry: lora('a', { due: true }) }, { entry: lora('b', { due: false }) }];
  assert.deepEqual(G.findable(list).map((e) => e.stem), ['a']);
  assert.equal(G.summary({ found: 2, notFound: 1, failed: 0 }), '2 found on Civitai, 1 not on Civitai');
  assert.equal(G.summary({ found: 0, notFound: 0, failed: 1, stopped: 'Civitai asks to wait 60 s' }), '1 failed. Stopped: Civitai asks to wait 60 s');
  assert.equal(G.summary({}), 'Nothing looked up');
});

test('the button under a LoRA\'s trigger words adds it with the words chosen, or gives its row them', () => {
  const text = (...a) => G.wordsButton(...a).text;
  assert.deepEqual([text(false, 0, 4), text(false, 1, 4), text(false, 2, 4)], ['Add with all words', 'Add with 1 word', 'Add with 2 words']);
  assert.deepEqual([text(true, 0, 4), text(true, 2, 4)], ['Use all words in its row', 'Use 2 words in its row']);
  assert.deepEqual(G.wordsButton(false, 0, 0), { text: 'Add as a row', disabled: false, title: 'Add it as a row: it has no trigger words' });
  assert.equal(G.wordsButton(true, 0, 0).disabled, true, 'nothing to give its row');
  assert.match(G.wordsButton(true, 2, 4).title, /only the 2 words chosen/);
});

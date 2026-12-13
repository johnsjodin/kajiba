'use strict';
// The rules of From pictures (src/pictures-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/pictures-form.js');

const flow = (name, family, more = {}) => ({
  name, family, kind: 'generate', references: 0, control: false, needsPicture: false, loras: true, refine: null, ...more,
  values: { prompt: '', model: family + '.safetensors', width: 1024, height: 1024, steps: 20, cfg: 4, sampler: 'euler', scheduler: 'simple', ...more.values },
});
const KREA = flow('Krea', 'krea2'), KLEIN = flow('Klein', 'klein', { references: 4 }), EDIT = flow('MOSS edit', 'moss', { references: 4, needsPicture: true, values: { negative: '' } });
const ILL = flow('Illustrious', 'illustrious', { control: true, values: { negative: 'bad' } });
const ALL = [EDIT, KREA, KLEIN, ILL];
const lists = (names, families) => Object.fromEntries(ALL.map((d) => [d.name, { model: names, modelFamilies: families }]));

test('each tab lists the workflows that work from its pictures; Create lists all but those that need one', () => {
  assert.deepEqual(P.takers('references', ALL).map((d) => d.name), ['MOSS edit', 'Klein']);
  assert.deepEqual(P.takers('control', ALL).map((d) => d.name), ['Illustrious']);
  assert.deepEqual(P.takers('references', [{ ...KLEIN, kind: 'edit' }]), []);
  const got = lists(['klein.safetensors', 'krea2.safetensors', 'b.safetensors'], { 'klein.safetensors': 'klein', 'krea2.safetensors': 'krea2', 'b.safetensors': 'klein' });
  assert.deepEqual(P.groups('references', [KLEIN, KREA], got, null), [{ workflow: 'Klein', models: ['klein.safetensors', 'b.safetensors'] }]);
});

test('the model shown: the one kept, else Create\'s when it can, else the first workflow whose own model is there', () => {
  const got = lists(['klein.safetensors'], { 'klein.safetensors': 'klein' });
  const kept = { workflow: 'MOSS edit', model: 'x.safetensors' };
  assert.deepEqual(P.choice('references', kept, ALL, got, null), kept);
  assert.deepEqual(P.choice('references', { workflow: 'gone', model: 'x' }, ALL, got, null), { workflow: 'Klein', model: 'klein.safetensors' });
  assert.deepEqual(P.choice('references', null, ALL, got, { workflow: 'Klein', model: 'mine' }), { workflow: 'Klein', model: 'mine' });
  assert.deepEqual(P.choice('references', null, ALL, got, { workflow: 'Krea', model: 'krea2.safetensors' }), { workflow: 'Klein', model: 'klein.safetensors' }, 'Create\'s takes no references');
  assert.deepEqual(P.choice('control', null, ALL, {}, null), { workflow: 'Illustrious', model: 'illustrious.safetensors' }, 'before ComfyUI has said what it has');
  assert.deepEqual(P.choice('control', null, ALL, lists(['a.safetensors'], {}), null), { workflow: 'Illustrious', model: 'a.safetensors' });
  assert.equal(P.choice('control', null, [KREA], {}, null), null);
});

test('a picture\'s size: its own when it is about the model\'s, else its shape at the model\'s size, in steps of 16', () => {
  const model = { width: 1024, height: 1024 };
  assert.deepEqual(P.sizeOf({ width: 832, height: 1216 }, model), { width: 832, height: 1216 });
  assert.deepEqual(P.sizeOf({ width: 900, height: 601 }, model), { width: 896, height: 608 });
  const photo = P.sizeOf({ width: 2048, height: 1024 }, model), thumb = P.sizeOf({ width: 64, height: 48 }, model);
  assert.deepEqual([photo, thumb], [{ width: 1456, height: 720 }, { width: 1184, height: 880 }]);
  const thin = P.sizeOf({ width: 4096, height: 16 }, model);
  assert.ok(thin.height >= 64 && thin.width <= 8192, 'in the bounds of Width and Height');
  assert.equal(P.sizeOf({ width: 1024, height: 1024 }, undefined).width, 1024);
});

test('Size says what each choice makes; a choice of a picture that is gone is Create\'s', () => {
  const list = P.sizes('references', { width: 1344, height: 768 }, [{ width: 832, height: 1216 }, { width: 64, height: 64 }], { width: 1024, height: 1024 });
  assert.deepEqual(list.map((s) => s.label), ['As Create: 1344 × 768', 'As image 1: 832 × 1216', 'As image 2: 1024 × 1024']);
  assert.deepEqual(P.sizes('control', { width: 1, height: 1 }, [null, { width: 832, height: 1216 }, null], null).slice(1).map((s) => [s.value, s.label]), [['1', 'As picture 2: 832 × 1216']], 'a place without a picture has none');
  assert.equal(P.sizeChosen(list, '1').height, 1024);
  assert.equal(P.sizeChosen(list, '3').width, 1344);
});

test('the size chosen goes with its picture when another is taken out, and is Create\'s when its own is', () => {
  assert.deepEqual(['create', '0', '1', '2'].map((v) => P.sizeWithout('references', v, 1)), ['create', '0', 'create', '1']);
  assert.deepEqual(['create', '0', '1', '2'].map((v) => P.sizeWithout('control', v, 1)), ['create', '0', 'create', '2'], 'ControlNet\'s keep their places');
});

test('a new reference is the next in the row, and one taken out leaves no gap; a ControlNet picture keeps its place and its settings', () => {
  const [a, b, c] = ['a', 'b', 'c'];
  assert.deepEqual([[], [a], [a, b, c], [a, b, c, a]].map((l) => P.placeFor('references', l)), [0, 1, 3, -1]);
  assert.deepEqual([[null, null, null], [a, null, c], [null, b, null], [a, b, c]].map((l) => P.placeFor('control', l)), [0, 1, 0, -1]);
  assert.deepEqual([P.without('references', [a, b, c], 1), P.without('control', [a, b, c], 1)], [[a, c], [a, null, c]]);
});

test('PNG Info\'s settings: the tab makes what the file was made with, and keeps what the file does not say', () => {
  const t = tab({ choice: { workflow: 'Illustrious', model: 'old' }, prompt: 'a dog', negative: 'n', size: '1', loras: false, detail: true, own: { Illustrious: { steps: '3', cfg: '2' }, SDXL: { steps: '9' } } });
  const got = P.fromInfo(t, 'Illustrious', 'm', { values: { prompt: 'a fox', seed: 4242, steps: 7, sampler: 'euler', width: 832, height: 1216, hr_on: true }, detailer: { on: false } });
  assert.deepEqual(got, tab({ choice: { workflow: 'Illustrious', model: 'm' }, hires: true, own: { Illustrious: { steps: '7', cfg: '2', sampler: 'euler', seed: '4242' }, SDXL: { steps: '9' } } }));
  assert.deepEqual([t.prompt, t.own.Illustrious.steps], ['a dog', '3'], 'the one given is not changed');
  // Only ControlNet's rows ticked: the rest is the box's own still.
  assert.deepEqual(P.fromInfo(t, 'Illustrious', 'm', { values: {} }), { ...t, choice: { workflow: 'Illustrious', model: 'm' } });
});

test('the box has room for as many pictures as the main process takes', () => {
  const Derive = require('../../../main/derive.js');
  assert.deepEqual(P.MOST, { references: Derive.MAX_REFERENCES, control: Derive.MAX_CONTROLS });
  assert.equal(require('../src/control-form.js').UNITS, Derive.MAX_CONTROLS);
});

test('how many pictures Create\'s Count and Batch make is said when it is more than one', () => {
  const said = (count, batch) => P.howMany({ count, batch });
  assert.deepEqual([said('1', '1'), said('1', ''), said('x', '1'), said('0', '3')], ['', '', '', '']);
  assert.deepEqual([said('2', '3'), said('4', '1'), said('1', '2')], ['6 pictures: Create\'s Count 2, Batch 3', '4 pictures: Create\'s Count 4', '2 pictures: Create\'s Batch 2']);
});

const KEPT = { values: { prompt: 'old', negative: 'kept bad', model: 'm', steps: '24', cfg: '4.5', seed: '77', batch: '1', hr_on: true }, loras: [{ name: 'a.safetensors', weight: '0.8', on: true }], styles: ['Kept'], own: {}, count: '1' };
const CREATE = { prompt: 'a fox <lora:fur:0.5>', negative: null, styles: ['Anime'], count: '3', batch: '2' };
const tab = (more) => ({ ...P.blankTab(), ...more });
const SIZE = { width: 832, height: 1216 };

test('an empty prompt is Create\'s with its styles; the box\'s own goes as it is; the count and the batch are Create\'s', () => {
  const empty = P.formOf(tab(), ILL, KEPT, CREATE, SIZE, 'mine');
  assert.deepEqual([empty.values.prompt, empty.styles, empty.values.model, empty.values.width, empty.values.height], ['a fox <lora:fur:0.5>', ['Anime'], 'mine', 832, 1216]);
  assert.deepEqual([empty.count, empty.values.batch, empty.values.seed, empty.values.steps], ['3', '2', '-1', '24'], 'a seed of the box\'s own; the steps as Create had them');
  assert.equal(empty.values.hr_on, false, 'Hires fix has a tick of its own here');
  const own = P.formOf(tab({ prompt: 'the woman in image 1', hires: true, own: { Illustrious: { steps: '9', seed: '5' }, Klein: { steps: '4' } } }), ILL, KEPT, CREATE, SIZE, 'mine');
  assert.deepEqual([own.values.prompt, own.styles, own.values.steps, own.values.seed, own.values.hr_on], ['the woman in image 1', [], '9', '5', true]);
  assert.equal(KEPT.values.steps, '24', 'what Create kept is not changed');
});

test('the negative: the box\'s, else Create\'s, else the one the workflow last had', () => {
  assert.equal(P.formOf(tab(), ILL, KEPT, CREATE, SIZE, 'm').values.negative, 'kept bad');
  assert.equal(P.formOf(tab(), ILL, KEPT, { ...CREATE, negative: 'now' }, SIZE, 'm').values.negative, 'now');
  assert.equal(P.formOf(tab({ negative: 'mine' }), ILL, KEPT, { ...CREATE, negative: 'now' }, SIZE, 'm').values.negative, 'mine');
});

test('Use the same LoRAs: ticked, Create\'s rows go; not ticked, none, also none named in a prompt', () => {
  assert.deepEqual(P.formOf(tab(), ILL, KEPT, CREATE, SIZE, 'm').loras, KEPT.loras);
  const none = P.formOf(tab({ loras: false }), ILL, KEPT, CREATE, SIZE, 'm');
  assert.deepEqual([none.loras, none.values.prompt], [[], 'a fox']);
  assert.equal(P.formOf(tab({ loras: false, prompt: 'x, <lora:b:1>' }), ILL, KEPT, CREATE, SIZE, 'm').values.prompt, 'x');
  assert.equal(P.along(tab(), ILL, { loras: [...KEPT.loras, { name: 'off.safetensors', weight: '1', on: false }, { name: 'zero.safetensors', weight: '0', on: true }] }), 'a 0.8');
  assert.equal(P.along(tab(), ILL, { loras: [] }), 'Create has none for Illustrious');
  assert.equal(P.along(tab(), ILL, { loras: [], lorasOf: 'MOSS Image: text to image' }), 'Create has none for MOSS Image: text to image', 'whose rows it takes');
  assert.equal(P.along(tab(), ILL, KEPT, 'a fox <lora:fur:0.5> <lora:a:1>'), 'a 0.8, fur 0.5', 'a tag too, and a row wins over one');
  assert.equal(P.along(tab({ prompt: 'x <lora:own:1>' }), ILL, { loras: [] }, 'a fox <lora:fur:0.5>'), 'own 1', 'the prompt that goes');
  assert.equal(P.along(tab({ loras: false }), ILL, KEPT), 'None is loaded');
  assert.equal(P.along(tab(), { ...ILL, loras: false }, KEPT), 'This workflow takes none');
});

test('what is kept is read back, and anything else becomes the blank box', () => {
  const blank = { tab: 'references', references: P.blankTab(), control: P.blankTab() };
  for (const bad of [null, 'x', [], 3, { tab: 'other', references: [], control: 7 }]) assert.deepEqual(P.clean(bad), blank);
  const state = { tab: 'control', references: tab({ choice: { workflow: 'Klein', model: 'm' }, prompt: 'p', loras: false, own: { Klein: { steps: '4' } } }), control: tab({ hires: true, detail: true, negative: 'n' }) };
  assert.deepEqual(P.clean(JSON.parse(JSON.stringify(state))), state);
  const odd = P.clean({ references: { choice: { workflow: 1 }, prompt: {}, size: '2', hires: 'yes', own: { Klein: { steps: 4, cfg: '2', other: 'x' }, Bad: 1 } } }).references;
  assert.deepEqual(odd, tab({ own: { Klein: { cfg: '2' } } }));
});

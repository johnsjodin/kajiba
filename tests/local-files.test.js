'use strict';
// The files a workflow from somebody else names (main/local-files.js), and the draft made of it on this computer (main/draft.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../main/local-files.js');
const Draft = require('../main/draft.js');
const { INFO, API, UI } = require('./helpers/pack-workflow.js');

const copy = (o) => JSON.parse(JSON.stringify(o));

test('a file that is here in another folder is taken from there, when it is the only one of its name', () => {
  const graph = {
    1: { class_type: 'VAELoader', inputs: { vae_name: 'qwen/V.safetensors' } },
    2: { class_type: 'VAELoader', inputs: { vae_name: 'two.safetensors' } },
    3: { class_type: 'VAELoader', inputs: { vae_name: 'here.safetensors' } },
    4: { class_type: 'Pack LoRAs', inputs: { loras: '[{"name":"x\\\\l.safetensors","enabled":true,"weight":0.5}]' } },
    5: { class_type: 'Power Lora', inputs: { lora_1: { on: true, lora: 'l.safetensors', strength: 1 }, note: 'l.safetensors' } },
  };
  const vaes = ['v.safetensors', 'a/two.safetensors', 'b/two.safetensors', 'here.safetensors', 'sub/here.safetensors'];
  L.relocate(graph, (cls, input) => (input === 'vae_name' ? vaes : null), ['Qwen\\l.safetensors']);
  assert.deepEqual([1, 2, 3].map((i) => graph[i].inputs.vae_name), ['v.safetensors', 'two.safetensors', 'here.safetensors']);
  assert.deepEqual(JSON.parse(graph[4].inputs.loras), [{ name: 'Qwen\\l.safetensors', enabled: true, weight: 0.5 }]);
  assert.deepEqual(graph[5].inputs, { lora_1: { on: true, lora: 'Qwen\\l.safetensors', strength: 1 }, note: 'l.safetensors' });
});

test('a LoRA that is not here is left out: a pack\'s row turned off, ComfyUI\'s loader taken out with its links going on', () => {
  const graph = {
    1: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'm' } },
    2: { class_type: 'LoraLoader', inputs: { model: ['1', 0], clip: ['1', 1], lora_name: 'gone-a', strength_model: 1, strength_clip: 1 } },
    3: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['2', 0], lora_name: 'gone-b', strength_model: 1 } },
    4: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['3', 0], lora_name: 'here', strength_model: 1 } },
    5: { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 1], text: 'x' } },
    6: { class_type: 'Pack LoRAs', inputs: { model: ['4', 0], loras: '[{"name":"gone-c","enabled":true},{"name":"gone-d","enabled":false},{"name":"here","enabled":true}]' } },
    7: { class_type: 'Power Lora', inputs: { model: ['6', 0], lora_1: { on: true, lora: 'gone-e' }, list: '[1,2]', broken: '[{' } },
  };
  assert.deepEqual(L.leaveOut(graph, ['here']).sort(), ['gone-a', 'gone-b', 'gone-c', 'gone-e']);
  assert.deepEqual(Object.keys(graph), ['1', '4', '5', '6', '7']);
  assert.deepEqual([graph[4].inputs.model, graph[5].inputs.clip], [['1', 0], ['1', 1]]);
  assert.deepEqual(JSON.parse(graph[6].inputs.loras).map((r) => r.enabled), [false, false, true]);
  assert.deepEqual(graph[7].inputs.lora_1, { on: false, lora: 'gone-e' });
  assert.deepEqual(L.leaveOut(graph, ['here']), [], 'a second time there is nothing left');
});

test('many LoRA rows and loaders, and loaders in a ring, are gone through at once (security review 2026-12-12)', () => {
  const N = 8000, chain = { m: { class_type: 'UNETLoader', inputs: {} } };
  for (let i = 0; i < N; i++) chain['l' + i] = { class_type: 'LoraLoaderModelOnly', inputs: { model: [i ? 'l' + (i - 1) : 'm', 0], lora_name: 'gone' + i } };
  chain.end = { class_type: 'KSampler', inputs: { model: ['l' + (N - 1), 0] } };
  const rows = JSON.stringify(Array.from({ length: 20000 }, (_, i) => ({ name: 'x/' + i, enabled: true })));
  const listed = { 1: { class_type: 'Pack LoRAs', inputs: { loras: rows } } };
  const ring = { a: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['b', 0], lora_name: 'gone' } }, b: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['a', 0], lora_name: 'gone' } }, end: { class_type: 'KSampler', inputs: { model: ['a', 0] } } };
  const t = Date.now();
  assert.equal(L.leaveOut(chain, []).length, N);
  L.relocate(listed, () => null, Array.from({ length: 500 }, (_, i) => 'here/' + i));
  L.leaveOut(ring, []);
  assert.ok(Date.now() - t < 500, 'took ' + (Date.now() - t) + ' ms');
  assert.deepEqual(chain, { m: chain.m, end: { class_type: 'KSampler', inputs: { model: ['m', 0] } } });
  assert.equal(JSON.parse(listed[1].inputs.loras)[499].name, 'here/499');
});

test('the draft says which LoRAs are left out, and not that they, or a picture that has a box, are missing', () => {
  const api = copy(API);
  api[7].inputs.vae_name = 'flux/v.safetensors';
  api[1].inputs.unet_name = 'gone.safetensors';
  const { draft, shown, foreign } = Draft.make({ api, ui: JSON.stringify(UI) }, 'Swap', INFO);
  assert.deepEqual(shown.leftOut, ['not-here.safetensors']);
  assert.equal(shown.own.find((c) => c.type === 'picture').lacks, true, 'the author\'s picture is not here: the workflow needs its box');
  assert.deepEqual(shown.missing, { nodes: [], values: ['gone.safetensors (UNETLoader)'] });
  assert.equal(draft.graph[7].inputs.vae_name, 'v.safetensors');
  assert.equal(api[7].inputs.vae_name, 'flux/v.safetensors', 'what was read is not changed');
  assert.match(draft.graph[8].inputs.loras, /"enabled":true/, 'it counts again once it is there');
  assert.ok(foreign.some((n) => n.type === 'Pack Crop' && n.pack === 'test-pack'));
  assert.deepEqual(shown.own.find((c) => c.label === 'Feather'), { type: 'int', label: 'Feather', group: 'Pack Crop - Your picture', value: '24', multiline: false, tip: '', on: false });
  // The value of a text is not sent to the page: it can be long, and the box shows only which field it is.
  assert.equal(Draft.make({ api, ui: '' }, 'Swap', INFO, { kind: 'generate' }).draft.kind, 'generate');
  assert.throws(() => Draft.make({ api: { 1: {} }, ui: '' }, 'x', INFO), /not a ComfyUI workflow/);
});

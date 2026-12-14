'use strict';
// Load workflow's guess (main/guess.js): the controls of a ComfyUI graph in the API form.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Guess = require('../main/guess.js');
const Workflow = require('../main/workflow.js');

const KREA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));

test('the guess finds what was written by hand for Krea 2, and the denoise too', () => {
  const d = Guess.guess(KREA.graph, 'Krea');
  assert.deepEqual(d.controls, { ...KREA.controls, denoise: { node: '3', input: 'denoise' }, negative: { node: '13', input: 'text' } });
  assert.deepEqual([d.loras, d.outputs, d.family, d.kind], [KREA.loras, KREA.outputs, 'krea2', 'generate']);
  assert.equal(d.fields.negative.list[d.fields.negative.guess].node, '13', 'the negative was zeroed: it is a text now (main/negative.js)');
  const file = Guess.finish(d, { from: 'krea.json', when: '2026-12-09' });
  assert.deepEqual(Workflow.read(JSON.stringify(file)).controls, file.controls, 'what it makes reads as a Bloom workflow');
});

// Like ComfyUI's Krea 2 template: the prompt comes through switches from a "User Prompt" beside a "System Prompt", the size from a
// resolution node, and a sampler of the custom kind.
const TEMPLATE = {
  1: { class_type: 'UNETLoader', inputs: { unet_name: 'm.safetensors', weight_dtype: 'default' } },
  2: { class_type: 'CLIPLoader', inputs: { clip_name: 'c.safetensors', type: 'qwen_image' } },
  3: { class_type: 'VAELoader', inputs: { vae_name: 'v.safetensors' } },
  4: { class_type: 'PrimitiveStringMultiline', inputs: { value: 'You are a prompt engineer' }, _meta: { title: 'Text String (System Prompt)' } },
  5: { class_type: 'PrimitiveStringMultiline', inputs: { value: 'a fox' }, _meta: { title: 'Text String (User Prompt)' } },
  6: { class_type: 'StringConcatenate', inputs: { string_a: ['4', 0], string_b: ['5', 0], delimiter: '' } },
  7: { class_type: 'ComfySwitchNode', inputs: { switch: false, on_true: ['6', 0], on_false: ['5', 0] } },
  8: { class_type: 'CLIPTextEncode', inputs: { text: ['7', 0], clip: ['2', 0] } },
  9: { class_type: 'CLIPTextEncode', inputs: { text: 'blurry', clip: ['2', 0] }, _meta: { title: 'Negative' } },
  10: { class_type: 'ResolutionSelector', inputs: { aspect_ratio: '1:1', megapixels: 1 } },
  11: { class_type: 'EmptySD3LatentImage', inputs: { width: ['10', 0], height: ['10', 1], batch_size: 1 } },
  12: { class_type: 'RandomNoise', inputs: { noise_seed: 5 } },
  13: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
  14: { class_type: 'BasicScheduler', inputs: { scheduler: 'simple', steps: 20, denoise: 1, model: ['1', 0] } },
  15: { class_type: 'CFGGuider', inputs: { cfg: 4, model: ['1', 0], positive: ['8', 0], negative: ['9', 0] } },
  16: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['12', 0], guider: ['15', 0], sampler: ['13', 0], sigmas: ['14', 0], latent_image: ['11', 0] } },
  17: { class_type: 'VAEDecode', inputs: { samples: ['16', 0], vae: ['3', 0] } },
  18: { class_type: 'SaveImage', inputs: { images: ['17', 0], filename_prefix: 'x' } },
  19: { class_type: 'PrimitiveStringMultiline', inputs: { value: 'unused' }, _meta: { title: 'Prompt (not connected)' } },
};

test('through switches, a custom sampler and a size from a resolution node, the guess finds each control', () => {
  const d = Guess.guess(TEMPLATE, 'T');
  const at = (key) => d.controls[key] && d.controls[key].node + '.' + d.controls[key].input;
  assert.deepEqual(['prompt', 'negative', 'seed', 'steps', 'cfg', 'sampler', 'scheduler', 'width', 'height', 'batch', 'model', 'vae'].map(at),
    ['5.value', '9.text', '12.noise_seed', '14.steps', '15.cfg', '13.sampler_name', '14.scheduler', '11.width', '11.height', '11.batch_size', '1.unet_name', '3.vae_name']);
  assert.deepEqual(d.controls.text_encoders, [{ node: '2', input: 'clip_name' }]);
  assert.deepEqual([d.family, d.outputs, d.loras], ['qwen21', ['18'], { model: ['1', 0], clip: null }]);
  assert.ok(d.fields.prompt.list.some((c) => c.node === '4'), 'the System Prompt is there to choose, not chosen');
  assert.ok(!d.fields.prompt.list.some((c) => c.node === '19'), 'a field nothing uses is not there: setting it would do nothing');
  // The size, fed by a link, gets a plain value; the prompt can be another field, and a control can be left out.
  const file = Guess.finish(d, { name: ' Mine ', prompt: d.fields.prompt.list.findIndex((c) => c.node === '4'), negative: -1 });
  assert.equal(file.name, 'Mine');
  assert.deepEqual([file.graph[11].inputs.width, file.graph[11].inputs.height], [1024, 1024]);
  assert.deepEqual(TEMPLATE[11].inputs.width, ['10', 0], 'the graph it came from is not changed');
  assert.deepEqual(file.controls.prompt, { node: '4', input: 'value' });
  assert.equal(file.controls.negative, undefined);
  Workflow.read(JSON.stringify(file));
  assert.throws(() => Guess.finish(d, { name: ' ' }), /needs a name/);
});

test('a size from a node that takes nothing in is set there; a size of 0, a node\'s own reckoning, is no size', () => {
  const size = (inputs) => ({ ...TEMPLATE, 10: { class_type: 'Pack Latent Size', inputs } });
  const one = Guess.guess(size({ width: 1152, height: 1728, ratio: '2:3' }), 'T');
  assert.deepEqual([one.controls.width, one.controls.height], [{ node: '10', input: 'width' }, { node: '10', input: 'height' }]);
  assert.equal(one.fields.width.list.length, 1, 'found by its own name and through the link, there once');
  const seed = { ...TEMPLATE, 12: { class_type: 'RandomNoise', inputs: { noise_seed: ['20', 0] } }, 20: { class_type: 'Pack Seed', inputs: { seed: 7 } } };
  assert.deepEqual(Guess.guess(seed, 'T').controls.seed, { node: '20', input: 'seed' });
  const reckoned = Guess.guess(size({ multiple_of: 16 }), 'T');
  assert.deepEqual(reckoned.controls.width, { node: '11', input: 'width' }, 'a number a size is reckoned from is not the size');
  const resize = { ...TEMPLATE, 11: { class_type: 'Pack Resize', inputs: { width: 0, height: 0, megapixels: 2 } } };
  assert.deepEqual([Guess.guess(resize, 'T').controls.width, Guess.guess(resize, 'T').fields.width.guess], [undefined, -1]);
});

test('a page answers with indexes only: anything else leaves the control out, and a family must be one Bloom knows', () => {
  const d = Guess.guess(KREA.graph, 'Krea');
  const file = Guess.finish(d, { prompt: 'constructor', seed: 99, steps: '1', text_encoders: [0, 0, 'x', -1], family: '' });
  assert.deepEqual([file.controls.prompt, file.controls.seed, file.controls.steps, file.family], [undefined, undefined, undefined, '']);
  assert.deepEqual(file.controls.text_encoders, [{ node: '11', input: 'clip_name' }]);
  assert.throws(() => Guess.finish(d, { family: 'toString' }), /no family called toString/);
  assert.throws(() => Guess.finish(d, { name: 'x'.repeat(81) }), /at most 80/);
  assert.equal(Guess.finish(d, { loras: false }).loras, null);
});

test('what ComfyUI lacks is named: a node type, and a value its list has not got; the page sees the fields as text', () => {
  const info = {
    UNETLoader: { input: { required: { unet_name: [['other.safetensors']], weight_dtype: [['default']] } } },
    CLIPLoader: { input: { required: { clip_name: ['COMBO', { options: ['qwen.safetensors'] }], type: [['krea2']] } } },
    VAELoader: { input: { required: { vae_name: [['qwen_image_vae.safetensors']] } } },
  };
  const graph = KREA.graph;
  const lack = Workflow.missing(info, graph);
  assert.ok(lack.nodes.includes('KSampler') && lack.nodes.includes('PreviewImage'));
  assert.ok(lack.values.some((v) => v === graph[10].inputs.unet_name + ' (UNETLoader)'), lack.values.join(' / '));
  assert.ok(lack.values.some((v) => / \(CLIPLoader\)$/.test(v)));
  assert.ok(!lack.values.some((v) => / \(VAELoader\)$/.test(v)));
  const d = Guess.guess(TEMPLATE, 'T');
  const page = Guess.shown(d, lack);
  assert.equal(page.fields.width.list.find((c) => c.input === 'width').value, 'from another node');
  assert.deepEqual(page.fields.text_encoders.guess, [0]);
  assert.ok(page.families.some((f) => f.id === 'krea2' && f.label === 'Krea 2'));
  assert.ok(!page.families.some((f) => f.id === 'xl' || f.id === 'nopicture'), 'a file\'s, never a workflow\'s');
  assert.equal(JSON.stringify(page).includes('Infinity'), false);
});

test('a graph that gives no picture, or is not in the API form, is refused', () => {
  assert.throws(() => Guess.guess({ 1: { class_type: 'CLIPLoader', inputs: {} } }), /no Save Image or Preview Image/);
  assert.throws(() => Guess.guess({ nodes: [], links: [] }), /not a ComfyUI workflow in the API form/);
});

test('Save Image (Advanced) gives the pictures too, and the CLIP type says the family only where it is one family\'s', () => {
  const graph = (type) => ({
    1: { class_type: 'CLIPLoader', inputs: { clip_name: 'te.safetensors', type, device: 'default' } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: 'a fox', clip: ['1', 0] } },
    3: { class_type: 'SaveImageAdvanced', inputs: { images: ['2', 0], filename_prefix: 'x' } },
  });
  assert.deepEqual(Guess.guess(graph('qwen_image')).outputs, ['3']);
  assert.equal(Guess.guess(graph('qwen_image')).family, 'qwen21');
  assert.equal(Guess.guess(graph('moss_image')).family, 'moss');
  assert.equal(Guess.guess(graph('stable_diffusion')).family, '', 'Anima and SD 1.5 alike');
});

'use strict';
// Bloom workflows (main/workflow.js) and the ones that come with Kajiba (main/workflows/).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Workflow = require('../main/workflow.js');

const DIR = path.join(__dirname, '..', 'main', 'workflows');
const krea = () => Workflow.read(fs.readFileSync(path.join(DIR, 'krea2-turbo-t2i.json'), 'utf8'), 'krea2-turbo-t2i.json');

test('every workflow that comes with Kajiba reads, and every control points at a field in its graph', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 1);
  for (const f of files) {
    const w = Workflow.read(fs.readFileSync(path.join(DIR, f), 'utf8'), f);
    assert.ok(w.controls.prompt, f + ' has a prompt');
    assert.ok(w.controls.seed, f + ' has a seed');
    for (const id of w.outputs) assert.ok(['SaveImage', 'PreviewImage'].includes(w.graph[id].class_type), f + ': an output gives pictures');
  }
});

test('an empty field is missing as a file, not as nothing', () => {
  const info = { LoadImage: { input: { required: { image: [['a.png'], { image_upload: true }] } } } };
  assert.deepEqual(Workflow.missing(info, { 1: { class_type: 'LoadImage', inputs: { image: '' } } }).values, ['a file (LoadImage)']);
});

test('a LoRA that is not here is left out of a loaded workflow only: Bloom\'s own keeps its, so that the run is refused', () => {
  const moss = Workflow.read(fs.readFileSync(path.join(DIR, 'moss-edit.json'), 'utf8'), 'moss-edit.json'), id = moss.loras.model[0];
  const lists = { allLoras: ['mine.safetensors'], loras: ['mine.safetensors'] };
  assert.equal(moss.graph[id].class_type, 'LoraLoaderModelOnly', 'its LoRA rows start at its own LoRA');
  assert.deepEqual(Workflow.build(moss, { values: {} }, lists)[id].inputs, moss.graph[id].inputs);
  const rows = Workflow.build(moss, { values: {}, loras: [{ name: 'mine.safetensors', weight: 1 }] }, lists);
  assert.ok(rows[rows.kajiba_lora_1.inputs.model[0]], 'the row takes the model from a node that is there');
  assert.equal(Workflow.build({ ...moss, source: { loaded: 'moss.json' } }, { values: {} }, lists)[id], undefined);
});

test('the values go into the fields the workflow points at, and the workflow itself is not changed', () => {
  const w = krea(), before = JSON.stringify(w.graph);
  const g = Workflow.build(w, { values: { prompt: 'a red fox', seed: 1849203311, steps: 10, cfg: 1.5, width: 832, height: 1216, batch: 2, model: 'Krea2_Turbo_convrot_int8mixed.safetensors', text_encoders: ['qwen3vl_8b_int8_convrot.safetensors'] } });
  assert.equal(g['6'].inputs.text, 'a red fox');
  assert.equal(g['3'].inputs.seed, 1849203311);
  assert.equal(g['3'].inputs.steps, 10);
  assert.equal(g['3'].inputs.cfg, 1.5);
  assert.deepEqual([g['5'].inputs.width, g['5'].inputs.height, g['5'].inputs.batch_size], [832, 1216, 2]);
  assert.equal(g['10'].inputs.unet_name, 'Krea2_Turbo_convrot_int8mixed.safetensors');
  assert.equal(g['11'].inputs.clip_name, 'qwen3vl_8b_int8_convrot.safetensors');
  assert.equal(JSON.stringify(w.graph), before);
});

test('a value out of bounds, or a name ComfyUI does not have, is refused', () => {
  const w = krea();
  assert.throws(() => Workflow.build(w, { values: { steps: 0 } }), /Steps must be a whole number from 1/);
  assert.throws(() => Workflow.build(w, { values: { width: 10000 } }), /The width/);
  assert.throws(() => Workflow.build(w, { values: { seed: -1 } }), /The seed/);
  assert.throws(() => Workflow.build(w, { values: { prompt: 5 } }), /prompt must be text/);
  assert.throws(() => Workflow.build(w, { values: { model: '..\\..\\x.safetensors' } }, { model: ['JANK2_v1.0_INT8_CONVROT.safetensors'] }), /ComfyUI has no model called/);
  assert.throws(() => Workflow.build(w, { values: { text_encoders: ['a', 'b'] } }), /has 1 text encoder$/);
  // A value for a field the workflow has not got is let go of: Bloom shows no control for it.
  assert.equal(w.controls.denoise, undefined);
  assert.equal(Workflow.build(w, { values: { denoise: 0.3 } })['3'].inputs.denoise, 1);
});

test('a spot\'s clicks go to SAM 3 as JSON of whole numbers only; one on the thing is needed, none off it is fine', () => {
  assert.equal(Workflow.valueFor('spot_plus', [{ x: 12, y: 340 }, { x: 0, y: 8192 }]), '[{"x":12,"y":340},{"x":0,"y":8192}]');
  assert.equal(Workflow.valueFor('spot_minus', []), '[]');
  // What a page adds besides x and y is not sent.
  assert.equal(Workflow.valueFor('spot_minus', [{ x: 1, y: 2, label: '"]}' }]), '[{"x":1,"y":2}]');
  assert.throws(() => Workflow.valueFor('spot_plus', []), /A spot takes from 1 to 32 clicks/);
  assert.throws(() => Workflow.valueFor('spot_plus', '[{"x":1,"y":2}]'), /A spot takes/);
  assert.throws(() => Workflow.valueFor('spot_plus', Array.from({ length: 33 }, () => ({ x: 1, y: 1 }))), /from 1 to 32/);
  assert.throws(() => Workflow.valueFor('spot_plus', [{ x: 1.5, y: 2 }]), /A click's x/);
  assert.throws(() => Workflow.valueFor('spot_plus', [{ x: 1, y: -1 }]), /A click's y/);
  assert.throws(() => Workflow.valueFor('spot_plus', [{ x: 1, y: 8193 }]), /A click's y/);
  assert.throws(() => Workflow.valueFor('spot_plus', [null]), /A click's x/);
  assert.throws(() => Workflow.valueFor('spot_plus', [{ x: '4', y: 2 }]), /A click's x/);
  assert.throws(() => Workflow.valueFor('spot_plus', [{ x: 4, y: true }]), /A click's y/);
});

test('the LoRA rows become a chain after the model, in order, and everything that took the model takes the last one', () => {
  const w = krea();
  const g = Workflow.build(w, { loras: [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }, { name: 'off.safetensors', weight: 0 }, { name: 'WarmLightSlider-KREA2_v1.safetensors', weight: -0.4 }] }, { loras: ['Detailer-KREA2.safetensors', 'WarmLightSlider-KREA2_v1.safetensors'] });
  assert.deepEqual(g.kajiba_lora_1, { class_type: 'LoraLoaderModelOnly', inputs: { model: ['10', 0], lora_name: 'Detailer-KREA2.safetensors', strength_model: 0.6 } });
  assert.deepEqual(g.kajiba_lora_2.inputs.model, ['kajiba_lora_1', 0]);
  assert.equal(g.kajiba_lora_2.inputs.strength_model, -0.4);
  assert.equal(g.kajiba_lora_3, undefined, 'a row at 0 does nothing and is left out');
  assert.deepEqual(g['3'].inputs.model, ['kajiba_lora_2', 0]);
  assert.throws(() => Workflow.build(w, { loras: [{ name: 'nope.safetensors', weight: 1 }] }, { loras: [] }), /no LoRA called nope/);
  // ComfyUI's own bounds, as Bloom's box has them (L9): 12 goes, 101 does not.
  assert.throws(() => Workflow.build(w, { loras: [{ name: 'Detailer-KREA2.safetensors', weight: 101 }] }), /weight/);
  const strong = Workflow.build(w, { loras: [{ name: 'Detailer-KREA2.safetensors', weight: 12 }] });
  assert.deepEqual(Object.values(strong).filter((n) => /^LoraLoader/.test(n.class_type)).map((n) => n.inputs.strength_model), [12]);
  assert.deepEqual(Workflow.build(w, {})['3'].inputs.model, ['10', 0], 'no rows, no chain');
});

test('with a place for the text encoder too, each LoRA loads on both, and the text encoder\'s users follow', () => {
  const sdxl = Workflow.read(JSON.stringify({
    name: 'SDXL', kind: 'generate',
    graph: {
      4: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'x.safetensors' } },
      6: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['4', 1] } },
      7: { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['4', 1] } },
      3: { class_type: 'KSampler', inputs: { model: ['4', 0], positive: ['6', 0], negative: ['7', 0], seed: 0 } },
      8: { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
      9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'x' } },
    },
    controls: { prompt: { node: '6', input: 'text' }, negative: { node: '7', input: 'text' }, seed: { node: '3', input: 'seed' } },
    loras: { model: ['4', 0], clip: ['4', 1] },
    outputs: ['9'],
  }));
  const g = Workflow.build(sdxl, { values: { negative: 'blurry' }, loras: [{ name: 'a.safetensors', weight: 0.5 }] });
  assert.deepEqual(g.kajiba_lora_1.inputs, { model: ['4', 0], clip: ['4', 1], lora_name: 'a.safetensors', strength_model: 0.5, strength_clip: 0.5 });
  assert.deepEqual(g['6'].inputs.clip, ['kajiba_lora_1', 1]);
  assert.deepEqual(g['7'].inputs.clip, ['kajiba_lora_1', 1]);
  assert.deepEqual(g['3'].inputs.model, ['kajiba_lora_1', 0]);
  assert.deepEqual(g['8'].inputs.vae, ['4', 2], 'the VAE is not the text encoder');
  assert.equal(g['7'].inputs.text, 'blurry');
  assert.deepEqual(g['9'], { class_type: 'PreviewImage', inputs: { images: ['8', 0] } }, 'nothing is saved in ComfyUI\'s output');
});

test('a broken workflow file says what is wrong', () => {
  const base = { name: 'x', kind: 'generate', graph: { 1: { class_type: 'PreviewImage', inputs: {} } }, outputs: ['1'] };
  const bad = (change, why) => assert.throws(() => Workflow.read(JSON.stringify({ ...base, ...change }), 'x.json'), why);
  assert.throws(() => Workflow.read('{', 'x.json'), /x\.json is not JSON/);
  bad({ name: ' ' }, /no name/);
  bad({ kind: 'video' }, /kind is not one of/);
  bad({ graph: {} }, /no graph/);
  bad({ graph: { 1: { inputs: {} } } }, /not a node in the API form/);
  bad({ controls: { colour: { node: '1', input: 'x' } } }, /does not know: colour/);
  bad({ controls: { prompt: { node: '1', input: 'text' } } }, /prompt points at no field/);
  bad({ loras: { model: ['9', 0] } }, /LoRA place/);
  bad({ outputs: ['2'] }, /no node gives the pictures/);
});

test('a name every object has is refused as a node, its type, a control or the family; a control keeps only what Bloom knows', () => {
  const file = () => JSON.parse(fs.readFileSync(path.join(DIR, 'krea2-turbo-t2i.json'), 'utf8'));
  const refused = (change, why) => {
    const w = file();
    change(w);
    assert.throws(() => Workflow.read(JSON.stringify(w), 'x.json'), why);
  };
  for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
    refused((w) => { w.graph[name] = w.graph['3']; }, /is not a node in the API form/);
    refused((w) => { w.graph['3'].class_type = name; }, /node 3 is not a node in the API form/);
    refused((w) => { w.graph['3'].inputs.odd = [name, 0]; }, /node 3 takes something from a node that is not there/);
    refused((w) => { w.controls[name] = w.controls.seed; }, /a control Bloom does not know/);
    refused((w) => { w.family = name; }, /its family/);
    refused((w) => { w.loras = { model: [name, 0] }; }, /its LoRA place/);
    refused((w) => { w.outputs = [name]; }, /no node gives the pictures/);
  }
  const w = file();
  w.controls.seed = { ...w.controls.seed, more: 'x'.repeat(1000) };
  w.controls.text_encoders = w.controls.text_encoders.map((f) => ({ ...f, more: 1 }));
  assert.deepEqual(Workflow.read(JSON.stringify(w), 'x.json').controls, krea().controls);
  const { negative, ...said } = krea().controls; // the negative is put in as it is read (main/negative.js)
  assert.deepEqual(negative, { node: '13', input: 'text' });
  assert.deepEqual(said, file().controls, 'all a file of Kajiba\'s own says is kept');
});

test('a page is told each control with the workflow\'s own value; a folder\'s bad file is named and the others still read', (t) => {
  const d = Workflow.describe(krea());
  assert.equal(d.name, 'Krea 2 Turbo: text to image');
  assert.deepEqual([d.family, d.label], ['krea2', 'Krea 2']);
  assert.deepEqual([d.values.steps, d.values.cfg, d.values.sampler, d.values.width, d.values.model], [8, 1, 'euler', 1024, 'JANK2_v1.0_INT8_CONVROT.safetensors']);
  assert.deepEqual(d.values.text_encoders, ['qwen3vl_4b_fp8_scaled.safetensors']);
  assert.equal(d.loras, true);
  // MOSS Image: edit can do nothing without a picture, so Create does not list it (From pictures does).
  const edit = Workflow.describe(Workflow.read(fs.readFileSync(path.join(DIR, 'moss-edit.json'), 'utf8'), 'moss-edit.json'));
  assert.deepEqual([d.needsPicture, d.references, edit.needsPicture, edit.references], [false, 0, true, 4]);
  const mine = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kajiba-wf-'));
  t.after(() => fs.rmSync(mine, { recursive: true, force: true }));
  fs.writeFileSync(path.join(mine, 'bad.json'), '{');
  fs.copyFileSync(path.join(DIR, 'krea2-turbo-t2i.json'), path.join(mine, 'same-name.json'));
  const { all, broken } = Workflow.readFolders([DIR, mine, path.join(mine, 'missing')]);
  assert.ok(all.has('Krea 2 Turbo: text to image'));
  assert.equal(broken.length, 2);
  assert.match(broken[0], /bad\.json is not JSON/);
  assert.equal(broken[1], 'same-name.json: there is a workflow called Krea 2 Turbo: text to image already', 'a second of a name is named');
});

// uicheck 2026-12-09, L12 (John: "Ja, som designen"; design, varv 7): an SDXL or Illustrious checkpoint holds its text encoders and its
// VAE. The VAE is the checkpoint's until another is picked; the text encoders are the checkpoint's, and not picked.
test('the VAE is the checkpoint\'s for "", or a VAE file in a loader of its own', () => {
  for (const f of ['illustrious-t2i.json', 'sdxl-t2i.json']) {
    const w = Workflow.read(fs.readFileSync(path.join(DIR, f), 'utf8'), f);
    const d = Workflow.describe(w);
    assert.equal(d.values.vae, '', f + ': the checkpoint\'s at first');
    assert.deepEqual(d.builtin, ['text_encoders', 'vae'], f);
    const own = Workflow.build(w, { values: { vae: 'flux2-vae.safetensors' } }, { vae: ['flux2-vae.safetensors'] });
    const at = w.controls.vae.node;
    assert.equal(own[at].class_type, 'VAELoader');
    assert.equal(own[at].inputs.vae_name, 'flux2-vae.safetensors');
    const decode = Object.values(own).find((n) => n.class_type === 'VAEDecode');
    assert.deepEqual(decode.inputs.vae, [at, 0], f + ': decoded with the file picked');
    for (const values of [{ vae: '' }, {}]) {
      const g = Workflow.build(w, { values }, { vae: ['flux2-vae.safetensors'] });
      assert.equal(g[at], undefined, f + ': no loader for the checkpoint\'s own');
      assert.deepEqual(Object.values(g).find((n) => n.class_type === 'VAEDecode').inputs.vae, w.controls.vae.builtin, f);
      assert.deepEqual(Workflow.missing({ VAELoader: { input: { required: { vae_name: [['flux2-vae.safetensors']] } } } }, g).values, [], f + ': nothing missing');
    }
    assert.throws(() => Workflow.build(w, { values: { vae: 'gone.safetensors' } }, { vae: ['flux2-vae.safetensors'] }), /no vae called gone/);
  }
  assert.deepEqual(Workflow.describe(krea()).builtin, [], 'Krea 2 has its files in loaders of their own');
});

// security review 2026-12-09-security-refine, finding 1: only the job's own uploads are let through as "[temp]".
test('a picture in temp is let through only when the job uploaded it; one a workflow file names is said', () => {
  const info = { LoadImage: { input: { required: { image: [['example.png']] } } } };
  const graph = { 1: { class_type: 'LoadImage', inputs: { image: 'c1_7_image.png [temp]' } }, 2: { class_type: 'LoadImage', inputs: { image: 'other_3_image.png [temp]' } } };
  assert.deepEqual(Workflow.missing(info, graph, ['c1_7_image.png [temp]']).values, ['other_3_image.png [temp] (LoadImage)']);
  assert.deepEqual(Workflow.missing(info, graph).values.length, 2, 'with no uploads, both are said');
});

test('a "builtin" that is not an output of the graph is refused', () => {
  const graph = { 1: { class_type: 'PreviewImage', inputs: {} }, 2: { class_type: 'VAELoader', inputs: { vae_name: '' } } };
  const base = { name: 'x', kind: 'generate', graph, outputs: ['1'] };
  assert.throws(() => Workflow.read(JSON.stringify({ ...base, controls: { vae: { node: '2', input: 'vae_name', builtin: ['9', 2] } } }), 'x.json'), /vae: its place in the checkpoint is not a node's output/);
  assert.throws(() => Workflow.read(JSON.stringify({ ...base, controls: { steps: { node: '2', input: 'vae_name', builtin: ['2', 0] } } }), 'x.json'), /steps cannot be in the checkpoint/);
});

// codecheck 2026-12-09 (security 1): Load workflow saved and ran every node of a graph, also those Bloom never showed.
test('the nodes that do more than ComfyUI\'s own picture making: from a pack, writing their own output, or not there yet', () => {
  const info = {
    KSampler: { python_module: 'nodes', output_node: false },
    SaveImage: { python_module: 'nodes', output_node: true },
    SaveLatent: { python_module: 'nodes', output_node: true },
    KSamplerAdvanced: { python_module: 'comfy_extras.nodes_custom_sampler' },
    UnetLoaderGGUF: { python_module: 'custom_nodes.ComfyUI-GGUF', output_node: false },
    'Text Save': { python_module: 'custom_nodes.was-node-suite-comfyui.nodes', output_node: true },
    OpenAIDalle3: { python_module: 'comfy_api_nodes.nodes_openai', output_node: false },
  };
  const graph = {
    1: { class_type: 'KSampler', inputs: {} }, 2: { class_type: 'SaveImage', inputs: {} }, 3: { class_type: 'SaveLatent', inputs: {}, _meta: { title: 'Keep the latent' } },
    4: { class_type: 'KSamplerAdvanced', inputs: {} }, 5: { class_type: 'UnetLoaderGGUF', inputs: {} }, 6: { class_type: 'Text Save', inputs: {} },
    7: { class_type: 'RunPython', inputs: {} }, 8: { class_type: 'OpenAIDalle3', inputs: {} },
  };
  assert.deepEqual(Workflow.foreign(info, graph, ['2']), [
    { id: '3', type: 'SaveLatent', title: 'Keep the latent', pack: '', output: true, online: false, missing: false },
    { id: '5', type: 'UnetLoaderGGUF', title: 'UnetLoaderGGUF', pack: 'ComfyUI-GGUF', output: false, online: false, missing: false },
    { id: '6', type: 'Text Save', title: 'Text Save', pack: 'was-node-suite-comfyui', output: true, online: false, missing: false },
    { id: '7', type: 'RunPython', title: 'RunPython', pack: '', output: false, online: false, missing: true },
    { id: '8', type: 'OpenAIDalle3', title: 'OpenAIDalle3', pack: '', output: false, online: true, missing: false },
  ]);
  // Bloom's own workflows: ComfyUI's nodes only, but for Klein's GGUF loader.
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.json'))) {
    const w = Workflow.read(fs.readFileSync(path.join(DIR, f), 'utf8'), f);
    const all = Object.fromEntries(Object.values(w.graph).map((n) => [n.class_type, { python_module: n.class_type === 'UnetLoaderGGUF' ? 'custom_nodes.ComfyUI-GGUF' : 'nodes' }]));
    assert.deepEqual(Workflow.foreign(all, w.graph, w.outputs).map((n) => n.type), f === 'klein-t2i.json' ? ['UnetLoaderGGUF'] : [], f);
  }
});

test('a new seed for -1 is a whole number below 2^32', () => {
  assert.equal(Workflow.newSeed(() => 0.5), 2 ** 31);
  assert.equal(Workflow.newSeed(() => 0), 0);
  assert.ok(Workflow.newSeed(() => 0.9999999999) < 2 ** 32);
});

'use strict';
// Refine and Inpaint made from a Generate workflow (main/derive.js), for every workflow that comes with Kajiba.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Workflow = require('../main/workflow.js');
const Derive = require('../main/derive.js');

const DIR = path.join(__dirname, '..', 'main', 'workflows');
const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => Workflow.read(fs.readFileSync(path.join(DIR, f), 'utf8'), f));
const byName = (start) => all.find((w) => w.name.startsWith(start));
const files = { image: 'kajiba_1_image.png', mask: 'kajiba_1_mask.png' };

// The node the sampler's latent comes from, through the graph `g`.
const samplerOf = (w) => Derive.find(w).sampler;

test('every workflow that comes with Kajiba can be refined and inpainted, and the workflow given is not changed', () => {
  assert.equal(all.length, 7);
  for (const w of all) {
    assert.equal(Derive.why(w), null, w.name);
    const before = JSON.stringify(w);
    for (const kind of ['refine', 'inpaint']) {
      const d = Derive.derive(w, kind, files, kind === 'inpaint' ? 1 : 0);
      assert.equal(d.kind, kind);
      const s = d.graph[samplerOf(w)];
      assert.deepEqual(s.inputs.latent_image, kind === 'refine' ? ['kajiba_batch', 0] : ['kajiba_noise_mask', 0], w.name);
      assert.equal(d.graph.kajiba_image.inputs.image, 'kajiba_1_image.png [temp]');
      // The picture is encoded with the VAE the workflow decodes with.
      const decode = Object.values(d.graph).find((n) => n.class_type === 'VAEDecode');
      assert.deepEqual(d.graph.kajiba_encode.inputs.vae, decode.inputs.vae, w.name);
      assert.ok(d.controls.denoise, w.name + ' has a Strength');
      assert.deepEqual(d.controls.batch, { node: 'kajiba_batch', input: 'amount' });
    }
    assert.equal(JSON.stringify(w), before, w.name + ' is as it was');
  }
});

test('Strength is KSampler\'s denoise, and for klein a SplitSigmasDenoise after its schedule, whose low sigmas it samples', () => {
  const sdxl = Derive.derive(byName('SDXL'), 'refine', files);
  const g = Workflow.build(sdxl, { values: { prompt: 'a fox', seed: 7, denoise: 0.45, batch: 2 } });
  const sampler = Object.values(g).find((n) => n.class_type === 'KSampler');
  assert.equal(sampler.inputs.denoise, 0.45);
  assert.equal(g.kajiba_batch.inputs.amount, 2);

  const klein = byName('Flux.2 Klein');
  const k = Workflow.build(Derive.derive(klein, 'refine', files), { values: { prompt: 'a fox', seed: 7, denoise: 0.3 } });
  const custom = Object.values(k).find((n) => n.class_type === 'SamplerCustomAdvanced');
  assert.deepEqual(custom.inputs.sigmas, ['kajiba_denoise', 1]);
  assert.equal(k.kajiba_denoise.inputs.denoise, 0.3);
  assert.equal(k[k.kajiba_denoise.inputs.sigmas[0]].class_type, 'Flux2Scheduler');
});

test('Inpaint masks the latent with the mask\'s red channel; Soft inpainting puts DifferentialDiffusion after the LoRAs, before the sampler', () => {
  const w = byName('SDXL');
  const hard = Derive.derive(w, 'inpaint', files, 0);
  assert.equal(hard.graph.kajiba_soft, undefined);
  assert.deepEqual(hard.graph.kajiba_mask.inputs, { image: 'kajiba_1_mask.png [temp]', channel: 'red' });
  assert.deepEqual(hard.graph.kajiba_noise_mask.inputs, { samples: ['kajiba_batch', 0], mask: ['kajiba_mask', 0] });

  const soft = Derive.derive(w, 'inpaint', files, 0.6);
  const g = Workflow.build(soft, { values: { prompt: 'a face', seed: 1 }, loras: [{ name: 'a.safetensors', weight: 0.8 }, { name: 'b.safetensors', weight: 1 }] });
  const sampler = Object.values(g).find((n) => n.class_type === 'KSampler');
  assert.deepEqual(sampler.inputs.model, ['kajiba_soft', 0]);
  assert.deepEqual(g.kajiba_soft.inputs, { model: ['kajiba_lora_2', 0], strength: 0.6 });

  // klein's sampler takes its model through its guider.
  const k = Derive.derive(byName('Flux.2 Klein'), 'inpaint', files, 1);
  const guider = Object.values(k.graph).find((n) => n.class_type === 'CFGGuider');
  assert.deepEqual(guider.inputs.model, ['kajiba_soft', 0]);
  assert.equal(k.graph[k.graph.kajiba_soft.inputs.model[0]].class_type, 'UnetLoaderGGUF');
});

test('a workflow Bloom cannot refine says why: two samplers, a sampler it does not know, no VAEDecode after the sampler; a mask is needed', () => {
  const w = byName('SDXL');
  const two = JSON.parse(JSON.stringify(w));
  two.graph.x = { class_type: 'KSampler', inputs: { ...two.graph['12'].inputs, latent_image: ['12', 0] } };
  two.graph['14'].inputs.samples = ['x', 0];
  assert.match(Derive.why(two), /has 2 samplers: Bloom refines with one/);
  const odd = JSON.parse(JSON.stringify(w));
  odd.graph['12'].class_type = 'KSamplerAdvanced';
  assert.match(Derive.why(odd), /samples with KSamplerAdvanced/);
  const blind = JSON.parse(JSON.stringify(w));
  blind.graph['14'].class_type = 'TiledDecodeOfSomeKind';
  assert.match(Derive.why(blind), /no VAEDecode/);
  assert.throws(() => Derive.derive(w, 'inpaint', { image: 'a.png' }), /needs a mask/);
  assert.throws(() => Derive.derive(w, 'upscale', files), /does not know the kind upscale/);
});

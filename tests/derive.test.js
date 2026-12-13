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
  assert.equal(all.length, 9);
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

test('Qwen-Image 2.1 Turbo: the template\'s eight noise levels in Create, the last of them for Strength and Hires fix, and LoRA rows before its own', () => {
  const turbo = byName('Qwen-Image 2.1 Turbo');
  assert.deepEqual(['steps', 'scheduler', 'denoise'].filter((k) => turbo.controls[k]), []);
  const g = Workflow.build(turbo, { values: { prompt: 'a fox', seed: 7, cfg: 1 }, loras: [{ name: 'mine.safetensors', weight: 0.8 }] });
  const one = (type) => Object.entries(g).find(([, n]) => n.class_type === type);
  assert.equal(one('ManualSigmas')[1].inputs.sigmas.split(',').length, 9);
  assert.equal(one('RandomNoise')[1].inputs.noise_seed, 7);
  // The model, John's row, the turbo's, the cache, the guider.
  const own = Object.entries(g).find(([, n]) => /turbo_lora/.test(n.inputs.lora_name))[0];
  assert.deepEqual([g.kajiba_lora_1.inputs.model, g[own].inputs.model, one('QwenImage21Cache')[1].inputs.model], [[one('UNETLoader')[0], 0], ['kajiba_lora_1', 0], [own, 0]]);
  const r = Workflow.build(Derive.derive(turbo, 'refine', files), { values: { denoise: 0.5 } });
  assert.deepEqual([r.kajiba_denoise.inputs.denoise, r[r.kajiba_denoise.inputs.sigmas[0]].class_type], [0.5, 'ManualSigmas']);
  const h = Derive.hires(turbo, { upscaler: 'latent' });
  assert.deepEqual([h.graph.kajiba_hr_schedule.class_type, 'hr_steps' in h.controls, 'hr_cfg' in h.controls], ['ManualSigmas', false, true]);
});

// Etapp 3b, measured against John's ComfyUI: klein's second pass took 1 step of its 4 at a denoise of 0.35 (SplitSigmasDenoise takes
// round(steps × denoise)), where Forge and KSampler take all 4.
test('for klein, Steps are the steps taken: the schedule is int(steps / denoise) long, as KSampler reckons with a denoise', () => {
  const klein = byName('Flux.2 Klein');
  const scheduleOf = (g) => g[g.kajiba_denoise.inputs.sigmas[0]].inputs.steps;
  // SplitSigmasDenoise's low part, as ComfyUI counts it (nodes_custom_sampler.py): round(steps × denoise).
  const taken = (total, d) => Math.round(total * d);
  for (const [steps, denoise] of [[4, 0.35], [4, 0.6], [8, 0.45], [1, 0.3], [2, 0.6], [4, 0.9], [25, 0.75]]) {
    const g = Workflow.build(Derive.derive(klein, 'refine', files), { values: { prompt: 'a fox', seed: 1, steps, denoise } });
    assert.equal(taken(scheduleOf(g), denoise), steps, steps + ' at ' + denoise);
  }
  const whole = Workflow.build(Derive.derive(klein, 'refine', files), { values: { prompt: 'a fox', seed: 1, steps: 4, denoise: 1 } });
  assert.equal(scheduleOf(whole), 4, 'at 1 the schedule is as it was');
  const kept = Workflow.build(Derive.derive(klein, 'refine', files), { values: { prompt: 'a fox', seed: 1, denoise: 0.5 } });
  assert.equal(scheduleOf(kept), 2 * klein.graph[klein.controls.steps.node].inputs.steps, 'the workflow\'s own steps when none are sent');
  const many = Workflow.build(Derive.derive(klein, 'refine', files), { values: { prompt: 'a fox', seed: 1, steps: 1000, denoise: 0.01 } });
  assert.equal(scheduleOf(many), 4096, 'no longer than ComfyUI takes');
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

// code review 2026-12-09-code-refine, finding 1: a node that only chooses the sampling is not a sampler of its own.
test('klein with its sampling chosen by SamplerEulerAncestral or SamplerDPMPP_2M_SDE in place of KSamplerSelect can be refined', () => {
  const w = byName('Flux.2 Klein');
  const at = Object.keys(w.graph).find((id) => w.graph[id].class_type === 'KSamplerSelect');
  for (const type of ['SamplerEulerAncestral', 'SamplerDPMPP_2M_SDE']) {
    const other = JSON.parse(JSON.stringify(w));
    other.graph[at] = { class_type: type, inputs: { eta: 1, s_noise: 1 } };
    assert.equal(Derive.why(other), null, type);
  }
});

// security review 2026-12-09-security-refine, finding 2: a workflow file is the user's; a long chain is one walk, not one per node.
test('a chain of 20,000 nodes is walked in well under a second and overflows no stack', () => {
  const w = JSON.parse(JSON.stringify(byName('SDXL')));
  const decode = Object.keys(w.graph).find((id) => w.graph[id].class_type === 'VAEDecode');
  let last = w.graph[decode].inputs.samples;
  for (let i = 0; i < 20000; i++) {
    w.graph['chain' + i] = { class_type: 'VAEDecode', inputs: { samples: last, vae: w.graph[decode].inputs.vae } };
    last = ['chain' + i, 0];
  }
  w.graph[decode].inputs.samples = last;
  const t = Date.now();
  assert.equal(typeof Derive.why(w), 'object');
  assert.ok(Date.now() - t < 1000, (Date.now() - t) + ' ms');
});

// Hires fix (etapp 3a): a second pass after the sampler, at the size the page works out.
const HR = { prompt: 'a fox', seed: 7, hr_width: 2048, hr_height: 1536, hr_denoise: 0.35, hr_steps: 12, hr_cfg: 2, hr_sampler: 'euler', hr_scheduler: 'simple' };
const decodeOf = (g) => Object.entries(g).find(([id, n]) => n.class_type === 'VAEDecode' && !id.startsWith('kajiba_'));

test('Hires fix in every workflow that comes with Kajiba: the decode takes a second pass at the hires size, and the workflow is not changed', () => {
  for (const w of all) {
    const before = JSON.stringify(w);
    for (const upscaler of ['latent', 'model']) {
      const d = Derive.hires(w, { upscaler });
      const g = Workflow.build(d, { values: { ...HR, hr_upscaler: upscaler === 'latent' ? 'bislerp' : '4x-UltraSharp.pth' } });
      const [, decode] = decodeOf(g);
      assert.equal(decode.inputs.samples[0], 'kajiba_hr_sampler', w.name);
      const first = String(samplerOf(w)), two = g.kajiba_hr_sampler;
      assert.equal(two.class_type, g[first].class_type);
      assert.deepEqual([g.kajiba_hr_width.inputs.value, g.kajiba_hr_height.inputs.value], [2048, 1536]);
      if (upscaler === 'latent') {
        // LatentUpscale reckons a latent's size as the picture's over 8; Flux.2's (klein, MOSS) and Qwen-Image 2.1's are over 16, so
        // they are given half. Measured against John's ComfyUI 2026-12-10: Qwen 2.1 from EmptyLatentImage came out 2048 for 1024.
        const half = ['klein', 'moss', 'qwen21'].includes(w.family);
        assert.deepEqual(g.kajiba_hr_upscale.inputs, { samples: [first, 0], upscale_method: 'bislerp', width: half ? 1024 : 2048, height: half ? 768 : 1536, crop: 'center' }, w.name);
        assert.deepEqual(two.inputs.latent_image, ['kajiba_hr_upscale', 0]);
      } else {
        // Decoded and encoded with the workflow's own VAE, upscaled by the model and scaled to the size.
        assert.deepEqual(g.kajiba_hr_decode.inputs, { samples: [first, 0], vae: decode.inputs.vae }, w.name);
        assert.equal(g.kajiba_hr_model.inputs.model_name, '4x-UltraSharp.pth');
        assert.deepEqual(g.kajiba_hr_scale.inputs, { image: ['kajiba_hr_upscale', 0], upscale_method: 'lanczos', width: ['kajiba_hr_width', 0], height: ['kajiba_hr_height', 0], crop: 'center' });
        assert.deepEqual(g.kajiba_hr_encode.inputs, { pixels: ['kajiba_hr_scale', 0], vae: decode.inputs.vae });
        assert.deepEqual(two.inputs.latent_image, ['kajiba_hr_encode', 0]);
      }
      if (two.class_type === 'KSampler') {
        assert.deepEqual([two.inputs.seed, two.inputs.denoise, two.inputs.steps, two.inputs.cfg, two.inputs.sampler_name, two.inputs.scheduler], [7, 0.35, 12, 2, 'euler', 'simple'], w.name + ': the second pass\'s own, with the first\'s seed');
        assert.deepEqual([g[first].inputs.seed, g[first].inputs.denoise], [7, 1], w.name + ': the first pass as it was');
        assert.equal(g[first].inputs.steps, w.graph[first].inputs.steps);
      }
    }
    assert.equal(JSON.stringify(w), before, w.name + ' is as it was');
  }
});

test('a workflow of no known family has its latent reckoned by its empty latent node', () => {
  const size = (w) => {
    const g = Workflow.build(Derive.hires(w, { upscaler: 'latent' }), { values: { prompt: 'a fox', seed: 1, hr_width: 2048, hr_height: 1536, hr_upscaler: 'bilinear' } });
    return [g.kajiba_hr_upscale.inputs.width, g.kajiba_hr_upscale.inputs.height];
  };
  const klein = byName('Flux.2 Klein'), sdxl = byName('Illustrious');
  assert.deepEqual(size({ ...klein, family: '' }), [1024, 768], 'EmptyFlux2LatentImage: over 16');
  assert.deepEqual(size({ ...sdxl, family: '' }), [2048, 1536], 'EmptyLatentImage: over 8');
  assert.deepEqual(size({ ...sdxl, family: 'qwen21' }), [1024, 768], 'the family first');
});

test('Hires fix in klein: its schedule again at the hires size with its own steps, a denoise of its low sigmas, and its own CFG and sampler', () => {
  const w = byName('Flux.2 Klein');
  const values = { ...HR, hr_upscaler: 'bilinear' };
  delete values.hr_scheduler; // klein's schedule has none
  const g = Workflow.build(Derive.hires(w, { upscaler: 'latent' }), { values });
  const first = g[String(samplerOf(w))];
  // 12 steps taken at a denoise of 0.35: a schedule of int(12 / 0.35) = 34, whose low 12 SplitSigmasDenoise takes (as KSampler's).
  assert.deepEqual(g.kajiba_hr_schedule.inputs, { steps: 34, width: ['kajiba_hr_width', 0], height: ['kajiba_hr_height', 0] });
  assert.equal(g.kajiba_hr_schedule.class_type, 'Flux2Scheduler');
  assert.deepEqual(g.kajiba_hr_denoise.inputs, { sigmas: ['kajiba_hr_schedule', 0], denoise: 0.35 });
  assert.deepEqual(g.kajiba_hr_sampler.inputs.sigmas, ['kajiba_hr_denoise', 1]);
  assert.deepEqual([g.kajiba_hr_guider.inputs.cfg, g.kajiba_hr_choice.inputs.sampler_name], [2, 'euler']);
  assert.deepEqual([g.kajiba_hr_sampler.inputs.guider, g.kajiba_hr_sampler.inputs.sampler], [['kajiba_hr_guider', 0], ['kajiba_hr_choice', 0]]);
  assert.deepEqual(g.kajiba_hr_sampler.inputs.noise, first.inputs.noise, 'the same noise, so the same seed');
  assert.equal(g[first.inputs.guider[0]].inputs.cfg, w.graph[first.inputs.guider[0]].inputs.cfg, 'the first pass\'s CFG as it was');
});

test('Hires fix: the LoRAs reach both passes, and a prompt of its own is a copy that only the second pass takes', () => {
  const w = byName('SDXL');
  const g = Workflow.build(Derive.hires(w, { upscaler: 'latent', prompt: true, negative: true }), {
    values: { ...HR, hr_upscaler: 'bilinear', hr_prompt: 'a fox, sharp fur', hr_negative: 'blurry' }, loras: [{ name: 'a.safetensors', weight: 0.8 }],
  });
  const first = g[String(samplerOf(w))], two = g.kajiba_hr_sampler;
  assert.deepEqual([first.inputs.model, two.inputs.model], [['kajiba_lora_1', 0], ['kajiba_lora_1', 0]]);
  assert.equal(g[first.inputs.positive[0]].inputs.text, 'a fox');
  assert.deepEqual([two.inputs.positive, two.inputs.negative], [['kajiba_hr_prompt', 0], ['kajiba_hr_negative', 0]]);
  assert.deepEqual([g.kajiba_hr_prompt.inputs.text, g.kajiba_hr_negative.inputs.text], ['a fox, sharp fur', 'blurry']);
  assert.deepEqual(g.kajiba_hr_prompt.inputs.clip, ['kajiba_lora_1', 1], 'the copy\'s text encoder has the LoRAs too');
  // Qwen-Image 2.1 has the prompt and its negative in one node: one copy for both.
  const q = Workflow.build(Derive.hires(byName('Qwen-Image 2.1'), { upscaler: 'latent', prompt: true, negative: true }), { values: { ...HR, hr_upscaler: 'bilinear', hr_prompt: 'p', hr_negative: 'n' } });
  assert.deepEqual([q.kajiba_hr_prompt.inputs.prompt, q.kajiba_hr_prompt.inputs.negative_prompt, q.kajiba_hr_negative], ['p', 'n', undefined]);
  assert.deepEqual([q.kajiba_hr_sampler.inputs.positive, q.kajiba_hr_sampler.inputs.negative], [['kajiba_hr_prompt', 0], ['kajiba_hr_prompt', 1]], 'each from its own output, as in the first pass');
  // A node between the prompt and the sampler (a workflow of one's own): a copy nothing would read is refused, and says so.
  const sdxl = byName('SDXL'), id = String(samplerOf(sdxl)), graph = JSON.parse(JSON.stringify(sdxl.graph));
  graph.between = { class_type: 'ConditioningSetAreaStrength', inputs: { conditioning: graph[id].inputs.positive, strength: 1 } };
  graph[id].inputs.positive = ['between', 0];
  const odd = { ...sdxl, graph };
  assert.throws(() => Derive.hires(odd, { upscaler: 'latent', prompt: true }), /cannot have its own prompt in SDXL.*does not go straight to the sampler/);
  assert.doesNotThrow(() => Derive.hires(odd, { upscaler: 'latent', negative: true }));
  assert.doesNotThrow(() => Derive.hires(odd, { upscaler: 'latent' }));
});

test('Hires fix refuses an upscaler it does not know, and the hires values have their bounds', () => {
  const w = byName('SDXL');
  assert.throws(() => Derive.hires(w, { upscaler: 'magic' }), /latent method or a model/);
  const d = Derive.hires(w, { upscaler: 'latent' });
  assert.throws(() => Workflow.build(d, { values: { hr_steps: 0 } }), /Hires Steps must be a whole number from 1/);
  assert.throws(() => Workflow.build(d, { values: { hr_denoise: 1.5 } }), /Hires Denoise must be a number from 0 to 1/);
  assert.throws(() => Workflow.build(d, { values: { hr_width: 9000 } }), /The hires width must be a whole number from 16 to 8192/);
  assert.throws(() => Workflow.build(d, { values: { hr_upscaler: 'x' } }, { hr_upscaler: ['bilinear'] }), /ComfyUI has no hr_upscaler called x/);
});

test('references for klein: each picture scaled to a megapixel, encoded with its VAE, on the positive and the negative in order', () => {
  const klein = all.find((w) => w.family === 'klein');
  const before = JSON.stringify(klein);
  assert.equal(Derive.takesReferences(klein), Derive.MAX_REFERENCES);
  // The edit workflows take them too (etapp 5e); the rest do not.
  for (const w of all.filter((x) => x.family !== 'klein' && x.family !== 'qwen21' && x.name !== 'MOSS Image: edit')) assert.equal(Derive.takesReferences(w), 0, w.name);
  const d = Derive.references(klein, ['a.png', 'b.png']);
  assert.equal(JSON.stringify(klein), before, 'the workflow given is as it was');
  const g = d.graph, decode = Object.values(g).find((n) => n.class_type === 'VAEDecode');
  for (const n of [1, 2]) {
    assert.equal(g['kajiba_ref' + n].inputs.image, (n === 1 ? 'a' : 'b') + '.png [temp]');
    assert.deepEqual(g['kajiba_ref' + n + '_scale'].inputs, { image: ['kajiba_ref' + n, 0], upscale_method: 'lanczos', megapixels: 1, resolution_steps: 1 });
    assert.deepEqual(g['kajiba_ref' + n + '_latent'].inputs.vae, decode.inputs.vae);
  }
  // The guider takes image 2's reference on image 1's on what it took before, on both sides.
  const sampler = g[Derive.find(klein).sampler], guider = g[sampler.inputs.guider[0]], was = klein.graph[sampler.inputs.guider[0]];
  for (const side of ['positive', 'negative']) {
    assert.deepEqual(guider.inputs[side], ['kajiba_ref2_' + side, 0]);
    assert.deepEqual(g['kajiba_ref2_' + side].inputs, { conditioning: ['kajiba_ref1_' + side, 0], latent: ['kajiba_ref2_latent', 0] });
    assert.deepEqual(g['kajiba_ref1_' + side].inputs, { conditioning: was.inputs[side], latent: ['kajiba_ref1_latent', 0] });
  }
  // Built, it is a graph ComfyUI takes: every link points at a node.
  const built = Workflow.build(d, { values: { prompt: 'x' } });
  for (const node of Object.values(built)) for (const v of Object.values(node.inputs)) if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string') assert.ok(built[v[0]], 'a link to ' + v[0]);
  // None is the workflow as it is; a workflow that takes none, or too many, says so.
  assert.equal(Derive.references(klein, []), klein);
  assert.throws(() => Derive.references(byName('SDXL'), ['a.png']), /takes no references/);
  assert.throws(() => Derive.references(klein, ['1', '2', '3', '4', '5']), /takes at most 4 references/);
});

test('references for Qwen-Image 2.1: the pictures and the VAE go into its text node, which sizes and encodes them itself (etapp 5e)', () => {
  const qwen = all.find((w) => w.family === 'qwen21');
  const before = JSON.stringify(qwen);
  assert.equal(Derive.takesReferences(qwen), Derive.MAX_REFERENCES);
  const d = Derive.references(qwen, ['a.png', 'b.png']);
  assert.equal(JSON.stringify(qwen), before, 'the workflow given is as it was');
  const g = d.graph, decode = Object.values(g).find((n) => n.class_type === 'VAEDecode');
  const text = Object.values(g).find((n) => n.class_type === 'TextEncodeQwenImage21');
  assert.deepEqual(text.inputs.vae, decode.inputs.vae);
  assert.deepEqual(text.inputs['images.image_1'], ['kajiba_ref1', 0]);
  assert.deepEqual(text.inputs['images.image_2'], ['kajiba_ref2', 0]);
  assert.equal(g.kajiba_ref2.inputs.image, 'b.png [temp]');
  assert.equal(Object.values(g).some((n) => n.class_type === 'ReferenceLatent'), false, 'not klein\'s chain');
  // So does Refine's graph of it.
  const refined = Derive.references(Derive.derive(qwen, 'inpaint', { image: 'p.png', mask: 'm.png' }, 1), ['a.png']);
  assert.deepEqual(Object.values(refined.graph).find((n) => n.class_type === 'TextEncodeQwenImage21').inputs['images.image_1'], ['kajiba_ref1', 0]);
  assert.equal(Derive.needsReferences(qwen), false);
});

test('a workflow file whose links name built-in names ("constructor") takes no references and throws nothing (security review 5e)', () => {
  // klein's graph has a guider (SamplerCustomAdvanced); as another family it is read by the text node on its positive.
  const guided = { ...all.find((w) => w.family === 'klein'), family: 'krea2' };
  const s = Derive.find(guided).sampler;
  assert.ok(guided.graph[s].inputs.guider, 'a sampler with a guider');
  for (const link of [['constructor', 0], ['__proto__', 0], ['toString', 0]]) {
    for (const where of ['guider', 'positive']) {
      const bad = JSON.parse(JSON.stringify(guided));
      if (where === 'guider') bad.graph[s].inputs.guider = link;
      else bad.graph[bad.graph[s].inputs.guider[0]].inputs.positive = link;
      assert.equal(Derive.takesReferences(bad), 0, where + ' ' + link[0]);
      assert.doesNotThrow(() => Workflow.describe(bad), where + ' ' + link[0]);
    }
  }
});

test('references for MOSS edit: each picture scaled to 1 MP in steps of 16, into both of its text nodes from image_0 (etapp 5e)', () => {
  const edit = byName('MOSS Image: edit'), t2i = byName('MOSS Image: text to image');
  assert.equal(Derive.takesReferences(edit), Derive.MAX_REFERENCES);
  assert.equal(Derive.needsReferences(edit), true, 'its edit LoRA changes a picture it is given');
  assert.equal(Derive.takesReferences(t2i), 0, 'MOSS\'s text to image takes none');
  const g = Derive.references(edit, ['a.png', 'b.png']).graph, decode = Object.values(g).find((n) => n.class_type === 'VAEDecode');
  assert.deepEqual(g.kajiba_ref2_scale.inputs, { image: ['kajiba_ref2', 0], upscale_method: 'lanczos', megapixels: 1, resolution_steps: 16 });
  for (const id of [g['7'].inputs.positive[0], g['7'].inputs.negative[0]]) {
    assert.equal(g[id].class_type, 'TextEncodeMOSSImageEdit');
    assert.deepEqual(g[id].inputs['images.image_0'], ['kajiba_ref1_scale', 0]);
    assert.deepEqual(g[id].inputs['images.image_1'], ['kajiba_ref2_scale', 0]);
    assert.deepEqual(g[id].inputs.vae, decode.inputs.vae);
  }
  const built = Workflow.build(Derive.references(edit, ['a.png']), { values: { prompt: 'x' } });
  for (const node of Object.values(built)) for (const v of Object.values(node.inputs)) if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string') assert.ok(built[v[0]], 'a link to ' + v[0]);
});

test('ControlNet for the SDXL families: the picture, Canny or not, the model with its Union type, on both sampler passes', () => {
  const sdxl = byName('SDXL'), before = JSON.stringify(sdxl);
  const takers = all.filter((w) => Derive.takesControl(w)).map((w) => w.family).sort();
  assert.deepEqual(takers, ['illustrious', 'sdxl']);
  const c = { image: 'c.png', model: 'union.safetensors', type: 'canny/lineart/anime_lineart/mlsd', module: 'canny', strength: 0.8, start: 0, end: 0.6, low: 0.3, high: 0.7 };
  const d = Derive.control(sdxl, [c]);
  assert.equal(JSON.stringify(sdxl), before, 'the workflow given is as it was');
  const g = d.graph, s = g[samplerOf(sdxl)], was = sdxl.graph[samplerOf(sdxl)];
  assert.equal(g.kajiba_cn_1_image.inputs.image, 'c.png [temp]');
  assert.deepEqual(g.kajiba_cn_1_canny.inputs, { image: ['kajiba_cn_1_image', 0], low_threshold: 0.3, high_threshold: 0.7 });
  assert.deepEqual(g.kajiba_cn_1_type.inputs, { control_net: ['kajiba_cn_1_model', 0], type: 'canny/lineart/anime_lineart/mlsd' });
  assert.deepEqual(g.kajiba_cn_1_apply.inputs, {
    positive: was.inputs.positive, negative: was.inputs.negative, control_net: ['kajiba_cn_1_type', 0], image: ['kajiba_cn_1_canny', 0], strength: 0.8, start_percent: 0, end_percent: 0.6,
  });
  assert.deepEqual([s.inputs.positive, s.inputs.negative], [['kajiba_cn_1_apply', 0], ['kajiba_cn_1_apply', 1]]);
  // No preprocessor and Union's auto: the picture and the model go in as they are.
  const plain = Derive.control(sdxl, [{ ...c, module: 'none', type: 'auto' }]).graph;
  assert.equal(plain.kajiba_cn_1_canny, undefined);
  assert.equal(plain.kajiba_cn_1_type, undefined);
  assert.deepEqual([plain.kajiba_cn_1_apply.inputs.image, plain.kajiba_cn_1_apply.inputs.control_net], [['kajiba_cn_1_image', 0], ['kajiba_cn_1_model', 0]]);
  // Depth (etapp 5e): Depth Anything 3 as Comfy's template runs it, its grey depth map the control.
  const deep = Derive.control(sdxl, [{ ...c, module: 'depth' }]).graph;
  assert.deepEqual(deep.kajiba_cn_da3.inputs, { model_name: Derive.DEPTH_MODEL, weight_dtype: 'default' });
  assert.deepEqual(deep.kajiba_cn_1_depth.inputs, { da3_model: ['kajiba_cn_da3', 0], image: ['kajiba_cn_1_image', 0], resolution: 504, resize_method: 'upper_bound_resize', mode: 'mono' });
  assert.deepEqual(deep.kajiba_cn_1_render.inputs, { da3_geometry: ['kajiba_cn_1_depth', 0], output: 'depth', 'output.normalization': 'v2_style', 'output.apply_sky_clip': false });
  assert.deepEqual(deep.kajiba_cn_1_apply.inputs.image, ['kajiba_cn_1_render', 0]);
  assert.equal(deep.kajiba_cn_1_canny, undefined);
  // Hires fix's second pass takes the same conditioning; built, every link points at a node.
  const hi = Derive.hires(d, { upscaler: 'latent' });
  for (const k of Object.values(hi.graph).filter((n) => n.class_type === 'KSampler')) assert.deepEqual(k.inputs.positive, ['kajiba_cn_1_apply', 0]);
  const built = Workflow.build(hi, { values: { prompt: 'x' } });
  for (const node of Object.values(built)) for (const v of Object.values(node.inputs)) if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string') assert.ok(built[v[0]], 'a link to ' + v[0]);
  // A Hires prompt and negative of their own: the second pass takes a copy of ControlNet with them, the first the one it had.
  const own = Derive.hires(d, { upscaler: 'latent', prompt: true, negative: true }).graph;
  assert.deepEqual([own.kajiba_hr_sampler.inputs.positive, own.kajiba_hr_sampler.inputs.negative], [['kajiba_hr_cn_1_apply', 0], ['kajiba_hr_cn_1_apply', 1]]);
  assert.deepEqual([own.kajiba_hr_cn_1_apply.inputs.positive[0], own.kajiba_hr_cn_1_apply.inputs.negative[0]], ['kajiba_hr_prompt', 'kajiba_hr_negative']);
  assert.deepEqual(own.kajiba_cn_1_apply.inputs, g.kajiba_cn_1_apply.inputs, 'the first pass\'s is as it was');
  assert.deepEqual(own[samplerOf(sdxl)].inputs.positive, ['kajiba_cn_1_apply', 0]);
  assert.throws(() => Derive.control(all.find((w) => w.family === 'klein'), [c]), /takes no ControlNet/);
});

test('several ControlNet pictures are a chain, each with its own settings; one model and the depth model are loaded once', () => {
  const sdxl = byName('SDXL'), was = sdxl.graph[samplerOf(sdxl)].inputs;
  const c = { image: 'a.png', model: 'union.safetensors', type: 'depth', module: 'depth', strength: 0.8, start: 0, end: 0.8 };
  const units = [c, { ...c, image: 'b.png', strength: 0.3 }, { ...c, image: 'c.png', model: 'canny.safetensors', type: 'auto', module: 'canny', low: 0.4, high: 0.8, strength: 0.5 }];
  const d = Derive.control(sdxl, units), g = d.graph, apply = (n, graph = g) => graph['kajiba_cn_' + n + '_apply'].inputs;
  assert.deepEqual([apply(1).positive, apply(1).negative], [was.positive, was.negative], 'the first takes the text');
  for (const n of [2, 3]) assert.deepEqual([apply(n).positive, apply(n).negative], [['kajiba_cn_' + (n - 1) + '_apply', 0], ['kajiba_cn_' + (n - 1) + '_apply', 1]]);
  assert.deepEqual([g[samplerOf(sdxl)].inputs.positive, g[samplerOf(sdxl)].inputs.negative], [['kajiba_cn_3_apply', 0], ['kajiba_cn_3_apply', 1]], 'the sampler takes the last');
  assert.deepEqual([1, 2, 3].map((n) => [apply(n).strength, g['kajiba_cn_' + n + '_image'].inputs.image]), [[0.8, 'a.png [temp]'], [0.3, 'b.png [temp]'], [0.5, 'c.png [temp]']]);
  const of = (type, graph = g) => Object.values(graph).filter((k) => k.class_type === type).length;
  assert.deepEqual([of('ControlNetLoader'), of('LoadDA3Model'), of('DA3Inference'), of('Canny')], [2, 1, 2, 1]);
  assert.deepEqual([g.kajiba_cn_2_type.inputs.control_net, apply(3).control_net], [['kajiba_cn_1_model', 0], ['kajiba_cn_3_model', 0]]);
  // Hires fix with a prompt of its own: its pass has the whole chain again, from its prompt and the first pass's negative.
  const hi = Derive.hires(d, { upscaler: 'latent', prompt: true }), h = hi.graph;
  assert.deepEqual([h.kajiba_hr_sampler.inputs.positive, h.kajiba_hr_cn_3_apply.inputs.positive, h.kajiba_hr_cn_2_apply.inputs.negative, h.kajiba_hr_cn_1_apply.inputs.positive[0], h.kajiba_hr_cn_1_apply.inputs.negative],
    [['kajiba_hr_cn_3_apply', 0], ['kajiba_hr_cn_2_apply', 0], ['kajiba_hr_cn_1_apply', 1], 'kajiba_hr_prompt', was.negative]);
  assert.deepEqual([1, 2, 3].map((n) => apply(n, h)), [1, 2, 3].map((n) => apply(n)), 'the first pass\'s chain is as it was');
  assert.deepEqual([of('ControlNetLoader', h), of('LoadDA3Model', h)], [2, 1]);
  const built = Workflow.build(hi, { values: { prompt: 'x' } });
  for (const node of Object.values(built)) for (const v of Object.values(node.inputs)) if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string') assert.ok(built[v[0]], 'a link to ' + v[0]);
  assert.throws(() => Derive.control(sdxl, [c, c, c, c]), /at most 3 pictures/);
});

test('references go with Refine and with Hires fix: Hires fix\'s second guider takes the same conditioning', () => {
  const klein = all.find((w) => w.family === 'klein');
  const refined = Derive.references(Derive.derive(klein, 'inpaint', files, 1), ['a.png']);
  const s = refined.graph[Derive.find(refined).sampler];
  assert.deepEqual(refined.graph[s.inputs.guider[0]].inputs.positive, ['kajiba_ref1_positive', 0]);
  const hi = Derive.hires(Derive.references(klein, ['a.png']), { upscaler: 'latent' });
  const guiders = Object.values(hi.graph).filter((n) => n.class_type === 'CFGGuider');
  assert.equal(guiders.length, 2);
  for (const gd of guiders) assert.deepEqual(gd.inputs.positive, ['kajiba_ref1_positive', 0]);
});

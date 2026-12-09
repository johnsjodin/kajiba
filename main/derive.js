// Refine and Inpaint made from a Generate workflow (docs/bloom-generate.md, etapp 2a): the same graph, with the picture's latent in
// place of the empty one, so that Refine and Inpaint have Generate's model, LoRAs and sampling (John, 2026-12-09: "Ja, samma"), for
// every workflow Bloom has and every one loaded. What it adds, all of ComfyUI's own nodes:
//   - LoadImage of the picture (uploaded to ComfyUI's temp folder), VAEEncode with the VAE the workflow decodes with, and
//     RepeatLatentBatch, which takes the Batch control (VAEEncode makes one latent).
//   - Strength: KSampler's denoise, or for SamplerCustomAdvanced a SplitSigmasDenoise after its schedule (its low sigmas).
//   - Inpaint: LoadImageMask of the mask (white is redone) and SetLatentNoiseMask; with soft, DifferentialDiffusion on the model
//     the sampler takes, before the LoRA chain is put in (main/workflow.js build rewires it to the last LoRA).
// The empty latent stays in the graph and is not run: ComfyUI runs only what the pictures need, and Width and Height still point
// at it (and, for klein, at the numbers its scheduler takes too). No Electron; tested in node (tests/derive.test.js).
'use strict';

// The samplers Bloom can give a picture's latent, and where each takes its latent, model and denoise.
const SAMPLERS = {
  KSampler: { latent: 'latent_image', model: 'model', denoise: 'denoise' },
  SamplerCustomAdvanced: { latent: 'latent_image', guider: 'guider', sigmas: 'sigmas' },
  SamplerCustom: { latent: 'latent_image', model: 'model', sigmas: 'sigmas' },
};
const isLink = (v) => Array.isArray(v) && v.length === 2;

// The node ids in the graph that feed `id`, `id` among them.
function upstream(graph, id, seen = new Set()) {
  if (seen.has(String(id)) || !graph[id]) return seen;
  seen.add(String(id));
  for (const v of Object.values(graph[id].inputs)) if (isLink(v)) upstream(graph, v[0], seen);
  return seen;
}

// The one sampler the workflow's pictures come from, and the VAEDecode that makes them: a workflow with two (a refiner pass), or
// with a sampler Bloom does not know, cannot be made into Refine and says why.
function find(workflow) {
  const g = workflow.graph;
  const feeding = new Set(workflow.outputs.flatMap((id) => [...upstream(g, id)]));
  const samplers = [...feeding].filter((id) => SAMPLERS[g[id].class_type]);
  const others = [...feeding].filter((id) => /sampler/i.test(g[id].class_type) && !SAMPLERS[g[id].class_type] && !/select|scheduler/i.test(g[id].class_type));
  if (others.length) throw new Error(workflow.name + ' samples with ' + g[others[0]].class_type + ', which Bloom cannot refine with');
  if (samplers.length !== 1) throw new Error(workflow.name + (samplers.length ? ' has ' + samplers.length + ' samplers' : ' has no sampler') + ': Bloom refines with one');
  const sampler = samplers[0];
  const decode = [...feeding].find((id) => g[id].class_type === 'VAEDecode' && isLink(g[id].inputs.samples) && upstream(g, g[id].inputs.samples[0]).has(sampler));
  if (!decode || !isLink(g[decode].inputs.vae)) throw new Error(workflow.name + ' has no VAEDecode after its sampler: Bloom cannot tell its VAE');
  return { sampler, decode };
}

// Whether the workflow can be made into Refine and Inpaint: null, or why not (for the page, before it offers the buttons).
function why(workflow) {
  try {
    find(workflow);
    return null;
  } catch (err) {
    return String(err.message);
  }
}

// The workflow for a job of `kind` ('refine' or 'inpaint'): files { image, mask } are the names ComfyUI gave the uploads (in temp);
// soft is DifferentialDiffusion's strength (0 or none: not used). The workflow given is never changed.
function derive(workflow, kind, files, soft = 0) {
  if (kind !== 'refine' && kind !== 'inpaint') throw new Error('Bloom does not know the kind ' + kind);
  const { sampler, decode } = find(workflow);
  const graph = JSON.parse(JSON.stringify(workflow.graph));
  const controls = JSON.parse(JSON.stringify(workflow.controls));
  const s = graph[sampler], how = SAMPLERS[s.class_type];
  const temp = (name) => String(name) + ' [temp]';

  graph.kajiba_image = { class_type: 'LoadImage', inputs: { image: temp(files.image) }, _meta: { title: 'The picture (Bloom)' } };
  graph.kajiba_encode = { class_type: 'VAEEncode', inputs: { pixels: ['kajiba_image', 0], vae: graph[decode].inputs.vae.slice() } };
  graph.kajiba_batch = { class_type: 'RepeatLatentBatch', inputs: { samples: ['kajiba_encode', 0], amount: 1 } };
  let latent = ['kajiba_batch', 0];
  if (kind === 'inpaint') {
    if (!files.mask) throw new Error('Inpaint needs a mask');
    graph.kajiba_mask = { class_type: 'LoadImageMask', inputs: { image: temp(files.mask), channel: 'red' }, _meta: { title: 'The mask (Bloom)' } };
    graph.kajiba_noise_mask = { class_type: 'SetLatentNoiseMask', inputs: { samples: latent, mask: ['kajiba_mask', 0] } };
    latent = ['kajiba_noise_mask', 0];
  }
  s.inputs[how.latent] = latent;
  controls.batch = { node: 'kajiba_batch', input: 'amount' };

  if (how.denoise) {
    controls.denoise = { node: sampler, input: how.denoise };
  } else {
    graph.kajiba_denoise = { class_type: 'SplitSigmasDenoise', inputs: { sigmas: s.inputs[how.sigmas], denoise: 1 } };
    s.inputs[how.sigmas] = ['kajiba_denoise', 1];
    controls.denoise = { node: 'kajiba_denoise', input: 'denoise' };
  }

  if (kind === 'inpaint' && Number(soft) > 0) {
    // The model the sampler takes: its own input, or its guider's (SamplerCustomAdvanced).
    const holder = how.model ? s : how.guider && isLink(s.inputs[how.guider]) ? graph[s.inputs[how.guider][0]] : null;
    if (!holder || !isLink(holder.inputs.model)) throw new Error(workflow.name + ': Bloom cannot tell which model its sampler takes, for Soft inpainting');
    graph.kajiba_soft = { class_type: 'DifferentialDiffusion', inputs: { model: holder.inputs.model.slice(), strength: Math.min(1, Number(soft)) } };
    // The soft node takes what the sampler took. When that is the LoRA place, build rewires the soft node to the last LoRA (it
    // rewires every user of the place), so the LoRAs come before it.
    holder.inputs.model = ['kajiba_soft', 0];
  }
  return { ...workflow, kind, graph, controls };
}

// The node types derive adds, for the check against what ComfyUI has.
const NODES = ['LoadImage', 'VAEEncode', 'RepeatLatentBatch', 'LoadImageMask', 'SetLatentNoiseMask', 'SplitSigmasDenoise', 'DifferentialDiffusion'];

module.exports = { derive, why, find, NODES, SAMPLERS };

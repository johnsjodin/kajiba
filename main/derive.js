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
// How a picture uploaded to ComfyUI's temp folder is named in a LoadImage (main/runner.js lets only these through).
const temp = (name) => String(name) + ' [temp]';

// The node ids that feed any of `ids` (themselves among them), or, `forward`, that are fed by them. One walk, without recursion:
// a workflow file is the user's, and a chain of thousands of nodes must neither take seconds nor overflow the stack.
function reach(graph, ids, forward = false) {
  const next = new Map();
  if (forward) {
    for (const [id, node] of Object.entries(graph)) {
      for (const v of Object.values(node.inputs || {})) {
        if (!isLink(v)) continue;
        if (!next.has(String(v[0]))) next.set(String(v[0]), []);
        next.get(String(v[0])).push(id);
      }
    }
  }
  const seen = new Set(), todo = ids.map(String);
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id) || !graph[id]) continue;
    seen.add(id);
    if (forward) todo.push(...(next.get(id) || []));
    else for (const v of Object.values(graph[id].inputs || {})) if (isLink(v)) todo.push(String(v[0]));
  }
  return seen;
}

// A whole sampler Bloom does not know (KSamplerAdvanced, a pack's "KSampler (Efficient)", SamplerCustom variants): one that makes
// the latent itself. A node that only chooses the sampling for one (KSamplerSelect, SamplerEulerAncestral, SamplerDPMPP_2M_SDE)
// is not one (code review 2026-12-09-code-refine, finding 1).
const isOtherSampler = (type) => !SAMPLERS[type] && /^(KSampler|SamplerCustom)/.test(type) && !/Select$/.test(type);

// The one sampler the workflow's pictures come from, and the VAEDecode that makes them: a workflow with two (a refiner pass), or
// with a sampler Bloom does not know, cannot be made into Refine and says why.
function find(workflow) {
  const g = workflow.graph;
  const feeding = reach(g, workflow.outputs);
  const samplers = [...feeding].filter((id) => SAMPLERS[g[id].class_type]);
  const others = [...feeding].filter((id) => isOtherSampler(g[id].class_type));
  if (others.length) throw new Error(workflow.name + ' samples with ' + g[others[0]].class_type + ', which Bloom cannot refine with');
  if (samplers.length !== 1) throw new Error(workflow.name + (samplers.length ? ' has ' + samplers.length + ' samplers' : ' has no sampler') + ': Bloom refines with one');
  const sampler = samplers[0];
  const after = reach(g, [sampler], true);
  const decode = [...feeding].find((id) => g[id].class_type === 'VAEDecode' && isLink(g[id].inputs.samples) && after.has(String(g[id].inputs.samples[0])));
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
    // Steps are the steps taken, as KSampler's with a denoise and Forge's: the schedule is made longer by the denoise, so that
    // its low part is that many (main/workflow.js `over`).
    if (isLink(s.inputs[how.sigmas]) && controls.steps && !Array.isArray(controls.steps) && String(controls.steps.node) === String(graph.kajiba_denoise.inputs.sigmas[0])) {
      controls.steps = { ...controls.steps, over: 'denoise' };
    }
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

// Hires fix (docs/bloom-generate.md, etapp 3a): a second pass after the sampler, at a larger size, as Forge's. The first latent is
// made larger by ComfyUI's LatentUpscale (`upscaler` 'latent'), or decoded, made larger by an upscale model (ESRGAN) and scaled to
// the size (`upscaler` 'model'), and encoded again. The second pass is a copy of the sampler (for SamplerCustomAdvanced also its
// schedule, guider and sampler choice) with its own steps, CFG, sampler, scheduler and denoise, and the workflow's decode takes it.
// Its controls: hr_upscaler (the method or the model), hr_width and hr_height (the size it ends at, which the page works out),
// hr_denoise, hr_steps, hr_cfg, hr_sampler, hr_scheduler, and with `prompt` or `negative` hr_prompt and hr_negative (otherwise the
// second pass takes the first's). The seed follows the first pass's (controls.seed names both). The workflow given is never changed.
const UPSCALERS = ['latent', 'model'];
// How many pixels a latent's one is, where it is not 8: by family (ComfyUI's comfy/latent_formats.py, spacial_downscale_ratio of the
// family's model: Flux2 for klein and MOSS, QwenImage21), and by the empty latent node for a workflow of no known family.
const FAMILY_LATENT = { klein: 16, moss: 16, qwen21: 16 };
const LATENT_SCALE = { EmptyFlux2LatentImage: 16 };
function hires(workflow, { upscaler, prompt = false, negative = false } = {}) {
  if (!UPSCALERS.includes(upscaler)) throw new Error('Hires fix\'s upscaler is a latent method or a model, not ' + String(upscaler));
  const { sampler, decode } = find(workflow);
  const graph = JSON.parse(JSON.stringify(workflow.graph));
  const controls = JSON.parse(JSON.stringify(workflow.controls));
  const s = graph[sampler], how = SAMPLERS[s.class_type];
  const first = graph[decode].inputs.samples.slice(), vae = graph[decode].inputs.vae.slice();
  if (String(first[0]) !== String(sampler)) throw new Error(workflow.name + ' decodes something else than its sampler\'s latent: Bloom cannot put Hires fix after it');
  const copy = (id, as) => { graph[as] = JSON.parse(JSON.stringify(graph[id])); return graph[as]; };
  const at = (node, input) => ({ node, input });

  // The size it ends at: one number each, which the upscale and (for klein) the schedule both take.
  graph.kajiba_hr_width = { class_type: 'PrimitiveInt', inputs: { value: 2048 }, _meta: { title: 'Hires width (Bloom)' } };
  graph.kajiba_hr_height = { class_type: 'PrimitiveInt', inputs: { value: 2048 }, _meta: { title: 'Hires height (Bloom)' } };
  const size = { width: ['kajiba_hr_width', 0], height: ['kajiba_hr_height', 0] };
  controls.hr_width = at('kajiba_hr_width', 'value');
  controls.hr_height = at('kajiba_hr_height', 'value');

  // A size of another shape is filled and its edges cut off (crop center), as Forge's Resize width to and height to.
  let latent;
  if (upscaler === 'latent') {
    // LatentUpscale takes the size of a latent that is the picture's over 8 (ComfyUI's nodes.py); the first pass's latent is the
    // model's, over 16 for Flux.2's and Qwen-Image 2.1's, so it is given half. The model's, not the empty latent's: the sampler makes
    // an empty latent the model's own (comfy/sample.py fix_empty_latent_channels), so Qwen 2.1's EmptyLatentImage, over 8, comes out
    // over 16 (measured 2026-12-10: 2048 for 1024). A workflow of no known family goes by its empty latent.
    const from = isLink(s.inputs[how.latent]) && graph[s.inputs[how.latent][0]];
    const scale = 8 / (FAMILY_LATENT[workflow.family] || (from && LATENT_SCALE[from.class_type]) || 8);
    graph.kajiba_hr_upscale = { class_type: 'LatentUpscale', inputs: { samples: first, upscale_method: 'bilinear', width: 2048 * scale, height: 2048 * scale, crop: 'center' } };
    controls.hr_upscaler = at('kajiba_hr_upscale', 'upscale_method');
    controls.hr_width = [controls.hr_width, { node: 'kajiba_hr_upscale', input: 'width', scale }];
    controls.hr_height = [controls.hr_height, { node: 'kajiba_hr_upscale', input: 'height', scale }];
    latent = ['kajiba_hr_upscale', 0];
  } else {
    graph.kajiba_hr_decode = { class_type: 'VAEDecode', inputs: { samples: first, vae } };
    graph.kajiba_hr_model = { class_type: 'UpscaleModelLoader', inputs: { model_name: '' } };
    graph.kajiba_hr_upscale = { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['kajiba_hr_model', 0], image: ['kajiba_hr_decode', 0] } };
    graph.kajiba_hr_scale = { class_type: 'ImageScale', inputs: { image: ['kajiba_hr_upscale', 0], upscale_method: 'lanczos', ...size, crop: 'center' } };
    graph.kajiba_hr_encode = { class_type: 'VAEEncode', inputs: { pixels: ['kajiba_hr_scale', 0], vae } };
    controls.hr_upscaler = at('kajiba_hr_model', 'model_name');
    latent = ['kajiba_hr_encode', 0];
  }

  // The second pass: the sampler's copy, and what of its own it needs.
  const two = copy(sampler, 'kajiba_hr_sampler');
  two.inputs[how.latent] = latent;
  const both = (key, field) => { // a first-pass value the second pass takes too, such as the seed
    const had = controls[key];
    if (had && !Array.isArray(had) && String(had.node) === String(sampler)) controls[key] = [had, at('kajiba_hr_sampler', field || had.input)];
  };
  both('seed');
  if (how.denoise) {
    controls.hr_denoise = at('kajiba_hr_sampler', how.denoise);
    for (const [key, input] of [['hr_steps', 'steps'], ['hr_cfg', 'cfg'], ['hr_sampler', 'sampler_name'], ['hr_scheduler', 'scheduler']]) {
      if (input in two.inputs) controls[key] = at('kajiba_hr_sampler', input);
    }
  } else {
    // The schedule again at the new size and with its own steps, its low sigmas for the denoise.
    if (!isLink(s.inputs[how.sigmas])) throw new Error(workflow.name + ': Bloom cannot tell its sampler\'s schedule, for Hires fix');
    const schedule = copy(String(s.inputs[how.sigmas][0]), 'kajiba_hr_schedule');
    if ('width' in schedule.inputs) Object.assign(schedule.inputs, size);
    if ('steps' in schedule.inputs) controls.hr_steps = { ...at('kajiba_hr_schedule', 'steps'), over: 'hr_denoise' }; // as Refine's
    if ('scheduler' in schedule.inputs) controls.hr_scheduler = at('kajiba_hr_schedule', 'scheduler');
    graph.kajiba_hr_denoise = { class_type: 'SplitSigmasDenoise', inputs: { sigmas: ['kajiba_hr_schedule', 0], denoise: 0.6 } };
    two.inputs[how.sigmas] = ['kajiba_hr_denoise', 1];
    controls.hr_denoise = at('kajiba_hr_denoise', 'denoise');
    if (how.guider && isLink(two.inputs[how.guider]) && 'cfg' in graph[two.inputs[how.guider][0]].inputs) {
      copy(String(two.inputs[how.guider][0]), 'kajiba_hr_guider');
      two.inputs[how.guider] = ['kajiba_hr_guider', 0];
      controls.hr_cfg = at('kajiba_hr_guider', 'cfg');
    }
    if (isLink(two.inputs.sampler) && 'sampler_name' in graph[two.inputs.sampler[0]].inputs) {
      copy(String(two.inputs.sampler[0]), 'kajiba_hr_choice');
      two.inputs.sampler = ['kajiba_hr_choice', 0];
      controls.hr_sampler = at('kajiba_hr_choice', 'sampler_name');
    }
  }

  // A prompt (or negative) of its own: a copy of the node the control writes, which the second pass takes in place of it.
  const holders = [two, graph.kajiba_hr_guider].filter(Boolean);
  const own = (key, as) => {
    const from = controls[key];
    if (!from || Array.isArray(from)) throw new Error(workflow.name + ' has no ' + key + ' for Hires fix to have its own');
    const id = String(from.node);
    if (!graph[as]) {
      copy(id, as);
      let taken = 0;
      for (const h of holders) for (const [input, v] of Object.entries(h.inputs)) if (isLink(v) && String(v[0]) === id) { h.inputs[input] = [as, v[1]]; taken++; }
      // ControlNet between the text and the sampler (control below): the second pass gets a copy of its chain, whose first takes the copy.
      if (graph[controlApply(1)] && Object.values(graph[controlApply(1)].inputs).some((v) => isLink(v) && String(v[0]) === id)) {
        const mine = (n) => 'kajiba_hr_cn_' + n + '_apply';
        if (!graph[mine(1)]) {
          let n = 1;
          for (; graph[controlApply(n)]; n++) {
            const c = copy(controlApply(n), mine(n)).inputs;
            if (n > 1) Object.assign(c, { positive: [mine(n - 1), 0], negative: [mine(n - 1), 1] });
          }
          const last = controlApply(n - 1);
          for (const h of holders) for (const [input, v] of Object.entries(h.inputs)) if (isLink(v) && v[0] === last) h.inputs[input] = [mine(n - 1), v[1]];
        }
        const first = graph[mine(1)].inputs;
        for (const [input, v] of Object.entries(first)) if (isLink(v) && String(v[0]) === id) { first[input] = [as, v[1]]; taken++; }
      }
      // A node between the text and the sampler: the copy would be read by nothing, and the second pass take the first's prompt
      // without a word (code review 2026-12-10-code-hires, 3).
      if (!taken) throw new Error('Hires fix cannot have its own ' + key + ' in ' + workflow.name + ': its ' + key + ' does not go straight to the sampler. Leave Hires fix\'s ' + key + ' empty');
    }
    controls['hr_' + key] = at(as, from.input);
  };
  // A prompt and its negative in one node (Qwen-Image 2.1) are one copy.
  if (prompt) own('prompt', 'kajiba_hr_prompt');
  if (negative) own('negative', prompt && controls.negative && String(controls.negative.node) === String(controls.prompt.node) ? 'kajiba_hr_prompt' : 'kajiba_hr_negative');

  graph[decode].inputs.samples = ['kajiba_hr_sampler', first[1]];
  return { ...workflow, graph, controls };
}

// Edit's Image > Upscale (etapp 3c, Forge's Extras): a picture through an upscale model (ESRGAN and its kin) and scaled to a size,
// with no workflow of the user's. A workflow of its own, as main/workflow.js reads one, for the picture uploaded as `image`; its
// controls are the model (hr_upscaler, as Hires fix's) and the size it ends at (width, height).
function upscale(image) {
  const graph = {
    kajiba_image: { class_type: 'LoadImage', inputs: { image: temp(image) }, _meta: { title: 'The picture (Bloom)' } },
    kajiba_hr_model: { class_type: 'UpscaleModelLoader', inputs: { model_name: '' } },
    kajiba_upscale: { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['kajiba_hr_model', 0], image: ['kajiba_image', 0] } },
    kajiba_scale: { class_type: 'ImageScale', inputs: { image: ['kajiba_upscale', 0], upscale_method: 'lanczos', width: 1024, height: 1024, crop: 'disabled' } },
    kajiba_out: { class_type: 'PreviewImage', inputs: { images: ['kajiba_scale', 0] } },
  };
  const controls = {
    hr_upscaler: { node: 'kajiba_hr_model', input: 'model_name' },
    width: { node: 'kajiba_scale', input: 'width' }, height: { node: 'kajiba_scale', input: 'height' },
  };
  // Its kind is 'layer', which no workflow file can have (main/workflow.js KINDS): the result is a layer of Edit's image, not saved in
  // output, and its events are Edit's alone. A file of kind 'upscale' stays a picture of its own (security review 2026-12-10-hires).
  return { name: 'Upscale', family: '', kind: 'layer', source: {}, graph, controls, loras: null, outputs: ['kajiba_out'] };
}

// Edit's Background with a model (etapp 4a, Forge's background removal): the picture uploaded as `image` through a background removal
// model (BiRefNet), and the mask it finds, white where the figure is, as a picture (MaskToImage). Its control is the model (bg_model).
// Of kind 'mask', as Upscale's 'layer' a kind no workflow file has: the mask is Edit's, not saved, and its events are the
// Background group's alone.
function background(image) {
  const graph = {
    kajiba_image: { class_type: 'LoadImage', inputs: { image: temp(image) }, _meta: { title: 'The picture (Bloom)' } },
    kajiba_bg_model: { class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: '' } },
    kajiba_bg: { class_type: 'RemoveBackground', inputs: { bg_removal_model: ['kajiba_bg_model', 0], image: ['kajiba_image', 0] } },
    kajiba_mask: { class_type: 'MaskToImage', inputs: { mask: ['kajiba_bg', 0] } },
    kajiba_out: { class_type: 'PreviewImage', inputs: { images: ['kajiba_mask', 0] } },
  };
  const controls = { bg_model: { node: 'kajiba_bg_model', input: 'bg_removal_name' } };
  return { name: 'Background', family: '', kind: 'mask', source: {}, graph, controls, loras: null, outputs: ['kajiba_out'] };
}

// The Detailer's finder (etapp 4b, ADetailer's detection): the picture uploaded as `image` through SAM 3, which finds what its words
// name ("face:4, hand:2": up to four faces and two hands; ComfyUI's SAM3_Detect takes one of each without the number), one mask for
// each, best first within a word, as pictures (MaskToImage). Nothing found is an empty batch, which ComfyUI's PreviewImage fails on
// (measured 2026-12-11: "index 0 is out of bounds"), so a black mask of the picture's size (width × height) always comes first, and
// the page lets a mask with nothing in it go. Its controls: the SAM 3 checkpoint (detect_model), the words (detect_words) and how sure
// it must be (detect_threshold, 0 to 1).
function detect(image, width, height) {
  const graph = {
    kajiba_image: { class_type: 'LoadImage', inputs: { image: temp(image) }, _meta: { title: 'The picture (Bloom)' } },
    kajiba_sam: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '' } },
    kajiba_words: { class_type: 'CLIPTextEncode', inputs: { clip: ['kajiba_sam', 1], text: '' } },
    kajiba_detect: {
      class_type: 'SAM3_Detect',
      inputs: { model: ['kajiba_sam', 0], image: ['kajiba_image', 0], conditioning: ['kajiba_words', 0], threshold: 0.5, refine_iterations: 2, individual_masks: true },
    },
    kajiba_none: { class_type: 'SolidMask', inputs: { value: 0, width, height } },
    kajiba_none_image: { class_type: 'MaskToImage', inputs: { mask: ['kajiba_none', 0] } },
    kajiba_mask: { class_type: 'MaskToImage', inputs: { mask: ['kajiba_detect', 0] } },
    kajiba_masks: { class_type: 'ImageBatch', inputs: { image1: ['kajiba_none_image', 0], image2: ['kajiba_mask', 0] } },
    kajiba_out: { class_type: 'PreviewImage', inputs: { images: ['kajiba_masks', 0] } },
  };
  const controls = {
    detect_model: { node: 'kajiba_sam', input: 'ckpt_name' },
    detect_words: { node: 'kajiba_words', input: 'text' },
    detect_threshold: { node: 'kajiba_detect', input: 'threshold' },
  };
  return { name: 'Detect', family: '', kind: 'detect', source: {}, graph, controls, loras: null, outputs: ['kajiba_out'] };
}

// A spot in Edit (etapp 4e, docs/bloom-spots.md): the thing clicked on in the picture uploaded as `image`, as one mask (a picture,
// MaskToImage). SAM 3 takes the clicks without words: plus on the thing (spot_plus), minus on what is not it (spot_minus), JSON text
// of [{ x, y }] in the picture's pixels; all the clicks are one thing (measured on John's ComfyUI 2026-12-11: one click on a cup gave
// the cup, one on a face the whole head, and three minus on the hair the face; 0.7 s each). With clicks SAM 3 always gives a mask, so
// no black one comes first as in detect.
function spot(image) {
  const graph = {
    kajiba_image: { class_type: 'LoadImage', inputs: { image: temp(image) }, _meta: { title: 'The picture (Bloom)' } },
    kajiba_sam: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '' } },
    kajiba_detect: {
      class_type: 'SAM3_Detect',
      inputs: { model: ['kajiba_sam', 0], image: ['kajiba_image', 0], positive_coords: '', negative_coords: '', threshold: 0.5, refine_iterations: 2, individual_masks: false },
    },
    kajiba_mask: { class_type: 'MaskToImage', inputs: { mask: ['kajiba_detect', 0] } },
    kajiba_out: { class_type: 'PreviewImage', inputs: { images: ['kajiba_mask', 0] } },
  };
  const controls = {
    detect_model: { node: 'kajiba_sam', input: 'ckpt_name' },
    spot_plus: { node: 'kajiba_detect', input: 'positive_coords' },
    spot_minus: { node: 'kajiba_detect', input: 'negative_coords' },
  };
  return { name: 'Spot', family: '', kind: 'spot', source: {}, graph, controls, loras: null, outputs: ['kajiba_out'] };
}

// References (docs/bloom-generate.md, etapp 5a): pictures an edit model takes in with the prompt, "image 1" and on. For klein
// (Flux.2) as Comfy's klein edit templates do it: each picture scaled to one megapixel (ImageScaleToTotalPixels), encoded with the
// workflow's VAE and put on the conditioning with ReferenceLatent, one after another, on the positive and on the negative alike.
// `takesReferences` says how many a workflow takes (0: none); `names` are the uploads in ComfyUI's temp folder. Put in before
// Hires fix, so that its copied guider takes the same conditioning. The workflow given is never changed.
// klein (Comfy's klein edit templates): each picture scaled to 1 MP, VAE-encoded and put on each side with ReferenceLatent.
// qwen21 (etapp 5e, Comfy's image_qwen_image_2_1_image_edit): the pictures go into the text node itself
// (TextEncodeQwenImage21's images.image_N and its vae), which sizes them, shows them to the text encoder and adds their latents.
// MOSS edit (etapp 5e, Comfy's image_moss_image_edit): both text nodes are TextEncodeMOSSImageEdit, which take the pictures from
// images.image_0 at the size they come, so each is scaled to 1 MP in steps of 16 first, as the template does. Its edit LoRA needs
// one: `needsReferences`. Unlike the templates, the picture made keeps the workflow's Width and Height rather than image 1's size
// (Bloom's help says to give it image 1's size). The way is read from the text node on the sampler's positive, so references go in
// before ControlNet and Hires fix (main/runner.js does), which put nodes of their own there.
const MAX_REFERENCES = 4;
// How a workflow takes references: 'latent' (klein), 'qwen21', 'moss', or null.
function referenceWay(workflow) {
  if (!workflow || why(workflow)) return null;
  if (workflow.family === 'klein') return 'latent';
  // Nodes are looked up as the graph's own keys only: a file's link to "constructor" must not reach Object (security review 5e),
  // since every workflow is described at once and one that throws would empty Bloom's list.
  const node = (link) => (isLink(link) && Object.prototype.hasOwnProperty.call(workflow.graph, link[0]) ? workflow.graph[link[0]] : null);
  const s = workflow.graph[find(workflow).sampler], how = SAMPLERS[s.class_type];
  const holder = how.guider ? node(s.inputs[how.guider]) : s;
  const positive = holder && holder.inputs && node(holder.inputs.positive);
  const kind = positive && positive.class_type;
  if (kind === 'TextEncodeQwenImage21') return 'qwen21';
  if (kind === 'TextEncodeMOSSImageEdit') return 'moss';
  return null;
}
const takesReferences = (workflow) => (referenceWay(workflow) ? MAX_REFERENCES : 0);
const needsReferences = (workflow) => referenceWay(workflow) === 'moss';

// Where the conditioning goes in, in a copy of a graph: the sampler's own positive and negative, or its guider's
// (SamplerCustomAdvanced), and which of positive, negative and conditioning are linked there. `what` names the caller in the error.
function conditioning(graph, sampler, name, what) {
  const s = graph[sampler], how = SAMPLERS[s.class_type];
  const holder = how.guider ? isLink(s.inputs[how.guider]) && graph[s.inputs[how.guider][0]] : s;
  const sides = holder ? ['positive', 'negative', 'conditioning'].filter((k) => isLink(holder.inputs[k])) : [];
  if (!sides.length) throw new Error(name + ': Bloom cannot tell where its conditioning goes in, for ' + what);
  return { holder, sides };
}

// ControlNet (etapp 5c, Forge's ControlNet): a control picture, through one of ComfyUI's own preprocessors (none: the picture is
// the control already, a line drawing or a depth map; Canny: its edges), and a ControlNet model on the sampler's positive and
// negative (ControlNetApplyAdvanced), as Comfy's ControlNet templates do. ComfyUI fits the picture to the latent itself, cropped
// round the middle (Forge's Crop and Resize). With a Union model, `type` says what the picture is; auto lets the model tell.
// Up to MAX_CONTROLS of them (docs/bloom-pictures.md, stage 2; Forge's units), each put on what the one before gives, so that they all
// steer the same picture. Units with the same model share its loader (and the depth maps theirs).
// The families of the ControlNet models John has (Union promax, SDXL); another family's workflow takes none.
const CONTROL_FAMILIES = ['sdxl', 'illustrious', 'pony'];
// Depth (etapp 5e, Forge's depth_anything): Depth Anything 3 as Comfy's utility_depth_anything3_image_depth_estimation template
// runs it (mono, 504 px on the long side, v2_style), near being light as ControlNet's depth models take it.
const CONTROL_MODULES = ['none', 'canny', 'depth'];
const DEPTH_MODEL = 'depth_anything_3_mono_large.safetensors';
const takesControl = (workflow) => CONTROL_FAMILIES.includes(workflow && workflow.family) && !why(workflow);
const MAX_CONTROLS = 3;
const controlApply = (n) => 'kajiba_cn_' + n + '_apply';
function control(workflow, units) {
  if (!takesControl(workflow)) throw new Error(workflow.name + ' takes no ControlNet');
  if (units.length > MAX_CONTROLS) throw new Error('ControlNet takes at most ' + MAX_CONTROLS + ' pictures');
  const { sampler } = find(workflow);
  const graph = JSON.parse(JSON.stringify(workflow.graph));
  const { holder, sides } = conditioning(graph, sampler, workflow.name, 'ControlNet');
  if (!sides.includes('positive') || !sides.includes('negative')) throw new Error(workflow.name + ' has no positive and negative for ControlNet');
  const loaders = new Map(); // a ControlNet model's file: its loader
  const add = (id, class_type, inputs, title) => {
    graph[id] = { class_type, inputs, ...(title ? { _meta: { title } } : {}) };
    return [id, 0];
  };
  units.forEach((c, i) => {
    const n = i + 1, id = (what) => 'kajiba_cn_' + n + '_' + what;
    let picture = add(id('image'), 'LoadImage', { image: temp(c.image) }, 'control picture ' + n + ' (Bloom)');
    if (c.module === 'canny') picture = add(id('canny'), 'Canny', { image: picture, low_threshold: c.low, high_threshold: c.high });
    if (c.module === 'depth') {
      if (!graph.kajiba_cn_da3) add('kajiba_cn_da3', 'LoadDA3Model', { model_name: DEPTH_MODEL, weight_dtype: 'default' });
      const depth = add(id('depth'), 'DA3Inference', { da3_model: ['kajiba_cn_da3', 0], image: picture, resolution: 504, resize_method: 'upper_bound_resize', mode: 'mono' });
      picture = add(id('render'), 'DA3Render', { da3_geometry: depth, output: 'depth', 'output.normalization': 'v2_style', 'output.apply_sky_clip': false });
    }
    if (!loaders.has(c.model)) loaders.set(c.model, add(id('model'), 'ControlNetLoader', { control_net_name: c.model }));
    let net = loaders.get(c.model).slice();
    if (c.type && c.type !== 'auto') net = add(id('type'), 'SetUnionControlNetType', { control_net: net, type: c.type });
    add(controlApply(n), 'ControlNetApplyAdvanced', {
      positive: holder.inputs.positive, negative: holder.inputs.negative, control_net: net, image: picture, strength: c.strength, start_percent: c.start, end_percent: c.end,
    });
    holder.inputs.positive = [controlApply(n), 0];
    holder.inputs.negative = [controlApply(n), 1];
  });
  return { ...workflow, graph };
}

function references(workflow, names) {
  if (!names.length) return workflow;
  const most = takesReferences(workflow);
  if (!most) throw new Error(workflow.name + ' takes no references');
  if (names.length > most) throw new Error(workflow.name + ' takes at most ' + most + ' references');
  const { sampler, decode } = find(workflow);
  const graph = JSON.parse(JSON.stringify(workflow.graph));
  const { holder, sides } = conditioning(graph, sampler, workflow.name, 'the references');
  const vae = graph[decode].inputs.vae;
  const way = referenceWay(workflow);
  if (way === 'qwen21' || way === 'moss') {
    // The text nodes on the sampler's sides take the pictures and the VAE; Qwen's counts from image_1, MOSS's from image_0.
    const texts = [...new Set(sides.map((side) => holder.inputs[side][0]))].map((id) => graph[id]).filter((n) => n && /^TextEncode(QwenImage21|MOSSImageEdit)$/.test(n.class_type));
    const first = way === 'moss' ? 0 : 1;
    names.forEach((file, i) => {
      const n = i + 1;
      graph['kajiba_ref' + n] = { class_type: 'LoadImage', inputs: { image: temp(file) }, _meta: { title: 'image ' + n + ' (Bloom)' } };
      let picture = ['kajiba_ref' + n, 0];
      if (way === 'moss') {
        graph['kajiba_ref' + n + '_scale'] = { class_type: 'ImageScaleToTotalPixels', inputs: { image: picture, upscale_method: 'lanczos', megapixels: 1, resolution_steps: 16 } };
        picture = ['kajiba_ref' + n + '_scale', 0];
      }
      for (const text of texts) text.inputs['images.image_' + (first + i)] = picture.slice();
    });
    for (const text of texts) text.inputs.vae = vae.slice();
    return { ...workflow, graph };
  }
  names.forEach((file, i) => {
    const n = i + 1;
    graph['kajiba_ref' + n] = { class_type: 'LoadImage', inputs: { image: temp(file) }, _meta: { title: 'image ' + n + ' (Bloom)' } };
    graph['kajiba_ref' + n + '_scale'] = { class_type: 'ImageScaleToTotalPixels', inputs: { image: ['kajiba_ref' + n, 0], upscale_method: 'lanczos', megapixels: 1, resolution_steps: 1 } };
    graph['kajiba_ref' + n + '_latent'] = { class_type: 'VAEEncode', inputs: { pixels: ['kajiba_ref' + n + '_scale', 0], vae: vae.slice() } };
  });
  for (const side of sides) {
    let cond = holder.inputs[side];
    names.forEach((file, i) => {
      const id = 'kajiba_ref' + (i + 1) + '_' + side;
      graph[id] = { class_type: 'ReferenceLatent', inputs: { conditioning: cond, latent: ['kajiba_ref' + (i + 1) + '_latent', 0] } };
      cond = [id, 0];
    });
    holder.inputs[side] = cond;
  }
  return { ...workflow, graph };
}

// A checkpoint that finds things rather than makes pictures (SAM 3): in the Detailer's list, never in a Model list.
const isDetector = (name) => /(^|[\\/])sam\d[^\\/]*$/i.test(String(name));

// The kinds of Bloom's own graphs (upscale, background, detect, a part the Detailer makes again, a spot's mask and a spot made
// again): never in a workflow file (main/workflow.js KINDS), and their pictures are parts of a picture, not saved in output.
const EDIT_KINDS = ['layer', 'mask', 'detect', 'detailer', 'spot', 'spotpart'];

module.exports = { derive, hires, upscale, background, detect, spot, references, takesReferences, needsReferences, MAX_REFERENCES, control, MAX_CONTROLS, takesControl, CONTROL_MODULES, DEPTH_MODEL, isDetector, why, find, temp, SAMPLERS, EDIT_KINDS };

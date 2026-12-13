// Cut's Create (docs/cut-generate.md): a picture and a line of text made into a clip by Wan 2.2 I2V A14B, as a graph for ComfyUI. Its
// two models (one for the first, noisy half and one for the rest) each take the lightx2v LoRA, so that four steps are enough. The
// page never sends a graph: only its values, which are checked here, and its pictures. No Electron; tested in node (tests/wan.test.js).
'use strict';
const Workflow = require('./workflow.js');
const { temp } = require('./derive.js');

const FPS = 16; // what the model was trained at
const STEPS = 4, FIRST_HALF = 2; // the noisy model's steps of them
const SHIFT = 5; // the lightx2v LoRA's own
const MIN_FRAMES = 5, MAX_FRAMES = 81; // 81: what the model was trained on, 5 s; beyond it the motion starts over
const SIDE = 16, MIN_SIDE = 128, MAX_SIDE = 1664, MAX_AREA = 1280 * 720 * 1.1;
const MAX_PROMPT = 8000; // it goes in the file's own text, which FFmpeg is given on its command line

// What ComfyUI must have, as its lists name it: Wan 2.2's own files under any folder and in any precision. GGUF models come from
// another loader than the others.
const LOADERS = [['UnetLoaderGGUF', 'unet_name'], ['UNETLoader', 'unet_name']];
const USUAL = /q5_k_m/i; // of several, the one the speed and memory were measured with
const isModel = (name) => /wan.?2[._]?2/i.test(name) && /i2v/i.test(name) && !/lightx2v|lora/i.test(name);
const isLora = (name) => /wan.?2[._]?2/i.test(name) && /i2v/i.test(name) && /lightx2v/i.test(name);
const isEncoder = (name) => /umt5.?xxl/i.test(name);
const isVae = (name) => /wan.?2[._]?1.?vae/i.test(name);

// The pair in `names` that `is` takes: the same name once with high and once with low. Null when there is none.
function pair(names, is) {
  const low = (name) => names.find((n) => n.toLowerCase() === name.toLowerCase().replace(/high(?!.*high)/, 'low'));
  const pairs = names.filter((n) => is(n) && /high/i.test(n) && low(n)).map((n) => ({ high: n, low: low(n) }));
  return pairs.find((p) => USUAL.test(p.high)) || pairs[0] || null;
}

// The files Wan takes from what ComfyUI offers (/object_info): { loader, models, loras, encoder, vae }, and `missing`, what it has
// not got, in words.
function filesIn(info) {
  const listed = (cls, input) => Workflow.optionsOf(info, cls, input) || [];
  const found = LOADERS.map(([loader, input]) => ({ loader, models: pair(listed(loader, input), isModel) })).find((x) => x.models);
  const files = {
    loader: found ? found.loader : null, models: found ? found.models : null,
    loras: pair(listed('LoraLoaderModelOnly', 'lora_name'), isLora),
    encoder: listed('CLIPLoader', 'clip_name').find(isEncoder) || null,
    vae: listed('VAELoader', 'vae_name').find(isVae) || null,
  };
  const missing = [];
  if (!files.models) missing.push('Wan 2.2 I2V A14B, high and low noise' + (info.UnetLoaderGGUF ? '' : ' (a GGUF also needs the node pack ComfyUI-GGUF)'));
  if (!files.loras) missing.push('its lightx2v 4-step LoRA, high and low noise');
  if (!files.encoder) missing.push('the text encoder umt5_xxl');
  if (!files.vae) missing.push('the VAE wan_2.1_vae');
  return { ...files, missing };
}

// The page's values, checked: { prompt, width, height, frames }. The seed is the job's (main/runner.js).
function valuesOf(sent) {
  const v = sent && typeof sent === 'object' ? sent : {};
  const side = (key, label) => {
    const n = Number(v[key]);
    if (!Number.isInteger(n) || n % SIDE || n < MIN_SIDE || n > MAX_SIDE) throw new Error(label + ' must be a multiple of ' + SIDE + ' from ' + MIN_SIDE + ' to ' + MAX_SIDE);
    return n;
  };
  const width = side('width', 'Width'), height = side('height', 'Height');
  if (width * height > MAX_AREA) throw new Error(width + ' × ' + height + ' is larger than Wan makes: at most about 1280 × 720 in all');
  const frames = Number(v.frames);
  if (!Number.isInteger(frames) || (frames - 1) % 4 || frames < MIN_FRAMES || frames > MAX_FRAMES) throw new Error('The length must be from ' + MIN_FRAMES + ' to ' + MAX_FRAMES + ' frames, four at a time and one more');
  const prompt = String(v.prompt === undefined ? '' : v.prompt);
  if (prompt.length > MAX_PROMPT) throw new Error('What happens is longer than ' + MAX_PROMPT + ' characters');
  return { prompt, width, height, frames };
}

// The clip that starts on the uploaded picture `first` and, with `last`, ends on that one (the same picture twice is a loop), as a
// workflow for main/runner.js. `passes` are its two samplers in order, so that their steps are counted together.
function clip(files, { width, height, frames }, first, last = null) {
  if (files.missing.length) throw new Error('ComfyUI has not got ' + files.missing.join(', '));
  const size = { width, height, length: frames, batch_size: 1, positive: ['kajiba_words', 0], negative: ['kajiba_without', 0], vae: ['kajiba_vae', 0], start_image: ['kajiba_first', 0] };
  const graph = {
    kajiba_clip: { class_type: 'CLIPLoader', inputs: { clip_name: files.encoder, type: 'wan', device: 'default' } },
    kajiba_vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
    kajiba_words: { class_type: 'CLIPTextEncode', inputs: { clip: ['kajiba_clip', 0], text: '' } },
    kajiba_without: { class_type: 'CLIPTextEncode', inputs: { clip: ['kajiba_clip', 0], text: '' } },
    kajiba_first: { class_type: 'LoadImage', inputs: { image: temp(first) } },
    kajiba_start: last === null
      ? { class_type: 'WanImageToVideo', inputs: size }
      : { class_type: 'WanFirstLastFrameToVideo', inputs: { ...size, end_image: ['kajiba_last', 0] } },
    kajiba_decode: { class_type: 'VAEDecode', inputs: { samples: ['kajiba_low', 0], vae: ['kajiba_vae', 0] } },
    kajiba_out: { class_type: 'PreviewImage', inputs: { images: ['kajiba_decode', 0] } },
  };
  if (last !== null) graph.kajiba_last = { class_type: 'LoadImage', inputs: { image: temp(last) } };
  for (const [half, from, to] of [['high', 0, FIRST_HALF], ['low', FIRST_HALF, STEPS]]) {
    const model = 'kajiba_model_' + half, lora = 'kajiba_lora_' + half, shift = 'kajiba_shift_' + half, is = half === 'high';
    graph[model] = { class_type: files.loader, inputs: { unet_name: files.models[half], ...(files.loader === 'UNETLoader' ? { weight_dtype: 'default' } : {}) } };
    graph[lora] = { class_type: 'LoraLoaderModelOnly', inputs: { model: [model, 0], lora_name: files.loras[half], strength_model: 1 } };
    graph[shift] = { class_type: 'ModelSamplingSD3', inputs: { model: [lora, 0], shift: SHIFT } };
    graph['kajiba_' + half] = {
      class_type: 'KSamplerAdvanced',
      inputs: {
        model: [shift, 0], positive: ['kajiba_start', 0], negative: ['kajiba_start', 1], latent_image: is ? ['kajiba_start', 2] : ['kajiba_high', 0],
        add_noise: is ? 'enable' : 'disable', noise_seed: 0, steps: STEPS, cfg: 1, sampler_name: 'euler', scheduler: 'simple',
        start_at_step: from, end_at_step: to, return_with_leftover_noise: is ? 'enable' : 'disable',
      },
    };
  }
  const controls = {
    prompt: { node: 'kajiba_words', input: 'text' },
    seed: [{ node: 'kajiba_high', input: 'noise_seed' }, { node: 'kajiba_low', input: 'noise_seed' }],
  };
  return { name: 'Wan 2.2 clip', family: 'wan', kind: 'video', source: {}, graph, controls, loras: null, outputs: ['kajiba_out'], passes: ['kajiba_high', 'kajiba_low'], frames, model: files.models.high };
}

// How far a clip has come, from ComfyUI's progress of one node ({ node, value, max }): { value, max } over both samplers, or null for
// a node that is no sampler. Each counts its own steps, from 1.
function stepOf(workflow, { node, value, max }) {
  const pass = workflow.passes.indexOf(String(node));
  if (pass < 0) return null;
  const before = pass === 0 ? 0 : FIRST_HALF;
  return { value: Math.min(STEPS, max >= STEPS ? value : before + value), max: STEPS };
}

module.exports = { FPS, STEPS, MIN_FRAMES, MAX_FRAMES, SIDE, MIN_SIDE, MAX_SIDE, MAX_AREA, MAX_PROMPT, filesIn, valuesOf, clip, stepOf };

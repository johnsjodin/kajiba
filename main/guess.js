// Load workflow's guess (docs/bloom-generate.md, "Load workflow, och verktyget tools/workflow.js"): which field of a ComfyUI graph
// in the API form is the prompt, the seed, the size, the model and the rest, where the LoRA chain goes, and which nodes give the
// pictures. Each Bloom control gets every field that could be it (for the dialog, where John ticks what shows) and a guess: the
// field nearest the sampler along the links, a node titled for it first. A field that is fed by a link (a size from a resolution
// node) gets a plain value, so that Bloom's box sets it. Pure; tests/guess.test.js. The same code serves tools/workflow.js.
'use strict';
const Families = require('./families.js');

// The inputs that can be each control, by name.
const FIELDS = {
  prompt: ['text', 'value', 'prompt', 'string', 'text_g', 'text_l'],
  negative: ['text', 'value', 'prompt', 'string', 'text_g', 'text_l'],
  seed: ['seed', 'noise_seed'],
  steps: ['steps'],
  cfg: ['cfg'],
  sampler: ['sampler_name'],
  scheduler: ['scheduler'],
  denoise: ['denoise'],
  width: ['width'],
  height: ['height'],
  batch: ['batch_size'],
  model: ['unet_name', 'ckpt_name'],
  vae: ['vae_name'],
  text_encoders: ['clip_name', 'clip_name1', 'clip_name2', 'clip_name3', 'clip_name4'],
};
// What a field that is fed by a link gets when Bloom takes it over.
const PLAIN = { width: 1024, height: 1024, batch: 1, steps: 20, cfg: 1, denoise: 1, seed: 0 };
const SAMPLERS = /^(KSampler|KSamplerAdvanced|SamplerCustom|SamplerCustomAdvanced)$/;
// The nodes that give the pictures: Save Image, Preview Image and Save Image (Advanced), which Qwen-Image 2.1's templates use. Each
// has its pictures in `images`, which Bloom gives a Preview Image instead.
const OUTPUTS = /^(SaveImage|PreviewImage|SaveImageAdvanced)$/;
// ComfyUI's CLIPLoader type: the family it is (main/families.js). stable_diffusion says none: Anima loads its encoder as that too.
const CLIP_TYPES = { krea2: 'krea2', qwen_image: 'qwen21', flux2: 'klein', sdxl: 'sdxl', moss_image: 'moss' };

const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[1] === 'number';
const title = (node) => String((node._meta && node._meta.title) || node.class_type);

// How far each node is from the start, going back along the links (the start's inputs, their inputs ...).
function distances(graph, starts) {
  const far = new Map();
  let edge = starts.filter((id) => graph[id]);
  for (const id of edge) far.set(id, 0);
  for (let d = 1; edge.length; d++) {
    const next = [];
    for (const id of edge) {
      for (const v of Object.values(graph[id].inputs || {})) {
        if (isLink(v) && graph[v[0]] && !far.has(String(v[0]))) {
          far.set(String(v[0]), d);
          next.push(String(v[0]));
        }
      }
    }
    edge = next;
  }
  return far;
}

// Every field of the graph that could be `key`: { node, input, title, value }, nearest the sampler first.
function candidates(graph, key, far) {
  const out = [];
  for (const [id, node] of Object.entries(graph)) {
    for (const input of FIELDS[key]) {
      if (!Object.prototype.hasOwnProperty.call(node.inputs || {}, input)) continue;
      const v = node.inputs[input];
      const text = key === 'prompt' || key === 'negative';
      if (text && (isLink(v) || typeof v !== 'string')) continue;
      if (text && node.class_type === 'CLIPLoader') continue;
      out.push({ node: id, input, title: title(node), value: v, far: far.has(id) ? far.get(id) : Infinity });
    }
  }
  return out.sort((a, b) => a.far - b.far);
}

// The one a guess takes: a field titled for the control first (a "User Prompt" over a "System Prompt"), then the nearest.
function pick(list, key, reach) {
  const reached = list.filter((c) => reach.has(c.node));
  if (!reached.length) return null;
  if (key === 'prompt' || key === 'negative') {
    const named = reached.find((c) => /prompt|positive|negative/i.test(c.title) && !/system|trigger/i.test(c.title));
    if (named) return named;
    const plain = reached.find((c) => !/system|trigger/i.test(c.title));
    return plain || null;
  }
  return reached[0];
}

// The draft of a Bloom workflow from a graph in the API form: { name, family, kind, graph, controls, loras, outputs, fields }.
// fields: for each control, every field that could be it, and which one the guess took (`guess`, an index, or -1: none).
function guess(api, name) {
  const graph = JSON.parse(JSON.stringify(api));
  for (const node of Object.values(graph)) {
    if (!node || typeof node.class_type !== 'string' || !node.inputs) throw new Error('This is not a ComfyUI workflow in the API form');
  }
  const outputs = Object.keys(graph).filter((id) => OUTPUTS.test(graph[id].class_type));
  if (!outputs.length) throw new Error('The workflow gives no picture: it has no Save Image or Preview Image node');
  const reachOut = distances(graph, outputs);
  const sampler = [...reachOut.keys()].find((id) => SAMPLERS.test(graph[id].class_type))
    || Object.keys(graph).find((id) => SAMPLERS.test(graph[id].class_type));
  const near = distances(graph, sampler ? [sampler] : outputs);
  const from = (input) => {
    const s = sampler && graph[sampler].inputs[input];
    return isLink(s) ? distances(graph, [String(s[0])]) : new Map();
  };
  const reach = {
    prompt: from('positive'), negative: from('negative'), width: from('latent_image'), height: from('latent_image'), batch: from('latent_image'),
    vae: reachOut, // the VAE is after the sampler, on the way to the picture
  };
  // SamplerCustomAdvanced takes a guider, and the guider the two conditionings.
  if (sampler && graph[sampler].class_type === 'SamplerCustomAdvanced' && !reach.prompt.size) {
    const g = graph[sampler].inputs.guider;
    const guider = isLink(g) && graph[g[0]];
    const side = (input) => (guider && isLink(guider.inputs[input]) ? distances(graph, [String(guider.inputs[input][0])]) : new Map());
    reach.prompt = side('positive').size ? side('positive') : side('conditioning');
    reach.negative = side('negative');
  }

  const fields = {}, controls = {};
  for (const key of Object.keys(FIELDS)) {
    const list = candidates(graph, key, near);
    if (!list.length) continue;
    if (key === 'text_encoders') {
      const reached = list.filter((c) => near.has(c.node));
      fields[key] = { list, guess: reached.length ? 0 : -1 };
      if (reached.length) controls[key] = reached.map((c) => ({ node: c.node, input: c.input }));
      continue;
    }
    const chosen = pick(list, key, reach[key] || near);
    fields[key] = { list, guess: chosen ? list.indexOf(chosen) : -1 };
    if (chosen) controls[key] = { node: chosen.node, input: chosen.input };
  }
  // The positive and the negative are not the same field.
  if (controls.negative && controls.prompt && controls.negative.node === controls.prompt.node && controls.negative.input === controls.prompt.input) {
    delete controls.negative;
    fields.negative.guess = -1;
  }
  // The LoRA chain goes after the model's loader (and its text encoder's, when the checkpoint has one in it).
  let loras = null;
  if (controls.model) {
    const loader = graph[controls.model.node];
    loras = { model: [controls.model.node, 0], clip: loader.class_type === 'CheckpointLoaderSimple' ? [controls.model.node, 1] : null };
  }
  const clipType = Object.values(graph).map((n) => n.class_type === 'CLIPLoader' && n.inputs.type).find(Boolean);
  const family = CLIP_TYPES[clipType] || '';
  const takesPictures = Object.values(graph).some((n) => n.class_type === 'LoadImage');
  const kind = takesPictures ? 'other' : 'generate';
  return { name: String(name || 'Loaded workflow'), family, label: Families.label(family), kind, graph, controls, loras, outputs, fields };
}

// The Bloom workflow file from a draft, with the controls John kept: { name, family, kind, source, graph, controls, loras, outputs }.
// kept: { key: index into fields[key].list, or -1 to leave it out }; for text_encoders, a list of indexes.
// A page's answer is only ever an index into the list it was shown, a name, a family Bloom knows and whether to have LoRA rows.
const MAX_NAME = 80;
function finish(draft, choices) {
  const c = choices && typeof choices === 'object' ? choices : {};
  const controls = {};
  const graph = JSON.parse(JSON.stringify(draft.graph));
  for (const [key, f] of Object.entries(draft.fields)) {
    const one = (i) => (Number.isInteger(i) && i >= 0 && i < f.list.length ? f.list[i] : null);
    const want = Object.prototype.hasOwnProperty.call(c, key) ? c[key]
      : key === 'text_encoders' ? (draft.controls.text_encoders || []).map((x) => f.list.findIndex((y) => y.node === x.node && y.input === x.input)) : f.guess;
    if (key === 'text_encoders') {
      const picked = [...new Set(Array.isArray(want) ? want : [])].map(one).filter(Boolean);
      if (picked.length) controls[key] = picked.map((p) => ({ node: p.node, input: p.input }));
    } else if (one(want)) {
      controls[key] = { node: one(want).node, input: one(want).input };
    }
  }
  // A field fed by a link gets a plain value, so that Bloom's box sets it.
  for (const [key, at] of Object.entries(controls)) {
    for (const one of Array.isArray(at) ? at : [at]) {
      if (isLink(graph[one.node].inputs[one.input])) graph[one.node].inputs[one.input] = key in PLAIN ? PLAIN[key] : '';
    }
  }
  const name = String(typeof c.name === 'string' ? c.name : draft.name).trim();
  if (!name) throw new Error('The workflow needs a name');
  if (name.length > MAX_NAME) throw new Error('The name can have at most ' + MAX_NAME + ' characters');
  const family = typeof c.family === 'string' ? c.family : draft.family;
  if (family && !Object.prototype.hasOwnProperty.call(Families.LABELS, family)) throw new Error('Bloom knows no family called ' + family);
  return {
    name, family, kind: draft.kind, source: { loaded: String(c.from || ''), when: String(c.when || '') },
    graph, controls, loras: c.loras === false ? null : draft.loras, outputs: draft.outputs,
  };
}

// What the page is shown of a draft, for the Load workflow box: each control's fields as text (a value fed by a link says so), the
// guess, the families to choose from, and what is missing.
// `foreign`: Workflow.foreign's nodes, which the page lists and asks about before it saves.
function shown(draft, lacking, foreign = []) {
  const short = (v) => (isLink(v) ? 'from another node' : String(JSON.stringify(v)).slice(0, 48));
  const fields = {};
  for (const [key, f] of Object.entries(draft.fields)) {
    const guessed = key === 'text_encoders'
      ? (draft.controls.text_encoders || []).map((x) => f.list.findIndex((y) => y.node === x.node && y.input === x.input))
      : f.guess;
    fields[key] = { list: f.list.map((c) => ({ title: c.title, input: c.input, value: short(c.value) })), guess: guessed };
  }
  return {
    name: draft.name, family: draft.family, kind: draft.kind, loras: !!draft.loras, fields,
    families: Object.entries(Families.LABELS).map(([id, label]) => ({ id, label })), missing: lacking || { nodes: [], values: [] },
    foreign: foreign.map(({ type, title, pack, output, online, missing }) => ({ type, title, pack, output, online, missing })),
  };
}

module.exports = { FIELDS, MAX_NAME, guess, finish, shown, distances };

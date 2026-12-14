// A Bloom workflow (docs/bloom-generate.md, "En Bloom-workflow"): a ComfyUI graph in its API form, plus what Bloom fills in. This
// file reads one and makes the graph a job sends to ComfyUI: the values set in the fields the workflow points at, a LoRA loader per
// row after the model (and the text encoder when the family has one there), and every picture out as a preview, so that nothing
// lands in ComfyUI's output folder (Bloom saves the pictures itself). No Electron; tested in node (tests/workflow.test.js).
//
// The file: { name, family (main/families.js: krea2, illustrious ...), kind, source, graph, controls, loras, outputs }
//   controls: { <key>: { node, input } } for the keys Bloom knows (KEYS); text_encoders is a list of them, one per loader's place.
//     The VAE may have builtin: [node, slot], the checkpoint's own VAE output; its value "" is that one (the loader at node is
//     taken out of the graph, and what took it takes the checkpoint's), a file's name a loader of its own (L12, design varv 7).
//   loras: { model: [node, slot], clip: [node, slot] or null }: the outputs the LoRA chain starts from; null: no LoRAs.
//   outputs: the ids of the nodes that give the pictures (SaveImage, PreviewImage, or a node pack's own with `images`).
//   own: the workflow's own controls, the fields Create shows beside Bloom's (main/own-controls.js); none: it has none.
'use strict';
const Families = require('./families.js');
const Derive = require('./derive.js');
const Own = require('./own-controls.js');
const LocalFiles = require('./local-files.js');
const Negative = require('./negative.js');
// A LoRA's weight has its bounds in one place, Bloom's form rules (ComfyUI's own: -100 to 100), so the page and this agree.
const WEIGHT = require('../editors/bloom/src/gen-form.js').NUMBERS.weight;

const KINDS = ['generate', 'refine', 'inpaint', 'edit', 'upscale', 'detail', 'other'];
// What a control is: text, a whole number, a number, or a file or name from a list. The seed is a whole number of 64 bits at most.
const KEYS = {
  prompt: 'text', negative: 'text', seed: 'seed', steps: 'int', cfg: 'number', sampler: 'choice', scheduler: 'choice',
  width: 'int', height: 'int', batch: 'int', denoise: 'number', model: 'choice', vae: 'choice', text_encoders: 'choices',
};
// Hires fix's second pass (main/derive.js hires): never in a workflow file, only in the graph a job makes.
const HIRES_KEYS = {
  hr_upscaler: 'choice', hr_width: 'int', hr_height: 'int', hr_denoise: 'number', hr_steps: 'int', hr_cfg: 'number',
  hr_sampler: 'choice', hr_scheduler: 'choice', hr_prompt: 'text', hr_negative: 'text',
};
// Edit's own graphs (main/derive.js background, detect, spot), never in a workflow file: the background removal model; the
// Detailer's finder (SAM 3), its words and how sure it must be; and a spot's clicks, on the thing and off it.
const EDIT_KEYS = {
  bg_model: 'choice', detect_model: 'choice', detect_words: 'text', detect_threshold: 'number', spot_plus: 'points', spot_minus: 'points',
};
const MAX_POINTS = 32; // clicks on one spot: far more than it takes
const kindOf = (key) => KEYS[key] || HIRES_KEYS[key] || EDIT_KEYS[key];
const MAX_SEED = 2 ** 53 - 1; // what a JSON number holds whole; ComfyUI takes up to 2^64 - 1
const MAX_SIDE = 8192;
const MAX_BATCH = 16;
const MAX_LORAS = 32;
const MAX_OVER = 4096; // the most steps a schedule takes (ComfyUI's Flux2Scheduler and BasicScheduler: 4096 and 10000)

// A name every object has ("constructor"): as a node's id, its type or the family it would find something in any table it is looked up
// in (main/derive.js, /object_info), so a file with one is refused here, where every workflow comes in.
const isBuiltIn = (v) => v in {};
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_:.-]{1,64}$/.test(v) && !isBuiltIn(v);
const isLink = (v) => Array.isArray(v) && v.length === 2 && isId(String(v[0])) && Number.isInteger(v[1]) && v[1] >= 0;
// A link to a name every object has, which isLink says no to and which would then pass for a value.
const isBuiltInLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && isBuiltIn(v[0]) && Number.isInteger(v[1]);
const field = (v) => v && typeof v === 'object' && isId(String(v.node)) && typeof v.input === 'string';

// The workflow in `text` (a file's), checked, or an error saying what is wrong with it.
function read(text, from = 'the workflow') {
  let w;
  try {
    w = JSON.parse(text);
  } catch (err) {
    throw new Error(from + ' is not JSON: ' + err.message);
  }
  const bad = (what) => { throw new Error(from + ': ' + what); };
  if (!w || typeof w !== 'object') bad('not a workflow');
  if (typeof w.name !== 'string' || !w.name.trim()) bad('it has no name');
  if (!KINDS.includes(w.kind)) bad('its kind is not one of ' + KINDS.join(', '));
  if (!w.graph || typeof w.graph !== 'object' || !Object.keys(w.graph).length) bad('it has no graph');
  for (const [id, node] of Object.entries(w.graph)) {
    if (!isId(id) || !node || typeof node.class_type !== 'string' || isBuiltIn(node.class_type) || !node.inputs || typeof node.inputs !== 'object') bad('node ' + id + ' is not a node in the API form');
    if (Object.values(node.inputs).some(isBuiltInLink)) bad('node ' + id + ' takes something from a node that is not there');
  }
  const has = (f) => Object.prototype.hasOwnProperty.call(w.graph, String(f.node)) && Object.prototype.hasOwnProperty.call(w.graph[f.node].inputs, f.input);
  const controls = {};
  // Only what Bloom knows of a control is kept: a file can say more, and it would go along to the page and into the saved picture.
  const kept = (f) => ({ node: String(f.node), input: f.input, ...(f.builtin === undefined ? {} : { builtin: f.builtin }) });
  for (const [key, f] of Object.entries(w.controls || {})) {
    if (!Object.hasOwn(KEYS, key)) bad('it has a control Bloom does not know: ' + key);
    const many = KEYS[key] === 'choices', fields = many ? f : [f];
    if (!Array.isArray(fields) || !fields.every((one) => field(one) && has(one))) bad('its control ' + key + ' points at no field in the graph');
    if (f.builtin !== undefined) {
      if (key !== 'vae') bad(key + ' cannot be in the checkpoint');
      if (!isLink(f.builtin) || !w.graph[f.builtin[0]]) bad('vae: its place in the checkpoint is not a node\'s output');
    }
    controls[key] = many ? f.map(kept) : kept(f);
  }
  if (w.loras) {
    if (!isLink(w.loras.model) || !w.graph[w.loras.model[0]]) bad('its LoRA place is not a node\'s output');
    if (w.loras.clip && (!isLink(w.loras.clip) || !w.graph[w.loras.clip[0]])) bad('its LoRA place for the text encoder is not a node\'s output');
  }
  if (!Array.isArray(w.outputs) || !w.outputs.length || !w.outputs.every((id) => Object.hasOwn(w.graph, String(id)))) bad('it says no node gives the pictures');
  const negative = controls.negative ? null : Negative.open(w.graph);
  if (negative) controls.negative = negative;
  const own = Own.read(w.own, w.graph, bad), family = String(w.family || '');
  if (isBuiltIn(family)) bad('its family is not a name for one');
  return {
    name: w.name.trim(), family, kind: w.kind, source: w.source || {}, graph: w.graph,
    controls, loras: w.loras || null, outputs: w.outputs.map(String), own,
  };
}

// A whole number in [lo, hi], or the error for `what`.
function whole(v, lo, hi, what) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(what + ' must be a whole number from ' + lo + ' to ' + hi);
  return n;
}
function number(v, lo, hi, what) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(what + ' must be a number from ' + lo + ' to ' + hi);
  return n;
}

// Clicks on a picture, [{ x, y }] in its pixels, at least `least` of them: as SAM3_Detect takes them, JSON text of exactly that and
// nothing else, so that what a page sends is only numbers.
function points(v, least) {
  if (!Array.isArray(v) || v.length < least || v.length > MAX_POINTS) throw new Error('A spot takes from ' + least + ' to ' + MAX_POINTS + ' clicks');
  // Numbers only: Number() makes null, '' and true whole numbers.
  const at = (p, axis) => whole(p && typeof p[axis] === 'number' ? p[axis] : NaN, 0, MAX_SIDE, 'A click\'s ' + axis);
  return JSON.stringify(v.map((p) => ({ x: at(p, 'x'), y: at(p, 'y') })));
}

// A new seed for -1 (as Forge: "-1 is a new one each time"). `random` gives a number in [0, 1).
const newSeed = (random = Math.random) => Math.floor(random() * 2 ** 32);

// The value `v` for the control `key`, checked: `lists` has the names ComfyUI offers for a choice (null: not checked here).
function valueFor(key, v, list) {
  const hr = key.startsWith('hr_') ? 'Hires ' : '';
  switch (kindOf(key)) {
    case 'text': if (typeof v !== 'string') throw new Error(key + ' must be text'); return v;
    case 'seed': return whole(v, 0, MAX_SEED, 'The seed');
    case 'number':
      if (key === 'detect_threshold') return number(v, 0, 1, 'Confidence');
      return /cfg$/.test(key) ? number(v, 0, 100, hr + 'CFG') : number(v, 0, 1, hr + 'Denoise');
    case 'int':
      if (/steps$/.test(key)) return whole(v, 1, 1000, hr + 'Steps');
      if (key === 'batch') return whole(v, 1, MAX_BATCH, 'Batch');
      return whole(v, 16, MAX_SIDE, (hr ? 'The hires ' : 'The ') + (/width$/.test(key) ? 'width' : 'height'));
    case 'choice':
      if (typeof v !== 'string' || (list && !list.includes(v))) throw new Error('ComfyUI has no ' + key + ' called ' + v);
      return v;
    case 'points': return points(v, key === 'spot_plus' ? 1 : 0);
    default: throw new Error('Bloom does not know ' + key);
  }
}

// Made from somebody else's file (main/guess.js finish), not one that comes with Kajiba. Those need the files they name: MOSS edit
// without its LoRA changes nothing, so its run is refused instead.
const isLoaded = (workflow) => typeof workflow.source.loaded === 'string';

// The graph for a job. job: { values: { <key>: value }, loras: [{ name, weight }], own: { <id>: value }, pictures: { <id>: the uploaded
// picture } } (main/own-controls.js fill). lists: { <key>: [names] } for choices and loras, and own: { <id>: [names] }, from ComfyUI's
// /object_info (names it does not have are refused, so that a page can only pick what is there); allLoras: every LoRA ComfyUI has,
// when a loaded workflow's own LoRAs that are not among them are left out. The workflow is never changed.
function build(workflow, job, lists = {}) {
  const graph = JSON.parse(JSON.stringify(workflow.graph));
  const values = (job && job.values) || {};
  for (const [key, v] of Object.entries(values)) {
    const at = workflow.controls[key];
    if (!at) continue; // the workflow has no such field: Bloom shows no control for it, and an old value is let go
    if (key === 'text_encoders') {
      if (!Array.isArray(v) || v.length !== at.length) throw new Error('This workflow has ' + at.length + ' text encoder' + (at.length === 1 ? '' : 's'));
      at.forEach((f, i) => {
        if (typeof v[i] !== 'string' || (lists.text_encoders && !lists.text_encoders.includes(v[i]))) throw new Error('ComfyUI has no text encoder called ' + v[i]);
        graph[f.node].inputs[f.input] = v[i];
      });
      continue;
    }
    if (at.builtin && v === '') continue; // the checkpoint's own, below
    // One value in several fields (the seed of Hires fix's two passes, main/derive.js).
    const value = valueFor(key, v, lists[key] || null);
    // A field with a scale takes the value times it (the latent's size for Hires fix's LatentUpscale).
    for (const f of Array.isArray(at) ? at : [at]) graph[f.node].inputs[f.input] = f.scale ? Math.round(value * f.scale) : value;
  }
  // A field with `over` (main/derive.js: a schedule whose low part SplitSigmasDenoise takes) holds the steps taken over that control's
  // denoise, as ComfyUI's KSampler reckons them (nodes.py common_ksampler: int(steps / denoise)), so that Steps is the steps taken.
  for (const at of Object.values(workflow.controls)) {
    if (!at.over) continue;
    const by = workflow.controls[at.over], d = by ? Number(graph[by.node].inputs[by.input]) : 1;
    if (d > 0 && d < 1) graph[at.node].inputs[at.input] = Math.min(MAX_OVER, Math.floor(Number(graph[at.node].inputs[at.input]) / d));
  }
  if (workflow.own && job) Own.fill(graph, workflow.own, job.own, job.pictures, lists.own);
  if (lists.allLoras && isLoaded(workflow)) LocalFiles.leaveOut(graph, lists.allLoras);
  for (const at of Object.values(workflow.controls)) if (at.builtin && graph[at.node].inputs[at.input] === '') useBuiltin(graph, at);
  chainLoras(graph, workflow.loras, (job && job.loras) || [], lists.loras || null);
  for (const id of workflow.outputs) {
    const node = graph[id];
    graph[id] = { class_type: 'PreviewImage', inputs: { images: node.inputs.images } };
  }
  return graph;
}

// The checkpoint's own file for a control with builtin: its loader out of the graph, and what took the loader takes the checkpoint's.
function useBuiltin(graph, at) {
  const from = String(at.node);
  delete graph[from];
  for (const node of Object.values(graph)) {
    for (const [input, v] of Object.entries(node.inputs)) if (isLink(v) && String(v[0]) === from) node.inputs[input] = at.builtin.slice();
  }
}

// What the checkpoint holds that has no loader of its own: the text encoders, when the model's loader gives them (a checkpoint)
// and the workflow has no place for them, and a VAE with builtin. The page shows them as "In the checkpoint".
const CHECKPOINTS = ['CheckpointLoaderSimple', 'CheckpointLoader'];
function builtinOf(workflow) {
  const c = workflow.controls, out = [];
  if (c.model && !c.text_encoders && CHECKPOINTS.includes(workflow.graph[c.model.node].class_type)) out.push('text_encoders');
  if (c.vae && c.vae.builtin) out.push('vae');
  return out;
}

// A LoRA loader per row after the model's output (and the text encoder's, when the workflow has a place there), the rows in order;
// every input that took those outputs takes the last loader's instead. A row off (weight 0) is left out: it would do nothing.
function chainLoras(graph, place, rows, names) {
  const on = rows.filter((r) => Number(r.weight) !== 0);
  if (!on.length) return;
  if (!place) throw new Error('This workflow has no place for LoRAs');
  if (on.length > MAX_LORAS) throw new Error('At most ' + MAX_LORAS + ' LoRAs');
  const same = (a, b) => Array.isArray(a) && String(a[0]) === String(b[0]) && a[1] === b[1];
  const users = [];
  for (const node of Object.values(graph)) {
    for (const [input, v] of Object.entries(node.inputs)) {
      if (same(v, place.model)) users.push([node, input, 'model']);
      else if (place.clip && same(v, place.clip)) users.push([node, input, 'clip']);
    }
  }
  let model = place.model, clip = place.clip;
  on.forEach((row, i) => {
    if (typeof row.name !== 'string' || (names && !names.includes(row.name))) throw new Error('ComfyUI has no LoRA called ' + row.name);
    const weight = number(row.weight, WEIGHT.min, WEIGHT.max, 'A LoRA\'s weight');
    const id = 'kajiba_lora_' + (i + 1);
    graph[id] = clip
      ? { class_type: 'LoraLoader', inputs: { model, clip, lora_name: row.name, strength_model: weight, strength_clip: weight } }
      : { class_type: 'LoraLoaderModelOnly', inputs: { model, lora_name: row.name, strength_model: weight } };
    model = [id, 0];
    if (clip) clip = [id, 1];
  });
  for (const [node, input, which] of users) node.inputs[input] = which === 'model' ? model : clip;
}

// What a page is told about a workflow: its name, family (and the family's name to show) and kind, and each control with the value the workflow has in it.
function describe(workflow) {
  const values = {};
  for (const [key, at] of Object.entries(workflow.controls)) {
    values[key] = Array.isArray(at) ? at.map((f) => workflow.graph[f.node].inputs[f.input]) : workflow.graph[at.node].inputs[at.input];
  }
  return {
    name: workflow.name, family: workflow.family, label: Families.label(workflow.family), kind: workflow.kind, values, loras: !!workflow.loras, builtin: builtinOf(workflow),
    // Why Edit's Refine and Inpaint cannot be made from it (main/derive.js), or null: they can.
    refine: workflow.kind === 'generate' ? Derive.why(workflow) : 'Refine is made from a workflow that generates; ' + workflow.name + ' is ' + workflow.kind,
    // How many references (image 1 and on) it takes, with Create and with Refine (main/derive.js references); 0 for none.
    references: workflow.kind === 'generate' ? Derive.takesReferences(workflow) : 0,
    // Whether it can make nothing without one (MOSS Image: edit): then Create does not list it, and From pictures does.
    needsPicture: workflow.kind === 'generate' && Derive.needsReferences(workflow),
    // Whether it takes a ControlNet (main/derive.js takesControl): the SDXL families'.
    control: workflow.kind === 'generate' && Derive.takesControl(workflow),
    // The controls of the workflow's own, in a column of Create's.
    own: Own.describe(workflow.own || [], workflow.graph),
  };
}

// The workflows in these folders, by name: the ones that come with Kajiba first, then the user's (Load workflow). A file that
// does not read is left out and named in `broken`, so that one bad file does not take the others with it. files: each one's path.
function readFolders(dirs, fs = require('fs'), path = require('path')) {
  const all = new Map(), files = new Map(), broken = [];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')); } catch { continue; }
    for (const f of names.sort()) {
      try {
        const w = read(fs.readFileSync(path.join(dir, f), 'utf8'), f);
        // The first of a name is the one listed; another with it is named, so its file is not left out without a word (codecheck 2026-12-09).
        if (all.has(w.name)) broken.push(f + ': there is a workflow called ' + w.name + ' already');
        else {
          all.set(w.name, w);
          files.set(w.name, path.join(dir, f));
        }
      } catch (err) {
        broken.push(String(err.message));
      }
    }
  }
  return { all, files, broken };
}

// The names ComfyUI offers for a node's input, from its /object_info (both ways it writes a list), or null: not a list.
function optionsOf(info, cls, input) {
  const spec = info[cls] && info[cls].input && ((info[cls].input.required || {})[input] || (info[cls].input.optional || {})[input]);
  if (!spec) return null;
  if (Array.isArray(spec[0])) return spec[0];
  if (spec[0] === 'COMBO' && spec[1] && Array.isArray(spec[1].options)) return spec[1].options;
  return null;
}

// What ComfyUI has not got that the graph needs: node types (a node pack not installed) and values its lists do not have (a model,
// a VAE or a LoRA not on this computer), each as "value (node title)". The workflow is saved all the same, to work once they are there.
// `uploaded`: the names of the pictures the job uploaded for Refine and Inpaint (main/derive.js, "name [temp]"), which are in
// ComfyUI's temp folder and so in no list. Only those are let through: any other "[temp]" value, from a workflow file, is said.
function missing(info, graph, uploaded = []) {
  const nodes = new Set(), values = new Set();
  for (const node of Object.values(graph)) {
    if (!info[node.class_type]) {
      nodes.add(node.class_type);
      continue;
    }
    for (const [input, v] of Object.entries(node.inputs)) {
      if (typeof v !== 'string' || uploaded.includes(v)) continue;
      const options = optionsOf(info, node.class_type, input);
      if (options && !options.includes(v)) values.add((v || 'a file') + ' (' + String((node._meta && node._meta.title) || node.class_type) + ')');
    }
  }
  return { nodes: [...nodes], values: [...values] };
}

// The node types a workflow needs, for the check against ComfyUI's /object_info.
const nodeTypes = (workflow) => [...new Set(Object.values(workflow.graph).map((n) => n.class_type).concat(workflow.loras ? ['LoraLoader', 'LoraLoaderModelOnly'] : []))];

// The nodes of a loaded graph that do more than ComfyUI's own picture making, which Load workflow shows and asks about before it
// saves (codecheck 2026-12-09, security 1; John: "Ja, visa och fråga"): a node from a pack John installed (ComfyUI's python_module
// custom_nodes.<pack>; its own are nodes and comfy_extras.*), a node that writes or sends something of its own (an output node that
// is not one of the workflow's pictures, `outputs`), ComfyUI's API nodes (comfy_api_nodes.*, which call paid services online), and a
// node ComfyUI has not got, which is a pack's once it is installed. Each runs as code on this computer every time the workflow
// generates (ComfyUI's server.py and nodes.py: python_module is the folder the node was loaded from). Returns
// [{ id, type, title, pack, output, online, missing }].
function foreign(info, graph, outputs = []) {
  const out = [];
  for (const [id, node] of Object.entries(graph)) {
    const own = info[node.class_type];
    const module = own ? String(own.python_module || '') : '';
    const pack = module.startsWith('custom_nodes.') ? module.slice('custom_nodes.'.length).split('.')[0] : '';
    const online = module === 'comfy_api_nodes' || module.startsWith('comfy_api_nodes.');
    const output = !!(own && own.output_node) && !outputs.includes(id);
    if (!own || pack || online || output) {
      out.push({ id, type: node.class_type, title: String((node._meta && node._meta.title) || node.class_type), pack, output, online, missing: !own });
    }
  }
  return out;
}

module.exports = { KINDS, KEYS, HIRES_KEYS, kindOf, MAX_SEED, MAX_SIDE, MAX_BATCH, read, build, isLoaded, valueFor, newSeed, nodeTypes, optionsOf, missing, foreign, describe, readFolders };

// Bloom's queue (docs/bloom-generate.md, "Arkitekturen"): a page asks for a workflow by name with values and LoRA rows, never a
// graph; the main process makes the graph (main/workflow.js), sends it to ComfyUI one at a time (at most one waiting there, so that
// Cancel and the order stay cheap), hears its progress and preview pictures on the websocket, fetches each picture, saves it
// (main/output.js) and hands it to the page as text (a data URL). Count is runs in a row, the seed going on by Batch after each, as
// in Forge. Each run's prompt is made before it is sent (editors/bloom/src/prompt.js: styles, LoRA tags and trigger words, wildcards by the
// run's seed, embeddings), from Bloom's library (main/library.js) and what ComfyUI says about its folders. No Electron; tested in node with a stand-in ComfyUI (tests/runner.test.js).
'use strict';
const path = require('path');
const crypto = require('crypto');
const Comfy = require('./comfy.js');
const Workflow = require('./workflow.js');
const Derive = require('./derive.js');
const Output = require('./output.js');
const Prompt = require('../editors/bloom/src/prompt.js');
const Library = require('./library.js');
const Own = require('./own-controls.js');
const LocalFiles = require('./local-files.js');
const Png = require('./png.js');
const Wan = require('./wan.js');

const MAX_COUNT = 100;
// A LoRA row from the page as the job keeps it: its chosen trigger words bounded here too, not only by the page's form, since they
// go into every saved picture's text (security review 2026-12-11, S3).
const rowOf = Prompt.cleanRow;
// Create's pictures wait in memory for the Detailer, which works once Create's job is out of the way: a long Create stands back when
// this many bytes of them wait, until they are saved. Not after each picture: ComfyUI loads a model anew at each turn.
const MOST_HELD = 256 * 1024 * 1024;
const PREVIEW = 1; // ComfyUI's binary event for a preview picture: 4 bytes event, 4 bytes kind (1 JPEG, 2 PNG), the picture

// The names ComfyUI offers for each choice the workflow has, from /object_info: { model: [...], vae: [...], loras: [...] ... }.
// isFinder(name): whether a checkpoint is the Detailer's (SAM 3), by its file (main/library.js isFinder), else by its name.
function listsFor(info, workflow, isFinder = Library.namedFinder) {
  const options = (cls, input) => Workflow.optionsOf(info, cls, input);
  const at = (f) => options(workflow.graph[f.node].class_type, f.input);
  const lists = {};
  for (const [key, f] of Object.entries(workflow.controls)) {
    const kind = Workflow.kindOf(key);
    // A finder (SAM 3) is a checkpoint too: the Detailer's, never a model to make pictures with.
    if (kind === 'choice') lists[key] = key === 'detect_model' ? (at(f) || []).filter(isFinder) : key === 'model' && at(f) ? at(f).filter((n) => !isFinder(n)) : at(f);
    if (kind === 'choices') lists.text_encoders = f.length ? at(f[0]) : [];
  }
  if (workflow.loras) lists.loras = options(workflow.loras.clip ? 'LoraLoader' : 'LoraLoaderModelOnly', 'lora_name');
  // The workflow's own lists, by the control's id.
  const choices = (workflow.own || []).filter((c) => c.type === 'choice');
  if (choices.length) lists.own = Object.fromEntries(choices.map((c) => [Own.idOf(c), at(c.at[0])]));
  return lists;
}
// Every LoRA ComfyUI has, or null: it does not say.
const lorasOf = (info) => Workflow.optionsOf(info, 'LoraLoader', 'lora_name') || Workflow.optionsOf(info, 'LoraLoaderModelOnly', 'lora_name');
// The LoRAs in a loaded workflow's own graph that are not on this computer, which each run leaves out.
const leftOut = (info, workflow) => (lorasOf(info) && Workflow.isLoaded(workflow) ? LocalFiles.leaveOut(JSON.parse(JSON.stringify(workflow.graph)), lorasOf(info)) : []);

// The node types the workflow needs that ComfyUI has not got (a node pack that is not installed).
const missingNodes = (info, workflow) => Workflow.nodeTypes(workflow).filter((t) => !info[t]);

// Hires fix as a page asks for it: { upscaler: 'latent' or 'model', prompt, negative (whether the second pass has its own) }.
function hiresOf(h) {
  if (!h || typeof h !== 'object') throw new Error('Hires fix must say its upscaler');
  return { upscaler: h.upscaler, prompt: h.prompt === true, negative: h.negative === true };
}

// The seeds of a run of `count` with `batch` pictures each: the first is `seed` (a new one for -1), each run going on by batch.
function seedsFor(seed, count, batch, random) {
  const first = Number(seed) === -1 ? Workflow.newSeed(random) : Workflow.valueFor('seed', seed);
  return Array.from({ length: count }, (_, i) => first + i * batch);
}

// ControlNet's units from the page (main/derive.js control), a list, each checked: { place (which of Forge's units it is,
// 0 to 2; its own turn in the list when not said), image (a PNG data URL, read by the caller), model, type,
// module (none or canny), strength 0 to 2, start and end 0 to 1 with start before end, low and high (Canny's, 0.01 to 0.99) }.
// What ComfyUI has (the model, the type) it says itself, as for any value (missing in main/workflow.js).
function controlsOf(units, workflow) {
  if (!Array.isArray(units) || !units.length) throw new Error('ControlNet must be a list of its pictures');
  if (!Derive.takesControl(workflow)) throw new Error(workflow.name + ' takes no ControlNet');
  if (units.length > Derive.MAX_CONTROLS) throw new Error('ControlNet takes at most ' + Derive.MAX_CONTROLS + ' pictures');
  const out = Array.from(units, (c, i) => ({ place: c && c.place !== undefined ? c.place : i, ...controlOf(c) }));
  const places = out.map((c) => c.place);
  if (places.some((n) => !Number.isInteger(n) || n < 0 || n >= Derive.MAX_CONTROLS) || new Set(places).size < places.length) throw new Error('Each ControlNet picture needs a place of its own, 0 to ' + (Derive.MAX_CONTROLS - 1));
  return out;
}
function controlOf(c) {
  if (!c || typeof c !== 'object') throw new Error('ControlNet must say its model and picture');
  if (typeof c.model !== 'string' || !c.model) throw new Error('ControlNet needs a model');
  const module = c.module === undefined ? 'none' : c.module;
  if (!Derive.CONTROL_MODULES.includes(module)) throw new Error('ControlNet\'s preprocessor is none, canny or depth, not ' + String(module));
  const type = c.type === undefined ? 'auto' : c.type;
  if (typeof type !== 'string' || !type) throw new Error('ControlNet\'s type must be a name');
  const num = (key, label, min, max, fallback) => {
    const v = c[key] === undefined ? fallback : Number(c[key]);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(label + ' must be a number from ' + min + ' to ' + max);
    return v;
  };
  const out = { model: c.model, type, module, strength: num('strength', 'ControlNet\'s Weight', 0, 2, 1), start: num('start', 'ControlNet\'s Start', 0, 1, 0), end: num('end', 'ControlNet\'s End', 0, 1, 1) };
  if (out.start >= out.end) throw new Error('ControlNet\'s Start must be before its End');
  if (module === 'canny') {
    out.low = num('low', 'Canny\'s low threshold', 0.01, 0.99, 0.4);
    out.high = num('high', 'Canny\'s high threshold', 0.01, 0.99, 0.8);
    if (out.low >= out.high) throw new Error('Canny\'s low threshold must be under its high');
  }
  return out;
}

// A picture from the page for Refine and Inpaint: a PNG as a data URL (a file goes to and from the page as text), checked to be a
// PNG of a size ComfyUI takes, as its bytes. `what` names it in the error.
const MAX_PICTURE = 256 * 1024 * 1024;
// A reference or a control picture: the page sends them at most 2 MP (src/ref-form.js), well under this. Four of them or three
// control pictures go with one job, so that a job cannot make this process hold gigabytes (security review of stage 5).
const MAX_HELD = 32 * 1024 * 1024;
function pngIn(url, what, most = MAX_PICTURE) {
  const head = 'data:image/png;base64,';
  if (typeof url !== 'string' || !url.startsWith(head)) throw new Error(what + ' must be a PNG');
  if (url.length > (most / 3) * 4 + head.length) throw new Error(what + ' is larger than ' + most / 1024 / 1024 + ' MB');
  const png = Buffer.from(url.slice(head.length), 'base64');
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 || png.toString('latin1', 12, 16) !== 'IHDR') throw new Error(what + ' is not a PNG');
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (w < 16 || h < 16 || w > Workflow.MAX_SIDE || h > Workflow.MAX_SIDE) throw new Error(what + ' must be from 16 to ' + Workflow.MAX_SIDE + ' pixels on each side');
  return png;
}

// The values a page sent for the workflow's own controls, checked, and no others: they go into the picture's record.
function ownValues(workflow, sent) {
  const out = {};
  for (const c of workflow.own || []) {
    const id = Own.idOf(c);
    if (c.type !== 'picture' && sent && Object.hasOwn(sent, id)) out[id] = Own.valueFor(c, sent[id]);
  }
  return out;
}

// An error with more for the error log than the page shows (ComfyUI's traceback, its node_errors).
function failure(message, detail) {
  const err = new Error(message);
  err.detail = detail;
  return err;
}

// options: port, root() (the folder the day folders go in when a job is given none, run's `folderOf`), workflow(name) (the read workflow, or an error), send(event), random,
// library (main/library.js: styles(), wildcard(name); none: no styles or wildcards), log(text) (ComfyUI's error log, main/log.js:
// a job that ended in an error, with the workflow, the run and what ComfyUI said), clip(frames, { fps, text }) (Cut's Create: PNGs
// as one MP4's bytes, main/ffmpeg.js; none: no FFmpeg, so no clips), made(file) (told of each clip saved).
function create(options) {
  const port = options.port || Comfy.PORT;
  const clientId = 'kajiba-' + Math.random().toString(36).slice(2, 10);
  // The pictures saved since Kajiba started: only these may be shown in File Explorer (comfy:reveal), so a page cannot open
  // another path there.
  const savedFiles = new Set();
  // Create's pictures that go through the Detailer before they are saved: { png, record, seed, version, owner, folder, job (its id),
  // tried (the page has tried to save it) } by number (keep).
  const holding = new Map();
  const mostHeld = Math.max(1, options.mostHeld || MOST_HELD); // at least one picture, or a job would stand back with nothing to wake it
  // The jobs that stand back while the Detailer works on what they made (MOST_HELD), until resume.
  const resting = new Set();
  // The bytes a job's pictures take that the page has yet to save. One whose save failed (a full disk) is not waited for.
  const heldBytes = (job) => [...holding.values()].reduce((sum, h) => sum + (h.job === job.id && !h.tried ? h.png.length : 0), 0);
  function resume() {
    for (const job of resting) {
      if (heldBytes(job)) continue;
      resting.delete(job);
      queue.unshift(job);
    }
    work();
  }
  let nextHeld = 1;
  const saved = (file) => typeof file === 'string' && savedFiles.has(path.resolve(file));
  const queue = [];
  let socket = null, info = null, folders = null, current = null, nextId = 1;
  // The names of the pictures in this ComfyUI's temp folder. A name says what is in it (jobWorkflow), so one that is there is not sent
  // again: each click on a spot sent the whole picture, and a part of the Detailer every reference. ComfyUI empties temp when it
  // starts; its websocket closes then, and a new one forgets the names (connect).
  const uploaded = new Set();
  // The names go into the saved picture's own text (ComfyUI writes the whole graph there), so they say nothing about the pictures sent:
  // a bare fingerprint would tie two shared pictures made from one private reference together (security review 2026-12-13).
  const nameKey = crypto.randomBytes(32);
  const library = options.library || { styles: () => [], wildcard: () => null };

  // Every event goes with the job's owner (the page that asked), which the runner only carries, and says the job's kind, so that
  // Generate and Refine on one page each hear their own (a job's first events come before the page knows its id).
  const emit = (job, type, data = {}) => options.send({ id: job.id, kind: job.workflow.kind, type, ...data }, job.owner);

  async function objectInfo() {
    if (!info) info = await Comfy.request(port, 'GET', '/object_info', undefined, 60000);
    return info;
  }

  // ComfyUI's folders (where its LoRAs are, for their info files) and its embeddings' names, asked once like /object_info.
  async function comfyFolders() {
    if (!folders) {
      const [paths, embeddings] = await Promise.all([
        Comfy.request(port, 'GET', '/internal/folder_paths').catch(() => ({})),
        Comfy.request(port, 'GET', '/embeddings').catch(() => []),
      ]);
      const dirs = (key) => (Array.isArray(paths[key]) ? paths[key].map(String) : []);
      // A workflow's model is a checkpoint or a diffusion model (unet, and the GGUF loader's own folder names).
      const models = Object.keys(paths).filter((key) => /^(checkpoints|diffusion_models|unet)/.test(key)).flatMap(dirs);
      // Asked of each name once for these folders: every workflow's list goes through the same names.
      const finders = new Map();
      const isFinder = (name) => {
        if (!finders.has(name)) finders.set(name, Library.isFinder(models, name));
        return finders.get(name);
      };
      folders = { loras: dirs('loras'), models, isFinder, embeddings: Array.isArray(embeddings) ? embeddings.map(String) : [] };
    }
    return folders;
  }

  // What a job's prompts are made with (main/prompt.js compose's ctx).
  async function promptContext(job) {
    const f = await comfyFolders();
    const words = new Map();
    return {
      styles: library.styles(), loraFiles: job.lists.loras || [], embeddings: f.embeddings, wildcard: (name) => library.wildcard(name),
      words: (name) => {
        if (!words.has(name)) words.set(name, Library.loraInfo(f.loras, name));
        return words.get(name);
      },
    };
  }

  // The one websocket, opened on the first job and kept: ComfyUI sends progress and previews only to the client that asked.
  function connect() {
    if (socket && socket.readyState <= 1) return Promise.resolve(socket);
    uploaded.clear(); // the old one closed: perhaps ComfyUI started anew
    return new Promise((resolve, reject) => {
      const ws = new WebSocket('ws://' + Comfy.HOST + ':' + port + '/ws?clientId=' + clientId);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => { socket = ws; resolve(ws); };
      ws.onerror = () => reject(new Error('Bloom could not reach ComfyUI\'s websocket on port ' + port));
      ws.onclose = () => {
        if (socket === ws) socket = null;
        if (current && current.waiting) current.waiting.fail(new Error('ComfyUI closed the connection'));
      };
      ws.onmessage = (ev) => heard(ev.data);
    });
  }

  // What ComfyUI says while the current prompt runs.
  function heard(data) {
    const job = current;
    if (!job || !job.waiting) return;
    if (typeof data !== 'string') {
      const bytes = Buffer.from(data);
      if (bytes.length > 8 && bytes.readUInt32BE(0) === PREVIEW) {
        const kind = bytes.readUInt32BE(4) === 2 ? 'image/png' : 'image/jpeg';
        emit(job, 'preview', { picture: 'data:' + kind + ';base64,' + bytes.subarray(8).toString('base64') });
      }
      return;
    }
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    const d = msg.data || {};
    if (d.prompt_id && d.prompt_id !== job.promptId) {
      // Before ComfyUI's answer to /prompt names the prompt (a prompt it has all of cached can run first), its words are kept and
      // heard once it is named; afterwards another prompt's are not this job's (codecheck 2026-12-09).
      if (job.early) job.early.push(data);
      return;
    }
    if (msg.type === 'progress' && job.workflow.passes) {
      // A clip's two samplers count as one; a node that is neither (the VAE) says nothing of the steps.
      const at = Wan.stepOf(job.workflow, d);
      if (at) emit(job, 'progress', { ...at, run: job.run, runs: job.seeds.length });
    } else if (msg.type === 'progress') emit(job, 'progress', { value: d.value, max: d.max, run: job.run, runs: job.seeds.length });
    else if (msg.type === 'executed' && job.workflow.outputs.includes(String(d.node))) job.pictures.push(...((d.output && d.output.images) || []));
    else if (msg.type === 'execution_error') {
      const node = 'Node ' + d.node_id + (d.node_type ? ' (' + d.node_type + ')' : '') + (d.exception_type ? ', ' + d.exception_type : '');
      const trace = Array.isArray(d.traceback) ? d.traceback.join('') : '';
      job.waiting.fail(failure(d.exception_message ? 'ComfyUI: ' + String(d.exception_message).trim() : 'ComfyUI stopped with an error', node + (trace ? ':\n' + trace : '')));
    }
    else if (msg.type === 'execution_interrupted') job.waiting.done('interrupted');
    else if (msg.type === 'execution_success' || (msg.type === 'executing' && d.node === null && d.prompt_id === job.promptId)) job.waiting.done('ok');
  }

  async function fetchPicture(p) {
    const route = '/view?filename=' + encodeURIComponent(p.filename) + '&subfolder=' + encodeURIComponent(p.subfolder || '') + '&type=' + encodeURIComponent(p.type || 'temp');
    const res = await fetch('http://' + Comfy.HOST + ':' + port + route);
    if (!res.ok) throw new Error('ComfyUI did not give the picture ' + p.filename);
    return Buffer.from(await res.arrayBuffer());
  }

  // One prompt of the job: sent, waited for, its pictures saved and handed on.
  // A clip's words go to Wan as they are written: {a|b}, __names__ and <lora:...> are Bloom's, and Cut says nothing of them.
  const composed = (job, seed) => (job.workflow.kind === 'video' ? { prompt: job.values.prompt, negative: '', loras: [] } : Prompt.compose(job, seed, job.context));

  async function runOnce(job, seed) {
    const made = composed(job, seed);
    const values = { ...job.values, prompt: made.prompt, negative: made.negative, seed };
    const graph = Workflow.build(job.workflow, { values, loras: made.loras, own: job.own, pictures: job.ownPictures }, job.lists);
    job.pictures = [];
    const finished = new Promise((done, fail) => { job.waiting = { done, fail }; });
    job.promptId = null; // not the run before's
    job.early = [];
    let sent;
    try {
      sent = await Comfy.request(port, 'POST', '/prompt', { prompt: graph, client_id: clientId, extra_data: { preview_method: 'auto' } });
    } finally {
      job.promptId = sent ? sent.prompt_id : null;
    }
    const early = job.early;
    job.early = null;
    // ComfyUI runs what it can of a prompt and says what it refused in node_errors: a refused picture node means no picture.
    const refused = Object.values((sent && sent.node_errors) || {}).flatMap((e) => (e.errors || []).map((x) => String(x.details || x.message || '')));
    if (refused.length) {
      job.waiting = null;
      await interrupt(job);
      throw failure('ComfyUI refused the workflow: ' + refused.join('; '), 'What ComfyUI said:\n' + JSON.stringify(sent.node_errors, null, 2));
    }
    for (const data of early) heard(data);
    if (job.cancelled) await interrupt(job);
    const how = await finished;
    job.waiting = null;
    // Interrupted: nothing to keep. A Cancel that came too late (ComfyUI finished all the same) keeps what was made, and the job
    // loop stops the runs after it (codecheck 2026-12-09: the pictures were thrown away).
    if (how === 'interrupted') return false;
    if (!job.pictures.length) throw new Error('ComfyUI made no picture: the workflow\'s picture nodes did not run');
    const version = options.version ? options.version() : '';
    if (job.workflow.kind === 'video') {
      await keepClip(job, seed, made.prompt, version);
      return true;
    }
    const batch = job.values.batch || 1;
    for (const [i, p] of job.pictures.entries()) {
      const png = await fetchPicture(p);
      const own = seed + Math.min(i, batch - 1);
      const record = { workflow: job.workflow.name, values: { ...job.values, prompt: made.prompt, negative: made.negative }, loras: made.loras, template: { prompt: job.values.prompt || '', negative: job.values.negative || '', styles: job.styles, loras: job.loras }, ...(job.control ? { control: job.control } : {}), ...(Object.keys(job.own).length ? { own: job.own } : {}) };
      // A part of Edit's image (Upscale's layers, Refine in tiles' tiles), not a picture of its own: not saved in output (no file).
      // With the Detailer it is held, under a number of its own, until the page gives the detailed picture back (keep).
      // A page that went away while it was made has nobody to give it back: it is not held.
      const held = job.hold && !job.left ? nextHeld++ : null;
      if (held !== null) holding.set(held, { png, record, seed: own, version, owner: job.owner, folder: job.folder, job: job.id, tried: false });
      const file = job.layer || job.hold ? null : Output.save(job.folder, png, record, own, version);
      if (file) savedFiles.add(path.resolve(file));
      // The picture's own size, from its IHDR (the first chunk of every PNG): a workflow without Width has none in its form.
      emit(job, 'result', { file, seed: own, prompt: made.prompt, width: png.readUInt32BE(16), height: png.readUInt32BE(20), picture: 'data:image/png;base64,' + png.toString('base64'), ...(held !== null ? { held } : {}) });
    }
    return true;
  }

  // A clip's frames, fetched and saved as one MP4 with its settings in it (Cut's Create).
  async function keepClip(job, seed, prompt, version) {
    const { width, height, frames } = job.values;
    if (job.pictures.length !== frames) throw new Error('ComfyUI made ' + job.pictures.length + ' frames, not ' + frames);
    emit(job, 'saving', { run: job.run, runs: job.seeds.length });
    const pngs = [];
    for (const p of job.pictures) pngs.push(await fetchPicture(p));
    const text = Output.clipText({ ...job.record, prompt, seed, width, height, frames, steps: Wan.STEPS, model: job.workflow.model }, version);
    const file = Output.saveClip(job.folder, await options.clip(pngs, { fps: Wan.FPS, text }), seed);
    savedFiles.add(path.resolve(file));
    if (options.made) options.made(file);
    emit(job, 'result', { file, seed, prompt, width, height, frames, run: job.run, runs: job.seeds.length });
  }

  async function interrupt(job) {
    if (!job.promptId) return;
    await Comfy.request(port, 'POST', '/queue', { delete: [job.promptId] }).catch(() => {});
    await Comfy.request(port, 'POST', '/interrupt', { prompt_id: job.promptId }).catch(() => {});
  }

  // What a job needs before its first run: ComfyUI's lists, its prompts' words, and that nothing in its graph is missing.
  async function prepare(job) {
    const all = await objectInfo();
    const missing = missingNodes(all, job.workflow);
    if (missing.length) throw new Error('ComfyUI has no ' + missing.join(', ') + ': a node pack this workflow needs is not installed');
    // What an earlier picture or clip left in memory goes first: Wan needs all there is.
    if (job.workflow.kind === 'video') await Comfy.request(port, 'POST', '/free', { unload_models: true, free_memory: true }).catch(() => {});
    job.lists = { ...listsFor(all, job.workflow, (await comfyFolders()).isFinder), allLoras: lorasOf(all) };
    job.context = await promptContext(job);
    const first = composed(job, job.seeds[0]);
    const graph = Workflow.build(job.workflow, { values: { ...job.values, ...first, seed: job.seeds[0] }, loras: first.loras, own: job.own, pictures: job.ownPictures }, job.lists); // refused before anything starts
    // ComfyUI refuses a whole branch for one file it has not got, even one a switch leaves out, and runs the rest without a word.
    const lacking = Workflow.missing(all, graph, job.uploads.map((up) => Derive.temp(up.name))).values;
    if (lacking.length) throw new Error('ComfyUI has not got ' + lacking.join(', '));
    await connect();
    for (const up of job.uploads) {
      if (uploaded.has(up.name)) continue;
      const as = await Comfy.upload(port, up.name, up.png);
      if (as !== up.name) throw new Error('ComfyUI kept the picture as ' + as + ', not ' + up.name);
      uploaded.add(up.name);
    }
    job.uploads = []; // the bytes are not kept while the runs go on
    emit(job, 'start', { runs: job.seeds.length, seed: job.seeds[0] });
  }

  async function work() {
    if (current) return;
    while (queue.length) {
      const job = (current = queue.shift());
      try {
        if (job.run) await connect(); // it stood back; its first runs are made
        else await prepare(job);
        let rests = false;
        while (job.run < job.seeds.length && !job.cancelled && !rests) {
          job.run++;
          if (!(await runOnce(job, job.seeds[job.run - 1]))) break;
          rests = job.run < job.seeds.length && !job.cancelled && heldBytes(job) >= mostHeld;
        }
        if (rests) resting.add(job);
        else emit(job, job.cancelled ? 'cancelled' : 'done');
      } catch (err) {
        const message = String(err && err.message);
        emit(job, 'error', { message });
        if (options.log) {
          options.log(job.workflow.name + ', run ' + (job.run || 1) + ' of ' + job.seeds.length + ': ' + message + (err && err.detail ? '\n' + err.detail : ''));
        }
      } finally {
        current = null;
      }
    }
  }

  // A picture or two from Cut's Create as a clip (main/wan.js). Its files are the ones ComfyUI has, so `info` must be there (clipFiles).
  function clipJob(request, upload) {
    if (!options.clip) throw new Error('FFmpeg is not there, and it writes the clips');
    if (!info) throw new Error('Ask for Wan\'s files first');
    const values = Wan.valuesOf(request.values), images = request.images || {};
    const at = (key, what) => {
      const png = pngIn(images[key], what, MAX_HELD);
      if (png.readUInt32BE(16) !== values.width || png.readUInt32BE(20) !== values.height) throw new Error(what + ' must be ' + values.width + ' × ' + values.height + ', the size of the clip');
      return upload(key, png);
    };
    const uploads = [at('first', 'The first frame')], loop = request.loop === true;
    if (!loop && images.last !== undefined) uploads.push(at('last', 'The last frame'));
    const last = loop ? uploads[0] : uploads[1];
    const name = (key) => (typeof request[key] === 'string' ? request[key].slice(0, 200) : null);
    return { workflow: Wan.clip(Wan.filesIn(info), values, uploads[0].name, last ? last.name : null), uploads, values, record: { from: name('from'), to: last ? name('to') : null, loop } };
  }

  // Wan's files in what ComfyUI has now, for Cut's Create: { missing } in words, none when a clip can be made.
  async function clipFiles() {
    forget();
    return { missing: Wan.filesIn(await objectInfo()).missing.concat(options.clip ? [] : ['FFmpeg, which writes the clips']) };
  }

  // The workflow and the pictures to upload for a job of `kind`: Generate's as it is; Refine and Inpaint made from it
  // (main/derive.js), with the page's picture and mask in ComfyUI's temp folder, each under a name made of its bytes and this run of Kajiba's key.
  function jobWorkflow(request) {
    const kind = request.kind === undefined ? 'generate' : request.kind;
    const upload = (part, png) => ({ name: clientId + '_' + crypto.createHmac('sha256', nameKey).update(png).digest('hex').slice(0, 32) + '_' + part + '.png', png });
    if (kind === 'video') return clipJob(request, upload);
    // Edit's Image > Upscale: the picture through an upscale model, with no workflow of the user's (main/derive.js upscale).
    if (kind === 'upscale') {
      const image = upload('image', pngIn((request.images || {}).image, 'The picture'));
      return { workflow: Derive.upscale(image.name), uploads: [image] };
    }
    // Edit's Background with a model: the picture's mask from a background removal model (main/derive.js background).
    if (kind === 'background') {
      const image = upload('image', pngIn((request.images || {}).image, 'The picture'));
      return { workflow: Derive.background(image.name), uploads: [image] };
    }
    // The Detailer's finder: a mask for each thing SAM 3 finds that the words name (main/derive.js detect).
    if (kind === 'detect') {
      const image = upload('image', pngIn((request.images || {}).image, 'The picture'));
      // Its size from its IHDR (the first chunk of every PNG), for the black mask that comes first.
      return { workflow: Derive.detect(image.name, image.png.readUInt32BE(16), image.png.readUInt32BE(20)), uploads: [image] };
    }
    // A spot in Edit: the thing clicked on, as one mask (main/derive.js spot). It takes at least one click on the thing.
    if (kind === 'spot') {
      Workflow.valueFor('spot_plus', (request.values || {}).spot_plus);
      const image = upload('image', pngIn((request.images || {}).image, 'The picture'));
      return { workflow: Derive.spot(image.name), uploads: [image] };
    }
    // A part the Detailer makes again (src/detailer.js), or a spot (src/spots.js), is an inpaint of a kind of its own: its events are
    // the Detailer's or the spots', and the part is not saved (main/derive.js EDIT_KINDS). Any other kind is refused before a
    // picture is read.
    const part = kind === 'detailer' || kind === 'spotpart';
    const as = part ? 'inpaint' : kind;
    if (as !== 'generate' && as !== 'refine' && as !== 'inpaint') throw new Error('Bloom does not know the kind ' + String(kind));
    const workflow = options.workflow(String(request && request.workflow));
    // The references, "image 1" and on (main/derive.js references): uploaded like the picture, put on the conditioning first.
    // Too many, or any for a workflow that takes none, are refused here, before a picture is read.
    const refs = request.references === undefined ? [] : request.references;
    if (!Array.isArray(refs)) throw new Error('The references must be a list');
    const most = Derive.takesReferences(workflow);
    if (refs.length > most) throw new Error(workflow.name + (most ? ' takes at most ' + most + ' references' : ' takes no references'));
    // An edit workflow changes a picture it is given (MOSS edit's text nodes take at least one, etapp 5e): Create without one is
    // refused; Refine, Inpaint, a Detailer part or a spot without one changes its own picture, which is then image 1.
    const needs = !refs.length && Derive.needsReferences(workflow);
    if (needs && kind === 'generate') throw new Error(workflow.name + ' changes a picture: put it in From pictures, under References, as image 1');
    const refUploads = refs.map((url, i) => upload('ref' + (i + 1), pngIn(url, 'Reference ' + (i + 1), MAX_HELD)));
    const withRefs = (w, own) => Derive.references(w, needs ? [own] : refUploads.map((up) => up.name));
    if (request.control !== undefined && kind !== 'generate') throw new Error('ControlNet goes with Create only');
    if (kind === 'generate') {
      // The workflow's own pictures (main/own-controls.js): a box it uses needs one; one its switches leave out gets a blank, since
      // ComfyUI refuses the workflow without any.
      const boxes = (workflow.own || []).filter((o) => o.type === 'picture'), given = request.pictures || {};
      const set = boxes.length ? JSON.parse(JSON.stringify(workflow.graph)) : {};
      if (boxes.length) Own.fill(set, workflow.own, ownValues(workflow, request.own));
      const used = Own.needed(set, boxes, workflow.outputs);
      const ownUploads = boxes.map((o, i) => {
        const id = Own.idOf(o), there = Object.hasOwn(given, id);
        if (!there && used.includes(id)) throw new Error('Choose a picture for ' + o.label);
        return upload('own' + (i + 1), there ? pngIn(given[id], o.label, MAX_HELD) : Png.blank());
      });
      const ownPictures = Object.fromEntries(boxes.map((o, i) => [Own.idOf(o), Derive.temp(ownUploads[i].name)]));
      // ControlNet (main/derive.js control): its pictures uploaded like the references, put on before Hires fix, so both passes take it.
      const units = request.control === undefined ? null : controlsOf(request.control, workflow);
      const cnUploads = (units || []).map((_, i) => upload('control' + (i + 1), pngIn(request.control[i].image, 'Control picture ' + (i + 1), MAX_HELD)));
      const made = units ? Derive.control(withRefs(workflow), units.map((c, i) => ({ ...c, image: cnUploads[i].name }))) : withRefs(workflow);
      return { workflow: request.hires ? Derive.hires(made, hiresOf(request.hires)) : made, uploads: refUploads.concat(cnUploads, ownUploads), control: units, ownPictures };
    }
    if (workflow.kind !== 'generate') throw new Error('Refine is made from a workflow that generates; ' + workflow.name + ' is ' + workflow.kind);
    const images = request.images || {};
    const uploads = [upload('image', pngIn(images.image, 'The picture'))];
    if (as === 'inpaint') uploads.push(upload('mask', pngIn(images.mask, 'The mask')));
    const soft = request.soft === undefined ? 0 : Number(request.soft);
    if (!Number.isFinite(soft) || soft < 0 || soft > 1) throw new Error('Soft strength must be a number from 0 to 1');
    const derived = withRefs(Derive.derive(workflow, as, { image: uploads[0].name, mask: uploads[1] && uploads[1].name }, soft), uploads[0].name);
    return { workflow: part ? { ...derived, kind } : derived, uploads: uploads.concat(refUploads) };
  }

  // A job from a page: { workflow: name, kind (generate, refine, inpaint), images: { image, mask } (PNG data URLs), soft, values,
  // loras, styles: [names], own: { <id>: value } and pictures: { <id>: a PNG data URL } for the workflow's own controls (Create's
  // pictures only: Refine's part of them keeps the workflow's), count }. Returns its id at once; the rest comes as events.
  // `folder`: where its pictures go (the page's project's, docs/first-run.md), decided when it is asked for.
  // `folderOf()` says where the job's pictures go (the page's project, main/ipc.js picturesFor); asked only for a job that saves one,
  // when it is asked for, so that a project taken away since stops only what would write in it.
  function run(request, owner = null, folderOf = options.root) {
    const id = nextId++;
    const { workflow, uploads, control, ownPictures, values: checked, record } = jobWorkflow(request);
    const values = { ...(request.values || {}), ...checked };
    const count = request.count === undefined ? 1 : Number(request.count);
    if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) throw new Error('Count must be a whole number from 1 to ' + MAX_COUNT);
    const batch = values.batch === undefined ? 1 : Workflow.valueFor('batch', values.batch);
    // The soft edge, for the infotext only (Forge's Mask blur): the page has made the mask with it.
    if (values.mask_blur !== undefined && !(Number.isInteger(values.mask_blur) && values.mask_blur >= 0 && values.mask_blur <= 200)) throw new Error('Mask blur must be a whole number from 0 to 200');
    const layer = Derive.EDIT_KINDS.includes(workflow.kind) || request.layer === true;
    const folder = layer ? null : folderOf();
    const job = {
      id, owner, workflow, uploads, values: { ...values, batch }, layer,
      // Create's picture that the Detailer makes again first: held, saved by keep() (main/derive.js detect, src/detailer.js).
      hold: request.hold === true && workflow.kind === 'generate', loras: Array.isArray(request.loras) ? request.loras.map(rowOf) : [],
      styles: Array.isArray(request.styles) ? request.styles.map(String) : [],
      noLoras: request.noLoras === true, // From pictures without Use the same LoRAs: none, also none a style names
      seeds: seedsFor(values.seed === undefined ? -1 : values.seed, count, batch, options.random), run: 0, cancelled: false,
      own: ownValues(workflow, request.own), ownPictures: ownPictures || {},
      ...(record ? { record } : {}), // a clip's pictures by name, for its text
      ...(control ? { control } : {}), // ControlNet's settings for the infotext (its pictures are not kept)
      folder,
    };
    delete job.values.seed;
    queue.push(job);
    emit(job, 'queued', { position: queue.length + (current ? 1 : 0) });
    work();
    return job.id;
  }

  // Stops a job: taken out of the queue if it waits, interrupted if it runs (what is made so far is kept). With an owner, only
  // that owner's job: a page stops its own jobs and no other's.
  async function cancel(id, owner) {
    const mine = (job) => job.id === id && (owner === undefined || job.owner === owner);
    const i = queue.findIndex(mine);
    if (i >= 0) {
      const [job] = queue.splice(i, 1);
      emit(job, 'cancelled');
      return true;
    }
    const rested = [...resting].find(mine);
    if (rested) {
      resting.delete(rested);
      rested.cancelled = true;
      emit(rested, 'cancelled');
      return true;
    }
    if (current && mine(current) && !current.cancelled) {
      current.cancelled = true;
      await interrupt(current);
      return true;
    }
    return false;
  }

  // Stops every job of an owner (a page that went away), and lets go of the pictures it held for the Detailer.
  function cancelAll(owner) {
    for (const job of queue.concat(current ? [current] : [], ...resting)) {
      if (job.owner !== owner) continue;
      job.left = true;
      cancel(job.id, owner);
    }
    for (const [n, h] of holding) if (h.owner === owner) holding.delete(n);
  }

  // A picture held for the Detailer (the result's `held`), saved now as the page made it: `picture` a PNG data URL of the same size,
  // or null for the picture as it came (nothing was found). `passes` are the Detailer's settings as Detail.record says them, for the
  // infotext. Only the owner that asked for it, once. Returns the file.
  function keep(held, picture, passes, owner = null) {
    const h = holding.get(Number(held));
    if (!h || h.owner !== owner) throw new Error('Bloom holds no such picture');
    try {
      const png = picture === null ? h.png : pngIn(picture, 'The detailed picture');
      if (png.readUInt32BE(16) !== h.png.readUInt32BE(16) || png.readUInt32BE(20) !== h.png.readUInt32BE(20)) throw new Error('The detailed picture must be the size it was made at');
      const record = Array.isArray(passes) && passes.length ? { ...h.record, detail: Output.detailPasses(passes) } : h.record;
      const file = Output.save(h.folder, png, record, h.seed, h.version);
      // Let go only once it is saved: a write that fails (a full disk) leaves the picture held, to be kept again (code review 2026-12-11).
      holding.delete(Number(held));
      savedFiles.add(path.resolve(file));
      return file;
    } finally {
      h.tried = true;
      resume();
    }
  }

  // Forgets what ComfyUI offers (a new start, a new model in a folder), so that the next job asks again.
  const forget = () => { info = null; folders = null; };
  // ComfyUI's folders of one kind ('loras', 'checkpoints', 'diffusion_models'; a diffusion model goes in unet's when ComfyUI has no
  // diffusion_models), asked each time: where a download from Civitai goes (main/civitai-download.js).
  async function folderPaths(kind) {
    const paths = await Comfy.request(port, 'GET', '/internal/folder_paths');
    const dirs = (key) => (paths && Array.isArray(paths[key]) ? paths[key].map((p) => String(Array.isArray(p) ? p[0] : p)) : []);
    return dirs(kind).length || kind !== 'diffusion_models' ? dirs(kind) : dirs('unet');
  }

  function close() {
    if (socket) socket.close();
    socket = null;
  }

  // The LoRAs ComfyUI lists, with their info, for the workflow called `name` (main/library.js loraList).
  async function loras(name) {
    const workflow = options.workflow(name);
    const files = listsFor(await objectInfo(), workflow).loras || [];
    const dirs = (await comfyFolders()).loras;
    Library.noteFamilies(dirs, files, 'lora');
    return Library.loraList(dirs, files, workflow.family);
  }

  // The LoRA files ComfyUI lists (for any workflow).
  const loraFiles = async () => Object.values(listsFor(await objectInfo(), { graph: {}, controls: {}, loras: { clip: null } })).flat();

  // A LoRA's preview picture, for a name ComfyUI lists and no other.
  async function loraPicture(name) {
    return (await loraFiles()).includes(name) ? Library.loraPicture((await comfyFolders()).loras, name) : null;
  }

  // The model files some workflow takes, from ComfyUI's lists: { <name>: [the workflows that take it] }.
  async function modelTakers() {
    const info = await objectInfo(), { isFinder } = await comfyFolders(), takers = {};
    for (const workflow of options.workflows ? options.workflows() : []) {
      for (const name of listsFor(info, workflow, isFinder).model || []) (takers[name] = takers[name] || []).push(workflow.name);
    }
    return takers;
  }

  // The gallery's models: every model file a workflow takes, with its info and the workflows that take it (main/library.js).
  async function models() {
    const takers = await modelTakers(), dirs = (await comfyFolders()).models;
    Library.noteFamilies(dirs, Object.keys(takers), 'checkpoint');
    return Library.modelList(dirs, Object.keys(takers)).map((e) => ({ ...e, workflows: takers[e.name] }));
  }

  // A model's preview picture, for a name some workflow takes and no other.
  async function modelPicture(name) {
    return Object.hasOwn(await modelTakers(), name) ? Library.loraPicture((await comfyFolders()).models, name) : null;
  }

  // Find on Civitai for one file ComfyUI lists (kind 'lora' or 'model'), one at a time (main/lookup.js): { status: 'found',
  // 'not_found' or 'linked' }, or { status: 'failed', message, stop } where stop says that the next would fail too (Civitai asks to
  // wait, or is off).
  let looking = false;
  async function lookup(kind, name) {
    if (!options.lookup) throw new Error('Civitai lookups are not set up');
    if (looking) throw new Error('A lookup is already running');
    looking = true;
    try {
      const listed = kind === 'lora' ? await loraFiles() : kind === 'model' ? Object.keys(await modelTakers()) : [];
      if (!listed.includes(name)) throw new Error('ComfyUI does not list ' + name);
      const file = Library.fileOf((await comfyFolders())[kind === 'lora' ? 'loras' : 'models'], name);
      if (!file) throw new Error(name + ' is not in ComfyUI\'s folders');
      return { status: (await options.lookup.one(file, kind === 'lora' ? 'lora' : 'checkpoint')).status };
    } catch (err) {
      return { status: 'failed', message: String(err.message), stop: err.kind === 'rate' || err.kind === 'off' };
    } finally {
      looking = false;
    }
  }

  // What ComfyUI offers for a workflow's lists, and missingNodes: the node types it needs that ComfyUI has not got, so that the page
  // marks them and Generate waits, as for a missing file (uicheck 2026-12-09, L3).
  async function lists(name, fresh = true) {
    // Asked again each time (a workflow chosen, ComfyUI ready): a model or LoRA put in a folder since then shows, and the run after
    // checks against the same lists the page shows (codecheck 2026-12-09; ComfyUI reads its folders at each /object_info). With
    // fresh false the last answer is read: PNG Info asks for every workflow's lists at once.
    if (fresh) forget();
    const info = await objectInfo(), workflow = options.workflow(name);
    const { models, isFinder } = await comfyFolders();
    const got = listsFor(info, workflow, isFinder);
    // Each model's family, so that the page lists the workflow's family's models (John, 2026-12-10).
    Library.noteFamilies(models, got.model, 'checkpoint');
    const modelFamilies = got.model ? Library.modelFamilies(models, got.model, workflow.family) : {};
    // Hires fix's upscalers (main/derive.js hires): LatentUpscale's methods and the models in ComfyUI's upscale_models.
    const hires = { latent: Workflow.optionsOf(info, 'LatentUpscale', 'upscale_method'), models: Workflow.optionsOf(info, 'UpscaleModelLoader', 'model_name') };
    // Background with a model (main/derive.js background): the models in ComfyUI's background_removal.
    const background = Workflow.optionsOf(info, 'LoadBackgroundRemovalModel', 'bg_removal_name');
    // The Detailer's finders (main/derive.js detect): the SAM 3 checkpoints, when ComfyUI has SAM3_Detect.
    const detect = info.SAM3_Detect ? (Workflow.optionsOf(info, 'CheckpointLoaderSimple', 'ckpt_name') || []).filter(isFinder) : [];
    // ControlNet (main/derive.js control): the models, the Union types, and the preprocessors ComfyUI can run: Canny when it has
    // the node, Depth when it has Depth Anything 3's nodes and model.
    const da3 = !!info.DA3Inference && !!info.DA3Render && (Workflow.optionsOf(info, 'LoadDA3Model', 'model_name') || []).includes(Derive.DEPTH_MODEL);
    const control = {
      models: Workflow.optionsOf(info, 'ControlNetLoader', 'control_net_name') || [], types: Workflow.optionsOf(info, 'SetUnionControlNetType', 'type') || [],
      modules: Derive.CONTROL_MODULES.filter((m) => (m === 'canny' ? !!info.Canny : m === 'depth' ? da3 : true)),
    };
    return { ...got, modelFamilies, hires, background, detect, control, missingNodes: missingNodes(info, workflow), leftOut: leftOut(info, workflow) };
  }

  return { run, cancel, cancelAll, keep, forget, close, loras, loraPicture, models, modelPicture, lookup, folderPaths, clipFiles, info: objectInfo, lists, saved };
}

module.exports = { create, listsFor, missingNodes, lorasOf, leftOut, seedsFor, rowOf, MAX_COUNT };

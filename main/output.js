// Where Bloom's pictures go, and what they say about themselves (docs/bloom-generate.md, "Var resultaten hamnar"; John, 2026-12-09:
// "gör som Forge gör, en ny mapp per datum"): <yyyy-mm-dd>/ in the folder given (docs/first-run.md: the open project's
// image\output, else Kajiba's Pictures folder, output\ in its home unless another is chosen), named as Forge names them
// (00035-3495800397.png: the next number in the day's folder, then the seed), with Forge's infotext in the file so that Forge's
// PNG Info, and Bloom's, read it. No Electron; tested in node (tests/output.test.js).
'use strict';
const fs = require('fs');
const path = require('path');
const Png = require('./png.js');

const FOLDER = 'output'; // in a project's image folder

// The day's folder in `dir`, from the computer's own date (as Forge: a picture made at 00:30 is the new day's).
function dayFolder(dir, when = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return path.join(dir, when.getFullYear() + '-' + p(when.getMonth() + 1) + '-' + p(when.getDate()));
}

// The next number in a folder with these names in it: one more than the largest a name starts with (Forge's
// get_next_sequence_number), 0 in an empty folder.
function nextNumber(names) {
  let most = -1;
  for (const n of names) {
    const m = /^(\d+)-/.exec(n);
    if (m) most = Math.max(most, Number(m[1]));
  }
  return most + 1;
}

const fileName = (number, seed, ext = '.png') => String(number).padStart(5, '0') + '-' + seed + ext;

// ComfyUI's names for samplers and schedulers as Forge writes them, so that Forge reads them back (and Bloom's PNG Info).
const { SAMPLERS, SCHEDULERS, LATENT_UPSCALERS } = require('../editors/bloom/src/png-info.js');

const stem = (file) => String(file || '').replace(/\.(safetensors|gguf|ckpt|pt|pth|bin)$/i, '').replace(/^.*[\\/]/, '');
const weight = (w) => String(Math.round(Number(w) * 10000) / 10000);

// Forge's infotext for a picture: the prompt (with the LoRA tags, as Forge's prompt holds them), the negative, then the settings
// on one line. job: { workflow, values, loras }; seed: the picture's own; version: ComfyUI's.
// A value in the settings line as Forge writes it (infotext_utils.quote): in JSON quotes when it has a comma, a colon or a new line.
const quote = (s) => (/[,:\n]/.test(String(s)) ? JSON.stringify(String(s)) : String(s));

// The Detailer's passes as a job record keeps them: only these fields, as text and numbers (a page sends them; main/runner.js keep).
const PASS_TEXT = ['model', 'words', 'prompt', 'negative', 'sampler', 'checkpoint'];
const PASS_NUMBER = ['confidence', 'top', 'grow', 'blur', 'denoise', 'padding', 'steps', 'cfg'];
function detailPasses(passes) {
  return passes.slice(0, 20).filter((p) => p && typeof p === 'object').map((p) => {
    const out = {};
    for (const k of PASS_TEXT) if (typeof p[k] === 'string' && p[k] !== '') out[k] = p[k].slice(0, 5000);
    for (const k of PASS_NUMBER) if (typeof p[k] === 'number' && Number.isFinite(p[k])) out[k] = p[k];
    return out;
  });
}

// A pass's name in ADetailer's infotext: nothing for the first, then " 2nd", " 3rd", " 4th" (ADetailer-Neo lib_adetailer/ui.py suffix).
function ordinal(n) {
  const d = { 1: 'st', 2: 'nd', 3: 'rd' };
  return n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : d[n % 10] || 'th');
}
// The Detailer's passes in ADetailer's own keys (ADetailer-Neo lib_adetailer/args.py), so that Forge's PNG Info and Bloom's read them.
// What is the main picture's own (the steps, CFG and sampler when a pass has none) is left out, as ADetailer leaves it out.
function detailSettings(passes) {
  const rows = [];
  passes.forEach((p, i) => {
    const s = i ? ' ' + ordinal(i + 1) : '';
    const add = (k, v) => rows.push(['ADetailer ' + k + s, v]);
    add('model', p.model && stem(p.model));
    add('model classes', p.words);
    add('prompt', p.prompt);
    add('negative prompt', p.negative);
    add('confidence', p.confidence);
    if (p.top > 0) {
      add('method to decide top k masks', 'Area');
      add('mask only top k', p.top);
    }
    add('dilate erode', p.grow);
    add('mask blur', p.blur);
    add('denoising strength', p.denoise);
    add('inpaint only masked', 'True');
    add('inpaint padding', p.padding);
    if (p.steps !== undefined) { add('use separate steps', 'True'); add('steps', p.steps); }
    if (p.cfg !== undefined) { add('use separate CFG scale', 'True'); add('CFG scale', p.cfg); }
    if (p.checkpoint) { add('use separate checkpoint', 'True'); add('checkpoint', stem(p.checkpoint)); }
    if (p.sampler) { add('use separate sampler', 'True'); add('sampler', SAMPLERS[p.sampler] || p.sampler); }
  });
  return rows;
}

// ControlNet as Forge's ControlNet writes its unit (sd_forge_controlnet's infotext): one quoted value of its own keys, under the
// unit's own number, so that with the first one off there is no ControlNet 0. Canny's
// thresholds are ComfyUI's 0 to 1 and Forge's 0 to 255. Depth is Depth Anything 3, which Forge has no module for: its own name.
const CONTROL_MODULE_NAMES = { canny: 'canny', depth: 'depth_anything_3' };
function controlSettings(c) {
  const parts = [['Module', CONTROL_MODULE_NAMES[c.module] || 'None'], ['Model', stem(c.model)], ['Weight', c.strength]];
  if (c.module === 'canny') parts.push(['Threshold A', Math.round(c.low * 255)], ['Threshold B', Math.round(c.high * 255)]);
  parts.push(['Guidance Start', c.start], ['Guidance End', c.end]);
  if (c.type && c.type !== 'auto') parts.push(['Union type', c.type]);
  return parts.map(([k, v]) => k + ': ' + v).join(', ');
}

function infotext(job, seed, version) {
  const v = job.values || {}, t = job.template || {}, rows = (job.loras || []).filter((r) => Number(r.weight) !== 0);
  const prompt = [v.prompt || ''].concat(rows.map((r) => '<lora:' + stem(r.name) + ':' + weight(r.weight) + '>')).filter(Boolean).join(' ');
  const lines = [prompt];
  if (v.negative) lines.push('Negative prompt: ' + v.negative);
  const settings = [
    ['Steps', v.steps], ['Sampler', v.sampler && (SAMPLERS[v.sampler] || v.sampler)], ['Schedule type', v.scheduler && (SCHEDULERS[v.scheduler] || v.scheduler)],
    ['CFG scale', v.cfg], ['Seed', seed], ['Size', v.width && v.height ? v.width + 'x' + v.height : null], ['Model', v.model && stem(v.model)],
    // Refine and Inpaint: Forge writes img2img's strength after the model's hash, the mask's soft edge as Mask blur. Hires fix's
    // denoise is the same key, then its own (processing.py sample_hr_pass), the sampler and scheduler only when they are others.
    ['Denoising strength', v.denoise !== undefined ? v.denoise : v.hr_denoise], ['Mask blur', v.mask_blur],
    ['Hires prompt', v.hr_prompt], ['Hires negative prompt', v.hr_negative],
    ['Hires CFG Scale', v.hr_upscaler !== undefined ? v.hr_cfg : null],
    v.hr_scale !== undefined ? ['Hires upscale', v.hr_scale] : ['Hires resize', v.hr_upscaler !== undefined ? v.hr_width + 'x' + v.hr_height : null],
    ['Hires steps', v.hr_upscaler !== undefined ? v.hr_steps : null],
    ['Hires upscaler', v.hr_upscaler !== undefined ? LATENT_UPSCALERS[v.hr_upscaler] || stem(v.hr_upscaler) : null],
    ['Hires sampler', v.hr_sampler !== v.sampler ? v.hr_sampler && (SAMPLERS[v.hr_sampler] || v.hr_sampler) : null],
    ['Hires schedule type', v.hr_scheduler !== v.scheduler ? v.hr_scheduler && (SCHEDULERS[v.hr_scheduler] || v.hr_scheduler) : null],
    ...(Array.isArray(job.detail) ? detailSettings(job.detail) : []),
    ...(Array.isArray(job.control) ? job.control.map((c) => ['ControlNet ' + c.place, controlSettings(c)]) : []),
    ['VAE', v.vae && stem(v.vae)], ['Workflow', job.workflow],
    // What the prompt was made from, when it is not the prompt itself (styles, tags, wildcards), as Dynamic Prompts writes it.
    ['Template', t.prompt !== undefined && t.prompt !== v.prompt ? t.prompt : null],
    ['Negative Template', t.negative && t.negative !== v.negative ? t.negative : null],
    ['Version', 'Kajiba Bloom with ComfyUI ' + (version || '')],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '');
  lines.push(settings.map(([k, value]) => k + ': ' + quote(value)).join(', '));
  return lines.join('\n');
}

// Writes a picture into the day's folder under its next name, with Forge's infotext and Bloom's own job (for "do it again"), and
// returns the file's path. Never over another file: a name taken meanwhile gets the next number.
function save(folder, png, job, seed, version, when = new Date()) {
  return put(folder, Png.withText(png, { parameters: infotext(job, seed, version), kajiba: JSON.stringify({ ...job, seed }) }), seed, '.png', when);
}

// A picture saved from Edit (File > Save picture), a PNG as it is, beside Create's in the day's folder: the next number, then "edit"
// where a made picture has its seed.
function saveEdited(folder, png, when = new Date()) {
  const bytes = png instanceof Uint8Array ? Buffer.from(png.buffer, png.byteOffset, png.byteLength) : null;
  if (!Png.isPng(bytes)) throw new Error('Not a PNG file');
  return put(folder, bytes, 'edit', '.png', when);
}

// A clip from Cut's Create, which carries its text already (clipText), in the day's folder as a picture is.
const saveClip = (folder, mp4, seed, when = new Date()) => put(folder, mp4, seed, '.mp4', when);

// What a clip says about itself, as a picture's infotext, so that Cut's Clip settings read it (editors/cut/src/settings.js).
// clip: { prompt, seed, width, height, frames, steps, model, from, to (the names of its first and last pictures), loop }.
function clipText(clip, version) {
  const settings = [
    ['Steps', clip.steps], ['Sampler', SAMPLERS.euler], ['Schedule type', SCHEDULERS.simple], ['CFG scale', 1], ['Seed', clip.seed],
    ['Size', clip.width + 'x' + clip.height], ['Model', stem(clip.model)], ['Frames', clip.frames],
    ['First frame', clip.from], ['Last frame', clip.loop ? 'The same (loop)' : clip.to], ['Version', 'Kajiba Cut with ComfyUI ' + (version || '')],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '');
  return [clip.prompt, settings.map(([k, value]) => k + ': ' + quote(value)).join(', ')].filter(Boolean).join('\n');
}

function put(folder, bytes, seed, ext, when) {
  const dir = dayFolder(folder, when);
  fs.mkdirSync(dir, { recursive: true });
  for (let n = nextNumber(fs.readdirSync(dir)), tries = 0; tries < 1000; n++, tries++) {
    const file = path.join(dir, fileName(n, seed, ext));
    try {
      fs.writeFileSync(file, bytes, { flag: 'wx' });
      return file;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('No free name in ' + dir);
}

module.exports = { FOLDER, dayFolder, nextNumber, fileName, infotext, detailPasses, save, saveEdited, saveClip, clipText };

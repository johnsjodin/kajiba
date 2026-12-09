// Where Bloom's pictures go, and what they say about themselves (docs/bloom-generate.md, "Var resultaten hamnar"; John, 2026-12-09:
// "gör som Forge gör, en ny mapp per datum"): output/<yyyy-mm-dd>/ in Kajiba's root folder, named as Forge names them
// (00035-3495800397.png: the next number in the day's folder, then the seed), with Forge's infotext in the file so that Forge's
// PNG Info, and Bloom's, read it. No Electron; tested in node (tests/output.test.js).
'use strict';
const fs = require('fs');
const path = require('path');
const Png = require('./png.js');

const FOLDER = 'output';

// The day's folder, from the computer's own date (as Forge: a picture made at 00:30 is the new day's).
function dayFolder(root, when = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return path.join(root, FOLDER, when.getFullYear() + '-' + p(when.getMonth() + 1) + '-' + p(when.getDate()));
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

const fileName = (number, seed) => String(number).padStart(5, '0') + '-' + seed + '.png';

// ComfyUI's names for samplers and schedulers as Forge writes them, so that Forge reads them back.
const SAMPLERS = {
  euler: 'Euler', euler_ancestral: 'Euler a', heun: 'Heun', dpm_2: 'DPM2', dpm_2_ancestral: 'DPM2 a', lms: 'LMS', dpm_fast: 'DPM fast',
  dpm_adaptive: 'DPM adaptive', dpmpp_2s_ancestral: 'DPM++ 2S a', dpmpp_sde: 'DPM++ SDE', dpmpp_2m: 'DPM++ 2M', dpmpp_2m_sde: 'DPM++ 2M SDE',
  dpmpp_3m_sde: 'DPM++ 3M SDE', ddim: 'DDIM', uni_pc: 'UniPC', lcm: 'LCM', restart: 'Restart',
};
const SCHEDULERS = { simple: 'Simple', normal: 'Normal', karras: 'Karras', exponential: 'Exponential', sgm_uniform: 'SGM Uniform', ddim_uniform: 'DDIM', beta: 'Beta' };

const stem = (file) => String(file || '').replace(/\.(safetensors|gguf|ckpt|pt|pth|bin)$/i, '').replace(/^.*[\\/]/, '');
const weight = (w) => String(Math.round(Number(w) * 10000) / 10000);

// Forge's infotext for a picture: the prompt (with the LoRA tags, as Forge's prompt holds them), the negative, then the settings
// on one line. job: { workflow, values, loras }; seed: the picture's own; version: ComfyUI's.
// A value in the settings line as Forge writes it (infotext_utils.quote): in JSON quotes when it has a comma, a colon or a new line.
const quote = (s) => (/[,:\n]/.test(String(s)) ? JSON.stringify(String(s)) : String(s));

function infotext(job, seed, version) {
  const v = job.values || {}, t = job.template || {}, rows = (job.loras || []).filter((r) => Number(r.weight) !== 0);
  const prompt = [v.prompt || ''].concat(rows.map((r) => '<lora:' + stem(r.name) + ':' + weight(r.weight) + '>')).filter(Boolean).join(' ');
  const lines = [prompt];
  if (v.negative) lines.push('Negative prompt: ' + v.negative);
  const settings = [
    ['Steps', v.steps], ['Sampler', v.sampler && (SAMPLERS[v.sampler] || v.sampler)], ['Schedule type', v.scheduler && (SCHEDULERS[v.scheduler] || v.scheduler)],
    ['CFG scale', v.cfg], ['Seed', seed], ['Size', v.width && v.height ? v.width + 'x' + v.height : null], ['Model', v.model && stem(v.model)],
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
function save(root, png, job, seed, version, when = new Date()) {
  const dir = dayFolder(root, when);
  fs.mkdirSync(dir, { recursive: true });
  const bytes = Png.withText(png, { parameters: infotext(job, seed, version), kajiba: JSON.stringify({ ...job, seed }) });
  for (let n = nextNumber(fs.readdirSync(dir)), tries = 0; tries < 1000; n++, tries++) {
    const file = path.join(dir, fileName(n, seed));
    try {
      fs.writeFileSync(file, bytes, { flag: 'wx' });
      return file;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('No free name in ' + dir);
}

module.exports = { FOLDER, dayFolder, nextNumber, fileName, infotext, save };

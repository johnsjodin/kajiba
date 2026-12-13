// Bloom's own prompt library (docs/bloom-generate.md, step 1d): styles.csv and wildcards/ in Kajiba's settings folder (bloom/),
// copied once from Forge so that Bloom does not lean on Forge's files, and each LoRA's info (trigger words, preferred weight,
// family) read from the .json beside the LoRA, where Forge and John's LoRA Info write it. No Electron; tests/library.test.js.
'use strict';
const fs = require('fs');
const path = require('path');
const Prompt = require('../editors/bloom/src/prompt.js');
const Families = require('./families.js');
const Civitai = require('./civitai.js');
const Safetensors = require('./safetensors.js');
const Gguf = require('./gguf.js');
const TensorFamily = require('./tensor-family.js');
const FamilyNote = require('./family-note.js');
const Lookup = require('./lookup.js');

const DEFAULT_FORGE = 'C:\\AI\\ForgeNeo';
const STYLES = 'styles.csv';
const WILDCARDS = 'wildcards';
const IMPORTED = 'imported.json';
const HEADER = 'name,prompt,negative_prompt';
const FORGE_WILDCARDS = path.join('extensions', 'sd-dynamic-prompts', 'wildcards');
const PREVIEWS = ['.preview.png', '.preview.jpg', '.preview.jpeg', '.preview.webp', '.png', '.jpg', '.jpeg', '.webp'];
const MAX_PREVIEW = 8 * 1024 * 1024;
const MAX_WILDCARDS = 20000;

// A wildcard's name as the prompt writes it (__aio/colors__): folders with /, no .., no drive, nothing Windows refuses.
const isWildcardName = (name) => typeof name === 'string' && /^[^<>:"|?*\\\x00-\x1f]+$/.test(name) && !name.split('/').some((p) => !p.trim() || p === '.' || p === '..');

// options: dir (bloom/ in the settings folder), forge (Forge's folder, where the import comes from).
function create(options) {
  const dir = options.dir;
  const stylesFile = path.join(dir, STYLES), wildcardsDir = path.join(dir, WILDCARDS);

  // Copies Forge's styles.csv and its wildcard files (.txt) into bloom/, once: when bloom/ has neither and Forge has them. What
  // came is written in imported.json. Returns { styles, wildcards } copied, or null when nothing was done.
  // Each part comes over when bloom/ has none of it (styles made in Bloom are never replaced), copied beside its place and then moved
  // there, so that a copy that stops half way leaves nothing half; imported.json is written last, and the next start brings what is
  // still missing (codecheck 2026-12-09).
  async function importForge() {
    if (fs.existsSync(path.join(dir, IMPORTED))) return null;
    const forge = options.forge;
    if (!forge || !fs.existsSync(forge)) return null;
    const csv = path.join(forge, 'styles.csv'), from = path.join(forge, FORGE_WILDCARDS);
    const wantStyles = fs.existsSync(csv) && !fs.existsSync(stylesFile), wantWildcards = fs.existsSync(from) && !fs.existsSync(wildcardsDir);
    if (!wantStyles && !wantWildcards && (fs.existsSync(stylesFile) || fs.existsSync(wildcardsDir))) return null;
    await fs.promises.mkdir(dir, { recursive: true });
    let styles = 0, wildcards = 0;
    if (wantStyles) {
      const part = stylesFile + '.importing';
      await fs.promises.copyFile(csv, part);
      await fs.promises.rename(part, stylesFile);
      styles = Prompt.readStyles(fs.readFileSync(stylesFile, 'utf8')).length;
    }
    if (wantWildcards) {
      const part = wildcardsDir + '.importing'; // one left by a copy that stopped is copied over again, the same files
      await fs.promises.cp(from, part, {
        recursive: true,
        filter: (src) => {
          const s = fs.statSync(src);
          if (s.isDirectory()) return !path.basename(src).startsWith('__MACOSX');
          if (path.extname(src).toLowerCase() !== '.txt' || path.basename(src).startsWith('._')) return false;
          wildcards++;
          return true;
        },
      });
      await fs.promises.rename(part, wildcardsDir);
    }
    const record = { from: forge, when: new Date().toISOString(), styles, wildcards };
    await fs.promises.writeFile(path.join(dir, IMPORTED), JSON.stringify(record, null, 2));
    return record;
  }

  // The family of Forge's preset as it is now (config.json: forge_preset), or null: where Bloom starts before a workflow is chosen.
  function forgeFamily() {
    if (!options.forge) return null;
    try {
      return Families.ofPreset(JSON.parse(fs.readFileSync(path.join(options.forge, 'config.json'), 'utf8')).forge_preset);
    } catch {
      return null;
    }
  }

  const styles = () => (fs.existsSync(stylesFile) ? Prompt.readStyles(fs.readFileSync(stylesFile, 'utf8')) : []);

  // A style from a page, checked: a name on one line, and a prompt or a negative.
  function checked(style) {
    const s = style && typeof style === 'object' ? style : {};
    const name = String(s.name || '').trim();
    if (!name) throw new Error('A style needs a name');
    if (/[\r\n]/.test(name)) throw new Error('A style\'s name is one line');
    const prompt = String(s.prompt || ''), negative = String(s.negative || '');
    if (!prompt.trim() && !negative.trim()) throw new Error('The style has no text: write a prompt or a negative first');
    return { name, prompt, negative };
  }

  // All the styles written back in their order, through a new file put in place of the old (Bloom's own copy: a column Forge's
  // file had besides these three is let go).
  function writeStyles(list) {
    fs.mkdirSync(dir, { recursive: true });
    const next = stylesFile + '.new';
    fs.writeFileSync(next, [HEADER].concat(list.map((s) => Prompt.csvRow([s.name, s.prompt, s.negative]))).join('\r\n') + '\r\n');
    fs.renameSync(next, stylesFile);
  }

  // Edit styles: the style called `name` changed (renamed too), or taken out. Each returns the styles as they are now.
  function changeStyle(name, style) {
    const list = styles(), i = list.findIndex((s) => s.name === name);
    if (i < 0) throw new Error('There is no style called ' + name);
    const next = checked(style);
    if (next.name !== name && list.some((s) => s.name === next.name)) throw new Error('There is already a style called ' + next.name);
    list[i] = next;
    writeStyles(list);
    return styles();
  }
  function removeStyle(name) {
    const list = styles();
    if (!list.some((s) => s.name === name)) throw new Error('There is no style called ' + name);
    writeStyles(list.filter((s) => s.name !== name));
    return styles();
  }

  // A new style at the end of styles.csv. The name must be new; a prompt without {prompt} goes after the written one.
  function addStyle(style) {
    const { name, prompt, negative } = checked(style);
    if (styles().some((s) => s.name === name)) throw new Error('There is already a style called ' + name);
    fs.mkdirSync(dir, { recursive: true });
    let text = fs.existsSync(stylesFile) ? fs.readFileSync(stylesFile, 'utf8') : HEADER + '\r\n';
    if (!/\n$/.test(text)) text += '\r\n';
    fs.writeFileSync(stylesFile, text + Prompt.csvRow([name, prompt, negative]) + '\r\n');
    return styles();
  }

  // A wildcard's lines, or null when there is no such file.
  function wildcard(name) {
    if (!isWildcardName(name)) return null;
    const file = path.join(wildcardsDir, ...name.split('/')) + '.txt';
    if (path.relative(wildcardsDir, file).startsWith('..')) return null;
    try {
      return Prompt.wildcardLines(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  // The wildcards' names as the prompt writes them (aio/colors), for Tag Autocomplete's __; at most MAX_WILDCARDS, in name order.
  function wildcardNames() {
    const out = [];
    const walk = (d, prefix) => {
      let entries = [];
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (out.length >= MAX_WILDCARDS) return;
        if (e.isDirectory()) walk(path.join(d, e.name), prefix + e.name + '/');
        else if (/\.txt$/i.test(e.name) && isWildcardName(prefix + e.name.slice(0, -4))) out.push(prefix + e.name.slice(0, -4));
      }
    };
    walk(wildcardsDir, '');
    return out.sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  }

  return { dir, importForge, forgeFamily, styles, addStyle, changeStyle, removeStyle, wildcard, wildcardNames };
}

// The file beside a LoRA (`name` as ComfyUI lists it, maybe in a subfolder) in one of ComfyUI's LoRA folders, with `ending` for
// its extension; null when there is none.
function beside(dirs, name, endings) {
  const rel = String(name).split(/[\\/]/);
  if (rel.some((p) => !p || p === '..')) return null;
  const stem = rel.join(path.sep).replace(/\.[^.\\/]+$/, '');
  for (const d of dirs || []) {
    if (!fs.existsSync(path.join(d, ...rel))) continue;
    for (const ending of endings) {
      const file = path.join(d, stem + ending);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

// The most of an activation or negative text Bloom reads: room for as many words as a row may choose, each as long as it may be.
const TRIGGER_TEXT = Prompt.MAX_WORDS * (Prompt.WORD_LENGTH + 2);

// What Bloom knows about a LoRA or a model from its .json: { title, base, family, trained, activation, negative, weight, notes,
// civitai, looked }: looked is the Civitai lookup's status ('found', 'not_found', 'linked'), or '' when it was never looked up.
const loraInfo = (dirs, name) => fieldsOf(readJson(beside(dirs, name, ['.json'])).data);

// The .json beside a file, read once: its fields ({} for none), and `ok`, false when it does not read or is not an object of fields
// (main/lookup.js readInfo leaves such a file as it is, so Find on Civitai never counts it).
function readJson(file) {
  if (!file) return { data: {}, ok: true };
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { data = undefined; }
  const ok = !!data && typeof data === 'object' && !Array.isArray(data);
  return { data: ok ? data : {}, ok };
}

// The family a .json says: Civitai's or a person's, not Bloom's own note of it.
const saidFamily = (info) => Families.ofLora(FamilyNote.without(info));

function fieldsOf(info) {
  const lookup = Civitai.recordOf(info) || {};
  const weight = Number(info['preferred weight']);
  // The words it was trained on, as the lookup stored them from Civitai (under LoRA Info's old record name too): Prompt Smith keeps
  // them from the model.
  const trained = [lookup, info.lora_info || {}].flatMap((r) => (Array.isArray(r.trained_words) ? r.trained_words : []))
    .filter((w) => typeof w === 'string' && w.trim()).slice(0, 40).map((w) => w.slice(0, 200));
  return {
    title: String(lookup.model_name || ''), base: String(lookup.base_model || ''), family: saidFamily(info), trained,
    // The trigger texts bounded as the trained words above (security review 2026-12-11, S2): read for each hover in the gallery.
    activation: String(info['activation text'] || '').slice(0, TRIGGER_TEXT), negative: String(info['negative text'] || '').slice(0, TRIGGER_TEXT),
    weight: Number.isFinite(weight) && weight !== 0 ? weight : 1, notes: String(info.notes || ''),
    // Its page on Civitai, from the ids the lookup found there (only whole numbers make the address).
    civitai: Civitai.pageOf(lookup), looked: String(lookup.status || ''),
  };
}

// The file itself, in one of `dirs`, or null.
const fileOf = (dirs, name) => beside(dirs, name, [path.extname(String(name))]);

// What read(file) says of each file, kept until the file changes: the lists are asked for each workflow at once, and a header is read
// once. null for a file that is not there.
function once(read) {
  const kept = new Map(); // a file's path: { mtime, size, said }
  return (file) => {
    const stat = fs.statSync(file, { throwIfNoEntry: false }), had = kept.get(file);
    if (!stat) return null;
    if (had && had.mtime === stat.mtimeMs && had.size === stat.size) return had.said;
    const said = read(file);
    kept.set(file, { mtime: stat.mtimeMs, size: stat.size, said });
    return said;
  };
}
// The family a file's own header says, for one its .json says none for (Civitai does not know every file, and has "Qwen 2" for more
// than one), or null: a GGUF file's architecture where that is one family, else the tensors (main/tensor-family.js).
const headFamily = once((file) => {
  const gguf = Gguf.read(file);
  if (gguf) return Families.ofArchitecture(gguf.architecture) || TensorFamily.familyOf(gguf.tensors);
  try {
    const tensors = Object.entries(JSON.parse(Safetensors.header(file))).filter(([name]) => name !== '__metadata__');
    return TensorFamily.familyOf(Object.fromEntries(tensors.map(([name, t]) => [name, t && t.shape])));
  } catch {
    return null; // a file of another kind, or a header that is not one
  }
});
// A file's family: what its .json (`info`) says, else what Bloom noted there when it read the file, else what the file says.
const fileFamily = (file, info) => saidFamily(info) || (file ? FamilyNote.read(info, sizeOf(file)) || headFamily(file) : null);
const sizeOf = (file) => (fs.statSync(file, { throwIfNoEntry: false }) || {}).size;

// Writes the family of each file whose .json says none in that .json, or in a new one (main/family-note.js), so that it is read once
// and Forge has it too. kind: 'lora' or 'checkpoint'. Each file is gone through once while Kajiba runs; one whose .json cannot be
// read or written is left as it is, and its family is read from the file as before.
const gone = new Set();
function noteFamilies(dirs, names, kind) {
  for (const name of names || []) {
    const file = fileOf(dirs, name), size = file && sizeOf(file), key = file + '|' + size;
    if (!file || gone.has(key)) continue;
    gone.add(key);
    try {
      const info = Lookup.readInfo(file);
      if (saidFamily(info) || FamilyNote.read(info, size)) continue;
      const family = headFamily(file);
      if (family) Lookup.writeInfo(file, FamilyNote.add(info, family, size, kind));
    } catch { /* said above */ }
  }
}

// Whether a checkpoint finds things rather than makes pictures (SAM 3): in the Detailer's list, never in a Model list. A .safetensors
// file says it itself, by the tensor ComfyUI knows SAM 3 by (comfy/model_detection.py); ComfyUI has no answer of its own about what
// a file is. One that is not found in `dirs`, or of another kind, goes by its name.
const SAM3 = '"detector.backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight"';
const headFinds = once((file) => {
  const head = Safetensors.header(file);
  return head && head.includes(SAM3);
});
const namedFinder = (name) => /(^|[\\/])sam\d[^\\/]*$/i.test(String(name));
function isFinder(dirs, name) {
  const file = fileOf(dirs, name), said = file ? headFinds(file) : null;
  return said === null ? namedFinder(name) : said;
}

// A file's entry in Bloom's lists: its info, when it came (its time on disk in ms, for Newest first; 0 when it cannot be read), and
// `due`: whether Find on Civitai would look it up (main/civitai.js needsLookup).
function entryOf(dirs, name, now = Date.now()) {
  // The .json is read once, for the info and for `due` (optimizer review 2026-12-11: twice took half of the list's time).
  const file = fileOf(dirs, name), json = readJson(file && beside(dirs, name, ['.json'])), info = fieldsOf(json.data);
  info.family = fileFamily(file, json.data);
  let added = 0, due = false;
  if (file) {
    try {
      const stat = fs.statSync(file, { bigint: true });
      // As fs.stat's mtimeMs; fileTime's seconds times 1000 differ in the last bit.
      added = Number(stat.mtimeNs / 1000000000n) * 1e3 + Number(stat.mtimeNs % 1000000000n) / 1e6;
      // A .json that does not read is never looked up over.
      due = json.ok && Civitai.needsLookup(Civitai.recordOf(json.data), Civitai.fileTime(stat), now);
    } catch { /* a file that cannot be read has no time */ }
  }
  return { name, stem: Prompt.stemOf(name), ...info, label: Families.label(info.family), families: Families.fitting(info.family), added, due };
}

// The LoRAs ComfyUI lists, with their info, for a workflow of `family`: `fits` says whether a LoRA belongs with it.
const loraList = (dirs, files, family) => (files || []).map((name) => {
  const entry = entryOf(dirs, name);
  return { ...entry, fits: Families.matches(entry.family, family) };
});

// The models (checkpoints and diffusion models) ComfyUI lists, with their info, for the gallery.
const modelList = (dirs, names) => (names || []).map((name) => entryOf(dirs, name));

// The family of each model file ComfyUI lists for a workflow's model (checkpoint or diffusion model), from the .json beside it in one
// of `dirs`, which Forge's Checkpoint Info writes as LoRA Info does, else the file's own header: { <name>: family or null }. One that
// may be of the workflow's `family` (an SDXL model, for Illustrious) is not known, and so stays in its list.
function modelFamilies(dirs, names, family = null) {
  const of = (name) => Families.sure(fileFamily(fileOf(dirs, name), readJson(beside(dirs, name, ['.json'])).data), family);
  return Object.fromEntries((names || []).map((name) => [name, of(name)]));
}

// A LoRA's preview picture as a data URL, or null.
function loraPicture(dirs, name) {
  const file = beside(dirs, name, PREVIEWS);
  if (!file || fs.statSync(file).size > MAX_PREVIEW) return null;
  const ext = path.extname(file).slice(1).toLowerCase();
  return 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + fs.readFileSync(file).toString('base64');
}

module.exports = { DEFAULT_FORGE, create, loraInfo, loraList, modelList, modelFamilies, noteFamilies, loraPicture, fileOf, isFinder, namedFinder, isWildcardName, STYLES, WILDCARDS, FORGE_WILDCARDS };

// Searching Civitai from Bloom's gallery, and what a download takes (docs/bloom-generate.md, stage 8b; John, 2026-12-11: the
// gallery's filter has On this computer or On Civitai, the same search box searches there, and a card can be downloaded). Every
// model is shown, mature ones too; a card's picture is a safe one when the version has one, else another (John: "SFW-bilder först
// och NSFW om det inte fanns", as his LoRA Info does: Civitai.pickPreview). Pure; tests/civitai-search.test.js.
'use strict';
const path = require('path');
const Civitai = require('./civitai.js');
const Families = require('./families.js');

// The gallery's tabs as Civitai's model types (GET /api/v1/models, types).
const TYPES = { loras: ['LORA', 'LoCon', 'DoRA'], models: ['Checkpoint'], workflows: ['Workflows'] };
// The gallery's orders on Civitai: its own sorts ("Any other value is a 400").
const SORTS = { downloads: 'Most Downloaded', rated: 'Highest Rated', newest: 'Newest' };
const PAGE = 30;
const CARD_WIDTH = 450;
const MAX_QUERY = 200;
// The families whose models are whole checkpoints (CheckpointLoaderSimple); the others' are diffusion models (UNETLoader).
const CHECKPOINT_FAMILIES = new Set(['sd1', 'sdxl', 'illustrious', 'pony']);

// The base models (Civitai's own names, from GET /api/v1/enums) of a workflow family and of the family it was trained on from, as the
// gallery's Family filter shows them on this computer (Families.matches). [] for all families; null when Civitai's list has none of
// them, and the search cannot be narrowed.
function familyBases(family, enums) {
  if (!family || family === 'all') return [];
  const wanted = new Set([...(Families.FAMILIES[family] || []), ...(Families.FAMILIES[Families.PARENTS[family]] || [])]);
  const names = (Array.isArray(enums) ? enums : []).filter((b) => typeof b === 'string' && wanted.has(b.trim().toLowerCase()));
  return names.length ? names : null;
}

// The address (after the API's base) of one page of a search: { tab, query, sort, bases, cursor }.
function searchPath(o) {
  const q = new URLSearchParams();
  q.set('limit', String(PAGE));
  q.set('nsfw', 'true'); // every model; the picture is chosen safe first
  for (const t of TYPES[o.tab] || TYPES.loras) q.append('types', t);
  q.set('sort', SORTS[o.sort] || SORTS.downloads);
  const query = String(o.query || '').trim().slice(0, MAX_QUERY);
  if (query) q.set('query', query);
  for (const b of o.bases || []) q.append('baseModels', b);
  if (o.cursor) q.set('cursor', String(o.cursor));
  return '/models?' + q.toString();
}

// A workflow on Civitai is a .zip of workflow files or one .json (Civitai's file types Archive and Config; stage 8c).
const FLOW_FILE = /\.(zip|json)$/i;

// The file a version is downloaded as: its primary model file, else its first (a workflow's: its primary .zip or .json).
function modelFile(version, tab = 'loras') {
  const all = ((version && version.files) || []).filter((f) => f && typeof f === 'object' && typeof f.name === 'string');
  const files = tab === 'workflows' ? all.filter((f) => FLOW_FILE.test(f.name)) : all.filter((f) => f.type === 'Model');
  return files.find((f) => f.primary) || files[0] || null;
}

// Only .safetensors: a .ckpt or .pt is a pickle, which can run code when it is loaded. A workflow's file is read, never run.
const safeFile = (name, tab = 'loras') => (tab === 'workflows' ? FLOW_FILE : /\.safetensors$/i).test(String(name || ''));

// A file's SHA256 as Civitai gives it, or '': a file without one is not downloaded (security and code review 2026-12-11).
const sha256Of = (file) => (file && file.hashes && /^[0-9a-f]{64}$/i.test(file.hashes.SHA256 || '') ? file.hashes.SHA256.toLowerCase() : '');

// One version as a card shows it, or null without a model file. kind: the ComfyUI folder kind it goes into (folderKind).
function versionOf(v, tab = 'loras') {
  if (!v || typeof v !== 'object' || !Number.isInteger(v.id)) return null;
  const file = modelFile(v, tab);
  if (!file) return null;
  const base = String(v.baseModel || '').slice(0, 100), image = Civitai.pickPreview(v.images);
  const published = v.publishedAt || v.createdAt;
  return {
    id: v.id, name: String(v.name || '').slice(0, 200), base, family: Families.ofBase(base), families: Families.fitting(Families.ofBase(base)),
    label: Families.label(Families.ofBase(base)), kind: folderKind(tab, Families.ofBase(base)),
    published: typeof published === 'string' ? published : '',
    file: { name: String(file.name).slice(0, 255), sizeKB: Number(file.sizeKB) || 0, safe: safeFile(file.name, tab) },
    picture: image ? Civitai.sizedImageUrl(image.url, CARD_WIDTH) : null,
    words: Civitai.cleanTrainedWords(v.trainedWords).slice(0, 200),
  };
}

// A model in a search's answer as a card: its versions newest first (as Civitai gives them), or null when none has a model file.
function hitFrom(model, tab = 'loras') {
  if (!model || typeof model !== 'object' || !Number.isInteger(model.id)) return null;
  const versions = (Array.isArray(model.modelVersions) ? model.modelVersions : []).map((v) => versionOf(v, tab)).filter(Boolean);
  if (!versions.length) return null;
  return {
    id: model.id, name: String(model.name || 'Model ' + model.id).slice(0, 200), type: String(model.type || ''),
    creator: String((model.creator && model.creator.username) || '').slice(0, 100),
    downloads: Number(model.stats && model.stats.downloadCount) || 0, versions,
  };
}

// A search's answer: { hits, next } (next: the cursor of the following page, or null).
function pageOf(answer, tab = 'loras') {
  const a = answer || {};
  const hits = (Array.isArray(a.items) ? a.items : []).map((m) => hitFrom(m, tab)).filter(Boolean);
  const next = a.metadata && typeof a.metadata.nextCursor === 'string' && a.metadata.nextCursor ? a.metadata.nextCursor : null;
  return { hits, next };
}

// ComfyUI's folder kind (GET /internal/folder_paths) a download goes into: a LoRA's, a classic checkpoint's, or a diffusion model's.
// A workflow goes into none of them: 'workflows', which Load workflow saves in Kajiba's settings folder.
function folderKind(tab, family) {
  if (tab === 'loras' || tab === 'workflows') return tab;
  return !family || CHECKPOINT_FAMILIES.has(family) ? 'checkpoints' : 'diffusion_models';
}

// The folder a download goes into, of those ComfyUI has for its kind: one in Forge's folder first, so that Forge has it too (John's
// ComfyUI reads Forge's models through extra_model_paths.yaml), else ComfyUI's first. null when ComfyUI has none.
function targetFolder(dirs, forge) {
  const list = (dirs || []).filter((d) => typeof d === 'string' && d);
  const under = (d) => {
    if (!forge) return false;
    const rel = path.relative(path.resolve(forge), path.resolve(d));
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  return list.find(under) || list[0] || null;
}

module.exports = { TYPES, SORTS, PAGE, CARD_WIDTH, familyBases, searchPath, modelFile, safeFile, sha256Of, versionOf, hitFrom, pageOf, folderKind, targetFolder };

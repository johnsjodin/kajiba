// What Civitai says about a model, turned into the .json beside it that Forge, LoRA Info and Bloom read (docs/bloom-generate.md,
// stage 8a). Ported from John's LoRA Info and Checkpoint Info extensions (lora_info_core: civitai.py, store.py, versions.py,
// scanner.needs_lookup; checkpoint_info_core: checkpoint.size_matches), so that a file either of them looked up and one Bloom looked
// up have the same fields and the same record (civitai_lookup). Pure; tests/civitai.test.js.
'use strict';

// Civitai baseModel -> Forge's preset name. Anything not listed is "Unknown", which Forge's preset filter never hides.
const SD_VERSIONS = {
  'sd 1.4': 'sd', 'sd 1.5': 'sd', 'sd 1.5 lcm': 'sd', 'sd 1.5 hyper': 'sd',
  'sdxl 0.9': 'xl', 'sdxl 1.0': 'xl', 'sdxl 1.0 lcm': 'xl', 'sdxl lightning': 'xl', 'sdxl hyper': 'xl', 'sdxl turbo': 'xl',
  pony: 'xl', illustrious: 'xl', noobai: 'xl', 'moss image': 'moss', 'krea 2': 'krea', 'qwen 2.1': 'qwen21',
};
// A checkpoint's .json has sd_version_str instead, Forge's own four choices from its checkpoint editor.
const CHECKPOINT_SD = {
  ...Object.fromEntries(Object.entries(SD_VERSIONS).filter(([, v]) => v === 'sd' || v === 'xl').map(([k, v]) => [k, v === 'sd' ? 'SD1' : 'SDXL'])),
  'flux.1 d': 'Flux', 'flux.1 s': 'Flux', 'flux.1 krea': 'Flux', 'flux.1 kontext': 'Flux',
};
const PG = 1; // Civitai's nsfwLevel: 1 PG, 2 PG-13, 4 R, 8 X, 16 XXX
const PREVIEW_WIDTH = 512;
// Not "lora_...": SwarmUI takes any key that starts so for a LoRA's. LoRA Info's first record had that name; it is read and moved.
const RECORD_KEY = 'civitai_lookup';
const OLD_RECORD_KEY = 'lora_info';
const SCHEMA = 1;
const RETRY_NOT_FOUND = 30 * 24 * 3600 * 1000;
const SIZE_SLACK = 2048; // bytes: Civitai's sizeKB is rounded

const lower = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const sdVersion = (base) => SD_VERSIONS[lower(base)] || 'Unknown';
const sdVersionStr = (base) => 'SdVersion.' + (CHECKPOINT_SD[lower(base)] || 'Unknown');

// trainedWords without empty entries and without <lora:...> tags (any length, closed or not: Forge loads a long one too).
const cleanTrainedWords = (words) => (Array.isArray(words) ? words : [])
  .filter((w) => typeof w === 'string').map((w) => w.replace(/<lora:[^<>]*>?/g, '').trim()).filter(Boolean);

// What goes into Forge's "activation text": single words joined; when an entry has a comma the entries are alternative prompts
// (one per outfit, say), and only the first is used.
function activationText(words) {
  const clean = cleanTrainedWords(words);
  if (!clean.length) return '';
  return clean.some((w) => w.includes(',')) ? clean[0].trim().replace(/,+$/, '').trim() : clean.join(', ');
}

// The short line on Forge's card: the raw base model first, so that a search tells Illustrious from Pony (Forge calls both xl).
// Forge shows the description on its card, as HTML when its setting extra_networks_card_description_is_html is on: no "<" or ">"
// from Civitai gets there (security review 2026-12-11-civitai, 3).
const cardDescription = (base, name) => [base, name].map((p) => (typeof p === 'string' ? p.replace(/[<>]/g, '').trim() : ''))
  .filter(Boolean).join(' · ');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\xa0', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', bull: '•' };
const decode = (text) => text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (all, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] || all;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const BLOCKS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'tr', 'blockquote', 'pre', 'hr']);

// The most of a description read: notes need no more, and the main process waits while it is read.
const MAX_DESCRIPTION = 200000;

// Civitai's descriptions are HTML: plain text with the paragraphs kept apart, list items as "- ". What a script or style holds is
// not text. A tag never runs past the next "<": with [^>]* an unclosed one was read to the end from every "<" (7.5 s for 320 KB,
// security review 2026-12-11).
function htmlToText(input) {
  if (!input || typeof input !== 'string') return '';
  const markup = input.slice(0, MAX_DESCRIPTION);
  const parts = [];
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)([a-z][a-z0-9]*)\b[^<>]*>/gi;
  let at = 0, m;
  while ((m = tags.exec(markup))) {
    parts.push(decode(markup.slice(at, m.index)));
    at = tags.lastIndex;
    const tag = (m[3] || '').toLowerCase();
    if (!tag) continue;
    if (!m[2] && tag === 'br') parts.push('\n');
    else if (!m[2] && tag === 'li') parts.push('\n- ');
    else if (BLOCKS.has(tag)) parts.push('\n\n');
  }
  parts.push(decode(markup.slice(at)));
  let text = parts.join('').replace(/\r\n/g, '\n').replace(/\xa0/g, ' ');
  // Trailing blanks cut by hand: /[ \t]+$/ is quadratic on a long run of spaces (16 s for 200 000, measured 2026-12-11).
  const cut = (line) => {
    let end = line.length;
    while (end && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
    return line.slice(0, end);
  };
  text = text.split('\n').map(cut).join('\n');
  // <li><p>text</p></li> puts the paragraph's line breaks between the dash and the text.
  text = text.replace(/^- ?\n+/gm, '- ').replace(/\n{3,}/g, '\n\n').replace(/\n\n+- /g, '\n- ');
  return text.trim();
}

// The first PG picture, else the first of any level; videos are left out. Civitai writes the level as a number in a model's
// versions (1) and as a word in its image list ('None'; read 2026-12-11 in its API reference).
function pickPreview(images) {
  const stills = (Array.isArray(images) ? images : []).filter((i) => i && typeof i === 'object' && i.type === 'image' && typeof i.url === 'string' && i.url);
  return stills.find((i) => i.nsfwLevel === PG || i.nsfwLevel === 'None') || stills[0] || null;
}

// Civitai's image server takes the size as a part of the path: original=true or width=N.
const sizedImageUrl = (url, width) => String(url).replace(/\/(?:original=true|width=\d{1,5})\//, '/width=' + Math.round(width) + '/');

// The model page's versions, short, as LoRA Info keeps them (its panel shows the others and which are newer).
function versionsFrom(model) {
  return ((model && model.modelVersions) || []).filter((v) => v && typeof v === 'object' && Number.isInteger(v.id)).map((v) => {
    const published = v.publishedAt || v.createdAt;
    return { id: v.id, name: String(v.name || '').slice(0, 200), base_model: String(v.baseModel || '').slice(0, 100), published: typeof published === 'string' ? published : '' };
  });
}

// The fields Forge reads, and the record (without status and time), for one version found on Civitai. `model` is the model page,
// or null when that could not be read (an archived model). No preferred weight: Civitai has none, and its example images' weights
// are no advice. kind: 'lora' or 'checkpoint' (a checkpoint has sd_version_str, and no activation text).
function annotation(version, model, kind) {
  const v = version || {}, m = model || {};
  const name = String(m.name || (v.model && v.model.name) || ''), base = String(v.baseModel || '');
  const notes = htmlToText(m.description || v.description || '');
  const fields = kind === 'checkpoint'
    ? { sd_version_str: sdVersionStr(base), description: cardDescription(base, name), notes }
    : { 'sd version': sdVersion(base), 'activation text': activationText(v.trainedWords), description: cardDescription(base, name), notes };
  const record = {
    model_id: v.modelId, version_id: v.id, base_model: base, model_name: name, version_name: String(v.name || ''),
    trained_words: cleanTrainedWords(v.trainedWords),
  };
  if (model) record.versions = versionsFrom(model);
  return { fields, record };
}

// Whether a field of the .json is empty, so that a value from Civitai may go in: nothing a person wrote is written over.
function isEmpty(key, value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' && !value.trim()) return true;
  if (key === 'sd version' && value === 'Unknown') return true;
  if (key === 'sd_version_str' && value === 'SdVersion.Unknown') return true;
  if (key === 'preferred weight') return !Number.isFinite(Number(value)) || Number(value) === 0;
  return false;
}

// The record in a .json: Civitai's, or LoRA Info's first one under its old name.
const recordOf = (data) => {
  const r = data && (data[RECORD_KEY] || data[OLD_RECORD_KEY]);
  return r && typeof r === 'object' && !Array.isArray(r) ? r : null;
};

// `existing` with its empty fields filled from `fields`, and the record replaced. Keys not known here stay.
function merge(existing, fields, record) {
  const merged = { ...existing };
  for (const [key, value] of Object.entries(fields || {})) if (isEmpty(key, merged[key]) && !isEmpty(key, value)) merged[key] = value;
  delete merged[OLD_RECORD_KEY];
  merged[RECORD_KEY] = { schema: SCHEMA, ...record };
  return merged;
}

// Whether a file needs a lookup: never looked up, changed since (its time on disk), or not found more than 30 days ago. Found and
// linked (John chose the page himself in LoRA Info) stay.
function needsLookup(record, fileTime, now) {
  if (!record) return true;
  if (record.file_mtime !== fileTime) return true;
  if (record.status === 'found' || record.status === 'linked') return false;
  if (record.status === 'not_found') {
    const checked = Date.parse(record.checked);
    return !Number.isFinite(checked) || now - checked >= RETRY_NOT_FOUND;
  }
  return true;
}

// A file's time on disk as Python's os.path.getmtime gives it (seconds + nanoseconds * 1e-9, from fs.stat with bigint), so that
// LoRA Info and Bloom find the same record unchanged.
const fileTime = (stat) => Number(stat.mtimeNs / 1000000000n) + Number(stat.mtimeNs % 1000000000n) * 1e-9;

// A time as Python's isoformat(timespec="seconds") writes it, which LoRA Info reads back.
const isoTime = (date) => new Date(date).toISOString().replace(/\.\d{3}Z$/, '+00:00');

// Whether one of the version's model files has this size: what makes a hit by AutoV1 (64 KiB of the file) believable.
const sizeMatches = (version, size) => ((version && version.files) || []).some((f) => f && f.type === 'Model'
  && typeof f.sizeKB === 'number' && Math.abs(f.sizeKB * 1024 - size) <= SIZE_SLACK);

// The model's page on Civitai, from a record's ids; '' without whole numbers.
const pageOf = (record) => {
  const r = record || {};
  const model = r.model_id, version = r.version_id;
  if (!Number.isInteger(model) || model <= 0) return '';
  return 'https://civitai.com/models/' + model + (Number.isInteger(version) && version > 0 ? '?modelVersionId=' + version : '');
};

module.exports = {
  SD_VERSIONS, RECORD_KEY, OLD_RECORD_KEY, SCHEMA, PREVIEW_WIDTH, sdVersion, sdVersionStr, cleanTrainedWords, activationText, cardDescription,
  htmlToText, pickPreview, sizedImageUrl, versionsFrom, annotation, isEmpty, recordOf, merge, needsLookup, fileTime, isoTime, sizeMatches, pageOf,
};

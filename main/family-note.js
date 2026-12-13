// What Bloom writes in the .json beside a model or a LoRA of the family it read in the file itself (main/tensor-family.js), so that
// the file is read once and Forge has it too (John, 2026-12-13). Under a key of Kajiba's own: Civitai's record says what Civitai
// said. Pure; tests/family-note.test.js. Written by main/library.js noteFamilies.
//   kajiba: { family, size, rules, sd_version }
// size: the file's, so that another file put under the name is read anew. rules: RULES when it was read; count it up when the rules of
// tensor-family.js change, and every file is read again. sd_version: what Bloom wrote in Forge's "sd version", which was empty; only
// there as Bloom's, so that a person's own choice in Forge goes before it and is never changed, and Civitai's word replaces it
// (main/lookup.js writeFound).
'use strict';
const Civitai = require('./civitai.js');
const Families = require('./families.js');

const KEY = 'kajiba', RULES = 1;

const noteOf = (data) => {
  const n = data && data[KEY];
  return n && typeof n === 'object' && !Array.isArray(n) ? n : null;
};

// The family noted for a file of `size` bytes, or null: none, or one that is to be read again.
function read(data, size) {
  const n = noteOf(data);
  return n && n.rules === RULES && n.size === size && Object.hasOwn(Families.LABELS, n.family) ? n.family : null;
}

// The .json's fields without an "sd version" that Bloom wrote.
function without(data) {
  const n = noteOf(data);
  if (!n || !n.sd_version || data['sd version'] !== n.sd_version) return data;
  const { 'sd version': _ours, ...rest } = data;
  return rest;
}

// The fields with the family noted; a LoRA's "sd version", which Forge lists LoRAs by, filled when it was empty.
function add(data, family, size, kind) {
  const rest = without(data), preset = kind === 'lora' && Civitai.isEmpty('sd version', rest['sd version']) ? Families.presetOf(family) : null;
  return { ...rest, ...(preset ? { 'sd version': preset } : {}), [KEY]: { family, size, rules: RULES, ...(preset ? { sd_version: preset } : {}) } };
}

module.exports = { read, without, add };

// Base-model families: which LoRAs belong with a workflow. The table is John's LoRA Info extension's (lora_info_core/families.py,
// his rules of 2026-11-06 and 11-07): Krea 2 with Krea 2 Turbo, Illustrious with NoobAI, Pony and SDXL each on their own, and a
// family trained on from another takes the other's LoRAs too (an SDXL LoRA works on Illustrious and Pony, not the other way).
// A LoRA whose family is not known is never hidden. Pure; tests/families.test.js.
'use strict';

const FAMILIES = {
  krea2: ['krea 2', 'krea 2 turbo'],
  illustrious: ['illustrious', 'noobai'],
  pony: ['pony'],
  sdxl: ['sdxl 0.9', 'sdxl 1.0', 'sdxl 1.0 lcm', 'sdxl lightning', 'sdxl hyper', 'sdxl turbo'],
  sd1: ['sd 1.4', 'sd 1.5', 'sd 1.5 lcm', 'sd 1.5 hyper'],
  moss: ['moss image'],
  qwen21: ['qwen 2.1'],
  klein: ['flux.2 klein 4b', 'flux.2 klein 4b-base', 'flux.2 klein 9b', 'flux.2 klein 9b-base'],
  anima: ['anima'],
  // Video models: Bloom has no workflow for them, so they stand in no Model list of another family (John, 2026-12-13).
  wan: ['wan video', 'wan video 1.3b t2v', 'wan video 14b t2v', 'wan video 14b i2v 480p', 'wan video 14b i2v 720p', 'wan video 2.2 ti2v-5b', 'wan video 2.2 i2v-a14b',
    'wan video 2.2 t2v-a14b', 'wan video 2.5 t2v', 'wan video 2.5 i2v', 'wan video 2.7', 'wan video 3.0'],
};
const LABELS = {
  krea2: 'Krea 2', illustrious: 'Illustrious and NoobAI', pony: 'Pony', sdxl: 'SDXL', sd1: 'SD 1.5', moss: 'MOSS Image',
  qwen21: 'Qwen 2.1', klein: 'Flux.2 Klein', anima: 'Anima', wan: 'Wan (video)',
};
const PARENTS = { illustrious: 'sdxl', pony: 'sdxl' };
// Forge's "sd version" of a LoRA, when Civitai's base model is not known. Forge's xl holds SDXL, Illustrious and Pony alike, so it
// says no family.
const SD_VERSIONS = { krea: 'krea2', moss: 'moss', qwen21: 'qwen21', klein: 'klein' };

// The architecture a GGUF file's header says (general.architecture), where it means one family: "flux" is Flux.1 and Flux.2 alike.
const ARCHITECTURES = { wan: 'wan', krea2: 'krea2' };
const ofArchitecture = (name) => (Object.prototype.hasOwnProperty.call(ARCHITECTURES, name) ? ARCHITECTURES[name] : null);

const BY_BASE = Object.fromEntries(Object.entries(FAMILIES).flatMap(([family, bases]) => bases.map((b) => [b, family])));

// The family of a Civitai base model, or null.
const ofBase = (base) => (typeof base === 'string' ? BY_BASE[base.trim().toLowerCase()] || null : null);

// The family of a LoRA from its info file (Forge's .json beside it): Civitai's base model first, then Forge's "sd version".
function ofLora(info) {
  const i = info || {};
  const lookup = i.civitai_lookup || i.lora_info || {}; // lora_info: LoRA Info's record before it was renamed
  return ofBase(lookup.base_model) || SD_VERSIONS[String(i['sd version'] || '').toLowerCase()] || null;
}

// Whether a LoRA of `lora` family belongs with a workflow of `workflow` family: the same, or the one the workflow's was trained on
// from. Unknown on either side: yes.
const matches = (lora, workflow) => !lora || !workflow || !FAMILIES[workflow] || lora === workflow || lora === PARENTS[workflow];

const label = (family) => LABELS[family] || family || '';

// The workflow families a LoRA or model of `family` belongs with (matches), for the gallery's Family filter; null when its family
// is not known, for it is never hidden.
const fitting = (family) => (family ? Object.keys(FAMILIES).filter((w) => matches(family, w)) : null);

// Forge's presets (config.json: forge_preset, and the keys forge_checkpoint_<preset> ...): the family each is, or null.
const PRESETS = { sd: 'sd1', xl: 'sdxl', krea: 'krea2', moss: 'moss', anima: 'anima', klein: 'klein', qwen21: 'qwen21' };
const ofPreset = (preset) => (typeof preset === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, preset) ? PRESETS[preset] : null);

module.exports = { FAMILIES, LABELS, PARENTS, ofBase, ofArchitecture, ofLora, matches, label, fitting, ofPreset };

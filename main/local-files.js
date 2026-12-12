// A workflow from somebody else names files as they lie on that computer (docs/bloom-custom-nodes.md). Two things are put right here:
// a file that is here in another folder is taken from there (once, when the workflow is loaded), and a LoRA that is not here is left
// out of the run, as ComfyUI would refuse the whole workflow for it (each run, so that it counts as soon as it is on the computer).
// Pure; tests/local-files.test.js.
'use strict';

const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[1] === 'number';
const base = (name) => String(name).split(/[\\/]/).pop().toLowerCase();

// The one name in `options` that is the same file in another folder, or null: none, or more than one.
function elsewhere(name, options) {
  const same = options.filter((o) => typeof o === 'string' && base(o) === base(name));
  return same.length === 1 ? same[0] : null;
}

// A node pack's own LoRA rows in a field, if it has any: { rows: [{ name, on, rename(name), off() }], put() } with put writing them
// back. Two ways are known: a list kept as JSON text, [{ name, enabled }] (AusBoss), and an object per field, { lora, on } (rgthree).
function rowsIn(node, input) {
  const v = node.inputs[input];
  if (typeof v === 'string' && /^\s*\[/.test(v)) {
    let list;
    try { list = JSON.parse(v); } catch { return null; }
    if (!Array.isArray(list) || !list.length || !list.every((r) => r && typeof r.name === 'string' && typeof r.enabled === 'boolean')) return null;
    return {
      rows: list.map((r) => ({ name: r.name, on: r.enabled, rename: (name) => { r.name = name; }, off: () => { r.enabled = false; } })),
      put: () => { node.inputs[input] = JSON.stringify(list); },
    };
  }
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.lora === 'string' && typeof v.on === 'boolean') {
    return { rows: [{ name: v.lora, on: v.on, rename: (name) => { v.lora = name; }, off: () => { v.on = false; } }], put: () => {} };
  }
  return null;
}

// The files `graph` names that are here under the same name in another folder, put in it. optionsOf(class, input): the names
// ComfyUI offers for a field, or null; loras: the LoRAs it has. The graph is changed.
function relocate(graph, optionsOf, loras) {
  for (const node of Object.values(graph)) {
    for (const [input, v] of Object.entries(node.inputs)) {
      const rows = rowsIn(node, input);
      if (rows) {
        for (const r of rows.rows) {
          const here = !loras.includes(r.name) && elsewhere(r.name, loras);
          if (here) r.rename(here);
        }
        rows.put();
      } else if (typeof v === 'string' && v) {
        const options = optionsOf(node.class_type, input);
        const here = options && !options.includes(v) && elsewhere(v, options);
        if (here) node.inputs[input] = here;
      }
    }
  }
}

// ComfyUI's own LoRA loaders, with the input each of their outputs passes on when the LoRA is left out.
const LOADERS = { LoraLoader: ['model', 'clip'], LoraLoaderModelOnly: ['model'] };

// Leaves the LoRAs that are not in `loras` out of `graph` (a job's copy): a pack's row is turned off, and a loader of ComfyUI's is
// taken out, with what it was given going on to what it fed. Returns their names.
function leaveOut(graph, loras) {
  const gone = new Set();
  for (const [id, node] of Object.entries(graph)) {
    for (const input of Object.keys(node.inputs)) {
      const rows = rowsIn(node, input);
      if (!rows) continue;
      const missing = rows.rows.filter((r) => r.on && !loras.includes(r.name));
      for (const r of missing) { r.off(); gone.add(r.name); }
      if (missing.length) rows.put();
    }
    const through = Object.prototype.hasOwnProperty.call(LOADERS, node.class_type) && LOADERS[node.class_type];
    const name = node.inputs.lora_name;
    if (!through || typeof name !== 'string' || loras.includes(name) || !through.every((input) => isLink(node.inputs[input]))) continue;
    for (const user of Object.values(graph)) {
      for (const [input, v] of Object.entries(user.inputs)) if (isLink(v) && String(v[0]) === id && through[v[1]]) user.inputs[input] = node.inputs[through[v[1]]].slice();
    }
    delete graph[id];
    gone.add(name);
  }
  return [...gone];
}

module.exports = { relocate, leaveOut };

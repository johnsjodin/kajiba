// A loaded workflow's own controls (docs/bloom-custom-nodes.md): the fields of its nodes, a node pack's among them, that Create shows
// in a column beside Bloom's own. ComfyUI describes every field in /object_info (type, bounds, choices, help text), so Bloom needs to
// know nothing of the pack. Which of them show is chosen in Load workflow, with those the workflow's author put forward ticked: a
// subgraph's named inputs, nodes that are only a value, and the boxes for a picture. Pure; tests/own-controls.test.js.
//
// One in the workflow's file: { at: [{ node, input }], type, label, tip, min, max, step, multiline }. `at` is a list since a subgraph's
// one input may feed several fields, which then get the same value.
'use strict';

const TYPES = ['int', 'float', 'bool', 'choice', 'text', 'picture'];
const MOST = 64;      // controls in one workflow: far more than the column has room for
const MOST_PICTURES = 8; // each is held while its job waits (main/runner.js MAX_HELD)
const MAX_LABEL = 80;
const MAX_TIP = 600;
const MAX_TEXT = 100000;
const MAX_LISTED = 500;  // fields in Load workflow's list (a file is somebody else's; AusBoss's longest has 115)
const MAX_STEPS = 10000; // links followed for one file's subgraph inputs
// A field for a key is not shown: what a control says goes into the picture's file and Bloom's saved settings, in plain text.
const SECRET = /api[-_ ]?key|passw|secret|credential|token(?![a-z])/i;

const VALUE = /^(value|text|string|number|int|float|boolean)$/i; // the one field of a node that is only a value

const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[1] === 'number';
const own = (o, key) => Object.prototype.hasOwnProperty.call(o || {}, key);
// What one is called between the page and the main process, and where the page keeps its value.
const idOf = (c) => c.at[0].node + '.' + c.at[0].input;

// "crop_aspect_ratio" as a person would write it.
const plain = (name) => {
  const s = String(name).replace(/_+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
// What the author called a node: "Boolean - Swap the whole body" is "Swap the whole body", what comes after the kind of node.
const called = (title) => plain(String(title).split(' - ').slice(1).join(' - ') || title);
const titleOf = (node) => String((node._meta && node._meta.title) || node.class_type);

// ComfyUI's description of a node's field, or null.
function specOf(info, type, input) {
  const i = (own(info, type) && info[type].input) || {};
  return own(i.required, input) ? i.required[input] : own(i.optional, input) ? i.optional[input] : null;
}

// What kind of control a field is, from its description and the value the workflow has in it, or null: not one a person sets (a
// link's, a list a pack's own page draws and keeps as JSON, a kind Bloom does not know).
function typeOf(spec, value, input) {
  if (!Array.isArray(spec)) return null;
  const more = spec[1] || {};
  if (more.forceInput || more.hidden) return null;
  if (more.image_upload) return typeof value === 'string' ? 'picture' : null;
  if (Array.isArray(spec[0]) || (spec[0] === 'COMBO' && Array.isArray(more.options))) return typeof value === 'string' ? 'choice' : null;
  if (spec[0] === 'INT') return Number.isInteger(value) ? 'int' : null;
  if (spec[0] === 'FLOAT') return Number.isFinite(value) ? 'float' : null;
  if (spec[0] === 'BOOLEAN') return typeof value === 'boolean' ? 'bool' : null;
  if (spec[0] === 'STRING') return typeof value === 'string' && !SECRET.test(input) && !isData(value) ? 'text' : null;
  return null;
}
function isData(text) {
  if (!/^\s*[[{]/.test(text)) return false;
  try { return typeof JSON.parse(text) === 'object'; } catch { return false; }
}

// The inputs a workflow in ComfyUI's own form gives its subgraphs with a box to fill in: [{ label, group, at: [{ node, input }] }].
// The author named them, and the API form has lost both the names and that they were put forward. A node in a subgraph is
// "outer:inner" there. `text`: the file's; anything that is not that form has none.
function hints(text) {
  let g;
  try { g = JSON.parse(text); } catch { return []; }
  if (!g || !Array.isArray(g.nodes)) return [];
  const subs = new Map(((g.definitions && Array.isArray(g.definitions.subgraphs)) ? g.definitions.subgraphs : []).filter((s) => s && s.id).map((s) => [String(s.id), s]));
  // A subgraph's nodes by id, and what each of its inputs feeds in it, worked out once.
  const insides = new Map();
  const inside = (sub) => {
    if (!insides.has(sub)) {
      const nodes = new Map((sub.nodes || []).filter(Boolean).map((n) => [String(n.id), n])), feeds = new Map();
      for (const l of sub.links || []) {
        if (!l || l.origin_id !== -10) continue;
        if (!feeds.has(l.origin_slot)) feeds.set(l.origin_slot, []);
        feeds.get(l.origin_slot).push(l);
      }
      insides.set(sub, { nodes, feeds });
    }
    return insides.get(sub);
  };
  // The fields a subgraph's input `slot` ends in, through subgraphs in it, into `out`. path: the subgraphs it is in, since a file may
  // say that one holds itself; steps: what one file may take in all, since each may feed the next many times.
  let steps = 0;
  const ends = (sub, slot, prefix, path, out) => {
    const { nodes, feeds } = inside(sub);
    for (const l of feeds.get(slot) || []) {
      if (++steps > MAX_STEPS) return out;
      const node = nodes.get(String(l.target_id)), at = node && (node.inputs || [])[l.target_slot];
      if (!at) continue;
      const deeper = subs.get(String(node.type));
      if (!deeper) out.push({ node: prefix + node.id, input: String(at.name) });
      else if (!path.includes(deeper)) ends(deeper, l.target_slot, prefix + node.id + ':', [...path, deeper], out);
    }
    return out;
  };
  const found = [];
  for (const n of g.nodes) {
    const sub = n && subs.get(String(n.type));
    if (!sub) continue;
    (n.inputs || []).forEach((i, slot) => {
      if (!i || !i.widget || (i.link !== null && i.link !== undefined)) return;
      const at = ends(sub, slot, n.id + ':', [sub], []);
      if (at.length) found.push({ label: plain(i.label || i.name), group: String(n.title || sub.name || ''), at });
    });
  }
  return found;
}

// Every field of `graph` that could be a control of the workflow's own, in the order the list shows them: what the author put
// forward, then the rest, node by node. [{ at, type, label, group, value, tip, min, max, step, multiline, on }]; `on`: ticked at first.
// reach: the nodes that feed the pictures (a field elsewhere changes nothing); skip: the nodes that only save them, whose fields do
// nothing in Bloom; taken: the fields Bloom's own controls set.
function find(graph, info, { forward = [], reach, skip = [], taken = [] }) {
  const same = (a, b) => a.node === b.node && a.input === b.input;
  const usable = (f) => own(graph, f.node) && reach.has(f.node) && !skip.includes(f.node) && own(graph[f.node].inputs, f.input) && !taken.some((t) => same(t, f));
  const describe = (f) => {
    const node = graph[f.node], value = node.inputs[f.input], spec = specOf(info, node.class_type, f.input);
    const type = isLink(value) ? null : typeOf(spec, value, f.input);
    if (!type) return null;
    const more = spec[1] || {}, out = { type, value, tip: String(more.tooltip || '').slice(0, MAX_TIP) };
    if (type === 'int' || type === 'float') {
      for (const key of ['min', 'max', 'step']) if (Number.isFinite(more[key])) out[key] = more[key];
    }
    if (type === 'text' && more.multiline) out.multiline = true;
    return out;
  };
  const list = [], used = new Set(), key = (f) => f.node + '.' + f.input;
  for (const h of forward) {
    if (list.length >= MAX_LISTED) break;
    const at = [...new Map(h.at.map((f) => [key(f), f])).values()].filter((f) => !used.has(key(f)) && usable(f)), first = at.length && describe(at[0]);
    // All of them are the same control: one that is of another kind has its own.
    const alike = first ? at.filter((f) => { const d = describe(f); return d && d.type === first.type; }) : [];
    if (!alike.length) continue;
    list.push({ at: alike, ...first, label: h.label.slice(0, MAX_LABEL), group: h.group.slice(0, MAX_LABEL), on: true });
    for (const f of alike) used.add(key(f));
  }
  for (const [node, n] of Object.entries(graph)) {
    const inputs = Object.keys(n.inputs || {});
    for (const input of inputs) {
      const f = { node, input };
      if (list.length >= MAX_LISTED || used.has(key(f)) || !usable(f)) continue;
      const d = describe(f);
      if (!d) continue;
      // A node that is only a value (Boolean, Integer, Text) or has a box for a picture is there to be set, and its title says what it
      // is. One inside a subgraph ("41:17") the author put out of sight: it is listed, not ticked.
      const value = inputs.length === 1 && VALUE.test(input) && !node.includes(':'), forPicture = d.type === 'picture';
      list.push({ at: [f], ...d, label: (value || forPicture ? called(titleOf(n)) : plain(input)).slice(0, MAX_LABEL), group: titleOf(n).slice(0, MAX_LABEL), on: value || forPicture });
    }
  }
  return list.filter((c) => c.on).concat(list.filter((c) => !c.on));
}

// One as the workflow's file keeps it.
const kept = ({ at, type, label, tip, min, max, step, multiline }) => JSON.parse(JSON.stringify({ at, type, label, tip, min, max, step, multiline }));

// The own controls of a file, checked against its graph: the list, or `bad` is called with what is wrong.
function read(list, graph, bad) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > MOST) bad('its own controls are not a list of at most ' + MOST);
  if (list.filter((c) => c && c.type === 'picture').length > MOST_PICTURES) bad('it has more than at most ' + MOST_PICTURES + ' pictures of its own');
  const ids = new Set();
  return list.map((c, i) => {
    const which = 'its own control ' + (i + 1);
    if (!c || typeof c !== 'object' || !TYPES.includes(c.type) || typeof c.label !== 'string' || !c.label || c.label.length > MAX_LABEL) bad(which + ' has no label or is of no kind Bloom knows');
    if (!Array.isArray(c.at) || !c.at.length || !c.at.every((f) => f && own(graph, f.node) && own(graph[f.node].inputs, f.input))) bad(which + ' points at no field in the graph');
    for (const key of ['min', 'max', 'step']) if (c[key] !== undefined && !Number.isFinite(c[key])) bad(which + ': its ' + key + ' is not a number');
    if (ids.has(idOf(c))) bad(which + ' is there twice');
    ids.add(idOf(c));
    return kept({ ...c, at: c.at.map((f) => ({ node: String(f.node), input: f.input })), tip: String(c.tip || '').slice(0, MAX_TIP), multiline: c.multiline === true || undefined });
  });
}

// The value `v` for the control `c`, checked. list: the names ComfyUI offers for a choice (null: not checked here).
function valueFor(c, v, list = null) {
  if (c.type === 'bool') {
    if (typeof v !== 'boolean') throw new Error(c.label + ' must be on or off');
    return v;
  }
  if (c.type === 'choice') {
    if (typeof v !== 'string' || (list && !list.includes(v))) throw new Error('ComfyUI has no ' + c.label + ' called ' + v);
    return v;
  }
  if (c.type === 'text') {
    if (typeof v !== 'string' || v.length > MAX_TEXT) throw new Error(c.label + ' must be text of at most ' + MAX_TEXT + ' characters');
    return v;
  }
  if (c.type !== 'int' && c.type !== 'float') throw new Error(c.label + ' takes a picture');
  const { min, max } = boundsOf(c), whole = c.type === 'int';
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v))) {
    throw new Error(c.label + ' must be a ' + (whole ? 'whole ' : '') + 'number from ' + min + ' to ' + max);
  }
  return v;
}
// A number's bounds: the field's own, within what a JSON number holds whole (a seed goes to 2^64 in ComfyUI).
const boundsOf = (c) => ({ min: Math.max(-Number.MAX_SAFE_INTEGER, c.min === undefined ? -Infinity : c.min), max: Math.min(Number.MAX_SAFE_INTEGER, c.max === undefined ? Infinity : c.max) });

// Sets the own controls' values in `graph` (a job's copy): values { <id>: value }, pictures { <id>: the uploaded picture's name as
// the node takes it }. One the job says nothing about keeps the workflow's value, and a field Refine or Hires fix feeds from a node
// of its own (main/derive.js) keeps that.
function fill(graph, controls, values = {}, pictures = {}, lists = {}) {
  for (const c of controls) {
    const id = idOf(c), from = c.type === 'picture' ? pictures : values;
    if (!own(from, id)) continue;
    const v = c.type === 'picture' ? String(from[id]) : valueFor(c, from[id], lists[id] || null);
    for (const f of c.at) if (own(graph, f.node) && !isLink(graph[f.node].inputs[f.input])) graph[f.node].inputs[f.input] = v;
  }
}

// The pictures a run needs: the ids of the picture controls whose node feeds the pictures, past the sides ComfyUI's switch leaves out
// (ComfySwitchNode runs only the side it is on, when what it is on is a plain value). One that is not needed still has to be a
// picture ComfyUI can read, or it refuses the whole workflow. graph: a job's, with its values in.
function needed(graph, controls, outputs) {
  const plainly = (v) => {
    if (!isLink(v)) return typeof v === 'boolean' ? v : null;
    const values = Object.values((graph[v[0]] && graph[v[0]].inputs) || {});
    return values.length === 1 && typeof values[0] === 'boolean' ? values[0] : null;
  };
  const seen = new Set(), todo = outputs.map(String);
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id) || !own(graph, id)) continue;
    seen.add(id);
    const node = graph[id], on = node.class_type === 'ComfySwitchNode' ? plainly(node.inputs.switch) : null;
    for (const [input, v] of Object.entries(node.inputs)) {
      if (isLink(v) && !(on !== null && input === (on ? 'on_false' : 'on_true'))) todo.push(String(v[0]));
    }
  }
  return controls.filter((c) => c.type === 'picture' && c.at.some((f) => seen.has(f.node))).map(idOf);
}

// What the page is told of each: what it shows, and the value the workflow has.
const describe = (controls, graph) => controls.map((c) => ({
  id: idOf(c), type: c.type, label: c.label, tip: c.tip || '', multiline: !!c.multiline,
  ...(c.type === 'int' || c.type === 'float' ? { ...boundsOf(c), step: c.step } : {}),
  value: graph[c.at[0].node].inputs[c.at[0].input],
}));

module.exports = { TYPES, VALUE, MOST, MOST_PICTURES, idOf, specOf, hints, find, kept, read, valueFor, boundsOf, fill, needed, describe };

// The rules of a loaded workflow's own controls (Kajiba's docs/bloom-custom-nodes.md): what Load workflow lists under More controls and
// how many have room in Create's column, and what the column's boxes say as a job's values. A control is as main/own-controls.js
// describes it: { id, type (int, float, bool, choice, text, picture), label, tip, multiline, min, max, step, value }. Pure; runs in the
// page and in node tests (tests/own-form.test.js). The column itself is src/own.js.
(function (root) {
  'use strict';

  // The column's heights in pixels, as styles.css draws them (.own-*), each with the gap under it: two pictures side by side with
  // their names under them, a row, and a text of several lines. MOST is what the column has under its heading in John's window
  // (1707 × 889); tests/panels.e2e.test.js measures that a full column fits.
  const PICTURES = 146, ROW = 36, TEXT = 88, MOST = 760;
  function height(controls) {
    const pictures = controls.filter((c) => c.type === 'picture').length;
    return Math.ceil(pictures / 2) * PICTURES + controls.reduce((sum, c) => sum + (c.type === 'picture' ? 0 : c.multiline ? TEXT : ROW), 0);
  }
  const fits = (controls) => height(controls) <= MOST;
  // The first ones that have room, of those ticked at first.
  function firstThatFit(controls) {
    const out = [];
    for (const c of controls) if (fits(out.concat(c))) out.push(c);
    return out;
  }

  // What a field is, at the end of its line in Load workflow: "picture", "off", "list, free", "number, 2", "text".
  function what(c) {
    if (c.type === 'bool') return c.value === 'true' ? 'on' : 'off';
    if (c.type === 'picture' || c.type === 'text') return c.type;
    const kind = c.type === 'choice' ? 'list' : 'number';
    return kind + ', ' + String(c.value).replace(/^"|"$/g, '');
  }

  // The fields under their nodes, in the order the nodes first come: [{ group, items: [{ index, control }] }].
  function groups(own) {
    const out = new Map();
    own.forEach((control, index) => {
      if (!out.has(control.group)) out.set(control.group, { group: control.group, items: [] });
      out.get(control.group).items.push({ index, control });
    });
    return [...out.values()];
  }

  // What the boxes start with: what was last in them (`last`, { <id>: text, or true or false }), where it is of the control's kind,
  // else the workflow's own value. A picture has none: it is chosen each time.
  function values(controls, last) {
    const out = {};
    for (const c of controls) {
      if (c.type === 'picture') continue;
      const kept = last && Object.prototype.hasOwnProperty.call(last, c.id) ? last[c.id] : undefined;
      if (c.type === 'bool') out[c.id] = typeof kept === 'boolean' ? kept : c.value;
      else out[c.id] = typeof kept === 'string' || typeof kept === 'number' ? String(kept) : String(c.value);
    }
    return out;
  }

  // The job's values from the boxes: { own: { <id>: value } }, or { error, id } for the first that is wrong.
  function request(controls, boxes) {
    const own = {};
    for (const c of controls || []) {
      if (c.type === 'picture') continue;
      const v = boxes && Object.prototype.hasOwnProperty.call(boxes, c.id) ? boxes[c.id] : c.value;
      if (c.type === 'bool') own[c.id] = !!v;
      else if (c.type === 'int' || c.type === 'float') {
        const n = Number(String(v).trim());
        if (String(v).trim() === '' || !Number.isFinite(n)) return { error: c.label + ' must be a number', id: c.id };
        if (c.type === 'int' && !Number.isInteger(n)) return { error: c.label + ' must be a whole number', id: c.id };
        if (n < c.min || n > c.max) return { error: c.label + ' must be from ' + c.min + ' to ' + c.max, id: c.id };
        own[c.id] = n;
      } else own[c.id] = String(v);
    }
    return { own };
  }

  // A picture's record (Bloom's own text in its PNG) as PNG Info's rows for this workflow: [{ part, said, boxes }], those it has, of the
  // right kind, in one row, and each text in one of its own (the picture may be a stranger's: a long text must not hide the rest).
  function fromRecord(controls, own) {
    if (!own || typeof own !== 'object') return [];
    const boxes = {}, said = [], texts = [];
    for (const c of controls || []) {
      const v = Object.prototype.hasOwnProperty.call(own, c.id) ? own[c.id] : undefined;
      const right = c.type === 'bool' ? typeof v === 'boolean' : c.type === 'int' || c.type === 'float' ? typeof v === 'number' : c.type !== 'picture' && typeof v === 'string';
      if (!right) continue;
      if (c.type === 'text') { texts.push({ part: c.label, said: v, boxes: { [c.id]: v } }); continue; }
      boxes[c.id] = c.type === 'bool' ? v : String(v);
      said.push(c.label + ' ' + (c.type === 'bool' ? (v ? 'on' : 'off') : v));
    }
    return (said.length ? [{ part: 'Workflow controls', said: said.join(', '), boxes }] : []).concat(texts);
  }

  // The lists whose value ComfyUI has not got: their labels with the value. lists: { <id>: [names] or null }.
  function missing(controls, boxes, lists) {
    return (controls || []).filter((c) => c.type === 'choice' && lists && lists[c.id] && !lists[c.id].includes(boxes[c.id])).map((c) => c.label + ' ' + boxes[c.id]);
  }

  const api = { PICTURES, ROW, TEXT, MOST, height, fits, firstThatFit, what, groups, values, request, fromRecord, missing };
  root.BloomOwnForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

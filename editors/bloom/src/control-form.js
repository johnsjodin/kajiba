// ControlNet in From pictures (Kajiba's docs/bloom-pictures.md; Forge's ControlNet units): the rules, with no page. The tab's boxes as
// a job's `control` (main/runner.js controlsOf checks it again), which model is chosen, and a unit read from a picture's infotext.
(function (root) {
  'use strict';

  // Forge's ControlNet defaults: Weight 1, the whole run, Canny's thresholds 100 and 200 of 255 (ComfyUI's 0.4 and 0.8).
  const UNITS = 3; // main/derive.js MAX_CONTROLS
  const DEFAULTS = { model: '', module: 'canny', type: 'auto', weight: '1', start: '0', end: '1', low: '0.4', high: '0.8' };
  const MODULES = { none: 'None', canny: 'Canny', depth: 'Depth' };
  const BOXES = {
    weight: ['Weight', 0, 2], start: ['Start', 0, 1], end: ['End', 0, 1], low: ['Low', 0.01, 0.99], high: ['High', 0.01, 0.99],
  };

  // A box's text as a number in its bounds, or the sentence that says what is wrong.
  function number(field, text) {
    const [name, min, max] = BOXES[field];
    const s = String(text === undefined || text === null ? '' : text).trim();
    const v = Number(s);
    if (s === '' || !Number.isFinite(v)) return { error: name + ' must be a number' };
    if (v < min || v > max) return { error: name + ' must be from ' + min + ' to ' + max };
    return { value: v };
  }

  // The units that go: ticked, with a picture. `pictures` has a place for each unit, null where there is none.
  const going = (units, pictures) => units.map((_, i) => i).filter((i) => units[i].on && pictures[i]);

  // The job's `control` from the units ({ on, model, module, type, weight, start, end, low, high }, the boxes as text) and the pictures
  // (PNG data URLs or null): { control: [...] }, each with its `place` (Forge numbers its units so in the infotext), or { error, unit,
  // field }, the box to mark.
  function request(units, pictures) {
    const control = [];
    for (const i of going(units, pictures)) {
      const one = unit(units[i], pictures[i], 'Picture ' + (i + 1) + '\'s ');
      if (one.error) return { ...one, unit: i };
      control.push({ place: i, ...one.control });
    }
    return { control };
  }
  function unit(form, picture, whose) {
    if (!form.model) return { error: 'ControlNet has no model: ComfyUI\'s controlnet folder has none', field: 'model' };
    const module = form.module in MODULES ? form.module : 'none';
    const out = { image: picture, model: form.model, module, type: form.type || 'auto' };
    for (const [field, key] of [['weight', 'strength'], ['start', 'start'], ['end', 'end']]) {
      const n = number(field, form[field]);
      if (n.error) return { error: whose + n.error, field };
      out[key] = n.value;
    }
    if (out.start >= out.end) return { error: whose + 'Start must be before its End', field: 'start' };
    if (module === 'canny') {
      for (const field of ['low', 'high']) {
        const n = number(field, form[field]);
        if (n.error) return { error: whose + n.error, field };
        out[field] = n.value;
      }
      if (out.low >= out.high) return { error: whose + 'Low must be under its High', field: 'low' };
    }
    return { control: out };
  }

  // The model to show: the one kept, while ComfyUI has it; else the first Union model; else the first; '' for none.
  function model(models, kept) {
    if (kept && models.includes(kept)) return kept;
    return models.find((m) => /union/i.test(m)) || models[0] || '';
  }

  // What was kept, read from the page's storage, as UNITS units: a box that is no text is the default's. One unit alone is what the
  // version before kept.
  function clean(raw) {
    const list = Array.isArray(raw) ? raw : [raw];
    return Array.from({ length: UNITS }, (_, i) => {
      const from = list[i] && typeof list[i] === 'object' ? list[i] : {};
      return { on: from.on !== false, ...Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, typeof from[key] === 'string' ? from[key] : value])) };
    });
  }

  // A picture's "ControlNet 0" and on (Forge's ControlNet, and main/output.js) as a unit's boxes: { form, notes }, the notes being what
  // did not come along; or { error } for a preprocessor Bloom has not got. `offered`: ComfyUI's { models, types }, or null.
  const stem = (file) => String(file).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  function fromInfo(text, offered) {
    const said = {};
    for (const part of String(text).slice(0, 2000).split(',')) {
      const at = part.indexOf(':');
      if (at > 0) said[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
    }
    const form = { ...DEFAULTS }, notes = [], name = said.module || 'None';
    form.module = /^none$/i.test(name) ? 'none' : /^canny$/i.test(name) ? 'canny' : /^depth/i.test(name) ? 'depth' : '';
    if (!form.module) return { error: 'Bloom has no preprocessor ' + name };
    const set = (field, value) => { if (value !== undefined && !number(field, value).error) form[field] = String(Number(value)); };
    set('weight', said.weight);
    set('start', said['guidance start']);
    set('end', said['guidance end']);
    if (form.module === 'canny') for (const [field, key] of [['low', 'threshold a'], ['high', 'threshold b']]) if (said[key] !== undefined) set(field, (Number(said[key]) / 255).toFixed(2));
    const { models = [], types = [] } = offered || {}, wanted = stem((said.model || '').replace(/ \[[0-9a-f]+\]$/i, '') + '.x');
    const model = models.find((m) => stem(m) === wanted);
    if (model) form.model = model;
    else if (wanted && models.length) notes.push(wanted + ' is not on this computer');
    if (said['union type'] && (!types.length || types.includes(said['union type']))) form.type = said['union type'];
    return { form, notes };
  }

  const api = { UNITS, DEFAULTS, MODULES, BOXES, clean, number, going, request, model, fromInfo };
  root.BloomControlForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

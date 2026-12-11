// ControlNet in Create (Kajiba's docs/bloom-generate.md, etapp 5c; Forge's ControlNet unit): the rules, with no page. The tab's
// boxes as a job's `control` (main/runner.js controlOf checks it again), what the group's heading says, and which model is chosen.
(function (root) {
  'use strict';

  // Forge's ControlNet defaults: Weight 1, the whole run, Canny's thresholds 100 and 200 of 255 (ComfyUI's 0.4 and 0.8).
  const DEFAULTS = { on: false, model: '', module: 'canny', type: 'auto', weight: '1', start: '0', end: '1', low: '0.4', high: '0.8' };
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

  // The job's `control` from the form ({ model, module, type, weight, start, end, low, high }, as text) and the picture (a PNG data
  // URL, or null): { control } or { error, field }, field being the box to mark ('picture' and 'model' are no boxes to type in).
  function request(form, picture) {
    if (!picture) return { error: 'ControlNet is on but has no picture: pick one, or take From Edit', field: 'picture' };
    if (!form.model) return { error: 'ControlNet has no model: ComfyUI\'s controlnet folder has none', field: 'model' };
    const module = form.module in MODULES ? form.module : 'none';
    const out = { image: picture, model: form.model, module, type: form.type || 'auto' };
    for (const [field, key] of [['weight', 'strength'], ['start', 'start'], ['end', 'end']]) {
      const n = number(field, form[field]);
      if (n.error) return { error: 'ControlNet\'s ' + n.error, field };
      out[key] = n.value;
    }
    if (out.start >= out.end) return { error: 'ControlNet\'s Start must be before its End', field: 'start' };
    if (module === 'canny') {
      for (const field of ['low', 'high']) {
        const n = number(field, form[field]);
        if (n.error) return { error: 'Canny\'s ' + n.error, field };
        out[field] = n.value;
      }
      if (out.low >= out.high) return { error: 'Canny\'s Low must be under its High', field: 'low' };
    }
    return { control: out };
  }

  // What the group's heading says while it is on: the preprocessor and the weight, or what is missing.
  function what(on, form, picture) {
    if (!on) return '';
    if (!picture) return 'no picture';
    const w = number('weight', form.weight);
    return (MODULES[form.module] || 'None') + (w.error ? '' : ' ' + w.value);
  }

  // The model to show: the one kept, while ComfyUI has it; else the first Union model; else the first; '' for none.
  function model(models, kept) {
    if (kept && models.includes(kept)) return kept;
    return models.find((m) => /union/i.test(m)) || models[0] || '';
  }

  const api = { DEFAULTS, MODULES, number, request, what, model };
  root.BloomControlForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

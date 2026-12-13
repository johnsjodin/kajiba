// PNG Info in Bloom's Generate mode (Kajiba's docs/bloom-generate.md, varv 5): a picture's infotext, as Forge writes it (and
// Bloom: main/output.js), read part by part, and what each part becomes in Bloom: a box, the workflow the model belongs to, or
// "not in Bloom". Bloom's own pictures also carry the job they were made with (the text "kajiba"), which gives back the template,
// the styles and the LoRA rows exactly. Pure: tests/png-info.test.js. main/output.js takes Forge's sampler names from here.
(function (root) {
  'use strict';
  const Prompt = root.BloomPrompt || require('./prompt.js');
  const OwnForm = root.BloomOwnForm || require('./own-form.js');
  const Control = root.BloomControlForm || require('./control-form.js');

  // ComfyUI's names for samplers and schedulers as Forge writes them.
  const SAMPLERS = {
    euler: 'Euler', euler_ancestral: 'Euler a', heun: 'Heun', dpm_2: 'DPM2', dpm_2_ancestral: 'DPM2 a', lms: 'LMS', dpm_fast: 'DPM fast',
    dpm_adaptive: 'DPM adaptive', dpmpp_2s_ancestral: 'DPM++ 2S a', dpmpp_sde: 'DPM++ SDE', dpmpp_2m: 'DPM++ 2M', dpmpp_2m_sde: 'DPM++ 2M SDE',
    dpmpp_3m_sde: 'DPM++ 3M SDE', ddim: 'DDIM', uni_pc: 'UniPC', lcm: 'LCM', restart: 'Restart',
  };
  const SCHEDULERS = { simple: 'Simple', normal: 'Normal', karras: 'Karras', exponential: 'Exponential', sgm_uniform: 'SGM Uniform', ddim_uniform: 'DDIM', beta: 'Beta' };
  // ComfyUI's LatentUpscale methods as Forge names its latent upscalers (modules/shared.py latent_upscale_modes: its "Latent" is
  // bilinear); the ones Forge has not got are named the same way.
  const LATENT_UPSCALERS = { bilinear: 'Latent', bicubic: 'Latent (bicubic)', 'nearest-exact': 'Latent (nearest-exact)', area: 'Latent (area)', bislerp: 'Latent (bislerp)' };
  // ComfyUI's name for a name Forge wrote, or null.
  const comfyName = (table, forge) => Object.keys(table).find((k) => table[k].toLowerCase() === String(forge).trim().toLowerCase()) || null;

  const stem = (file) => String(file || '').replace(/^.*[\\/]/, '').replace(/\.(safetensors|gguf|ckpt|pt|pth|bin|sft)$/i, '');

  // Forge's parse_generation_parameters: the prompt's lines, "Negative prompt:" and the lines after it, and the last line as
  // "Name: value, ..." when it has three of them or more (a value with a comma is in JSON quotes).
  // The name is at most 64 characters (Forge's are under 30): without a bound, each start in a long line without a colon scanned to
  // its end, and a picture with a few hundred KB of text froze the page (codecheck 2026-12-09, security 2). For the same reason it does
  // not begin with the spaces before a name, and a LoRA tag (below) ends at the next "<" (2026-12-13).
  const PARAM = /(\w[\w \-/]{1,63}):\s*("(?:\\.|[^\\"])+"|[^,]*)(?:,|$)/g;
  function parse(text) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').trim().split('\n');
    const last = lines[lines.length - 1] || '';
    const found = [...last.matchAll(PARAM)];
    const params = [];
    let body = lines;
    if (found.length >= 3) {
      body = lines.slice(0, -1);
      for (const m of found) {
        let v = m[2].trim();
        if (v.startsWith('"') && v.endsWith('"')) {
          try { v = JSON.parse(v); } catch { /* left as it is, as Forge does */ }
        }
        params.push([m[1].trim(), v]);
      }
    }
    const prompt = [], negative = [];
    let inNegative = false;
    for (const line of body) {
      if (!inNegative && line.startsWith('Negative prompt:')) {
        inNegative = true;
        negative.push(line.slice('Negative prompt:'.length).trim());
      } else (inNegative ? negative : prompt).push(line);
    }
    return { prompt: prompt.join('\n').trim(), negative: negative.join('\n').trim(), params };
  }

  // What each part of a picture's texts becomes, and the workflow it goes to.
  // texts: { parameters, kajiba } from the PNG. ctx: { current (a workflow's name), workflows: [{ name, values }] (described),
  //   lists: { <workflow name>: { model, vae, sampler, scheduler: [names] } } for the workflows ComfyUI's lists are known for }.
  // Returns { target, rows: [{ part, value, becomes, set (the values it gives, or null), on }], loras, styles } or { error }.
  function plan(texts, ctx) {
    const t = texts || {};
    if (!t.parameters && !t.kajiba) return { error: 'This picture has no settings in it: no infotext from Forge, ComfyUI or Bloom' };
    let own = null;
    try { own = t.kajiba ? JSON.parse(t.kajiba) : null; } catch { own = null; }
    const p = parse(t.parameters || '');
    const get = (name) => (p.params.find(([n]) => n === name) || [])[1];
    const lists = ctx.lists || {};
    const hasModel = (name, model) => ((lists[name] || {}).model || []).some((f) => stem(f) === stem(model));
    const named = (name) => ctx.workflows.find((w) => w.name === name);

    // The workflow: the one Bloom made it with; else one whose default model it is (the current one first), since ComfyUI lists all
    // of diffusion_models for each workflow that loads one (uicheck 2026-12-09: a Krea picture went to Anima); else the current one
    // when it lists the model, else the first that does.
    const madeWith = (own && own.workflow) || get('Workflow');
    const model = get('Model');
    const ownsModel = (w) => !!w && hasModel(w.name, model) && typeof (w.values || {}).model === 'string' && stem(w.values.model) === stem(model);
    let target = ctx.current, why = '';
    if (madeWith && named(madeWith)) {
      target = madeWith;
      why = 'the workflow it was made with';
    } else if (model && !ownsModel(named(ctx.current))) {
      const other = ctx.workflows.find(ownsModel) || (hasModel(ctx.current, model) ? null : ctx.workflows.find((w) => hasModel(w.name, model)));
      if (other) {
        target = other.name;
        why = 'the workflow that has its model';
      }
    }
    const wf = named(target) || { values: {} };
    const has = (key) => Object.prototype.hasOwnProperty.call(wf.values || {}, key);
    const list = (key) => (lists[target] || {})[key] || null;

    const rows = [];
    const row = (part, value, becomes, set) => rows.push({ part, value: String(value), becomes, set: set || null, on: !!set });
    const notHere = (part, value) => row(part, value, 'Not in this workflow');

    // The prompt: Bloom's own template (before styles, tags and wildcards), else Dynamic Prompts' Template, else the prompt.
    const template = own && own.template ? own.template : null;
    const prompt = template ? template.prompt : get('Template') !== undefined ? get('Template') : p.prompt;
    const negative = template ? template.negative : get('Negative Template') !== undefined ? get('Negative Template') : p.negative;
    const tags = /<lora:[^<>]+>/i.test(prompt);
    row('Prompt', prompt, 'Prompt' + (tags ? ', its LoRA tags as rows' : ''), { prompt });
    if (negative) (has('negative') ? row('Negative prompt', negative, 'Negative', { negative }) : notHere('Negative prompt', negative));
    // A row's chosen trigger words as a row may keep them (a picture's text can bring any number; security review 2026-12-11, S1).
    const loras = (template && Array.isArray(template.loras) ? template.loras : []).map(Prompt.cleanRow);
    const styles = own && Array.isArray(own.styles) ? own.styles.map(String) : [];
    // A row with trigger words chosen in the gallery says them: "Eve 0.8 (red dress, hat)".
    const chosen = (r) => (r.words ? ' (' + r.words.join(', ') + ')' : '');
    if (loras.length) row('LoRAs', loras.map((r) => stem(r.name) + ' ' + r.weight + chosen(r)).join(', '), 'LoRA rows', { loras });
    if (styles.length) row('Styles', styles.join(', '), 'Styles', { styles });
    // The workflow's own controls (src/own-form.js), which only a picture made with the same workflow can fill.
    if (own && own.workflow === target) for (const r of OwnForm.fromRecord(wf && wf.own, own.own)) row(r.part, r.said, 'The workflow\'s own controls', { own: r.boxes });

    const number = (key, label, v) => (has(key) ? row(label, v, label === 'Seed' ? null : label, { [key]: Number(v) }) : notHere(label, v));
    // Hires fix: Forge's keys for its second pass, with Denoising strength as its denoise; a picture without them had it off. The
    // workflow takes it where Bloom can put a second pass after its sampler (ctx.hiresFits: BloomGenForm.hiresFits).
    const hiresOn = p.params.some(([n]) => n === 'Hires upscale' || n === 'Hires resize' || n === 'Hires upscaler');
    const fits = ctx.hiresFits ? ctx.hiresFits(wf) : false;
    const hr = (label, v, becomes, set) => (fits ? row(label, v, becomes, set) : notHere(label, v));
    // What Forge leaves out is the first pass's (infotext_utils: "Use same sampler", an empty Hires prompt); the rows after say more.
    if (hiresOn) hr('Hires fix', 'on', 'Hires fix on', { hr_on: true, hr_sampler: '', hr_scheduler: '', hr_prompt: '', hr_negative: '' });
    else if (fits && p.params.length) row('Hires fix', 'not used', 'Hires fix off', { hr_on: false });
    const hrChoice = (label, v, key, table) => {
      const name = comfyName(table, v) || v;
      if (!has(key)) return notHere(label, v);
      if (list(key) && !list(key).includes(name)) return row(label, v, 'Not in ComfyUI');
      return hr(label, v, label + ' ' + name, { ['hr_' + key]: name });
    };
    detailer();
    for (const [part, v] of p.params) {
      if (/^ADetailer /.test(part)) continue; // detailer()
      if (part === 'Hires upscale') hr(part, v, 'Upscale by ' + v, { hr_scale: Number(v), hr_width: 0, hr_height: 0 });
      else if (part === 'Hires resize') {
        const m = /^(\d+)x(\d+)$/.exec(v);
        if (m) hr(part, v, 'Width to and Height to', { hr_width: Number(m[1]), hr_height: Number(m[2]) });
        else notHere(part, v);
      } else if (part === 'Hires steps') hr(part, v, 'Hires steps', { hr_steps: Number(v) });
      else if (part === 'Hires CFG Scale') hr(part, v, 'Hires CFG', { hr_cfg: Number(v) });
      else if (part === 'Denoising strength' && hiresOn) hr(part, v, 'Hires denoise', { hr_denoise: Number(v) });
      else if (part === 'Hires prompt' || part === 'Hires negative prompt') {
        const key = part === 'Hires prompt' ? 'prompt' : 'negative';
        if (has(key)) hr(part, v, part === 'Hires prompt' ? 'Hires prompt' : 'Hires negative', { ['hr_' + key]: v });
        else notHere(part, v);
      } else if (part === 'Hires sampler') hrChoice(part, v, 'sampler', SAMPLERS);
      else if (part === 'Hires schedule type') hrChoice(part, v, 'scheduler', SCHEDULERS);
      else if (part === 'Hires upscaler') {
        const method = comfyName(LATENT_UPSCALERS, v);
        const models = ((lists[target] || {}).hires || {}).models;
        const file = (models || []).find((f) => stem(f) === stem(v));
        if (method) hr(part, v, 'Upscaler ' + v, { hr_upscaler: 'latent:' + method });
        else if (file) hr(part, v, 'Upscaler ' + stem(file), { hr_upscaler: 'model:' + file });
        else if (fits) row(part, v, models ? 'Not on this computer' : 'Not known until ComfyUI is ready');
        else notHere(part, v);
      } else rest(part, v);
    }
    return { target, rows, loras, styles };

    // ADetailer's keys (ADetailer-Neo args.py; " 2nd" and on for the later passes) as the Detailer's passes, in one row. The finder is
    // a SAM 3 model ComfyUI has: the same, or for one of ADetailer's YOLO models (face_yolov8n) the first, with its word. A picture
    // without the keys had it off. The Detailer's settings are the same for every workflow (src/detailer.js).
    function detailer() {
      const passes = [];
      for (const [part, v] of p.params) {
        const m = /^ADetailer (.+?)(?: (\d+)(?:st|nd|rd|th))?$/.exec(part);
        if (!m) continue;
        const i = m[2] ? Number(m[2]) - 1 : 0;
        if (i < 0 || i > 19) continue;
        (passes[i] = passes[i] || {})[m[1]] = v;
      }
      const found = passes.filter((q) => q && q.model && q.model !== 'None');
      if (!found.length) {
        if (p.params.length) row('ADetailer', 'not used', 'Detailer off', { detailer: { on: false } });
        return;
      }
      const sam = (lists[target] || {}).detect;
      const out = [], said = [];
      for (const q of found.slice(0, 4)) {
        const yolo = /^(face|hand|person)_yolo/i.exec(q.model);
        const file = (sam || []).find((f) => stem(f) === stem(q.model)) || (sam || [])[0] || '';
        const words = q['model classes'] || (yolo ? yolo[1].toLowerCase() : '');
        const pass = { on: true, model: file, words };
        const text = { prompt: 'prompt', negative: 'negative prompt', confidence: 'confidence', grow: 'dilate erode', blur: 'mask blur', denoise: 'denoising strength', padding: 'inpaint padding', top: 'mask only top k' };
        for (const [key, name] of Object.entries(text)) if (q[name] !== undefined) pass[key] = String(q[name]);
        if (q['use separate steps'] === 'True' && q.steps) pass.steps = String(q.steps);
        if (q['use separate CFG scale'] === 'True' && q['CFG scale']) pass.cfg = String(q['CFG scale']);
        if (q['use separate sampler'] === 'True' && q.sampler) pass.sampler = comfyName(SAMPLERS, q.sampler) || q.sampler;
        if (q['use separate checkpoint'] === 'True' && q.checkpoint) {
          pass.checkpoint = ((lists[target] || {}).model || []).find((f) => stem(f) === stem(q.checkpoint)) || q.checkpoint;
        }
        out.push(pass);
        said.push((words || '?') + (file && stem(file) !== stem(q.model) ? ' (' + q.model + ' found by ' + stem(file) + ')' : ''));
      }
      row('ADetailer', found.map((q) => q['model classes'] || q.model).join(', '), 'Detailer on: ' + said.join(', '), { detailer: { on: true, passes: out } });
    }

    // A ControlNet unit: the settings of that picture in From pictures. The picture itself is in no file.
    function controlNet(part, v) {
      const i = Number(part.slice('ControlNet '.length)), got = Control.fromInfo(v, (lists[target] || {}).control);
      if (i >= Control.UNITS) return row(part, v, 'From pictures has room for ' + Control.UNITS);
      if (got.error) return row(part, v, got.error);
      row(part, v, 'From pictures, ControlNet, Picture ' + (i + 1) + ', without the picture' + got.notes.map((n) => '. ' + n).join(''), { control: { [i]: got.form } });
    }

    function rest(part, v) {
      if (part === 'Steps') number('steps', 'Steps', v);
      else if (part === 'CFG scale') number('cfg', 'CFG', v);
      else if (part === 'Batch size') number('batch', 'Batch', v);
      else if (part === 'Seed') {
        if (!has('seed')) notHere(part, v);
        else row(part, v, own || /^Kajiba Bloom/.test(get('Version') || '') ? 'Seed' : 'Seed. The picture will not be the same: ComfyUI makes other noise than Forge for a seed', { seed: Number(v) });
      } else if (part === 'Size') {
        const m = /^(\d+)x(\d+)$/.exec(v);
        if (m && has('width')) row(part, v, 'Width and Height', { width: Number(m[1]), height: Number(m[2]) });
        else notHere(part, v);
      } else if (part === 'Sampler' || part === 'Schedule type') {
        const key = part === 'Sampler' ? 'sampler' : 'scheduler';
        const name = comfyName(key === 'sampler' ? SAMPLERS : SCHEDULERS, v) || v;
        if (!has(key)) notHere(part, v);
        else if (list(key) && !list(key).includes(name)) row(part, v, 'Not in ComfyUI');
        else row(part, v, (key === 'sampler' ? 'Sampler ' : 'Scheduler ') + name, { [key]: name });
      } else if (part === 'Model' || part === 'VAE') {
        const key = part === 'Model' ? 'model' : 'vae';
        const file = (list(key) || []).find((f) => stem(f) === stem(v));
        if (!has(key)) notHere(part, v);
        else if (file) row(part, v, part + ' ' + stem(file) + (key === 'model' && why ? ', in ' + target + ' (' + why + ')' : ''), { [key]: file });
        else row(part, v, list(key) ? 'Not on this computer' : 'Not known until ComfyUI is ready');
      } else if (part === 'Workflow') row(part, v, why === 'the workflow it was made with' ? 'Workflow ' + target : (ctx.elsewhere || []).includes(v) ? 'Made in From pictures, where this workflow is' : 'Bloom has no workflow called ' + v);
      else if (part === 'Template' || part === 'Negative Template') row(part, v, 'The ' + (part === 'Template' ? 'prompt' : 'negative') + ' above');
      else if (/^ControlNet \d+$/.test(part)) controlNet(part, v);
      else row(part, v, 'Not in Bloom');
    }
  }

  // The values the ticked rows give: { values, loras, styles, detailer, own, control }; `only` takes only the prompt's rows (Prompt only).
  function picked(rows, only) {
    const values = {};
    let loras = null, styles = null, detailer = null, own = null, control = null;
    for (const r of rows) {
      if (!r.set || !r.on) continue;
      if (only && !('prompt' in r.set || 'negative' in r.set || 'loras' in r.set || 'styles' in r.set)) continue;
      for (const [k, v] of Object.entries(r.set)) {
        if (k === 'loras') loras = v;
        else if (k === 'styles') styles = v;
        else if (k === 'detailer') detailer = v;
        else if (k === 'own') own = { ...own, ...v };
        else if (k === 'control') control = { ...control, ...v };
        else values[k] = v;
      }
    }
    return { values, loras, styles, detailer, own, control };
  }

  const api = { SAMPLERS, SCHEDULERS, LATENT_UPSCALERS, comfyName, parse, plan, picked };
  root.BloomPngInfo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

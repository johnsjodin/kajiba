// The rules of Bloom's Generate form (Kajiba's docs/bloom-generate.md, "Gränssnittet"): which controls a workflow has, what the boxes
// say as a job for the queue (main/runner.js), the sizes of the shape buttons, and what the page says while a job runs. No browser
// APIs; runs in the page and in node tests (tests/gen-form.test.js).
(function (root) {
  'use strict';
  const Prompt = root.BloomPrompt || require('./prompt.js');
  const OwnForm = root.BloomOwnForm || require('./own-form.js');
  const { clock, timeLine } = root.KajibaEngine || require('../../../shared/engine.js'); // the timer beside the progress

  // The bounds of each number box, as the main process checks them (main/workflow.js valueFor), so that a box refuses at once.
  const NUMBERS = {
    width: { min: 64, max: 8192, whole: true, name: 'Width' },
    height: { min: 64, max: 8192, whole: true, name: 'Height' },
    steps: { min: 1, max: 1000, whole: true, name: 'Steps' },
    cfg: { min: 0, max: 100, whole: false, name: 'CFG' },
    seed: { min: -1, max: 2 ** 53 - 1, whole: true, name: 'Seed' },
    batch: { min: 1, max: 16, whole: true, name: 'Batch' },
    count: { min: 1, max: 100, whole: true, name: 'Count' },
    // ComfyUI's own LoRA loaders take -100 to 100 (strength_model in its nodes.py); the slider beside the box goes only to ±10,
    // and stands at its end past that (L9; John, 2026-12-09: "Det finns ingen anledning att förbjuda 12 som vikt").
    weight: { min: -100, max: 100, whole: false, name: 'A LoRA weight' },
    // Hires fix (main/derive.js hires). Steps 0 and an empty CFG are the first pass's; a size of 0 is Upscale by's.
    hr_scale: { min: 1, max: 4, whole: false, name: 'Upscale by' },
    hr_denoise: { min: 0, max: 1, whole: false, name: 'Hires denoise' },
    // An emptied box of these is its 0 (UX review 2026-12-11, L18: the size in the heading went without a word).
    hr_steps: { min: 0, max: 1000, whole: true, name: 'Hires steps', empty: 0 },
    hr_width: { min: 0, max: 8192, whole: true, name: 'Hires width', empty: 0 },
    hr_height: { min: 0, max: 8192, whole: true, name: 'Hires height', empty: 0 },
    hr_cfg: { min: 0, max: 100, whole: false, name: 'Hires CFG', optional: true }, // request takes an empty one before it asks number()
  };
  const SIDE_STEP = 64;

  // --- Hires fix ---
  // Forge's own (John's ui-config.json: Upscaler Latent, Denoise 0.6, Upscale by 2), and each family's steps and CFG for the second
  // pass (his config.json, <preset>_t2i_hr_step and _hr_cfg). An upscaler is 'latent:<LatentUpscale's method>' or 'model:<file>'.
  const HIRES = { hr_on: false, hr_upscaler: 'latent:bilinear', hr_scale: 2, hr_denoise: 0.6, hr_width: 0, hr_height: 0, hr_sampler: '', hr_scheduler: '', hr_prompt: '', hr_negative: '' };
  const HIRES_FAMILY = {
    // MOSS's latent upscaled bilinear came out broken in 3 of 5 seeds, nearest-exact in none (John, 2026-12-10: "Ja, nearest-exact";
    // the measurement in Kajiba's docs/bloom-generate.md, 3e).
    krea2: { steps: 8, cfg: 1 }, moss: { steps: 50, cfg: 3, upscaler: 'latent:nearest-exact' }, anima: { steps: 10, cfg: 1 }, sdxl: { steps: 24, cfg: 4.5 },
    illustrious: { steps: 24, cfg: 4.5 }, pony: { steps: 24, cfg: 4.5 }, klein: { steps: 4, cfg: 1 }, qwen21: { steps: 32, cfg: 2.5 },
    sd1: { steps: 32, cfg: 6 },
  };
  // A workflow's Hires fix as it starts: Forge's, with its family's steps and CFG (another family's: the first pass's, 0 and empty),
  // and its upscaler where Forge's does not suit it.
  // values: the workflow's own. One without Steps has its noise levels fixed (Qwen-Image 2.1 Turbo), and the second pass takes its CFG:
  // the family's is for the model without its turbo.
  function hiresDefaults(family, values) {
    const f = HIRES_FAMILY[family], fixed = !!values && !('steps' in values) && 'cfg' in values;
    return { ...HIRES, hr_steps: f && !fixed ? f.steps : 0, hr_cfg: fixed ? values.cfg : f ? f.cfg : '', ...(f && f.upscaler ? { hr_upscaler: f.upscaler } : {}) };
  }
  // The size the second pass ends at, as Forge's (processing.py calculate_target_resolution): the size times Upscale by, or Width to
  // and Height to (one of them alone keeps the shape), each rounded to John's Forge's step of 16 (res_step), from 64 to 8192.
  const HIRES_STEP = 16;
  function hiresSize(width, height, scale, wTo, hTo) {
    let w = width * scale, h = height * scale;
    if (wTo && hTo) [w, h] = [wTo, hTo];
    else if (wTo) [w, h] = [wTo, (wTo * height) / width];
    else if (hTo) [w, h] = [(hTo * width) / height, hTo];
    const side = (n) => Math.min(NUMBERS.width.max, Math.max(NUMBERS.width.min, Math.floor(n / HIRES_STEP + 0.5) * HIRES_STEP));
    return { width: side(w), height: side(h) };
  }
  // Can Hires fix be put after this workflow's sampler? Where Refine can be made (main/derive.js why: one sampler, a decode after
  // it), and the workflow has a size to start from.
  const hiresFits = (d) => !!d && d.refine === null && 'width' in d.values && 'height' in d.values;

  // Hires fix's part of a job, added to `values` (the first pass's, checked): { hires } or { error, field }.
  function hiresRequest(form, d, values) {
    const v = form.values, n = {};
    for (const key of ['hr_scale', 'hr_denoise', 'hr_steps', 'hr_width', 'hr_height']) {
      const got = number(key, v[key]);
      if (got.error) return { error: got.error, field: key };
      n[key] = got.value;
    }
    const cfgText = String(v.hr_cfg === undefined ? '' : v.hr_cfg).trim();
    if (cfgText !== '') {
      const got = number('hr_cfg', cfgText);
      if (got.error) return { error: got.error, field: 'hr_cfg' };
      n.hr_cfg = got.value;
    }
    const m = /^(latent|model):(.+)$/.exec(String(v.hr_upscaler || ''));
    if (!m) return { error: 'Choose an upscaler for Hires fix', field: 'hr_upscaler' };
    const size = hiresSize(values.width, values.height, n.hr_scale, n.hr_width, n.hr_height);
    values.hr_upscaler = m[2];
    values.hr_width = size.width;
    values.hr_height = size.height;
    values.hr_denoise = n.hr_denoise;
    // For the infotext: Forge writes Hires upscale, or Hires resize when a size was given.
    if (!n.hr_width && !n.hr_height) values.hr_scale = n.hr_scale;
    const same = (key, own) => { if (key in d.values) values['hr_' + key] = own === '' || own === undefined ? values[key] : own; };
    same('steps', n.hr_steps || '');
    same('cfg', n.hr_cfg === undefined ? '' : n.hr_cfg);
    same('sampler', v.hr_sampler);
    same('scheduler', v.hr_scheduler);
    const hires = { upscaler: m[1], prompt: false, negative: false };
    for (const key of ['prompt', 'negative']) {
      const text = String(v['hr_' + key] || '');
      if (key in d.values && text.trim()) {
        values['hr_' + key] = text;
        hires[key] = true;
      }
    }
    return { hires };
  }

  // A number box's text as a number in its bounds, or an error that says what is wrong.
  function number(key, text) {
    const b = NUMBERS[key];
    const v = Number(String(text).trim());
    if (String(text).trim() === '' && b.empty !== undefined) return { value: b.empty };
    if (String(text).trim() === '' || !Number.isFinite(v)) return { error: b.name + ' must be a number' };
    if (b.whole && !Number.isInteger(v)) return { error: b.name + ' must be a whole number' };
    if (v < b.min || v > b.max) return { error: b.name + ' must be from ' + b.min + ' to ' + b.max };
    return { value: v };
  }

  // The shapes the Size buttons give: about as many pixels as now, in this shape, each side a multiple of 64.
  const RATIOS = { '1:1': [1, 1], '4:3': [4, 3], '3:4': [3, 4], '16:9': [16, 9], '9:16': [9, 16], '3:2': [3, 2], '2:3': [2, 3] };
  function sizeFor(ratio, width, height) {
    const [a, b] = RATIOS[ratio];
    const area = width * height, side = (n) => Math.min(NUMBERS.width.max, Math.max(NUMBERS.width.min, Math.round(n / SIDE_STEP) * SIDE_STEP));
    const w = Math.sqrt((area * a) / b);
    return { width: side(w), height: side((w * b) / a) };
  }
  // The side a Size button reckons with: the box's own number when it is one in bounds; for a half-typed box, the last number it
  // held, else the workflow's, else 1024 (uicheck 2026-12-09, L17; John: "Ja, senaste giltiga").
  function sideOf(key, text, last, fallback) {
    for (const v of [text, last, fallback]) {
      if (v === null || v === undefined) continue;
      const n = number(key, v);
      if (!n.error) return n.value;
    }
    return 1024;
  }
  // The shape button a size is, if it is one: the one whose sides it would give back.
  function ratioOf(width, height) {
    return Object.keys(RATIOS).find((r) => { const s = sizeFor(r, width, height); return s.width === width && s.height === height; }) || null;
  }

  // The negative does nothing at CFG 1 (the sampler then uses only the prompt), as with Krea 2 Turbo: it is greyed.
  const negativeUsed = (cfg) => Number(cfg) !== 1;

  // A file's name without its folder and its extension, as Forge shows models and LoRAs.
  const stem = (file) => String(file || '').replace(/^.*[\\/]/, '').replace(/\.(safetensors|gguf|ckpt|pt|pth|bin|sft)$/i, '');
  // The line under a button whose model is chosen in Settings (Upscale, Background's With a model; John, 2026-12-11): which runs.
  const modelLine = (file) => (file ? 'Model: ' + stem(file) + ' (File > Settings)' : 'No model yet (File > Settings)');
  // A file's name in a list or a LoRA row; one that is not on this computer is marked first, so a narrow list that cuts the
  // end still shows it (uicheck 2026-12-09, L4; John: "Ja, märket först").
  const fileName = (file, missing) => (missing ? 'Missing: ' : '') + stem(file);

  // Why Generate cannot run, or null: the first reason first. ComfyUI that is starting is no reason: Generate waits for it.
  // The button's hover text and the tip on the empty stage say the same (uicheck 2026-12-09, L5; John: "Ja, båda").
  const blocked = ({ workflow, missing, engine }) => !workflow ? 'There is no workflow to run'
    : missing ? 'Something the workflow needs is not on this computer: see the line under the files'
    : engine === 'off' ? 'ComfyUI does not run in this app'
    : engine === 'missing' || engine === 'failed' ? 'ComfyUI does not run: see the header'
    : null;
  const hint = (why) => why ? 'Generate waits. ' + why + '.'
    : 'Write a prompt and press Generate (Ctrl+Enter). The pictures come here, and are saved in the output folder';

  // The rows of the Files part: one per loader place the workflow has. d: the workflow as main/workflow.js describe gives it.
  // d.builtin: what the checkpoint holds (main/workflow.js): its text encoders are a row that is not picked (fixed), its VAE a row
  // whose "" is the checkpoint's own (builtin). L12; design varv 7.
  function fileRows(d) {
    const rows = [], builtin = d.builtin || [];
    if ('model' in d.values) rows.push({ key: 'model', label: 'Model', value: d.values.model });
    const tes = d.values.text_encoders || [];
    tes.forEach((value, i) => rows.push({ key: 'text_encoders', slot: i, label: tes.length > 1 ? 'Text encoder ' + (i + 1) : 'Text encoder', value }));
    if (!tes.length && builtin.includes('text_encoders')) rows.push({ key: 'text_encoders', label: 'Text encoders', value: '', fixed: true });
    if ('vae' in d.values) rows.push({ key: 'vae', label: 'VAE', value: d.values.vae, builtin: builtin.includes('vae') });
    return rows;
  }
  const IN_CHECKPOINT = 'In the checkpoint';
  // Is the file `value` missing from ComfyUI's `list`? Not known before the list is there; the checkpoint's own ("") never is.
  const gone = (list, value, builtin) => !!list && !(builtin && value === '') && !list.includes(value);

  // The job for the queue from what the form holds: { request } or { error, field } (the box: a value's key, 'count', or 'lora' with
  // the row's name in lora). form: { workflow, values: { key: text }, files:
  // { model, vae, text_encoders: [] }, loras: [{ name, on, weight, words? }], styles: [names], count }; d: the workflow described (which keys
  // it takes). own: what is in the boxes of the workflow's own controls (src/own-form.js); an error in one has its id in `own`.
  // With hires (the default) and Hires fix ticked in form.values.hr_on, the job has its second pass; Edit's Refine asks
  // without, and the Hires fix boxes are not read.
  // The trigger words a row was given in the gallery (src/prompt.js chosenWords), as text, each once, a few hundred at most; a row
  // with none chosen sends none, and adds all of the LoRA's when generating.
  function wordsOf(row) {
    const words = Prompt.rowWords(row.words);
    return words ? { words } : {};
  }

  function request(form, d, { hires = true } = {}) {
    const values = {};
    for (const key of ['prompt', 'negative']) if (key in d.values) values[key] = String(form.values[key] || '');
    for (const key of ['width', 'height', 'steps', 'cfg', 'seed', 'batch']) {
      if (!(key in d.values)) continue;
      const n = number(key, form.values[key]);
      if (n.error) return { error: n.error, field: key };
      values[key] = n.value;
    }
    for (const key of ['sampler', 'scheduler', 'model', 'vae']) if (key in d.values) values[key] = form.values[key];
    if ('text_encoders' in d.values) values.text_encoders = form.values.text_encoders.slice();
    const loras = [];
    for (const row of form.loras || []) {
      if (!row.on || !row.name) continue;
      const w = number('weight', row.weight);
      if (w.error) return { error: w.error + ' (' + stem(row.name) + ')', field: 'lora', lora: row.name };
      if (loras.some((l) => l.name === row.name)) return { error: stem(row.name) + ' is in the LoRA rows twice', field: 'lora', lora: row.name };
      loras.push({ name: row.name, weight: w.value, ...wordsOf(row) });
    }
    const count = number('count', form.count);
    if (count.error) return { error: count.error, field: 'count' };
    const styles = 'prompt' in d.values ? (form.styles || []).slice() : [];
    const out = { workflow: d.name, values, loras, styles, count: count.value };
    if (d.own && d.own.length) {
      const o = OwnForm.request(d.own, form.own);
      if (o.error) return { error: o.error, field: 'own', own: o.id };
      out.own = o.own;
    }
    if (hires && form.values.hr_on && hiresFits(d)) {
      const h = hiresRequest(form, d, values);
      if (h.error) return h;
      out.hires = h.hires;
    }
    return { request: out };
  }

  // What the line beside Generate says about a running job's events.
  function progress(e, runs) {
    if (e.type === 'queued') return e.position > 1 ? 'Waiting, ' + (e.position - 1) + ' before it' : 'Starting';
    if (e.type === 'start') return runs > 1 ? 'Run 1 of ' + runs + ': loading' : 'Loading';
    if (e.type === 'progress') return 'Step ' + e.value + ' of ' + e.max + (e.runs > 1 ? ', run ' + e.run + ' of ' + e.runs : '');
    return '';
  }

  // The steps heard in this pass of the sampler: the first and the last, each with when it came. A new run, a step count going
  // back, or another step total (a second sampler, an upscale pass) starts a new pass.
  function heardStep(seen, e, at) {
    const step = { value: e.value, max: e.max, run: e.run, at };
    if (!seen || seen.last.run !== e.run || e.value < seen.last.value || e.max !== seen.last.max) return { first: step, last: step };
    return { first: seen.first, last: step };
  }

  // How long this pass has left at `now`, in ms, from its pace so far; null until two steps are apart.
  function timeLeft(seen, now) {
    if (!seen || seen.last.value <= seen.first.value) return null;
    const per = (seen.last.at - seen.first.at) / (seen.last.value - seen.first.value);
    return Math.max(0, per * (seen.last.max - seen.last.value) - (now - seen.last.at));
  }

  // The header's line for a result: its file's name, its size and its seed.
  // The results the row has room for, oldest first: the latest ones, with the one on the stage among them.
  function resultsShown(results, shown, most) {
    const last = results.slice(Math.max(0, results.length - most));
    return results.includes(shown) && !last.includes(shown) ? [shown, ...last.slice(1)] : last;
  }
  const resultLine = (r) => String(r.file || '').replace(/^.*[\\/]/, '') + ', ' + r.width + ' × ' + r.height + ', seed ' + r.seed;

  // The workflows in groups by family, the families in the order they first come.
  function groups(list) {
    const out = [];
    for (const d of list) {
      let g = out.find((x) => x.family === d.family);
      if (!g) out.push((g = { family: d.family, label: d.label || d.family, workflows: [] }));
      g.workflows.push(d);
    }
    return out;
  }

  // The LoRAs the list shows (docs: varv 8, as LoRA Picker): those for the workflow's family and those of no known family, or with
  // `all` every one, the others last. A search finds the file name, Civitai's name and the trigger words. entries: main/library.js
  // loraList. Returns [{ entry, other }], each part by name.
  function loraShown(entries, query, all) {
    const q = String(query || '').trim().toLowerCase();
    const found = (e) => !q || [e.stem, e.title, e.activation].some((s) => String(s || '').toLowerCase().includes(q));
    const byName = (a, b) => a.stem.localeCompare(b.stem, 'en', { sensitivity: 'base' });
    const mine = entries.filter((e) => e.fits && found(e)).sort(byName).map((entry) => ({ entry, other: false }));
    const others = all ? entries.filter((e) => !e.fits && found(e)).sort(byName).map((entry) => ({ entry, other: true })) : [];
    return mine.concat(others);
  }

  // The groups the Model box lists (John, 2026-12-10: Krea 2's workflow lists Krea 2's models): the workflow's family's models first,
  // then those whose family is not known, which are never hidden (a model without an info file, as Flux.2 Klein's 9B may be, would
  // leave its own workflow without a model). Another family's are left out, but the one chosen keeps a group of its own; with
  // nothing else left, or a workflow of no known family, all are listed. families: { <file>: family or null } (main/library.js
  // modelFamilies). Returns [{ label, names }], label null for the group without a heading.
  function modelGroups(names, families, family, value) {
    const all = names || [];
    const of = (n) => (families && families[n]) || null;
    const mine = all.filter((n) => of(n) === family), unknown = all.filter((n) => !of(n));
    if (!family || (!mine.length && !unknown.length)) return [{ label: null, names: all }];
    // The heading is for telling them from the family's; with none of the family's, they are the list.
    const groups = [{ label: null, names: mine }, { label: mine.length ? 'Family not known' : null, names: unknown }];
    if (all.includes(value) && of(value) && of(value) !== family) groups.push({ label: 'Other family', names: [value] });
    return groups.filter((g) => g.names.length);
  }

  // The chosen styles' names after Edit styles renamed `from` to `to` (null: deleted), in their order, without a name twice.
  function stylesRenamed(names, from, to) {
    return (names || []).map((n) => (n === from ? to : n)).filter((n, i, all) => n !== null && all.indexOf(n) === i);
  }

  // The styles in groups for the menu: by their first word when two or more share it (John's "IL", "Photo"), the rest under Other,
  // which comes last. A search finds the name and the text. Returns [{ group, styles }].
  function styleGroups(styles, query) {
    const q = String(query || '').trim().toLowerCase();
    const shown = styles.filter((s) => !q || [s.name, s.prompt, s.negative].some((t) => String(t || '').toLowerCase().includes(q)));
    const first = (s) => s.name.split(/\s+/)[0];
    const count = {};
    for (const s of styles) count[first(s)] = (count[first(s)] || 0) + 1;
    const out = [];
    for (const s of shown) {
      const group = s.name.includes(' ') && count[first(s)] > 1 ? first(s) : 'Other';
      let g = out.find((x) => x.group === group);
      if (!g) out.push((g = { group, styles: [] }));
      g.styles.push(s);
    }
    return out.filter((g) => g.group !== 'Other').concat(out.filter((g) => g.group === 'Other'));
  }

  // Load workflow's box: one row per control Bloom has, in the order Bloom shows them, for the controls the workflow has fields for.
  // Each option is a field of the workflow ("Title: input = value"); -1 is Not shown. Text encoders are several: a box each.
  const LOAD_LABELS = {
    prompt: 'Prompt', negative: 'Negative', model: 'Model', text_encoders: 'Text encoders', vae: 'VAE', width: 'Width', height: 'Height',
    batch: 'Batch', sampler: 'Sampler', scheduler: 'Scheduler', steps: 'Steps', cfg: 'CFG', seed: 'Seed', denoise: 'Denoise',
  };
  // A node of a loaded workflow that does more than ComfyUI's own picture making (main/workflow.js foreign), as Load workflow and
  // tools/workflow.js name it: its title, its type when the title is another, and why it is named.
  function foreignLine(n) {
    const name = n.title === n.type ? n.type : n.title + ' (' + n.type + ')';
    const why = [n.missing ? 'not in ComfyUI yet: a node pack\'s once it is installed' : n.pack ? 'from the node pack ' + n.pack : '',
      n.online ? 'calls a service online' : '', n.output ? 'writes or sends something of its own' : ''].filter(Boolean);
    return name + ', ' + why.join(', ');
  }

  // Those nodes as lines for Load workflow: a pack's plain nodes are one line with how many kinds there are (John's AusBoss workflows
  // have a dozen kinds each, 2026-12-12), and a node that does something more, or is not there, has its own. [{ text, title }].
  function foreignLines(nodes) {
    const alone = (n) => n.missing || n.online || n.output || !n.pack, lines = [];
    for (const pack of [...new Set(nodes.filter((n) => !alone(n)).map((n) => n.pack))]) {
      const mine = nodes.filter((n) => !alone(n) && n.pack === pack), kinds = [...new Set(mine.map((n) => n.type))];
      if (kinds.length < 2) lines.push({ text: foreignLine(mine[0]), title: '' });
      else lines.push({ text: 'From the node pack ' + pack + ': ' + kinds.length + ' kinds of node', title: kinds.join(', ') });
    }
    const said = new Set(); // the same node several times over is one line
    for (const n of nodes.filter(alone)) {
      const text = foreignLine(n);
      if (!said.has(text)) lines.push({ text, title: '' });
      said.add(text);
    }
    return lines;
  }

  function loadRows(fields) {
    return Object.keys(LOAD_LABELS).filter((key) => fields[key] && fields[key].list.length).map((key) => {
      const f = fields[key];
      const options = f.list.map((c, index) => ({ index, text: c.title + ': ' + c.input + ' = ' + c.value }));
      const many = key === 'text_encoders';
      return { key, label: LOAD_LABELS[key], many, options, chosen: many ? (Array.isArray(f.guess) ? f.guess : []) : f.guess };
    });
  }

  // The section with the prompt (src/prompt-line.js): its height the first time, its least (the styles on three rows and two lines of
  // prompt), and what it leaves of the picture.
  const PROMPT = { high: 232, least: 180, picture: 180 };
  // Its height: the one wanted, within what there is when the picture has `room` with the section folded in.
  function promptHeight(want, room) {
    return Math.round(Math.max(PROMPT.least, Math.min(want, room - PROMPT.picture)));
  }
  // What the line under the picture says while the section is folded in: the prompt on one line, how many styles there are, and both
  // in the hover text with the key.
  function promptLine(prompt, styles) {
    const text = prompt.slice(0, 2000).replace(/\s+/g, ' ').trim(), many = styles ? styles + (styles === 1 ? ' style' : ' styles') : '';
    const long = text.length > 600 ? text.slice(0, 600).trim() + '...' : text;
    return { text: long || 'Write a prompt', styles: many, title: 'Show the prompt, the negative and the styles (P)' + (text ? '. The prompt: ' + long : '') };
  }

  // What goes with the model (John, 2026-12-16: MOSS and Kromoss take different turbo LoRAs): the LoRAs and the sampling, which a
  // turbo LoRA sets. The prompt, the size, the styles, the files and the rest stay the workflow's.
  const MODEL_KEYS = ['steps', 'cfg', 'sampler', 'scheduler'];
  // What the form keeps for the model it shows.
  function modelPart(values, loras) {
    const kept = {};
    for (const key of MODEL_KEYS) if (values[key] !== undefined) kept[key] = values[key];
    return { values: kept, loras: loras.map((row) => ({ ...row })) };
  }
  // The form with `kept`, the part last kept for the model chosen; one never used with the workflow takes the form as it is.
  function withModel(values, loras, kept) {
    if (!kept) return { values, loras };
    return { values: { ...values, ...kept.values }, loras: (kept.loras || []).map((row) => ({ ...row })) };
  }

  const api = { MODEL_KEYS, modelPart, withModel, PROMPT, promptHeight, promptLine,HIRES, HIRES_FAMILY, hiresDefaults, hiresSize, hiresFits, loadRows, foreignLine, foreignLines, loraShown, modelGroups, stylesRenamed, styleGroups, NUMBERS, RATIOS, number, sizeFor, sideOf, ratioOf, negativeUsed, stem, modelLine, fileName, blocked, hint, fileRows, IN_CHECKPOINT, gone, request, progress, clock, heardStep, timeLeft, timeLine, resultLine, resultsShown, groups };
  root.BloomGenForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

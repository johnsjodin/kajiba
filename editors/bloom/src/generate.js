// Bloom's Generate mode, with ComfyUI as its engine (Kajiba's docs/bloom-generate.md, mockup D): no layers and no painting tools;
// the settings on the left, the workflow, its files, the prompt, the LoRAs and Generate on the right, the picture on the stage and
// the results under it, with Send to Edit. The page asks the main process for a workflow by name with values (window.kajiba.comfy);
// the rules of the form are src/gen-form.js. Edit's own keys and drops do nothing while Generate shows (app.js asks body's
// data-mode).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const Form = window.BloomGenForm;
  if (!$('gen-panel') || !comfy || !Form) return;

  const STORE = 'bloom-generate'; // what the form held, per workflow, so that it is there the next time
  const MODE = 'bloom-mode';
  const MAX_THUMBS = 12; // what the row under the picture has room for in John's window
  const LORA_MIN_ROOM = 62; // the LoRA list keeps room for one row when a box is dragged taller

  const stored = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  stored.byWorkflow = stored.byWorkflow || {};
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(stored)); } catch { /* full or off: the form is not kept */ } };

  let engine = null;       // ComfyUI's state, as the main process sends it
  let workflows = [];      // the workflows, described (main/workflow.js describe)
  let current = null;      // the one chosen
  let lists = null;        // what ComfyUI offers for its lists, once it is ready
  let missing = [];        // the chosen files ComfyUI has not got
  let job = null;          // the job running: { id, runs, cancelling }
  let lastDone = 0;        // the highest job id that has ended: a late event of an ended job is let go
  let waiting = false;     // Generate was pressed while ComfyUI started
  const results = [];      // the pictures made, newest last: { file, seed, picture, width, height }
  let shown = null;        // the result on the stage

  const ready = () => !!engine && engine.state === 'ready';
  const say = (text, error) => {
    const note = $('gen-lora-note');
    note.textContent = text || '';
    note.hidden = !text;
    note.classList.toggle('error', !!error);
  };

  // --- The engine, in the header ---------------------------------------------------------------------------------------------

  const chip = $('gen-engine');
  function showEngine(state) {
    engine = state;
    const said = BloomEngine.describe(state);
    chip.hidden = !said;
    if (said) {
      chip.textContent = said.text;
      chip.title = said.title;
      chip.className = 'engine ' + said.look;
    }
    if (!ready()) lists = null;
    if (ready() && current && !lists) loadLists();
    renderGo();
  }

  // --- The mode -------------------------------------------------------------------------------------------------------------

  function setMode(mode) {
    const gen = mode === 'generate';
    document.body.dataset.mode = mode;
    for (const id of ['gen-settings', 'gen-panel', 'gen-results', 'gen-file-name']) $(id).hidden = !gen;
    $('mode-edit').setAttribute('aria-pressed', String(!gen));
    $('mode-gen').setAttribute('aria-pressed', String(gen));
    try { localStorage.setItem(MODE, mode); } catch { /* not kept */ }
    renderStage();
    renderSize();
  }
  $('mode-edit').addEventListener('click', () => setMode('edit'));
  $('mode-gen').addEventListener('click', () => setMode('generate'));
  // The menus are Edit's: a command in one, chosen from Generate, is done in Edit, where it shows.
  $('menus').addEventListener('click', (ev) => {
    if (document.body.dataset.mode === 'generate' && ev.target.closest('.menu-item')) setMode('edit');
  }, true);

  // --- The workflows and their files ----------------------------------------------------------------------------------------

  // A list's options: the names, shown without folder and extension; a value ComfyUI has not got is there too, marked.
  function fillSelect(select, names, value, gone) {
    select.textContent = '';
    const all = names && names.length ? names.slice() : [];
    if (value && !all.includes(value)) all.unshift(value);
    for (const name of all) {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = Form.stem(name) + (gone && name === value && names && !names.includes(value) ? ' (not on this computer)' : '');
      select.append(o);
    }
    select.value = value || '';
  }

  async function loadWorkflows() {
    const got = await comfy.workflows();
    workflows = got.workflows;
    const select = $('gen-workflow');
    select.textContent = '';
    for (const g of Form.groups(workflows)) {
      const group = document.createElement('optgroup');
      group.label = g.family;
      for (const d of g.workflows) {
        const o = document.createElement('option');
        o.value = o.textContent = d.name;
        group.append(o);
      }
      select.append(group);
    }
    const name = workflows.some((d) => d.name === stored.workflow) ? stored.workflow : workflows[0] && workflows[0].name;
    if (name) choose(name);
    if (got.broken.length) say('Not read: ' + got.broken.join('; '), true);
  }

  // The values a workflow starts with: the ones last used with it, or its own.
  function valuesOf(d) {
    const own = { ...d.values, seed: -1, batch: 1 };
    const last = stored.byWorkflow[d.name];
    return last ? { values: { ...own, ...last.values }, loras: last.loras || [] } : { values: own, loras: [] };
  }

  function choose(name) {
    current = workflows.find((d) => d.name === name) || null;
    lists = null;
    missing = [];
    if (!current) return renderGo();
    $('gen-workflow').value = current.name;
    stored.workflow = current.name;
    const { values, loras } = valuesOf(current);
    for (const el of document.querySelectorAll('#gen-settings [data-key], .gen-go [data-key]')) el.hidden = !(el.dataset.key in current.values);
    $('gen-negative-box').hidden = !('negative' in current.values);
    $('gen-loras-head').hidden = $('gen-loras').hidden = !current.loras;
    const set = (id, v) => { if (v !== undefined) $(id).value = String(v); };
    set('gen-prompt', values.prompt); set('gen-negative', values.negative); set('gen-w', values.width); set('gen-h', values.height);
    set('gen-steps', values.steps); set('gen-cfg', values.cfg); set('gen-seed', values.seed); set('gen-batch', values.batch);
    if (stored.count) $('gen-count').value = String(stored.count);
    fillSelect($('gen-sampler'), null, values.sampler);
    fillSelect($('gen-scheduler'), null, values.scheduler);
    buildFiles(values);
    $('gen-loras').textContent = '';
    for (const row of loras) addLora(row);
    renderSize();
    renderNegative();
    keep();
    if (ready()) loadLists();
    renderGo();
  }
  $('gen-workflow').addEventListener('change', () => { remember(); choose($('gen-workflow').value); });

  // One row per loader place the workflow has (John, 2026-12-09: one list per place).
  function buildFiles(values) {
    const box = $('gen-files');
    box.textContent = '';
    for (const row of Form.fileRows({ values: { ...current.values, ...pick(values, ['model', 'vae', 'text_encoders']) } })) {
      const label = document.createElement('label');
      const id = row.key === 'text_encoders' ? 'gen-file-te-' + row.slot : 'gen-file-' + row.key;
      label.htmlFor = id;
      label.textContent = row.label;
      label.title = FILE_TITLES[row.key];
      const select = document.createElement('select');
      select.id = id;
      select.title = FILE_TITLES[row.key];
      select.dataset.key = row.key;
      if (row.slot !== undefined) select.dataset.slot = String(row.slot);
      fillSelect(select, null, row.value);
      box.append(label, select);
    }
  }
  const FILE_TITLES = {
    model: 'The model the workflow loads: the files of its kind in ComfyUI\'s folders (Forge\'s too)',
    text_encoders: 'The text encoder: it reads the prompt for the model. Each family needs its own',
    vae: 'The VAE: it turns the model\'s result into pixels. Each family needs its own',
  };
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

  async function loadLists() {
    const name = current && current.name;
    if (!name) return;
    let got;
    try {
      got = await comfy.lists(name);
    } catch (err) {
      say(String(err && err.message), true);
      return;
    }
    if (!current || current.name !== name) return;
    lists = got;
    fillSelect($('gen-sampler'), lists.sampler, $('gen-sampler').value);
    fillSelect($('gen-scheduler'), lists.scheduler, $('gen-scheduler').value);
    for (const select of $('gen-files').querySelectorAll('select')) {
      fillSelect(select, lists[select.dataset.key], select.value, true);
    }
    for (const li of $('gen-loras').children) fillLoraSelect(li.querySelector('select'));
    renderMissing();
    renderGo();
  }

  function renderMissing() {
    missing = [];
    if (lists) {
      for (const select of $('gen-files').querySelectorAll('select')) {
        const gone = !!lists[select.dataset.key] && !lists[select.dataset.key].includes(select.value);
        select.classList.toggle('missing', gone);
        if (gone) missing.push(Form.stem(select.value));
      }
    }
    const note = $('gen-files-missing');
    note.hidden = !missing.length;
    note.textContent = missing.length ? 'Not on this computer: ' + missing.join(', ') + '. Pick another, or put the file in ComfyUI\'s models folder.' : '';
  }
  $('gen-files').addEventListener('change', () => { renderMissing(); renderGo(); remember(); });

  // --- The LoRA rows ----------------------------------------------------------------------------------------------------------

  const setFill = (range) => {
    const min = Number(range.min), max = Number(range.max);
    range.style.setProperty('--fill', ((Number(range.value) - min) / (max - min)) * 100 + '%');
  };

  function fillLoraSelect(select) {
    const value = select.value || select.dataset.want || '';
    select.textContent = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Pick a LoRA';
    select.append(none);
    const names = (lists && lists.loras) || [];
    for (const name of value && !names.includes(value) ? [value].concat(names) : names) {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = Form.stem(name) + (lists && !names.includes(name) ? ' (not on this computer)' : '');
      select.append(o);
    }
    select.value = value;
  }

  function addLora(row = { name: '', on: true, weight: 1 }) {
    const li = document.createElement('li');
    const top = document.createElement('div');
    top.className = 'gen-lora-top';
    const on = document.createElement('input');
    on.type = 'checkbox';
    on.checked = row.on !== false;
    on.title = 'Use this LoRA. Off, it stays in the list and does nothing';
    const select = document.createElement('select');
    select.title = 'The LoRA: the files in ComfyUI\'s LoRA folder (Forge\'s too)';
    select.setAttribute('aria-label', 'LoRA');
    select.dataset.want = row.name || '';
    fillLoraSelect(select);
    const remove = document.createElement('button');
    remove.className = 'ic-only ic-x';
    remove.textContent = 'Remove';
    remove.title = 'Take the LoRA out of the list';
    top.append(on, select, remove);
    const weight = document.createElement('div');
    weight.className = 'gen-lora-weight';
    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'fill';
    Object.assign(range, { min: '-10', max: '10', step: '0.1', value: String(row.weight) });
    range.title = 'Weight, from -10 to 10: 1 is full, 0 is off, below 0 turns it the other way';
    range.setAttribute('aria-label', 'Weight');
    const box = document.createElement('input');
    Object.assign(box, { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, value: String(row.weight) });
    for (const [k, v] of Object.entries({ min: '-10', max: '10', step: '0.1' })) box.setAttribute(k, v);
    box.title = 'Weight: type it, or step with up and down';
    box.setAttribute('aria-label', 'Weight');
    weight.append(range, box);
    li.append(top, weight);
    setFill(range);
    range.addEventListener('input', () => { box.value = String(Math.round(Number(range.value) * 10) / 10); setFill(range); });
    const fromBox = () => { const n = Form.number('weight', box.value); if (!n.error) { range.value = String(n.value); setFill(range); } };
    box.addEventListener('input', fromBox);
    box.addEventListener('step', fromBox);
    remove.addEventListener('click', () => { li.remove(); remember(); });
    $('gen-loras').append(li);
    return li;
  }
  $('gen-lora-add').addEventListener('click', () => {
    const li = addLora();
    li.scrollIntoView({ block: 'nearest' });
    li.querySelector('select').focus();
  });

  const loraRows = () => [...$('gen-loras').children].map((li) => ({
    on: li.querySelector('input[type="checkbox"]').checked,
    name: li.querySelector('select').value,
    weight: li.querySelector('input[inputmode="decimal"]').value,
  }));

  // --- The form -------------------------------------------------------------------------------------------------------------

  function readForm() {
    const files = {};
    for (const select of $('gen-files').querySelectorAll('select')) {
      if (select.dataset.key === 'text_encoders') (files.text_encoders = files.text_encoders || [])[Number(select.dataset.slot)] = select.value;
      else files[select.dataset.key] = select.value;
    }
    return {
      values: {
        prompt: $('gen-prompt').value, negative: $('gen-negative').value, width: $('gen-w').value, height: $('gen-h').value,
        steps: $('gen-steps').value, cfg: $('gen-cfg').value, seed: $('gen-seed').value, batch: $('gen-batch').value,
        sampler: $('gen-sampler').value, scheduler: $('gen-scheduler').value, ...files,
      },
      loras: loraRows(),
      count: $('gen-count').value,
    };
  }

  // What the form holds, kept for the workflow (as text, so that a half-typed box comes back as it was).
  function remember() {
    if (!current) return;
    const form = readForm();
    stored.byWorkflow[current.name] = { values: form.values, loras: form.loras };
    stored.count = form.count;
    keep();
  }
  for (const id of ['gen-settings', 'gen-panel']) {
    $(id).addEventListener('change', remember);
    $(id).addEventListener('input', () => { clearTimeout(remember.t); remember.t = setTimeout(remember, 400); });
  }
  window.addEventListener('pagehide', remember);

  // --- Size and sampling ----------------------------------------------------------------------------------------------------

  function renderSize() {
    const w = Form.number('width', $('gen-w').value), h = Form.number('height', $('gen-h').value);
    const ratio = !w.error && !h.error ? Form.ratioOf(w.value, h.value) : null;
    for (const b of document.querySelectorAll('.gen-ratios [data-ratio]')) b.setAttribute('aria-pressed', String(b.dataset.ratio === ratio));
    const ed = window.ImageEditor, doc = ed && ed.state && ed.state.doc;
    $('gen-size-image').disabled = !doc;
    $('gen-size-image').title = doc ? 'The size of the picture open in Edit, ' + doc.width + ' × ' + doc.height : 'The size of the picture open in Edit (there is none)';
    $('gen-seed-reuse').disabled = !shown;
    $('gen-seed-reuse').title = shown ? 'The seed of the picture shown, ' + shown.seed : 'The seed of the picture shown (there is none yet)';
  }
  const setSize = (width, height) => { $('gen-w').value = String(width); $('gen-h').value = String(height); renderSize(); remember(); };
  for (const b of document.querySelectorAll('.gen-ratios [data-ratio]')) {
    b.addEventListener('click', () => {
      const w = Form.number('width', $('gen-w').value), h = Form.number('height', $('gen-h').value);
      const s = Form.sizeFor(b.dataset.ratio, w.error ? 1024 : w.value, h.error ? 1024 : h.value);
      setSize(s.width, s.height);
    });
  }
  $('gen-swap').addEventListener('click', () => setSize($('gen-h').value, $('gen-w').value));
  $('gen-size-image').addEventListener('click', () => { const doc = window.ImageEditor.state.doc; if (doc) setSize(doc.width, doc.height); });
  for (const id of ['gen-w', 'gen-h']) { $(id).addEventListener('input', renderSize); $(id).addEventListener('step', renderSize); }
  $('gen-seed-random').addEventListener('click', () => { $('gen-seed').value = '-1'; remember(); });
  $('gen-seed-reuse').addEventListener('click', () => { if (shown) { $('gen-seed').value = String(shown.seed); remember(); } });

  function renderNegative() {
    const used = Form.negativeUsed($('gen-cfg').value);
    $('gen-negative').classList.toggle('unused', !used);
  }
  $('gen-cfg').addEventListener('input', renderNegative);
  $('gen-cfg').addEventListener('step', renderNegative);

  // The handles under the boxes drag their height; the LoRA list below takes what is left, and always has room for a row.
  for (const [box, split, least] of [[$('gen-prompt'), $('gen-prompt-split'), 52], [$('gen-negative'), $('gen-negative-split'), 32]]) {
    const saved = stored.heights && stored.heights[box.id];
    if (saved) box.style.height = saved + 'px';
    split.addEventListener('pointerdown', (ev) => {
      const y0 = ev.clientY, h0 = box.getBoundingClientRect().height, room = Math.max(0, $('gen-loras').clientHeight - LORA_MIN_ROOM);
      split.setPointerCapture(ev.pointerId);
      split.classList.add('dragging');
      const move = (e) => { box.style.height = Math.round(Math.max(least, Math.min(h0 + room, h0 + e.clientY - y0))) + 'px'; };
      const up = () => {
        split.classList.remove('dragging');
        split.removeEventListener('pointermove', move);
        split.removeEventListener('pointerup', up);
        stored.heights = { ...(stored.heights || {}), [box.id]: Math.round(box.getBoundingClientRect().height) };
        keep();
      };
      split.addEventListener('pointermove', move);
      split.addEventListener('pointerup', up);
    });
  }

  // --- Generate, the job, the results ---------------------------------------------------------------------------------------

  function renderGo() {
    const run = $('gen-run'), st = engine && engine.state;
    const blocked = !current ? 'There is no workflow to run'
      : missing.length ? 'The workflow\'s files are not on this computer: see above'
      : st === 'off' ? 'ComfyUI does not run in this app'
      : st === 'missing' || st === 'failed' ? 'ComfyUI does not run: see the header'
      : null;
    run.textContent = job ? (job.cancelling ? 'Cancelling' : 'Cancel') : 'Generate';
    run.className = job ? 'ic-text ic-stop' : 'primary ic-text ic-sparkle';
    run.disabled = job ? !!job.cancelling : !!blocked;
    run.title = job ? 'Stop (Escape). The pictures made so far are kept' : blocked || (ready() ? 'Generate with the workflow (Ctrl+Enter)' : 'Generate as soon as ComfyUI is ready (Ctrl+Enter)');
    $('gen-count-box').hidden = !!job || waiting;
    $('gen-batch-box').hidden = !!job || waiting || !(current && 'batch' in current.values);
    $('gen-progress').hidden = !job && !waiting;
    if (waiting) $('gen-progress').textContent = 'Waits for ComfyUI to start';
  }

  async function generate() {
    if (job) return cancel();
    if (!current) return;
    const { request, error } = Form.request(readForm(), current);
    if (error) return say(error, true);
    say('');
    remember();
    if (!ready()) {
      waiting = true;
      return renderGo();
    }
    waiting = false;
    job = { id: null, runs: request.count, width: request.values.width, height: request.values.height };
    $('gen-progress').textContent = 'Starting';
    renderGo();
    try {
      job.id = await comfy.run(request);
    } catch (err) {
      job = null;
      say(String(err && err.message), true);
      renderGo();
    }
  }
  $('gen-run').addEventListener('click', generate);

  async function cancel() {
    if (!job || job.cancelling) return;
    job.cancelling = true;
    renderGo();
    if (job.id !== null) await comfy.cancel(job.id);
  }

  comfy.onJob((e) => {
    if (!job || e.id <= lastDone || (job.id !== null && e.id !== job.id)) return;
    const text = Form.progress(e, job.runs);
    if (text && !job.cancelling) $('gen-progress').textContent = text;
    if (e.type === 'progress') $('gen-progress-bar').style.setProperty('--done', (e.value / e.max) * 100 + '%');
    $('gen-progress-bar').hidden = e.type !== 'progress' && e.type !== 'preview';
    if (e.type === 'preview') showPicture(e.picture);
    if (e.type === 'result') addResult({ file: e.file, seed: e.seed, picture: e.picture, width: job.width, height: job.height });
    if (e.type === 'done' || e.type === 'cancelled' || e.type === 'error') {
      lastDone = Math.max(lastDone, e.id);
      job = null;
      $('gen-progress-bar').hidden = true;
      if (e.type === 'error') say(e.message, true);
      if (e.type === 'cancelled' && shown) showPicture(shown.picture);
      renderGo();
    }
  });

  function showPicture(url) {
    $('gen-view').src = url;
    renderStage(true);
  }

  function renderStage(picture) {
    const gen = document.body.dataset.mode === 'generate';
    const has = picture || !!shown;
    $('gen-view').hidden = !gen || !has;
    $('gen-hint').hidden = !gen || has;
  }

  function addResult(r) {
    results.push(r);
    if (results.length > MAX_THUMBS) results.shift();
    show(r);
  }

  function show(r) {
    shown = r;
    showPicture(r.picture);
    $('gen-file-name').textContent = Form.resultLine(r);
    $('gen-file-name').title = r.file;
    const parts = r.file.split(/[\\/]/);
    $('gen-saved').textContent = 'Saved in ' + parts.slice(-3, -1).join('\\');
    $('gen-saved').title = 'Every picture is saved with its settings in the file, as Forge saves them: ' + r.file;
    $('gen-send').disabled = false;
    renderThumbs();
    renderSize();
  }

  function renderThumbs() {
    const row = $('gen-thumbs');
    row.textContent = '';
    for (const r of results) {
      const b = document.createElement('button');
      b.className = 'gen-thumb';
      b.title = 'Seed ' + r.seed + '. Click to show it';
      if (r === shown) b.setAttribute('aria-current', 'true');
      const img = document.createElement('img');
      img.alt = 'Seed ' + r.seed;
      img.src = r.picture;
      b.append(img);
      b.addEventListener('click', () => show(r));
      row.append(b);
    }
  }

  // Send to Edit: the picture shown opens in Edit, or comes as a new layer when Edit has a picture (docs: varv 2).
  $('gen-send').addEventListener('click', async () => {
    if (!shown) return;
    const ed = window.ImageEditor, r = shown, name = r.file.split(/[\\/]/).pop();
    setMode('edit');
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    if (ed.state.doc) await ed.addUrl(r.picture, name);
    else await ed.openUrl(r.picture, name);
  });

  // Ctrl+Enter generates and Escape stops, while Generate shows (src/keys.js; Edit's keys are app.js's).
  window.addEventListener('keydown', (ev) => {
    if (document.body.dataset.mode !== 'generate') return;
    const act = Keys.action(BLOOM_KEYS, ev);
    if (act === 'generate') {
      ev.preventDefault();
      generate();
    } else if (act === 'cancel' && job && !document.querySelector('#menus details[open]')) {
      ev.preventDefault();
      cancel();
    }
  });

  // --- Start ----------------------------------------------------------------------------------------------------------------

  comfy.onState(showEngine);
  loadWorkflows().catch((err) => say(String(err && err.message), true));
  comfy.start().then(showEngine, (err) => showEngine({ state: 'failed', message: String(err && err.message) }));
  // Opened from the start page with a project, Bloom shows Edit, where the project is; otherwise the mode it had.
  let last = null;
  try { last = localStorage.getItem(MODE); } catch { /* none */ }
  setMode(new URLSearchParams(location.search).has('project') ? 'edit' : last === 'generate' ? 'generate' : 'edit');
  renderGo();
})();

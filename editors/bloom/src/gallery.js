// Create's gallery (docs/bloom-generate.md, stage 8a; John, 2026-12-11: "en modal med tre flikar för checkpoints, loras och
// workflows och en sökfunktion och en filterfunktion. Så samma som Forge"): the box #gen-pics, opened from the Workflow row's Gallery
// button, or from the LoRA list's Pictures for a row. A card's click does what Forge's does: a checkpoint is chosen in Model, a
// LoRA is added as a row (a second click takes it out), a workflow is chosen in Workflow; opened for a row, a LoRA goes in that row
// and the box closes. The card under the pointer, or with the focus, is shown beside the grid. Find on Civitai looks the files shown
// up by their hash (main/lookup.js), one at a time. Rules in src/gallery-form.js; Create's side is window.BloomGenerate.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const Gen = window.BloomGenerate, G = window.BloomGalleryForm, box = $('gen-pics');
  if (!comfy || !Gen || !G || !box) return;

  const STORE = 'bloom-gallery';
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { kept = {}; }
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(kept)); } catch { /* not kept */ } };

  const NAMES = { models: 'Checkpoints', loras: 'LoRAs', workflows: 'Workflows' };
  let tab = G.TABS.includes(kept.tab) ? kept.tab : 'models';
  let row = null; // the LoRA row the box was opened for, or null
  let models = []; // the models some workflow takes (comfy.models), asked each time the box opens
  let shown = []; // what the grid shows now: [{ entry, other }]
  // The workflow's family the order and the dimming go by. Read when the box opens and when what it shows is changed, never after a
  // card's click: a model's click can choose another workflow, and the cards must not move under the pointer.
  let own = null;
  let detail = null; // the entry beside the grid
  let finding = null; // Find on Civitai while it runs: { kind, stop }
  const pictures = { models: new Map(), loras: new Map() }; // a file's preview as a data URL (null: none), asked once its card is seen

  const entries = (kind) => (kind === 'loras' ? Gen.loras() : kind === 'models' ? models : Gen.workflows());
  const status = (text) => { $('gen-pics-status').textContent = text; };
  function picture(kind, name) {
    const cache = pictures[kind];
    if (!cache) return Promise.resolve(null);
    if (!cache.has(name)) cache.set(name, (kind === 'loras' ? comfy.loraPicture(name) : comfy.modelPicture(name)).catch(() => null));
    return cache.get(name);
  }
  const inUse = (kind, e) => (kind === 'loras' ? Gen.inRows(e.name) : kind === 'models' ? Gen.model() === e.name : !!Gen.workflow() && Gen.workflow().name === e.name);

  // --- Opening ------------------------------------------------------------------------------------------------------------------

  // which: the tab ('models', 'loras', 'workflows'; the last one used without); opts: { row, search, all }.
  async function open(which, opts = {}) {
    if (!Gen.ready()) return Gen.say('The gallery waits for ComfyUI to start', true);
    if (box.open) return;
    if (G.TABS.includes(which)) tab = which;
    row = opts.row || null;
    $('gen-pics-search').value = opts.search || '';
    own = Gen.workflow() && Gen.workflow().family;
    const family = $('gen-pics-family');
    family.textContent = '';
    for (const f of G.families(Gen.workflows())) family.append(new Option(f.label, f.value));
    family.value = opts.all || !own ? G.ALL : own;
    $('gen-pics-sort').value = ['name', 'newest', 'used'].includes(kept.sort) ? kept.sort : 'name';
    status('');
    detail = null;
    render();
    box.showModal();
    $('gen-pics-search').focus();
    try {
      models = await comfy.models();
    } catch (err) {
      status(String(err && err.message));
    }
    if (box.open) render();
  }
  $('gen-gallery').addEventListener('click', () => open());

  // --- Drawing ------------------------------------------------------------------------------------------------------------------

  const seen = new IntersectionObserver((items) => {
    for (const item of items) {
      if (!item.isIntersecting) continue;
      seen.unobserve(item.target);
      const { kind, name } = item.target.dataset;
      picture(kind, name).then((url) => { if (url) item.target.querySelector('img').src = url; });
    }
  }, { root: $('gen-pics-grid') });

  function render() {
    for (const t of G.TABS) {
      const b = $('gen-pics-tab-' + t);
      b.setAttribute('aria-selected', String(t === tab));
      b.tabIndex = t === tab ? 0 : -1;
    }
    const kind = tab, all = entries(kind);
    shown = G.sorted(kind, G.shown(kind, all, $('gen-pics-search').value, $('gen-pics-family').value, own), $('gen-pics-sort').value, Gen.used());
    $('gen-pics-count').textContent = shown.length + ' of ' + all.length;
    // Most used is for LoRAs, and a workflow has no file to be new: the order is by name.
    $('gen-pics-sort').disabled = kind === 'workflows';
    $('gen-pics-sort').querySelector('option[value="used"]').hidden = kind !== 'loras';
    renderFind();
    const grid = $('gen-pics-grid');
    grid.setAttribute('aria-label', NAMES[kind]);
    grid.setAttribute('aria-multiselectable', String(kind === 'loras'));
    grid.textContent = '';
    for (const { entry, other } of shown) grid.append(card(kind, entry, other));
    if (!shown.length) {
      const none = document.createElement('p');
      none.className = 'note gen-pics-none';
      none.textContent = kind === 'loras' && Gen.workflow() && !Gen.workflow().loras ? 'The workflow takes no LoRAs' : 'Nothing here' + ($('gen-pics-search').value.trim() ? ' with that search' : ' in this family');
      grid.append(none);
    }
    if (!detail || !shown.some((x) => x.entry === detail)) detail = shown.length ? shown[0].entry : null;
    renderDetail();
  }

  function card(kind, entry, other) {
    const c = document.createElement('button');
    c.className = 'gen-pic' + (other ? ' other' : '');
    c.dataset.kind = kind;
    c.dataset.name = entry.name;
    c.setAttribute('role', 'option');
    c.setAttribute('aria-selected', String(inUse(kind, entry)));
    c.title = titleOf(kind, entry, other);
    const pic = document.createElement(kind === 'workflows' ? 'span' : 'img');
    if (kind === 'workflows') {
      pic.className = 'gen-pic-none';
      const icon = document.createElement('span');
      icon.className = 'ic ic-flower';
      pic.append(icon);
    } else {
      pic.alt = '';
    }
    const name = document.createElement('span');
    name.className = 'gen-pic-name';
    name.textContent = G.nameOf(kind, entry);
    const base = document.createElement('span');
    base.className = 'gen-pic-base';
    base.textContent = kind === 'workflows' ? entry.label || 'Family not known' : entry.base || entry.label || 'Base not known';
    c.append(pic, name, base);
    c.addEventListener('click', () => act(kind, entry));
    c.addEventListener('mouseenter', () => show(entry));
    c.addEventListener('focus', () => show(entry));
    if (kind !== 'workflows') seen.observe(c);
    return c;
  }

  function titleOf(kind, e, other) {
    const what = kind === 'loras' ? (row ? 'Click: put it in the row' : inUse(kind, e) ? 'Click: take it out of the rows' : 'Click: add it as a row')
      : kind === 'models' ? 'Click: choose it in Model' : 'Click: choose it in Workflow';
    return G.nameOf(kind, e) + (e.title && e.title !== e.stem ? ' (' + e.title + ')' : '') + '. ' + what + (other ? '. Another family: it does little or nothing with this workflow' : '');
  }

  function show(entry) {
    if (detail === entry) return;
    detail = entry;
    renderDetail();
  }

  function renderDetail() {
    const e = detail, kind = tab, file = kind !== 'workflows';
    $('gen-pics-detail').hidden = !e;
    if (!e) return;
    const big = $('gen-pics-big');
    big.hidden = !file;
    big.removeAttribute('src');
    if (file) picture(kind, e.name).then((url) => { if (url && detail === e) big.src = url; });
    $('gen-pics-name').textContent = file ? e.title || e.stem : e.name;
    $('gen-pics-file').textContent = file ? e.name : e.builtin ? 'Comes with Kajiba' : 'Yours, made with Load workflow';
    $('gen-pics-base').textContent = file ? (e.base || 'Base not known') + (e.label && e.label !== e.base ? ', ' + e.label : '') : e.label || 'Family not known';
    const looked = !file ? '' : e.looked === 'not_found' ? 'Not on Civitai: it was looked up' : !e.looked && !e.civitai ? 'Not looked up on Civitai yet' : '';
    const takers = kind === 'models' && e.workflows ? 'Workflows that take it: ' + e.workflows.join(', ') : '';
    $('gen-pics-more').textContent = [looked, takers].filter(Boolean).join('. ');
    const words = $('gen-pics-words');
    words.textContent = '';
    words.hidden = $('gen-pics-words-add').hidden = kind !== 'loras';
    if (kind === 'loras') {
      for (const word of String(e.activation || '').split(',').map((w) => w.trim()).filter(Boolean)) {
        const b = document.createElement('button');
        b.textContent = word;
        b.title = 'Put "' + word + '" at the end of the prompt';
        b.addEventListener('click', () => Gen.addWords(word));
        words.append(b);
      }
      $('gen-pics-words-add').disabled = !String(e.activation || '').trim();
    }
    const civitai = $('gen-pics-civitai');
    civitai.hidden = !file;
    civitai.disabled = !e.civitai;
    civitai.title = e.civitai ? 'Open ' + e.civitai + ' in your browser' : 'No page on Civitai is known for it: Find on Civitai looks it up';
  }
  $('gen-pics-words-add').addEventListener('click', () => detail && Gen.addWords(detail.activation));
  $('gen-pics-civitai').addEventListener('click', () => { if (detail && detail.civitai) window.open(detail.civitai); });

  // --- A card's click -------------------------------------------------------------------------------------------------------------

  let acting = false; // a model or workflow being chosen waits for ComfyUI's lists: one at a time
  async function act(kind, entry) {
    if (acting) return;
    show(entry);
    if (kind === 'loras') {
      const was = Gen.inRows(entry.name) && !row;
      if (was) Gen.dropLora(entry.name);
      const why = was ? '' : Gen.takeLora(row, entry);
      if (!why && row) return box.close();
      status(why || (was ? 'Took ' + entry.stem + ' out of the rows' : 'Added ' + entry.stem + ' as a row'));
      return render();
    }
    acting = true;
    try {
      if (kind === 'workflows') {
        status(await Gen.chooseWorkflow(entry.name) || 'Chose ' + entry.name);
      } else {
        const before = Gen.workflow() && Gen.workflow().name, name = G.workflowFor(entry, Gen.workflow(), Gen.workflows());
        const why = name ? await Gen.chooseModel(name, entry.name) : 'No workflow in Create takes ' + entry.stem;
        status(why || 'Chose ' + entry.stem + ' in Model' + (name !== before ? ', with the workflow ' + name : ''));
      }
    } finally {
      acting = false;
    }
    if (box.open) render();
  }

  // --- Find on Civitai -------------------------------------------------------------------------------------------------------------

  function renderFind() {
    const button = $('gen-pics-find'), file = tab !== 'workflows';
    button.hidden = !file;
    const todo = G.findable(shown).length;
    button.textContent = finding ? 'Stop' : 'Find on Civitai';
    button.classList.toggle('ic-magnifying-glass', !finding);
    button.classList.toggle('ic-stop', !!finding);
    button.disabled = !finding && !todo;
    button.title = finding ? 'Stop looking up: the ones done so far keep what was found'
      : todo ? 'Find on Civitai: look the ' + todo + ' shown that were never looked up (or not found a month ago) up on Civitai by their hash, and write what is found (base model, trigger words, notes, a preview) beside each, as LoRA Info and Checkpoint Info do in Forge'
        : 'Find on Civitai: every file shown has been looked up';
  }

  const PAUSE = 1000; // between two lookups, as LoRA Info: Civitai is asked gently
  async function find() {
    if (finding) {
      finding.stop = true;
      return;
    }
    const kind = tab, todo = G.findable(shown);
    if (!todo.length) return;
    finding = { kind, stop: false };
    renderFind();
    const count = { found: 0, notFound: 0, failed: 0, stopped: '' };
    let inARow = 0;
    for (const [i, e] of todo.entries()) {
      if (finding.stop) { count.stopped = 'Stop was pressed'; break; }
      if (i) await new Promise((r) => setTimeout(r, PAUSE));
      status('Looking up ' + (i + 1) + ' of ' + todo.length + ': ' + e.stem);
      let got;
      try {
        got = await comfy.lookup(kind === 'loras' ? 'lora' : 'model', e.name);
      } catch (err) {
        got = { status: 'failed', message: String(err && err.message) };
      }
      pictures[kind].delete(e.name);
      if (got.status === 'failed') {
        count.failed++;
        inARow++;
        if (window.KajibaErrorLog) window.KajibaErrorLog.report('Find on Civitai, ' + e.name + ': ' + got.message);
        // As LoRA Info: Civitai asking to wait stops the run, and so do three that could not be answered in a row.
        if (got.stop || inARow >= 3) { count.stopped = got.message; break; }
      } else {
        inARow = 0;
        if (got.status === 'not_found') count.notFound++;
        else count.found++;
      }
    }
    finding = null;
    if (kind === 'loras') await Gen.reloadLoras();
    else models = await comfy.models().catch(() => models);
    status(G.summary(count));
    if (box.open) render();
  }
  $('gen-pics-find').addEventListener('click', find);

  // --- The box's own controls -------------------------------------------------------------------------------------------------

  // What is shown changed: the order goes by the workflow chosen now.
  const fresh = () => {
    own = Gen.workflow() && Gen.workflow().family;
    render();
  };
  for (const t of G.TABS) {
    $('gen-pics-tab-' + t).addEventListener('click', () => {
      tab = kept.tab = t;
      keep();
      detail = null;
      fresh();
    });
  }
  // Left and right move between the tabs, as in a tab list.
  $('gen-pics-tab-models').parentElement.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const i = (G.TABS.indexOf(tab) + (ev.key === 'ArrowRight' ? 1 : G.TABS.length - 1)) % G.TABS.length;
    $('gen-pics-tab-' + G.TABS[i]).click();
    $('gen-pics-tab-' + G.TABS[i]).focus();
  });
  $('gen-pics-search').addEventListener('input', fresh);
  $('gen-pics-family').addEventListener('change', fresh);
  $('gen-pics-sort').addEventListener('change', () => { kept.sort = $('gen-pics-sort').value; keep(); fresh(); });
  $('gen-pics-close').addEventListener('click', () => box.close());
  // Closed while Find on Civitai runs: it stops after the file it is on.
  box.addEventListener('close', () => { if (finding) finding.stop = true; row = null; });

  window.BloomGallery = { open, isOpen: () => box.open };
})();

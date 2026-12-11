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
  // The models some workflow takes (comfy.models): asked once in each opening, when Checkpoints is first shown (optimizer review
  // 2026-12-11: opened for a LoRA row, the list was built and never used).
  let models = [], modelsAsked = false;
  let stop = null; // the card that is the grid's tab stop
  let shown = []; // what the grid shows now: [{ entry, other }]
  // What the order and the dimming go by: the workflow's family and how often each LoRA was picked. Read when the box opens and when
  // what it shows is changed, never after a card's click: a click can choose another workflow or count a LoRA once more, and the
  // cards must not move under the pointer (UX review 2026-12-11-5, M2).
  let own = null, used = {};
  let detail = null; // the entry beside the grid
  let finding = null; // Find on Civitai while it runs: { kind, stop, why }
  const pictures = { models: new Map(), loras: new Map() }; // a file's preview as a data URL (null: none), asked once its card is seen
  // The trigger words chosen for each LoRA, by its name, while the box is open: what its row has to begin with, or none. One rule for
  // every LoRA, in the rows or not (UX review 2026-12-11-6, L5): what is not given to a row is gone when the box closes.
  const picked = new Map();
  const pickedOf = (e) => {
    if (!picked.has(e.name)) picked.set(e.name, new Set((Gen.inRows(e.name) && Gen.wordsIn(e.name)) || []));
    return picked.get(e.name);
  };
  const P = window.BloomPrompt;
  // The detail follows a card the pointer rests on, not one it passes on its way to the words (UX review 2026-12-11-6, H1: from a card
  // in the first column to its words the pointer crossed four others, and the detail was the last one's).
  const REST_MS = 200;
  let resting = null;
  const unrest = () => { clearTimeout(resting); resting = null; };

  const entries = (kind) => (kind === 'loras' ? Gen.loras() : kind === 'models' ? models : Gen.workflows());
  const status = (text, error = false) => {
    $('gen-pics-status').textContent = text;
    $('gen-pics-status').classList.toggle('error', !!error);
  };
  function picture(kind, name) {
    const cache = pictures[kind];
    if (!cache) return Promise.resolve(null);
    if (!cache.has(name)) cache.set(name, (kind === 'loras' ? comfy.loraPicture(name) : comfy.modelPicture(name)).catch(() => null));
    return cache.get(name);
  }
  // What is in use in Create, read once for a drawing (optimizer review 2026-12-11: the rows were read from the page for each card).
  const using = () => ({ rows: Gen.rowNames(), model: Gen.model(), flow: Gen.workflow() && Gen.workflow().name });
  const inUse = (kind, e, now) => (kind === 'loras' ? now.rows.has(e.name) : kind === 'models' ? now.model === e.name : now.flow === e.name);
  const cards = () => [...$('gen-pics-grid').querySelectorAll('.gen-pic')];

  // --- Opening ------------------------------------------------------------------------------------------------------------------

  // which: the tab ('models', 'loras', 'workflows'; the last one used without); opts: { row, search, all }.
  async function open(which, opts = {}) {
    if (!Gen.ready()) return Gen.say('The gallery waits for ComfyUI to start', true);
    if (box.open) return;
    if (G.TABS.includes(which)) tab = which;
    row = opts.row || null;
    $('gen-pics-title').textContent = row ? 'Gallery: a LoRA for the row' : 'Gallery';
    $('gen-pics-search').value = opts.search || '';
    const family = $('gen-pics-family');
    family.textContent = '';
    for (const f of G.families(Gen.workflows())) family.append(new Option(f.label, f.value));
    const mine = Gen.workflow() && Gen.workflow().family;
    family.value = opts.all || !mine ? G.ALL : mine;
    // Find on Civitai still running from before the box closed says where it is.
    if (!finding) status('');
    detail = null;
    picked.clear();
    unrest();
    modelsAsked = false;
    fresh();
    box.showModal();
    $('gen-pics-search').focus();
    if (tab === 'models') await askModels();
  }
  async function askModels() {
    if (modelsAsked) return;
    modelsAsked = true;
    try {
      models = await comfy.models();
    } catch (err) {
      status(String(err && err.message), true);
    }
    if (box.open && tab === 'models') render();
  }
  $('gen-gallery').addEventListener('click', () => open());

  // --- Drawing ------------------------------------------------------------------------------------------------------------------

  // A card's picture once it is seen: the file's preview in place of the empty frame, which stays when it has none.
  const seen = new IntersectionObserver((items) => {
    for (const item of items) {
      if (!item.isIntersecting) continue;
      seen.unobserve(item.target);
      const c = item.target, { kind, name } = c.dataset;
      picture(kind, name).then((url) => {
        const frame = url && c.querySelector('.gen-pic-none');
        if (!frame) return;
        const img = document.createElement('img');
        img.alt = '';
        img.src = url;
        frame.replaceWith(img);
      });
    }
  }, { root: $('gen-pics-grid') });

  function render() {
    unrest(); // a card waiting to be shown may be gone
    for (const t of G.TABS) {
      const b = $('gen-pics-tab-' + t);
      b.setAttribute('aria-selected', String(t === tab));
      b.tabIndex = t === tab ? 0 : -1;
    }
    const kind = tab, all = entries(kind), sort = $('gen-pics-sort');
    // The order chosen last; but Most used is for LoRAs, and a workflow has no file to be new: there it is by name, and the list
    // says so (code review 2026-12-11: Most used stood on Checkpoints, sorting by name).
    let by = ['name', 'newest', 'used'].includes(kept.sort) ? kept.sort : 'name';
    if (kind === 'workflows' || (by === 'used' && kind !== 'loras')) by = 'name';
    sort.querySelector('option[value="used"]').hidden = kind !== 'loras';
    sort.value = by;
    sort.disabled = kind === 'workflows';
    shown = G.sorted(kind, G.shown(kind, all, $('gen-pics-search').value, $('gen-pics-family').value, own), sort.value, used);
    $('gen-pics-count').textContent = shown.length + ' of ' + all.length;
    renderFind();
    const grid = $('gen-pics-grid');
    grid.setAttribute('aria-label', NAMES[kind]);
    grid.setAttribute('aria-multiselectable', String(kind === 'loras'));
    $('gen-pics-panel').setAttribute('aria-labelledby', 'gen-pics-tab-' + kind);
    grid.textContent = '';
    const now = using();
    for (const { entry, other } of shown) grid.append(card(kind, entry, other, now));
    if (!shown.length) {
      const none = document.createElement('p');
      none.className = 'note gen-pics-none';
      none.textContent = kind === 'loras' && Gen.workflow() && !Gen.workflow().loras ? 'The workflow takes no LoRAs' : 'Nothing here' + ($('gen-pics-search').value.trim() ? ' with that search' : ' in this family');
      grid.append(none);
    }
    if (!detail || !shown.some((x) => x.entry === detail)) detail = shown.length ? shown[0].entry : null;
    // The grid's one tab stop: the card shown beside it, else the first.
    stop = null;
    const drawn = cards();
    const first = drawn.find((c) => detail && c.dataset.name === detail.name) || drawn[0];
    if (first) roam(first);
    renderDetail();
  }

  function card(kind, entry, other, now) {
    const c = document.createElement('button');
    c.className = 'gen-pic' + (other ? ' other' : '') + (kind === 'workflows' ? ' gen-pic-flow' : '');
    c.dataset.kind = kind;
    c.dataset.name = entry.name;
    c.setAttribute('role', 'option');
    c.tabIndex = -1;
    // A frame with an icon until the picture comes (a workflow has none): an <img> without a picture looked broken (L4).
    const frame = document.createElement('span');
    frame.className = 'gen-pic-none';
    const icon = document.createElement('span');
    icon.className = 'ic ' + (kind === 'workflows' ? 'ic-flower' : 'ic-image');
    frame.append(icon);
    const name = document.createElement('span');
    name.className = 'gen-pic-name';
    name.textContent = G.nameOf(kind, entry);
    const base = document.createElement('span');
    base.className = 'gen-pic-base';
    base.textContent = kind === 'workflows' ? entry.label || 'Family not known' : entry.base || entry.label || 'Base not known';
    c.append(frame, name, base);
    mark(c, kind, entry, other, now);
    c.addEventListener('click', () => act(kind, entry, c));
    // Nothing shown yet: at once. Else when the pointer has rested on the card; leaving it before then shows nothing.
    c.addEventListener('mousemove', () => {
      if (!detail) return show(entry);
      unrest();
      if (detail !== entry) resting = setTimeout(() => { resting = null; show(entry); }, REST_MS);
    });
    c.addEventListener('mouseleave', unrest);
    c.addEventListener('focus', () => { show(entry); roam(c); });
    if (kind !== 'workflows') seen.observe(c);
    return c;
  }

  // What a card says about itself now: in use, and what its click does.
  function mark(c, kind, e, other, now) {
    const used = inUse(kind, e, now);
    c.setAttribute('aria-selected', String(used));
    c.title = titleOf(kind, e, other, used);
  }
  // After a card's click: every card says what is so now, in its place (UX review 2026-12-11-5, H1: a grid drawn again lost the focus).
  function remark() {
    const kind = tab, byName = new Map(shown.map((x) => [x.entry.name, x])), now = using();
    for (const c of cards()) {
      const x = byName.get(c.dataset.name);
      if (x) mark(c, kind, x.entry, x.other, now);
    }
  }

  function titleOf(kind, e, other, used) {
    const what = kind === 'loras' ? (row ? 'Click: put it in the row' : used ? 'Click: take it out of the rows' : 'Click: add it as a row')
      : kind === 'models' ? 'Click: choose it in Model' : 'Click: choose it in Workflow';
    let why = '';
    if (other && kind === 'loras') why = '. Another family: it does little or nothing with this workflow';
    else if (other && kind === 'workflows') why = '. Another family than the workflow chosen when the gallery opened';
    else if (other) {
      const flow = G.workflowFor(e, Gen.workflow(), Gen.workflows());
      why = flow ? '. Another family: the click chooses ' + flow + ' with it' : '. No workflow in Create takes it';
    }
    return G.nameOf(kind, e) + (e.title && e.title !== e.stem ? ' (' + e.title + ')' : '') + '. ' + what + why;
  }

  // One card is the grid's tab stop (as in a listbox): the one last focused or clicked. Only the old and the new stop change.
  function roam(to) {
    if (stop === to) return;
    if (stop) stop.tabIndex = -1;
    to.tabIndex = 0;
    stop = to;
  }
  // The arrows move in the grid: left and right one card, up and down a row, Home and End to the ends; Enter and Space take it.
  $('gen-pics-grid').addEventListener('keydown', (ev) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) return;
    const all = cards(), at = all.indexOf(ev.target);
    if (at < 0) return;
    ev.preventDefault();
    // A row's length: the cards before the first one lower down.
    const top = (c) => Math.round(c.getBoundingClientRect().top), first = top(all[0]);
    let perRow = all.findIndex((c) => top(c) !== first);
    if (perRow < 1) perRow = all.length;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -perRow, ArrowDown: perRow }[ev.key];
    const to = ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, at + step));
    all[to].focus();
  });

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
      const chosen = pickedOf(e);
      const mark = (b, word) => {
        b.setAttribute('aria-pressed', String(chosen.has(word)));
        b.title = chosen.has(word) ? 'Chosen: "' + word + '" goes in with the LoRA. Click to leave it out'
          : 'Click to choose "' + word + '": then only the chosen words go in with the LoRA';
      };
      for (const word of P.triggerWords(e.activation)) {
        const b = document.createElement('button');
        b.textContent = word;
        mark(b, word);
        b.addEventListener('click', () => {
          if (chosen.has(word)) chosen.delete(word);
          else chosen.add(word);
          mark(b, word);
          renderWordsButton(e);
        });
        words.append(b);
      }
      renderWordsButton(e);
    }
    const civitai = $('gen-pics-civitai');
    civitai.hidden = !file;
    civitai.disabled = !e.civitai;
    civitai.title = e.civitai ? 'Open ' + e.civitai + ' in your browser' : 'No page on Civitai is known for it: Find on Civitai looks it up';
  }
  // The trigger words chosen for a LoRA, in the order its info has them (null: none chosen, so all of them).
  function chosenList(e) {
    const chosen = pickedOf(e);
    const list = P.triggerWords(e.activation).filter((w) => chosen.has(w));
    return list.length ? list : null;
  }
  // Where the LoRA is, for the button under its words (G.wordsButton).
  const whereOf = (e) => (row ? (Gen.inRows(e.name) ? 'taken' : 'row') : Gen.inRows(e.name) ? 'rows' : 'new');
  const wordCount = (e) => (chosenList(e) || []).length;
  function renderWordsButton(e) {
    const b = $('gen-pics-words-add');
    const got = G.wordsButton(whereOf(e), wordCount(e), P.triggerWords(e.activation).length);
    b.textContent = got.text;
    b.title = got.title;
    b.disabled = got.disabled;
  }
  // Under the words: the LoRA as a row with the words chosen, or its row given them.
  $('gen-pics-words-add').addEventListener('click', () => {
    const e = detail;
    if (!e || tab !== 'loras') return;
    const words = chosenList(e), where = whereOf(e), total = P.triggerWords(e.activation).length;
    if (where === 'taken') return;
    if (where === 'rows') {
      Gen.setWords(e.name, words);
      status('The row with ' + e.stem + ' adds ' + (words ? (words.length === 1 ? '1 of its words' : words.length + ' of its words') : 'all its words'));
    } else {
      const why = Gen.takeLora(row, e, words);
      if (!why && row) return box.close();
      status(why || 'Added ' + e.stem + ' as a row' + G.wordsSaid(wordCount(e), total), !!why);
    }
    remark();
    renderWordsButton(e);
  });
  $('gen-pics-civitai').addEventListener('click', () => { if (detail && detail.civitai) window.open(detail.civitai); });

  // --- A card's click -------------------------------------------------------------------------------------------------------------

  let acting = false; // a model or workflow being chosen waits for ComfyUI's lists: one at a time
  async function act(kind, entry, c) {
    if (acting) return;
    show(entry);
    roam(c);
    if (kind === 'loras') {
      const was = Gen.inRows(entry.name) && !row;
      if (was) Gen.dropLora(entry.name);
      const words = chosenList(entry);
      const why = was ? '' : Gen.takeLora(row, entry, words);
      if (!why && row) return box.close();
      const also = words ? G.wordsSaid(words.length, 1) : ''; // a card's click says the words only when some are chosen
      status(why || (was ? 'Took ' + entry.stem + ' out of the rows' : 'Added ' + entry.stem + ' as a row' + also), !!why);
      remark();
      if (detail === entry) renderWordsButton(entry);
      return;
    }
    acting = true;
    try {
      if (kind === 'workflows') {
        const why = await Gen.chooseWorkflow(entry.name);
        status(why || 'Chose ' + entry.name, !!why);
      } else {
        const before = Gen.workflow() && Gen.workflow().name, name = G.workflowFor(entry, Gen.workflow(), Gen.workflows());
        const why = name ? await Gen.chooseModel(name, entry.name) : 'No workflow in Create takes ' + entry.stem;
        status(why || 'Chose ' + entry.stem + ' in Model' + (name !== before ? ', with the workflow ' + name : ''), !!why);
      }
    } finally {
      acting = false;
    }
    if (box.open && tab === kind) remark();
  }

  // --- Find on Civitai -------------------------------------------------------------------------------------------------------------

  function renderFind() {
    const button = $('gen-pics-find');
    // Kept in its place on Workflows, so that the row does not move (L2).
    button.style.visibility = tab === 'workflows' ? 'hidden' : '';
    const todo = G.findable(shown).length;
    button.textContent = finding ? 'Stop' : 'Find on Civitai';
    button.classList.toggle('ic-magnifying-glass', !finding);
    button.classList.toggle('ic-stop', !!finding);
    button.disabled = tab === 'workflows' || (!finding && !todo);
    button.title = finding ? 'Stop looking up: the ones done so far keep what was found'
      : todo ? 'Find on Civitai: look the ' + todo + ' shown that were never looked up (or not found a month ago) up on Civitai by their hash, and write what is found (base model, trigger words, notes, a preview) beside each, as LoRA Info and Checkpoint Info do in Forge'
        : 'Find on Civitai: every file shown has been looked up';
  }

  const PAUSE = 1000; // between two lookups, as LoRA Info: Civitai is asked gently
  async function find() {
    if (finding) {
      finding.stop = true;
      finding.why = 'Stop was pressed';
      return;
    }
    const kind = tab, todo = G.findable(shown);
    if (!todo.length) return;
    finding = { kind, stop: false, why: '' };
    renderFind();
    const count = { found: 0, notFound: 0, failed: 0, stopped: '' };
    let inARow = 0;
    for (const [i, e] of todo.entries()) {
      if (finding.stop) { count.stopped = finding.why; break; }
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
    status(G.summary(count), count.failed > 0);
    if (box.open) render();
  }
  $('gen-pics-find').addEventListener('click', find);

  // --- The box's own controls -------------------------------------------------------------------------------------------------

  // What is shown changed: the order goes by the workflow chosen now, and by the picks so far.
  function fresh() {
    own = Gen.workflow() && Gen.workflow().family;
    used = { ...Gen.used() };
    render();
  }
  for (const t of G.TABS) {
    $('gen-pics-tab-' + t).addEventListener('click', () => {
      tab = kept.tab = t;
      keep();
      detail = null;
      fresh();
      if (t === 'models') askModels();
    });
  }
  // Left and right move between the tabs, as in a tab list, and Home and End to the first and the last.
  $('gen-pics-tab-models').parentElement.addEventListener('keydown', (ev) => {
    const at = G.TABS.indexOf(tab), n = G.TABS.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    $('gen-pics-tab-' + G.TABS[to]).click();
    $('gen-pics-tab-' + G.TABS[to]).focus();
  });
  $('gen-pics-search').addEventListener('input', fresh);
  $('gen-pics-family').addEventListener('change', fresh);
  $('gen-pics-sort').addEventListener('change', () => { kept.sort = $('gen-pics-sort').value; keep(); fresh(); });
  $('gen-pics-close').addEventListener('click', () => box.close());
  // Closed while Find on Civitai runs: it stops after the file it is on, and says why.
  box.addEventListener('close', () => {
    unrest();
    if (finding) {
      finding.stop = true;
      finding.why = finding.why || 'the gallery was closed';
    }
    row = null;
  });

  window.BloomGallery = { open, isOpen: () => box.open };
})();

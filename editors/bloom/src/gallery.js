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

  // --- On Civitai (stage 8b; John, 2026-12-11: the filter has On this computer or On Civitai, the same search box searches there,
  // and a card can be downloaded) ---------------------------------------------------------------------------------------------
  const civitai = window.kajiba.civitai;
  let source = kept.source === 'civitai' && civitai ? 'civitai' : 'local';
  // The search shown: its cards (models, each with its versions), the next page's cursor, and a number that a newer search
  // raises, so that an older answer is dropped.
  const civ = { hits: [], next: null, asking: false, failed: false, gen: 0 };
  const civPictures = new Map(); // a picture's address -> its data URL (null: none)
  const chosenVersion = new Map(); // a model's id -> the version chosen in its detail
  const steps = new Map(); // a version's id -> its download's last step (main/civitai-download.js)
  let folders = null; // where each kind goes: { loras, checkpoints, diffusion_models }
  let civTimer = null;
  const SEARCH_MS = 600; // a pause in typing before Civitai is asked
  const MORE_WAIT_MS = 15000; // after a next page that failed, before it is asked again (code review 2026-12-11-civitai, 1)
  // The hover texts that say what Search, Family, Sort and the Workflows tab do, for each source (UX review 8, L2).
  const TITLES = {
    local: {
      search: 'Finds them by file name, Civitai name, trigger words or base model',
      family: 'The model family shown: the workflow\'s at first. With All families, those not for the workflow\'s family come last, dimmed',
      sort: 'The order of the cards: by name, the newest files first, or (LoRAs) those picked most often in Bloom first',
      workflows: 'Bloom\'s workflows: a click chooses one in Workflow',
    },
    civitai: {
      search: 'Asks Civitai for models with these words in their names when you stop typing, or at once with Enter',
      family: 'The model family asked for on Civitai: the workflow\'s at first, or All families',
      sort: 'Civitai\'s order: the most downloaded, the highest rated or the newest first',
      workflows: 'ComfyUI workflows on Civitai: Load opens one in Load workflow, which says what ComfyUI lacks, and Save keeps it',
    },
  };
  const LOCAL_SORTS = [{ value: 'name', label: 'Name' }, { value: 'newest', label: 'Newest' }, { value: 'used', label: 'Most used' }];
  const WORDS_TITLE = $('gen-pics-words').title; // what the words box says on this computer, where its words can be chosen

  const entries = (kind) => (kind === 'loras' ? Gen.loras() : kind === 'models' ? models : Gen.workflows());
  // The line under the grid is one line, with the whole of it (and a download's folder) in its hover text (UX review 8, M4).
  const status = (text, error = false, more = '') => {
    const line = $('gen-pics-status');
    line.textContent = text;
    line.title = text ? text + (more ? '. ' + more : '') : '';
    line.classList.toggle('error', !!error);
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
    // The source chosen last (opts.source: another), but for a LoRA row what is on this computer.
    const want = opts.source || kept.source;
    source = !row && want === 'civitai' && civitai ? 'civitai' : 'local';
    $('gen-pics-source').value = source;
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
    if (source === 'civitai') civSearch();
    else fresh();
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
    if (box.open && tab === 'models') {
      if (source === 'civitai') remarkCiv();
      else render();
    }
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

  function renderTabs() {
    for (const t of G.TABS) {
      const b = $('gen-pics-tab-' + t);
      b.setAttribute('aria-selected', String(t === tab));
      b.tabIndex = t === tab ? 0 : -1;
    }
    const said = TITLES[source];
    $('gen-pics-tab-workflows').title = said.workflows;
    // On Civitai the Workflows tab asks for workflows, which a card loads (UX review 2026-12-11-9, L2).
    const flows = source === 'civitai' && tab === 'workflows';
    const search = flows ? said.search.replace('for models', 'for workflows') : said.search;
    for (const id of ['search', 'family', 'sort']) $('gen-pics-' + id).title = $('gen-pics-' + id).parentElement.title = id === 'search' ? search : said[id];
    $('gen-pics-version').title = $('gen-pics-version-row').title = flows ? 'The version of the workflow the card loads: the newest at first'
      : 'The version of the model the card downloads: the newest for the family chosen at first';
  }
  // The Sort list's choices: this computer's or Civitai's, written again only when they change.
  function setSorts(list) {
    const sort = $('gen-pics-sort');
    if ([...sort.options].map((o) => o.value).join() === list.map((s) => s.value).join()) return;
    sort.textContent = '';
    for (const s of list) sort.append(new Option(s.label, s.value));
  }

  function render() {
    unrest(); // a card waiting to be shown may be gone
    renderTabs();
    if (source === 'civitai') return renderCivitai(0);
    setSorts(LOCAL_SORTS);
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
    follow(c, entry);
    if (kind !== 'workflows') seen.observe(c);
    return c;
  }
  // The detail follows a card: at once when nothing is shown, else when the pointer has rested on it (leaving it before then shows
  // nothing), and when it has the focus.
  function follow(c, entry) {
    c.addEventListener('mousemove', () => {
      if (!detail) return show(entry);
      unrest();
      if (detail !== entry) resting = setTimeout(() => { resting = null; show(entry); }, REST_MS);
    });
    c.addEventListener('mouseleave', unrest);
    c.addEventListener('focus', () => { show(entry); roam(c); });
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
    $('gen-pics-version-row').hidden = $('gen-pics-download').hidden = source !== 'civitai';
    if (!e) return;
    if (source === 'civitai') return renderCivDetail(e);
    const big = $('gen-pics-big');
    big.hidden = !file;
    big.removeAttribute('src');
    if (file) picture(kind, e.name).then((url) => { if (url && detail === e) big.src = url; });
    const looked = !file ? '' : e.looked === 'not_found' ? 'Not on Civitai: it was looked up' : !e.looked && !e.civitai ? 'Not looked up on Civitai yet' : '';
    const takers = kind === 'models' && e.workflows ? 'Workflows that take it: ' + e.workflows.join(', ') : '';
    texts({
      'gen-pics-name': file ? e.title || e.stem : e.name,
      'gen-pics-file': file ? e.name : e.builtin ? 'Comes with Kajiba' : 'Yours, made with Load workflow',
      'gen-pics-base': file ? (e.base || 'Base not known') + (e.label && e.label !== e.base ? ', ' + e.label : '') : e.label || 'Family not known',
      'gen-pics-more': [looked, takers].filter(Boolean).join('. '),
      'gen-pics-goes': '',
    });
    const words = $('gen-pics-words');
    words.textContent = '';
    words.title = WORDS_TITLE;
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
  $('gen-pics-civitai').addEventListener('click', () => {
    if (!detail) return;
    if (source === 'civitai') window.open(G.civitaiPage(detail, versionOf(detail)));
    else if (detail.civitai) window.open(detail.civitai);
  });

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

  // --- On Civitai ------------------------------------------------------------------------------------------------------------------

  const versionOf = (hit) => G.versionFor(hit, $('gen-pics-family').value, chosenVersion.get(hit.id));
  // The files of a tab on this computer, by their names: what a card's file is compared with.
  const there = (hit, v) => hit.tab !== 'workflows' && G.onDisk(v.file.name, hit.tab === 'loras' ? Gen.loras() : models);
  let loadingFlow = null; // the version of a workflow being read from Civitai (stage 8c)
  // A card's button as it is now: a workflow's Load, or a model's Download, Stop or tick.
  const buttonFor = (hit, v) => (hit.tab === 'workflows' ? G.loadButton(hit.name, loadingFlow === v.id) : G.getButton(hit.name, there(hit, v), steps.get(v.id)));
  const running = (v) => { const s = steps.get(v.id); return !!s && ['queued', 'downloading', 'paused'].includes(s.state); };
  const civPicture = (url) => {
    if (!url) return Promise.resolve(null);
    if (!civPictures.has(url)) civPictures.set(url, civitai.picture(url).catch(() => null));
    return civPictures.get(url);
  };

  // One page of a search with what the box says now; more: the next page, added after the cards there are.
  async function civSearch(more = false) {
    clearTimeout(civTimer);
    // A search typed On Civitai and left for On this computer before the pause ended is not asked (UX review 8, M3).
    if (source !== 'civitai' || !box.open) return;
    if (more && (!civ.next || civ.asking)) return;
    const gen = ++civ.gen, cursor = more ? civ.next : '', kind = tab;
    if (!more) {
      civ.hits = [];
      civ.next = null;
      civ.failed = false;
      detail = null;
    }
    civ.asking = true;
    if (!more) renderCivitai(0);
    try {
      const got = await civitai.search({ tab: kind, query: $('gen-pics-search').value, sort: $('gen-pics-sort').value, family: $('gen-pics-family').value, cursor });
      if (gen !== civ.gen) return;
      const had = new Set(civ.hits.map((h) => h.id)), from = civ.hits.length;
      civ.hits = civ.hits.concat(got.hits.filter((h) => !had.has(h.id)).map((h) => ({ ...h, tab: kind })));
      civ.next = got.next;
      civ.asking = false;
      if (!more) status(got.narrowed ? '' : 'Civitai has no base model of this family, so the cards are of every family');
      if (box.open && source === 'civitai') renderCivitai(more ? from : 0);
    } catch (err) {
      if (gen !== civ.gen) return;
      civ.asking = false;
      civ.failed = !more;
      status(String(err && err.message), true);
      if (!box.open || source !== 'civitai') return;
      // A next page that failed is asked again after a wait, not at once: the last card is still in sight, and the observer would
      // ask again and again while Civitai is down or asks to wait.
      if (more) civTimer = setTimeout(() => { if (gen === civ.gen) watchEnd(); }, MORE_WAIT_MS);
      else renderCivitai(0);
    }
  }
  // The next page is asked for when the last card comes into sight.
  function watchEnd() {
    atEnd.disconnect();
    const drawn = cards();
    if (civ.next && drawn.length && box.open && source === 'civitai') atEnd.observe(drawn[drawn.length - 1]);
  }

  // The next page when the last card comes into sight.
  const atEnd = new IntersectionObserver((items) => {
    if (items.some((i) => i.isIntersecting)) {
      atEnd.disconnect();
      civSearch(true);
    }
  }, { root: $('gen-pics-grid'), rootMargin: '200px' });
  // A Civitai card's picture once it is seen.
  const civSeen = new IntersectionObserver((items) => {
    for (const item of items) {
      if (!item.isIntersecting) continue;
      civSeen.unobserve(item.target);
      const c = item.target;
      civPicture(c.dataset.picture).then((url) => {
        const frame = url && c.dataset.picture && c.querySelector('.gen-pic-none');
        if (!frame) return;
        const img = document.createElement('img');
        img.alt = '';
        img.src = url;
        frame.replaceWith(img);
      });
    }
  }, { root: $('gen-pics-grid') });

  // The grid On Civitai, the cards from `from` on drawn (0: all of them again).
  function renderCivitai(from) {
    renderTabs();
    setSorts(G.CIVITAI_SORTS);
    const sort = $('gen-pics-sort');
    sort.disabled = false;
    sort.value = G.CIVITAI_SORTS.some((s) => s.value === kept.civSort) ? kept.civSort : 'downloads';
    const find = $('gen-pics-find');
    find.style.visibility = 'hidden';
    find.disabled = true;
    shown = [];
    $('gen-pics-count').textContent = civ.asking && !civ.hits.length ? 'Searching' : civ.hits.length + ' shown' + (civ.next ? ', more below' : '');
    const grid = $('gen-pics-grid');
    grid.setAttribute('aria-label', NAMES[tab] + ' on Civitai');
    grid.setAttribute('aria-multiselectable', 'false');
    $('gen-pics-panel').setAttribute('aria-labelledby', 'gen-pics-tab-' + tab);
    if (!from) grid.textContent = '';
    for (const hit of civ.hits.slice(from)) grid.append(civCard(hit));
    if (!civ.hits.length) {
      const none = document.createElement('p');
      none.className = 'note gen-pics-none';
      none.textContent = civ.asking ? 'Searching Civitai' : civ.failed ? 'Civitai did not answer: the line below says why'
        : 'Nothing on Civitai' + ($('gen-pics-search').value.trim() ? ' with that search' : '');
      grid.append(none);
    }
    watchEnd();
    const drawn = cards();
    if (from) return;
    if (!detail || !civ.hits.includes(detail)) detail = civ.hits[0] || null;
    stop = null;
    const first = drawn.find((c) => detail && Number(c.dataset.id) === detail.id) || drawn[0];
    if (first) roam(first);
    if (!folders && civ.hits.length) civitai.folders().then((f) => { folders = f; if (box.open && source === 'civitai') renderDetail(); }).catch(() => {});
    renderDetail();
  }

  function civCard(hit) {
    const v = versionOf(hit);
    const cell = document.createElement('div');
    cell.className = 'gen-pic-cell';
    cell.setAttribute('role', 'none');
    const c = document.createElement('button');
    // A workflow's card looks as it does on this computer: two lines of name, the flower (UX review 2026-12-11-9, L10).
    const flow = hit.tab === 'workflows';
    c.className = 'gen-pic' + (flow ? ' gen-pic-flow' : '');
    c.dataset.id = String(hit.id);
    c.dataset.name = hit.name;
    c.dataset.picture = v.picture || '';
    c.setAttribute('role', 'option');
    c.tabIndex = -1;
    const frame = document.createElement('span');
    frame.className = 'gen-pic-none';
    const icon = document.createElement('span');
    icon.className = 'ic ' + (flow ? 'ic-flower' : 'ic-image');
    frame.append(icon);
    const name = document.createElement('span');
    name.className = 'gen-pic-name';
    name.textContent = hit.name;
    const base = document.createElement('span');
    base.className = 'gen-pic-base';
    base.textContent = v.base || 'Base not known';
    c.append(frame, name, base);
    c.addEventListener('click', () => { show(hit); roam(c); });
    follow(c, hit);
    const get = document.createElement('button');
    get.className = 'gen-pic-get ic-only ic-arrow-line-down';
    // The keyboard and a screen reader have the detail's Download: this one is no tab stop, and not a part of the list (UX review 8, L6).
    get.tabIndex = -1;
    get.setAttribute('aria-hidden', 'true');
    get.addEventListener('click', () => download(hit));
    cell.append(c, get);
    markCiv(cell, hit);
    civSeen.observe(c);
    return cell;
  }

  // What a Civitai card says now: on this computer, downloading, or to be downloaded.
  function markCiv(cell, hit) {
    const v = versionOf(hit), c = cell.querySelector('.gen-pic'), get = cell.querySelector('.gen-pic-get');
    const on = there(hit, v), b = buttonFor(hit, v);
    c.setAttribute('aria-selected', String(on));
    c.title = hit.name + (hit.creator ? ' by ' + hit.creator : '') + ', ' + (v.base || 'base not known') + '. Click: show it beside the grid' + (on ? '. It is on this computer' : '');
    getLooks(get, b, v);
  }
  // A download button as the step says: its text, icon, hover text and whether it can be pressed.
  function getLooks(get, b, v) {
    get.textContent = b.label;
    get.title = v.file.safe ? b.title : v.file.name + ' is not a .safetensors file: Kajiba downloads only those, for another kind can run code when it is loaded';
    get.disabled = b.disabled || !v.file.safe;
    for (const icon of G.ICONS) get.classList.toggle(icon, icon === b.icon);
  }
  // The cards marked again: all, or (versionId) those showing that version.
  function remarkCiv(versionId) {
    const byId = new Map(civ.hits.map((h) => [h.id, h]));
    for (const cell of $('gen-pics-grid').querySelectorAll('.gen-pic-cell')) {
      const hit = byId.get(Number(cell.querySelector('.gen-pic').dataset.id));
      if (hit && (versionId === undefined || versionOf(hit).id === versionId)) markCiv(cell, hit);
    }
    if (detail && source === 'civitai' && (versionId === undefined || versionOf(detail).id === versionId)) renderDetail();
  }

  function renderCivDetail(hit) {
    const v = versionOf(hit);
    const big = $('gen-pics-big');
    big.hidden = false;
    big.removeAttribute('src');
    civPicture(v.picture).then((url) => { if (url && detail === hit && versionOf(hit) === v) big.src = url; });
    // The lines above the words are cut at two lines with the whole in their hover text, and the words scroll in their own box, so
    // Version, Civitai and Download always stand in the column (UX review 8, H1).
    texts({
      'gen-pics-name': hit.name,
      'gen-pics-file': v.file.name + ', ' + G.sizeText(v.file.sizeKB * 1024) + (v.file.safe ? '' : '. Not a .safetensors file: Kajiba does not download it'),
      'gen-pics-base': (v.base || 'Base not known') + (v.label && v.label !== v.base ? ', ' + v.label : ''),
    });
    const where = folders && folders[v.kind];
    texts({
      'gen-pics-more': [hit.creator ? 'By ' + hit.creator : '', hit.downloads.toLocaleString('en') + ' downloads'].filter(Boolean).join('. '),
      // One line (UX review 2026-12-11-9, L1: the longer sentence was always cut); the box and help say the rest.
      'gen-pics-goes': hit.tab === 'workflows' ? 'Opens in Load workflow, not in a folder' : where ? 'Goes to ' + where : '',
    });
    const words = $('gen-pics-words');
    words.textContent = '';
    words.title = 'Its trigger words on Civitai: they come with the LoRA, and once it is on this computer you can choose among them';
    for (const word of v.words) {
      const w = document.createElement('span');
      w.className = 'gen-pics-word';
      w.textContent = word;
      words.append(w);
    }
    words.hidden = !v.words.length;
    $('gen-pics-words-add').hidden = true;
    const pick = $('gen-pics-version');
    pick.textContent = '';
    for (const x of hit.versions) pick.append(new Option(x.name + (x.base ? ' (' + x.base + ')' : ''), String(x.id)));
    pick.value = String(v.id);
    pick.disabled = hit.versions.length < 2;
    const page = $('gen-pics-civitai');
    page.hidden = false;
    page.disabled = false;
    page.title = 'Open its page on Civitai in your browser';
    const get = $('gen-pics-download'), focused = document.activeElement === get;
    getLooks(get, buttonFor(hit, v), v);
    // Download pressed with the keyboard and now on this computer: the focus goes to the card, not to the page (UX review 8, L5).
    if (focused && get.disabled && stop) stop.focus();
  }
  // Each element's text, and the whole of it in its hover text (an element cut at two lines shows the rest there).
  function texts(by) {
    for (const [id, text] of Object.entries(by)) {
      $(id).textContent = text;
      $(id).title = text;
      $(id).hidden = !text;
    }
  }
  $('gen-pics-version').addEventListener('change', () => {
    const hit = detail;
    if (!hit || source !== 'civitai') return;
    chosenVersion.set(hit.id, Number($('gen-pics-version').value));
    const c = cards().find((x) => Number(x.dataset.id) === hit.id);
    if (c) {
      const cell = civCard(hit);
      c.parentElement.replaceWith(cell);
      if (stop === c) { stop = null; roam(cell.querySelector('.gen-pic')); }
    }
    renderDetail();
  });

  // A card's download: queued, or stopped when it runs.
  function download(hit) {
    const v = versionOf(hit);
    if (hit.tab === 'workflows') return loadFlow(hit, v);
    if (running(v)) return civitai.stop(v.id).catch((err) => status(String(err && err.message), true));
    const name = hit.name + (hit.versions.length > 1 ? ' ' + v.name : '');
    return civitai.download(hit.tab, v.id, name).catch((err) => status(String(err && err.message), true));
  }
  $('gen-pics-download').addEventListener('click', () => { if (detail && source === 'civitai') download(detail); });

  // A workflow from Civitai (stage 8c): read by the main process and shown in Load workflow, over the gallery; once it is saved the
  // gallery closes, and Create has it chosen.
  let loadingName = '';
  async function loadFlow(hit, v) {
    // One file at a time, said rather than ignored (UX review 2026-12-11-9, L4).
    if (loadingFlow) return status('Reading ' + loadingName + ' first');
    const from = document.activeElement;
    loadingFlow = v.id;
    loadingName = hit.name;
    remarkCiv(v.id);
    status('Reading ' + hit.name + ' from Civitai');
    try {
      const draft = await civitai.workflow(v.id, hit.name);
      status('');
      // The gallery closed, or shows something else, since the file was asked for: nothing opens over it unasked (L4).
      if (!box.open || source !== 'civitai' || tab !== 'workflows') return;
      Gen.showDraft(draft, () => box.close());
      // Escape or Cancel go back to the Load that opened it, not to the grid's card (L9).
      $('gen-load').addEventListener('close', () => { if (box.open && from && from.isConnected) from.focus(); }, { once: true });
    } catch (err) {
      status(String(err && err.message), true);
    } finally {
      loadingFlow = null;
      remarkCiv(v.id);
    }
  }

  // Each step of a download: on the box's line while it is open, else the last one on Bloom's; one that came is under On this
  // computer at once.
  if (civitai) {
    civitai.onDownload(async (e) => {
      steps.set(e.id, e);
      const said = G.downloadSaid(e), failed = e.state === 'failed';
      if (failed && window.KajibaErrorLog) window.KajibaErrorLog.report('Download from Civitai: ' + said);
      if (box.open) status(said, failed, e.folder ? 'In ' + e.folder : '');
      else if (['done', 'failed', 'stopped'].includes(e.state)) Gen.say(said, failed);
      if (e.state === 'done' && !e.there) {
        if (e.tab === 'loras') await Gen.reloadLoras();
        else models = await comfy.models().catch(() => models);
        pictures[e.tab === 'loras' ? 'loras' : 'models'].clear();
      }
      // A step on the way marks the cards of its version only; one that ends marks them all, for a file may be on this computer now
      // (optimizer review 2026-12-11-civitai: each step marked every card against every file, 52 ms for 150 cards and 3000 files).
      const ended = ['done', 'failed', 'stopped'].includes(e.state);
      if (box.open && source === 'civitai') ended ? remarkCiv() : remarkCiv(e.id);
      else if (box.open && e.state === 'done') render();
    });
  }

  // --- The box's own controls -------------------------------------------------------------------------------------------------

  // What is shown changed: the order goes by the workflow chosen now, and by the picks so far.
  function fresh() {
    own = Gen.workflow() && Gen.workflow().family;
    used = { ...Gen.used() };
    render();
  }
  // The search, the family or the order changed: on this computer the cards are drawn again; On Civitai it is asked again, at once
  // or (`now` false, while typing) after a pause.
  function changed(now) {
    if (source !== 'civitai') return fresh();
    clearTimeout(civTimer);
    if (now) civSearch();
    else civTimer = setTimeout(() => civSearch(), SEARCH_MS);
  }
  for (const t of G.TABS) {
    $('gen-pics-tab-' + t).addEventListener('click', () => {
      tab = kept.tab = t;
      keep();
      detail = null;
      if (source === 'civitai') civSearch();
      else fresh();
      if (t === 'models') askModels();
    });
  }
  // Left and right move between the tabs, as in a tab list, and Home and End to the first and the last.
  $('gen-pics-tab-models').parentElement.addEventListener('keydown', (ev) => {
    const list = G.TABS, at = list.indexOf(tab), n = list.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    $('gen-pics-tab-' + list[to]).click();
    $('gen-pics-tab-' + list[to]).focus();
  });
  $('gen-pics-source').addEventListener('change', () => {
    source = kept.source = $('gen-pics-source').value === 'civitai' && civitai ? 'civitai' : 'local';
    keep();
    // A search waiting for the pause, or on its way, is not drawn over the other source (UX review 8, M3).
    clearTimeout(civTimer);
    civ.gen++;
    civ.asking = false;
    atEnd.disconnect();
    detail = null;
    status('');
    if (source === 'civitai') civSearch();
    else fresh();
    if (tab === 'models') askModels();
  });
  $('gen-pics-search').addEventListener('input', () => changed(false));
  $('gen-pics-search').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && source === 'civitai') changed(true);
  });
  $('gen-pics-family').addEventListener('change', () => changed(true));
  $('gen-pics-sort').addEventListener('change', () => {
    if (source === 'civitai') kept.civSort = $('gen-pics-sort').value;
    else kept.sort = $('gen-pics-sort').value;
    keep();
    changed(true);
  });
  $('gen-pics-close').addEventListener('click', () => box.close());
  // Closed while Find on Civitai runs: it stops after the file it is on, and says why. A search not asked yet is not asked.
  box.addEventListener('close', () => {
    unrest();
    clearTimeout(civTimer);
    civPictures.clear(); // Civitai's pictures as data URLs are not kept between openings (optimizer review 2026-12-11-civitai)
    if (finding) {
      finding.stop = true;
      finding.why = finding.why || 'the gallery was closed';
    }
    row = null;
  });

  // --- File > Settings, Bloom: Civitai's API key (docs/first-run.md, 6) -----------------------------------------------------------
  // As Enhance's key: Enter or leaving the box keeps what is typed, Escape drops it, the key is never shown. The box says where the
  // key in use comes from: one kept here, or else LoRA Info's in Forge.
  const keyBox = $('civitai-key'), forgetKey = $('civitai-key-forget');
  const KEY_SAID = { kept: 'Kept: type another to replace it', forge: 'Forge\'s, from LoRA Info: type one to use your own', none: 'None: searching needs none, some downloads do' };
  function showKey(state) {
    if (!state) return;
    keyBox.placeholder = KEY_SAID[state.from] || KEY_SAID.none;
    forgetKey.disabled = state.from !== 'kept'; // greyed, not hidden: the box keeps its width
  }
  async function keepKey(text) {
    try {
      showKey(await civitai.setKey(text));
      keyBox.removeAttribute('aria-invalid');
    } catch (err) {
      if (window.KajibaSettings) window.KajibaSettings.reveal(keyBox, String(err && err.message));
    }
  }
  if (keyBox) {
    keyBox.addEventListener('change', () => {
      const typed = keyBox.value;
      keyBox.value = '';
      if (typed.trim()) keepKey(typed);
    });
    keyBox.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') keyBox.dispatchEvent(new Event('change', { bubbles: true }));
      else if (ev.key === 'Escape') keyBox.value = '';
    });
    forgetKey.addEventListener('click', () => keepKey('').then(() => keyBox.focus()));
    civitai.keyState().then(showKey, () => {});
    if (window.KajibaSettings) window.KajibaSettings.onOpen(() => { civitai.keyState().then(showKey, () => {}); });
  }

  window.BloomGallery = { open, isOpen: () => box.open };
})();

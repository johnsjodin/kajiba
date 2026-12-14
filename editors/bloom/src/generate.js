// Bloom's Generate mode, with ComfyUI as its engine (Kajiba's docs/bloom-generate.md, mockup D): no layers and no painting tools;
// the settings on the left, the workflow, its files, the prompt, the LoRAs and Generate on the right, the picture on the stage and
// the results under it, with Send to Edit. The page asks the main process for a workflow by name with values (window.kajiba.comfy);
// the rules of the form are src/gen-form.js, the prompt's src/prompt.js, the pop-ups src/gen-menus.js. Edit's own keys and drops do nothing while Generate shows (app.js asks body's
// data-mode).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const OwnForm = window.BloomOwnForm, Own = window.BloomOwn; // a loaded workflow's own controls, in a column of their own
  const Form = window.BloomGenForm, Prompt = window.BloomPrompt, Menus = window.BloomGenMenus, Info = window.BloomPngInfo;
  if (!$('gen-panel') || !comfy || !Form || !Prompt || !Menus || !Info || !OwnForm || !Own) return;

  const STORE = 'bloom-generate'; // what the form held, per workflow, so that it is there the next time
  const MODE = 'bloom-mode';
  // What the row under the picture has room for in John's window, and beside a workflow's own controls (288 px less).
  const MAX_THUMBS = 12, THUMBS_BESIDE = 7;
  const LORA_MIN_ROOM = 62; // the LoRA list keeps room for one row, once there is one, when a box is dragged taller
  const FIT_LEAST = 80; // the lowest the prompt box gives way to when Create needs room (about three lines)

  const stored = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  stored.byWorkflow = stored.byWorkflow || {};
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(stored)); } catch { /* full or off: the form is not kept */ } };

  let engine = null;       // ComfyUI's state, as the main process sends it
  let workflows = [];      // the workflows, described (main/workflow.js describe)
  let current = null;      // the one chosen
  let lists = null;        // what ComfyUI offers for its lists, once it is ready
  let loraEntries = [];    // its LoRAs with their info, for the workflow (main/library.js loraList)
  let styles = [];         // Bloom's styles (main/library.js)
  let chosenStyles = [];   // the names of the styles the prompt has
  let missing = [];        // the chosen files ComfyUI has not got
  let job = null;          // the job running: { id, runs, cancelling }
  let lastDone = 0;        // the highest job id that has ended: a late event of an ended job is let go
  let waiting = false;     // Generate was pressed while ComfyUI started
  const results = [];      // the pictures made, newest last: { file, seed, prompt (as made), picture, width, height }
  const changeListeners = []; // Edit's Refine (src/refine.js), told when the workflow, its files or ComfyUI's state change (renderGo)
  let shown = null;        // the result on the stage

  const ready = () => !!engine && engine.state === 'ready';
  // Generate's messages in the status line at the bottom, as Edit's (uicheck 2026-12-09, M8: they stood under the LoRA list, and the
  // line said Edit's). Each mode keeps its own line; the bar shows the one of the mode shown (Edit's is app.js's showStatus).
  let line = { text: '', error: false };
  const showLine = () => {
    $('status').textContent = $('status').title = line.text; // one line, so a long one is cut
    $('status').classList.toggle('error', line.error);
  };
  const say = (text, error) => {
    line = { text: text || '', error: !!(text && error) };
    if (document.body.dataset.mode === 'generate') showLine();
    // An error goes into Bloom's error log too (Help > Error log, shared/help-menu.js); ComfyUI's own words are in its tab.
    if (line.error && window.KajibaErrorLog) window.KajibaErrorLog.report('Create: ' + line.text);
  };

  // Something a number box would not take (shared/number-box.js).
  window.NumberBox.hear(window, (text) => { if (document.body.dataset.mode === 'generate') say(text); }, () => $('status').textContent);

  // --- The engine, in the header ---------------------------------------------------------------------------------------------

  const chip = $('gen-engine');
  function showEngine(state) {
    engine = state;
    const said = window.KajibaEngine.describe(state);
    chip.hidden = !said;
    if (said) {
      chip.textContent = said.text;
      chip.title = said.title;
      chip.className = 'engine ' + said.look;
    }
    // Start again shows only after ComfyUI stopped; pressed from the keyboard, the focus goes on to Generate once it is gone.
    const again = $('gen-engine-start');
    const had = document.activeElement === again;
    again.hidden = !(said && said.again);
    if (!ready()) {
      lists = null;
      listing = null; // a load from before ComfyUI stopped is not waited for
    }
    // ComfyUI that stopped or was not found will not start by itself: the wait ends (the header says why).
    if (waiting && !ready() && state.state !== 'starting') waiting = false;
    if (ready() && current && !lists) loadLists();
    renderGo();
    if (had && again.hidden) $('gen-run').focus(); // after renderGo, which lets Generate be pressed while it starts
  }

  // --- The mode -------------------------------------------------------------------------------------------------------------

  function setMode(mode) {
    const gen = mode === 'generate';
    document.body.dataset.mode = mode;
    for (const id of ['gen-settings', 'gen-panel', 'gen-results', 'gen-file-name']) $(id).hidden = !gen;
    $('gen-own').hidden = !gen || !Own.has();
    $('mode-edit').setAttribute('aria-pressed', String(!gen));
    $('mode-gen').setAttribute('aria-pressed', String(gen));
    try { localStorage.setItem(MODE, mode); } catch { /* not kept */ }
    if (gen) showLine();
    else window.ImageEditor.showStatus();
    renderStage();
    renderSize();
  }
  $('mode-edit').addEventListener('click', () => setMode('edit'));
  $('mode-gen').addEventListener('click', () => setMode('generate'));
  // The menus are Edit's: a command in one, chosen from Generate, is done in Edit, where it shows. Help's belong to both modes, and
  // so do Close project, which says where Create saves (docs/first-run.md), and Settings, as Ctrl+, does (UX review 2026-12-11 (10), M3).
  $('menus').addEventListener('click', (ev) => {
    if (document.body.dataset.mode === 'generate' && ev.target.closest('.menu-item') && !ev.target.closest('#menu-help, #btn-close-project, #btn-settings')) setMode('edit');
  }, true);

  // --- The workflows and their files ----------------------------------------------------------------------------------------

  // A list's options: the names, shown without folder and extension; a value ComfyUI has not got is there too, marked.
  // groups: [{ label, names }] (Form.modelGroups), the names in groups with headings; without, all of `names` as they come.
  function fillSelect(select, names, value, gone, groups) {
    select.textContent = '';
    const all = names && names.length ? names.slice() : [];
    const option = (name) => {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = Form.fileName(name, gone && name === value && names && !names.includes(value));
      return o;
    };
    if (select.dataset.builtin) select.append(new Option(Form.IN_CHECKPOINT, '')); // the checkpoint's own VAE (L12), first
    if (value && !all.includes(value)) select.append(option(value)); // one ComfyUI has not got, first
    for (const g of groups || [{ label: null, names: all }]) {
      let to = select;
      if (g.label) {
        to = document.createElement('optgroup');
        to.label = g.label;
        select.append(to);
      }
      for (const name of g.names) to.append(option(name));
    }
    select.value = value || '';
  }

  // A list for Hires fix's second pass: Same (the first pass's, '') first, then ComfyUI's names.
  function fillSame(select, names, value) {
    fillSelect(select, names, value || '', !!names);
    select.prepend(new Option('Same', ''));
    select.value = value || '';
  }

  // Hires fix's upscalers: ComfyUI's latent methods by Forge's names, then the upscale models (ComfyUI's upscale_models). Before
  // ComfyUI's lists come, the methods Bloom knows, and a chosen model by its name; one ComfyUI has not got is marked.
  function fillUpscaler(value) {
    const select = $('gen-hr-upscaler'), hires = (lists && lists.hires) || {};
    select.textContent = '';
    const latent = (hires.latent || Object.keys(Info.LATENT_UPSCALERS)).map((m) => ['latent:' + m, Info.LATENT_UPSCALERS[m] || 'Latent (' + m + ')']);
    const models = (hires.models || []).map((f) => ['model:' + f, Form.stem(f)]);
    const chosen = /^model:(.+)$/.exec(value || '');
    if (chosen && !models.some(([v]) => v === value)) models.unshift([value, Form.fileName(chosen[1], !!lists)]);
    for (const [label, items] of [['Latent', latent], ['Model', models]]) {
      if (!items.length) continue;
      const group = document.createElement('optgroup');
      group.label = label;
      for (const [v, text] of items) group.append(new Option(text, v));
      select.append(group);
    }
    select.value = value || '';
  }

  // Those Create has in its list: one that can do nothing without a picture is in From pictures only (src/pictures.js).
  const createWorkflows = () => workflows.filter((d) => !d.needsPicture);
  async function loadWorkflows() {
    const got = await comfy.workflows();
    workflows = got.workflows;
    const select = $('gen-workflow');
    select.textContent = '';
    const listed = createWorkflows();
    for (const g of Form.groups(listed)) {
      const group = document.createElement('optgroup');
      group.label = g.label;
      for (const d of g.workflows) {
        const o = document.createElement('option');
        o.value = o.textContent = d.name;
        group.append(o);
      }
      select.append(group);
    }
    const name = listed.some((d) => d.name === stored.workflow) ? stored.workflow : got.start || (listed[0] && listed[0].name);
    if (name) choose(name);
    if (got.broken.length) say('Not read: ' + got.broken.join('; '), true);
  }

  // The values a workflow starts with: the ones last used with it, or its own. own: what its own controls start with.
  function valuesOf(d) {
    const first = { ...Form.hiresDefaults(d.family, d.values), ...d.values, seed: -1, batch: 1 };
    const last = stored.byWorkflow[d.name] || {};
    return { values: { ...first, ...last.values }, loras: last.loras || [], styles: last.styles || [], own: OwnForm.values(d.own || [], last.own) };
  }
  // The form a workflow would run with now: Create's own for the one it shows, else as Create last had it. One that Create does not
  // list (MOSS Image: edit) takes the LoRAs and the files of its family's workflow there, which is where they can be chosen.
  function keptOf(name) {
    if (current && current.name === name) return readForm();
    const d = workflows.find((w) => w.name === name), form = { ...valuesOf(d), count: '1' };
    const near = d.needsPicture && createWorkflows().find((w) => w.family === d.family);
    if (!near) return form;
    const from = keptOf(near.name);
    for (const key of ['vae', 'text_encoders']) if (key in d.values && key in near.values) form.values[key] = from.values[key];
    return { ...form, loras: from.loras, lorasOf: near.name };
  }

  // `carry` is the prompt, the negative and the styles of the workflow left, which go with you (John, 2026-12-09: "ofta vill man
  // testa samma prompt med annan modell"); the rest is the new workflow's own, as last used with it.
  function choose(name, carry) {
    current = workflows.find((d) => d.name === name) || null;
    lists = null;
    missing = [];
    held.width = held.height = null; // another workflow's sizes are not this one's (L17)
    if (!current) return renderGo();
    $('gen-workflow').value = current.name;
    stored.workflow = current.name;
    const { values, loras, styles: last, own } = valuesOf(current);
    let named = last;
    if (carry) {
      for (const key of ['prompt', 'negative']) if (key in carry && key in current.values) values[key] = carry[key];
      named = carry.styles;
    }
    chosenStyles = named.slice();
    loraEntries = [];
    for (const el of document.querySelectorAll('#gen-settings [data-key], .gen-go [data-key]')) el.hidden = !(el.dataset.key in current.values);
    // A workflow made from a picture has no size of its own, and none but Create's plain ones take a second pass or the Detailer, whose
    // parts are made as Refine's.
    $('gen-size').hidden = !('width' in current.values) && !('height' in current.values);
    $('gen-second').hidden = current.kind !== 'generate';
    Own.show(current, own);
    $('gen-own').hidden = document.body.dataset.mode !== 'generate' || !Own.has();
    renderThumbs();
    $('gen-negative-box').hidden = !('negative' in current.values);
    $('gen-loras-head').hidden = $('gen-loras').hidden = !current.loras;
    const set = (id, v) => { if (v !== undefined) $(id).value = String(v); };
    set('gen-prompt', values.prompt); set('gen-negative', values.negative); set('gen-w', values.width); set('gen-h', values.height);
    set('gen-steps', values.steps); set('gen-cfg', values.cfg); set('gen-seed', values.seed); set('gen-batch', values.batch);
    if (stored.count) $('gen-count').value = String(stored.count);
    for (const range of slides()) syncSlide(range);
    fillSelect($('gen-sampler'), null, values.sampler);
    fillSelect($('gen-scheduler'), null, values.scheduler);
    // Hires fix, where Bloom can put a second pass after the workflow's sampler (main/derive.js hires).
    // Without it, its tab is gone and the Detailer's shows.
    $('gen-tab-hires-box').hidden = !Form.hiresFits(current);
    nameSecond();
    showTab(stored.tab);
    $('gen-hr-on').checked = !!values.hr_on;
    set('gen-hr-scale', values.hr_scale); set('gen-hr-denoise', values.hr_denoise); set('gen-hr-steps', values.hr_steps);
    set('gen-hr-width', values.hr_width); set('gen-hr-height', values.hr_height); set('gen-hr-cfg', values.hr_cfg);
    set('gen-hr-prompt', values.hr_prompt); set('gen-hr-negative', values.hr_negative);
    fillUpscaler(values.hr_upscaler);
    fillSame($('gen-hr-sampler'), null, values.hr_sampler);
    fillSame($('gen-hr-scheduler'), null, values.hr_scheduler);
    for (const box of document.querySelectorAll('#gen-settings input, .gen-go input')) window.NumberBox.check(box);
    buildFiles(values);
    $('gen-loras').textContent = '';
    for (const row of loras) if (row.name) addLora(row); // one with none was kept before 2026-12-14
    renderStyleChips();
    renderSize();
    renderNegative();
    keep();
    if (ready()) loadLists();
    renderGo();
  }
  $('gen-workflow').addEventListener('change', () => {
    const was = current;
    remember();
    const carry = { styles: chosenStyles.slice() };
    if (was && 'prompt' in was.values) carry.prompt = $('gen-prompt').value;
    if (was && 'negative' in was.values) carry.negative = $('gen-negative').value;
    choose($('gen-workflow').value, carry);
  });

  // --- Load workflow: a ComfyUI workflow file made one of Bloom's, with the fields John chooses ------------------------------------

  const loadBox = $('gen-load');
  let loading = false;
  async function loadWorkflow() {
    if (loading) return;
    if (!ready()) return say('Load workflow waits for ComfyUI to start', true);
    loading = true;
    say('');
    try {
      const draft = await comfy.loadWorkflow();
      if (draft) showDraft(draft, null);
    } catch (err) {
      say(String(err.message), true);
    } finally {
      loading = false;
    }
  }
  $('gen-workflow-load').addEventListener('click', loadWorkflow);

  // A draft in the box. A file from Civitai may hold several workflows (stage 8c): `picks` names them and Workflow shows which one
  // this is. then(name): called once it is saved (the gallery closes); a draft of the same file keeps the one given first.
  let afterSave = null;
  let shownName = ''; // the name the draft came with: one typed over it is kept when another pick is shown (UX review 9, L7)
  let loadGen = 0; // raised when the box closes or shows another file: an answer to an older pick is let go (UX review 9, M1, M3)
  function showDraft(draft, then) {
    afterSave = then || null;
    loadGen++;
    fillDraft(draft, false);
    if (loadBox.open) return;
    loadBox.showModal();
    $('gen-load-name').select();
  }
  loadBox.addEventListener('close', () => { loadGen++; });
  // The box's controls for a draft; `again`: another pick of the same file, in the box that is open.
  function fillDraft(draft, again) {
    const picks = draft.picks || [], pick = $('gen-load-pick');
    pick.textContent = '';
    for (const [i, n] of picks.entries()) pick.append(new Option(n, String(i)));
    pick.value = pick.dataset.shown = String(draft.pick || 0);
    // Right under the title, so that it stays put when another pick has more to say; the box has a fixed height and the list of fields
    // takes what is left (UX review 2026-12-11-9, H1 and M2).
    $('gen-load-pick-box').hidden = picks.length < 2;
    const typed = again && $('gen-load-name').value !== shownName;
    if (!typed) $('gen-load-name').value = draft.name;
    shownName = draft.name;
    const family = $('gen-load-family');
    family.textContent = '';
    for (const f of [{ id: '', label: 'Other' }].concat(draft.families)) {
      const o = document.createElement('option');
      o.value = f.id;
      o.textContent = f.label;
      family.append(o);
    }
    family.value = draft.family;
    mine = draft.mine || [];
    const lack = draft.missing.nodes.map((n) => 'the node ' + n).concat(draft.missing.values), left = draft.leftOut || [];
    $('gen-load-missing').textContent = [
      lack.length ? 'ComfyUI has not got ' + lack.join(', ') + '. Bloom saves the workflow all the same; it runs once they are there' : '',
      left.length ? 'LoRAs not on this computer are turned off until they are: ' + left.map(Form.stem).join(', ') : '',
    ].filter(Boolean).join('. ');
    $('gen-load-missing').hidden = !lack.length && !left.length;
    // Nodes that do more than ComfyUI's own picture making are named, and Save waits for Run these nodes (security 1; John: "Ja,
    // visa och fråga").
    foreign = draft.foreign.length;
    const list = $('gen-load-foreign-list');
    list.textContent = '';
    for (const line of Form.foreignLines(draft.foreign)) {
      const li = document.createElement('li');
      li.textContent = line.text;
      li.title = line.title;
      list.append(li);
    }
    $('gen-load-foreign').hidden = !foreign;
    $('gen-load-trust').checked = false;
    renderSave();
    const fields = $('gen-load-fields');
    fields.textContent = '';
    for (const row of Form.loadRows(draft.fields)) {
      const label = document.createElement('span');
      label.className = 'gen-load-label';
      label.textContent = row.label;
      const cell = document.createElement('div');
      cell.className = 'gen-load-cell';
      cell.dataset.key = row.key;
      if (row.many) {
        for (const o of row.options) {
          const check = document.createElement('label');
          check.className = 'check';
          check.title = 'Bloom shows a list of text encoders for this field';
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.value = String(o.index);
          input.checked = row.chosen.includes(o.index);
          check.append(input, o.text);
          cell.append(check);
        }
      } else {
        const select = document.createElement('select');
        select.title = 'The field of the workflow that Bloom\'s ' + row.label + ' sets';
        for (const o of [{ index: -1, text: 'Not shown' }].concat(row.options)) {
          const option = document.createElement('option');
          option.value = String(o.index);
          option.textContent = o.text;
          select.append(option);
        }
        select.value = String(row.chosen);
        cell.append(select);
      }
      fields.append(label, cell);
    }
    fillMore(draft.own || [], picks.length > 1);
    $('gen-load-loras').checked = draft.lorasOn;
    $('gen-load-loras-box').hidden = !draft.loras;
    // A file with more than Kajiba lists says so (UX review 2026-12-11-9, L6), and one loaded before has its choices.
    sayLoad([draft.cut ? 'The file has more: its first ' + draft.picks.length + ' workflows are listed' : '',
      draft.before ? 'Loaded before as ' + draft.before + ': the box has the choices it was saved with' : ''].filter(Boolean).join('. '));
  }
  // The box's line, in red when something is wrong.
  function sayLoad(text, error) {
    $('gen-load-status').textContent = text;
    $('gen-load-status').classList.toggle('error', !!error);
  }
  // More controls: the workflow's own fields under their nodes, with a tick for those Create shows (src/own-form.js). As many as have
  // room in the column: one more is not ticked, and the line says why.
  let more = []; // the draft's fields, as main/guess.js shown gives them
  const tickedMore = () => [...$('gen-load-own').querySelectorAll('input:checked')].map((i) => Number(i.value));
  const countMore = (full) => { $('gen-load-count').textContent = 'More controls: ' + tickedMore().length + ' of ' + more.length + (full ? ', no room for more' : ''); };
  // wide: the file has other workflows, which may have fields: the box keeps one width (UX review 2026-12-12, M2).
  function fillMore(own, wide) {
    more = own;
    loadBox.classList.toggle('more', wide || own.length > 0);
    $('gen-load-more').hidden = !own.length;
    const list = $('gen-load-own'), first = OwnForm.firstThatFit(own.filter((c) => c.on));
    list.textContent = '';
    for (const g of OwnForm.groups(own)) {
      const group = document.createElement('div'), node = document.createElement('p');
      group.className = 'gen-load-group';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', g.group);
      node.className = 'gen-load-node';
      node.textContent = node.title = g.group;
      group.append(node);
      list.append(group);
      for (const { index, control } of g.items) {
        const label = document.createElement('label'), input = document.createElement('input'), name = document.createElement('span'), what = document.createElement('span');
        label.className = 'check';
        input.type = 'checkbox';
        input.value = String(index);
        input.checked = first.includes(control);
        name.className = 'own-label';
        name.textContent = control.label;
        what.className = 'own-what';
        what.textContent = OwnForm.what(control);
        label.title = input.title = 'Show ' + control.label + ' (' + what.textContent + ') in Create' + (control.tip ? ': ' + control.tip : '');
        label.append(input, name, what);
        group.append(label);
      }
    }
    list.scrollTop = 0;
    countMore();
  }
  $('gen-load-own').addEventListener('change', (ev) => {
    const full = ev.target.checked && !OwnForm.fits(tickedMore().map((i) => more[i]));
    if (full) ev.target.checked = false;
    // Without its box a picture stays the author's, and ComfyUI refuses the workflow when that is not here (M4).
    const ticked = tickedMore(), without = more.filter((c, i) => c.lacks && !ticked.includes(i)).map((c) => c.label);
    if (full) sayLoad('Create has no room for more of the workflow\'s controls: untick another first', true);
    else sayLoad(without.length ? 'The workflow cannot run without ' + without.join(', ') + ': the picture it names is not on this computer' : '', true);
    countMore(full);
  });

  // Another workflow of the file: its own draft, in the box that is open. One that does not read says why, and the one shown stays.
  // The select stays usable (disabling it threw the keyboard's focus away); only the answer to the latest pick is shown, and none
  // once the box has closed (UX review 2026-12-11-9, M1 and M3).
  $('gen-load-pick').addEventListener('change', async () => {
    const pick = $('gen-load-pick'), was = pick.dataset.shown, gen = ++loadGen;
    sayLoad('Reading ' + pick.selectedOptions[0].textContent);
    try {
      const draft = await comfy.pickWorkflow(Number(pick.value));
      if (gen === loadGen && loadBox.open) fillDraft(draft, true);
    } catch (err) {
      if (gen !== loadGen || !loadBox.open) return;
      pick.value = was;
      sayLoad(String(err.message), true);
    }
  });

  let foreign = 0; // how many nodes of the draft run more than ComfyUI's own
  const untrusted = () => foreign > 0 && !$('gen-load-trust').checked;
  let mine = []; // the names of the user's own workflows, which one loaded again may replace (UX review 2026-12-12, M1)
  const taken = () => mine.includes($('gen-load-name').value.trim());
  const UNTRUSTED = 'Tick Run these nodes first: the workflow has nodes that are not only ComfyUI\'s own';
  function renderSave() {
    const name = $('gen-load-name').value.trim(), replace = $('gen-load-replace');
    $('gen-load-save').disabled = saving || untrusted() || taken();
    $('gen-load-save').title = taken() ? 'You have a workflow called ' + name + ': press Replace, or type another name'
      : untrusted() ? UNTRUSTED : 'Save the workflow in Kajiba\'s settings folder and choose it';
    replace.hidden = !taken();
    replace.disabled = saving || untrusted();
    replace.title = untrusted() ? UNTRUSTED : 'Save this in the place of your workflow ' + name + ' and choose it. The old one goes in the Recycle Bin';
  }
  $('gen-load-name').addEventListener('input', () => { $('gen-load-name').removeAttribute('aria-invalid'); renderSave(); });
  // A name that cannot be used: said in red, with the focus in it (L4).
  function badName(text) {
    const box = $('gen-load-name');
    sayLoad(text, true);
    box.setAttribute('aria-invalid', 'true');
    box.focus();
    box.select();
  }
  $('gen-load-trust').addEventListener('change', renderSave);

  function draftChoices() {
    const choices = { name: $('gen-load-name').value, family: $('gen-load-family').value, loras: $('gen-load-loras').checked, trust: $('gen-load-trust').checked, own: tickedMore() };
    for (const cell of $('gen-load-fields').querySelectorAll('.gen-load-cell')) {
      const select = cell.querySelector('select');
      choices[cell.dataset.key] = select ? Number(select.value) : [...cell.querySelectorAll('input:checked')].map((i) => Number(i.value));
    }
    return choices;
  }

  let saving = false;
  async function saveDraft(replace) {
    if (saving) return;
    if (untrusted()) return sayLoad('Tick Run these nodes to save a workflow with them', true);
    if (taken() && !replace) return badName('You have a workflow called ' + $('gen-load-name').value.trim() + ': press Replace, or type another name');
    saving = true;
    let refused = null;
    renderSave();
    try {
      const name = await comfy.saveWorkflow({ ...draftChoices(), replace });
      remember();
      stored.workflow = name;
      await loadWorkflows();
      loadBox.close();
      const only = workflows.some((d) => d.name === name && d.needsPicture);
      say('Saved ' + name + (only ? '. It makes pictures from pictures: its model is in From pictures' : '. It is in the list of workflows, under its family'));
      if (afterSave) afterSave(name);
    } catch (err) {
      refused = String(err.message);
    } finally {
      saving = false;
      renderSave();
    }
    if (refused && /name|called/.test(refused)) badName(refused);
    else if (refused) { // the disk's word, say; the button that was pressed gets the focus it lost while it was greyed out
      sayLoad(refused, true);
      $(replace ? 'gen-load-replace' : 'gen-load-save').focus();
    }
  }
  $('gen-load-save').addEventListener('click', () => saveDraft(false));
  $('gen-load-replace').addEventListener('click', () => saveDraft(true));
  $('gen-load-cancel').addEventListener('click', () => loadBox.close());
  $('gen-load-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveDraft(false); } });

  // --- PNG Info: a picture's settings, part by part, into Bloom (src/png-info.js) ------------------------------------------------

  const pngBox = $('gen-png');
  let png = null; // { path, name, picture (a URL), plan, lists }
  // Open over Edit: Edit's keys and pastes stay out of it (Ctrl+Z undid a step behind it), as Settings' do (shared/settings.js).
  for (const type of ['keydown', 'paste']) pngBox.addEventListener(type, (ev) => ev.stopPropagation());
  // `open`: the picture is Edit's open one, so Just the image has nothing to do.
  async function pngInfo(path, name, picture, open) {
    try {
      const texts = await comfy.pngInfo(path);
      if (!texts.png) throw new Error('PNG Info reads PNG pictures, and ' + name + ' is not one');
      // What ComfyUI offers for each workflow, so that a model finds its workflow (none until ComfyUI is ready).
      const lists = {};
      // ComfyUI is asked once: the first workflow's lists are fresh, the others read the same answer (optimize 1).
      if (ready()) for (const [i, w] of workflows.entries()) lists[w.name] = await comfy.lists(w.name, i === 0).catch(() => null);
      remember();
      const plan = Info.plan(texts, { current: current ? current.name : '', workflows: createWorkflows(), elsewhere: workflows.filter((w) => w.needsPicture).map((w) => w.name), lists, hiresFits: Form.hiresFits });
      if (png) URL.revokeObjectURL(png.picture);
      png = { path, name, picture, plan, lists };
      $('gen-png-name').textContent = name + (plan.error ? '' : '. Workflow: ' + plan.target);
      const body = $('gen-png-rows');
      body.textContent = '';
      for (const r of plan.rows || []) {
        const tr = document.createElement('tr');
        const tick = document.createElement('td');
        if (r.set) {
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.checked = r.on;
          box.title = 'Take this into Bloom';
          box.setAttribute('aria-label', 'Take ' + r.part);
          box.addEventListener('change', () => { r.on = box.checked; });
          tick.append(box);
        }
        const part = document.createElement('td');
        const b = document.createElement('b');
        b.textContent = r.part;
        const v = document.createElement('span');
        v.className = 'gen-png-value';
        v.textContent = r.value;
        v.title = r.value;
        part.append(b, ' ', v);
        const becomes = document.createElement('td');
        becomes.textContent = r.becomes;
        becomes.classList.toggle('muted', !r.set);
        tr.append(tick, part, becomes);
        body.append(tr);
      }
      $('gen-png-status').textContent = plan.error || '';
      $('gen-png-use').disabled = $('gen-png-prompt').disabled = !!plan.error;
      $('gen-png-image').hidden = !!open;
      pngBox.showModal();
      (!plan.error ? $('gen-png-use') : open ? $('gen-png-cancel') : $('gen-png-image')).focus();
    } catch (err) {
      say(String(err.message), true);
    }
  }
  // In Edit's tool row (John, 2026-12-11: "då kan man dra in en bild till Edit och klicka på knappen och se infot"): the open
  // picture's own file, read again; with no picture open, a file asked for. app.js greys it out for a picture with no PNG file.
  $('btn-png-info').addEventListener('click', async () => {
    const ed = window.ImageEditor;
    if (ed.state.doc) {
      const source = ed.state.source;
      if (source) pngInfo(source, source.split(/[\\/]/).pop(), '', true);
      return;
    }
    let picked;
    try {
      picked = await window.kajiba.files.open({ title: 'PNG Info: a picture with its settings', filters: [{ name: 'PNG pictures', extensions: ['png'] }] });
    } catch (err) {
      return say(String(err.message), true);
    }
    const f = picked && picked[0];
    if (f) pngInfo(f.path, f.name, URL.createObjectURL(new Blob([f.data], { type: 'image/png' })));
  });
  // A picture dropped on Generate is read the same way (Edit opens it instead: app.js).
  window.addEventListener('drop', async (ev) => {
    if (document.body.dataset.mode !== 'generate' || document.querySelector('dialog[open]')) return;
    const file = Array.from((ev.dataTransfer && ev.dataTransfer.files) || [])[0];
    if (!file) return;
    const path = await window.kajiba.files.dropped(file);
    if (path) pngInfo(path, file.name, URL.createObjectURL(file));
  });

  // The ticked settings (or only the prompt's) into the workflow they go to, through what the form keeps for it; a Forge
  // prompt's LoRA tags become rows as Take from prompt makes them.
  async function usePng(only) {
    const target = only || !png.plan.target ? (current && current.name) : png.plan.target;
    const d = workflows.find((w) => w.name === target);
    if (!d) return;
    const got = Info.picked(png.plan.rows, only);
    const base = valuesOf(d);
    const values = { ...base.values, ...got.values };
    let loras = got.loras || base.loras;
    let note = '', missing = false;
    const known = png.lists[target] && png.lists[target].loras;
    if ('prompt' in got.values && known && !got.loras) {
      const entries = await comfy.loras(target).catch(() => []);
      const taken = Prompt.takeFromPrompt(String(values.prompt), loras, (stem) => Prompt.fileFor(stem, known), (file) => (entries.find((e) => e.name === file) || {}).activation);
      values.prompt = taken.prompt;
      loras = taken.rows;
      missing = taken.missing.length > 0;
      if (missing) note = ' Not on this computer, left in the prompt: ' + taken.missing.join(', ') + '.';
    }
    stored.byWorkflow[target] = { values, loras, styles: got.styles || base.styles, own: { ...base.own, ...got.own } };
    // The Detailer's passes (ADetailer's keys): its settings are the same for every workflow (src/detailer.js).
    if (got.detailer && window.BloomDetailer) window.BloomDetailer.take(got.detailer);
    // ControlNet's units are From pictures', with the model they were made with where it takes them.
    if (got.control) {
      window.BloomPictures.takeControl(got, target, d.control ? String(values.model || '') : '');
      note += ' ControlNet\'s are in From pictures: its pictures are not in the file.';
    }
    pngBox.close();
    choose(target);
    // Taken from Edit's tool row: Create shows what was taken.
    if (document.body.dataset.mode !== 'generate') setMode('generate');
    say('Took the settings of ' + png.name + '.' + note, missing);
  }
  $('gen-png-use').addEventListener('click', () => usePng(false));
  $('gen-png-prompt').addEventListener('click', () => usePng(true));
  $('gen-png-cancel').addEventListener('click', () => pngBox.close());
  $('gen-png-image').addEventListener('click', async () => {
    const ed = window.ImageEditor, { picture, name, path } = png;
    pngBox.close();
    setMode('edit');
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    await ed.openUrl(picture, name, path);
  });

  // One row per loader place the workflow has (John, 2026-12-09: one list per place).
  function buildFiles(values) {
    const box = $('gen-files');
    box.textContent = '';
    for (const row of Form.fileRows({ values: { ...current.values, ...pick(values, ['model', 'vae', 'text_encoders']) }, builtin: current.builtin })) {
      const label = document.createElement('label');
      const id = row.fixed ? 'gen-file-te-in' : row.key === 'text_encoders' ? 'gen-file-te-' + row.slot : 'gen-file-' + row.key;
      const title = row.fixed ? IN_TITLES.text_encoders : row.builtin ? FILE_TITLES.vae + '. ' + IN_TITLES.vae : FILE_TITLES[row.key];
      label.htmlFor = id;
      label.textContent = row.label;
      label.title = title;
      const select = document.createElement('select');
      select.id = id;
      select.title = title;
      if (row.fixed) {
        // The checkpoint's own text encoders: shown, not picked, and not part of the form (no data-key).
        select.disabled = true;
        select.append(new Option(Form.IN_CHECKPOINT, ''));
      } else {
        select.dataset.key = row.key;
        if (row.slot !== undefined) select.dataset.slot = String(row.slot);
        if (row.builtin) select.dataset.builtin = '1';
        fillSelect(select, null, row.value);
      }
      box.append(label, select);
    }
  }
  const FILE_TITLES = {
    model: 'The model the workflow loads: the files of its kind in ComfyUI\'s folders (Forge\'s too)',
    text_encoders: 'The text encoder: it reads the prompt for the model. Each family needs its own',
    vae: 'The VAE: it turns the model\'s result into pixels. Each family needs its own',
  };
  const IN_TITLES = {
    text_encoders: 'The text encoders are in the checkpoint: the model\'s file has them, so there is nothing to pick',
    vae: 'In the checkpoint is the one the model\'s file has; pick another to use it instead',
  };
  const fileSelects = () => $('gen-files').querySelectorAll('select[data-key]');
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

  // One load at a time for a workflow: a second ask while it runs (ComfyUI's state comes twice as it gets ready, and the workflow
  // list can come after) joins it, so ComfyUI's lists are fetched once (codecheck 2026-12-09, optimize 3).
  let listing = null; // { name, promise }
  function loadLists() {
    const name = current && current.name;
    if (!name) return Promise.resolve();
    if (listing && listing.name === name) return listing.promise;
    const promise = fetchLists(name).finally(() => { if (listing && listing.promise === promise) listing = null; });
    listing = { name, promise };
    return promise;
  }

  async function fetchLists(name) {
    let got;
    try {
      got = await comfy.lists(name);
    } catch (err) {
      say(String(err && err.message), true);
      return;
    }
    if (!current || current.name !== name) return;
    lists = got;
    loraEntries = current.loras ? await comfy.loras(name).catch(() => []) : [];
    if (!current || current.name !== name) return;
    fillSelect($('gen-sampler'), lists.sampler, $('gen-sampler').value);
    fillSelect($('gen-scheduler'), lists.scheduler, $('gen-scheduler').value);
    fillUpscaler($('gen-hr-upscaler').value);
    fillSame($('gen-hr-sampler'), lists.sampler, $('gen-hr-sampler').value);
    fillSame($('gen-hr-scheduler'), lists.scheduler, $('gen-hr-scheduler').value);
    for (const select of fileSelects()) {
      const key = select.dataset.key;
      fillSelect(select, lists[key], select.value, true, key === 'model' ? Form.modelGroups(lists.model, lists.modelFamilies, current.family, select.value) : null);
    }
    for (const li of $('gen-loras').children) renderLoraName(li.querySelector('.gen-lora-name'));
    Own.lists(lists.own);
    renderMissing();
    // Generate pressed while ComfyUI started runs now, with its lists in the boxes; a missing file stops it, and is said.
    if (waiting && ready()) {
      if (missing.length) waiting = false;
      else return generate();
    }
    renderGo();
  }

  // What the workflow needs that ComfyUI has not got: a chosen file, a node (a node pack not installed) or the file of a ticked LoRA
  // row. Each is named in the line under the files, the file lists and LoRA names are marked, and Generate waits (L3: a node or a
  // LoRA was said only when ComfyUI refused the run).
  function renderMissing() {
    const files = [], loras = [], own = lists ? Own.missing(lists.own) : [];
    if (lists) {
      for (const select of fileSelects()) {
        const gone = Form.gone(lists[select.dataset.key], select.value, !!select.dataset.builtin);
        select.classList.toggle('missing', gone);
        if (gone) files.push(Form.stem(select.value));
      }
      if (lists.loras) for (const row of loraRows()) if (row.on && row.name && !lists.loras.includes(row.name)) loras.push(Form.stem(row.name));
      // Hires fix's upscale model, when Hires fix is on.
      const model = /^model:(.+)$/.exec($('gen-hr-upscaler').value);
      const gone = !!model && $('gen-hr-on').checked && Form.hiresFits(current) && !((lists.hires && lists.hires.models) || []).includes(model[1]);
      $('gen-hr-upscaler').classList.toggle('missing', gone);
      if (gone) files.push(Form.stem(model[1]));
    }
    const nodes = (lists && lists.missingNodes) || [];
    missing = files.concat(own, nodes, loras);
    const parts = [];
    if (files.length) parts.push('Not on this computer: ' + files.join(', ') + '. Pick another, or put the file in ComfyUI\'s models folder.');
    if (own.length) parts.push('Not in ComfyUI\'s list: ' + own.join(', ') + '. Pick another in the workflow\'s own controls.');
    if (nodes.length) parts.push('ComfyUI has not got the node' + (nodes.length > 1 ? 's ' : ' ') + nodes.join(', ') + ': add the node pack (File > Settings, Bloom, Node packs), or pick another workflow.');
    if (loras.length) {
      parts.push(loras.length > 1 ? 'The LoRAs ' + loras.join(', ') + ' are not on this computer: untick their rows or take them out.'
        : 'The LoRA ' + loras[0] + ' is not on this computer: untick its row or take it out.');
    }
    // The LoRAs in the workflow itself: a run goes without them (main/local-files.js), so nothing waits.
    const left = (lists && lists.leftOut) || [];
    if (left.length) parts.push('Goes without the workflow\'s LoRA' + (left.length > 1 ? 's ' : ' ') + left.map(Form.stem).join(', ') + ': not on this computer.');
    const note = $('gen-files-missing');
    note.hidden = !parts.length;
    note.textContent = parts.join(' ');
  }
  $('gen-files').addEventListener('change', () => { renderMissing(); renderGo(); remember(); });
  $('nodes-open').addEventListener('click', async () => {
    try {
      await window.kajiba.comfy.openNodes();
    } catch (err) {
      say(String(err.message), true);
      window.KajibaSettings.say(String(err.message), true); // the window it was pressed in lies over that line
    }
  });
  $('gen-own').addEventListener('change', () => { if (lists) { renderMissing(); renderGo(); } });
  // A LoRA row ticked, unticked, added, taken out or given another file.
  const lorasChanged = () => { if (lists) { renderMissing(); renderGo(); } };
  $('gen-loras').addEventListener('change', lorasChanged);
  new MutationObserver(lorasChanged).observe($('gen-loras'), { childList: true, subtree: true, attributes: true, attributeFilter: ['data-name'] });

  // --- The LoRA rows ----------------------------------------------------------------------------------------------------------

  function setFill(range) {
    const min = Number(range.min), max = Number(range.max);
    range.style.setProperty('--fill', ((Number(range.value) - min) / (max - min)) * 100 + '%');
  }

  // Width, Height, Steps and CFG: a slider beside the box. The box holds the value (also one past the slider's end); the slider
  // shows it, and moving it writes the box as if typed, so that everything that listens to the box hears it. data-number names
  // the box's bounds in Form.NUMBERS where its id does not.
  function syncSlide(range) {
    const n = Form.number(range.dataset.number || range.dataset.box.replace(/^gen-/, ''), $(range.dataset.box).value);
    if (!n.error) range.value = String(Math.min(Number(range.max), Math.max(Number(range.min), n.value)));
    setFill(range);
  }
  function slides() { return document.querySelectorAll('#gen-settings input[type="range"][data-box]'); }
  for (const range of slides()) {
    const box = $(range.dataset.box);
    range.addEventListener('input', () => { box.value = range.value; box.dispatchEvent(new Event('input', { bubbles: true })); setFill(range); });
    box.addEventListener('input', () => syncSlide(range));
    box.addEventListener('step', () => syncSlide(range));
  }

  // A row's name: the LoRA's, or Pick a LoRA; marked when ComfyUI has not got it.
  function renderLoraName(button) {
    const name = button.dataset.name || '';
    const gone = !!name && !!lists && !(lists.loras || []).includes(name);
    const entry = loraEntries.find((e) => e.name === name);
    button.textContent = name ? Form.fileName(name, gone) : 'Pick a LoRA';
    button.classList.toggle('empty', !name);
    button.classList.toggle('missing', gone);
    const li = button.closest('li'), chosen = li ? rowWords(li) : null;
    const adds = entry ? Prompt.chosenWords(entry.activation, chosen) : '';
    button.title = name
      ? name + (entry && entry.title ? ': ' + entry.title : '') + (adds ? '. Trigger words, added when generating: ' + adds : '') + '. Click to choose another'
      : 'Choose the LoRA: your LoRAs for the workflow\'s family, or all of them';
    if (li) renderRowWords(li, entry);
  }

  // The trigger words chosen for a row in the gallery (John, 2026-12-11: a character LoRA has a word for each outfit), or null: all
  // of them. Kept on the row as JSON, saved with the rows, sent with the job (src/prompt.js chosenWords).
  function rowWords(li) {
    try {
      return Prompt.rowWords(JSON.parse(li.dataset.words || 'null'));
    } catch { return null; }
  }
  // Every way words come to a row goes through Prompt.rowWords (a picture's text can bring any number; security review S1).
  function keepRowWords(li, words) {
    const kept = Prompt.rowWords(words);
    if (kept) li.dataset.words = JSON.stringify(kept);
    else delete li.dataset.words;
  }
  function setRowWords(li, words) {
    keepRowWords(li, words);
    renderLoraName(li.querySelector('.gen-lora-name'));
  }
  // "3 words" beside the name when some are chosen, the words in its hover text. Without the LoRA's info (not listed yet, or the
  // file is gone) it says what was chosen, not what is added (code review 2026-12-11: nothing is added then). When none of them is in
  // the info now, the row adds none: said in the error colour, as Missing: is (UX review 2026-12-11-6, L6).
  function renderRowWords(li, entry) {
    const mark = li.querySelector('.gen-lora-words'), chosen = rowWords(li);
    if (!mark) return;
    mark.hidden = !chosen;
    mark.classList.remove('error');
    if (!chosen) return;
    const count = (n) => (n === 1 ? '1 word' : n + ' words');
    if (!entry) {
      mark.textContent = count(chosen.length);
      mark.title = 'Trigger words chosen for this row in the gallery: ' + chosen.join(', ');
      return;
    }
    const adds = Prompt.triggerWords(Prompt.chosenWords(entry.activation, chosen));
    mark.textContent = adds.length ? count(adds.length) : 'No words';
    mark.classList.toggle('error', !adds.length);
    mark.title = adds.length ? 'Trigger words this row adds when generating, chosen in the gallery: ' + adds.join(', ')
      : 'None of the words chosen for this row are in the LoRA\'s trigger words now, so it adds none. Choose others in the gallery';
  }

  let rowMarks = 0; // a words mark's id
  function addLora(row = { name: '', on: true, weight: 1 }) {
    const li = document.createElement('li');
    keepRowWords(li, row.words);
    const top = document.createElement('div');
    top.className = 'gen-lora-top';
    const on = document.createElement('input');
    on.type = 'checkbox';
    on.checked = row.on !== false;
    on.title = 'Use this LoRA. Off, it stays in the list and does nothing';
    const name = document.createElement('button');
    name.className = 'gen-lora-name';
    name.setAttribute('aria-haspopup', 'dialog');
    name.dataset.name = row.name || '';
    renderLoraName(name);
    name.addEventListener('click', () => (loraMenu.isOpen() && loraMenuFor === li ? loraMenu.close() : openLoraMenu(li)));
    const remove = document.createElement('button');
    remove.className = 'ic-only ic-x';
    remove.textContent = 'Remove';
    remove.title = 'Take the LoRA out of the list';
    // The words mark stands in the name's line, so the slider and the box have the same size in every row (UX review 2026-12-11-6,
    // L2: beside the weight it moved the box 14 px). The name tells a screen reader of it (L7).
    const words = document.createElement('span');
    words.className = 'gen-lora-words';
    words.id = 'gen-lora-words-' + (++rowMarks);
    words.hidden = true;
    name.setAttribute('aria-describedby', words.id);
    top.append(on, name, words, remove);
    const weight = document.createElement('div');
    weight.className = 'gen-lora-weight';
    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'fill';
    Object.assign(range, { min: '-10', max: '10', step: '0.1', value: String(row.weight) });
    range.title = 'Weight: 1 is full, 0 is off, below 0 turns it the other way. The slider goes from -10 to 10; type more in the box';
    range.setAttribute('aria-label', 'Weight');
    const box = document.createElement('input');
    Object.assign(box, { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, value: String(row.weight) });
    const bounds = Form.NUMBERS.weight;
    for (const [k, v] of Object.entries({ min: String(bounds.min), max: String(bounds.max), step: '0.1' })) box.setAttribute(k, v);
    box.title = 'Weight, from ' + bounds.min + ' to ' + bounds.max + ': type it, or step with up and down';
    box.setAttribute('aria-label', 'Weight');
    weight.append(range, box);
    li.append(top, weight);
    renderLoraName(name); // again, now in its row: the words it adds
    setFill(range);
    range.addEventListener('input', () => { box.value = String(Math.round(Number(range.value) * 10) / 10); setFill(range); });
    const fromBox = () => { const n = Form.number('weight', box.value); if (!n.error) { range.value = String(n.value); setFill(range); } };
    box.addEventListener('input', fromBox);
    box.addEventListener('step', fromBox);
    remove.addEventListener('click', () => { if (loraMenuFor === li) loraMenu.close(false); li.remove(); remember(); });
    $('gen-loras').append(li);
    return li;
  }
  // Add LoRA: a new row, with the list open (docs: varv 8).
  $('gen-lora-add').addEventListener('click', () => {
    const li = addLora();
    li.scrollIntoView({ block: 'nearest' });
    openLoraMenu(li);
  });

  // The rows with a LoRA: one whose list is still open has none, and is nothing yet.
  const nameIn = (li) => li.querySelector('.gen-lora-name').dataset.name || '';
  const loraRows = () => [...$('gen-loras').children].filter(nameIn).map((li) => ({
    on: li.querySelector('input[type="checkbox"]').checked,
    name: nameIn(li),
    weight: li.querySelector('input[inputmode="decimal"]').value,
    ...(rowWords(li) ? { words: rowWords(li) } : {}),
  }));

  const setWeight = (li, weight) => {
    const range = li.querySelector('input[type="range"]');
    range.value = String(weight);
    li.querySelector('input[inputmode="decimal"]').value = String(Math.round(Number(weight) * 10) / 10);
    setFill(range);
  };

  // --- The LoRA list a row's name opens ---------------------------------------------------------------------------------------

  let loraMenuFor = null; // the row the list is open for
  const loraMenu = Menus.popup($('gen-lora-menu'), Menus.underPanel, () => {
    const li = loraMenuFor;
    loraMenuFor = null;
    dropEmpty(li);
  });
  // A new row whose list closed with nothing chosen goes again, and the focus back to Add LoRA (John, 2026-12-14: "Det borde inte
  // finnas några Lora-fält från början om ingen Lora är laddad").
  function dropEmpty(li) {
    if (!li || nameIn(li)) return;
    const had = li.contains(document.activeElement);
    li.remove();
    if (had) $('gen-lora-add').focus();
  }

  function openLoraMenu(li) {
    if (loraMenuFor !== li) dropEmpty(loraMenuFor); // Add LoRA pressed from the keyboard while the list is open
    loraMenuFor = li;
    $('gen-lora-search').value = '';
    renderLoraMenu();
    loraMenu.open(li.querySelector('.gen-lora-name'));
    $('gen-lora-search').focus();
  }

  function renderLoraMenu() {
    if (!loraMenuFor) return;
    const all = $('gen-lora-all').checked;
    const shown = Form.loraShown(loraEntries, $('gen-lora-search').value, all);
    const mine = loraEntries.filter((e) => e.fits).length;
    $('gen-lora-count').textContent = !lists ? 'ComfyUI is not ready: no list yet'
      : all ? loraEntries.length + ' LoRAs' : mine + ' of ' + loraEntries.length + (current && current.label ? ' for ' + current.label : '');
    Menus.renderLoras($('gen-lora-list'), shown, loraMenuFor.querySelector('.gen-lora-name').dataset.name, pickLora);
  }
  $('gen-lora-search').addEventListener('input', renderLoraMenu);
  $('gen-lora-all').addEventListener('change', renderLoraMenu);
  // Down goes into the list, Enter takes the first; in the list, up and down move.
  $('gen-lora-search').addEventListener('keydown', (ev) => {
    const first = $('gen-lora-list').querySelector('.gen-lora-item');
    if (ev.key === 'ArrowDown' && first) { ev.preventDefault(); first.focus(); }
    if (ev.key === 'Enter' && first) { ev.preventDefault(); first.click(); }
  });
  $('gen-lora-list').addEventListener('keydown', (ev) => {
    const item = ev.target.closest('.gen-lora-item');
    if (!item || (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp')) return;
    ev.preventDefault();
    const next = ev.key === 'ArrowDown' ? item.nextElementSibling : item.previousElementSibling;
    if (next && next.classList.contains('gen-lora-item')) next.focus();
    else if (ev.key === 'ArrowUp') $('gen-lora-search').focus();
  });

  // A LoRA chosen for a row: not when another row or the prompt has it (docs: varv 8), with `weight`. Returns why not, or ''.
  // Each pick is counted, for Pictures' Most used.
  function chooseLora(li, entry, weight) {
    const button = li.querySelector('.gen-lora-name');
    if (button.dataset.name === entry.name) return '';
    if (loraRows().some((r) => r.name === entry.name)) return entry.stem + ' is already in the rows';
    const tags = Prompt.loraTags($('gen-prompt').value).tags;
    if (tags.some((t) => Prompt.fileFor(t.stem, [entry.name]))) return entry.stem + ' is already in the prompt, as a tag';
    button.dataset.name = entry.name;
    delete li.dataset.words; // another LoRA: its own words, all of them until some are chosen
    setWeight(li, weight);
    renderLoraName(button);
    stored.used = stored.used || {};
    stored.used[entry.name] = (stored.used[entry.name] || 0) + 1;
    remember();
    return '';
  }
  // From the list: its preferred weight, or 1.
  function pickLora(entry) {
    const why = chooseLora(loraMenuFor, entry, entry.weight);
    say(why);
    if (!why) loraMenu.close();
  }

  // --- The gallery (src/gallery.js): its Pictures in the LoRA list opens it for the row; what it does to Create is below ------------

  const picsBox = $('gen-pics');
  $('gen-lora-pictures').addEventListener('click', () => {
    const li = loraMenuFor;
    loraMenu.close();
    if (window.BloomGallery) window.BloomGallery.open('loras', { row: li, search: $('gen-lora-search').value, all: $('gen-lora-all').checked });
  });

  // A LoRA from the gallery: in `li` (the row it was opened for), or in a new row at the end, with its preferred weight and the
  // trigger words chosen for it (null: all). Returns why not, or '' (a new row that could not take it goes again).
  function takeLora(li, entry, words = null) {
    const row = li && li.isConnected ? li : addLora();
    const why = chooseLora(row, entry, entry.weight);
    if (why && row !== li) row.remove();
    if (!why) {
      setRowWords(row, words);
      remember();
    }
    return why;
  }
  const rowOf = (name) => [...$('gen-loras').children].find((li) => li.querySelector('.gen-lora-name').dataset.name === name) || null;
  // The words chosen for the row with this LoRA (null: all, or no such row), and new ones for it.
  const wordsIn = (name) => (rowOf(name) ? rowWords(rowOf(name)) : null);
  function setWords(name, words) {
    const li = rowOf(name);
    if (!li) return;
    setRowWords(li, words);
    remember();
  }
  // The rows with this LoRA taken out.
  function dropLora(name) {
    for (const li of [...$('gen-loras').children]) if (li.querySelector('.gen-lora-name').dataset.name === name) li.remove();
    remember();
  }

  // A workflow chosen as in the Workflow box (the prompt, the negative and the styles go with it), once ComfyUI's lists for it are in.
  async function chooseWorkflow(name) {
    if (!workflows.some((w) => w.name === name)) return 'There is no workflow called ' + name;
    if (!current || current.name !== name) {
      $('gen-workflow').value = name;
      $('gen-workflow').dispatchEvent(new Event('change'));
    }
    await loadLists();
    return '';
  }
  // A model chosen in Model, in the workflow called `name` (chosen first when it is another). Returns why not, or ''.
  async function chooseModel(name, model) {
    const why = await chooseWorkflow(name);
    if (why) return why;
    const select = $('gen-file-model');
    if (!select || !lists || !(lists.model || []).includes(model)) return 'ComfyUI does not list ' + Form.stem(model) + ' for ' + name;
    // Filled again with it chosen: a model of another family has a group of its own only when it is the chosen one.
    fillSelect(select, lists.model, model, true, Form.modelGroups(lists.model, lists.modelFamilies, current.family, model));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return '';
  }
  // The LoRAs asked for again (Find on Civitai wrote their info), and the rows' names drawn with it.
  async function reloadLoras() {
    if (!current || !current.loras || !ready()) return;
    const name = current.name, got = await comfy.loras(name).catch(() => null);
    if (!got || !current || current.name !== name) return;
    loraEntries = got;
    for (const li of $('gen-loras').children) renderLoraName(li.querySelector('.gen-lora-name'));
  }

  // Take from prompt (as LoRA Picker): the prompt's tags into rows, and what stayed said below.
  $('gen-lora-take').addEventListener('click', () => {
    if (!lists) return say('ComfyUI is not ready: Bloom does not know your LoRAs yet', true);
    const words = (file) => (loraEntries.find((e) => e.name === file) || {}).activation;
    const got = Prompt.takeFromPrompt($('gen-prompt').value, loraRows(), (stem) => Prompt.fileFor(stem, lists.loras || []), words);
    $('gen-prompt').value = got.prompt;
    $('gen-prompt').dispatchEvent(new Event('retext')); // the same prompt still, for Original (src/enhance.js)
    for (const row of got.rows) {
      const li = [...$('gen-loras').children].find((x) => x.querySelector('.gen-lora-name').dataset.name === row.name) || addLora(row);
      setWeight(li, row.weight);
    }
    const parts = [];
    if (got.taken.length) parts.push('Took ' + got.taken.map(Form.stem).join(', ') + '.');
    if (got.missing.length) parts.push('Not on this computer, left in the prompt: ' + got.missing.join(', ') + '.');
    if (got.unreadable.length) parts.push('Not read, left in the prompt: ' + got.unreadable.join(' ') + '.');
    say(parts.join(' ') || 'No LoRA tags in the prompt.', !!(got.missing.length || got.unreadable.length));
    remember();
  });

  // --- Styles ---------------------------------------------------------------------------------------------------------------

  // The chosen styles as chips after the Style button; one that Bloom has not got is marked.
  function renderStyleChips() {
    const box = $('gen-styles');
    for (const chip of box.querySelectorAll('.chip')) chip.remove();
    for (const name of chosenStyles) {
      const s = styles.find((x) => x.name === name);
      const chip = document.createElement('span');
      chip.className = 'chip' + (s || !styles.length ? '' : ' missing');
      // The name in a box of its own, cut short with an ellipsis, so that a long one never hides Remove.
      const label = document.createElement('span');
      label.className = 'chip-name';
      label.textContent = name;
      chip.append(label);
      chip.title = s ? s.prompt + (s.negative ? ' | Negative: ' + s.negative : '') : 'Bloom has no style called ' + name + ' any more';
      const x = document.createElement('button');
      x.className = 'ic-only ic-x';
      x.textContent = 'Remove';
      x.title = 'Take the style away';
      x.addEventListener('click', () => toggleStyle({ name }, false));
      chip.append(x);
      box.insertBefore(chip, $('gen-style-more'));
    }
    fitStyleChips();
  }

  // The chips on one line after Style, in the order ticked: the last ones that have no room are hidden and counted in +N, whose
  // hover text names them. Style and the prompt never move (uicheck 2026-12-09, M4: they went down under the open menu).
  function fitStyleChips() {
    const box = $('gen-styles'), more = $('gen-style-more'), chips = [...box.querySelectorAll('.chip')];
    for (const chip of chips) chip.hidden = false;
    more.hidden = true;
    if (!box.clientWidth) return; // Generate is not shown: the observer fits them when it is
    let n = chips.length;
    while (n > 0 && box.scrollWidth > box.clientWidth) {
      chips[--n].hidden = true;
      more.hidden = false;
      more.textContent = '+' + (chips.length - n);
    }
    more.title = 'Also chosen: ' + chosenStyles.slice(n).join(', ') + '. Opens the Styles menu';
  }
  new ResizeObserver(fitStyleChips).observe($('gen-styles'));
  $('gen-style-more').addEventListener('click', () => $('gen-style-add').click());

  function toggleStyle(style, on) {
    chosenStyles = chosenStyles.filter((n) => n !== style.name).concat(on ? [style.name] : []);
    renderStyleChips();
    if (styleMenu.isOpen()) renderStyleMenu();
    remember();
  }

  const styleMenu = Menus.popup($('gen-style-menu'), Menus.underRight);
  function showStyle(s) {
    $('gen-style-shown').textContent = s ? s.name : 'No style';
    $('gen-style-text').textContent = s ? s.prompt || '(no prompt)' : '';
    $('gen-style-neg').textContent = s ? (s.negative ? 'Negative: ' + s.negative : 'No negative') : '';
  }
  function renderStyleMenu() {
    const groups = Form.styleGroups(styles, $('gen-style-search').value);
    Menus.renderStyles($('gen-style-list'), groups, chosenStyles, toggleStyle, showStyle);
    if (!groups.length) showStyle(null); // nothing found shows no style below
  }
  async function loadStyles() {
    try {
      styles = await comfy.styles();
    } catch (err) {
      say(String(err && err.message), true);
    }
    renderStyleChips();
  }
  $('gen-style-add').addEventListener('click', async () => {
    if (styleMenu.isOpen()) return styleMenu.close();
    await loadStyles();
    $('gen-style-search').value = '';
    renderStyleMenu();
    showStyle(styles.find((s) => s.name === chosenStyles[chosenStyles.length - 1]) || styles[0]);
    styleMenu.open($('gen-style-add'));
    $('gen-style-search').focus();
  });
  $('gen-style-search').addEventListener('input', renderStyleMenu);
  $('gen-style-new').addEventListener('click', async () => {
    try {
      styles = await comfy.addStyle({ name: $('gen-style-name').value, prompt: $('gen-prompt').value, negative: $('gen-negative').value });
    } catch (err) {
      return say(String(err && err.message), true);
    }
    say('Saved the style ' + $('gen-style-name').value.trim() + '.');
    $('gen-style-name').value = '';
    renderStyleMenu();
  });
  $('gen-style-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $('gen-style-new').click(); } });

  // --- Edit styles: rename, change or delete one of Bloom's styles (docs: varv 5) --------------------------------------------

  const stylesBox = $('gen-es');
  let editing = null;   // the name of the style in the form
  let deleting = null;  // the style Delete was pressed for once: a second press deletes it
  let leaving = null;   // what was done once with a change not saved (a style's name, 'close', 'escape'): doing it again lets it go
  let styleBusy = false;
  const esSay = (text) => { $('gen-es-status').textContent = text || ''; };
  $('gen-style-edit').addEventListener('click', () => {
    styleMenu.close();
    $('gen-es-search').value = '';
    editStyle(styles.find((s) => s.name === chosenStyles[chosenStyles.length - 1]) || styles[0] || null);
    esSay(styles.length ? '' : 'Bloom has no styles yet: make one with New from prompt');
    stylesBox.showModal();
    $('gen-es-search').focus();
  });
  function renderStyleList() {
    const list = $('gen-es-list');
    list.textContent = '';
    for (const g of Form.styleGroups(styles, $('gen-es-search').value)) {
      for (const s of g.styles) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = s.name;
        b.title = s.prompt + (s.negative ? ' | Negative: ' + s.negative : '');
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(s.name === editing));
        b.addEventListener('click', () => {
          if (!mayLeaveStyle('style ' + s.name, 'Click ' + s.name + ' again')) return;
          editStyle(s);
          esSay('');
        });
        list.append(b);
      }
    }
  }
  // A change not saved goes only when the same is done twice, as Delete asks (uicheck 2026-12-09, M5: it went without a word).
  // Typing between the two asks again.
  function styleChanged() {
    const s = styles.find((x) => x.name === editing);
    return !!s && ($('gen-es-name').value !== s.name || $('gen-es-prompt').value !== s.prompt || $('gen-es-negative').value !== s.negative);
  }
  function mayLeaveStyle(what, again) {
    if (!styleChanged() || leaving === what) return true;
    leaving = what;
    esSay('The changes to ' + editing + ' are not saved. ' + again + ' to let them go, or press Save.');
    return false;
  }
  for (const id of ['gen-es-name', 'gen-es-prompt', 'gen-es-negative']) $(id).addEventListener('input', () => { leaving = null; });
  function editStyle(s) {
    editing = s ? s.name : null;
    deleting = null;
    leaving = null;
    $('gen-es-name').value = s ? s.name : '';
    $('gen-es-prompt').value = s ? s.prompt : '';
    $('gen-es-negative').value = s ? s.negative : '';
    for (const id of ['gen-es-name', 'gen-es-prompt', 'gen-es-negative', 'gen-es-save', 'gen-es-delete']) $(id).disabled = !s;
    renderStyleList();
  }
  $('gen-es-search').addEventListener('input', renderStyleList);
  // A renamed or deleted style is renamed or taken out where it is chosen too: here and in every workflow's kept form.
  function followStyle(from, to) {
    chosenStyles = Form.stylesRenamed(chosenStyles, from, to);
    for (const kept of Object.values(stored.byWorkflow || {})) if (kept && kept.styles) kept.styles = Form.stylesRenamed(kept.styles, from, to);
    renderStyleChips();
    remember();
  }
  async function saveStyle() {
    if (!editing || styleBusy) return;
    styleBusy = true;
    const from = editing, style = { name: $('gen-es-name').value, prompt: $('gen-es-prompt').value, negative: $('gen-es-negative').value };
    try {
      styles = await comfy.changeStyle(from, style);
      const to = style.name.trim();
      if (to !== from) followStyle(from, to);
      else renderStyleChips();
      editStyle(styles.find((s) => s.name === to));
      esSay('Saved the style ' + to + '.');
    } catch (err) {
      esSay(String(err && err.message));
    } finally {
      styleBusy = false;
    }
  }
  $('gen-es-save').addEventListener('click', saveStyle);
  $('gen-es-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveStyle(); } });
  $('gen-es-delete').addEventListener('click', async () => {
    if (!editing || styleBusy) return;
    if (deleting !== editing) {
      deleting = editing;
      return esSay('Press Delete again to delete the style ' + editing + '. It cannot be undone.');
    }
    styleBusy = true;
    const gone = editing;
    try {
      styles = await comfy.removeStyle(gone);
      followStyle(gone, null);
      editStyle(styles[0] || null);
      esSay('Deleted the style ' + gone + '.');
    } catch (err) {
      esSay(String(err && err.message));
    } finally {
      styleBusy = false;
    }
  });
  $('gen-es-close').addEventListener('click', () => { if (mayLeaveStyle('close', 'Press Close again')) stylesBox.close(); });
  // Escape is the box's own, so that it can ask first: a cancelled keydown never reaches the dialog's close.
  stylesBox.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    if (mayLeaveStyle('escape', 'Press Escape again')) stylesBox.close();
  });

  // --- The form -------------------------------------------------------------------------------------------------------------

  function readForm() {
    const files = {};
    for (const select of fileSelects()) {
      if (select.dataset.key === 'text_encoders') (files.text_encoders = files.text_encoders || [])[Number(select.dataset.slot)] = select.value;
      else files[select.dataset.key] = select.value;
    }
    return {
      values: {
        prompt: $('gen-prompt').value, negative: $('gen-negative').value, width: $('gen-w').value, height: $('gen-h').value,
        steps: $('gen-steps').value, cfg: $('gen-cfg').value, seed: $('gen-seed').value, batch: $('gen-batch').value,
        sampler: $('gen-sampler').value, scheduler: $('gen-scheduler').value, ...files,
        hr_on: $('gen-hr-on').checked, hr_upscaler: $('gen-hr-upscaler').value, hr_scale: $('gen-hr-scale').value,
        hr_denoise: $('gen-hr-denoise').value, hr_steps: $('gen-hr-steps').value, hr_width: $('gen-hr-width').value,
        hr_height: $('gen-hr-height').value, hr_cfg: $('gen-hr-cfg').value, hr_sampler: $('gen-hr-sampler').value,
        hr_scheduler: $('gen-hr-scheduler').value, hr_prompt: $('gen-hr-prompt').value, hr_negative: $('gen-hr-negative').value,
      },
      loras: loraRows(),
      styles: chosenStyles.slice(),
      own: Own.read(),
      count: $('gen-count').value,
    };
  }

  // What the form holds, kept for the workflow (as text, so that a half-typed box comes back as it was).
  function remember() {
    if (!current) return;
    const form = readForm();
    stored.byWorkflow[current.name] = { values: form.values, loras: form.loras, styles: form.styles, own: form.own };
    stored.count = form.count;
    keep();
  }
  for (const id of ['gen-settings', 'gen-own', 'gen-panel']) {
    $(id).addEventListener('change', remember);
    $(id).addEventListener('input', () => { clearTimeout(remember.t); remember.t = setTimeout(remember, 400); });
  }
  window.addEventListener('pagehide', remember);

  // --- Size and sampling ----------------------------------------------------------------------------------------------------

  function renderSize() {
    const w = Form.number('width', $('gen-w').value), h = Form.number('height', $('gen-h').value);
    const ratio = !w.error && !h.error ? Form.ratioOf(w.value, h.value) : null;
    for (const b of document.querySelectorAll('.gen-ratios [data-ratio]')) b.setAttribute('aria-pressed', String(b.dataset.ratio === ratio));
    // A shape, Swap or the picture's size writes the boxes without a word to their sliders.
    syncSlide($('gen-w-slide'));
    syncSlide($('gen-h-slide'));
    const ed = window.ImageEditor, doc = ed && ed.state && ed.state.doc;
    $('gen-size-image').disabled = !doc;
    $('gen-size-image').title = doc ? 'The size of the picture open in Edit, ' + doc.width + ' × ' + doc.height : 'The size of the picture open in Edit (there is none)';
    $('gen-seed-reuse').disabled = !shown;
    $('gen-seed-reuse').title = shown ? 'The seed of the picture shown, ' + shown.seed : 'The seed of the picture shown (there is none yet)';
    renderHires();
  }

  // The size Hires fix ends at, beside its tick, while it is on and the boxes it is reckoned from hold numbers.
  function renderHires() {
    const n = (key, id) => Form.number(key, $(id).value);
    const parts = [n('width', 'gen-w'), n('height', 'gen-h'), n('hr_scale', 'gen-hr-scale'), n('hr_width', 'gen-hr-width'), n('hr_height', 'gen-hr-height')];
    const size = $('gen-hr-on').checked && !parts.some((p) => p.error) ? Form.hiresSize(...parts.map((p) => p.value)) : null;
    // A prompt of its own is under More, out of sight, and kept with the workflow: said in the heading with the size (security review
    // 2026-12-10-hires, 1; the heading: John, 2026-12-10, UX review L8).
    const own = [$('gen-hr-prompt').value.trim() && 'prompt', $('gen-hr-negative').value.trim() && 'negative'].filter(Boolean);
    $('gen-hr-out').textContent = size ? 'to ' + size.width + ' × ' + size.height + (own.length ? ', own ' + own.join(' and ') : '') : '';
    const wrong = $('gen-hr-on').checked ? parts.find((p) => p.error) : null;
    $('gen-hr-out').title = 'The size Hires fix ends at, while it is on' + (wrong ? '. ' + wrong.error : $('gen-hr-out').textContent ? ': ' + $('gen-hr-out').textContent : '');
    // The boxes are greyed out while the tick is not in, as Bloom's other boxes that belong to a tick (John, 2026-12-10, UX review L11).
    const off = !$('gen-hr-on').checked;
    for (const box of $('gen-hires').querySelectorAll('input, select, textarea')) if (box.id !== 'gen-hr-on') box.disabled = off;
  }
  // A More button, Hires fix's and the Detailer's (src/detailer.js): it shows the other boxes in place of the first ones, so that the
  // group stays low (John, 2026-12-11: "Delad grupp"; 2026-12-13: "Hires fix får knappen"). Gives what shows the one part or the other.
  function moreOf(button, basic, extra) {
    const show = (more) => {
      button.setAttribute('aria-pressed', String(more));
      basic.hidden = more;
      extra.hidden = !more;
    };
    button.addEventListener('click', () => show(button.getAttribute('aria-pressed') !== 'true'));
    return show;
  }
  const showHiresMore = moreOf($('gen-hr-more'), $('gen-hr-basic'), $('gen-hr-extra'));
  for (const id of ['gen-hr-prompt', 'gen-hr-negative']) $(id).addEventListener('input', renderHires);
  for (const id of ['gen-hr-scale', 'gen-hr-width', 'gen-hr-height']) { $(id).addEventListener('input', renderHires); $(id).addEventListener('step', renderHires); }
  $('gen-second').addEventListener('change', () => { renderHires(); if (lists) { renderMissing(); renderGo(); } });

  // Hires fix and the Detailer share a group, a tab each (John, 2026-12-11: "Delad grupp": the two did not fit one under the other),
  // and each tab has its own tick (John: "Ja, i flikarna"), so that both show whether they are on. Ticking one shows its tab. The tab
  // is kept for the next time; Hires fix's is gone for a workflow it cannot go in, and the tab kept is then
  // shown again with the next workflow that has it. (ControlNet was a third tab; it is in From pictures now, src/pictures.js.)
  const TABS = [['hires', 'gen-hires'], ['detail', 'gen-detail']];
  // The group is named after the tabs the workflow has, so that it names no tab that is not there and leaves the room after it to
  // what is on (UX review of stage 5, M1: with all three named, 20 px were left).
  const TAB_NAMES = { hires: 'Hires fix', detail: 'Detailer' };
  function nameSecond() {
    $('gen-second-name').textContent = TABS.filter(([t]) => !$('gen-tab-' + t + '-box').hidden).map(([t]) => TAB_NAMES[t]).join(', ');
  }
  function showTab(tab) {
    const there = (t) => !$('gen-tab-' + t + '-box').hidden;
    const kept = TABS.some(([t]) => t === tab) && there(tab);
    if (!kept) tab = there('hires') ? 'hires' : 'detail';
    for (const [t, panel] of TABS) {
      $('gen-tab-' + t).setAttribute('aria-selected', String(t === tab));
      $(panel).hidden = t !== tab;
    }
    if (kept && stored.tab !== tab) {
      stored.tab = tab;
      keep();
    }
  }
  for (const [t] of TABS) $('gen-tab-' + t).addEventListener('click', () => showTab(t));
  window.KajibaTabs.attach($('gen-tab-hires').closest('.tabs'));
  $('gen-hr-on').addEventListener('change', () => showTab('hires'));
  $('gen-ad-on').addEventListener('change', () => showTab('detail'));
  const setSize = (width, height) => {
    for (const [id, side] of [['gen-w', width], ['gen-h', height]]) {
      $(id).value = String(side);
      window.NumberBox.check($(id));
    }
    renderSize();
    remember();
  };
  // The last number each size box held when no one was typing in it: when it got the focus, and when it was left or stepped (L17).
  // Not at each key, since "1344" to "13" by Backspace passes "134".
  const held = { width: null, height: null };
  for (const [key, id] of [['width', 'gen-w'], ['height', 'gen-h']]) {
    const hold = () => { if (!Form.number(key, $(id).value).error) held[key] = $(id).value; };
    for (const type of ['focus', 'change', 'step']) $(id).addEventListener(type, hold);
  }
  for (const b of document.querySelectorAll('.gen-ratios [data-ratio]')) {
    b.addEventListener('click', () => {
      const side = (key, id) => Form.sideOf(key, $(id).value, held[key], current && current.values[key]);
      const s = Form.sizeFor(b.dataset.ratio, side('width', 'gen-w'), side('height', 'gen-h'));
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
    $('gen-negative').placeholder = used ? '' : 'Used with CFG above 1';
  }
  $('gen-cfg').addEventListener('input', renderNegative);
  $('gen-cfg').addEventListener('step', renderNegative);

  // The handles under the boxes drag their height; the LoRA list below takes what is left, and always has room for a row.
  // A handle is a tab stop too (uicheck 2026-12-09, L6; John: "Ja, tangentbordet"): Up and Down step 8 px, with Shift 40,
  // Home and End go to the ends; a screen reader hears the height.
  const KEY_STEP = 8, SHIFT_STEP = 40;
  // The LoRA list's room past its one row: what a box can take without the panel overflowing.
  const listRoom = () => {
    const list = $('gen-loras'), inner = list.getBoundingClientRect().height - (list.offsetHeight - list.clientHeight);
    return Math.max(0, inner - (list.children.length ? LORA_MIN_ROOM : 0));
  };
  // How far the panel's content goes past its bottom, in fractions of a pixel (scrollHeight rounds them away, and 0.67 px left a
  // scroll bar: UX review 2026-12-11-7, M1), or, when it does not, minus the LoRA list's room past its row. The list is last.
  function overflow() {
    const panel = $('gen-panel');
    const bottom = panel.getBoundingClientRect().top + panel.clientTop + panel.clientHeight - parseFloat(getComputedStyle(panel).paddingBottom);
    const past = $('gen-loras').getBoundingClientRect().bottom + panel.scrollTop - bottom;
    return past > 0.01 ? past : -listRoom();
  }
  // The boxes with a handle, in the order they give way when Create needs room (fitBoxes); `want` is the height the user gave it
  // (dragged, keys, saved), or its first height.
  const BOXES = [
    { box: $('gen-prompt'), split: $('gen-prompt-split'), least: 52, fitLeast: FIT_LEAST, want: null },
    { box: $('gen-negative'), split: $('gen-negative-split'), least: 32, fitLeast: 32, want: null },
  ];
  for (const one of BOXES) {
    const { box, split, least } = one;
    const saved = stored.heights && stored.heights[box.id];
    if (saved) {
      box.style.height = saved + 'px';
      one.want = saved;
    }
    const height = () => Math.round(box.getBoundingClientRect().height);
    // The tallest the box can be without the panel scrolling, from the heights as they are, so that it stays the same whatever the
    // box's height; rounded down. End and the keys go there. The prompt can be dragged taller still with the mouse, to the panel's
    // height, and then the panel scrolls (John, 2026-12-11: "prompt-rutan kan dras ut av användaren om den behöver mer plats och då
    // är eventuellt rullande nåt man får ta"); the negative stops there.
    const most = () => Math.floor(box.getBoundingClientRect().height - overflow());
    const say = () => {
      split.setAttribute('aria-valuemin', String(least));
      split.setAttribute('aria-valuemax', String(Math.max(most(), height())));
      split.setAttribute('aria-valuenow', String(height()));
    };
    const save = () => {
      stored.heights = { ...(stored.heights || {}), [box.id]: height() };
      one.want = height();
      keep();
    };
    split.addEventListener('focus', say);
    split.addEventListener('pointerdown', (ev) => {
      const y0 = ev.clientY, h0 = box.getBoundingClientRect().height;
      const limit = box === $('gen-prompt') ? Math.max(most(), Math.round($('gen-panel').clientHeight)) : most();
      split.setPointerCapture(ev.pointerId);
      split.classList.add('dragging');
      const move = (e) => { box.style.height = Math.round(Math.max(least, Math.min(limit, h0 + e.clientY - y0))) + 'px'; };
      const up = () => {
        split.classList.remove('dragging');
        split.removeEventListener('pointermove', move);
        split.removeEventListener('pointerup', up);
        save();
        say();
      };
      split.addEventListener('pointermove', move);
      split.addEventListener('pointerup', up);
    });
    split.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const step = ev.shiftKey ? SHIFT_STEP : KEY_STEP, h = height();
      const to = ev.key === 'ArrowDown' ? h + step : ev.key === 'ArrowUp' ? h - step
        : ev.key === 'Home' && !ev.shiftKey ? least : ev.key === 'End' && !ev.shiftKey ? most() : null;
      if (to === null) return;
      ev.preventDefault();
      // The keys stay within what fits (UX review 2026-12-11-7, L6: the handle's most is End's); one dragged past keeps its height.
      box.style.height = Math.max(least, Math.min(Math.max(most(), h), to)) + 'px';
      save();
      say();
    });
  }

  // Create fits in its panel (UX review 2026-12-11-5, L10; John, 2026-12-11: "Kör så"): when something above the LoRA list needs
  // room (a long note of missing files, another workflow's files, a smaller window), the prompt box gives way, down to
  // FIT_LEAST, then the negative (2026-12-11-7, L2), and the panel no longer cuts off its bottom; the heights the user gave them
  // come back when there is room again (Form.fitHeights). The boxes it watches are those that can grow, not the prompt itself: a
  // prompt dragged taller than fits stays so, and the panel scrolls, until something else changes or Bloom opens again. Nothing
  // gives way under a handle being dragged (L8: the box jumped under the pointer).
  function fitBoxes() {
    const panel = $('gen-panel');
    if (panel.hidden || !panel.clientHeight || BOXES.some((b) => b.split.classList.contains('dragging'))) return;
    const shown = BOXES.filter((b) => b.box.getClientRects().length); // a loaded workflow may have no negative
    const now = shown.map((b) => b.box.getBoundingClientRect().height);
    shown.forEach((b, i) => { if (b.want === null) b.want = now[i]; }); // its first height, as the page made it
    const to = Form.fitHeights(shown.map((b, i) => ({ now: now[i], want: b.want, least: b.fitLeast })), overflow());
    shown.forEach((b, i) => { if (Math.abs(to[i] - now[i]) >= 1) b.box.style.height = to[i] + 'px'; });
  }
  // Heights only: the panel's scroll bar, when a prompt dragged taller makes it scroll, narrows everything, and that must not count as
  // something needing room (it shrank the dragged box back at once).
  const watched = new WeakMap();
  const fitWatch = new ResizeObserver((seen) => {
    let grew = false;
    for (const s of seen) {
      const h = Math.round(s.contentRect.height);
      if (watched.get(s.target) !== h) grew = true;
      watched.set(s.target, h);
    }
    if (grew) fitBoxes();
  });
  new MutationObserver(fitBoxes).observe($('gen-loras'), { childList: true }); // the first row needs its room, the last one gives it back
  for (const el of [$('gen-panel'), $('gen-files'), $('gen-files-missing'), $('gen-negative-box'), $('gen-loras-head'),
    document.querySelector('#gen-panel .gen-workflow-row'), document.querySelector('#gen-panel .gen-text-head'), document.querySelector('#gen-panel .gen-go')]) {
    if (el) fitWatch.observe(el);
  }

  // --- Generate, the job, the results ---------------------------------------------------------------------------------------

  function renderGo() {
    const run = $('gen-run'), st = engine && engine.state;
    const blocked = Form.blocked({ workflow: !!current, missing: missing.length, engine: st });
    $('gen-hint').textContent = Form.hint(blocked);
    run.textContent = job ? (job.cancelling ? 'Cancelling' : 'Cancel') : 'Generate';
    run.className = job ? 'stops ic-text ic-stop' : 'primary ic-text ic-sparkle';
    run.disabled = job ? !!job.cancelling : !!blocked;
    run.title = job ? 'Stop (Escape). The pictures made so far are kept' : blocked || (ready() ? 'Generate with the workflow (Ctrl+Enter)' : 'Generate as soon as ComfyUI is ready (Ctrl+Enter)');
    $('gen-count-box').hidden = !!job || waiting;
    $('gen-batch-box').hidden = !!job || waiting || !(current && 'batch' in current.values);
    $('gen-progress-box').hidden = !job && !waiting;
    if (waiting) $('gen-progress').textContent = 'Waits for ComfyUI to start';
    if (!job) $('gen-progress-bar').style.setProperty('--done', '0%');
    renderTime();
    for (const fn of changeListeners) fn();
  }

  // The timer beside the progress: the time since Generate and, once the pace is known, the time left in this pass. It ticks
  // once a second while a job runs, also while the model loads and no step has come.
  let ticking = null;
  function renderTime() {
    if (job && !ticking) ticking = setInterval(renderTime, 1000);
    if (!job && ticking) { clearInterval(ticking); ticking = null; }
    $('gen-progress-time').textContent = job ? Form.timeLine(Date.now() - job.started, Form.timeLeft(job.seen, Date.now())) : '';
  }

  // The box an error is about (M8: the error stood far from it): a red line under it and aria-invalid until it is typed in, and the
  // focus, with what is in it chosen, so that typing puts it right (L13; John: "Ja, markera rutan"). One box at a time: the one the
  // status line speaks of.
  let invalid = null;
  function unmark() {
    if (invalid) invalid.removeAttribute('aria-invalid');
    invalid = null;
    Own.unmark();
  }
  function markBox(field, lora) {
    let box = null;
    if (field === 'lora') {
      const li = [...$('gen-loras').children].find((x) => x.querySelector('.gen-lora-name').dataset.name === lora);
      box = li && li.querySelector('input[inputmode="decimal"]');
    } else if (field) {
      box = $({ width: 'gen-w', height: 'gen-h' }[field] || 'gen-' + field.replace(/_/g, '-')); // hr_scale: gen-hr-scale
    }
    if (!box) return;
    if ($('gen-hires').contains(box)) {
      showTab('hires');
      showHiresMore($('gen-hr-extra').contains(box));
    }
    for (let fold = box.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
    invalid = box;
    box.setAttribute('aria-invalid', 'true');
    box.addEventListener('input', () => { if (invalid === box) unmark(); }, { once: true });
    box.focus();
    if (box.select) box.select();
  }

  async function generate() {
    if (job) return cancel();
    if (!current) return;
    // What makes the button wait makes Ctrl+Enter wait too, and says why (codecheck 2026-12-09: it ran past it).
    const blocked = Form.blocked({ workflow: true, missing: missing.length, engine: engine && engine.state });
    if (blocked) {
      waiting = false;
      renderGo();
      return say(blocked, true);
    }
    const { request, error, field, lora, own } = Form.request(readForm(), current);
    unmark();
    if (error) {
      waiting = false; // Generate pressed while ComfyUI started, and a box made wrong meanwhile: the wait ends here
      renderGo();
      if (field === 'own') Own.mark(own);
      else markBox(field, lora);
      return say(error, true);
    }
    say('');
    remember();
    if (!ready()) {
      waiting = true;
      return renderGo();
    }
    waiting = false;
    // The Detailer (src/detailer.js): its passes as they are now, and the parts made with Create's settings as Refine's (no Hires fix).
    // Each picture is held until it has been through them (main/runner.js keep).
    const Detailer = window.BloomDetailer;
    if (Detailer) Detailer.unmark();
    const detail = Detailer && current.kind === 'generate' ? Detailer.prepare() : null;
    // The workflow's own pictures (src/own.js); the main process says when one it uses is not there.
    if (Own.has()) request.pictures = Own.pictures();
    if (detail && detail.error) {
      renderGo();
      Detailer.mark(detail.field, detail.pass, detail.error);
      return say(detail.error, true);
    }
    launch(request, detail && detail.passes, detail && Form.request(readForm(), current, { hires: false }).request);
  }

  // Starts Create's job: the form's (generate) or From pictures' (src/pictures.js), whose results come in the same row. passes: the
  // Detailer's, or null; base: what its parts are made from (Create's request without a second pass, and without the pictures).
  async function launch(request, passes, base) {
    if (passes) request.hold = true;
    const mine = (job = {
      id: null, runs: request.count, started: Date.now(), seen: null,
      detail: passes, base, held: [], detailing: false, ended: null,
    });
    $('gen-progress').textContent = 'Starting';
    renderGo();
    try {
      mine.id = await comfy.run(request);
      // Cancel pressed before ComfyUI had the job had no id to send (codecheck 2026-12-09): it is sent now.
      if (mine.cancelling) await comfy.cancel(mine.id);
    } catch (err) {
      if (job === mine) job = null;
      say(String(err && err.message), true);
      renderGo();
      Own.mark(null, String(err && err.message));
    }
  }
  // The second click of a double click would cancel what the first began.
  $('gen-run').addEventListener('click', (ev) => { if (ev.detail <= 1) generate(); });

  async function cancel() {
    if (!job || job.cancelling) return;
    job.cancelling = true;
    renderGo();
    if (window.BloomDetailer) window.BloomDetailer.cancel();
    if (job.id !== null && !job.ended) await comfy.cancel(job.id);
  }

  // The pictures held for the Detailer, one at a time, each shown and in the row once it is saved. After Cancel the rest are saved as
  // they came.
  async function pump(mine) {
    if (mine.detailing) return;
    mine.detailing = true;
    const D = window.BloomDetailer;
    const hooks = {
      say: (text) => { if (!mine.cancelling) $('gen-progress').textContent = text; },
      show: showPicture,
      progress: (e) => {
        if (e.max > 0) $('gen-progress-bar').style.setProperty('--done', (e.value / e.max) * 100 + '%');
        mine.seen = Form.heardStep(mine.seen, e, Date.now());
      },
    };
    while (mine.held.length) {
      const r = mine.held.shift();
      let out;
      try {
        out = mine.cancelling ? await D.keepAsMade(r) : await D.run(r, mine.detail, mine.base, hooks);
      } catch (err) {
        // The Detailer broke off outside its passes, or the save failed: try to save the picture as it came, else show it unsaved
        // (it stays held, and the line says why; code review 2026-12-11).
        say(String(err && err.message), true);
        out = await D.keepAsMade(r).catch(() => null);
        if (!out) { showPicture(r.picture); continue; }
      }
      if (out.error) say('Detailer: ' + out.error + '. The picture is saved as far as the Detailer came', true);
      addResult({ file: out.file, seed: r.seed, prompt: r.prompt, picture: out.picture, width: r.width, height: r.height });
    }
    mine.detailing = false;
    if (mine.ended && job === mine) finish(mine.ended);
  }

  // Create's job is over: its run, and the Detailer's work on what it made.
  function finish(type) {
    job = null;
    if (type === 'cancelled' && shown) showPicture(shown.picture, shown);
    renderGo();
  }

  comfy.onJob((e) => {
    // Edit's Refine and Inpaint (src/refine.js) hear their own jobs.
    if (e.kind === 'refine' || e.kind === 'inpaint' || e.kind === 'layer' || e.kind === 'mask' || e.kind === 'detect' || e.kind === 'detailer' || e.kind === 'spot' || e.kind === 'spotpart') return; // Edit's, the Detailer's and Spots'

    if (!job || e.id <= lastDone || (job.id !== null && e.id !== job.id)) return;
    const text = Form.progress(e, job.runs);
    if (text && !job.cancelling) $('gen-progress').textContent = text;
    if (e.type === 'progress') {
      $('gen-progress-bar').style.setProperty('--done', (e.value / e.max) * 100 + '%');
      job.seen = Form.heardStep(job.seen, e, Date.now());
      renderTime();
    }
    if (e.type === 'preview') showPicture(e.picture);
    // The picture's own size, which the main process reads from it: a workflow without Width has none in the form.
    // A picture held for the Detailer is shown and saved once the Detailer has made its parts again (pump).
    if (e.type === 'result' && e.held !== undefined) {
      job.held.push(e);
      pump(job);
    } else if (e.type === 'result') {
      addResult({ file: e.file, seed: e.seed, prompt: e.prompt, picture: e.picture, width: e.width, height: e.height });
    }
    if (e.type === 'done' || e.type === 'cancelled' || e.type === 'error') {
      lastDone = Math.max(lastDone, e.id);
      if (e.type === 'error') say(e.message, true);
      if (job.held.length || job.detailing) {
        job.ended = e.type;
        renderGo();
      } else {
        finish(e.type);
      }
    }
  });

  // The stage shows a picture once there is one, a result or one being made, also after a trip to Edit (L5: the tip came back
  // over the picture being made).
  // `result` is the saved picture the stage shows, or null for one being made (a preview, the Detailer's work): only a saved one
  // opens in the viewer.
  let staged = false, onStage = null;
  function showPicture(url, result = null) {
    $('gen-view').src = url;
    staged = true;
    onStage = result;
    // A saved one is a button with a name (UX review 2026-12-11-7, M3), a picture being made only a picture.
    const view = $('gen-view'), name = result ? String(result.file).split(/[\\/]/).pop() : '';
    view.classList.toggle('opens', !!result);
    view.tabIndex = result ? 0 : -1;
    view.title = result ? 'Click to see it fit to the screen, in a window of its own; Left and Right there go through the row' : '';
    if (result) {
      view.setAttribute('role', 'button');
      view.setAttribute('aria-label', name + ': open it fit to the screen, in a window of its own');
    } else {
      view.removeAttribute('role');
      view.removeAttribute('aria-label');
    }
    renderStage();
  }

  // The picture viewer (John, 2026-12-11: "öppnas i ... ett nytt bildvisarfönster när man klickar på den? Som i Forge", "Fit to
  // screen"): viewer.html in a window of its own (main/main.js), which reads the pictures from here (`pictures` below). A second
  // click shows the picture in the viewer that is open.
  let viewer = null;
  function openViewer() {
    if (!onStage) return;
    if (viewer && !viewer.closed) {
      // Still loading, it shows what the stage shows when it starts (code review 2026-12-11-view, 4).
      if (viewer.BloomViewer) viewer.BloomViewer.show(onStage);
      viewer.focus();
    } else {
      viewer = window.open('viewer.html', 'bloom-viewer');
    }
  }
  // A picture made while the viewer is open: its title counts it (UX review 2026-12-11-7, L4).
  function renewViewer() {
    if (viewer && !viewer.closed && viewer.BloomViewer && viewer.BloomViewer.shown()) viewer.BloomViewer.show(viewer.BloomViewer.shown());
  }
  $('gen-view').addEventListener('click', openViewer);
  $('gen-view').addEventListener('keydown', (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && !ev.ctrlKey && !ev.altKey) {
      ev.preventDefault();
      openViewer();
    }
  });

  function renderStage() {
    const gen = document.body.dataset.mode === 'generate';
    const has = staged;
    $('gen-view').hidden = !gen || !has;
    $('gen-hint').hidden = !gen || has;
  }

  function addResult(r) {
    results.push(r);
    if (results.length > MAX_THUMBS) results.shift();
    show(r);
    renewViewer();
  }

  function show(r) {
    shown = r;
    showPicture(r.picture, r);
    $('gen-file-name').textContent = Form.resultLine(r);
    $('gen-file-name').title = r.file;
    const parts = r.file.split(/[\\/]/);
    $('gen-saved').hidden = false;
    $('gen-saved-open').textContent = 'Saved in ' + parts.slice(-3, -1).join('\\');
    $('gen-saved').title = 'Every picture is saved with its settings in the file, as Forge saves them: ' + r.file;
    $('gen-send').disabled = $('gen-to-cut').disabled = false;
    renderThumbs();
    renderSize();
  }

  $('gen-saved-open').addEventListener('click', () => {
    if (shown) comfy.reveal(shown.file).catch((err) => say(String(err && err.message), true));
  });

  function renderThumbs() {
    const row = $('gen-thumbs');
    // The row is built again; the thumbnail that had the focus gets it back (uicheck M6: it went to the page).
    const had = [...row.children].indexOf(document.activeElement);
    row.textContent = '';
    for (const r of Form.resultsShown(results, shown, Own.has() ? THUMBS_BESIDE : results.length)) {
      const b = document.createElement('button');
      b.className = 'gen-thumb';
      b.title = 'Seed ' + r.seed + '. Click to show it; drag it to From pictures to make one from it';
      // Dragged onto From pictures it goes in that box (src/pictures.js).
      b.draggable = true;
      b.addEventListener('dragstart', (ev) => {
        ev.dataTransfer.setData('application/x-bloom-result', r.picture);
        ev.dataTransfer.setData('text/plain', r.file ? r.file.split(/[\\/]/).pop() : 'Seed ' + r.seed);
        ev.dataTransfer.effectAllowed = 'copy';
      });
      if (r === shown) b.setAttribute('aria-current', 'true');
      const img = document.createElement('img');
      img.alt = 'Seed ' + r.seed;
      img.src = r.picture;
      b.append(img);
      b.addEventListener('click', () => show(r));
      row.append(b);
    }
    if (had >= 0 && row.children[had]) row.children[had].focus();
  }

  // Send to Edit: the picture shown opens in Edit, or comes as a new layer when Edit has a picture (docs: varv 2).
  $('gen-send').addEventListener('click', async () => {
    if (!shown) return;
    const ed = window.ImageEditor, r = shown, name = r.file.split(/[\\/]/).pop();
    setMode('edit');
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    if (ed.state.doc) await ed.addUrl(r.picture, name);
    else await ed.openUrl(r.picture, name, r.file);
    // Refine starts from the picture's own prompt, as it was made (styles, wildcards and tags in it).
    if (window.BloomRefine) window.BloomRefine.takePrompt(r.prompt);
  });

  // Send to Cut: the picture shown becomes the first frame in Cut's Create (editors/cut/src/create.js), in the same project. The page is
  // left through a link, so that Edit's unsaved work is asked about first (shared/leave.js).
  $('gen-to-cut').addEventListener('click', async () => {
    if (!shown) return;
    try {
      await comfy.toCut(shown.file);
    } catch (err) {
      say('Could not send the picture to Cut: ' + err.message, true);
      return;
    }
    sessionStorage.setItem('kajiba-to-cut', shown.file);
    const url = new URL('../cut/index.html', location.href), project = window.KajibaProject.current(), link = document.createElement('a');
    url.searchParams.set('create', '1');
    if (project) url.searchParams.set('project', project);
    link.href = url.href;
    document.body.append(link);
    link.click();
    link.remove();
  });

  // Ctrl+Enter generates and Escape stops, while Generate shows (src/keys.js; Edit's keys are app.js's). Ctrl+Enter only starts:
  // pressed again or held while a job runs it does nothing (codecheck 2026-12-09: it cancelled the run it had started).
  window.addEventListener('keydown', (ev) => {
    if (document.body.dataset.mode !== 'generate' || document.querySelector('dialog[open]')) return;
    const act = Keys.action(BLOOM_KEYS, ev);
    if (act === 'generate') {
      ev.preventDefault();
      if (!job && !ev.repeat) generate();
    } else if (act === 'cancel' && job && !document.querySelector('#menus details[open]')) {
      ev.preventDefault();
      cancel();
    } else if (act === 'cancel' && waiting && !document.querySelector('#menus details[open]')) {
      ev.preventDefault();
      waiting = false;
      renderGo();
    }
  });

  // What Edit's Refine and inpaint (src/refine.js) takes from here: Generate's workflow, model, LoRAs and sampling, as Generate would
  // run them (John, 2026-12-09: "Ja, samma"), and why it cannot run now.
  window.BloomGenerate = {
    // { request } as Generate's job, or { error, field } with the box Generate's form has wrong (it is marked there).
    request() {
      // Hires fix is Create's own: Refine makes no second pass, and its boxes are not read.
      return current ? Form.request(readForm(), current, { hires: false }) : { error: 'No workflow is chosen in Create' };
    },
    // Why nothing can run now (no workflow, a file ComfyUI has not got, ComfyUI not ready), or null.
    // The same with another model (Edit's own Model box, John 2026-12-10), and its workflow, which may be another: that one's settings
    // as Create last left them there, or its own. Create is not changed.
    requestWith(name, model) {
      const d = workflows.find((w) => w.name === name);
      if (!d) return { error: 'There is no workflow called ' + name + ' in Create' };
      const form = keptOf(name);
      return Form.request({ ...form, values: { ...form.values, model } }, d, { hires: false });
    },
    blocked: () => Form.blocked({ workflow: !!current, missing: missing.length, engine: engine && engine.state }),
    // For the picture viewer (src/viewer.js): the row of pictures as it is now, and the one the stage showed when it was clicked.
    pictures: () => ({ list: results.slice(), shown: onStage }),
    // Why nothing can run with the workflow called `name` (Edit's own Model box), or null. Its files are not checked here: the run
    // stops on one ComfyUI has not got, and says which.
    blockedWith: (name) => Form.blocked({ workflow: workflows.some((w) => w.name === name), missing: 0, engine: engine && engine.state }),
    ready,
    // For From pictures (src/pictures.js): the form a workflow would run with (keptOf), what stands in Create now that the box takes
    // when it says nothing itself, whether a job runs or waits, and the run. The Detailer's parts come from `base`.
    keptOf,
    texts() {
      const has = (key) => !!current && key in current.values;
      // A size that is half typed is the workflow's own.
      const side = (key, id) => Number(Form.sideOf(key, $(id).value, held[key], has(key) ? current.values[key] : 1024));
      return {
        prompt: has('prompt') ? $('gen-prompt').value : '', negative: has('negative') ? $('gen-negative').value : null, styles: chosenStyles.slice(),
        width: side('width', 'gen-w'), height: side('height', 'gen-h'), count: $('gen-count').value, batch: $('gen-batch').value,
      };
    },
    busy: () => !!job || waiting,
    run(request, detail, base) {
      if (job || !ready()) return;
      if (document.body.dataset.mode !== 'generate') setMode('generate');
      unmark();
      say('');
      if (Own.has() && current.name === request.workflow) request.pictures = Own.pictures();
      launch(request, detail && detail.passes, base);
    },
    // Load workflow's box with a draft from elsewhere (the gallery's workflows from Civitai); then(name) once it is saved.
    showDraft,
    // What ComfyUI offers for Create's workflow (its last answer), or null before it is ready (the Detailer's lists).
    lists: () => lists,
    say,
    showTab,
    moreOf,
    // The LoRAs ComfyUI has for the workflow, with their info (Enhance's trigger words, Tag Autocomplete's <lora:, the gallery).
    loras: () => loraEntries,
    // For the gallery (src/gallery.js): the rows, the model chosen, how often each LoRA was picked, and what its cards do.
    inRows: (name) => loraRows().some((r) => r.name === name),
    rowNames: () => new Set(loraRows().map((r) => r.name)), // once per drawing, not once per card

    model: () => ($('gen-file-model') ? $('gen-file-model').value : ''),
    used: () => stored.used || {},
    takeLora, dropLora, wordsIn, setWords, chooseWorkflow, chooseModel, reloadLoras,
    workflow: () => current,
    workflows: () => workflows,
    createWorkflows, // without those only From pictures has (the gallery, whose cards choose one in Create)
    // What ComfyUI offers for every workflow, { <name>: lists or null }, after Create's own asking: with fresh, ComfyUI is asked once
    // (the first workflow's lists) and the others read that answer, as PNG Info; without, all read Create's last answer. Empty until
    // ComfyUI is ready.
    async allLists(fresh) {
      if (listing) await listing.promise.catch(() => {});
      const all = {};
      if (ready()) for (const [i, w] of workflows.entries()) all[w.name] = await comfy.lists(w.name, !!fresh && i === 0).catch(() => null);
      return all;
    },
    onChange(fn) { changeListeners.push(fn); },
  };

  // --- Start ----------------------------------------------------------------------------------------------------------------

  comfy.onState(showEngine);
  // One start at a time. Not by disabling the button: a disabled button lets go of the focus before it hides.
  let restarting = false;
  $('gen-engine-start').addEventListener('click', () => {
    if (restarting) return;
    restarting = true;
    comfy.start().then(showEngine, (err) => showEngine({ state: 'failed', message: String(err && err.message) }))
      .finally(() => { restarting = false; });
  });
  loadWorkflows().catch((err) => say(String(err && err.message), true)).then(loadStyles);
  comfy.start().then(showEngine, (err) => showEngine({ state: 'failed', message: String(err && err.message) }));
  // Opened from the start page with a project, Bloom shows Edit, where the project is; otherwise the mode it had.
  let last = null;
  try { last = localStorage.getItem(MODE); } catch { /* none */ }
  setMode(new URLSearchParams(location.search).has('project') || window.ImageEditor.recovering ? 'edit' : last === 'generate' ? 'generate' : 'edit');
  renderGo();
})();

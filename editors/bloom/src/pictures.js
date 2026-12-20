// From pictures (Kajiba's docs/bloom-pictures.md; John, 2026-12-13: "en enda modal, och Controlnet och Edit-modellerna delar på den",
// "alltid kunna öppna modalen och välja modellen inuti den"): the box #gen-from, opened from Create's button of that name and from
// Edit's Refine, for pictures made from pictures. A tab for References (an edit model's image 1 and on) and one for ControlNet (up to
// three pictures that steer the shape, Forge's ControlNet units, each with settings of its own), each with a model, a prompt and
// settings of its own; Create's own Generate uses no pictures. The rules are src/pictures-form.js, src/ref-form.js and src/control-form.js; the run is Create's (src/generate.js
// `run`), so the results come in its row. Edit's Refine, Inpaint and Spots take the References tab's pictures (`sentWith`).
// A picture is kept as a PNG in the page, at most two megapixels, until it is taken out or the page closes; the settings are kept in
// localStorage.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const P = window.BloomPicturesForm, C = window.BloomControlForm, F = window.BloomRefForm, Form = window.BloomGenForm, R = window.BloomRefineForm;
  const Gen = window.BloomGenerate, Values = window.Values;
  const box = $('gen-from');
  const STORE = 'bloom-pictures', CONTROL_STORE = 'bloom-control';
  const MOST = P.MOST;
  const NUMBERS = ['weight', 'start', 'end', 'low', 'high'], LISTS = ['model', 'module', 'type'];

  const readStore = (name) => { try { return JSON.parse(localStorage.getItem(name)); } catch { return null; } };
  const state = P.clean(readStore(STORE));
  const control = C.clean(readStore(CONTROL_STORE));
  function keep() {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
      localStorage.setItem(CONTROL_STORE, JSON.stringify(control));
    } catch { /* full: kept for this time */ }
  }
  // { url (a PNG data URL), name, full, width, height, img (its element, once shown) }: image 1 first; ControlNet's each in its place, null where there is none.
  const pictures = { references: [], control: Array(C.UNITS).fill(null) };
  let lists = {}; // what ComfyUI offers for each workflow (Gen.allLists), read as the box opens
  let wanted = []; // the places PNG Info gave settings, whose pictures are to be added
  const listeners = []; // Edit's Refine (src/refine.js), whose hover text says what goes with it

  const shown = () => state[state.tab];
  const count = (tab) => pictures[tab].filter(Boolean).length;
  const editHasPicture = () => !!(window.ImageEditor && window.ImageEditor.state && window.ImageEditor.state.doc);
  // The tab's model and its workflow, { workflow, model, d }, or null when no workflow can work from its pictures.
  function chosen(tab = state.tab) {
    const c = P.choice(tab, state[tab].choice, Gen.workflows(), lists, Gen.workflow() && { workflow: Gen.workflow().name, model: Gen.model() });
    return c && { ...c, d: Gen.workflows().find((w) => w.name === c.workflow) };
  }

  // --- The box's own line -----------------------------------------------------------------------------------------------------

  function say(text, error) {
    $('gen-from-status').textContent = text || '';
    $('gen-from-status').title = text || '';
    $('gen-from-status').classList.toggle('error', !!(text && error));
    if (text && error && window.KajibaErrorLog) window.KajibaErrorLog.report('From pictures: ' + text);
  }
  // What a number box refuses is said here, not in the status line the box lies over.
  window.NumberBox.hear(box, say, () => $('gen-from-status').textContent);
  box.addEventListener('numberrefused', (ev) => ev.stopPropagation());

  // The box an error is about, marked until it is changed, or another of the same card (Start is right again once End is larger).
  let invalid = null;
  function unmark() {
    const was = invalid;
    invalid = null;
    if (!was) return;
    was.removeAttribute('aria-invalid');
    window.NumberBox.check(was); // its own mark, for a number out of bounds, stays
  }
  function mark(el) {
    unmark();
    if (!el) return;
    showMore($('gen-from-extra').contains(el));
    el.focus(); // first: the box left can give its change now
    if (el.select) el.select();
    invalid = el;
    el.setAttribute('aria-invalid', 'true');
  }
  const mended = (ev) => {
    const card = invalid && invalid.closest('.from-card');
    if (!invalid || (ev.target !== invalid && !(card && card.contains(ev.target)))) return;
    unmark();
    say('');
  };
  box.addEventListener('input', mended);
  box.addEventListener('change', mended);

  // --- The pictures -----------------------------------------------------------------------------------------------------------

  // A picture (a Blob, a canvas or a URL the page may read) as a PNG data URL at the size F.fit gives, or null when it is no picture.
  async function toPng(source) {
    let bitmap;
    try {
      // Edit's picture comes as its canvas, drawn as it is: not made a PNG first and read again (optimizer, stage 5).
      bitmap = source instanceof HTMLCanvasElement ? source : source instanceof Blob ? await createImageBitmap(source) : await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('not a picture'));
        img.src = source;
      });
    } catch {
      return null;
    }
    const size = F.fit(bitmap.width, bitmap.height);
    if (!size) return null;
    const c = document.createElement('canvas');
    c.width = size.width;
    c.height = size.height;
    c.getContext('2d').drawImage(bitmap, 0, 0, size.width, size.height);
    if (bitmap.close) bitmap.close();
    return { url: c.toDataURL('image/png'), width: size.width, height: size.height };
  }

  // Pictures from these sources ({ source, name }) into the tab, in order, while there is room; `at` is the place of the first one, where
  // it takes the place of the one there.
  async function add(sources, at = -1) {
    const tab = state.tab, old = pictures[tab][at];
    const some = [];
    let wrong = false;
    const refuse = (text) => { wrong = true; say(text, true); };
    const areIn = () => {
      const names = some.map((p) => pictures[tab].indexOf(p)).filter((i) => i >= 0).map((i) => P.pictureName(tab, i));
      return names.join(', ') + (names.length > 1 ? ' are in' : ' is in');
    };
    const place = () => {
      const given = some.length ? -1 : tab === 'control' ? at : old ? pictures[tab].indexOf(old) : -1;
      const i = given >= 0 ? given : P.placeFor(tab, pictures[tab]);
      const full = P.NAMES[tab] + ' takes ' + MOST[tab] + ' pictures: ';
      if (i < 0) refuse(some.length ? areIn() + '. ' + full + 'the rest were left out' : full + 'take one out first');
      return i;
    };
    say('');
    for (const { source, name } of sources) {
      if (place() < 0) break;
      const png = await toPng(source);
      if (!png) {
        refuse(F.shortName(name) + ' is not a picture Bloom can read');
        continue;
      }
      const i = place(); // others can have been added or taken out while this one was read
      if (i < 0) break;
      const picture = { ...png, name: F.shortName(name), full: String(name) };
      pictures[tab] = Object.assign(pictures[tab].slice(), { [i]: picture });
      if (tab === 'control') control[i].on = true;
      some.push(picture);
    }
    keep();
    changed();
    if (!wrong && some.length) say(areIn());
  }
  function takeOut(tab, i) {
    pictures[tab] = P.without(tab, pictures[tab], i);
    state[tab].size = P.sizeWithout(tab, state[tab].size, i);
    keep();
    changed();
    say(P.pictureName(tab, i) + ' is taken out');
  }
  function changed() {
    render();
    for (const fn of listeners) fn();
  }

  // A file for the place `at`, or several at once where there is none yet, in the places that are free.
  async function fromFile(at) {
    const there = !!pictures[state.tab][at];
    let picked;
    try {
      picked = await window.kajiba.files.open({
        title: there ? P.pictureName(state.tab, at) + ': another picture' : 'Add pictures',
        filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }], multiple: !there,
      });
    } catch (err) {
      return say(String(err.message), true);
    }
    if (picked && picked.length) await add(picked.map((f) => ({ source: new Blob([f.data], { type: Values.imageType(f.name) }), name: f.name })), picked.length > 1 ? -1 : at);
  }
  function fromEdit(at) {
    const c = editHasPicture() && window.ImageEditor.refine.picture('shown');
    if (!c) return say('There is no picture open in Edit', true);
    return add([{ source: c, name: window.ImageEditor.state.name || 'The picture in Edit' }], at);
  }

  const el = (tag, cls, text, title) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '', title: title || '' });

  const sizeSaid = (p) => p.width + ' × ' + p.height;
  function outButton(tab, i) {
    const out = el('button', 'ic-only ic-x from-out', 'Take out', 'Take ' + P.pictureName(tab, i) + ' out' + (tab === 'references' ? '; the ones after it move up' : '; its settings stay for the next one'));
    out.addEventListener('click', () => takeOut(tab, i));
    return out;
  }
  // The picture in a place, which picks another file at a click; without one, the two ways to get one.
  function pictureOf(tab, i) {
    const p = pictures[tab][i], name = P.pictureName(tab, i);
    if (p) {
      const pick = el('button', 'from-pic', '', name + ': ' + p.full + ', ' + sizeSaid(p) + '. Click to pick another file');
      if (!p.img) p.img = Object.assign(new Image(), { src: p.url }); // the same one as the cards are drawn again: read once, not each time
      p.img.alt = name + ', ' + p.name;
      pick.append(p.img);
      pick.addEventListener('click', () => fromFile(i));
      return pick;
    }
    const empty = el('div', 'from-pic empty'), next = i === P.placeFor(tab, pictures[tab]), free = next || tab === 'control';
    const pick = el('button', 'ic-text ic-plus', 'Pick a picture', 'Pick a picture from a file, or several at once');
    const edit = el('button', 'ic-text ic-image', 'From Edit', editHasPicture() ? 'Take the picture in Edit, as it shows there (its visible layers)' : 'There is no picture open in Edit');
    pick.disabled = !free;
    edit.disabled = !free || !editHasPicture();
    pick.addEventListener('click', () => fromFile(i));
    edit.addEventListener('click', () => fromEdit(i));
    empty.append(pick, edit, el('span', '', next ? 'or drop or paste one' : free ? 'or drop one here' : ''));
    return empty;
  }
  // A reference's card: its name in the prompt and Take out over the picture, the file under it. Only the next one can be filled.
  function referenceCard(i) {
    const p = pictures.references[i], c = el('div', 'from-card'), top = el('div', 'from-top');
    c.setAttribute('role', 'listitem');
    top.append(el('b', '', P.pictureName('references', i)));
    if (p) top.append(outButton('references', i));
    c.append(top, pictureOf('references', i), el('p', 'from-name', p ? p.name + ', ' + sizeSaid(p) : '', p ? p.full + ', ' + sizeSaid(p) : ''));
    return c;
  }

  // ControlNet's cards: one of index.html's #gen-cn-unit for each unit, with the unit's number after each id. What is made anew as the
  // pictures change is the file's name and Take out (.from-file) and the picture (.from-slot).
  const cn = (field, i) => $('gen-cn-' + field + '-' + (i + 1));
  const units = control.map((_, i) => {
    const node = $('gen-cn-unit').content.firstElementChild.cloneNode(true), name = P.pictureName('control', i);
    for (const e of node.querySelectorAll('[id]')) e.id += '-' + (i + 1);
    node.setAttribute('aria-label', name);
    node.querySelector('label').lastChild.textContent = ' ' + name;
    for (const key of NUMBERS) {
      const input = node.querySelector('#gen-cn-' + key + '-' + (i + 1));
      input.setAttribute('aria-label', name + '\'s ' + input.closest('label').firstChild.textContent.trim());
    }
    $('gen-from-control').append(node);
    window.NumberBox.arrows(node);
    return node;
  });
  function drawUnit(i) {
    const p = pictures.control[i], file = units[i].querySelector('.from-file');
    file.replaceChildren(...(p ? [el('span', 'from-name', F.shortName(p.full, 17) + ', ' + sizeSaid(p), p.full + ', ' + sizeSaid(p)), outButton('control', i)] : []));
    units[i].querySelector('.from-slot').replaceChildren(pictureOf('control', i));
  }

  const cardsOf = (tab) => (tab === 'references' ? [...$('gen-from-references').children] : units);
  // The cards are made anew, so the one that had the focus gets it again: on its picture, or the button that gives it one.
  function focusCard(tab, i) {
    (cardsOf(tab)[i].querySelector('button.from-pic, .empty button:not(:disabled)') || box).focus();
  }

  // Drawn again only when the pictures, or whether Edit has one, have changed: each is an <img> of a data URL of megabytes.
  const drawn = {};
  function renderCards() {
    for (const tab of P.TABS) {
      const key = drawn[tab], edit = editHasPicture();
      if (key && key.list === pictures[tab] && key.edit === edit) continue;
      drawn[tab] = { list: pictures[tab], edit };
      const had = cardsOf(tab).findIndex((x) => x.contains(document.activeElement)), focused = document.activeElement;
      if (tab === 'references') $('gen-from-references').replaceChildren(...Array.from({ length: MOST.references }, (_, i) => referenceCard(i)));
      else units.forEach((_, i) => drawUnit(i));
      if (had >= 0 && !focused.isConnected) focusCard(tab, had);
    }
  }

  // --- The settings -----------------------------------------------------------------------------------------------------------

  const showMore = Gen.moreOf($('gen-from-more'), $('gen-from-basic'), $('gen-from-extra'));
  const option = (value, label) => new Option(label, value);

  function fill(select, values, label, value) {
    const all = value && !values.includes(value) ? [value, ...values] : values;
    select.replaceChildren(...all.map((v) => option(v, label(v))));
    select.value = value;
  }
  // A box is written only when it says something else, and never while it is typed in.
  function put(input, value) {
    if (document.activeElement !== input && input.value !== value) input.value = value;
    window.NumberBox.check(input);
  }

  // What stands in Create now (P.formOf).
  const create = () => Gen.texts();
  const sizesNow = (c) => P.sizes(state.tab, create(), pictures[state.tab], c && c.d.values);
  const sizeNow = (c) => P.sizeChosen(sizesNow(c), shown().size);

  function render() {
    if (!box.open) return;
    const tab = state.tab, t = shown(), c = chosen(), got = (c && lists[c.workflow]) || {};
    for (const name of P.TABS) {
      $('gen-from-tab-' + name).setAttribute('aria-selected', String(name === tab));
      $('gen-from-' + name).hidden = name !== tab;
    }
    $('gen-from-panel').setAttribute('aria-labelledby', 'gen-from-tab-' + tab);

    const model = $('gen-from-model');
    model.replaceChildren(...P.groups(tab, Gen.workflows(), lists, c).map((g) => {
      const group = document.createElement('optgroup');
      group.label = g.workflow;
      group.append(...g.models.map((m) => option(R.choiceValue(g.workflow, m), Form.stem(m))));
      return group;
    }));
    model.value = c ? R.choiceValue(c.workflow, c.model) : '';
    $('gen-from-workflow').textContent = c ? c.workflow : '';
    model.title = 'The model the picture is made with, under its workflow: those that can work from pictures of this kind. Create\'s own model is not changed' + (c ? '. ' + Form.stem(c.model) + ', ' + c.workflow : '');

    const sizes = sizesNow(c);
    $('gen-from-size').replaceChildren(...sizes.map((s) => option(s.value, s.label)));
    $('gen-from-size').value = P.sizeChosen(sizes, t.size).value;

    const kept = c && Gen.keptOf(c.workflow), own = (c && t.own[c.workflow]) || {};
    for (const key of P.SAMPLING) {
      const has = !!c && key in c.d.values, input = $('gen-from-' + key), value = own[key] !== undefined ? own[key] : key === 'seed' || !has ? '-1' : String(kept.values[key]);
      input.closest('label').hidden = !has;
      if (!has) continue;
      if (input.tagName === 'SELECT') fill(input, got[key] || [], (v) => v, value);
      else put(input, value);
    }
    $('gen-from-hires').checked = t.hires;
    $('gen-from-hires').disabled = !c || !Form.hiresFits(c.d);
    $('gen-from-detail').checked = t.detail && !!window.BloomDetailer && window.BloomDetailer.hasPass();

    put($('gen-from-prompt'), t.prompt);
    put($('gen-from-negative'), t.negative);
    const said = create().prompt.trim().replace(/\s+/g, ' ');
    $('gen-from-prompt').placeholder = (tab === 'references' ? 'Say what to make of the pictures, as image 1, image 2 and on. ' : '')
      + 'Empty: Create\'s prompt' + (said ? ', "' + (said.length > 90 ? said.slice(0, 90).trim() + '...' : said) + '"' : '');
    $('gen-from-negative').disabled = !c || !('negative' in c.d.values);
    $('gen-from-negative').placeholder = $('gen-from-negative').disabled ? 'Not used by this model' : 'Empty: Create\'s negative';
    $('gen-from-loras').checked = t.loras;
    $('gen-from-loras').disabled = !c || !c.d.loras;
    renderAlong(c);

    const o = got.control || { models: [], types: [], modules: ['none'] };
    control.forEach((unit, i) => {
      const has = !!pictures.control[i];
      unit.model = C.model(o.models, unit.model) || unit.model;
      cn('on', i).checked = has && unit.on;
      units[i].classList.toggle('off', has && !unit.on);
      fill(cn('model', i), o.models, Form.stem, unit.model);
      cn('model', i).title = 'The ControlNet model, from ComfyUI\'s controlnet folder' + (unit.model ? ': ' + Form.stem(unit.model) : '');
      fill(cn('module', i), o.modules, (m) => C.MODULES[m] || m, unit.module);
      fill(cn('type', i), o.types.length ? o.types : ['auto'], (v) => (v === 'auto' ? 'Auto' : v), unit.type);
      for (const key of ['on', ...LISTS, ...NUMBERS]) cn(key, i).disabled = !has;
      for (const key of NUMBERS) put(cn(key, i), unit[key]);
      for (const key of ['low', 'high']) cn(key, i).closest('label').hidden = unit.module !== 'canny';
    });

    if (invalid && invalid.disabled) unmark(); // its picture was taken out
    renderCards();
    renderRun(c);
  }

  function renderAlong(c = chosen()) {
    const line = $('gen-from-along');
    line.textContent = line.title = c ? P.along(shown(), c.d, Gen.keptOf(c.workflow), create().prompt) : '';
  }

  // Why nothing can be made now, or ''.
  function why(c) {
    if (!c) return 'No workflow in Bloom works from pictures of this kind';
    if (!count(state.tab)) return 'Add a picture first';
    if (state.tab === 'control' && !C.going(control, pictures.control).length) return 'Tick a picture first: those without a tick are left out';
    if (Gen.busy()) return 'Create is making a picture: wait for it, or cancel it there';
    return Gen.blockedWith(c.workflow) || (Gen.ready() ? '' : $('gen-engine').textContent || 'ComfyUI is not ready');
  }
  function renderRun(c = chosen()) {
    const not = why(c);
    $('gen-from-run').disabled = !!not;
    $('gen-from-run').title = not || 'Make it with the model and settings here (Ctrl+Enter). The box closes, and the picture comes in Create';
    // The size too while More stands in its place (UX review of From pictures, M3).
    const size = $('gen-from-extra').hidden ? null : $('gen-from-size').selectedOptions[0];
    $('gen-from-count').textContent = [size && 'Size: ' + size.text.replace(/^As (image \d+): /, 'as $1, '), P.howMany(create())].filter(Boolean).join('. ');
  }
  $('gen-from-more').addEventListener('click', () => renderRun());

  // --- Generate ----------------------------------------------------------------------------------------------------------------

  // The job as the box stands: { request, detail, base } for Gen.run, or { error, box (the box it is about, or none) }.
  function request() {
    const tab = state.tab, t = shown(), c = chosen();
    const form = P.formOf(t, c.d, Gen.keptOf(c.workflow), create(), sizeNow(c), c.model);
    const made = Form.request(form, c.d);
    if (made.error) {
      const here = { width: 'gen-from-size', height: 'gen-from-size' }[made.field] || 'gen-from-' + made.field;
      if ($(here)) return { error: made.error, box: $(here) };
      return { error: made.error + (made.field === 'count' || made.field === 'batch' ? ', beside Create\'s Generate' : ', in Create\'s settings for ' + c.workflow) };
    }
    const out = made.request;
    if (!t.loras) out.noLoras = true;
    if (tab === 'references') out.references = F.sent(pictures[tab], c.d.references);
    else {
      const got = C.request(control, pictures.control.map((p) => p && p.url));
      if (got.error) return { error: got.error, box: cn(got.field, got.unit) };
      out.control = got.control;
    }
    // The Detailer's parts are made as in Create: without the pictures and without a second pass.
    const detail = t.detail && window.BloomDetailer ? window.BloomDetailer.prepare(true) : null;
    if (detail && detail.error) return { error: detail.error + ' (in Create, under Hires fix, Detailer)' };
    const base = detail && Form.request(form, c.d, { hires: false }).request;
    if (base && !t.loras) base.noLoras = true;
    return { request: out, detail, base };
  }

  function generate() {
    const not = why(chosen());
    if (not) {
      renderRun();
      return say(not);
    }
    unmark();
    const made = request();
    if (made.error) {
      mark(made.box);
      return say(made.error, true);
    }
    say('');
    wanted = [];
    const inEdit = document.body.dataset.mode !== 'generate';
    box.close();
    Gen.run(made.request, made.detail, made.base);
    if (inEdit) $('gen-from-open').focus(); // Create shows now: the button in Edit the box was opened from is gone
  }

  // --- The box ------------------------------------------------------------------------------------------------------------------

  async function readLists() {
    if (!Gen.ready()) return;
    lists = await Gen.allLists(true).catch(() => lists);
    render();
  }
  function open(tab, fromEdit) {
    if (tab) state.tab = tab;
    if (box.open) return render();
    unmark();
    say(fromEdit ? 'In Edit, Refine and Inpaint take these pictures when the box is closed, with a model that takes references. Generate makes a new one in Create' : stillWanted());
    box.showModal();
    render();
    readLists();
    $('gen-from-prompt').focus();
  }
  // Which of the pictures PNG Info gave settings for are not in yet, said as the box or the tab is opened.
  function stillWanted() {
    const names = state.tab === 'control' ? wanted.filter((i) => !pictures.control[i]).map((i) => P.pictureName('control', i)) : [];
    return names.length ? 'PNG Info set ControlNet, but its pictures are not in the file: add ' + names.join(' and ') : '';
  }
  function showTab(tab) {
    state.tab = tab;
    unmark();
    say(stillWanted());
    keep();
    render();
  }
  for (const tab of P.TABS) $('gen-from-tab-' + tab).addEventListener('click', () => showTab(tab));
  window.KajibaTabs.attach($('gen-from-tab-references').parentElement);

  $('gen-from-model').addEventListener('change', () => { shown().choice = R.choiceOf($('gen-from-model').value); keep(); render(); });
  $('gen-from-size').addEventListener('change', () => { shown().size = $('gen-from-size').value; keep(); });
  for (const key of P.SAMPLING) {
    $('gen-from-' + key).addEventListener($('gen-from-' + key).tagName === 'SELECT' ? 'change' : 'input', () => {
      const c = chosen();
      if (!c) return;
      shown().own[c.workflow] = { ...shown().own[c.workflow], [key]: $('gen-from-' + key).value };
      keep();
    });
  }
  for (const key of ['loras', 'hires', 'detail']) {
    $('gen-from-' + key).addEventListener('change', () => {
      shown()[key] = $('gen-from-' + key).checked;
      if (key === 'detail' && shown()[key] && window.BloomDetailer) window.BloomDetailer.needPass();
      keep();
      render();
    });
  }
  for (const key of ['prompt', 'negative']) $('gen-from-' + key).addEventListener('input', () => { shown()[key] = $('gen-from-' + key).value; keep(); renderAlong(); });
  units.forEach((_, i) => {
    cn('on', i).addEventListener('change', () => { control[i].on = cn('on', i).checked; keep(); render(); });
    for (const key of LISTS) cn(key, i).addEventListener('change', () => { control[i][key] = cn(key, i).value; keep(); render(); });
    for (const key of NUMBERS) cn(key, i).addEventListener('input', () => { control[i][key] = cn(key, i).value; keep(); });
  });
  $('gen-from-run').addEventListener('click', generate);
  $('gen-from-close').addEventListener('click', () => box.close());
  $('gen-from-open').addEventListener('click', () => open());
  $('ref-pictures').addEventListener('click', () => open('references', true));

  // Open over Edit or Create: their keys stay out of it (as PNG Info's), and Ctrl+Enter is the box's Generate.
  box.addEventListener('keydown', (ev) => {
    const act = window.Keys.action(window.BLOOM_KEYS, ev);
    if (act !== 'help') ev.stopPropagation();
    if (act !== 'generate') return;
    ev.preventDefault();
    if (!ev.repeat) generate();
  });

  // --- Dropped and pasted --------------------------------------------------------------------------------------------------------

  const filesOf = (data) => Array.from((data && data.files) || []).filter((f) => Values.looksLikeImage(f.name, f.type));
  // A file, or a result dragged from Create's row, dropped on `target` (the button in Create, or the open box).
  function takesDrops(target) {
    target.addEventListener('dragover', (ev) => { ev.preventDefault(); target.classList.add('dragover'); });
    target.addEventListener('dragleave', (ev) => { if (!target.contains(ev.relatedTarget)) target.classList.remove('dragover'); });
    target.addEventListener('drop', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      target.classList.remove('dragover');
      const dt = ev.dataTransfer, result = dt && dt.getData('application/x-bloom-result');
      const sources = result ? [{ source: result, name: dt.getData('text/plain') || 'A result' }] : filesOf(dt).map((f) => ({ source: f, name: f.name }));
      if (!sources.length && !(dt && dt.files.length)) return; // a text, say
      open();
      if (!sources.length) return say('That is not a picture: drop a png, jpg, webp, bmp or gif', true);
      // One dropped on a card goes there, in the place of the one it has, as one picked by a click on it does.
      add(sources, sources.length === 1 ? cardsOf(state.tab).indexOf(ev.target.closest('.from-card')) : -1);
    });
  }
  takesDrops(box);
  takesDrops($('gen-from-open'));

  // A picture pasted in the open box, or in Create, where it opens the box with it (Edit's paste is app.js's); text goes where it was
  // headed. A loaded workflow with pictures of its own takes one pasted in Create there (src/own.js).
  window.addEventListener('paste', (ev) => {
    if (!box.open && (document.body.dataset.mode !== 'generate' || document.querySelector('dialog[open]'))) return;
    if (box.open) ev.stopImmediatePropagation();
    const files = filesOf(ev.clipboardData);
    if (!files.length) return;
    ev.preventDefault();
    if (!box.open && window.BloomOwn && window.BloomOwn.paste(files[0])) return;
    open();
    add(files.map((f) => ({ source: f, name: f.name || 'Pasted image' })));
  }, true);

  // ComfyUI became ready, a job began or ended, the workflows were read again: the open box follows.
  let wasReady = Gen.ready();
  Gen.onChange(() => {
    const now = Gen.ready();
    if (box.open && now && !wasReady) readLists();
    wasReady = now;
    render();
  });

  window.BloomPictures = {
    open,
    isOpen: () => box.open,
    count,
    // PNG Info's ControlNet (src/png-info.js): `got` is what was picked, its `control` { <unit's place>: its boxes }; the other units are
    // unticked. With a `model`, the one Create has now for `workflow`, which takes ControlNet, the tab's own settings are the picture's too.
    // The pictures are not in a file: those in the box stay, and the box says which are missing when it is opened.
    takeControl(got, workflow, model) {
      control.forEach((unit, i) => { Object.assign(unit, got.control[i] ? { ...got.control[i], on: true } : { on: false }); });
      if (model) state.control = P.fromInfo(state.control, workflow, model, got);
      wanted = Object.keys(got.control).map(Number);
      state.tab = 'control';
      keep();
      render();
    },
    toPng, // a loaded workflow's own pictures are read the same way (src/own.js)
    // The PNG data URLs of the References tab that go with a run of the workflow called `name` (Edit's Refine and its spots).
    sentWith(name) {
      const w = Gen.workflows().find((x) => x.name === name);
      return F.sent(pictures.references, (w && w.references) || 0);
    },
    onChange(fn) { listeners.push(fn); },
  };
})();

// Create's column for a loaded workflow's own controls (Kajiba's docs/bloom-custom-nodes.md; John, 2026-12-12: "C: egen kolumn"),
// beside the settings and only there for a workflow that has some: its pictures first, then a row per control, in the order Load
// workflow listed them. The rules are src/own-form.js. src/generate.js shows it (show), reads it (read, pictures) and keeps what is in
// it with the workflow's other values; the pictures are kept per workflow until Bloom closes.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const F = window.BloomOwnForm, panel = $('gen-own'), body = $('gen-own-body');
  if (!panel || !F) return;

  let controls = [], name = '';
  let rows = new Map(); // a control's id: its box
  const kept = new Map(); // a workflow's name: Map of a picture control's id to { url, name, width, height }
  const pictures = () => kept.get(name) || kept.set(name, new Map()).get(name);
  const say = (text, error) => window.BloomGenerate.say(text, error);

  const el = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text) e.textContent = text;
    return e;
  };
  const titleOf = (c) => c.label + (c.tip ? ': ' + c.tip : ': a control of the workflow itself');

  // --- The pictures ---

  // `source`: a file, a URL the page may read or a canvas (src/references.js toPng: at most two megapixels, as a PNG).
  async function setPicture(c, source, file) {
    const of = name, png = await window.BloomReferences.toPng(source);
    if (!png) return say(String(file) + ' is not a picture Bloom can read', true);
    if (!kept.has(of)) kept.set(of, new Map());
    kept.get(of).set(c.id, { ...png, name: String(file) });
    if (of !== name) return undefined; // another workflow was chosen meanwhile; it is there when that one comes back
    draw(c);
    return say(c.label + ' is ' + file);
  }
  async function pick(c) {
    let picked;
    try {
      picked = await window.kajiba.files.open({ title: c.label, filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
    } catch (err) {
      return say(String(err.message), true);
    }
    const f = picked && picked[0];
    return f ? setPicture(c, new Blob([f.data], { type: window.Values.imageType(f.name) }), f.name) : undefined;
  }
  const editPicture = () => (window.ImageEditor && window.ImageEditor.state && window.ImageEditor.state.doc ? window.ImageEditor.refine.picture('shown') : null);

  // One picture's tile, drawn again when it changes; its buttons stay where they are.
  function draw(c) {
    const fig = rows.get(c.id), tile = fig.querySelector('.own-tile'), out = fig.querySelector('.own-out'), p = pictures().get(c.id);
    tile.textContent = '';
    tile.className = 'own-tile' + (p ? '' : ' ic-only ic-plus');
    if (p) {
      const img = el('img');
      img.alt = c.label;
      img.src = p.url;
      tile.append(img);
    } else tile.textContent = 'Pick ' + c.label;
    tile.title = titleOf(c) + (p ? '. ' + p.name + ', ' + p.width + ' × ' + p.height + '. Click to pick another file' : '. Click to pick a file, or drop a picture here');
    out.hidden = !p;
    tile.removeAttribute('aria-invalid');
  }
  function pictureTile(c) {
    const fig = el('figure', 'own-picture'), tile = el('button', 'own-tile'), line = el('figcaption', 'own-caption'), label = el('span', 'own-label', c.label);
    const from = el('button', 'ic-only ic-image own-edit', 'From Edit: ' + c.label), out = el('button', 'ic-only ic-x own-out', 'Take out ' + c.label);
    fig.dataset.drop = '';
    label.title = titleOf(c);
    out.title = 'Take the picture out of ' + c.label;
    from.title = c.label + ' is the picture in Edit, as it shows there';
    tile.addEventListener('click', () => pick(c));
    from.addEventListener('click', () => {
      const picture = editPicture();
      if (!picture) return say('There is no picture open in Edit', true);
      return setPicture(c, picture, window.ImageEditor.state.name || 'The picture in Edit');
    });
    out.addEventListener('click', () => {
      pictures().delete(c.id);
      draw(c);
      tile.focus(); // the button it had is gone
      say(c.label + ' taken out');
    });
    fig.addEventListener('dragover', (ev) => { ev.preventDefault(); fig.classList.add('dragover'); });
    fig.addEventListener('dragleave', (ev) => { if (!fig.contains(ev.relatedTarget)) fig.classList.remove('dragover'); });
    fig.addEventListener('drop', (ev) => {
      ev.preventDefault();
      ev.stopPropagation(); // elsewhere in Create a file is read by PNG Info (src/generate.js)
      fig.classList.remove('dragover');
      const result = ev.dataTransfer.getData('application/x-bloom-result');
      if (result) return setPicture(c, result, ev.dataTransfer.getData('text/plain') || 'a result');
      const file = [...ev.dataTransfer.files].find((f) => window.Values.looksLikeImage(f.name, f.type));
      return file ? setPicture(c, file, file.name) : undefined;
    });
    line.append(label, from);
    fig.append(tile, out, line);
    rows.set(c.id, fig);
    return fig;
  }
  // A picture pasted in Create (src/references.js); false when the workflow has no box for one. The box with the focus takes it, else the
  // first empty one; with all of them full none is written over (UX review 2026-12-12, L2).
  function paste(file) {
    const boxes = controls.filter((c) => c.type === 'picture');
    if (!boxes.length) return false;
    const to = boxes.find((c) => rows.get(c.id).contains(document.activeElement)) || boxes.find((c) => !pictures().has(c.id)) || (boxes.length === 1 ? boxes[0] : null);
    if (to) setPicture(to, file, file.name || 'Pasted image');
    else say('Every picture box is full: take a picture out first', true);
    return true;
  }

  // --- The rows ---

  function row(c, value) {
    const label = el('label', 'own-row' + (c.type === 'bool' ? ' check' : c.multiline ? ' tall' : '')), text = el('span', 'own-label', c.label);
    let box;
    if (c.type === 'choice') box = el('select');
    else if (c.type === 'text' && c.multiline) {
      box = el('textarea');
      box.rows = 3;
      box.spellcheck = false;
    } else {
      box = el('input');
      box.type = c.type === 'bool' ? 'checkbox' : 'text';
      box.autocomplete = 'off';
      box.spellcheck = false;
      if (c.type === 'int' || c.type === 'float') {
        box.inputMode = 'decimal';
        if (c.type === 'int') box.dataset.whole = '';
        box.min = String(c.min);
        box.max = String(c.max);
        box.step = String(c.step || (c.type === 'int' ? 1 : 0.1));
        box.setAttribute('aria-label', c.label); // else its arrows' names come with it
      }
    }
    const bounds = (c.type === 'int' || c.type === 'float') && Math.abs(c.min) < 2 ** 31 && c.max < 2 ** 31 ? ', ' + c.min + ' to ' + c.max : '';
    label.title = box.title = titleOf(c) + bounds;
    if (c.type === 'bool') box.checked = value;
    else if (c.type === 'choice') fill(box, null, value);
    else box.value = value;
    box.addEventListener('input', () => box.removeAttribute('aria-invalid'));
    label.append(...(c.type === 'bool' ? [box, text] : [text, box]));
    rows.set(c.id, box);
    return label;
  }
  // A list's names, from ComfyUI's answer; before it, and for a value it has not got, the value alone (marked by renderMissing).
  function fill(select, names, value) {
    select.textContent = '';
    for (const n of names && names.includes(value) ? names : [value].concat(names || [])) select.append(new Option(n, n));
    select.value = value;
  }

  window.BloomOwn = {
    // The column for the workflow `d` (main/workflow.js describe) with what its boxes start with (F.values).
    show(d, values) {
      controls = (d && d.own) || [];
      name = d ? d.name : '';
      rows = new Map();
      $('gen-own-name').textContent = name;
      $('gen-own-name').title = name + ': the workflow\'s own controls, chosen in Load workflow';
      body.textContent = '';
      const boxes = controls.filter((c) => c.type === 'picture');
      if (boxes.length) {
        const list = el('div', 'own-pictures');
        for (const c of boxes) list.append(pictureTile(c));
        body.append(list);
        for (const c of boxes) draw(c);
      }
      for (const c of controls) if (c.type !== 'picture') body.append(row(c, values[c.id]));
      window.NumberBox.arrows(body);
      panel.scrollTop = 0;
    },
    has: () => controls.length > 0,
    // What is in the boxes, as text (true or false for a tick).
    read: () => Object.fromEntries(controls.filter((c) => c.type !== 'picture').map((c) => [c.id, c.type === 'bool' ? rows.get(c.id).checked : rows.get(c.id).value])),
    // The pictures that go with a run: { <id>: a PNG data URL }.
    pictures: () => Object.fromEntries(controls.filter((c) => c.type === 'picture' && pictures().has(c.id)).map((c) => [c.id, pictures().get(c.id).url])),
    // ComfyUI's names for the lists, { <id>: [names] }; returns the lists whose value it has not got (F.missing).
    lists(lists) {
      for (const c of controls) if (c.type === 'choice' && lists && lists[c.id]) fill(rows.get(c.id), lists[c.id], rows.get(c.id).value);
    },
    missing(lists) {
      const boxes = this.read();
      for (const c of controls) if (c.type === 'choice') rows.get(c.id).classList.toggle('missing', !!F.missing([c], boxes, lists).length);
      return F.missing(controls, boxes, lists);
    },
    unmark() {
      for (const e of panel.querySelectorAll('[aria-invalid]')) e.removeAttribute('aria-invalid');
    },
    // The box an error is about, marked and given the focus: by its id, or for a picture that has to be chosen by the main process's
    // words ("Choose a picture for <label>").
    mark(id, message) {
      const c = controls.find((x) => x.id === id) || controls.find((x) => x.type === 'picture' && message === 'Choose a picture for ' + x.label && !pictures().has(x.id));
      if (!c) return;
      const box = c.type === 'picture' ? rows.get(c.id).querySelector('.own-tile') : rows.get(c.id);
      box.setAttribute('aria-invalid', 'true');
      box.focus();
      if (box.select) box.select();
    },
    paste,
  };
})();

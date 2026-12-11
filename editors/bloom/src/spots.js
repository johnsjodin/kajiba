// Spots in Edit (Kajiba's docs/bloom-spots.md, etapp 4e; John, 2026-12-11: "klicka på ett ansikte -> liten prompt-modal på en rad
// kommer upp vid musen"): the Spots tool's clicks, SAM 3's mask of each thing clicked (kind 'spot', main/derive.js spot), a line at
// the pointer saying what the thing should be, and the spots drawn on the picture with a numbered badge each. Refine and inpaint
// (src/refine.js) makes them again with run(): each spot as the Detailer makes a part (src/detailer.js redo, kind 'spotpart'). The
// rules are src/spot-form.js; Edit's side is ImageEditor.spots in src/app.js.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const ed = window.ImageEditor, S = window.BloomSpotForm, D = window.BloomDetailForm, Det = window.BloomDetailer;
  const Gen = window.BloomGenerate, comfy = window.kajiba && window.kajiba.comfy;
  if (!ed || !ed.spots || !ed.refine || !S || !D || !Det || !Gen || !comfy || !$('spot-box')) return;
  const Ed = ed.refine, Sp = ed.spots;

  // The spots, in the order they are made again: S.spot's fields, and key (which spot an answer is for), ask (the last finding asked
  // of it), mask (RGBA, the picture's size) and tint (a canvas of it in the accent colour).
  let spots = [];
  let chosen = -1;   // the spot Shift+click and Alt+click change, and Delete takes away
  let editing = -1;  // the spot whose line is open
  let fresh = false; // the line open is a new spot's: Escape takes the spot away
  let before = '';   // the line as it was when it was opened again: Escape gives it back
  let on = null;     // the picture the spots are on: { serial, width, height }
  let keys = 0, asks = 0;
  let running = null; // { cancelled, id, hooks } while the spots are made again
  const job = Det.jobs(['spot', 'spotpart']);
  const listeners = [];
  const say = (text, error) => Ed.say(text, error);
  function changed() {
    for (const fn of listeners) fn();
    Sp.redraw();
  }

  const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const colour = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  // What SAM 3 looks at and the spots are made again on: Refine's From, or the picture shown when the active layer is a mask.
  const from = () => $('ref-from').value;
  const pictureOf = (choice) => Ed.picture(choice) || Ed.picture('shown');

  async function pixelsOf(url, w, h) {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = canvasOf(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  }
  // The mask in the accent colour, clear elsewhere: drawn over the picture.
  function tintOf(mask, w, h) {
    const c = canvasOf(w, h), ctx = c.getContext('2d');
    const out = ctx.createImageData(w, h), accent = colour('--accent', '#f59a50');
    const probe = canvasOf(1, 1).getContext('2d', { willReadFrequently: true });
    probe.fillStyle = accent;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    for (let i = 0; i < mask.length; i += 4) {
      if (mask[i] <= 127) continue;
      out.data[i] = r;
      out.data[i + 1] = g;
      out.data[i + 2] = b;
      out.data[i + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    return c;
  }

  // SAM 3 asked for a spot's mask; a later ask for the same spot, or the spot taken away, lets the answer go.
  async function find(key) {
    const ask = ++asks;
    const at = () => spots.findIndex((s) => s.key === key);
    spots[at()].ask = ask;
    const set = (fields) => {
      const i = at();
      if (i < 0 || spots[i].ask !== ask) return;
      spots[i] = { ...spots[i], ...fields };
      changed();
    };
    const got = Gen.lists(), model = got && got.detect && got.detect[0];
    if (!Gen.ready()) return set({ state: 'error', why: 'ComfyUI is not ready: see the header' });
    if (!model) return set({ state: 'error', why: 'ComfyUI has no SAM 3 model: see Help, Spots' });
    const picture = pictureOf(from());
    if (!picture) return set({ state: 'error', why: 'There is no picture' });
    const w = picture.width, h = picture.height;
    try {
      const found = await job({ cancelled: false, id: null }, { kind: 'spot', images: { image: picture.toDataURL('image/png') }, values: S.values(spots[at()], model) });
      if (found.cancelled || !found.pictures.length) return set({ state: 'error', why: 'SAM 3 gave no mask' });
      const mask = await pixelsOf(found.pictures[0], w, h);
      const bounds = D.measure(mask, w, h);
      set(bounds ? { state: 'found', mask, bounds, tint: tintOf(mask, w, h) } : { state: 'none', mask: null, bounds: null, tint: null });
    } catch (err) {
      set({ state: 'error', why: String(err && err.message) });
    }
  }

  // --- The line at the pointer ------------------------------------------------------------------------------------------------

  function open(i, screen, isNew) {
    editing = i;
    fresh = isNew;
    before = spots[i].line;
    const box = $('spot-box'), wrap = box.parentElement, off = Sp.offset();
    $('spot-name').textContent = 'Spot ' + (i + 1);
    $('spot-line').value = spots[i].line;
    box.hidden = false;
    // Below and right of the click, kept inside the view.
    const x = Math.max(0, Math.min(off.x + screen.x + 12, wrap.clientWidth - box.offsetWidth));
    const y = Math.max(0, Math.min(off.y + screen.y + 12, wrap.clientHeight - box.offsetHeight));
    box.style.left = x + 'px';
    box.style.top = y + 'px';
    // After the click: its mousedown would take the focus back to the page.
    setTimeout(() => {
      if (editing !== i) return;
      $('spot-line').focus();
      $('spot-line').select();
    });
  }
  function close() {
    if (editing < 0) return;
    editing = -1;
    fresh = false;
    $('spot-box').hidden = true;
    // Let go of the focus now: Chromium moves it out of a hidden box only at the next frame, and a Delete before then went to the
    // line, not the spot (refine.e2e with slow frames, 2026-12-11). Its blur comes back here and finds nothing open.
    if (document.activeElement === $('spot-line')) $('spot-line').blur();
    changed();
  }
  $('spot-line').addEventListener('input', () => {
    if (editing >= 0) spots[editing] = { ...spots[editing], line: $('spot-line').value };
  });
  $('spot-line').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (fresh) remove(editing);
      else {
        spots[editing] = { ...spots[editing], line: before };
        close();
      }
    }
  });
  // A click elsewhere keeps the line (docs/bloom-spots.md).
  $('spot-line').addEventListener('blur', () => close());

  function remove(i) {
    if (i < 0 || i >= spots.length) return;
    if (editing >= 0) {
      editing = -1;
      fresh = false;
      $('spot-box').hidden = true;
      if (document.activeElement === $('spot-line')) $('spot-line').blur(); // as close(): not at the next frame
    }
    spots.splice(i, 1);
    chosen = spots.length ? Math.min(chosen, spots.length - 1) : -1;
    if (!spots.length) on = null;
    say(spots.length ? 'Spot ' + (i + 1) + ' is taken away; ' + spots.length + ' left' : 'The spot is taken away');
    changed();
  }

  // All of them away: after Apply, or when the picture they are on is gone.
  function clear(why) {
    if (!spots.length) return;
    if (editing >= 0) {
      editing = -1;
      $('spot-box').hidden = true;
    }
    spots = [];
    chosen = -1;
    on = null;
    // After what took their place has said its own (Select all says what it selected once the selection is set).
    if (why) Promise.resolve().then(() => say(why));
    changed();
  }

  // --- A click with the Spots tool ----------------------------------------------------------------------------------------------

  Sp.onClick((p, mods, screen) => {
    if (running) return say('The spots are being made again: wait, or Cancel', true);
    if (editing >= 0) close();
    const doc = ed.state.doc, w = doc.width, h = doc.height;
    const r = S.act(spots, chosen, p, ed.state.view.zoom, mods, w, h);
    if (r.error) return say(r.error, true);
    if (r.does === 'open') {
      chosen = r.at;
      open(r.at, screen, false);
      return changed();
    }
    if (r.does === 'new') {
      Sp.deselect();
      if (!spots.length) on = { serial: Ed.serial(), width: w, height: h };
      const key = ++keys;
      spots.push({ ...S.spot(p, w, h), key, mask: null, tint: null, ask: 0 });
      chosen = spots.length - 1;
      say('Spot ' + spots.length + ': write what it should be, then Enter. Shift+click adds to the thing, Alt+click takes away');
      open(chosen, screen, true);
      find(key);
      return changed();
    }
    const c = S.click(spots[r.at], p, r.does === 'minus', w, h);
    if (c.error) return say(c.error, true);
    spots[r.at] = { ...spots[r.at], ...c.spot };
    find(spots[r.at].key);
    changed();
  });

  // A selection, or another picture or size, takes the spots' place (docs/bloom-spots.md, my choice: they are not used together).
  Ed.onChange(() => {
    if (!spots.length) return;
    const doc = ed.state.doc;
    if (!doc || Ed.serial() !== on.serial) clear('The spots are gone: they were on another picture');
    else if (doc.width !== on.width || doc.height !== on.height) clear('The spots are gone: the picture changed size');
    else if (ed.state.sel) clear('The spots are gone: a selection takes their place');
  });

  // Delete takes the chosen spot away, when no control has the focus (as it rubs out a selection).
  window.addEventListener('keydown', (ev) => {
    if (!spots.length || chosen < 0 || document.body.dataset.mode === 'generate' || document.querySelector('dialog[open]')) return;
    if (ev.target instanceof Element && ev.target.closest('input, select, textarea, button')) return;
    if (Keys.action(BLOOM_KEYS, ev) !== 'clear') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    remove(chosen);
  }, true);

  // --- Drawn over the picture ---------------------------------------------------------------------------------------------------

  Sp.draw((g, view) => {
    if (!spots.length) return;
    const doc = ed.state.doc;
    const { zoom, x, y } = view;
    const toScreen = (p) => ({ x: x + p.x * zoom, y: y + p.y * zoom });
    g.save();
    g.imageSmoothingEnabled = zoom < 2;
    for (const [i, s] of spots.entries()) {
      if (!s.tint) continue;
      g.globalAlpha = i === chosen ? 0.5 : 0.3;
      g.drawImage(s.tint, x, y, doc.width * zoom, doc.height * zoom);
    }
    g.globalAlpha = 1;
    const red = colour('--playhead', '#ff6b6b'), accent = colour('--accent', '#f59a50');
    // The chosen spot's clicks: on the thing white, off it red.
    if (chosen >= 0) {
      const s = spots[chosen];
      for (const [list, fill] of [[s.plus, '#fff'], [s.minus, red]]) {
        for (const p of list) {
          const c = toScreen({ x: p.x + 0.5, y: p.y + 0.5 });
          g.beginPath();
          g.arc(c.x, c.y, 4, 0, Math.PI * 2);
          g.fillStyle = fill;
          g.fill();
          g.lineWidth = 1.5;
          g.strokeStyle = '#000';
          g.stroke();
        }
      }
    }
    // A badge each: the accent with its number, red without a mask, grey while it is found.
    g.font = '600 12px ' + colour('--font', 'sans-serif');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [i, s] of spots.entries()) {
      const c = toScreen(S.badge(s));
      g.beginPath();
      g.arc(c.x, c.y, S.BADGE, 0, Math.PI * 2);
      g.fillStyle = s.state === 'found' ? accent : s.state === 'finding' ? '#bdbdbd' : red;
      g.fill();
      g.lineWidth = i === chosen ? 2 : 1;
      g.strokeStyle = i === chosen ? '#fff' : '#000';
      g.stroke();
      g.fillStyle = '#000';
      g.fillText(String(i + 1), c.x, c.y + 0.5);
    }
    g.restore();
  });

  // --- Made again ---------------------------------------------------------------------------------------------------------------

  // The spots made again, `form.count` versions. base: Create's request (Refine's generateRequest). form: { prompt, strength,
  // padding (a number), start, softOn, soft, count (a number), from }. hooks: say(text), progress(event), result({ picture, cut,
  // seed }), where picture is the whole picture with the spots made again and cut a canvas whose alpha is where it changed. A version
  // stopped by Cancel is let go. Returns whether it was cancelled; an error throws.
  async function run(base, form, hooks) {
    const r = (running = { cancelled: false, id: null, hooks });
    const ask = (request) => job(r, { ...request, kind: 'spotpart' });
    const list = spots.slice();
    try {
      const source = pictureOf(form.from), w = source.width, h = source.height;
      const first = S.seed(base.values.seed, 0);
      for (let k = 0; k < form.count && !r.cancelled; k++) {
        const pic = canvasOf(w, h), cut = canvasOf(w, h);
        pic.getContext('2d').drawImage(source, 0, 0);
        for (const [i, s] of list.entries()) {
          if (r.cancelled) break;
          hooks.say('Spot ' + (i + 1) + ' of ' + list.length + (form.count > 1 ? ', version ' + (k + 1) + ' of ' + form.count : ''));
          const piece = await Det.redo(pic, s.mask, S.part(s, form), base, { prompt: form.prompt, seed: first + k }, ask);
          if (piece) cut.getContext('2d').drawImage(piece, 0, 0);
        }
        if (!r.cancelled) hooks.result({ picture: pic.toDataURL('image/png'), cut, seed: first + k });
      }
      return r.cancelled;
    } finally {
      running = null;
      changed();
    }
  }
  function cancel() {
    if (!running || running.cancelled) return;
    running.cancelled = true;
    if (running.id !== null) comfy.cancel(running.id).catch(() => {});
  }

  window.BloomSpots = {
    count: () => spots.length,
    blocked: () => S.blocked(spots),
    busy: () => !!running,
    onChange(fn) { listeners.push(fn); },
    run,
    cancel,
    clear,
    // For the tests: each spot's number, line, state and mask's bounds.
    list: () => spots.map((s, i) => ({ n: i + 1, line: s.line, state: s.state, bounds: s.bounds, plus: s.plus, minus: s.minus, why: s.why })),
    chosen: () => chosen,
  };
})();

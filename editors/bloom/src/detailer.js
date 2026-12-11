// Create's Detailer (Kajiba's docs/bloom-generate.md, etapp 4c; Forge's ADetailer): its group under Hires fix, and the work on each
// picture Create made with it ticked. The picture is held by the main process (main/runner.js keep); for each pass ComfyUI's SAM 3
// finds the parts the words name (kind 'detect', main/derive.js detect), and each part is made again as Edit's Inpaint makes a
// masked part (kind 'detailer': the part round the mask, at the model's size, put back cut by the mask), one after another. Then the
// picture is saved as it came out, with the passes in ADetailer's infotext keys. The rules are src/detail-form.js.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const D = window.BloomDetailForm, Form = window.BloomGenForm;
  const comfy = window.kajiba.comfy;
  const STORE = 'bloom-detailer';

  // The boxes of the pass shown, by the pass's field.
  const BOXES = {
    model: 'gen-ad-model', words: 'gen-ad-words', confidence: 'gen-ad-confidence', prompt: 'gen-ad-prompt', denoise: 'gen-ad-denoise',
    padding: 'gen-ad-padding', negative: 'gen-ad-negative', blur: 'gen-ad-blur', grow: 'gen-ad-grow', top: 'gen-ad-top', order: 'gen-ad-order',
    size: 'gen-ad-size', steps: 'gen-ad-steps', cfg: 'gen-ad-cfg', sampler: 'gen-ad-sampler', checkpoint: 'gen-ad-checkpoint',
  };

  let settings;
  try { settings = D.clean(JSON.parse(localStorage.getItem(STORE))); } catch { settings = D.defaults(); }
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* full: kept for this time */ } };
  const shownPass = () => settings.passes[settings.at];

  // --- The group ------------------------------------------------------------------------------------------------------------

  const lists = () => (window.BloomGenerate && window.BloomGenerate.lists()) || null;

  // A list's options: names shown without folder and extension, Same ('') first where it has one, and a chosen name ComfyUI has
  // not got, marked, so that what is chosen is what shows.
  function fill(select, names, value, same) {
    select.textContent = '';
    if (same) select.append(new Option('Same', ''));
    const all = names ? names.slice() : [];
    if (value && !all.includes(value)) select.append(new Option(Form.fileName(value, !!names), value));
    for (const n of all) select.append(new Option(Form.fileName(n, false), n));
    select.value = value || '';
  }

  function render() {
    const got = lists(), p = shownPass();
    // The first SAM 3 model ComfyUI has, for a pass with none chosen.
    if (!p.model && got && got.detect && got.detect.length) { p.model = got.detect[0]; keep(); }
    const row = $('gen-ad-passes');
    const had = row.contains(document.activeElement) ? [...row.children].indexOf(document.activeElement) : -1;
    row.textContent = '';
    settings.passes.forEach((q, i) => {
      const b = document.createElement('button');
      b.textContent = D.label(q, i);
      b.title = 'Pass ' + (i + 1) + (q.on ? '' : ', off') + ': ' + (q.words.trim() || 'no words yet') + '. Click to show its settings';
      b.setAttribute('aria-pressed', String(i === settings.at));
      b.classList.toggle('off', !q.on);
      b.addEventListener('click', () => { settings.at = i; keep(); unmark(); render(); });
      row.append(b);
    });
    if (had >= 0 && row.children[had]) row.children[had].focus();
    fill($('gen-ad-model'), got && got.detect, p.model, false);
    fill($('gen-ad-sampler'), got && got.sampler, p.sampler, true);
    fill($('gen-ad-checkpoint'), got && got.model, p.checkpoint, true);
    for (const [key, id] of Object.entries(BOXES)) if ($(id).tagName !== 'SELECT' && $(id).value !== p[key]) $(id).value = p[key];
    $('gen-ad-order').value = p.order;
    $('gen-ad-on').checked = settings.on;
    $('gen-ad-pass-on').checked = p.on;
    const on = settings.passes.filter((q) => q.on);
    $('gen-ad-out').textContent = settings.on ? (on.length ? on.map((q) => D.label(q, 0).replace(/^1 · /, '')).join(', ') : 'no pass on') : '';
    // The boxes are greyed out while the tick is not in, as Hires fix's (John, 2026-12-10, UX review L11).
    // More only shows other boxes, so it works with the Detailer off, as Hires fix's More does.
    for (const el of $('gen-detail').querySelectorAll('input, select, textarea, button')) if (el.id !== 'gen-ad-more') el.disabled = !settings.on;
    if (settings.on) {
      $('gen-ad-add').disabled = settings.passes.length >= D.MAX_PASSES;
      $('gen-ad-remove').disabled = settings.passes.length <= 1;
    }
  }

  // A box written: the pass shown takes it (as text), and the pass buttons say it.
  for (const [key, id] of Object.entries(BOXES)) {
    $(id).addEventListener($(id).tagName === 'SELECT' ? 'change' : 'input', () => {
      shownPass()[key] = $(id).value;
      keep();
      if (key === 'words') render();
    });
  }
  $('gen-ad-on').addEventListener('change', () => { settings.on = $('gen-ad-on').checked; keep(); unmark(); render(); });
  $('gen-ad-pass-on').addEventListener('change', () => { shownPass().on = $('gen-ad-pass-on').checked; keep(); render(); });
  $('gen-ad-add').addEventListener('click', () => {
    if (settings.passes.length >= D.MAX_PASSES) return;
    settings.passes.push(D.pass('', true));
    settings.at = settings.passes.length - 1;
    keep();
    unmark();
    render();
    $('gen-ad-words').focus();
  });
  $('gen-ad-remove').addEventListener('click', () => {
    if (settings.passes.length <= 1) return;
    settings.passes.splice(settings.at, 1);
    settings.at = Math.min(settings.at, settings.passes.length - 1);
    keep();
    unmark();
    render();
    $('gen-ad-remove').focus();
  });

  // More shows the pass's other boxes in place of the first ones, so that the group is no taller than Hires fix's (John, 2026-12-11:
  // "Delad grupp").
  function showMore(more) {
    $('gen-ad-more').setAttribute('aria-pressed', String(more));
    $('gen-ad-basic').hidden = more;
    $('gen-ad-extra').hidden = !more;
  }
  $('gen-ad-more').addEventListener('click', () => showMore($('gen-ad-more').getAttribute('aria-pressed') !== 'true'));

  // The box an error is about, as Create's: a red line under it and the focus, with the pass shown and its folds open.
  let invalid = null;
  function unmark() {
    if (invalid) invalid.removeAttribute('aria-invalid');
    invalid = null;
  }
  function mark(field, at) {
    unmark();
    if (at !== undefined && at !== settings.at) { settings.at = at; keep(); render(); }
    if (window.BloomGenerate) window.BloomGenerate.showTab('detail');
    const box = $(BOXES[field]) || $('gen-ad-pass-on');
    showMore($('gen-ad-extra').contains(box));
    for (let fold = box.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
    invalid = box;
    box.setAttribute('aria-invalid', 'true');
    box.addEventListener('input', () => { if (invalid === box) unmark(); }, { once: true });
    box.focus();
    if (box.select) box.select();
  }

  // The passes Generate runs with, as numbers: { passes }, { error, field, pass } for the first box that is wrong, or null when the
  // Detailer is not ticked.
  function prepare() {
    if (!settings.on) return null;
    const got = lists(), out = [];
    for (const [i, p] of settings.passes.entries()) {
      if (!p.on) continue;
      const c = D.check(p);
      if (c.error) return { error: 'Detailer pass ' + (i + 1) + ': ' + c.error, field: c.field, pass: i };
      if (got && got.detect && !got.detect.includes(p.model)) return { error: 'Detailer pass ' + (i + 1) + ': ComfyUI has not got ' + Form.fileName(p.model, false), field: 'model', pass: i };
      out.push(c.pass);
    }
    if (!out.length) return { error: 'The Detailer is ticked, but none of its passes is On', field: null, pass: settings.at };
    return { passes: out };
  }

  // --- The work on a picture ------------------------------------------------------------------------------------------------

  // The events of the Detailer's jobs, by id, until each ends: they can come before comfy.run has said the id.
  const heard = new Map();
  const ends = (e) => e.type === 'done' || e.type === 'cancelled' || e.type === 'error';
  let running = null; // { cancelled, id, hooks } while a picture is worked on
  comfy.onJob((e) => {
    if (e.kind !== 'detect' && e.kind !== 'detailer') return;
    const h = heard.get(e.id) || { events: [], wake: null };
    heard.set(e.id, h);
    h.events.push(e);
    if (e.type === 'progress' && running && running.hooks.progress) running.hooks.progress(e);
    if (ends(e) && h.wake) { heard.delete(e.id); h.wake(h.events); }
  });

  // A job of the Detailer's, to its end: its results, or cancelled; an error throws.
  async function job(request) {
    const r = running;
    const id = await comfy.run(request);
    r.id = id;
    if (r.cancelled) comfy.cancel(id).catch(() => {});
    const events = await new Promise((resolve) => {
      const h = heard.get(id) || { events: [], wake: null };
      if (h.events.some(ends)) { heard.delete(id); resolve(h.events); } else { h.wake = resolve; heard.set(id, h); }
    });
    r.id = null;
    const end = events[events.length - 1];
    if (end.type === 'error') throw new Error(end.message);
    return { cancelled: end.type === 'cancelled', pictures: events.filter((e) => e.type === 'result').map((e) => e.picture) };
  }

  const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  async function imageOf(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }
  // A picture drawn at w × h, as RGBA bytes.
  async function pixelsOf(url, w, h) {
    const c = canvasOf(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(await imageOf(url), 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  }
  // The box of a canvas at w × h.
  function part(source, box, w, h) {
    const c = canvasOf(w, h), ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, w, h);
    return c;
  }

  // One part made again on `pic` (a canvas at the picture's size): the mask grown, blurred, the part round it with the padding at the
  // model's size, inpainted by the workflow, and put back cut by the blurred mask. Returns false when it was cancelled or the grown
  // mask has nothing.
  async function redo(pic, data, p, base, r) {
    const R = window.BloomRefineForm, W = pic.width, H = pic.height;
    const grown = D.grow(new Uint8ClampedArray(data), W, H, p.grow);
    const bounds = D.measure(grown, W, H);
    if (!bounds) return false;
    const sharp = canvasOf(W, H);
    sharp.getContext('2d').putImageData(new ImageData(grown, W, H), 0, 0);
    const soft = canvasOf(W, H), sctx = soft.getContext('2d', { willReadFrequently: true });
    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, W, H);
    sctx.filter = p.blur > 0 ? 'blur(' + p.blur + 'px)' : 'none';
    sctx.drawImage(sharp, 0, 0);
    sctx.filter = 'none';
    const box = R.area(bounds, p.padding, W, H);
    const v = base.values;
    const pixels = p.size !== null ? p.size * p.size : (Number(v.width) || 1024) * (Number(v.height) || 1024);
    const size = R.fitted(box.width, box.height, pixels, 1);
    const made = R.request(base, {
      kind: 'inpaint', prompt: p.prompt.trim() ? p.prompt : r.prompt, strength: String(p.denoise), count: '1',
      image: part(pic, box, size.width, size.height).toDataURL('image/png'),
      mask: part(soft, box, size.width, size.height).toDataURL('image/png'), width: size.width, height: size.height, maskBlur: p.blur,
    });
    if (made.error) throw new Error(made.error);
    const request = { ...made.request, kind: 'detailer' };
    const values = request.values;
    values.seed = r.seed; // the picture's own, as ADetailer's
    if (p.negative.trim()) values.negative = p.negative;
    if (p.steps !== null && 'steps' in v) values.steps = p.steps;
    if (p.cfg !== null && 'cfg' in v) values.cfg = p.cfg;
    if (p.sampler && 'sampler' in v) values.sampler = p.sampler;
    if (p.checkpoint && 'model' in v) values.model = p.checkpoint;
    const got = await job(request);
    if (got.cancelled || !got.pictures.length) return false;
    // Put back: the made part in its box, cut by the blurred mask (white kept).
    const cut = sctx.getImageData(0, 0, W, H);
    D.greyToAlpha(cut.data);
    const alpha = canvasOf(W, H);
    alpha.getContext('2d').putImageData(cut, 0, 0);
    const piece = canvasOf(W, H), pctx = piece.getContext('2d');
    const img = await imageOf(got.pictures[0]);
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, box.x, box.y, box.width, box.height);
    pctx.globalCompositeOperation = 'destination-in';
    pctx.drawImage(alpha, 0, 0);
    pic.getContext('2d').drawImage(piece, 0, 0);
    return true;
  }

  // A picture Create held (its result event), worked on by the passes and saved. base: Create's request for the parts (as Refine's,
  // without Hires fix). hooks: say(text), show(url), progress(event). Returns { file, picture, error }: what was saved, and why the
  // Detailer stopped early, if it did. The picture is saved whatever happens: with the passes done whole, as far as they came.
  async function run(r, passes, base, hooks) {
    running = { cancelled: false, id: null, hooks };
    const img = await imageOf(r.picture), W = img.naturalWidth, H = img.naturalHeight;
    const pic = canvasOf(W, H);
    pic.getContext('2d').drawImage(img, 0, 0);
    let kept = null; // the picture after the last whole pass that changed it
    const done = [];
    let error = null;
    try {
      for (const [i, p] of passes.entries()) {
        if (running.cancelled) break;
        const name = D.label(p, i).replace(/^\d+ · /, '');
        const head = 'Detailer pass ' + (i + 1) + ' of ' + passes.length;
        hooks.say(head + ': finding ' + name);
        const found = await job({ kind: 'detect', images: { image: pic.toDataURL('image/png') }, values: { detect_model: p.model, detect_words: D.samWords(p.words), detect_threshold: p.confidence } });
        if (found.cancelled) break;
        const masks = [];
        for (const [index, url] of found.pictures.entries()) {
          const data = await pixelsOf(url, W, H);
          const box = D.measure(data, W, H);
          if (box) masks.push({ index, box, data }); // the first is black: nothing found makes no error in ComfyUI
        }
        const chosen = D.choose(masks, p.order, p.top);
        let changed = false, whole = true;
        for (const [k, m] of chosen.entries()) {
          if (running.cancelled) { whole = false; break; }
          hooks.say(head + ': ' + name + ' ' + (k + 1) + ' of ' + chosen.length);
          if (await redo(pic, m.data, p, base, r)) {
            changed = true;
            hooks.show(pic.toDataURL('image/png'));
          } else if (running.cancelled) whole = false;
        }
        if (!whole) break;
        done.push(p);
        if (changed) {
          kept = kept || canvasOf(W, H);
          const kctx = kept.getContext('2d');
          kctx.clearRect(0, 0, W, H);
          kctx.drawImage(pic, 0, 0);
        }
      }
    } catch (err) {
      error = String(err && err.message);
    }
    const cancelled = running.cancelled;
    running = null;
    const picture = kept ? kept.toDataURL('image/png') : null;
    const file = await comfy.keep(r.held, picture, kept ? D.record(done) : []);
    return { file, picture: picture || r.picture, error, cancelled };
  }

  // A held picture saved as it came, without the Detailer (Cancel before its turn).
  const keepAsMade = async (r) => ({ file: await comfy.keep(r.held, null, []), picture: r.picture, error: null, cancelled: true });

  function cancel() {
    if (!running || running.cancelled) return;
    running.cancelled = true;
    if (running.id !== null) comfy.cancel(running.id).catch(() => {});
  }

  // PNG Info's Detailer (src/png-info.js): off, or on with the picture's passes (as text, the rest of each pass Bloom's defaults).
  function take(d) {
    settings = d.on ? D.clean({ on: true, at: 0, passes: d.passes }) : { ...settings, on: false };
    keep();
    unmark();
    render();
  }

  window.BloomDetailer = { render, prepare, mark, unmark, run, keepAsMade, cancel, take };
  if (window.BloomGenerate) window.BloomGenerate.onChange(() => { if (lists() !== render.lists) { render.lists = lists(); render(); } });
  render();
})();

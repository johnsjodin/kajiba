// Edit's Refine and inpaint (Kajiba's docs/bloom-generate.md, varv 4 and etapp 2): ComfyUI makes the picture again with Create's
// workflow, model, LoRAs and sampling (John, 2026-12-09: "Ja, samma"). Without a mask it refines all of the picture (Forge's
// img2img); with a selection, or a visible layer called Mask, it inpaints that part. A result is a layer as soon as it is made
// (John, 2026-12-13), and until it is kept or the picture is changed, the next run is a new attempt: it starts from the original
// again and its result takes the same layer (`attempt` below). The rules are src/refine-form.js; Edit's side is ImageEditor.refine in
// src/app.js, Create's is BloomGenerate in src/generate.js.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const ed = window.ImageEditor, Gen = window.BloomGenerate, R = window.BloomRefineForm, Form = window.BloomGenForm;
  if (!$('grp-refine') || !comfy || !ed || !ed.refine || !Gen || !R || !Form) return;
  const Ed = ed.refine;
  const PICTURES = $('ref-pictures').title;
  const SUMMARY = $('grp-refine').querySelector('summary').title;

  const STORE = 'bloom-refine';
  const MAX_THUMBS = 12;
  const BOXES = { 'ref-from': 'from', 'ref-strength': 'strength', 'ref-start': 'start', 'ref-area': 'area', 'ref-pad': 'padding', 'ref-soft': 'soft', 'ref-scale': 'scale', 'ref-count': 'count' };

  let job = null;          // the job running: { id, runs, started, seen, cancelling, place }
  let lastDone = 0;        // the highest job id that has ended: a late event of an ended job is let go
  const results = [];      // the results, newest last: { file, key, seed, picture (ComfyUI's, a data URL), place (the job's: where it goes) }
  // What the runs since the last Keep, or the last change to the picture, are attempts at: { base: the picture they start from (Ed's
  // standing) with its document, rings: the selection they had, spots: whether they were of spots, kept }, and once a result is a
  // layer { layer: its id, result: the picture with it, key: the result in it }.
  let attempt = null;
  let placing = false;     // a result is being made a layer: the change is Refine's own
  let waiting = null;      // a result that came while a stroke or a change only shown was under way: a layer once that has ended

  // The Model box's choice, as its value ('' is Same as Create): kept here, since the box has no choices until ComfyUI's lists come.
  let model = '';

  // What the boxes held, kept for the next time.
  try {
    const kept = JSON.parse(localStorage.getItem(STORE)) || {};
    for (const [id, key] of Object.entries(BOXES)) if (typeof kept[key] === 'string') $(id).value = kept[key];
    if (typeof kept.softOn === 'boolean') $('ref-soft-on').checked = kept.softOn;
    if (R.choiceOf(kept.model)) model = kept.model;
  } catch { /* none kept */ }
  for (const id of Object.keys(BOXES)) window.NumberBox.check($(id));
  function remember() {
    const kept = { softOn: $('ref-soft-on').checked, model };
    for (const [id, key] of Object.entries(BOXES)) kept[key] = $(id).value;
    try { localStorage.setItem(STORE, JSON.stringify(kept)); } catch { /* full or off */ }
  }

  // --- The Model box: Same as Create, or a model with its workflow (John, 2026-12-10) ------------------------------------------

  let lists = {};     // ComfyUI's lists for every workflow: Create's last answer when ComfyUI is ready, asked again when the group opens
  let listed = '';    // the choices the box holds, so that it is built again only when they change
  function fillModels() {
    const box = $('ref-model'), groups = R.modelChoices(Gen.workflows(), lists, R.choiceOf(model));
    const key = JSON.stringify(groups);
    if (key !== listed) {
      listed = key;
      box.textContent = '';
      box.append(new Option('Same as Create', ''));
      for (const g of groups) {
        const group = document.createElement('optgroup');
        group.label = g.workflow;
        for (const name of g.models) group.append(new Option(Form.stem(name), R.choiceValue(g.workflow, name)));
        box.append(group);
      }
    }
    box.value = model;
    // Its workflow is gone (or the workflows are not read yet: then it is kept, and the box shows Same as Create until they are).
    if (box.value !== model && Gen.workflows().length) model = '';
    box.title = box.value ? Form.stem(R.choiceOf(box.value).model) : '';
  }
  // A model put in a folder since shows when the group is opened (fresh). As Bloom opens, Create has just asked ComfyUI: that answer
  // is read, and ComfyUI is not asked again.
  let asking = null;
  function readLists(fresh) {
    if (asking) return asking;
    asking = Gen.allLists(fresh).then((got) => { lists = got; fillModels(); }).catch(() => {}).finally(() => { asking = null; });
    return asking;
  }
  $('ref-model').addEventListener('change', () => {
    model = $('ref-model').value;
    fillModels();
    remember();
    render();
  });
  $('grp-refine').addEventListener('toggle', () => { if ($('grp-refine').open) readLists(true); });
  let wasReady = false, hadWorkflows = null;
  Gen.onChange(() => {
    // ComfyUI's lists, asked when it becomes ready and when the workflows are read again (Load workflow), not at each change.
    const isReady = Gen.ready(), all = Gen.workflows();
    if ((isReady && !wasReady) || (isReady && all !== hadWorkflows)) readLists();
    else if (all !== hadWorkflows) fillModels();
    wasReady = isReady;
    hadWorkflows = all;
  });
  fillModels();
  // The model and workflow chosen in the box, or null for Same as Create.
  const chosen = () => R.choiceOf($('ref-model').value);
  $('grp-refine').addEventListener('change', remember);
  $('grp-refine').addEventListener('input', () => { unmark(); remember(); });

  const say = (text, error) => Ed.say(text, error);
  const isMaskLayer = Ed.isMask;

  // The layer a result goes over: the active one, or under the Mask layer when that is active (the mask stays on top).
  function aboveFor(doc) {
    const at = doc.layers.findIndex((l) => l.id === doc.active);
    if (!isMaskLayer(doc.layers[at])) return doc.active;
    const below = doc.layers.slice(0, at).reverse().find((l) => !isMaskLayer(l));
    return below ? below.id : doc.active;
  }

  const Spots = window.BloomSpots || null;
  const spotCount = () => (Spots ? Spots.count() : 0);
  const ringsNow = () => (ed.state.sel ? ed.state.sel.rings : null);

  // Whether the attempt's result is in its layer with the picture otherwise untouched: a click on a thumbnail swaps it.
  const inPlace = () => !!attempt && !attempt.kept && !!attempt.result && !!ed.state.doc && R.same(Ed.standing(), attempt.result, attempt.layer);
  // Whether the picture is still, or again (Undo), the one the attempt starts from, without its layer.
  const atBase = () => !!attempt && !attempt.kept && !!ed.state.doc && R.same(Ed.standing(), attempt.base);

  // The document the next run starts from when it is a new attempt, the one before the result became a layer; null when it starts from
  // the picture as it is. Another mask (a selection, spots), or another layer with From on Active layer, is another thing to make, so
  // it builds on the result.
  function original() {
    if (!inPlace() || !Ed.free() || ringsNow() !== attempt.rings || !!spotCount() !== attempt.spots) return null;
    const active = ed.state.doc.active, base = attempt.base.doc;
    if ($('ref-from').value === 'active' && active !== attempt.layer && active !== base.active) return null;
    return base;
  }

  // What the button does now: { kind, mask, doc, again } or null with no picture; doc is what goes in, again whether it is a new
  // attempt. Spots (src/spots.js) come first: there is no selection with them.
  function now() {
    const from = original(), doc = from || ed.state.doc;
    if (!doc) return null;
    const count = spotCount();
    if (count) return { kind: 'spots', mask: null, count, doc, again: !!from };
    const mask = Ed.mask(doc);
    return { kind: mask ? 'inpaint' : 'refine', mask, doc, again: !!from };
  }

  // A run begins: one more attempt at the same original, or the first at the picture as it is.
  function begin(again) {
    if (!again) attempt = { base: { ...Ed.standing(), doc: ed.state.doc }, rings: ringsNow(), spots: !!spotCount(), kept: false, layer: null, result: null, key: null };
    waiting = null;
    return attempt;
  }

  // Why nothing can run now, or null.
  function blocked() {
    // Greyed with the reason while Upscale runs, as Upscale is while Refine runs (UX review 2026-12-10, L2).
    if (window.BloomUpscale && window.BloomUpscale.busy()) return 'Upscale is running: wait for it, or cancel it in the Image menu';
    const own = chosen();
    const why = own ? Gen.blockedWith(own.workflow) : Gen.blocked();
    if (why) return own ? why.replace('There is no workflow to run', 'There is no workflow called ' + own.workflow) : why.replace('There is no workflow to run', 'There is no workflow in Create');
    if (!Gen.ready()) return 'ComfyUI is not ready: see the header';
    const w = workflowOf(own);
    if (w && w.refine) return w.refine;
    return Spots && Spots.count() ? Spots.blocked() : null;
  }
  // The workflow it is made from: the one chosen with the model, or Create's.
  const workflowOf = (own) => (own ? Gen.workflows().find((d) => d.name === own.workflow) : Gen.workflow()) || null;

  function render() {
    const at = now(), run = $('ref-run');
    const why = at ? blocked() : null;
    // A few words at the end of the group's heading, seen also when the group is closed, and the rest in their hover text: the group
    // and another open fit without scrolling (2026-12-10).
    // What is made again; the button says whether it is Refine or Inpaint.
    const note = !at ? ['', '']
      : at.kind === 'spots' ? ['Spots', 'Inpaint: each spot is made again with its line (an empty line takes the Prompt below), one after another. Click a spot\'s badge and press Delete, or make a selection, to do without them']
      : at.kind === 'inpaint' && at.mask.from === 'selection' ? ['Selection', 'Inpaint: only the selection is made again; the rest stays as it is. Deselect to refine all of the picture']
      : at.kind === 'inpaint' && at.again ? [at.mask.name, 'Inpaint: only what is painted on ' + at.mask.name + ' is made again. Keep the result to refine all of the picture']
      : at.kind === 'inpaint' ? [at.mask.name, 'Inpaint: only what is painted on ' + at.mask.name + ' is made again. Hide that layer to refine all of the picture']
      : $('ref-from').value === 'active' ? ['Layer', 'Refine: all of the active layer is made again. Select a part, or paint it on a Mask layer, to inpaint only that']
      : ['Picture', 'Refine: all of the picture is made again. Select a part, or paint it on a Mask layer, to inpaint only that'];
    $('ref-what').textContent = note[0];
    $('ref-what').title = note[1];
    // Inpaint's boxes stay where they are, greyed out without a mask: coming and going, they moved what was under the pointer
    // (UX review 2026-12-09-2, M3).
    // Spots are always made as a part round each (Area does not choose), with Padding round it.
    const spotted = !!at && at.kind === 'spots', inpaint = !!at && at.kind === 'inpaint';
    for (const id of ['ref-start', 'ref-soft-on']) $(id).disabled = !inpaint && !spotted;
    $('ref-area').disabled = !inpaint;
    $('ref-pad').disabled = !spotted && (!inpaint || $('ref-area').value !== 'part');
    $('ref-soft').disabled = (!inpaint && !spotted) || !$('ref-soft-on').checked;
    $('ref-inpaint').title = inpaint || spotted ? '' : 'For Inpaint: select a part, or paint it on a Mask layer';
    const label = spotted ? BloomSpotForm.name(at.count) : at && at.kind === 'inpaint' ? 'Inpaint' : 'Refine';
    // "again" says that it starts from the original, not from the result: seen on the button, not only in its hover text (UX review
    // 2026-12-13-5, M3).
    run.textContent = job ? (job.cancelling ? 'Cancelling' : 'Cancel') : label + (at && at.again ? ' again' : '');
    run.className = job ? 'stops ic-text ic-stop' : 'primary ic-text ic-sparkle';
    run.disabled = job ? !!job.cancelling : !at || !!why;
    run.title = job ? 'Stop (Escape). The pictures made so far are kept' : !at ? 'Open a picture first' : why || label + ' with ComfyUI (Ctrl+Enter). The result becomes a layer';
    // Hidden while it runs, keeping its room, so that the button keeps its width (UX review 2026-12-09-2, M4).
    $('ref-count').closest('label').style.visibility = job ? 'hidden' : '';
    // Which workflow it takes is said in the hover text of the group's heading and of the button (not a line of its own: the group
    // and another fit without scrolling).
    const own = chosen(), w = workflowOf(own);
    const refs = w && window.BloomPictures ? window.BloomPictures.sentWith(w.name).length : 0;
    const uses = (own ? 'Model ' + Form.stem(own.model) + ', with the LoRAs, negative and sampling of ' + own.workflow + ' as Create last had them'
      : w ? 'Model, LoRAs, negative and sampling as in Create: ' + w.name : 'No workflow is chosen in Create')
      + (refs ? '; with the References of From pictures, image 1' + (refs > 1 ? ' to image ' + refs : '') + ', which the prompt and the spots\' lines can name' : '');
    $('grp-refine').querySelector('summary').title = SUMMARY + '. ' + uses;
    const there = window.BloomPictures ? window.BloomPictures.count('references') : 0;
    $('ref-pictures').dataset.count = refs || '';
    $('ref-pictures').title = PICTURES + (refs ? '. Now ' + (refs > 1 ? 'image 1 to image ' + refs + ' go' : 'image 1 goes') + ' with Refine and Inpaint'
      : there && w ? '. ' + (there > 1 ? 'Those there now do' : 'The one there now does') + ' not go: ' + w.name + ' takes none' : '');
    if (!job && at && !why) run.title += (at.again ? '. It starts from the original again, and the new result takes the place of the one in the layer; Keep goes on from that one instead' : '') + '. ' + uses;
    renderResults();
  }
  Gen.onChange(render);
  if (Spots) Spots.onChange(render);
  if (window.BloomPictures) window.BloomPictures.onChange(render);
  for (const id of ['ref-from', 'ref-area', 'ref-soft-on']) $(id).addEventListener('change', render);

  // The box an error is about: marked until it is typed in, with the focus.
  let invalid = null;
  function unmark() {
    if (invalid) invalid.removeAttribute('aria-invalid');
    invalid = null;
  }
  function markBox(field) {
    const box = $({ strength: 'ref-strength', count: 'ref-count', soft: 'ref-soft', padding: 'ref-pad', scale: 'ref-scale' }[field]);
    if (!box) return;
    invalid = box;
    box.setAttribute('aria-invalid', 'true');
    box.focus();
    if (box.select) box.select();
  }
  function fail(text, field) {
    unmark();
    markBox(field);
    say(text, true);
  }

  const canvasOf = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  // A part of `source` (box) drawn at w × h.
  function part(source, box, w, h) {
    const c = canvasOf(w, h), ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, w, h);
    return c;
  }

  async function run() {
    if (job) return cancel();
    if (!ed.state.doc) return;
    if (Ed.busy()) return say('Finish what is under way in Edit first', true);
    const why = blocked();
    if (why) return say(why, true);
    Ed.settle(); // a change only shown is part of what is made again
    const at = now();
    const own = chosen();
    const gen = generateRequest();
    if (gen.error) return say((own ? 'Create\'s settings for ' + own.workflow : 'Create\'s settings') + ': ' + gen.error, true);
    if (at.kind === 'spots') return runSpots(gen.request, at);
    const doc = at.doc, W = doc.width, H = doc.height;
    const picture = Ed.picture($('ref-from').value, doc);
    if (!picture) return fail('The active layer is the Mask layer: make the picture\'s layer active, or take From What shows', null);
    const scale = R.number('scale', $('ref-scale').value);
    if (scale.error) return fail(scale.error, 'scale');

    // The part made: all of it, or with Masked part the mask's bounds and the padding round them.
    let box = { x: 0, y: 0, width: W, height: H }, maskCanvas = null;
    if (at.kind === 'inpaint') {
      maskCanvas = canvasOf(W, H);
      maskCanvas.getContext('2d').drawImage(at.mask.canvas, 0, 0);
      const bounds = R.bounds(maskCanvas.getContext('2d').getImageData(0, 0, W, H).data, W, H);
      if (!bounds) return fail(at.mask.from === 'selection' ? 'The selection is empty' : 'Nothing is painted on ' + at.mask.name + ': paint what should be made again, or hide the layer to refine all of the picture', null);
      if ($('ref-area').value === 'part') {
        const pad = R.number('padding', $('ref-pad').value);
        if (pad.error) return fail(pad.error, 'padding');
        box = R.area(bounds, pad.value, W, H);
      }
    }
    const v = gen.request.values;
    const size = at.kind === 'inpaint' && $('ref-area').value === 'part'
      ? R.fitted(box.width, box.height, (v.width || 1024) * (v.height || 1024), scale.value)
      : R.scaled(box.width, box.height, scale.value);

    // What goes to ComfyUI: the part at its size, what is under the mask as Start from says, and the mask as grey (white is redone).
    const image = part(picture, box, size.width, size.height);
    let mask = null;
    if (maskCanvas) {
      const m = part(maskCanvas, box, size.width, size.height);
      const mctx = m.getContext('2d'), ictx = image.getContext('2d');
      const mp = mctx.getImageData(0, 0, size.width, size.height), ip = ictx.getImageData(0, 0, size.width, size.height);
      R.startFrom(ip.data, mp.data, size.width, size.height, $('ref-start').value);
      ictx.putImageData(ip, 0, 0);
      window.Mask.toImage(mp.data.slice(), false, mp.data);
      mctx.putImageData(mp, 0, 0);
      mask = m.toDataURL('image/png');
    }
    const made = R.request(gen.request, {
      kind: at.kind, prompt: $('ref-prompt').value, strength: $('ref-strength').value, count: $('ref-count').value,
      image: image.toDataURL('image/png'), mask, width: size.width, height: size.height,
      maskBlur: at.kind === 'inpaint' ? at.mask.feather : undefined, softOn: $('ref-soft-on').checked, soft: $('ref-soft').value,
    });
    if (made.error) return fail(made.error, made.field);
    unmark();
    say('');
    // Where each result goes: the part's place, cut to the mask (inpaint) or to the picture's own shape (refine).
    const place = {
      W, H, box, above: aboveFor(doc), cut: maskCanvas || picture, name: at.kind === 'inpaint' ? 'Inpainted' : 'Refined',
      fromMaskLayer: at.kind === 'inpaint' && at.mask.from === 'layer', serial: Ed.serial(), attempt: begin(at.again), run: { picked: false },
    };
    const mine = (job = { id: null, runs: made.request.count, started: Date.now(), seen: null, place });
    $('ref-progress').textContent = 'Starting';
    renderRun();
    try {
      mine.id = await comfy.run(made.request);
      if (mine.cancelling) await comfy.cancel(mine.id);
    } catch (err) {
      if (job === mine) job = null;
      say(String(err && err.message), true);
      renderRun();
    }
  }
  // A button clicked with the mouse gives the focus back, so that Enter is Keep once the result is there, and not one more run (UX
  // review 2026-12-13-5, M1). One pressed from the keyboard keeps it.
  const letGo = (ev) => { if (ev.detail) ev.currentTarget.blur(); };
  $('ref-run').addEventListener('click', (ev) => {
    letGo(ev);
    if (ev.detail <= 1) run(); // the second click of a double click would cancel what the first began
  });

  // Spots (src/spots.js): each made again with its line, Count versions, each a result as the whole picture with the spots changed.
  // Not saved in output (Edit's parts are not, main/runner.js). The spots stay for the next attempt, and go when the result is kept or
  // the picture is changed.
  let spotted = 0;
  async function runSpots(base, at) {
    const boxes = { strength: 'ref-strength', padding: 'ref-pad', count: 'ref-count' };
    const got = {};
    for (const [field, id] of Object.entries(boxes)) {
      const n = R.number(field, $(id).value);
      if (n.error) return fail(n.error, field);
      got[field] = n.value;
    }
    if ($('ref-soft-on').checked) {
      const soft = R.number('soft', $('ref-soft').value);
      if (soft.error) return fail(soft.error, 'soft');
    }
    unmark();
    say('');
    const doc = at.doc, W = doc.width, H = doc.height;
    const place = { W, H, box: { x: 0, y: 0, width: W, height: H }, above: aboveFor(doc), name: 'Spots', fromMaskLayer: false, serial: Ed.serial(), attempt: begin(at.again), run: { picked: false } };
    const mine = (job = { id: null, runs: got.count, started: Date.now(), seen: null, place, spots: true, made: 0 });
    $('ref-progress').textContent = 'Starting';
    renderRun();
    let cancelled = false;
    try {
      cancelled = await Spots.run(base, {
        prompt: $('ref-prompt').value, strength: $('ref-strength').value, padding: got.padding, start: $('ref-start').value,
        softOn: $('ref-soft-on').checked, soft: $('ref-soft').value, count: got.count, from: $('ref-from').value, doc,
      }, {
        say: (text) => { if (!mine.cancelling) $('ref-progress').textContent = text; },
        progress: (e) => {
          $('ref-progress-bar').style.setProperty('--done', (e.value / e.max) * 100 + '%');
          mine.seen = Form.heardStep(mine.seen, e, Date.now());
          renderTime();
        },
        result: (r) => {
          mine.made++;
          mine.laid = addResult({ file: null, key: 'spots-' + ++spotted, seed: r.seed, picture: r.picture, place: { ...place, cut: r.cut } });
        },
      });
      ended(mine, cancelled);
    } catch (err) {
      say(String(err && err.message), true);
    }
    if (job === mine) job = null;
    renderRun();
  }

  // Why a result stayed in the row.
  const gone = (r) => (r.place.run.picked ? 'The one you chose stays in the layer: click a result to have that one in it'
    : (r.place.attempt === attempt && attempt.kept ? 'You kept the one before' : 'The picture has changed since the run began') + ': click a result to make it a layer');
  // How a run ended, in the status line (UX review 2026-12-09-2, L), once its last result has its place.
  async function ended(mine, cancelled) {
    const made = mine.made ? mine.made + (mine.made === 1 ? ' result' : ' results') : 'no result';
    const where = await mine.laid;
    if (job) return; // another has begun
    const start = cancelled ? 'Cancelled: ' + made : mine.place.name + ': ' + made;
    const one = mine.made === 1 ? 'which' : 'the last of which';
    if (where === 'layer') say(start + (mine.made === 1 ? ', in the layer ' : ', the last one in the layer ') + mine.place.name + '. The next run starts from the original again; Keep goes on from this');
    else if (where === 'waits') say(start + ', ' + one + ' waits until what is under way in Edit is done');
    else if (where === 'row') say(start + ' under the picture. ' + gone(mine));
    else if (where === 'misfit') say(start + '. ' + misfit(mine));
    else if (!mine.made) say(start);
  }

  async function cancel() {
    if (!job || job.cancelling) return;
    job.cancelling = true;
    renderRun();
    if (job.spots) Spots.cancel();
    else if (job.id !== null) await comfy.cancel(job.id);
  }

  // The progress over the picture's foot, as Create's, with its timer.
  let ticking = null;
  function renderRun() {
    $('ref-progress-box').hidden = !job;
    if (!job) $('ref-progress-bar').style.setProperty('--done', '0%');
    if (job && !ticking) ticking = setInterval(renderTime, 1000);
    if (!job && ticking) { clearInterval(ticking); ticking = null; }
    renderTime();
    render();
  }
  function renderTime() {
    $('ref-progress-time').textContent = job ? Form.timeLine(Date.now() - job.started, Form.timeLeft(job.seen, Date.now())) : '';
  }

  // A result as the layer it would be: the picture ComfyUI made, put back in its part at the picture's size, cut to the mask or
  // to the shape of what went in.
  function layerOf(picture, place) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = canvasOf(place.W, place.H), ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, place.box.x, place.box.y, place.box.width, place.box.height);
        ctx.globalCompositeOperation = 'destination-in';
        ctx.drawImage(place.cut, 0, 0);
        resolve(c);
      };
      img.onerror = () => reject(new Error('The result could not be read'));
      img.src = picture;
    });
  }

  comfy.onJob(async (e) => {
    if (e.kind !== 'refine' && e.kind !== 'inpaint') return;
    if (!job || job.spots || e.id <= lastDone || (job.id !== null && e.id !== job.id)) return;
    const mine = job;
    const text = Form.progress(e, mine.runs);
    if (text && !mine.cancelling) $('ref-progress').textContent = text;
    if (e.type === 'progress') {
      $('ref-progress-bar').style.setProperty('--done', (e.value / e.max) * 100 + '%');
      mine.seen = Form.heardStep(mine.seen, e, Date.now());
      renderTime();
    }
    if (e.type === 'result') {
      mine.made = (mine.made || 0) + 1;
      mine.laid = addResult({ file: e.file, key: e.file, seed: e.seed, picture: e.picture, place: mine.place });
    }
    if (e.type === 'done' || e.type === 'cancelled' || e.type === 'error') {
      lastDone = Math.max(lastDone, e.id);
      if (job === mine) job = null;
      if (e.type === 'error') say(e.message, true);
      else ended(mine, e.type === 'cancelled');
      renderRun();
    }
  });

  let numbered = 0; // a result's number, which tells two with the same seed apart
  function addResult(r) {
    r.number = ++numbered;
    results.push(r);
    if (results.length > MAX_THUMBS) results.shift();
    renderResults();
    return lay(r, false);
  }

  // Why a result cannot be a layer of the picture there is, or null.
  function misfit(r) {
    const doc = ed.state.doc;
    if (!doc || r.place.serial !== Ed.serial()) return 'This was made from another picture, so it cannot be put on this one';
    if (doc.width !== r.place.W || doc.height !== r.place.H) return 'The picture has changed size since this was made, so it cannot be put on it';
    return null;
  }

  // A result in its layer: in the attempt's, in place of the one there, or in a new one. One that just came (not asked for with a
  // click) is put there only when the picture has not gone on without it: never over something painted meanwhile, nor over a result
  // kept. Returns 'layer', 'waits' (a stroke or a change only shown is under way), 'row' (only in the row), 'misfit' (the same, and it
  // cannot be otherwise), or null (another was asked for meanwhile, or it could not be done: the status line says why). Only the layer
  // is a canvas of the picture's size (twelve of them at 4096 × 4096 would be 800 MB); the thumbnails keep ComfyUI's picture.
  let asked = 0;
  // Nothing under way, and no name half typed in the Layer name box, which the new layer would be given.
  const mayLay = () => Ed.free() && document.activeElement !== $('layer-name');
  async function lay(r, clicked) {
    // A thumbnail clicked while the run goes on is the one wanted: what comes after it stays in the row (UX review 2026-12-13-5, L2).
    if (!clicked && r.place.run.picked) return 'row';
    const ask = ++asked;
    waiting = null;
    let canvas = null;
    try {
      if (!misfit(r)) canvas = await layerOf(r.picture, r.place);
    } catch (err) {
      say(String(err.message), true);
      return null;
    }
    if (ask !== asked) return !clicked && r.place.run.picked ? 'row' : null;
    const why = misfit(r);
    if (why) {
      if (clicked) say(why, true);
      return clicked ? null : 'misfit';
    }
    if (!clicked && r.place.attempt !== attempt) return 'row';
    if (!clicked && !mayLay()) {
      waiting = r;
      return 'waits';
    }
    if (!Ed.settle()) {
      say('Finish what is under way in Edit first', true);
      return null;
    }
    const swap = inPlace();
    if (!swap && !atBase()) {
      if (!clicked) return 'row';
      begin(false);
    }
    const a = attempt, hides = !swap && r.place.fromMaskLayer;
    // Put back with a click: the next attempt has the mask there is now.
    if (clicked && !swap) Object.assign(a, { rings: ringsNow(), spots: !!spotCount() });
    placing = true;
    try {
      if (swap) Ed.swap(a.layer, canvas, r.place.name);
      else a.layer = Ed.add(canvas, r.place.name, r.place.above, hides);
      a.result = Ed.standing();
      a.key = r.key;
      a.hid = hides || (swap && a.hid);
    } finally {
      placing = false;
    }
    changed();
    return 'layer';
  }

  // A thumbnail clicked.
  async function pick(r) {
    if (job) job.place.run.picked = true;
    if (isIn(r)) return;
    if (await lay(r, true) === 'layer') say('The layer ' + r.place.name + ' has result ' + r.number + ', seed ' + r.seed + (original() ? '. The next run starts from the original again; Keep goes on from this' : ''));
  }
  const isIn = (r) => inPlace() && attempt.key === r.key;

  // The result is settled for: the next run starts from the picture as it shows, and the spots are done with (docs/bloom-spots.md).
  function keep() {
    if (!original()) return;
    // What is kept is what shows: not hidden, nor left out by Compare (UX review 2026-12-13-5, M6).
    Ed.settle();
    placing = true;
    try {
      Ed.reveal(attempt.layer);
    } finally {
      placing = false;
    }
    const name = ed.state.doc.layers.find((l) => l.id === attempt.layer).name, hid = attempt.hid;
    attempt.kept = true;
    if (attempt.spots) Spots.clear();
    say('Kept the layer ' + name + ': the next run starts from what shows' + (hid ? '. The Mask layer is hidden; tick it to inpaint with it again' : ''));
    render();
  }

  // After anything changes in Edit: a result that waited gets its layer, and the spots go once the picture has gone on from their
  // result. Not within the change itself, which may have more to do.
  function changed() {
    if (placing) return;
    if (waiting && mayLay()) {
      const r = waiting;
      waiting = null;
      setTimeout(async () => {
        const where = await lay(r, false);
        if (where === 'layer') say('The result that waited is the layer ' + r.place.name + '. The next run starts from the original again; Keep goes on from this');
        else if (where === 'row') say('The result that waited is under the picture. ' + gone(r));
      });
    }
    // Once for each attempt: spots set out later are for the next one.
    if (attempt && attempt.spots && attempt.result && !attempt.kept && !attempt.cleared && spotCount() && !Ed.busy() && !inPlace() && !atBase()) {
      attempt.cleared = true;
      Spots.clear('The spots are gone: the picture has gone on from their result');
    }
    render();
  }
  Ed.onChange(changed);
  // A view moved with the pointer is no change in Edit, and neither is the Layer name box left, but a result that came meanwhile waits
  // for both.
  for (const type of ['pointerup', 'focusout']) window.addEventListener(type, () => { if (waiting) setTimeout(changed); });

  let begun = false;
  function renderResults() {
    // There from the start of the first run, not from its result: the row takes 72 px of the view, and the picture, which follows the
    // view's size, changed zoom just as the result came to be compared with it (2026-12-09-2). It stays when that run is cancelled
    // with nothing made, or the zoom would change once more (UX review 2026-12-13, L9).
    begun = begun || !!job;
    $('ref-results').hidden = !begun;
    $('ref-keep').disabled = !original();
    const key = inPlace() ? attempt.key : null;
    const within = results.find((r) => r.key === key) || null;
    // Spots' results are not saved (Export saves the picture).
    $('ref-saved').hidden = !within || !within.file;
    if (within && within.file) {
      $('ref-saved-open').textContent = 'Saved in ' + within.file.split(/[\\/]/).slice(-3, -1).join('\\');
      $('ref-saved').title = 'Every picture is saved with its settings in the file, as Forge saves them: ' + within.file;
    }
    const row = $('ref-thumbs');
    if (row.children.length === results.length && [...row.children].every((b, i) => b.dataset.key === results[i].key)) {
      for (const [i, b] of [...row.children].entries()) b.setAttribute('aria-current', String(results[i].key === key));
      return;
    }
    const had = [...row.children].indexOf(document.activeElement);
    row.textContent = '';
    for (const [i, r] of results.entries()) {
      const b = document.createElement('button');
      // A line before the first one made from another picture than those before it.
      const another = i > 0 && results[i - 1].place.attempt !== r.place.attempt;
      b.className = 'ref-thumb' + (another ? ' from-another' : '');
      b.dataset.key = r.key;
      b.dataset.number = r.number;
      const name = 'Result ' + r.number + ': ' + r.place.name + ', seed ' + r.seed;
      b.title = name + (another ? '. Made from another picture than those before it' : '') + '. Click to have it in the layer';
      b.setAttribute('aria-current', String(r.key === key));
      const img = document.createElement('img');
      img.alt = name;
      img.src = r.picture;
      b.append(img);
      b.addEventListener('click', (ev) => {
        letGo(ev);
        pick(r);
      });
      row.append(b);
    }
    if (had >= 0 && row.children[had]) row.children[had].focus();
  }

  $('ref-keep').addEventListener('click', keep);
  $('ref-saved-open').addEventListener('click', () => {
    const r = results.find(isIn);
    if (r && r.file) comfy.reveal(r.file).catch((err) => say(String(err && err.message), true));
  });

  // Ctrl+Enter refines or inpaints while Edit shows (src/keys.js: the key is Create's Generate there). It only starts, so a key
  // pressed twice never stops the run. Escape stops a run before it drops anything in Edit (the selection is the mask), so it is
  // heard first (capture) and goes no further; with a menu open it closes the menu as always.
  // With a result in its layer and nothing of Edit's pending, Enter keeps it. Ctrl+Enter that cannot run says why, as in Create; with
  // a menu open it does nothing.
  window.addEventListener('keydown', (ev) => {
    if (document.body.dataset.mode === 'generate' || document.querySelector('dialog[open]')) return;
    const menu = !!document.querySelector('#menus details[open]');
    const act = Keys.action(BLOOM_KEYS, ev);
    const stop = () => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    if (act === 'generate') {
      stop();
      if (job || ev.repeat || menu || !ed.state.doc) return;
      const why = blocked();
      if (why) say(why, true);
      else run();
    } else if (act === 'cancel' && !menu && job) {
      stop();
      cancel();
    } else if (act === 'apply' && !menu && !Ed.pending() && !(ev.target instanceof Element && ev.target.closest('input, select, textarea, button')) && original()) {
      stop();
      keep();
    }
  }, true);

  // Refine opened by the app, not by a click on its heading: the other groups close, the lowest first, until the panel has room for it
  // without scrolling. Selection, which holds the outpainting's Soft edge, goes last.
  function makeRoom() {
    const panel = $('tools');
    for (const group of [...panel.querySelectorAll(':scope > details[open]')].reverse()) {
      if (panel.scrollHeight <= panel.clientHeight) return;
      if (group.id !== 'grp-refine') group.open = false;
    }
  }

  // A picture sent from Create brings its prompt (src/generate.js, Send to Edit).
  window.BloomRefine = {
    // Drawn again when Upscale starts or ends (src/upscale.js), which waits for nothing of Edit's.
    render,
    // Canvas > Nothing, selected for Inpaint (src/app.js, etapp 5d): the new canvas is made anew from the colours around it, with the
    // whole picture made so that the model sees what it joins, and Strength 1. The group opens with the focus in its prompt.
    // Returns what gives the boxes back as they were (Undo), each one still as it was set here.
    outpaint(focus = true) {
      const set = { 'ref-start': 'fill', 'ref-area': 'whole', 'ref-strength': '1' }, was = {};
      const write = (id, value) => {
        $(id).value = value;
        $(id).dispatchEvent(new Event($(id).tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); // kept, as when it is chosen
      };
      for (const [id, value] of Object.entries(set)) {
        was[id] = $(id).value;
        write(id, value);
      }
      $('grp-refine').open = true;
      makeRoom();
      render();
      if (focus) $('ref-prompt').focus();
      return () => { for (const [id, value] of Object.entries(set)) if ($(id).value === value) write(id, was[id]); };
    },
    takePrompt(text) {
      if (typeof text === 'string') $('ref-prompt').value = text;
    },
    // Image > Upscale's Refine in tiles (src/upscale.js, Forge's SD upscale) refines with this group's Model, Prompt, Strength and
    // From, one picture a tile. Why it cannot now, or null.
    blocked: () => (job ? 'Refine is running' : blocked()),
    // The document the next run starts from (a new attempt: the one before the result), which Spots finds its things in.
    original: () => original() || ed.state.doc,
    // Whether a result made of the spots lies in its layer: Spots then draws only its badges, so that the tint does not cover it.
    judging: () => !!attempt && attempt.spots && inPlace(),
    busy: () => !!job,
    // What it is made from: 'active' or 'shown' (From), and the layer the result goes over.
    from: () => $('ref-from').value,
    above: () => aboveFor(ed.state.doc),
    // The tile size: the workflow's own Width and Height (Forge takes img2img's), or 1024.
    tileSize() {
      const gen = generateRequest();
      const v = (gen.request && gen.request.values) || {};
      return { width: Number(v.width) || 1024, height: Number(v.height) || 1024 };
    },
    // The job for one tile: the picture (a PNG data URL) at width × height, refined once with `seed`. { request } or { error, field }.
    request(image, width, height, seed) {
      const gen = generateRequest();
      if (gen.error) return { error: (chosen() ? 'Create\'s settings for ' + chosen().workflow : 'Create\'s settings') + ': ' + gen.error };
      const made = R.request(gen.request, { kind: 'refine', prompt: $('ref-prompt').value, strength: $('ref-strength').value, count: '1', image, width, height });
      if (made.error) return { error: 'Refine\'s ' + made.error, field: made.field };
      if (seed !== undefined) made.request.values.seed = seed;
      made.request.layer = true; // a tile of Edit's image: not saved in output (main/runner.js)
      return made;
    },
  };
  // Create's job for Refine, with From pictures' References (src/pictures.js), image 1 and on, when the workflow takes them (etapp 5b): the prompt, a spot's
  // line or a tile's prompt names them. Refine, Inpaint, Spots and Refine in tiles all take it from here.
  function generateRequest() {
    const own = chosen();
    const gen = own ? Gen.requestWith(own.workflow, own.model) : Gen.request();
    const refs = !gen.error && window.BloomPictures ? window.BloomPictures.sentWith(gen.request.workflow) : [];
    if (refs.length) gen.request.references = refs;
    return gen;
  }

  render();
})();

// Edit's Image > Upscale (Kajiba's docs/bloom-generate.md, etapp 3c and 3d; Forge's Extras and SD upscale): the image made the Width
// and Height in the Image menu through an upscale model (ESRGAN and its kin) in ComfyUI, each layer in turn; with Refine in tiles the
// picture is then made again tile by tile with Refine's Model, Prompt, Strength and From, and the tiles blended into a new layer.
// All of it is one undo step at the end. The models are ComfyUI's upscale_models; the graphs are main/derive.js upscale and Refine's.
// Edit's side is ImageEditor.upscale in src/app.js, Refine's is window.BloomRefine (src/refine.js), the tiles' rule
// BloomRefineForm.tiles.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const ed = window.ImageEditor, Gen = window.BloomGenerate, Form = window.BloomGenForm, R = window.BloomRefineForm;
  const Refine = window.BloomRefine;
  if (!$('btn-upscale') || !comfy || !ed || !ed.upscale || !ed.refine || !Gen || !Form || !R || !Refine) return;
  const Up = ed.upscale, Ed = ed.refine;
  const STORE = 'bloom-upscale';
  const TITLE = $('btn-upscale').title, MODEL_TITLE = $('upscale-model').title;
  const MAX_SEED = 2 ** 32 - 1;

  let model = '';       // the model chosen, kept for the next time (the box has no choices until ComfyUI's lists come)
  let models = [];      // ComfyUI's upscale models, asked for when the Image menu opens
  let job = null;       // the run under way: see run()
  let lastDone = 0;     // the highest job id that has ended: a late event of an ended job is let go
  try {
    const kept = JSON.parse(localStorage.getItem(STORE)) || {};
    model = String(kept.model || '');
    if (typeof kept.tiles === 'boolean') $('upscale-tiles').checked = kept.tiles;
    if (typeof kept.overlap === 'string') $('upscale-overlap').value = kept.overlap;
  } catch { /* none kept */ }
  window.NumberBox.check($('upscale-overlap'));
  function remember() {
    const kept = { model, tiles: $('upscale-tiles').checked, overlap: $('upscale-overlap').value };
    try { localStorage.setItem(STORE, JSON.stringify(kept)); } catch { /* full or off */ }
  }

  function fill() {
    const box = $('upscale-model');
    box.textContent = '';
    const names = models.slice();
    if (model && !names.includes(model)) names.push(model); // kept, and marked, while ComfyUI has not got it
    for (const name of names) box.append(new Option(Form.stem(name) + (models.includes(name) ? '' : ' (not on this computer)'), name));
    if (!model || !names.includes(model)) model = names[0] || '';
    box.value = model;
    render();
  }
  // The upscale models are ComfyUI's, the same in every workflow's lists: one workflow's are asked for (optimize review 2026-12-10, 3).
  async function ask() {
    const first = Gen.workflows()[0];
    if (!Gen.ready() || !first) return render();
    const got = await comfy.lists(first.name, true).catch(() => null);
    models = got && got.hires ? got.hires.models : [];
    fill();
  }
  // ComfyUI's lists are asked for when the menu opens, so that a model put in the folder since shows.
  new MutationObserver(() => { if ($('menu-image').open) ask(); }).observe($('menu-image'), { attributes: true, attributeFilter: ['open'] });
  if (window.KajibaSettings) window.KajibaSettings.onOpen(ask); // and when Settings opens, where the model is chosen
  $('upscale-model').addEventListener('change', () => {
    model = $('upscale-model').value;
    remember();
    render();
  });
  $('upscale-tiles').addEventListener('change', () => { remember(); render(); });
  $('upscale-overlap').addEventListener('input', remember);

  // Why Upscale cannot run now, or null.
  function blocked() {
    const target = Up.target();
    if (!target) return 'Open an image first';
    if (!Gen.ready()) return 'ComfyUI is not ready';
    if (!model) return 'There is no upscale model in ComfyUI\'s upscale_models folder';
    if (!models.includes(model)) return 'ComfyUI has not got ' + Form.stem(model) + ': pick another in File > Settings';
    const doc = ed.state.doc;
    if (target.width === doc.width && target.height === doc.height) return 'Width and Height are the image\'s size: set the size it should be';
    // The model only makes larger: smaller is Scale's, faster and the same (UX review 2026-12-10, L5).
    if (target.width < doc.width || target.height < doc.height) return 'Smaller than the image: use Scale';
    // Refine's result is shown over the picture at its size: the two never run at once (code review 2026-12-10-code-hires, 2).
    if (Refine.busy()) return 'Refine is running: wait for it, or cancel it';
    if ($('upscale-tiles').checked) return Refine.blocked();
    return null;
  }
  function render() {
    const button = $('btn-upscale');
    button.textContent = job ? 'Cancel' : 'Upscale';
    button.classList.toggle('stops', !!job);
    const why = job ? null : blocked();
    button.disabled = !job && (Ed.busy() || !!why);
    // The model's whole name ends it, as the box cuts a long one (UX review 2026-12-10, L4).
    const using = model ? '. Model: ' + Form.stem(model) : '';
    button.title = job ? 'Stop the upscale (Escape): the image stays as it is' : why ? TITLE + '. ' + why : TITLE + using;
    $('upscale-model').title = MODEL_TITLE + (model ? ': ' + Form.stem(model) : '');
    $('upscale-using').textContent = $('upscale-using').title = Form.modelLine(model);
    for (const id of ['upscale-model', 'upscale-tiles']) $(id).disabled = !!job;
    $('upscale-overlap').disabled = !!job || !$('upscale-tiles').checked;
    Refine.render(); // Refine waits while Upscale runs, and says so
  }
  Ed.onChange(render);

  function fail(text, box) {
    if (box) {
      $(box).setAttribute('aria-invalid', 'true');
      $(box).focus();
    }
    Ed.say(text, true);
  }
  $('upscale-overlap').addEventListener('input', () => $('upscale-overlap').removeAttribute('aria-invalid'));

  // A job: { width, height, since, layers (each as a PNG data URL, null for one not sent), made, at, count, done, id, cancelling,
  // tiles }. tiles, with Refine in tiles: { overlap, seed, from, picture, plan, size, out, at, above }.
  async function run() {
    if (job) return cancel();
    const why = blocked();
    if (why) return Ed.say(why, true);
    const target = Up.target();
    let tiles = null;
    if ($('upscale-tiles').checked) {
      const overlap = R.number('overlap', $('upscale-overlap').value);
      if (overlap.error) return fail(overlap.error, 'upscale-overlap');
      // Refine's settings are read now, so that a box it has wrong is said before anything runs; one seed for every tile, as Forge's.
      const check = Refine.request('', 64, 64);
      if (check.error) return fail(check.error, null);
      const seed = Number(check.request.values.seed);
      tiles = { overlap: overlap.value, seed: seed >= 0 ? seed : Math.floor(Math.random() * MAX_SEED), from: Refine.from(), above: Refine.above() };
    }
    const layers = Up.layers();
    job = { ...target, since: Up.changes(), layers, made: [], at: -1, id: null, count: layers.filter(Boolean).length, done: 0, tiles };
    const at = layers.findIndex(Boolean);
    if (at < 0) return layersMade(); // nothing on any layer: scaled as Scale scales it
    await send(at, upscaleOf(job, at), 'Upscaling ' + (job.count > 1 ? 'layer 1 of ' + job.count : 'the image') + ' to ' + job.width + ' × ' + job.height);
  }
  const upscaleOf = (mine, at) => ({ kind: 'upscale', images: { image: mine.layers[at] }, values: { hr_upscaler: model, width: mine.width, height: mine.height } });
  $('btn-upscale').addEventListener('click', run);

  async function send(at, request, text) {
    const mine = job;
    mine.at = at;
    mine.id = null;
    mine.text = text;
    Ed.say(text);
    render();
    try {
      mine.id = await comfy.run(request);
      if (mine.cancelling) await comfy.cancel(mine.id);
    } catch (err) {
      stop(mine, String(err && err.message), true);
    }
  }
  function stop(mine, text, isError) {
    if (job === mine) job = null;
    Ed.say(text, isError);
    render();
  }

  async function cancel() {
    if (!job || job.cancelling) return;
    job.cancelling = true;
    if (job.id !== null) await comfy.cancel(job.id);
  }

  // Every layer made: the image at its new size, or with Refine in tiles the first tile.
  async function layersMade() {
    const mine = job;
    if (Up.changes() !== mine.since) return stop(mine, 'The image changed while it was upscaled: nothing was done. Upscale again', true);
    mine.layers = null; // sent: not needed again
    if (!mine.tiles) return finish(mine, null);
    const t = mine.tiles;
    t.picture = Up.picture(t.from, mine.width, mine.height, mine.made);
    if (!t.picture) return stop(mine, 'The active layer is the Mask layer: make the picture\'s layer active, or take Refine\'s From What shows', true);
    const ts = Refine.tileSize();
    t.plan = R.tiles(mine.width, mine.height, ts.width, ts.height, t.overlap);
    t.size = R.scaled(t.plan.width, t.plan.height, 1);
    t.out = document.createElement('canvas');
    t.out.width = mine.width;
    t.out.height = mine.height;
    await tile(0);
  }

  // Tile `i` of the plan, at the workflow's size, through Refine.
  async function tile(i) {
    const mine = job, t = mine.tiles, p = t.plan.tiles[i];
    t.at = i;
    const c = document.createElement('canvas');
    c.width = t.size.width;
    c.height = t.size.height;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(t.picture, p.x, p.y, t.plan.width, t.plan.height, 0, 0, c.width, c.height);
    const made = Refine.request(c.toDataURL('image/png'), c.width, c.height, t.seed);
    if (made.error) return stop(mine, made.error, true);
    await send(i, made.request, 'Refining tile ' + (i + 1) + ' of ' + t.plan.tiles.length + ' of the ' + mine.width + ' × ' + mine.height + ' picture');
  }

  // A tile made: put in its place, its edges toward the tiles before it fading in over the overlap (Forge's combine_grid).
  function place(t, picture) {
    const p = t.plan.tiles[t.at], w = t.plan.width, h = t.plan.height, o = t.plan.overlap;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, 0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-in';
    const fade = (x1, y1) => {
      const g = ctx.createLinearGradient(0, 0, x1, y1);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    };
    if (o > 0 && p.col > 0) fade(o, 0);
    if (o > 0 && p.row > 0) fade(0, o);
    t.out.getContext('2d').drawImage(c, p.x, p.y);
  }

  function finish(mine, added) {
    job = null;
    if (Up.apply(mine.width, mine.height, mine.made, added, mine.since)) Ed.say('Upscaled to ' + mine.width + ' × ' + mine.height + ' with ' + Form.stem(model) + (added ? ', refined in ' + mine.tiles.plan.tiles.length + ' tiles as a new layer, Refined' : ''));
    render();
  }

  const pictureOf = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture from ComfyUI could not be read'));
    img.src = url;
  });

  comfy.onJob(async (e) => {
    if ((e.kind !== 'layer' && e.kind !== 'refine') || !job || e.id <= lastDone || (job.id !== null && e.id !== job.id)) return;
    if (e.kind === 'refine' && !(job.tiles && job.tiles.plan)) return; // Refine's own
    const mine = job;
    // Its steps, as Create's and Refine's progress lines say them (UX review 2026-12-10, L6).
    if (e.type === 'progress' && mine.text && e.max > 0) Ed.say(mine.text + ', step ' + e.value + ' of ' + e.max);
    if (e.type === 'result') mine.got = pictureOf(e.picture);
    if (e.type !== 'done' && e.type !== 'cancelled' && e.type !== 'error') return;
    lastDone = Math.max(lastDone, e.id);
    const got = mine.got;
    mine.got = null;
    if (e.type === 'error') return stop(mine, e.message, true);
    if (e.type === 'cancelled' || mine.cancelling) return stop(mine, 'Upscale cancelled: the image is as it was', false);
    if (!got) return stop(mine, 'ComfyUI made no picture', true);
    let picture;
    try {
      picture = await got;
    } catch (err) {
      return stop(mine, err.message, true);
    }
    if (job !== mine) return;
    const t = mine.tiles;
    if (t && t.plan) {
      place(t, picture);
      if (t.at + 1 < t.plan.tiles.length) return tile(t.at + 1);
      const out = t.out.getContext('2d');
      out.globalCompositeOperation = 'destination-in'; // the picture's own shape, as Refine's
      out.drawImage(t.picture, 0, 0);
      return finish(mine, { canvas: t.out, name: 'Refined', above: t.above });
    }
    mine.made[mine.at] = picture;
    mine.done += 1;
    const after = mine.layers.findIndex((c, i) => c && i > mine.at);
    if (after < 0) return layersMade();
    await send(after, upscaleOf(mine, after), 'Upscaling layer ' + (mine.done + 1) + ' of ' + mine.count + ' to ' + mine.width + ' × ' + mine.height);
  });
  comfy.onState(() => ($('menu-image').open ? ask() : render()));
  // Escape stops a run, as it stops Create's and Refine's, also from the Image menu where Cancel is (UX review 2026-12-10, L1). Heard
  // first (capture), so that it drops nothing in Edit on the way.
  window.addEventListener('keydown', (ev) => {
    if (!job || document.body.dataset.mode === 'generate' || document.querySelector('dialog[open]')) return;
    if (Keys.action(BLOOM_KEYS, ev) !== 'cancel') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cancel();
  }, true);
  // While Upscale runs Refine waits (src/refine.js).
  window.BloomUpscale = { busy: () => !!job };

  render();
})();

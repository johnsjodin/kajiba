// Edit's Background with a model (Kajiba's docs/bloom-generate.md, etapp 4a; Forge's background removal): the active layer through a
// background removal model in ComfyUI (BiRefNet), and the mask it finds shown on the layer as the colour's removal is, kept with Apply.
// The models are ComfyUI's background_removal folder; the graph is main/derive.js background, of kind 'mask'. Edit's side is
// ImageEditor.cutout in src/app.js.
(function () {
  'use strict';
  if (document.getElementById('mat-tab-model')) window.KajibaTabs.attach(document.getElementById('mat-tab-model').closest('.tabs'));
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const ed = window.ImageEditor, Gen = window.BloomGenerate, Form = window.BloomGenForm;
  if (!$('btn-mat-model') || !comfy || !ed || !ed.cutout || !ed.refine || !Gen || !Form) return;
  const Cut = ed.cutout, Ed = ed.refine;
  const STORE = 'bloom-bg-model';
  const TITLE = $('btn-mat-model').title, MODEL_TITLE = $('mat-model').title;

  let model = '';       // the model chosen, kept for the next time
  let models = [];      // ComfyUI's background removal models, asked for when the Background group opens
  let job = null;       // { id, from (Cut.layer()'s answer), model, cancelling, got, text }
  let lastDone = 0;     // the highest job id that has ended: a late event of an ended job is let go
  try {
    model = String((JSON.parse(localStorage.getItem(STORE)) || {}).model || '');
  } catch { /* none kept */ }

  function fill() {
    const box = $('mat-model');
    box.textContent = '';
    const names = models.slice();
    if (model && !names.includes(model)) names.push(model); // kept, and marked, while ComfyUI has not got it
    for (const name of names) box.append(new Option(Form.stem(name) + (models.includes(name) ? '' : ' (not on this computer)'), name));
    if (!model || !names.includes(model)) model = names[0] || '';
    box.value = model;
    render();
  }
  // The models are ComfyUI's, the same in every workflow's lists: one workflow's are asked for, as Upscale's.
  async function ask() {
    const first = Gen.workflows()[0];
    if (!Gen.ready() || !first) return render();
    const got = await comfy.lists(first.name, true).catch(() => null);
    models = got && got.background ? got.background : [];
    fill();
  }
  $('grp-background').addEventListener('toggle', () => { if ($('grp-background').open) ask(); });
  if (window.KajibaSettings) window.KajibaSettings.onOpen(ask); // and when Settings opens, where the model is chosen
  $('mat-model').addEventListener('change', () => {
    model = $('mat-model').value;
    try { localStorage.setItem(STORE, JSON.stringify({ model })); } catch { /* full or off */ }
    render();
  });

  // Why a model cannot be run now, or null.
  function blocked() {
    const doc = ed.state.doc;
    if (!doc) return 'Open an image first';
    if (!Gen.ready()) return 'ComfyUI is not ready';
    if (!model) return 'There is no model in ComfyUI\'s background_removal folder';
    if (!models.includes(model)) return 'ComfyUI has not got ' + Form.stem(model) + ': pick another in File > Settings';
    if (!doc.layers.find((l) => l.id === doc.active).visible) return 'The active layer is hidden. Show it first';
    return null;
  }
  function render() {
    const button = $('btn-mat-model');
    button.textContent = job ? 'Cancel' : 'With a model';
    button.classList.toggle('stops', !!job);
    const why = job ? null : blocked();
    button.disabled = !job && (Ed.busy() || !!why);
    button.title = job ? 'Stop the model (Escape): the layer stays as it is' : why ? TITLE + '. ' + why : TITLE + (model ? '. Model: ' + Form.stem(model) : '');
    $('mat-model').title = MODEL_TITLE + (model ? ': ' + Form.stem(model) : '');
    $('mat-model-using').textContent = $('mat-model-using').title = Form.modelLine(model);
    $('mat-model').disabled = !!job;
  }
  Ed.onChange(render);

  async function run() {
    if (job) return cancel();
    const why = blocked();
    if (why) return Ed.say(why, true);
    const from = Cut.layer();
    if (!from) return render();
    const mine = job = { id: null, from, model: Form.stem(model), text: 'Finding the background with ' + Form.stem(model) };
    Ed.say(mine.text);
    render();
    try {
      mine.id = await comfy.run({ kind: 'background', images: { image: from.png }, values: { bg_model: model } });
      if (mine.cancelling) await comfy.cancel(mine.id);
    } catch (err) {
      stop(mine, String(err && err.message), true);
    }
  }
  $('btn-mat-model').addEventListener('click', run);

  function stop(mine, text, isError) {
    if (job === mine) job = null;
    if (text) Ed.say(text, isError);
    render();
  }
  async function cancel() {
    if (!job || job.cancelling) return;
    job.cancelling = true;
    if (job.id !== null) await comfy.cancel(job.id);
  }

  const pictureOf = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The mask from ComfyUI could not be read'));
    img.src = url;
  });

  comfy.onJob(async (e) => {
    // Before comfy.run has answered the job has no id yet; the kind 'mask' is this group's alone.
    if (e.kind !== 'mask' || !job || e.id <= lastDone || (job.id !== null && e.id !== job.id)) return;
    const mine = job;
    if (e.type === 'progress' && e.max > 0) Ed.say(mine.text + ', step ' + e.value + ' of ' + e.max);
    if (e.type === 'result') mine.got = pictureOf(e.picture);
    if (e.type !== 'done' && e.type !== 'cancelled' && e.type !== 'error') return;
    lastDone = Math.max(lastDone, e.id);
    if (e.type === 'error') return stop(mine, e.message, true);
    if (e.type === 'cancelled' || mine.cancelling) return stop(mine, 'Background with a model cancelled: the layer is as it was', false);
    if (!mine.got) return stop(mine, 'ComfyUI made no mask', true);
    let picture;
    try {
      picture = await mine.got;
    } catch (err) {
      return stop(mine, err.message, true);
    }
    if (job !== mine) return;
    job = null;
    Cut.show(picture, mine.from, mine.model); // says what it did, or why it did nothing
    render();
  });
  comfy.onState(() => ($('grp-background').open ? ask() : render()));
  // Escape stops a run, as it stops Upscale's. Heard first (capture), so that it drops nothing in Edit on the way.
  window.addEventListener('keydown', (ev) => {
    if (!job || document.body.dataset.mode === 'generate' || document.querySelector('dialog[open]')) return;
    if (Keys.action(BLOOM_KEYS, ev) !== 'cancel') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cancel();
  }, true);

  if ($('grp-background').open) ask();
  render();
})();

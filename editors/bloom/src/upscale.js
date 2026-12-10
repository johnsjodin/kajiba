// Edit's Image > Upscale (Kajiba's docs/bloom-generate.md, etapp 3c; Forge's Extras): the image made the Width and Height in the
// Image menu through an upscale model (ESRGAN and its kin) in ComfyUI, each layer in turn, then put back as one undo step. The
// models are ComfyUI's upscale_models (Forge's ESRGAN folder too); the graph is main/derive.js upscale. Edit's side is
// ImageEditor.upscale in src/app.js.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const comfy = window.kajiba && window.kajiba.comfy;
  const ed = window.ImageEditor, Gen = window.BloomGenerate, Form = window.BloomGenForm;
  if (!$('btn-upscale') || !comfy || !ed || !ed.upscale || !ed.refine || !Gen || !Form) return;
  const Up = ed.upscale, Ed = ed.refine;
  const STORE = 'bloom-upscale';
  const TITLE = $('btn-upscale').title;

  let model = '';       // the model chosen, kept for the next time (the box has no choices until ComfyUI's lists come)
  let models = [];      // ComfyUI's upscale models, asked for when the Image menu opens
  let job = null;       // the run under way: { width, height, serial, layers, made, at, id, cancelling }
  let lastDone = 0;     // the highest job id that has ended: a late event of an ended job is let go
  try { model = String(JSON.parse(localStorage.getItem(STORE)).model || ''); } catch { /* none kept */ }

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
  async function ask() {
    if (!Gen.ready()) return render();
    const all = await Gen.allLists(true);
    const got = Object.values(all).find((l) => l && l.hires);
    models = got ? got.hires.models : [];
    fill();
  }
  // ComfyUI's lists are asked for when the menu opens, so that a model put in the folder since shows.
  new MutationObserver(() => { if ($('menu-image').open) ask(); }).observe($('menu-image'), { attributes: true, attributeFilter: ['open'] });
  $('upscale-model').addEventListener('change', () => {
    model = $('upscale-model').value;
    try { localStorage.setItem(STORE, JSON.stringify({ model })); } catch { /* full or off */ }
    render();
  });

  // Why Upscale cannot run now, or null.
  function blocked() {
    const target = Up.target();
    if (!target) return 'Open an image first';
    if (!Gen.ready()) return 'ComfyUI is not ready';
    if (!model) return 'There is no upscale model in ComfyUI\'s upscale_models folder';
    if (!models.includes(model)) return 'ComfyUI has not got ' + Form.stem(model);
    const doc = ed.state.doc;
    if (target.width === doc.width && target.height === doc.height) return 'Width and Height are the image\'s size: set the size it should be';
    return null;
  }
  function render() {
    const button = $('btn-upscale');
    button.textContent = job ? 'Cancel' : 'Upscale';
    const why = job ? null : blocked();
    button.disabled = !job && (Ed.busy() || !!why);
    button.title = job ? 'Stop the upscale: the image stays as it is' : why ? TITLE + '. ' + why : TITLE;
    $('upscale-model').disabled = !!job;
  }
  Ed.onChange(render);

  async function run() {
    if (job) return cancel();
    const why = blocked();
    if (why) return Ed.say(why, true);
    const target = Up.target();
    const layers = Up.layers();
    const at = layers.findIndex(Boolean);
    job = { ...target, serial: Ed.serial(), layers, made: [], at: -1, id: null, count: layers.filter(Boolean).length, done: 0 };
    if (at < 0) return finish(); // nothing on any layer: scaled as Scale scales it
    await next(at);
  }
  $('btn-upscale').addEventListener('click', run);

  // The next layer with something on it, from `at`, through the model.
  async function next(at) {
    const mine = job;
    mine.at = at;
    mine.id = null;
    Ed.say('Upscaling ' + (mine.count > 1 ? 'layer ' + (mine.done + 1) + ' of ' + mine.count : 'the image') + ' to ' + mine.width + ' × ' + mine.height);
    render();
    try {
      mine.id = await comfy.run({ kind: 'upscale', images: { image: mine.layers[at].toDataURL('image/png') }, values: { hr_upscaler: model, width: mine.width, height: mine.height } });
      if (mine.cancelling) await comfy.cancel(mine.id);
    } catch (err) {
      if (job === mine) job = null;
      Ed.say(String(err && err.message), true);
      render();
    }
  }

  async function cancel() {
    if (!job || job.cancelling) return;
    job.cancelling = true;
    if (job.id !== null) await comfy.cancel(job.id);
  }

  // Every layer made: the image at its new size, one undo step, unless the image changed meanwhile.
  function finish() {
    const mine = job;
    job = null;
    if (Ed.serial() !== mine.serial) Ed.say('The image changed while it was upscaled: nothing was done. Upscale again', true);
    else if (Up.apply(mine.width, mine.height, mine.made)) Ed.say('Upscaled to ' + mine.width + ' × ' + mine.height + ' with ' + Form.stem(model));
    render();
  }

  const pictureOf = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The upscaled picture could not be read'));
    img.src = url;
  });

  comfy.onJob(async (e) => {
    if (e.kind !== 'upscale' || !job || e.id <= lastDone || (job.id !== null && e.id !== job.id)) return;
    const mine = job;
    if (e.type === 'result') mine.made[mine.at] = pictureOf(e.picture);
    if (e.type !== 'done' && e.type !== 'cancelled' && e.type !== 'error') return;
    lastDone = Math.max(lastDone, e.id);
    if (e.type !== 'done' || !mine.made[mine.at]) {
      if (job === mine) job = null;
      Ed.say(e.type === 'error' ? e.message : 'Upscale cancelled: the image is as it was', e.type === 'error');
      return render();
    }
    try {
      mine.made[mine.at] = await mine.made[mine.at];
    } catch (err) {
      if (job === mine) job = null;
      Ed.say(err.message, true);
      return render();
    }
    if (job !== mine) return;
    mine.done += 1;
    const after = mine.layers.findIndex((c, i) => c && i > mine.at);
    if (mine.cancelling) {
      job = null;
      Ed.say('Upscale cancelled: the image is as it was');
      return render();
    }
    if (after < 0) return finish();
    await next(after);
  });
  comfy.onState(() => ($('menu-image').open ? ask() : render()));

  render();
})();

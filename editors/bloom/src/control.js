// ControlNet in Create (Kajiba's docs/bloom-generate.md, etapp 5c; Forge's ControlNet unit): the third tab in the group with Hires
// fix and the Detailer, for a workflow that takes it (the SDXL families, main/derive.js takesControl). A control picture (a file, one
// dropped on the tab, the picture in Edit, or a result dragged from the row) is kept in the page at most two megapixels, until it is
// taken out or the page closes; the settings are kept in localStorage. The rules are src/control-form.js; generate.js sends
// `BloomControl.request()` with a run, and main/runner.js checks it again.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const C = window.BloomControlForm, Gen = window.BloomGenerate, Refs = window.BloomReferences, F = window.BloomRefForm, Values = window.Values;
  if (!$('gen-control') || !C || !Gen) return;
  const STORE = 'bloom-control';
  const PICK_TITLE = $('gen-cn-pick').title, EDIT_TITLE = $('gen-cn-edit').title;
  const BOXES = ['weight', 'start', 'end', 'low', 'high'];

  let settings = { ...C.DEFAULTS };
  try { settings = { ...C.DEFAULTS, ...(JSON.parse(localStorage.getItem(STORE)) || {}) }; } catch { /* the defaults */ }
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* full: kept for this time */ } };
  let picture = null; // { url (a PNG data URL), name, width, height }
  let shown; // the picture the button shows: undefined until it is first drawn, null for none

  const takes = () => { const w = Gen.workflow(); return !!(w && w.control); };
  const options = () => { const l = Gen.lists(); return (l && l.control) || { models: [], types: [], modules: ['none'] }; };
  const form = () => ({ model: $('gen-cn-model').value, module: $('gen-cn-module').value, type: $('gen-cn-type').value, ...Object.fromEntries(BOXES.map((b) => [b, $('gen-cn-' + b).value])) });

  function fill(select, values, label, chosen) {
    select.replaceChildren(...values.map((v) => { const o = document.createElement('option'); o.value = v; o.textContent = label(v); return o; }));
    if (values.includes(chosen)) select.value = chosen;
  }

  // The lists from ComfyUI (models, Union types, which preprocessors) and the boxes as they were kept.
  function render() {
    const o = options();
    settings.model = C.model(o.models, settings.model) || settings.model;
    fill($('gen-cn-model'), o.models, (m) => window.BloomGenForm.stem(m), settings.model);
    fill($('gen-cn-module'), o.modules, (m) => C.MODULES[m] || m, settings.module);
    fill($('gen-cn-type'), o.types.length ? o.types : ['auto'], (t) => (t === 'auto' ? 'Auto' : t), settings.type);
    for (const b of BOXES) {
      if (document.activeElement !== $('gen-cn-' + b)) $('gen-cn-' + b).value = settings[b];
      window.NumberBox.check($('gen-cn-' + b));
    }
    $('gen-cn-on').checked = !!settings.on;
    renderPicture();
  }

  function renderPicture() {
    // The button keeps its name: an icon without a picture, the picture with its name for the screen reader.
    const pick = $('gen-cn-pick');
    // Made again only for another picture: this comes with every key in the tab's boxes (optimizer, stage 5).
    if (picture && picture !== shown) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = picture.url;
      const name = document.createElement('span');
      name.className = 'visually-hidden';
      name.textContent = 'Pick picture';
      pick.className = 'has-picture';
      pick.replaceChildren(img, name);
      pick.title = 'The control picture: ' + (picture.full || picture.name) + ', ' + picture.width + ' × ' + picture.height + '. Click to pick another file, or drop one here';
      shown = picture;
    } else if (!picture && shown !== null) {
      shown = null;
      pick.className = 'ic-only ic-plus';
      pick.textContent = 'Pick picture';
      pick.title = PICK_TITLE;
    }
    const doc = window.ImageEditor && window.ImageEditor.state && window.ImageEditor.state.doc;
    $('gen-cn-edit').disabled = !doc;
    $('gen-cn-edit').title = doc ? EDIT_TITLE : 'There is no picture open in Edit';
    $('gen-cn-clear').disabled = !picture;
    $('gen-cn-canny').hidden = $('gen-cn-module').value !== 'canny';
    const off = !$('gen-cn-on').checked;
    for (const el of $('gen-control').querySelectorAll('input, select')) el.disabled = off;
    $('gen-cn-out').textContent = takes() ? C.what(!off, form(), picture) : '';
    // The model's whole name, which a long one does not show in the box (UX review of stage 5, L10).
    $('gen-cn-model').title = 'The ControlNet model, from ComfyUI\'s controlnet folder' + ($('gen-cn-model').value ? ': ' + $('gen-cn-model').value : '');
    $('gen-cn-out').title = 'ControlNet\'s preprocessor and weight, while it is on' + ($('gen-cn-out').textContent ? ': ' + $('gen-cn-out').textContent : '');
  }

  async function set(source, name) {
    const png = Refs && await Refs.toPng(source);
    if (!png) return Gen.say((F ? F.shortName(name) : name) + ' is not a picture Bloom can read', true);
    picture = { ...png, name: F ? F.shortName(name) : name, full: String(name) };
    Gen.say('Control picture: ' + picture.name);
    renderPicture();
  }

  $('gen-cn-pick').addEventListener('click', async () => {
    let picked;
    try {
      picked = await window.kajiba.files.open({ title: 'Control picture', filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
    } catch (err) {
      return Gen.say(String(err.message), true);
    }
    if (picked && picked.length) await set(new Blob([picked[0].data], { type: Values ? Values.imageType(picked[0].name) : '' }), picked[0].name);
  });
  $('gen-cn-edit').addEventListener('click', () => {
    const c = window.ImageEditor && window.ImageEditor.refine && window.ImageEditor.refine.picture('shown');
    if (!c) return Gen.say('There is no picture open in Edit', true);
    set(c, window.ImageEditor.state.name || 'The picture in Edit');
  });
  $('gen-cn-clear').addEventListener('click', () => {
    picture = null;
    Gen.say('Control picture taken out');
    renderPicture();
    $('gen-cn-pick').focus();
  });

  // A file or a result dropped on the tab is the control picture (elsewhere in Create a file is read by PNG Info: generate.js).
  const panel = $('gen-control');
  panel.addEventListener('dragover', (ev) => { ev.preventDefault(); panel.classList.add('dragover'); });
  panel.addEventListener('dragleave', (ev) => { if (!panel.contains(ev.relatedTarget)) panel.classList.remove('dragover'); });
  panel.addEventListener('drop', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    panel.classList.remove('dragover');
    const dt = ev.dataTransfer;
    const result = dt && dt.getData('application/x-bloom-result');
    if (result) return set(result, dt.getData('text/plain') || 'A result');
    const file = Array.from((dt && dt.files) || []).find((f) => !Values || Values.looksLikeImage(f.name, f.type));
    if (file) set(file, file.name);
  });

  // Each change is kept, and the heading follows.
  for (const id of ['gen-cn-model', 'gen-cn-module', 'gen-cn-type']) $(id).addEventListener('change', () => { settings[id.slice(7)] = $(id).value; keep(); renderPicture(); });
  for (const b of BOXES) for (const type of ['input', 'step']) $('gen-cn-' + b).addEventListener(type, () => { settings[b] = $('gen-cn-' + b).value; keep(); renderPicture(); });
  $('gen-cn-on').addEventListener('change', () => { settings.on = $('gen-cn-on').checked; keep(); renderPicture(); });

  Gen.onChange(render);
  render();
  if (window.KajibaSettings) window.KajibaSettings.onOpen(render); // the model is chosen in Settings (docs/settings.md)

  window.BloomControl = {
    // The job's control while the tick is in and the workflow takes it: { control } or { error, field }; null when it does not go.
    request: () => (takes() && $('gen-cn-on').checked ? C.request(form(), picture && picture.url) : null),
    set: (source, name) => set(source, name),
    takes,
    picture: () => picture,
    render,
  };
})();

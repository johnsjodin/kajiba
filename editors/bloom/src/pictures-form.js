// The rules of From pictures (Kajiba's docs/bloom-pictures.md): Create's box for pictures made from pictures, with a tab for References
// (an edit model's image 1 and on) and one for ControlNet. Each tab keeps a model, a prompt and settings of its own; Create's are
// used where the box says nothing. Pure, tested in node (tests/pictures-form.test.js); the box is src/pictures.js.
(function (root) {
  'use strict';

  const R = root.BloomRefineForm || require('./refine-form.js');
  const Form = root.BloomGenForm || require('./gen-form.js');
  const Prompt = root.BloomPrompt || require('./prompt.js');

  const TABS = ['references', 'control'];
  const NAMES = { references: 'References', control: 'ControlNet' };
  // What a picture is called in each: the prompt names an edit model's pictures so, and ControlNet's are never named in it.
  const pictureName = (tab, i) => (tab === 'references' ? 'image ' : 'Picture ') + (i + 1);
  // How many each takes (main/derive.js MAX_REFERENCES and MAX_CONTROLS; tests/pictures-form.test.js holds them together).
  const MOST = { references: 4, control: 3 };
  // The place a new picture gets, or -1 when there is none. References stand in a row, without gaps: the next one. ControlNet's each
  // have settings of their own, so a picture keeps its place and leaves it empty (null): the first that is empty.
  function placeFor(tab, list) {
    if (tab === 'control') return list.findIndex((p) => !p);
    return list.length < MOST.references ? list.length : -1;
  }
  // The pictures without the one at `i`.
  const without = (tab, list, i) => (tab === 'control' ? list.map((p, k) => (k === i ? null : p)) : list.filter((_, k) => k !== i));
  // How each is made, kept for each workflow once it is changed in the box.
  const SAMPLING = ['steps', 'cfg', 'sampler', 'scheduler', 'seed'];

  // --- What the box keeps ---

  const blankTab = () => ({ choice: null, prompt: '', negative: '', size: 'create', loras: true, hires: false, detail: false, own: {} });
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const textOf = (v) => (typeof v === 'string' ? v : '');

  // What was kept, read from the page's storage: anything that is not as the box wrote it is the blank tab's.
  function clean(raw) {
    const from = isObject(raw) ? raw : {};
    const out = { tab: TABS.includes(from.tab) ? from.tab : 'references' };
    for (const tab of TABS) {
      const t = isObject(from[tab]) ? from[tab] : {}, c = t.choice;
      const own = {};
      for (const [name, boxes] of Object.entries(isObject(t.own) ? t.own : {})) {
        if (!isObject(boxes)) continue;
        own[name] = Object.fromEntries(SAMPLING.filter((k) => typeof boxes[k] === 'string').map((k) => [k, boxes[k]]));
      }
      out[tab] = {
        choice: isObject(c) && typeof c.workflow === 'string' && typeof c.model === 'string' ? { workflow: c.workflow, model: c.model } : null,
        prompt: textOf(t.prompt), negative: textOf(t.negative), size: 'create', // the pictures are not kept, so neither is a size of one
        loras: t.loras !== false, hires: t.hires === true, detail: t.detail === true, own,
      };
    }
    return out;
  }

  // The tab's settings `t` once PNG Info has put a picture's in Create (Info.picked's `got`, for `workflow` with `model`), so that its
  // Generate makes the same: the prompts are emptied, as Create has the picture's now, with its styles, and so are the size and the LoRAs.
  function fromInfo(t, workflow, model, got) {
    const v = got.values || {}, out = { ...t, choice: { workflow, model } };
    const own = Object.fromEntries(SAMPLING.filter((k) => v[k] !== undefined).map((k) => [k, String(v[k])]));
    out.own = { ...t.own, [workflow]: { ...t.own[workflow], ...own } };
    if ('prompt' in v) Object.assign(out, { prompt: '', negative: '', loras: true });
    if ('width' in v) out.size = 'create';
    if ('hr_on' in v) out.hires = v.hr_on === true;
    if (got.detailer) out.detail = got.detailer.on === true;
    return out;
  }

  // --- The model ---

  // The workflows that make a picture from this tab's kind of pictures (main/workflow.js describe).
  const takers = (tab, workflows) => (workflows || []).filter((d) => d.kind === 'generate' && (tab === 'references' ? d.references > 0 : !!d.control));

  // The tab's models, a group for each workflow (as Edit's Model box).
  const groups = (tab, workflows, lists, choice) => R.modelChoices(takers(tab, workflows), lists, choice);

  // The model shown: the one chosen before, while its workflow is here; else Create's own when it can work from these pictures; else
  // the first workflow whose own model ComfyUI lists, else the first with any. null when there is none.
  function choice(tab, kept, workflows, lists, create) {
    const able = takers(tab, workflows);
    if (kept && able.some((d) => d.name === kept.workflow)) return kept;
    if (create && create.model && able.some((d) => d.name === create.workflow)) return { workflow: create.workflow, model: create.model };
    const all = groups(tab, workflows, lists, null), own = (g) => able.find((d) => d.name === g.workflow).values.model;
    const first = all.find((g) => g.models.includes(own(g)));
    if (first) return { workflow: first.workflow, model: own(first) };
    if (all.length) return { workflow: all[0].workflow, model: all[0].models[0] };
    return able.length ? { workflow: able[0].name, model: String(able[0].values.model || '') } : null;
  }

  // --- The size ---

  const SIDE_STEP = 16;
  // A picture's size as the size of what is made: its own when that is about what the model makes, else its shape at the model's
  // own number of pixels (a photo of 2048 × 1365 is twice what SDXL can draw, a thumbnail far too little), in steps of 16.
  function sizeOf(picture, model) {
    const own = picture.width * picture.height, area = (model && model.width * model.height) || 1024 * 1024;
    const k = own >= area * 0.5 && own <= area * 1.25 ? 1 : Math.sqrt(area / own);
    const side = (n) => Math.max(64, Math.min(8192, Math.round((n * k) / SIDE_STEP) * SIDE_STEP));
    return { width: side(picture.width), height: side(picture.height) };
  }

  // The choices in Size: Create's, then each picture's (a place without one has none). A choice of a picture taken out is Create's (`size`).
  function sizes(tab, create, pictures, model) {
    const out = [{ value: 'create', label: 'As Create: ' + create.width + ' × ' + create.height, width: create.width, height: create.height }];
    pictures.forEach((p, i) => {
      if (!p) return;
      const s = sizeOf(p, model);
      out.push({ value: String(i), label: 'As ' + pictureName(tab, i).toLowerCase() + ': ' + s.width + ' × ' + s.height, ...s });
    });
    return out;
  }
  // The choice once picture `i` is taken out: the one taken out leaves Create's, and a later reference moves up with its picture.
  function sizeWithout(tab, value, i) {
    if (value === 'create' || Number(value) < i) return value;
    return Number(value) === i ? 'create' : tab === 'control' ? value : String(Number(value) - 1);
  }
  const sizeChosen = (list, value) => list.find((s) => s.value === value) || list[0];

  // --- The run ---

  // The form a run is asked with (Form.request), of the tab's settings `t`, the workflow `d`, what Create last had for that workflow
  // (`kept`: values, loras, styles, own) and what stands in Create now (`create`: prompt, negative or null, styles, count, batch).
  // An empty prompt is Create's, with its styles; one of the box's own goes as it is written. Without the tick Use the same LoRAs no
  // LoRA goes, and none named in the prompt either (John, 2026-12-13: "nej, och inga loras laddas"); the main process leaves out those
  // in a style (`noLoras`, src/prompt.js compose).
  function formOf(t, d, kept, create, size, model) {
    const own = t.own[d.name] || {};
    const values = { ...kept.values, seed: '-1', ...own, model, width: size.width, height: size.height, hr_on: t.hires };
    const mine = t.prompt.trim() !== '';
    values.prompt = mine ? t.prompt : create.prompt;
    if (!t.loras) values.prompt = Prompt.loraTags(values.prompt).text;
    if (t.negative.trim()) values.negative = t.negative;
    else if (create.negative !== null) values.negative = create.negative;
    if (create.batch) values.batch = create.batch;
    return { ...kept, values, loras: t.loras ? kept.loras : [], styles: mine ? [] : create.styles.slice(), count: create.count };
  }

  // How many pictures a run makes, when it is more than one: Create's Count and Batch, which the box has no boxes for.
  function howMany({ count, batch }) {
    const runs = Number(count) || 0, each = Number(batch) || 1;
    if (runs * each <= 1 || runs < 1) return '';
    return runs * each + ' pictures: Create\'s ' + [runs > 1 && 'Count ' + runs, each > 1 && 'Batch ' + each].filter(Boolean).join(', ');
  }

  // Which LoRAs go along, beside the tick: Create's rows for the workflow, so a model of another family has others, and those named
  // in the prompt that goes (the box's own, else Create's); a row wins over a tag, as in the run.
  function along(t, d, kept, prompt) {
    if (!d.loras) return 'This workflow takes none';
    if (!t.loras) return 'None is loaded';
    const rows = (kept.loras || []).filter((r) => r.on && r.name).map((r) => ({ stem: Form.stem(r.name), weight: r.weight }));
    const tags = Prompt.loraTags(t.prompt.trim() ? t.prompt : prompt || '').tags.filter((tag) => !rows.some((r) => Prompt.fileFor(tag.stem, [r.stem + '.safetensors'])));
    const on = rows.concat(tags).filter((r) => Number(r.weight) !== 0).map((r) => r.stem + ' ' + r.weight);
    return on.length ? on.join(', ') : 'Create has none for ' + (kept.lorasOf || d.name);
  }

  const api = { TABS, NAMES, MOST, SAMPLING, pictureName, placeFor, without, clean, blankTab, fromInfo, takers, groups, choice, sizeOf, sizes, sizeWithout, sizeChosen, formOf, along, howMany };
  root.BloomPicturesForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

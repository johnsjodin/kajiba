// The rules of Edit's Refine and inpaint (Kajiba's docs/bloom-generate.md, etapp 2): its boxes as numbers, the size a picture is made
// at, the part of the picture Inpaint works on, what is under the mask when it starts (Forge's Masked content), and the job asked
// of the main process, which is Generate's (model, LoRAs, sampling) with the picture, the prompt and Strength of its own. Pure:
// pixels are RGBA bytes; no browser APIs. Runs in the page and in node tests (tests/refine-form.test.js).
(function (root) {
  'use strict';

  const NUMBERS = {
    strength: { min: 0, max: 1, whole: false, name: 'Strength' },
    padding: { min: 0, max: 1024, whole: true, name: 'Padding' },
    soft: { min: 0, max: 1, whole: false, name: 'Soft strength' },
    scale: { min: 0.25, max: 4, whole: false, name: 'Scale' },
    count: { min: 1, max: 100, whole: true, name: 'Count' },
    overlap: { min: 0, max: 512, whole: true, name: 'Overlap' },
  };
  // ComfyUI's VAEEncode crops the sides to its VAE's step: 8 for most, 16 for Flux.2's (klein). 16 suits both, so that the result
  // is never cropped against the mask (code review 2026-12-09-code-refine, finding 2).
  const STEP = 16;
  const MIN_SIDE = 64;
  const MAX_SIDE = 8192;     // main/workflow.js MAX_SIDE

  // A box's text as a number in its bounds, or an error that says what is wrong.
  function number(key, text) {
    const b = NUMBERS[key];
    const v = Number(String(text).trim());
    if (String(text).trim() === '' || !Number.isFinite(v)) return { error: b.name + ' must be a number' };
    if (b.whole && !Number.isInteger(v)) return { error: b.name + ' must be a whole number' };
    if (v < b.min || v > b.max) return { error: b.name + ' must be from ' + b.min + ' to ' + b.max };
    return { value: v };
  }

  const side = (v) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round(v / STEP) * STEP));

  // The size a part of w × h is made at: `scale` times it, each side a multiple of 8.
  const scaled = (w, h, scale) => ({ width: side(w * scale), height: side(h * scale) });

  // The size a part of w × h is made at when it is small (Inpaint, Area Masked part): its shape, with as many pixels as the model's
  // size (`pixels`, Generate's width × height) times `scale`, never less than the part itself times scale. Forge's "Only masked"
  // makes the part at img2img's size; Bloom takes the model's own size, which it is made for.
  function fitted(w, h, pixels, scale) {
    const grow = Math.max(1, Math.sqrt(pixels / (w * h)));
    return scaled(w, h, grow * scale);
  }

  // Where the mask has anything (a value over 0 in `channel` of RGBA bytes w × h): { x, y, width, height }, or null for none.
  function bounds(rgba, w, h, channel = 3) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (rgba[(y * w + x) * 4 + channel] > 0) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  // The part Inpaint makes with Area Selection: the mask's bounds and `padding` around them, inside the picture of w × h.
  function area(box, padding, w, h) {
    const x = Math.max(0, box.x - padding), y = Math.max(0, box.y - padding);
    return { x, y, width: Math.min(w, box.x + box.width + padding) - x, height: Math.min(h, box.y + box.height + padding) - y };
  }

  // What is under the mask when Inpaint starts (Forge's Masked content), in place in `rgba` (w × h), the mask's weight in
  // `mask`'s alpha: original leaves it; fill puts the colours around it (each hole pixel from the nearest level of a pyramid of
  // averages of what is not masked, Forge's "fill" blurs outward the same way); noise random colours; empty mid grey (what
  // Forge's "latent nothing" decodes to). A half-masked pixel is mixed by its weight. random gives a number in [0, 1).
  function startFrom(rgba, mask, w, h, mode, random = Math.random) {
    if (mode === 'original') return rgba;
    const under = mode === 'fill' ? fill(rgba, mask, w, h) : null;
    for (let i = 0; i < w * h; i++) {
      const m = mask[i * 4 + 3] / 255;
      if (m <= 0) continue;
      for (let c = 0; c < 3; c++) {
        const v = mode === 'fill' ? under[i * 3 + c] : mode === 'noise' ? random() * 255 : 128;
        rgba[i * 4 + c] = Math.round(rgba[i * 4 + c] * (1 - m) + v * m);
      }
      // What is made under the mask is opaque: an empty canvas (outpainting, etapp 5d) is filled, not left see-through.
      rgba[i * 4 + 3] = Math.round(rgba[i * 4 + 3] * (1 - m) + 255 * m);
    }
    return rgba;
  }

  // The colours around the mask, for every pixel (RGB floats): a pyramid of averages of the pixels the mask leaves (weighted by
  // how much it leaves them), each pixel taking the finest level that has something there.
  function fill(rgba, mask, w, h) {
    let level = { w, h, sum: new Float64Array(w * h * 3), weight: new Float64Array(w * h) };
    for (let i = 0; i < w * h; i++) {
      // A transparent pixel has lost its colour (black): it gives none, masked or not.
      const k = (1 - mask[i * 4 + 3] / 255) * (rgba[i * 4 + 3] / 255);
      level.weight[i] = k;
      for (let c = 0; c < 3; c++) level.sum[i * 3 + c] = rgba[i * 4 + c] * k;
    }
    const levels = [level];
    while (level.w > 1 || level.h > 1) {
      const nw = Math.ceil(level.w / 2), nh = Math.ceil(level.h / 2);
      const next = { w: nw, h: nh, sum: new Float64Array(nw * nh * 3), weight: new Float64Array(nw * nh) };
      for (let y = 0; y < level.h; y++) {
        for (let x = 0; x < level.w; x++) {
          const from = y * level.w + x, to = (y >> 1) * nw + (x >> 1);
          next.weight[to] += level.weight[from];
          for (let c = 0; c < 3; c++) next.sum[to * 3 + c] += level.sum[from * 3 + c];
        }
      }
      levels.push(next);
      level = next;
    }
    const out = new Float64Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let lx = x, ly = y;
        for (const l of levels) {
          const at = ly * l.w + lx;
          if (l.weight[at] > 1e-6 || l === levels[levels.length - 1]) {
            const k = l.weight[at] > 1e-6 ? l.weight[at] : 1;
            for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = l.weight[at] > 1e-6 ? l.sum[at * 3 + c] / k : 128;
            break;
          }
          lx >>= 1;
          ly >>= 1;
        }
      }
    }
    return out;
  }

  // The job for the main process: Generate's request (BloomGenForm.request: workflow, values, LoRAs) with Refine's own. form:
  // { prompt, strength, count, scale, soft } as the boxes hold them, plus kind, the picture and mask (PNG data URLs), the size it
  // is made at and the mask's soft edge. Generate's styles stay with Generate: the prompt here is the whole prompt. Returns
  // { request } or { error, field }.
  function request(generate, form) {
    const values = { ...generate.values };
    const strength = number('strength', form.strength);
    if (strength.error) return { error: strength.error, field: 'strength' };
    const count = number('count', form.count);
    if (count.error) return { error: count.error, field: 'count' };
    values.prompt = String(form.prompt || '');
    values.denoise = strength.value;
    values.width = form.width;
    values.height = form.height;
    // One picture a run: Count says how many. Create's Batch would multiply them without a box here to say so (code review
    // 2026-12-09-code-refine, finding 3).
    values.batch = 1;
    if (form.kind === 'inpaint') values.mask_blur = form.maskBlur;
    const out = { workflow: generate.workflow, kind: form.kind, images: { image: form.image }, values, loras: generate.loras, styles: [], count: count.value };
    if (generate.noLoras) out.noLoras = true; // From pictures without Use the same LoRAs: none for the Detailer's parts either
    // Create's references, image 1 and on (etapp 5b), when the workflow takes them: a spot's line can name them.
    if (generate.references && generate.references.length) out.references = generate.references.slice();
    if (form.kind === 'inpaint') {
      out.images.mask = form.mask;
      if (form.softOn) {
        const soft = number('soft', form.soft);
        if (soft.error) return { error: soft.error, field: 'soft' };
        out.soft = soft.value;
      }
    }
    return { request: out };
  }

  // Edit's own Model box (John, 2026-12-10: "Edit behöver sin egen modell-lista"): a group for each workflow Refine can be made from,
  // with the models of its family, or, when ComfyUI has none of that family it knows of, those of no known family. A model of another
  // family needs that family's workflow, so a model is chosen with its workflow. lists: { <workflow name>: Generate's lists, or null }.
  // chosen: { workflow, model } kept from before, which stays in its group though ComfyUI's lists no longer have it (or not yet).
  function modelChoices(workflows, lists, chosen) {
    const groups = [];
    for (const d of workflows || []) {
      if (d.kind !== 'generate' || !('model' in (d.values || {}))) continue;
      const got = (lists && lists[d.name]) || {}, names = got.model || [], families = got.modelFamilies || {};
      const mine = names.filter((n) => families[n] === d.family);
      const models = mine.length ? mine : names.filter((n) => !families[n]);
      if (chosen && chosen.workflow === d.name && chosen.model && !models.includes(chosen.model)) models.unshift(chosen.model);
      if (models.length) groups.push({ workflow: d.name, models });
    }
    return groups;
  }

  // A choice in the Model box as the box's value, and back: '' is Same as Create.
  const choiceValue = (workflow, model) => JSON.stringify([workflow, model]);
  function choiceOf(value) {
    try {
      const [workflow, model] = JSON.parse(value);
      return typeof workflow === 'string' && typeof model === 'string' ? { workflow, model } : null;
    } catch {
      return null;
    }
  }

  // Image > Upscale's Refine in tiles (Forge's SD upscale, etapp 3d): the tiles a picture of W × H is refined in, each tw × th (the
  // workflow's size, as Forge takes img2img's; no larger than the picture), laid as Forge's split_grid lays them: as few as cover it
  // with `overlap` between them, spread evenly, the last against the edge. { width, height, overlap, tiles: [{ x, y, row, col }] },
  // row by row. The overlap is at most half a tile, so that each tile has its own middle.
  function tiles(W, H, tw, th, overlap) {
    const width = Math.min(tw, W), height = Math.min(th, H);
    const over = Math.max(0, Math.min(overlap, Math.floor(width / 2), Math.floor(height / 2)));
    const count = (side, tile) => (side <= tile ? 1 : Math.ceil((side - over) / (tile - over)));
    const cols = count(W, width), rows = count(H, height);
    const dx = cols > 1 ? (W - width) / (cols - 1) : 0, dy = rows > 1 ? (H - height) / (rows - 1) : 0;
    const out = [];
    for (let row = 0; row < rows; row++) {
      const y = Math.min(Math.floor(row * dy), H - height);
      for (let col = 0; col < cols; col++) out.push({ x: Math.min(Math.floor(col * dx), W - width), y, row, col });
    }
    return { width, height, overlap: over, tiles: out };
  }

  // --- A result is a layer at once (John, 2026-12-13) ---
  // Edit's picture as it stands is { serial, width, height, layers, snaps }: which picture is open, its size, the layers (bottom
  // first) and each one's recorded pixels, a Map by layer id whose values are compared by identity (src/app.js, refine.standing).

  // Whether the picture `a` is `b`: nothing painted, moved, shown or hidden since, or all of it undone. Whether the layer `loose` is
  // ticked does not count (the result's own: unticking it compares before and after).
  function same(a, b, loose = null) {
    if (a.serial !== b.serial || a.width !== b.width || a.height !== b.height || a.layers.length !== b.layers.length) return false;
    return a.layers.every((l, i) => {
      const m = b.layers[i];
      return a.snaps.get(l.id) === b.snaps.get(m.id) && l.id === m.id && l.name === m.name && l.opacity === m.opacity && l.blend === m.blend
        && (l.visible === m.visible || l.id === loose);
    });
  }

  // The layer a result goes right over: `above`, the one it was made from, or the topmost result already lying on that one (a
  // result's layer has `over`, the layer it was put over), so that a new result is never hidden under an older one. Null when
  // `above` is gone.
  function overFor(layers, above) {
    if (!layers.some((l) => l.id === above)) return null;
    const stack = new Set([above]);
    let top = above;
    for (const l of layers) {
      if (l.id !== above && !stack.has(l.over)) continue;
      stack.add(l.id);
      top = l.id;
    }
    return top;
  }

  const api = { same, overFor, NUMBERS, number, scaled, fitted, bounds, area, startFrom, request, modelChoices, choiceValue, choiceOf, tiles };
  root.BloomRefineForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

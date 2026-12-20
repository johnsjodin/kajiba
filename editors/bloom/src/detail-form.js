// The rules of Create's Detailer (Kajiba's docs/bloom-generate.md, etapp 4c; Forge's ADetailer): the passes and their boxes as
// numbers, the words as SAM 3 takes them, which of the parts found are made again and in what order, a mask grown or shrunk, the
// part of the picture taken round it, and the passes as the infotext keeps them (main/output.js detailPasses). Pure: masks are RGBA
// bytes; no browser APIs. Runs in the page and in node tests (tests/detail-form.test.js).
(function (root) {
  'use strict';

  const MAX_PASSES = 4;
  const MAX_TEXT = 5000; // a pass's text, as main/output.js detailPasses keeps it
  // SAM 3 takes at most this many of each word when the words do not say (ComfyUI's SAM3_Detect takes one); Keep top chooses among them.
  const MOST_FOUND = 20;
  // A box's bounds. Empty means the main picture's own, for those that say "empty" (optional).
  const NUMBERS = {
    confidence: { min: 0, max: 1, whole: false, name: 'Confidence' },
    denoise: { min: 0, max: 1, whole: false, name: 'Denoise' },
    padding: { min: 0, max: 1024, whole: true, name: 'Padding' },
    blur: { min: 0, max: 200, whole: true, name: 'Mask blur' },
    grow: { min: -128, max: 128, whole: true, name: 'Grow' },
    top: { min: 0, max: 20, whole: true, name: 'Keep top' },
    size: { min: 64, max: 2048, whole: true, name: 'Make at', optional: true },
    steps: { min: 1, max: 1000, whole: true, name: 'Steps', optional: true },
    cfg: { min: 0, max: 100, whole: false, name: 'CFG', optional: true },
  };
  const ORDERS = ['found', 'left', 'largest'];
  // A pass as the boxes hold it (text, so that a half-typed box comes back as it was). sampler and checkpoint '' are Same: the
  // main picture's.
  const pass = (words, on) => ({
    on, model: '', words, confidence: '0.3', prompt: '', negative: '', denoise: '0.4', padding: '32', blur: '4', grow: '4', top: '0',
    order: 'found', size: '', steps: '', cfg: '', sampler: '', checkpoint: '',
  });
  // Off, with a pass for faces and one for hands (ADetailer has face first, the second pass empty).
  const defaults = () => ({ on: false, at: 0, passes: [pass('face', true), pass('hand', false)] });

  // The Detailer is never on with no pass on (John, 2026-12-20: Generate refused that, so it should not be possible to set).
  const anyOn = (passes) => passes.some((p) => p.on);
  // After a pass was unticked or removed: with none left on, the Detailer is off.
  const settled = (s) => (s.on && !anyOn(s.passes) ? { ...s, on: false } : s);
  // With no pass on, the one shown is put on: for the Detailer's ticks, Create's and From pictures'.
  const withPass = (s) => (anyOn(s.passes) ? s : { ...s, passes: s.passes.map((p, i) => (i === s.at ? { ...p, on: true } : p)) });
  const switchedOn = (s) => ({ ...withPass(s), on: true });

  // Settings kept from before, made usable whatever they hold.
  function clean(kept) {
    const d = defaults();
    if (!kept || typeof kept !== 'object' || !Array.isArray(kept.passes) || !kept.passes.length) return d;
    const passes = kept.passes.slice(0, MAX_PASSES).map((p) => {
      const out = pass('face', true);
      if (!p || typeof p !== 'object') return out;
      // A text as long as the infotext may keep it (main/output.js detailPasses): no more comes from a PNG into the settings.
      for (const k of Object.keys(out)) if (typeof out[k] === typeof p[k]) out[k] = typeof p[k] === 'string' ? p[k].slice(0, MAX_TEXT) : p[k];
      if (!ORDERS.includes(out.order)) out.order = 'found';
      return out;
    });
    const at = Number.isInteger(kept.at) && kept.at >= 0 && kept.at < passes.length ? kept.at : 0;
    return settled({ on: kept.on === true, at, passes });
  }

  // The one SAM 3 model every pass uses (it is chosen in Settings, docs/settings.md): the first a pass has, else `first`, ComfyUI's
  // first, else none. Passes kept from before Settings may each have their own: they all take this one (code review 2026-12-11).
  function oneModel(passes, first) {
    return passes.map((p) => p.model).find(Boolean) || first || '';
  }

  // A box's text as a number in its bounds, or an error that says what is wrong; an optional box may be empty (value null).
  function number(key, text) {
    const b = NUMBERS[key], s = String(text).trim();
    if (s === '' && b.optional) return { value: null };
    const v = Number(s);
    if (s === '' || !Number.isFinite(v)) return { error: b.name + ' must be a number' };
    if (b.whole && !Number.isInteger(v)) return { error: b.name + ' must be a whole number' };
    if (v < b.min || v > b.max) return { error: b.name + ' must be from ' + b.min + ' to ' + b.max };
    return { value: v };
  }

  // A pass's boxes as numbers, or { error, field } for the first that is wrong (field: the key, for the box to mark). Words must
  // say something.
  function check(p) {
    if (!String(p.words).trim()) return { error: 'Words must say what to find, such as face or hand', field: 'words' };
    if (!p.model) return { error: 'There is no SAM 3 model in ComfyUI\'s checkpoints folder', field: 'model' };
    const out = { ...p };
    for (const key of Object.keys(NUMBERS)) {
      const n = number(key, p[key]);
      if (n.error) return { error: n.error, field: key };
      out[key] = n.value;
    }
    return { pass: out };
  }

  // The words as SAM 3 takes them: each, between commas, with how many to take at most; a word that says its own number keeps it.
  const samWords = (words) => String(words).split(',').map((w) => w.trim()).filter(Boolean)
    .map((w) => (/:\s*\d+$/.test(w) ? w : w + ':' + MOST_FOUND)).join(', ');

  // Where a mask (RGBA, white where the thing is) is white: { x, y, width, height, area } (area: the white pixels), or null.
  function measure(rgba, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (rgba[(y * w + x) * 4] > 127) {
          area++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return area ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1, area } : null;
  }

  // A mask kept until its part is made again: one byte a pixel and only where it is white (box: measure's), not four for the whole
  // picture, which is 16 MB at 2048 × 2048 for a face, and up to 20 are found. unpack gives the mask back, black outside the box.
  function pack(rgba, w, box) {
    const data = new Uint8Array(box.width * box.height);
    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) data[y * box.width + x] = rgba[((box.y + y) * w + box.x + x) * 4];
    }
    return { box, data };
  }
  function unpack({ box, data }, w, h) {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) {
        const i = ((box.y + y) * w + box.x + x) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = data[y * box.width + x];
      }
    }
    return rgba;
  }

  // Which parts are made again, and in what order. found: [{ box (measure's), index }] in SAM 3's order. With top > 0 only the top
  // largest (ADetailer's "Area"); then as found, left to right, or largest first.
  function choose(found, order, top) {
    let kept = found.slice();
    if (top > 0) kept = kept.slice().sort((a, b) => b.box.area - a.box.area).slice(0, top).sort((a, b) => a.index - b.index);
    if (order === 'left') kept.sort((a, b) => a.box.x - b.box.x || a.index - b.index);
    if (order === 'largest') kept.sort((a, b) => b.box.area - a.box.area || a.index - b.index);
    return kept;
  }

  // A mask (RGBA w × h, white where the thing is) grown by `by` pixels, or shrunk by -by (ADetailer's dilate erode, a square
  // reach), in place: white or black, as SAM 3's masks are. Done as two passes of a running reach, a row and then a column.
  function grow(rgba, w, h, by) {
    if (!by) return rgba;
    const r = Math.abs(by), want = by > 0 ? 1 : 0; // grow: any white within reach makes white; shrink: any black makes black
    let on = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) on[i] = rgba[i * 4] > 127 ? 1 : 0;
    const pass1 = (src, len, lines, at) => {
      const out = new Uint8Array(w * h);
      for (let line = 0; line < lines; line++) {
        let last = -Infinity; // where `want` was last seen
        const next = new Int32Array(len).fill(2 ** 30);
        for (let i = len - 1, seen = 2 ** 30; i >= 0; i--) {
          if (src[at(line, i)] === want) seen = i;
          next[i] = seen;
        }
        for (let i = 0; i < len; i++) {
          if (src[at(line, i)] === want) last = i;
          const near = i - last <= r || next[i] - i <= r;
          out[at(line, i)] = near ? want : 1 - want;
        }
      }
      return out;
    };
    on = pass1(on, w, h, (line, i) => line * w + i);
    on = pass1(on, h, w, (line, i) => i * w + line);
    for (let i = 0; i < w * h; i++) {
      const v = on[i] ? 255 : 0;
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  }

  // grow, done only on the mask's box widened by the reach (a new array, black outside): the same pixels as grow on the whole
  // picture, since nothing past the reach changes, in a fortieth of the time for a face (optimizer 2026-12-11: 106 ms to 2.8 ms at
  // 2048 × 2048, on the page's thread, once per part).
  function growWithin(rgba, w, h, by) {
    const b = measure(rgba, w, h);
    if (!b || !by) return grow(new Uint8ClampedArray(rgba), w, h, by);
    const r = Math.abs(by);
    const x0 = Math.max(0, b.x - r), y0 = Math.max(0, b.y - r);
    const cw = Math.min(w, b.x + b.width + r) - x0, ch = Math.min(h, b.y + b.height + r) - y0;
    const crop = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) crop.set(rgba.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + cw) * 4), y * cw * 4);
    grow(crop, cw, ch, by);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    for (let y = 0; y < ch; y++) out.set(crop.subarray(y * cw * 4, (y + 1) * cw * 4), ((y0 + y) * w + x0) * 4);
    return out;
  }

  // A grey mask (RGBA, white where the part is) as the alpha of white, in place: what cuts the made part to its mask.
  function greyToAlpha(rgba) {
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i + 3] = rgba[i];
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 255;
    }
    return rgba;
  }

  // The infotext's record of the passes that ran (main/output.js detailPasses): their own settings, as numbers.
  const record = (checked) => checked.map((p) => {
    const out = { model: p.model, words: samWords(p.words), confidence: p.confidence, denoise: p.denoise, padding: p.padding, blur: p.blur, grow: p.grow, top: p.top };
    if (p.prompt.trim()) out.prompt = p.prompt;
    if (p.negative.trim()) out.negative = p.negative;
    if (p.steps !== null) out.steps = p.steps;
    if (p.cfg !== null) out.cfg = p.cfg;
    if (p.sampler) out.sampler = p.sampler;
    if (p.checkpoint) out.checkpoint = p.checkpoint;
    return out;
  });

  // A pass's name on its button, in the heading and in the progress line: its first word ("face"). Its number is the button's place
  // and in its hover text: with it, two passes did not fit their row (2026-12-11: "1 · f...").
  // The pattern starts at the colon: one that started with \s* took the square of a run of spaces in time (a PNG's ADetailer
  // words froze the page at every start; security review 2026-12-11).
  const label = (p) => String(p.words).split(',')[0].replace(/:\s*\d+\s*$/, '').trim() || 'new';

  const api = { MAX_PASSES, MOST_FOUND, NUMBERS, ORDERS, pass, defaults, settled, withPass, switchedOn, clean, oneModel, number, check, samWords, measure, pack, unpack, choose, grow, growWithin, greyToAlpha, record, label };
  root.BloomDetailForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

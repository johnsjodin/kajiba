// Pure planning for doing one thing to many files: what part of each image is
// kept, what size it gets, and what the new file is called. No browser APIs;
// runs in the page and in node tests. Functions never change their input.
//
// A job is { crop: { x, y, width, height } or null, scale: { mode, value } or
// null }. Scale modes: 'percent' (of the size), 'width' and 'height' (that
// side in pixels, the other in proportion), 'longest' (the longer side).
(function (root) {
  'use strict';

  const SCALE_MODES = ['percent', 'width', 'height', 'longest'];

  // Names are made safe by values.js, which the page loads first (in node it is fetched here).
  const Values = root.Values || require('./values.js');

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const whole = (v) => Math.round(Number(v));

  // A job fit to use, whatever came in. A part that makes no sense is left out.
  function clean(job, maxSide) {
    const j = job && typeof job === 'object' ? job : {};
    const out = { crop: null, scale: null };
    const c = j.crop;
    if (c && typeof c === 'object') {
      const x = whole(c.x);
      const y = whole(c.y);
      const width = whole(c.width);
      const height = whole(c.height);
      if ([x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width >= 1 && height >= 1) {
        out.crop = { x, y, width: Math.min(width, maxSide), height: Math.min(height, maxSide) };
      }
    }
    const s = j.scale;
    if (s && typeof s === 'object' && SCALE_MODES.includes(s.mode)) {
      const value = Number(s.value);
      if (Number.isFinite(value) && value > 0) {
        out.scale = { mode: s.mode, value: s.mode === 'percent' ? clamp(value, 1, 1000) : clamp(Math.round(value), 1, maxSide) };
      }
    }
    return out;
  }

  // What happens to one image: { crop: the part kept, width, height: the new
  // size }. Null when the crop rectangle lies outside the image or the image
  // has no size.
  function plan(width, height, job, maxSide) {
    if (!(width >= 1) || !(height >= 1)) return null;
    const j = clean(job, maxSide);
    let part = { x: 0, y: 0, width, height };
    if (j.crop) {
      if (j.crop.x >= width || j.crop.y >= height) return null;
      part = { x: j.crop.x, y: j.crop.y, width: Math.min(j.crop.width, width - j.crop.x), height: Math.min(j.crop.height, height - j.crop.y) };
    }
    let w = part.width;
    let h = part.height;
    if (j.scale) {
      let factor;
      if (j.scale.mode === 'percent') factor = j.scale.value / 100;
      else if (j.scale.mode === 'width') factor = j.scale.value / part.width;
      else if (j.scale.mode === 'height') factor = j.scale.value / part.height;
      else factor = j.scale.value / Math.max(part.width, part.height);
      // Kept in proportion also when a side would pass the largest size.
      factor = Math.min(factor, maxSide / part.width, maxSide / part.height);
      w = clamp(Math.round(part.width * factor), 1, maxSide);
      h = clamp(Math.round(part.height * factor), 1, maxSide);
    }
    return { crop: part, width: w, height: h };
  }

  // What becomes of one decoded picture of the batch: { plan } (see plan()),
  // or { note } saying why it is left out. `shown` is the file's name as the
  // notes call it.
  function fit(shown, width, height, job, maxSide) {
    const size = width + ' × ' + height;
    if (!(width >= 1 && height >= 1 && width <= maxSide && height <= maxSide)) return { note: shown + ' is too large (' + size + ')' };
    const planned = plan(width, height, job, maxSide);
    if (!planned) return { note: shown + ' (' + size + ') lies outside the crop rectangle' };
    return { plan: planned };
  }

  // The status line after a batch: how many of how many files were saved, in
  // which folder (its name), and what went wrong. `error` when anything did.
  function summary(saved, total, folder, notes) {
    const text = 'Saved ' + saved + ' of ' + total + (total === 1 ? ' file ' : ' files ') + 'in ' + folder
      + (notes.length ? '. ' + notes.join('. ') : '');
    return { text, error: notes.length > 0 };
  }

  // The name of the new file: the old name made safe as Values.baseName makes
  // it (no folder, no extension, no invisible or forbidden characters, not a
  // Windows device name), with an ending and the new extension; a number is
  // added when the name is taken. `used` is a Set of names in lower case, and
  // gets the new one.
  function name(original, ending, ext, used) {
    const base = Values.baseName(original);
    const tail = String(ending || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
    const suffix = '.' + (String(ext || 'png').replace(/[^A-Za-z0-9]/g, '').slice(0, 5) || 'png');
    let out = base + tail + suffix;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = base + tail + '-' + n + suffix;
    used.add(out.toLowerCase());
    return out;
  }

  // The names the app gives a layer itself: Layers.add ("Layer 3"), New mask
  // layer and a pasted picture. They say nothing about what is on the layer.
  const OWN_NAMES = /^(Layer \d+|Mask|Pasted image)$/;

  // What a layer's file is called by "Save each layer", before name() makes it
  // safe: the layer's own name. A layer that still has a name the app gave it
  // gets the picture's name in front, so that "Layer 2" from two pictures can be
  // told apart; a layer without a name is called after the picture. Putting the
  // picture's name in front of every layer doubled the names of pictures that
  // were dropped in as layers (anna-neutral-anna-smile.png).
  function layerBase(picture, layer) {
    const own = String(layer === undefined || layer === null ? '' : layer).trim();
    const of = String(picture === undefined || picture === null ? '' : picture);
    if (!own) return of;
    if (!OWN_NAMES.test(own)) return own;
    // The picture's part is shortened first, so that the layer's own name is
    // never what the length limit cuts (UX review 2026-11-22, L10).
    const room = Math.max(1, Values.MAX_BASE_NAME - Array.from(own).length - 1);
    return Array.from(of).slice(0, room).join('').replace(/[. ]+$/, '') + '-' + own;
  }

  const api = { SCALE_MODES, clean, plan, fit, summary, name, layerBase };
  root.Batch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

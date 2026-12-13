// The rules of References (docs/bloom-generate.md, etapp 5a): pictures an edit model takes in with the prompt, "image 1" and on.
// Pure, tested in node (tests/ref-form.test.js); the box is src/pictures.js. How many a workflow takes the main process says
// (main/derive.js takesReferences, `references` in the workflow's description): 0 for a workflow that takes none.
(function (root) {
  'use strict';

  // ComfyUI scales each to one megapixel (ImageScaleToTotalPixels); the page sends at most twice that, so that a large file is not
  // sent whole, and never makes one larger.
  const MOST_PIXELS = 2 * 1024 * 1024;

  const MOST_SIDE = 4096;

  // The size a picture of w × h is sent at: as it is, or smaller in its own shape to MOST_PIXELS and MOST_SIDE, at least 16 on each
  // side (main/runner.js takes 16 to 8192).
  function fit(w, h, most = MOST_PIXELS) {
    if (!(w > 0 && h > 0)) return null;
    const k = Math.min(1, Math.sqrt(most / (w * h)), MOST_SIDE / Math.max(w, h));
    return { width: Math.max(16, Math.round(w * k)), height: Math.max(16, Math.round(h * k)) };
  }

  // A file's name without its folder, for a caption; a long one is shortened in the middle.
  function shortName(name, most = 24) {
    const base = String(name || '').split(/[\\/]/).pop() || 'picture';
    return base.length <= most ? base : base.slice(0, most - 9) + '…' + base.slice(-8);
  }

  // The pictures that go with a run: none for a workflow that takes none, else the first `takes`.
  const sent = (refs, takes) => (takes ? refs.slice(0, takes).map((r) => r.url) : []);

  const api = { MOST_PIXELS, fit, shortName, sent };
  root.BloomRefForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

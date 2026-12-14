// The shown changes that are worked out as one call (light and colour with
// the filters, and the background removal), and what such a run may cost. The
// page and the worker (filters-worker.js) both load this file, so both do
// exactly the same. No browser APIs; runs in node tests too.
(function (root) {
  'use strict';

  const Adjust = root.Adjust || require('./adjust.js');
  const Filters = root.Filters || require('./filters.js');
  const Matte = root.Matte || require('./matte.js');

  // The most memory one run may need, in bytes: 2 GiB. A run that would need
  // more is refused before it starts. Blur at the largest size (8192 x 8192)
  // needs 4 GiB by bytes() below, and was measured at 4 to 5 GB in all
  // (review 2026-11-22); the renderer holds the layers, their snapshots and up
  // to 512 MB of undo history beside it, and running out of memory there
  // crashes the page and loses the unsaved picture. At 2 GiB blur and sharpen
  // work up to about 5800 x 5800, pixels up to about 6700 x 6700, noise,
  // scanlines and the background removal at every size.
  const LIMIT = 2 * 1024 * 1024 * 1024;

  const KINDS = {
    // Light and colour, then the filters on the layer so changed: { colour, filter }.
    look: {
      run(src, width, height, { colour, filter }, out) {
        if (Filters.isIdentity(filter)) Adjust.apply(src, colour, out);
        else Filters.apply(Adjust.isIdentity(colour) ? src : Adjust.apply(src, colour), width, height, filter, out);
        return null;
      },
      // With both, the layer with its light changed is one copy more, for the filters to read.
      bytes: (width, height, { colour, filter }) => Filters.bytes(width, height, filter)
        + (Filters.isIdentity(filter) || Adjust.isIdentity(colour) ? 0 : width * height * 4),
    },
    matte: {
      // The page also says how much of the layer the removal makes see-through.
      run(src, width, height, settings, out) {
        Matte.apply(src, width, height, settings, out);
        return Matte.count(out);
      },
      bytes: Matte.bytes,
    },
  };

  const known = (kind) => Object.prototype.hasOwnProperty.call(KINDS, kind);

  // Runs one kind on RGBA bytes into `out`, and returns what the page needs
  // beside the pixels: the background removal's count of see-through pixels
  // ({ clear, soft, solid }), or null.
  function run(kind, src, width, height, settings, out) {
    if (!known(kind)) throw new Error('There is no change called ' + kind);
    return KINDS[kind].run(src, width, height, settings, out);
  }

  // The memory a run needs, in bytes: what the kind holds while it works,
  // plus four copies of the layer's pixels at 4 bytes a pixel: the layer as it
  // was and the result, in the worker and again in the page.
  function bytes(kind, width, height, settings) {
    if (!known(kind)) return 0;
    return width * height * 16 + KINDS[kind].bytes(width, height, settings);
  }

  const api = { LIMIT, KINDS: Object.keys(KINDS), run, bytes };
  root.Work = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

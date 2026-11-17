// Pure mask maths on RGBA bytes: what is painted on a layer (its alpha) as a
// black and white picture for an inpainting tool, and as a cut-out of another
// layer. No browser APIs; runs in the page and in node tests. Functions never
// change their input.
(function (root) {
  'use strict';

  // The layer's alpha as an opaque grey picture: white where it is painted,
  // black where it is not (or the other way round). Returns `out` or a new array.
  function toImage(src, invert, out) {
    const dst = out || new Uint8ClampedArray(src.length);
    const n = src.length - (src.length % 4);
    for (let i = 0; i < n; i += 4) {
      const v = invert ? 255 - src[i + 3] : src[i + 3];
      dst[i] = v;
      dst[i + 1] = v;
      dst[i + 2] = v;
      dst[i + 3] = 255;
    }
    return dst;
  }

  // A layer with the mask's painted area cut out of it, or (keep) with only
  // that area left. Returns `out` or a new array; when the two do not have the
  // same length, a plain copy.
  function cut(src, mask, keep, out) {
    const dst = out || new Uint8ClampedArray(src.length);
    dst.set(src.subarray(0, dst.length));
    if (!mask || mask.length !== src.length) return dst;
    for (let i = 3; i < src.length; i += 4) {
      const m = keep ? mask[i] : 255 - mask[i];
      dst[i] = Math.round((src[i] * m) / 255);
    }
    return dst;
  }

  // How much of the layer is painted, in percent (half-painted pixels count by half).
  function coverage(src) {
    let sum = 0;
    let n = 0;
    for (let i = 3; i < src.length; i += 4) {
      sum += src[i];
      n++;
    }
    return n ? (sum / (n * 255)) * 100 : 0;
  }

  const api = { toImage, cut, coverage };
  root.Mask = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

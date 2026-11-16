// Pure background removal on RGBA bytes: pixels near one colour become
// transparent, either everywhere or only where they are connected to the
// image's edge, with a soft edge and the background colour taken out of the
// half-transparent pixels. No browser APIs; runs in the page and in node
// tests. Functions never change their input.
//
// Settings are { key: { r, g, b }, tolerance (0 to 100), softness (0 to 100),
// mode ('edges' or 'all'), clean (boolean) }. Tolerance and softness are
// distances from the key colour, in percent of the distance from black to white.
(function (root) {
  'use strict';

  const MODES = ['edges', 'all'];
  const FULL = Math.sqrt(3 * 255 * 255); // from black to white

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const byte = (v) => clamp(Math.round(Number(v)) || 0, 0, 255);

  function defaults() {
    return { key: { r: 255, g: 255, b: 255 }, tolerance: 10, softness: 10, mode: 'edges', clean: true };
  }

  // Settings fit to use, whatever came in.
  function clean(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const d = defaults();
    const k = s.key && typeof s.key === 'object' ? s.key : d.key;
    const num = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? clamp(Math.round(Number(v)), 0, 100) : fallback);
    return {
      key: { r: byte(k.r), g: byte(k.g), b: byte(k.b) },
      tolerance: num(s.tolerance, d.tolerance),
      softness: num(s.softness, d.softness),
      mode: MODES.includes(s.mode) ? s.mode : d.mode,
      clean: 'clean' in s ? !!s.clean : d.clean,
    };
  }

  // How far a colour is from the key, 0 (the same) to 100 (black against white).
  function distance(r, g, b, key) {
    const dr = r - key.r;
    const dg = g - key.g;
    const db = b - key.b;
    return (Math.sqrt(dr * dr + dg * dg + db * db) / FULL) * 100;
  }

  // How much of a pixel stays, 0 to 1: nothing within the tolerance, all of it
  // beyond tolerance + softness, and evenly in between.
  function keep(dist, tolerance, softness) {
    if (dist <= tolerance) return 0;
    if (softness <= 0 || dist >= tolerance + softness) return 1;
    return (dist - tolerance) / softness;
  }

  // The colour the edge of the image mostly has: the most common colour among
  // the pixels along the four sides that are not transparent. Null when there are none.
  function guessKey(src, width, height) {
    if (!(width > 0) || !(height > 0) || src.length < width * height * 4) return null;
    const bins = new Map();
    const take = (x, y) => {
      const i = (y * width + x) * 4;
      if (src[i + 3] < 128) return;
      const bin = ((src[i] >> 4) << 8) | ((src[i + 1] >> 4) << 4) | (src[i + 2] >> 4);
      const sum = bins.get(bin) || { n: 0, r: 0, g: 0, b: 0 };
      sum.n++;
      sum.r += src[i];
      sum.g += src[i + 1];
      sum.b += src[i + 2];
      bins.set(bin, sum);
    };
    for (let x = 0; x < width; x++) {
      take(x, 0);
      if (height > 1) take(x, height - 1);
    }
    for (let y = 1; y < height - 1; y++) {
      take(0, y);
      if (width > 1) take(width - 1, y);
    }
    let best = null;
    for (const sum of bins.values()) if (!best || sum.n > best.n) best = sum;
    return best ? { r: Math.round(best.r / best.n), g: Math.round(best.g / best.n), b: Math.round(best.b / best.n) } : null;
  }

  // The pixels that can be reached from the image's edge through pixels closer
  // to the key than `limit` (or already transparent), as 1s in a width x height table.
  function reachable(near, width, height) {
    const reached = new Uint8Array(width * height);
    const stack = new Int32Array(width * height);
    let top = 0;
    const seed = (i) => {
      if (near[i] && !reached[i]) {
        reached[i] = 1;
        stack[top++] = i;
      }
    };
    for (let x = 0; x < width; x++) {
      seed(x);
      seed((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
      seed(y * width);
      seed(y * width + width - 1);
    }
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      if (x > 0) seed(i - 1);
      if (x < width - 1) seed(i + 1);
      if (i >= width) seed(i - width);
      if (i < (height - 1) * width) seed(i + width);
    }
    return reached;
  }

  // The image with its background made transparent. Returns `out` (or a new
  // array of the same length). An image whose data does not fit its size comes
  // back unchanged.
  function apply(src, width, height, settings, out) {
    const dst = out || new Uint8ClampedArray(src.length);
    const n = width * height;
    if (!(width > 0) || !(height > 0) || !Number.isInteger(n) || src.length !== n * 4) {
      dst.set(src.subarray(0, dst.length));
      return dst;
    }
    const s = clean(settings);
    const limit = s.tolerance + s.softness;
    const dist = new Float32Array(n);
    const near = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      dist[p] = src[i + 3] === 0 ? 0 : distance(src[i], src[i + 1], src[i + 2], s.key);
      near[p] = dist[p] < limit || dist[p] <= s.tolerance ? 1 : 0;
    }
    const reached = s.mode === 'edges' ? reachable(near, width, height) : near;
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      const k = reached[p] ? keep(dist[p], s.tolerance, s.softness) : 1;
      if (k > 0 && k < 1 && s.clean) {
        // A half-kept pixel is the key colour mixed in: take that part out.
        dst[i] = clamp(Math.round((src[i] - (1 - k) * s.key.r) / k), 0, 255);
        dst[i + 1] = clamp(Math.round((src[i + 1] - (1 - k) * s.key.g) / k), 0, 255);
        dst[i + 2] = clamp(Math.round((src[i + 2] - (1 - k) * s.key.b) / k), 0, 255);
      } else {
        dst[i] = src[i];
        dst[i + 1] = src[i + 1];
        dst[i + 2] = src[i + 2];
      }
      dst[i + 3] = Math.round(src[i + 3] * k);
    }
    return dst;
  }

  // One image with the transparency of another on top of its own: a pixel is
  // as see-through as the more see-through of the two. Returns `out` (or a new
  // array); when the two do not have the same length, a plain copy.
  function copyAlpha(src, mask, out) {
    const dst = out || new Uint8ClampedArray(src.length);
    dst.set(src.subarray(0, dst.length));
    if (!mask || mask.length !== src.length) return dst;
    for (let i = 3; i < src.length; i += 4) dst[i] = Math.round((src[i] * mask[i]) / 255);
    return dst;
  }

  // How many pixels are fully transparent, half transparent and opaque.
  function count(data) {
    const c = { clear: 0, soft: 0, solid: 0 };
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] === 0) c.clear++;
      else if (data[i] === 255) c.solid++;
      else c.soft++;
    }
    return c;
  }

  const api = { MODES, defaults, clean, distance, keep, guessKey, reachable, apply, copyAlpha, count };
  root.Matte = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

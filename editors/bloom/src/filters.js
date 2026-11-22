// Pure simple filters on RGBA bytes: pixelate, blur, sharpen, noise and
// scanlines. No browser APIs; runs in the page and in node tests. Functions
// never change their input.
//
// Settings are { pixel (block size, 1 is off, up to 64), blur (radius in
// pixels, 0 to 50), sharpen (0 to 100), noise (0 to 100), scanlines (0 to
// 100, how dark), gap (every n-th row, 2 to 16), seed (for the noise) }.
// They are done in that order.
(function (root) {
  'use strict';

  const RANGES = { pixel: [1, 64, 1], blur: [0, 50, 0], sharpen: [0, 100, 0], noise: [0, 100, 0], scanlines: [0, 100, 0], gap: [2, 16, 3] };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function defaults() {
    const out = { seed: 1 };
    for (const key of Object.keys(RANGES)) out[key] = RANGES[key][2];
    return out;
  }

  // Settings fit to use, whatever came in.
  function clean(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const out = {};
    for (const key of Object.keys(RANGES)) {
      const [lo, hi, fallback] = RANGES[key];
      const v = Number(s[key]);
      out[key] = Number.isFinite(v) && s[key] !== null && s[key] !== '' ? clamp(Math.round(v), lo, hi) : fallback;
    }
    const seed = Number(s.seed);
    out.seed = Number.isFinite(seed) ? Math.abs(Math.round(seed)) % 2147483647 || 1 : 1;
    return out;
  }

  function isIdentity(settings) {
    const s = clean(settings);
    return s.pixel === 1 && s.blur === 0 && s.sharpen === 0 && s.noise === 0 && s.scanlines === 0;
  }

  // The colours times their alpha, as numbers: mixing pixels this way keeps a
  // transparent pixel's colour from leaking into its neighbours.
  function premultiplied(src) {
    const f = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3] / 255;
      f[i] = src[i] * a;
      f[i + 1] = src[i + 1] * a;
      f[i + 2] = src[i + 2] * a;
      f[i + 3] = src[i + 3];
    }
    return f;
  }

  function fromPremultiplied(f, dst) {
    for (let i = 0; i < f.length; i += 4) {
      const a = f[i + 3] / 255;
      dst[i] = a > 0 ? clamp(Math.round(f[i] / a), 0, 255) : 0;
      dst[i + 1] = a > 0 ? clamp(Math.round(f[i + 1] / a), 0, 255) : 0;
      dst[i + 2] = a > 0 ? clamp(Math.round(f[i + 2] / a), 0, 255) : 0;
      dst[i + 3] = clamp(Math.round(f[i + 3]), 0, 255);
    }
    return dst;
  }

  // Every block of size x size pixels gets the average of its pixels.
  function pixelate(f, width, height, size) {
    const out = new Float32Array(f.length);
    for (let by = 0; by < height; by += size) {
      for (let bx = 0; bx < width; bx += size) {
        const x1 = Math.min(width, bx + size);
        const y1 = Math.min(height, by + size);
        const sum = [0, 0, 0, 0];
        for (let y = by; y < y1; y++) {
          for (let x = bx; x < x1; x++) {
            const i = (y * width + x) * 4;
            for (let c = 0; c < 4; c++) sum[c] += f[i + c];
          }
        }
        const n = (x1 - bx) * (y1 - by);
        for (let y = by; y < y1; y++) {
          for (let x = bx; x < x1; x++) {
            const i = (y * width + x) * 4;
            for (let c = 0; c < 4; c++) out[i + c] = sum[c] / n;
          }
        }
      }
    }
    return out;
  }

  // One pass of a box blur along rows (step 4) or columns (step width * 4); the
  // edge pixels are repeated outwards.
  function boxPass(f, out, count, length, lineStep, pixelStep, radius) {
    const span = 2 * radius + 1;
    for (let line = 0; line < count; line++) {
      const base = line * lineStep;
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += f[base + clamp(k, 0, length - 1) * pixelStep + c];
        for (let p = 0; p < length; p++) {
          out[base + p * pixelStep + c] = sum / span;
          sum += f[base + clamp(p + radius + 1, 0, length - 1) * pixelStep + c] - f[base + clamp(p - radius, 0, length - 1) * pixelStep + c];
        }
      }
    }
  }

  // A soft blur: three box blurs each way come close to a Gaussian one.
  function blur(f, width, height, radius) {
    let a = f;
    let b = new Float32Array(f.length);
    const r = Math.max(1, Math.round(radius / 2));
    for (let pass = 0; pass < 3; pass++) {
      boxPass(a, b, height, width, width * 4, 4, r);
      const next = a === f ? new Float32Array(f.length) : a;
      boxPass(b, next, width, height, 4, width * 4, r);
      a = next;
    }
    return a;
  }

  // A small, fast random number generator with a seed, so that the same
  // settings give the same noise every time.
  function random(seed) {
    let t = seed >>> 0;
    return () => {
      t = (t + 0x6d2b79f5) >>> 0;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  // The filters applied to an image. Returns `out` (or a new array of the same
  // length). An image whose data does not fit its size comes back unchanged.
  function apply(src, width, height, settings, out) {
    const dst = out || new Uint8ClampedArray(src.length);
    const n = width * height;
    const s = clean(settings);
    if (!(width > 0) || !(height > 0) || !Number.isInteger(n) || src.length !== n * 4 || isIdentity(s)) {
      dst.set(src.subarray(0, dst.length));
      return dst;
    }
    let f = premultiplied(src);
    if (s.pixel > 1) f = pixelate(f, width, height, s.pixel);
    if (s.blur > 0) f = blur(f, width, height, s.blur);
    if (s.sharpen > 0) {
      // Unsharp mask: what a slight blur took away is added back, and more.
      const soft = blur(f, width, height, 2);
      const k = s.sharpen / 50;
      const sharp = new Float32Array(f.length);
      for (let i = 0; i < f.length; i += 4) {
        const a = f[i + 3];
        for (let c = 0; c < 3; c++) sharp[i + c] = clamp(f[i + c] + k * (f[i + c] - soft[i + c]), 0, a);
        sharp[i + 3] = a;
      }
      f = sharp;
    }
    fromPremultiplied(f, dst);
    if (s.noise > 0) {
      const next = random(s.seed);
      const reach = (s.noise / 100) * 128;
      for (let i = 0; i < dst.length; i += 4) {
        const d = (next() - 0.5) * 2 * reach;
        if (dst[i + 3] === 0) continue;
        dst[i] = clamp(Math.round(dst[i] + d), 0, 255);
        dst[i + 1] = clamp(Math.round(dst[i + 1] + d), 0, 255);
        dst[i + 2] = clamp(Math.round(dst[i + 2] + d), 0, 255);
      }
    }
    if (s.scanlines > 0) {
      const keep = 1 - s.scanlines / 100;
      for (let y = s.gap - 1; y < height; y += s.gap) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          dst[i] = Math.round(dst[i] * keep);
          dst[i + 1] = Math.round(dst[i + 1] * keep);
          dst[i + 2] = Math.round(dst[i + 2] * keep);
        }
      }
    }
    return dst;
  }

  // The most memory apply() holds at once besides its input and output, in
  // bytes: its copies of the image as numbers (16 bytes a pixel each). Every
  // filter needs the premultiplied copy; pixelate makes a second one while it
  // reads the first; blur keeps its input and works between two more, and so
  // does sharpen (a slight blur, then the sharpened copy beside the two). The
  // copies a step lets go of are not counted: the next one can take their place.
  function bytes(width, height, settings) {
    const s = clean(settings);
    if (isIdentity(s)) return 0;
    const copies = s.blur > 0 || s.sharpen > 0 ? 3 : s.pixel > 1 ? 2 : 1;
    return width * height * 16 * copies;
  }

  const api = { RANGES, defaults, clean, isIdentity, apply, random, bytes };
  root.Filters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

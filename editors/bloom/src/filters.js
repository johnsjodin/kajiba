// Pure simple filters on RGBA bytes: pixelate, flatten colours, blur,
// sharpen, noise and scanlines. No browser APIs; runs in the page and in node
// tests. Functions never change their input.
//
// Settings are { pixel (block size, 1 is off, up to 64), flatten (tolerance,
// 0 is off, up to 50), edges (flatten keeps outlines, true unless false),
// blur (radius in pixels, 0 to 50), sharpen (0 to 100), noise (0 to 100),
// scanlines (0 to 100, how dark), gap (every n-th row, 2 to 16), seed (for
// the noise) }. They are done in that order.
(function (root) {
  'use strict';

  const RANGES = { pixel: [1, 64, 1], flatten: [0, 50, 0], blur: [0, 50, 0], sharpen: [0, 100, 0], noise: [0, 100, 0], scanlines: [0, 100, 0], gap: [2, 16, 3] };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function defaults() {
    const out = { seed: 1, edges: true };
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
    out.edges = s.edges !== false; // edge protection is on unless it is turned off
    return out;
  }

  function isIdentity(settings) {
    const s = clean(settings);
    return s.pixel === 1 && s.flatten === 0 && s.blur === 0 && s.sharpen === 0 && s.noise === 0 && s.scanlines === 0;
  }

  // ---- Flatten colours (John, 2026-11-22) ----
  // A generated picture has many shades of what should be one colour (twenty
  // blacks, a white background with noise). Colours nearer each other than
  // `tolerance` become one: the picture's colours are taken, the most common
  // first, and each joins the first group whose first colour is within the
  // tolerance or starts a group of its own; every pixel then gets its group's
  // mean colour. A group is measured from its first colour, not from its
  // nearest member, so a smooth gradient becomes bands rather than one colour.
  //
  // With `edges`, each pixel first looks at its eight neighbours: where half
  // or more of them are within the tolerance of it, it is a surface and gets
  // all of it (also right at the surface's border); where a quarter or fewer
  // are, it is a pixel between two colours, on an outline, and keeps its
  // colour; between the two the tolerance shrinks. Outline pixels do not shape
  // the groups either. So noise goes, and the mixed pixels of an outline stay.
  // Without `edges` every pixel is flattened (pixel art).
  //
  // The tolerance is 0 to 100, where 100 is the distance from black to white
  // (as Background's). The see-through stays as it was; a pixel that is wholly
  // see-through is left alone. `src` is RGBA bytes; returns new bytes.
  const FULL = Math.sqrt(3) * 255;

  function flatten(src, width, height, tolerance, edges) {
    const dst = Uint8ClampedArray.from(src);
    const T = (clamp(Number(tolerance) || 0, 0, 100) / 100) * FULL;
    const n = width * height;
    if (!(T > 0) || src.length !== n * 4) return dst;
    const dist = (r, g, b, r2, g2, b2) => Math.sqrt((r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2);

    // Each pixel's own tolerance.
    const own = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      if (src[i + 3] === 0) continue;
      if (!edges) {
        own[p] = T;
        continue;
      }
      const x = p % width;
      const y = (p - x) / width;
      let near = 0;
      let all = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if ((dx === 0 && dy === 0) || xx < 0 || xx >= width) continue;
          const j = (yy * width + xx) * 4;
          if (src[j + 3] === 0) continue;
          all++;
          if (dist(src[i], src[i + 1], src[i + 2], src[j], src[j + 1], src[j + 2]) <= T) near++;
        }
      }
      // Half or more of the neighbours like it: a surface, also right at its
      // border (five of eight along a straight edge). A quarter or fewer: a
      // pixel between two colours (two of eight, the ones along the outline).
      const share = all ? near / all : 1;
      own[p] = share >= 0.5 ? T : share <= 0.25 ? 0 : T * ((share - 0.25) / 0.25);
    }

    // The colours, each weighted by how much of a surface its pixels are.
    const weight = new Map();
    for (let p = 0; p < n; p++) {
      if (!(own[p] > 0)) continue;
      const i = p * 4;
      const key = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
      weight.set(key, (weight.get(key) || 0) + own[p] / T);
    }
    // The groups are started from the densest colours: noise spreads a surface
    // over many nearly equal colours, so a colour counts the pixels in its
    // small neighbourhood of colours (bins half the tolerance wide), not only
    // its own. Otherwise an outline of one exact grey outranks a noisy black.
    const bin = Math.max(1, Math.floor(T / Math.sqrt(3) / 2));
    const binOf = (key) => Math.floor((key >> 16) / bin) + ',' + Math.floor(((key >> 8) & 255) / bin) + ',' + Math.floor((key & 255) / bin);
    const density = new Map();
    for (const [key, w] of weight) density.set(binOf(key), (density.get(binOf(key)) || 0) + w);
    const colours = [...weight].sort((a, b) => density.get(binOf(b[0])) - density.get(binOf(a[0])) || b[1] - a[1] || a[0] - b[0]);

    // Groups, found through a grid of cells as wide as the tolerance.
    const cell = (v) => Math.floor(v / T);
    const cellKey = (cr, cg, cb) => cr + ',' + cg + ',' + cb;
    const nearby = (grid, r, g, b) => {
      const out = [];
      const cr = cell(r); const cg = cell(g); const cb = cell(b);
      for (let a = -1; a <= 1; a++) for (let e = -1; e <= 1; e++) for (let f = -1; f <= 1; f++) {
        const list = grid.get(cellKey(cr + a, cg + e, cb + f));
        if (list) for (const k of list) out.push(k);
      }
      return out;
    };
    const groups = [];
    const firsts = new Map();
    const groupOf = new Map(); // a colour of a surface, and the group it joined
    for (const [key, w] of colours) {
      const r = key >> 16; const g = (key >> 8) & 255; const b = key & 255;
      let found = null;
      for (const k of nearby(firsts, r, g, b)) {
        const c = groups[k];
        if (dist(r, g, b, c.r, c.g, c.b) <= T && (found === null || k < found)) found = k;
      }
      if (found === null) {
        found = groups.length;
        groups.push({ r, g, b, sr: 0, sg: 0, sb: 0, w: 0 });
        const ck = cellKey(cell(r), cell(g), cell(b));
        (firsts.get(ck) || firsts.set(ck, []).get(ck)).push(found);
      }
      const c = groups[found];
      c.sr += r * w; c.sg += g * w; c.sb += b * w; c.w += w;
      groupOf.set(key, found);
    }
    const means = new Map();
    groups.forEach((c, k) => {
      c.mr = Math.round(c.sr / c.w); c.mg = Math.round(c.sg / c.w); c.mb = Math.round(c.sb / c.w);
      const ck = cellKey(cell(c.mr), cell(c.mg), cell(c.mb));
      (means.get(ck) || means.set(ck, []).get(ck)).push(k);
    });

    // A pixel of a surface gets its colour's group; one with less tolerance
    // (near an outline) the nearest group colour within what it has, if any.
    for (let p = 0; p < n; p++) {
      const t = own[p];
      if (!(t > 0)) continue;
      const i = p * 4;
      if (t >= T) {
        const k = groupOf.get((src[i] << 16) | (src[i + 1] << 8) | src[i + 2]);
        dst[i] = groups[k].mr; dst[i + 1] = groups[k].mg; dst[i + 2] = groups[k].mb;
        continue;
      }
      let best = -1;
      let bestD = Infinity;
      for (const k of nearby(means, src[i], src[i + 1], src[i + 2])) {
        const c = groups[k];
        const d = dist(src[i], src[i + 1], src[i + 2], c.mr, c.mg, c.mb);
        if (d <= t && (d < bestD || (d === bestD && k < best))) { best = k; bestD = d; }
      }
      if (best < 0) continue;
      dst[i] = groups[best].mr; dst[i + 1] = groups[best].mg; dst[i + 2] = groups[best].mb;
    }
    return dst;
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
    if (s.flatten > 0) {
      // On the colours as they are (not times their alpha), and back.
      const plain = new Uint8ClampedArray(src.length);
      fromPremultiplied(f, plain);
      f = premultiplied(flatten(plain, width, height, s.flatten, s.edges));
    }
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
    // Flatten holds the colours as bytes twice and a tolerance a pixel (12
    // bytes), with the premultiplied copy it makes: one copy more is enough.
    return width * height * 16 * (copies + (s.flatten > 0 ? 1 : 0));
  }

  const api = { RANGES, defaults, clean, isIdentity, apply, random, bytes, flatten };
  root.Filters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

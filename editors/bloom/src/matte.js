// Pure background removal on RGBA bytes: pixels within a tolerance of one
// colour become transparent, either everywhere or only where they are
// connected to the image's border; the pixels right next to what was removed
// (the figure's outline) fade out by how near the colour they are, and the
// background colour is taken out of them. No browser APIs; runs in the page and in node
// tests. Functions never change their input.
//
// Settings are { key: { r, g, b }, tolerance (0 to 100), softness (0 to 100),
// mode ('edges' or 'all'), clean (boolean) }. Tolerance and softness are
// distances from the key colour, in percent of the distance from black to
// white. Softness only ever touches the two pixels nearest to what was
// removed: a part of the figure that is nearly the background's colour is
// not thinned out by it.
(function (root) {
  'use strict';

  const MODES = ['edges', 'all'];
  const FULL = Math.sqrt(3 * 255 * 255); // from black to white

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const byte = (v) => clamp(Math.round(Number(v)) || 0, 0, 255);

  function defaults() {
    return { key: { r: 255, g: 255, b: 255 }, tolerance: 3, softness: 10, mode: 'edges', clean: true };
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

  // The colour the border of the image has: the most common colour among the
  // pixels along the four sides, if it covers at least a quarter of the
  // border. Null otherwise: a border that is mostly see-through, or has no
  // colour in common, has no background colour to give (a few pixels of the
  // figure that happen to touch the border are not one).
  function guessKey(src, width, height) {
    if (!(width > 0) || !(height > 0) || src.length < width * height * 4) return null;
    const bins = new Map();
    let border = 0;
    const take = (x, y) => {
      const i = (y * width + x) * 4;
      border++;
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
    if (!best || best.n < border / 4) return null;
    return { r: Math.round(best.r / best.n), g: Math.round(best.g / best.n), b: Math.round(best.b / best.n) };
  }

  // The pixels that can be reached from the image's border through pixels
  // marked in `near`, as 1s in a width x height table.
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

  const RIM_MARGIN = 5;   // a purer neighbour is at least this much further from the key
  const RIM_OFF_LINE = 4; // how far from the line key-to-neighbour a pixel may be and still count as a mix
  const RIM_FADED = 0.95;

  // How much of each pixel along the outline is figure, 0 to 1 (1 everywhere
  // else). An outline pixel of a drawn or rendered figure is the figure's
  // colour mixed with the background's; when a neighbour within two pixels is
  // further from the key and the pixel lies on the line from the key to that
  // neighbour, the pixel's place on the line is how much of it is figure.
  // Only the pixel next to what was removed is looked at, and the one behind
  // it if the first one faded and it fades less: a rim is one or two pixels.
  // `mark` is 1 where a pixel was removed.
  function rimAlpha(src, width, height, key, mark, dist) {
    const n = width * height;
    const alpha = new Float32Array(n).fill(1);
    const touches = (p, test) => {
      const x = p % width;
      const y = (p - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (test(ny * width + nx)) return true;
        }
      }
      return false;
    };
    const unmix = (p) => {
      const i = p * 4;
      const cr = src[i] - key.r;
      const cg = src[i + 1] - key.g;
      const cb = src[i + 2] - key.b;
      const x = p % width;
      const y = (p - x) / width;
      let best = 1;
      let bestDist = -1;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const q = ny * width + nx;
          if (mark[q] === 1 || src[q * 4 + 3] === 0 || !(dist[q] > dist[p] + RIM_MARGIN) || dist[q] <= bestDist) continue;
          const fr = src[q * 4] - key.r;
          const fg = src[q * 4 + 1] - key.g;
          const fb = src[q * 4 + 2] - key.b;
          const a = (cr * fr + cg * fg + cb * fb) / (fr * fr + fg * fg + fb * fb);
          if (!(a > 0 && a < 1)) continue;
          const off = (Math.sqrt((cr - a * fr) ** 2 + (cg - a * fg) ** 2 + (cb - a * fb) ** 2) / FULL) * 100;
          if (off > RIM_OFF_LINE) continue;
          best = a;
          bestDist = dist[q];
        }
      }
      return best;
    };
    // The rings are marked in a typed array, not listed: an image of thin
    // stripes in the key colour makes nearly every pixel outline, and lists of
    // that many numbers took gigabytes the memory guard did not count (security
    // review 2026-11-22).
    const isFirst = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      if (mark[p] === 1 || src[p * 4 + 3] === 0 || !touches(p, (q) => mark[q] === 1)) continue;
      isFirst[p] = 1;
      alpha[p] = unmix(p);
    }
    // The second ring reads only the first ring's alpha, so its own can be written straight away.
    for (let p = 0; p < n; p++) {
      if (mark[p] === 1 || isFirst[p] || src[p * 4 + 3] === 0) continue;
      let lowest = 1;
      touches(p, (q) => {
        if (isFirst[q] && alpha[q] < lowest) lowest = alpha[q];
        return false;
      });
      if (lowest >= RIM_FADED) continue;
      const a = unmix(p);
      if (a > lowest) alpha[p] = a;
    }
    return alpha;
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
    const within = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      // A pixel that is already transparent counts as background.
      dist[p] = src[i + 3] === 0 ? 0 : distance(src[i], src[i + 1], src[i + 2], s.key);
      within[p] = dist[p] <= s.tolerance ? 1 : 0;
    }
    // 1: removed. 2 and 3: the first and second pixel out from what was
    // removed, if within the soft reach; they fade. 0: kept whole.
    const mark = s.mode === 'edges' ? reachable(within, width, height) : within;
    if (s.softness > 0) {
      for (let ring = 2; ring <= 3; ring++) {
        for (let p = 0; p < n; p++) {
          if (mark[p] || !(dist[p] < limit)) continue;
          const x = p % width;
          const y = (p - x) / width;
          let touches = false;
          for (let dy = -1; dy <= 1 && !touches; dy++) {
            for (let dx = -1; dx <= 1 && !touches; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              const m = mark[ny * width + nx];
              touches = m >= 1 && m < ring;
            }
          }
          if (touches) mark[p] = ring;
        }
      }
    }
    const rim = s.softness > 0 ? rimAlpha(src, width, height, s.key, mark, dist) : null;
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      let k = mark[p] === 1 ? 0 : mark[p] ? keep(dist[p], s.tolerance, s.softness) : 1;
      if (rim && rim[p] < k) k = rim[p];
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

  // One image cut by a grey mask (Background with a model: the mask a model found, white where the figure is): a pixel keeps as
  // much of its alpha as the mask is light there. The mask's ends are taken as whole: BiRefNet says 252 to 254 for a third of a
  // fox's picture, all inside the fox, and 1 to 3 in specks of the sky (measured 2026-12-11), so the figure would be a little
  // see-through and the background never quite clear. Returns `out` (or a new array); when the two do not have the same length, a
  // plain copy.
  const GREY_SOLID = 252, GREY_CLEAR = 3;
  function cutByGrey(src, grey, out) {
    const dst = out || new Uint8ClampedArray(src.length);
    dst.set(src.subarray(0, dst.length));
    if (!grey || grey.length !== src.length) return dst;
    for (let i = 3; i < src.length; i += 4) {
      const g = grey[i - 3];
      dst[i] = g >= GREY_SOLID ? src[i] : g <= GREY_CLEAR ? 0 : Math.round((src[i] * g) / 255);
    }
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

  // The memory apply() needs besides its input and output, in bytes: the
  // distance of every pixel (4 bytes) and whether it is within the tolerance
  // (1); from the border inwards, the table of what was reached (1) and the
  // flood fill's stack (4); with a soft edge, the rim's alpha (4) and a mark
  // for its first ring (1). Nothing else grows with the image: the rings are
  // marks in that array, not lists.
  function bytes(width, height, settings) {
    const s = clean(settings);
    const perPixel = 5 + (s.mode === 'edges' ? 5 : 0) + (s.softness > 0 ? 5 : 0);
    return width * height * perPixel;
  }

  const api = { MODES, defaults, clean, distance, keep, guessKey, reachable, apply, copyAlpha, cutByGrey, count, bytes };
  root.Matte = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

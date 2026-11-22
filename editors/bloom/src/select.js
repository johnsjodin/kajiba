// Pure selection geometry: a selection is an outline, a list of points { x, y }
// in image pixels (a rectangle is four of them), and moving, turning and
// scaling it is a matrix. No browser APIs; runs in the page and in node tests.
// Functions never change their input.
//
// A transform is { angle (degrees, clockwise on screen), scale (1 is as it
// was), dx, dy (pixels) }, done around the centre of the outline's bounds.
// A matrix is [a, b, c, d, e, f], the order canvas setTransform takes.
(function (root) {
  'use strict';

  const MAX_POINTS = 2000;
  const MIN_SCALE = 0.05;
  const MAX_SCALE = 10;
  const MAX_SHIFT = 20000;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // The rectangle dragged from a to b as an outline, kept inside the image.
  // Null when it covers no whole pixel.
  function rect(a, b, width, height) {
    const x0 = clamp(Math.round(Math.min(a.x, b.x)), 0, width);
    const y0 = clamp(Math.round(Math.min(a.y, b.y)), 0, height);
    const x1 = clamp(Math.round(Math.max(a.x, b.x)), 0, width);
    const y1 = clamp(Math.round(Math.max(a.y, b.y)), 0, height);
    if (!(x1 - x0 >= 1) || !(y1 - y0 >= 1)) return null;
    return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }

  function all(width, height) {
    return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  }

  // Twice the signed area (shoelace).
  function area2(points) {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const q = points[(i + 1) % points.length];
      sum += p.x * q.y - q.x * p.y;
    }
    return sum;
  }

  function area(points) {
    return Math.abs(area2(points)) / 2;
  }

  // A freehand outline fit to use: real numbers only, kept inside the image,
  // no point twice in a row, not more points than MAX_POINTS (every n-th is
  // kept), and enclosing at least one pixel. Otherwise null.
  function lasso(points, width, height) {
    if (!Array.isArray(points)) return null;
    let out = [];
    for (const p of points) {
      if (!p || typeof p !== 'object') continue;
      const x = Number(p.x);
      const y = Number(p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const q = { x: clamp(x, 0, width), y: clamp(y, 0, height) };
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - q.x) < 0.5 && Math.abs(last.y - q.y) < 0.5) continue;
      out.push(q);
    }
    if (out.length > MAX_POINTS) {
      const step = Math.ceil(out.length / MAX_POINTS);
      out = out.filter((_, i) => i % step === 0);
    }
    return out.length >= 3 && area(out) >= 1 ? out : null;
  }

  function bounds(points) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of points) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  function centre(points) {
    const b = bounds(points);
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }

  // A transform fit to use, whatever came in.
  function cleanTransform(t) {
    const s = t && typeof t === 'object' ? t : {};
    const num = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : fallback);
    let angle = num(s.angle, 0) % 360;
    if (angle > 180) angle -= 360;
    if (angle <= -180) angle += 360;
    return {
      angle: Math.round(angle * 10) / 10,
      scale: clamp(num(s.scale, 1), MIN_SCALE, MAX_SCALE),
      dx: clamp(Math.round(num(s.dx, 0)), -MAX_SHIFT, MAX_SHIFT),
      dy: clamp(Math.round(num(s.dy, 0)), -MAX_SHIFT, MAX_SHIFT),
    };
  }

  function isIdentity(t) {
    const c = cleanTransform(t);
    return c.angle === 0 && c.scale === 1 && c.dx === 0 && c.dy === 0;
  }

  // The matrix that turns and scales around cx, cy and then shifts.
  function matrix(t, cx, cy) {
    const c = cleanTransform(t);
    const rad = (c.angle * Math.PI) / 180;
    const cos = Math.cos(rad) * c.scale;
    const sin = Math.sin(rad) * c.scale;
    return [cos, sin, -sin, cos, cx + c.dx - cos * cx + sin * cy, cy + c.dy - sin * cx - cos * cy];
  }

  function applyMatrix(m, p) {
    return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
  }

  // The outline after the transform, around its own centre.
  function transform(points, t) {
    const c = centre(points);
    const m = matrix(t, c.x, c.y);
    return points.map((p) => applyMatrix(m, p));
  }

  // ---- A selection of several outlines ----
  // A selection is { rings, feather }: `rings` is a list of outlines, filled
  // even-odd, so an outline inside another is a hole (the Wand's region round a
  // gap between an arm and a body). A rectangle or a lasso is one ring.

  // Every point of every ring, for bounds and centre.
  const flat = (rings) => [].concat(...rings);

  // Whether point (x, y) is inside the rings (even-odd, as the canvas fills them).
  function contains(rings, x, y) {
    let inside = false;
    for (const points of rings) {
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i];
        const b = points[j];
        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      }
    }
    return inside;
  }

  // The rings moved, turned and scaled together, round the centre of them all.
  function transformRings(rings, t) {
    const c = centre(flat(rings));
    const m = matrix(t, c.x, c.y);
    return rings.map((points) => points.map((p) => applyMatrix(m, p)));
  }

  // The outline of a mask (1 where selected, `width` x `height`), as rings
  // along the pixels' edges: filled even-odd they cover exactly the pixels of
  // the mask. Points where the outline goes straight on are left out.
  function outline(mask, width, height) {
    const at = (x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] > 0;
    // Each edge between a selected pixel and one that is not, as a step from
    // corner to corner with the selected pixel on its right (y downwards).
    const next = new Map(); // corner key -> list of the corners an edge goes on to
    const key = (x, y) => y * (width + 1) + x;
    const add = (x0, y0, x1, y1) => {
      const k = key(x0, y0);
      (next.get(k) || next.set(k, []).get(k)).push(key(x1, y1));
    };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!at(x, y)) continue;
        if (!at(x, y - 1)) add(x, y, x + 1, y);           // top, left to right
        if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);   // right, downwards
        if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);   // bottom, right to left
        if (!at(x - 1, y)) add(x, y + 1, x, y);           // left, upwards
      }
    }
    const corner = (k) => ({ x: k % (width + 1), y: Math.floor(k / (width + 1)) });
    const rings = [];
    for (const [startKey] of next) {
      while ((next.get(startKey) || []).length) {
        const ring = [];
        let k = startKey;
        do {
          const list = next.get(k);
          const to = list.pop();
          if (!list.length) next.delete(k);
          ring.push(corner(k));
          k = to;
        } while (k !== startKey && next.has(k));
        // Corners where the outline goes straight on say nothing.
        const kept = ring.filter((p, i) => {
          const a = ring[(i + ring.length - 1) % ring.length];
          const b = ring[(i + 1) % ring.length];
          return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
        });
        if (kept.length >= 4) rings.push(kept);
      }
    }
    return rings;
  }

  // The pixels the rings cover, as a mask (1 inside, even-odd), a pixel
  // counted by its centre: row by row, between the crossings of the outlines.
  function rasterize(rings, width, height) {
    const mask = new Uint8Array(width * height);
    const edges = [];
    for (const points of rings) {
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) edges.push([points[j], points[i]]);
    }
    for (let y = 0; y < height; y++) {
      const cy = y + 0.5;
      const xs = [];
      for (const [a, b] of edges) {
        if ((a.y > cy) !== (b.y > cy)) xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, Math.ceil(xs[k] - 0.5));
        const x1 = Math.min(width - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
        for (let x = x0; x <= x1; x++) mask[y * width + x] = 1;
      }
    }
    return mask;
  }

  // Two masks of one size together: 'add' (either), 'take' (the first without the second).
  function combine(a, b, mode) {
    const out = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = mode === 'take' ? (a[i] && !b[i] ? 1 : 0) : (a[i] || b[i] ? 1 : 0);
    return out;
  }

  // The pixels like the one at (x, y), for the Wand and the Bucket: a mask, 1
  // where a pixel's colour and see-through are within `tolerance` of it (0 to
  // 100, where 100 is the distance from black to white, as Background's).
  // With `contiguous` only those joined to it, side by side; otherwise every
  // one in the layer. `data` is RGBA bytes. Null when (x, y) is off the picture.
  const FULL = Math.sqrt(3) * 255;
  function similar(data, width, height, x, y, tolerance, contiguous) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (!(x >= 0 && y >= 0 && x < width && y < height)) return null;
    const t = clamp(Number(tolerance) || 0, 0, 100);
    // Compared squared, with room for rounding: black from white is exactly 100 (L6).
    const limit2 = ((t / 100) * FULL) ** 2 + 1e-6;
    const s = (y * width + x) * 4;
    const like = (p) => {
      if (t >= 100) return true; // 100 takes everything, see-through too
      const i = p * 4;
      const dr = data[i] - data[s]; const dg = data[i + 1] - data[s + 1];
      const db = data[i + 2] - data[s + 2]; const da = data[i + 3] - data[s + 3];
      return dr * dr + dg * dg + db * db + da * da <= limit2;
    };
    const mask = new Uint8Array(width * height);
    if (!contiguous) {
      for (let p = 0; p < width * height; p++) if (like(p)) mask[p] = 1;
      return mask;
    }
    const stack = [y * width + x];
    mask[stack[0]] = 1;
    while (stack.length) {
      const p = stack.pop();
      const px = p % width;
      for (const q of [px > 0 ? p - 1 : -1, px < width - 1 ? p + 1 : -1, p - width, p + width]) {
        if (q < 0 || q >= width * height || mask[q] || !like(q)) continue;
        mask[q] = 1;
        stack.push(q);
      }
    }
    return mask;
  }

  // Whether a brush or eraser stroke at image point `p` would change the
  // layer: not on a hidden layer, and with a selection only inside it (its soft
  // edge, `feather` pixels, counts as inside). Where it would not, the pointer
  // shows not-allowed (John, 2026-11-22: the eraser seemed broken outside a selection).
  function paints(sel, p, layerShown) {
    if (!layerShown || !p) return false;
    if (!sel) return true;
    if (contains(sel.rings, p.x, p.y)) return true;
    const f = sel.feather || 0;
    return f > 0 && [[f, 0], [-f, 0], [0, f], [0, -f]].some(([dx, dy]) => contains(sel.rings, p.x + dx, p.y + dy));
  }

  const api = {
    MAX_POINTS, MIN_SCALE, MAX_SCALE, rect, all, area, lasso, bounds, centre,
    cleanTransform, isIdentity, matrix, applyMatrix, transform, flat, contains, transformRings, outline, rasterize, combine, similar, paints,
  };
  root.Select = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

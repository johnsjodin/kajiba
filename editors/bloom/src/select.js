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

  // Whether point (x, y) is inside the outline (even-odd, as the canvas fills it).
  function contains(points, x, y) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i];
      const b = points[j];
      if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  // Whether a brush or eraser stroke at image point `p` would change the
  // layer: not on a hidden layer, and with a selection only inside it (its soft
  // edge, `feather` pixels, counts as inside). Where it would not, the pointer
  // shows not-allowed (John, 2026-11-22: the eraser seemed broken outside a selection).
  function paints(sel, p, layerShown) {
    if (!layerShown || !p) return false;
    if (!sel) return true;
    if (contains(sel.points, p.x, p.y)) return true;
    const f = sel.feather || 0;
    return f > 0 && [[f, 0], [-f, 0], [0, f], [0, -f]].some(([dx, dy]) => contains(sel.points, p.x + dx, p.y + dy));
  }

  const api = {
    MAX_POINTS, MIN_SCALE, MAX_SCALE, rect, all, area, lasso, bounds, centre,
    cleanTransform, isIdentity, matrix, applyMatrix, transform, contains, paints,
  };
  root.Select = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Pure geometry: crop rectangles, sizes, the view (zoom and pan) and where a
// brush stroke puts its stamps. No browser APIs; runs in the page and in node
// tests. Functions never change their input.
//
// A view is { zoom, x, y }: the image's top left corner sits at x, y on the
// screen, and one image pixel is `zoom` screen pixels.
(function (root) {
  'use strict';

  const MIN_ZOOM = 0.05;
  const MAX_ZOOM = 32;
  const MAX_STAMPS = 20000;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clampInt = (v, lo, hi) => clamp(Math.round(Number(v)) || 0, lo, hi);

  // The whole pixels covered by dragging from a to b, kept inside the image.
  // Null when nothing is covered.
  function rectFromPoints(a, b, width, height) {
    const x0 = clamp(Math.floor(Math.min(a.x, b.x)), 0, width);
    const y0 = clamp(Math.floor(Math.min(a.y, b.y)), 0, height);
    const x1 = clamp(Math.ceil(Math.max(a.x, b.x)), 0, width);
    const y1 = clamp(Math.ceil(Math.max(a.y, b.y)), 0, height);
    if (!(x1 - x0 >= 1) || !(y1 - y0 >= 1)) return null;
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }

  // A rectangle typed as numbers, made to fit: the corner wins, the size gives way.
  function clampRect(rect, width, height) {
    const x = clampInt(rect.x, 0, width - 1);
    const y = clampInt(rect.y, 0, height - 1);
    return { x, y, width: clampInt(rect.width, 1, width - x), height: clampInt(rect.height, 1, height - y) };
  }

  // A new size with the same proportions, when one side ('width' or 'height') is set.
  function fitSize(width, height, side, value, maxSide) {
    if (side === 'height') {
      const h = clampInt(value, 1, maxSide);
      return { width: clampInt((h * width) / height, 1, maxSide), height: h };
    }
    const w = clampInt(value, 1, maxSide);
    return { width: w, height: clampInt((w * height) / width, 1, maxSide) };
  }

  // The canvas grown by whole pixels on each side: the new size, and where the
  // old picture lands in it. Null when the result is larger than `maxSide`.
  function expand(width, height, add, maxSide) {
    const side = (v) => clampInt(v, 0, maxSide);
    const left = side(add && add.left);
    const top = side(add && add.top);
    const right = side(add && add.right);
    const bottom = side(add && add.bottom);
    const out = { width: width + left + right, height: height + top + bottom, dx: left, dy: top };
    return out.width > maxSide || out.height > maxSide ? null : out;
  }

  // Outpainting (etapp 5d): the canvas `expand` added, as a selection's rings: the whole new canvas with a hole where the picture
  // was, the hole `overlap` pixels smaller on each side that grew, so that what Inpaint makes there goes a little into the picture and
  // joins it. The whole canvas when the picture is smaller than the overlap; null when nothing grew.
  function outpaintRings(old, plan, overlap) {
    const grew = { left: plan.dx > 0, top: plan.dy > 0, right: plan.width - plan.dx - old.width > 0, bottom: plan.height - plan.dy - old.height > 0 };
    if (!grew.left && !grew.top && !grew.right && !grew.bottom) return null;
    const box = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const x0 = plan.dx + (grew.left ? overlap : 0), y0 = plan.dy + (grew.top ? overlap : 0);
    const x1 = plan.dx + old.width - (grew.right ? overlap : 0), y1 = plan.dy + old.height - (grew.bottom ? overlap : 0);
    const whole = box(0, 0, plan.width, plan.height);
    return x1 > x0 && y1 > y0 ? [whole, box(x0, y0, x1, y1)] : [whole];
  }

  function clampZoom(zoom) {
    return clamp(Number(zoom) || 1, MIN_ZOOM, MAX_ZOOM);
  }

  // The view that shows the whole image centred, never enlarged past 100%.
  function fitView(width, height, viewWidth, viewHeight, margin) {
    const m = margin || 0;
    const room = Math.min((viewWidth - 2 * m) / width, (viewHeight - 2 * m) / height);
    const zoom = clampZoom(Math.min(1, room > 0 ? room : MIN_ZOOM));
    return { zoom, x: (viewWidth - width * zoom) / 2, y: (viewHeight - height * zoom) / 2 };
  }

  // Zooms by `factor`, keeping the image point under screen point px, py still.
  function zoomAt(view, factor, px, py) {
    const zoom = clampZoom(view.zoom * factor);
    const k = zoom / view.zoom;
    return { zoom, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
  }

  // Sets the zoom outright, around screen point px, py.
  function zoomTo(view, zoom, px, py) {
    return zoomAt(view, clampZoom(zoom) / view.zoom, px, py);
  }

  function toImage(view, px, py) {
    return { x: (px - view.x) / view.zoom, y: (py - view.y) / view.zoom };
  }

  // Where a stroke puts its stamps on the way from one point to the next, one
  // every `spacing` pixels. `carry` is the distance travelled since the last
  // stamp; the new carry comes back for the next call.
  function stamps(from, to, spacing, carry) {
    const step = Number(spacing);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const d = Math.hypot(dx, dy);
    const sofar = Number.isFinite(carry) && carry > 0 ? carry : 0;
    if (!(step > 0) || !Number.isFinite(d) || d === 0) return { points: [], carry: sofar };
    const points = [];
    let at = Math.max(0, step - sofar);
    while (at <= d && points.length < MAX_STAMPS) {
      points.push({ x: from.x + (dx * at) / d, y: from.y + (dy * at) / d });
      at += step;
    }
    return { points, carry: d - (at - step) };
  }

  // Where dabs (squares of `half` the dab's width round each of `points`) land
  // in a width x height image: `part` is the whole pixels they touch, `box` the
  // stroke's box so far (`box`, or null) grown by them. Boxes are { x0, y0, x1,
  // y1 }, with x1 and y1 just past the last pixel. `part` is null when the dabs
  // touch no pixel of the image; `box` is then the box so far.
  function dabBox(points, half, width, height, box) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of points) {
      x0 = Math.min(x0, p.x - half);
      y0 = Math.min(y0, p.y - half);
      x1 = Math.max(x1, p.x + half);
      y1 = Math.max(y1, p.y + half);
    }
    const part = {
      x0: Math.max(0, Math.floor(x0)),
      y0: Math.max(0, Math.floor(y0)),
      x1: Math.min(width, Math.ceil(x1)),
      y1: Math.min(height, Math.ceil(y1)),
    };
    if (!(part.x1 > part.x0) || !(part.y1 > part.y0)) return { part: null, box: box || null };
    const grown = box
      ? { x0: Math.min(box.x0, part.x0), y0: Math.min(box.y0, part.y0), x1: Math.max(box.x1, part.x1), y1: Math.max(box.y1, part.y1) }
      : part;
    return { part, box: grown };
  }

  const api = { MIN_ZOOM, MAX_ZOOM, clampInt, rectFromPoints, clampRect, fitSize, expand, outpaintRings, clampZoom, fitView, zoomAt, zoomTo, toImage, stamps, dabBox };
  root.Geom = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

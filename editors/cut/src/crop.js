// Cropping as plain geometry: which part of the picture is kept, and where a
// frame is drawn so that only that part shows. No browser APIs, so the same
// file runs in the page and in node tests. Functions never change their input.
//
// A crop is { x, y, w, h } in pixels of the sequence's own picture (the first
// clip's size), or null for the whole picture.
(function (root) {
  'use strict';

  const MIN_SIDE = 2; // a video frame is at least 2 x 2, and has even sides

  const whole = (n) => Math.round(Number(n)) || 0;

  // The crop kept inside a picture of width x height, with even sides (H.264
  // needs that). Null when it is the whole picture, or nothing sensible.
  function fit(crop, width, height) {
    if (!crop || !(width >= MIN_SIDE) || !(height >= MIN_SIDE)) return null;
    const x = Math.min(Math.max(0, whole(crop.x)), width - MIN_SIDE);
    const y = Math.min(Math.max(0, whole(crop.y)), height - MIN_SIDE);
    const w = Math.max(MIN_SIDE, Math.min(whole(crop.w), width - x)) & ~1;
    const h = Math.max(MIN_SIDE, Math.min(whole(crop.h), height - y)) & ~1;
    if (x === 0 && y === 0 && w >= (width & ~1) && h >= (height & ~1)) return null;
    return { x, y, w, h };
  }

  // The crop between two corners of a drag, in any order. Null when the drag
  // was too small to be meant as one.
  function between(x0, y0, x1, y1, width, height) {
    const left = Math.max(0, Math.min(x0, x1));
    const top = Math.max(0, Math.min(y0, y1));
    const right = Math.min(width, Math.max(x0, x1));
    const bottom = Math.min(height, Math.max(y0, y1));
    if (right - left < 8 || bottom - top < 8) return null;
    return fit({ x: left, y: top, w: right - left, h: bottom - top }, width, height);
  }

  // The size of what is shown: the crop's, or the whole picture's with even sides.
  function size(crop, width, height) {
    const kept = fit(crop, width, height);
    return kept ? { width: kept.w, height: kept.h } : { width: width & ~1, height: height & ~1 };
  }

  // Where to draw a frame of frameWidth x frameHeight so that the crop fills the
  // box at boxX, boxY of boxWidth x boxHeight. The frame is first fitted, centred,
  // into the sequence's picture (a clip of another size is scaled to fit it),
  // and the crop is then taken out of that picture. Returns { x, y, w, h } for
  // drawImage; whatever falls outside the box is to be clipped away.
  function place(crop, width, height, frameWidth, frameHeight, boxX, boxY, boxWidth, boxHeight) {
    const view = fit(crop, width, height) || { x: 0, y: 0, w: width, h: height };
    const sx = boxWidth / view.w;
    const sy = boxHeight / view.h;
    // The whole sequence picture, in box coordinates.
    const pictureX = boxX - view.x * sx;
    const pictureY = boxY - view.y * sy;
    const pictureW = width * sx;
    const pictureH = height * sy;
    const scale = Math.min(pictureW / frameWidth, pictureH / frameHeight);
    const w = frameWidth * scale;
    const h = frameHeight * scale;
    return { x: pictureX + (pictureW - w) / 2, y: pictureY + (pictureH - h) / 2, w, h };
  }

  // The crop typed in the four boxes (left, top, width, height), not yet fitted
  // to the picture. Null when a box is empty or not a number: the crop must stay.
  function typed(x, y, w, h) {
    const texts = [x, y, w, h].map((v) => String(v).trim());
    if (texts.some((t) => t === '' || !Number.isFinite(Number(t)))) return null;
    const [left, top, width, height] = texts.map(Number);
    return { x: left, y: top, w: width, h: height };
  }

  const api = { fit, between, size, place, typed };
  root.Crop = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

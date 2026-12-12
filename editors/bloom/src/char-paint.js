// The tones of a character: from a map (char-map.js) to pixels, by fixed rules, so that every step and every direction is shaded the same way. And a
// new colour for what is painted already. No browser APIs, nothing is changed in place.
//
// A material has a ramp of four colours, dark to light. A painted picture holds nothing but its materials' colours, so each colour says which tone
// of which material it is, and a new colour is an exchange of four values. A pixel somebody painted by hand in another colour is left as it is.
(function (root) {
  'use strict';

  const Map_ = root.CharMap || require('./char-map.js');
  const { CELL, AIR, BODY, isArm, isLeg, beside } = Map_;
  const [DARK, SHADE, MIDDLE, LIGHT] = [0, 1, 2, 3];

  const bytes = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const isHex = (value) => typeof value === 'string' && /^[0-9a-f]{6}$/.test(value);
  const isRamp = (value) => Array.isArray(value) && value.length === 4 && value.every(isHex) && new Set(value).size === 4;

  // A body's tones. far: the limbs farthest away ('armL', 'legL'), a tone darker. ear: the pixel of the ear, seen from the side.
  function shadeBody(map, { far = [], ear = -1 } = {}) {
    const { size } = CELL, at = (k) => (k < 0 || k >= map.length ? AIR : map[k]), tones = new Int8Array(map.length).fill(AIR);
    map.forEach((part, k) => {
      if (part === AIR) return;
      const [left, right, above, below] = beside(k).map(at), near = [left, right, above, below], head = part === 0;
      let tone = LIGHT;
      if (head && near.filter((q) => q === AIR).length === 3) tone = SHADE; // the nose
      else if (below === AIR) tone = DARK;
      else if (isLeg(part) && thin(map, k)) tone = lit(map, k) ? LIGHT : SHADE; // two pixels wide: one in light, or the whole leg is an outline
      else if (near.includes(AIR)) tone = SHADE;
      else if (k === ear || (head && round(map, k))) tone = MIDDLE;
      else if (BODY[part] === 'torso' && (near.some(isArm) || above === 0)) tone = SHADE;
      else if (head && (below !== part || at(k + 2 * size) !== part)) tone = MIDDLE; // the jaw
      else if (isLeg(part) && near.some((q) => isLeg(q) && q !== part)) tone = SHADE;
      else if (isLeg(part) && BODY[above] === 'shorts') tone = MIDDLE;
      else if (isArm(part) && near.some((q) => BODY[q] === 'shorts')) tone = SHADE;
      tones[k] = far.includes(BODY[part]) && tone > SHADE ? tone - 1 : tone;
    });
    return tones;
  }
  // How wide the part is in this row, and whether this pixel is the one nearer to the figure's middle.
  function span(map, k) {
    const row = Math.floor(k / CELL.size);
    let a = k, b = k;
    while (Math.floor((a - 1) / CELL.size) === row && map[a - 1] === map[k]) a--;
    while (Math.floor((b + 1) / CELL.size) === row && map[b + 1] === map[k]) b++;
    return [a, b];
  }
  // The second pixel from either end of a wide row: where a round shape turns away from the light.
  const round = (map, k) => { const [a, b] = span(map, k); return b - a >= WIDE && (k === a + 1 || k === b - 1); };
  const WIDE = 5;
  const thin = (map, k) => { const [a, b] = span(map, k); return b - a < 2; };
  function lit(map, k) {
    const [a, b] = span(map, k), mid = (CELL.size - 1) / 2, from = (q) => Math.abs((q % CELL.size) - mid);
    return a === b || from(k) <= Math.min(from(a), from(b));
  }

  // A garment's tones. map: places in `names`; a name that starts with 'sleeve' or 'leg' is a limb, and has a line against the rest. line: where the
  // drawing has a seam (char-map.js cells). style: { folds, belt, far } by name.
  function shadeWear(map, names, { line = null, folds = [], flat = [], far = [] } = {}) {
    const { size } = CELL, at = (k) => (k < 0 || k >= map.length ? AIR : map[k]), limb = (q) => q !== AIR && /^(sleeve|leg)/.test(names[q]);
    const tones = new Int8Array(map.length).fill(AIR);
    map.forEach((part, k) => {
      if (part === AIR) return;
      const near = beside(k).map(at), [left, right, above, below] = near, name = names[part];
      let tone = LIGHT;
      if (below === AIR) tone = DARK;
      else if (near.includes(AIR)) tone = SHADE;
      else if (limb(part) && near.some((q) => q !== part)) tone = SHADE;
      else if (line && line[k] > SEAM && left === part && right === part) tone = SHADE;
      else if (folds.includes(name)) tone = (k % size) % 4 === 1 && above === part ? SHADE : MIDDLE; // straight down
      else if (flat.includes(name) || above !== part || at(k + 2 * size) === AIR || (!limb(part) && round(map, k))) tone = MIDDLE;
      tones[k] = far.includes(name) && tone > SHADE ? tone - 1 : tone;
    });
    return tones;
  }
  const SEAM = 0.34;

  // Pixels (RGBA) from tones. ramps: for each part of the map, its material's four colours.
  function paint(map, tones, ramps) {
    const out = new Uint8ClampedArray(map.length * 4);
    map.forEach((part, k) => { if (part !== AIR) out.set([...bytes(ramps[part][tones[k]]), 255], k * 4); });
    return out;
  }

  // The pixels in other colours. materials: [{ ramp }] as they were painted; chosen: for each material a ramp, or null for as it is.
  function recolour(data, materials, chosen = []) {
    const out = new Uint8ClampedArray(data), to = new Map();
    materials.forEach((material, i) => { if (chosen[i]) material.ramp.forEach((hex, tone) => to.set(parseInt(hex, 16), bytes(chosen[i][tone]))); });
    if (!to.size) return out;
    for (let i = 0; i < out.length; i += 4) {
      const colour = out[i + 3] ? to.get((out[i] << 16) | (out[i + 1] << 8) | out[i + 2]) : null;
      if (colour) out.set(colour, i);
    }
    return out;
  }

  const api = { DARK, SHADE, MIDDLE, LIGHT, bytes, isHex, isRamp, shadeBody, shadeWear, paint, recolour };
  root.CharPaint = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

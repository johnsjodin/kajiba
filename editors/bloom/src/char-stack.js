// A character put together: the body and what it wears, as one sheet for an animation. What is in front of what is a rule for each direction, the
// same for every part. No browser APIs, nothing is changed in place.
//
// A sheet is { data (RGBA), width, height }: a column for each step and a row for each direction (DIRECTIONS), cells of CELL.size.
(function (root) {
  'use strict';

  const { CELL } = root.CharMap || require('./char-map.js');
  const { recolour } = root.CharPaint || require('./char-paint.js');
  const DIRECTIONS = ['down', 'left', 'right', 'up'];
  const SLOTS = ['eyes', 'hair', 'beard', 'head', 'clothes', 'legs', 'feet', 'hands', 'back', 'right', 'left'];

  // From behind to in front. 'over' is the piece of the back's part that lies over the clothes (a cape's collar). The hand that is farthest away
  // holds its thing behind the body; from behind, both do.
  const WORN = ['body', 'eyes', 'legs', 'feet', 'clothes', 'hands'], TOP = ['hair', 'beard', 'head'];
  const ORDER = {
    down: ['back', ...WORN, 'over', ...TOP, 'left', 'right'],
    left: ['right', ...WORN, 'back', 'over', ...TOP, 'left'],
    right: ['left', ...WORN, 'back', 'over', ...TOP, 'right'],
    up: ['right', 'left', ...WORN, 'back', 'over', ...TOP],
  };
  const HELD = 64; // the most a held thing can be, on either side
  const COVERED = ['body', 'hair', 'eyes']; // what a part on the head can hide

  const sheetSize = (steps) => ({ width: steps * CELL.size, height: DIRECTIONS.length * CELL.size });
  const emptySheet = (steps) => { const { width, height } = sheetSize(steps); return { data: new Uint8ClampedArray(width * height * 4), width, height }; };

  // Puts cells (RGBA of one cell each) into a sheet: rows[direction][step].
  function layCells(rows) {
    const sheet = emptySheet(rows[0].length), bytes = CELL.size * 4;
    rows.forEach((row, r) => row.forEach((cell, s) => {
      for (let y = 0; y < CELL.size; y++) sheet.data.set(cell.subarray(y * bytes, (y + 1) * bytes), ((r * CELL.size + y) * sheet.width + s * CELL.size) * 4);
    }));
    return sheet;
  }

  // A thing that is held, drawn once, put where the hand is in every step. thing: { data, width, height, grip: [x, y] }; hands[direction][step] = [x, y].
  // It never goes into the ground.
  function holdSheet(thing, hands) {
    if (thing.width > HELD || thing.height > HELD) throw new Error('The thing in the hand is too big.');
    const steps = hands[0].length, sheet = emptySheet(steps);
    hands.forEach((row, r) => row.forEach(([hx, hy], s) => {
      for (let y = 0; y < thing.height; y++) for (let x = 0; x < thing.width; x++) {
        const from = (y * thing.width + x) * 4, cx = hx + x - thing.grip[0], cy = hy + y - thing.grip[1];
        if (!thing.data[from + 3] || cx < 0 || cy < 0 || cx >= CELL.size || cy >= CELL.ground) continue;
        sheet.data.set(thing.data.subarray(from, from + 4), ((r * CELL.size + cy) * sheet.width + s * CELL.size + cx) * 4);
      }
    }));
    return sheet;
  }

  // The figure. body: { sheet, materials, colours }; worn: { slot: { sheet, over, hides, materials, colours } }, where over is a sheet or null, hides a
  // sheet whose solid pixels are hidden on COVERED, and colours a ramp or null for each material. Every sheet has the same size; a part that is
  // missing for the animation (sheet null) is left out.
  function stack(body, worn) {
    const { width, height } = body.sheet, out = new Uint8ClampedArray(width * height * 4), layers = { body: { data: recolour(body.sheet.data, body.materials, body.colours) } };
    for (const slot of SLOTS) {
      const part = worn[slot];
      if (!part || !part.sheet) continue;
      for (const sheet of [part.sheet, part.over, part.hides]) if (sheet && (sheet.width !== width || sheet.height !== height)) throw new Error(`The ${slot} has another size than the body.`);
      layers[slot] = { data: recolour(part.sheet.data, part.materials, part.colours), hides: part.hides };
      if (slot === 'back' && part.over) layers.over = { data: recolour(part.over.data, part.materials, part.colours) };
    }
    const hides = Object.values(layers).filter((layer) => layer.hides).map((layer) => layer.hides.data);
    DIRECTIONS.forEach((direction, r) => {
      for (const name of ORDER[direction]) {
        if (!layers[name]) continue;
        const from = layers[name].data, covered = COVERED.includes(name);
        for (let i = r * CELL.size * width * 4, end = i + CELL.size * width * 4; i < end; i += 4) {
          if (!from[i + 3] || (covered && hides.some((mask) => mask[i + 3]))) continue;
          out[i] = from[i]; out[i + 1] = from[i + 1]; out[i + 2] = from[i + 2]; out[i + 3] = from[i + 3];
        }
      }
    });
    return { data: out, width, height };
  }

  const api = { DIRECTIONS, SLOTS, ORDER, COVERED, HELD, sheetSize, emptySheet, layCells, holdSheet, stack };
  root.CharStack = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

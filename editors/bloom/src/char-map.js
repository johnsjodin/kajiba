// A colour-coded drawing of a character as a map of sprite pixels: which part of the body, or of a garment, each one is. The drawings are large
// and flat, with a colour of its own for every part; a sprite pixel takes the part that fills most of it. No browser APIs, nothing is changed in place.
//
// A map is an Int8Array of CELL.size x CELL.size: -1 is air, otherwise the part's place in a list of names (BODY for a body). Feet stand on the
// row above CELL.ground, and the figure's middle is the column CELL.size / 2, in every animation and for every body.
(function (root) {
  'use strict';

  const CELL = { size: 64, ground: 52 };
  const AIR = -1;
  const LINE = -2; // the drawing's outline: no part of its own
  const BODY = ['head', 'torso', 'shorts', 'armR', 'armL', 'legR', 'legL'];
  const HEAD = 0, TORSO = 1, SHORTS = 2;
  const THIN = 6;
  const TWIN = { armR: 'armL', armL: 'armR', legR: 'legL', legL: 'legR' };
  const isArm = (k) => k === 3 || k === 4;
  const isLeg = (k) => k === 5 || k === 6;

  // The four pixels beside pixel k: left, right, above, below; -1 outside the map.
  function beside(k, size = CELL.size) {
    const x = k % size;
    return [x ? k - 1 : -1, x < size - 1 ? k + 1 : -1, k >= size ? k - size : -1, k < size * (size - 1) ? k + size : -1];
  }

  // Every pixel of a drawing as air, line or the part whose colour is nearest. Air is the white that reaches the edge, and white shut in by the figure.
  // palette: { name: [[r, g, b], ...] }. white: lighter than this in every channel is paper. dark: darker than this in every channel is line.
  function classify({ data, width, height }, palette, { white = 185, dark = 90 } = {}) {
    const count = width * height, step = data.length / count, names = Object.keys(palette);
    const colours = names.flatMap((name, part) => palette[name].map((c) => [...c, part]));
    const parts = new Int8Array(count);
    for (let i = 0; i < count; i++) {
      const r = data[i * step], g = data[i * step + 1], b = data[i * step + 2];
      if (Math.min(r, g, b) > white) { parts[i] = AIR; continue; }
      if (Math.max(r, g, b) < dark) { parts[i] = LINE; continue; }
      let least = Infinity;
      for (const c of colours) {
        const far = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
        if (far < least) { least = far; parts[i] = c[3]; }
      }
    }
    return { parts, names, width, height };
  }

  // The box of the drawing's pixels that `is` picks. A row or column with only a stray pixel or two does not count. Null when there is nothing.
  function box({ parts, width, height }, is) {
    const cols = new Uint32Array(width), rows = new Uint32Array(height), few = Math.max(3, Math.round(width / 100));
    for (let i = 0; i < parts.length; i++) if (is(parts[i])) { cols[i % width]++; rows[Math.floor(i / width)]++; }
    const first = (list) => list.findIndex((n) => n >= few), last = (list) => list.findLastIndex((n) => n >= few);
    return first(cols) < 0 || first(rows) < 0 ? null : { x0: first(cols), x1: last(cols), y0: first(rows), y1: last(rows) };
  }

  // Where a drawing's sprite pixels lie: cx is the figure's middle, ground the row under its feet, inv the drawing's pixels to a sprite pixel.
  // raise: [first, last], rows that are read one row lower, so that what is in them moves up and the last of them comes twice. Nothing is under the ground.
  // Gives the map, and for every sprite pixel how much of it is line (0 to 1), which is where the drawing has a seam.
  function cells(drawing, { cx, ground, inv, raise = null }) {
    const { size } = CELL, map = new Int8Array(size * size).fill(AIR), line = new Float32Array(size * size), votes = new Uint32Array(drawing.names.length);
    for (let k = 0; k < CELL.ground * size; k++) {
      const row = Math.floor(k / size), from = raise && row >= raise[0] && row <= raise[1] ? row + 1 : row;
      const left = cx + ((k % size) - size / 2) * inv, top = ground + (from - CELL.ground) * inv;
      let air = 0, lines = 0, all = 0;
      votes.fill(0);
      for (let j = 0; j < inv; j++) for (let i = 0; i < inv; i++) {
        const x = Math.floor(left + i), y = Math.floor(top + j), inside = x >= 0 && y >= 0 && x < drawing.width && y < drawing.height;
        const part = inside ? drawing.parts[y * drawing.width + x] : AIR;
        all++;
        if (part === AIR) air++; else if (part === LINE) lines++; else votes[part]++;
      }
      if (air / all > 0.5) continue;
      line[k] = lines / all;
      const most = votes.indexOf(Math.max(...votes));
      const [beforeX, , beforeY] = beside(k);
      map[k] = votes[most] ? most : Math.max(AIR, beforeY < 0 ? AIR : map[beforeY], beforeX < 0 ? AIR : map[beforeX]);
    }
    return { map, line, names: drawing.names };
  }

  // A pixel alone in its part takes the part most of its neighbours have. `fixed` is a part that is never changed and never given.
  function settle(map, fixed) {
    const out = map.slice();
    for (let round = 0; round < 2; round++) for (let k = CELL.size; k < out.length - CELL.size; k++) {
      if (out[k] === AIR || out[k] === fixed) continue;
      const near = beside(k).map((q) => (q < 0 ? AIR : out[q]));
      if (near.includes(out[k])) continue;
      const others = near.filter((part) => part !== fixed), count = (part) => others.filter((q) => q === part).length;
      if (others.length) out[k] = others.sort((a, b) => count(b) - count(a) || b - a)[0];
    }
    return out;
  }

  // The head as a drawing of its own, from the standing figure: its pixels as [x, y], the same from both sides unless seen from the side (then with a
  // nose). `without` leaves out one row, counted from the top: what is under it moves up, which is how a chin comes nearer to the eyes.
  function headOf(map, { side = false, without = null } = {}) {
    const { size } = CELL, found = [];
    map.forEach((part, k) => {
      const x = k % size, y = Math.floor(k / size);
      if (part !== HEAD || (!side && x >= size / 2)) return;
      found.push([x, y]);
      if (!side) found.push([size - 1 - x, y]);
    });
    const top = Math.min(...found.map((p) => p[1]));
    const pixels = withoutRow(found, without === null ? null : top + without);
    if (side) {
      const row = top + 7;
      pixels.push([Math.max(...pixels.filter((p) => p[1] === row).map((p) => p[0])) + 1, row]);
    }
    return { pixels, top, bottom: Math.max(...pixels.map((p) => p[1])), left: Math.min(...pixels.map((p) => p[0])) };
  }
  const withoutRow = (pixels, row) => (row === null ? pixels : pixels.filter((p) => p[1] !== row).map(([x, y]) => [x, y > row ? y - 1 : y]));

  // A whole map with the row left out: what is under it moves up. For what sits on a head that was shortened.
  function mapWithoutRow(map, row) {
    if (row === null) return map.slice();
    const { size } = CELL, out = new Int8Array(map.length).fill(AIR);
    out.set(map.subarray(0, row * size));
    out.set(map.subarray((row + 1) * size), row * size);
    return out;
  }

  // The body in one step: the parts as the drawing has them, with the head's own drawing in its place, dy pixels lower.
  function body(map, head, { side = false, dy = 0 } = {}) {
    const { size, ground } = CELL, mid = size / 2, under = head.bottom + dy + 1;
    let out = map.map((part) => (part === HEAD ? AIR : part));
    const neck = out.slice();
    for (const [x, y] of head.pixels) out[(y + dy) * size + x] = HEAD;
    for (let y = under; y < under + 3; y++) for (let x = mid - 3; x < mid + 3; x++) { // no gap under the chin
      if (out[y * size + x] === AIR && neck[(y + 1) * size + x] === TORSO) out[y * size + x] = TORSO;
    }
    out = settle(out, HEAD);
    for (let k = size * (ground - 10); k < out.length; k++) if (out[k] === SHORTS && isLeg(out[k - size])) out[k] = out[k - size];
    if (side) {
      out = armsLower(out);
      for (let y = under; y < ground; y++) widen(out.subarray(y * size, (y + 1) * size));
    }
    return out;
  }

  // A row of the body seen from the side, never thinner than THIN pixels round the figure's middle: while the arms swing past, the drawing has only a
  // narrow piece of the body beside them. A row with a leg in it is left as it is.
  function widen(row) {
    const on = [];
    row.forEach((part, x) => { if (part > HEAD) on.push(x); });
    const trunk = on.filter((x) => row[x] <= SHORTS), from = (CELL.size - THIN) / 2;
    if (!trunk.length || on.length >= THIN || on.some((x) => isLeg(row[x]))) return;
    for (let x = from; x < from + THIN; x++) if (row[x] === AIR) row[x] = row[trunk[trunk.length - 1]];
  }

  // Seen from the side the shoulders sit too near the head: each arm a pixel lower. The near arm goes over everything, the far one only over air.
  function armsLower(map) {
    const { size } = CELL, out = map.slice();
    for (const arm of [3, 4]) for (let k = out.length - 1; k >= size; k--) {
      if (out[k - size] === arm && out[k] !== HEAD) { if (out[k] === arm || arm === 3 || out[k] === AIR) out[k] = arm; } else if (out[k] === arm) {
        out[k] = k % size > 0 && k % size < size - 1 ? TORSO : AIR;
      }
    }
    return out;
  }

  // Turned round: left is right, half a lap later, with the sides exchanged. From behind the sides stay.
  const swapSides = (part) => (TWIN[BODY[part]] ? BODY.indexOf(TWIN[BODY[part]]) : part);
  function mirror(map, change = (part) => part) {
    const { size } = CELL, out = new map.constructor(map.length);
    for (let k = 0; k < map.length; k++) out[k] = change(map[k - (k % size) + size - 1 - (k % size)]);
    return out;
  }

  // The point a hand holds a thing at: the lowest pixel of the arm. From the side an arm can be hidden; then where it would be, `reach` pixels from the
  // middle: somebody who stands still holds a staff in front of them, or it would be hidden too.
  function hand(map, arm, reach = 0) {
    const k = map.lastIndexOf(BODY.indexOf(arm));
    return k < 0 ? [CELL.size / 2 + reach, CELL.ground - 9] : [k % CELL.size, Math.floor(k / CELL.size)];
  }

  // The leg that is farther away, seen from the front or behind: the one whose foot is clearly higher. null when both are down.
  function farLeg(drawing, inv) {
    const foot = (name) => { const b = box(drawing, (part) => part === drawing.names.indexOf(name)); return b ? b.y1 : 0; }, r = foot('legR'), l = foot('legL');
    return Math.abs(r - l) <= inv * 1.5 ? null : r < l ? 'legR' : 'legL';
  }

  const api = { CELL, AIR, LINE, BODY, TWIN, isArm, isLeg, beside, classify, box, cells, settle, headOf, mapWithoutRow, body, armsLower, mirror, swapSides, hand, farLeg };
  root.CharMap = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

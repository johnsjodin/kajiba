// A body and its parts built from colour-coded drawings: which drawing becomes which step and direction, by the rules in char-map.js, char-paint.js and
// char-wear.js. Only two directions are drawn, from the side (facing right) and from the front: left is right turned round, half a lap later, and from
// behind is the front with the sides exchanged. What differs behind (a cape, hair, a hat) has a drawing from behind too. No browser APIs.
//
// Pictures come in ready to read: { data, width, height }. Every direction's list has one picture for each step, or for the first half of them: from the
// front the second half of a lap is the first one turned round, so that nobody limps.
(function (root) {
  'use strict';

  const M = root.CharMap || require('./char-map.js');
  const Paint = root.CharPaint || require('./char-paint.js');
  const Wear = root.CharWear || require('./char-wear.js');
  const Stack = root.CharStack || require('./char-stack.js');
  const Library = root.CharLibrary || require('./char-library.js');
  const { CELL, AIR, BODY, TWIN } = M;

  const steps = (n, make) => Array.from({ length: n }, (_, s) => make(s));
  const half = (list, s) => list[(s + (list.length >> 1)) % list.length];
  const twin = (name) => TWIN[name] || name;
  const down = (map, dy) => { if (!dy) return map; const out = new map.constructor(map.length).fill(map instanceof Int8Array ? AIR : 0); out.set(map.subarray(0, map.length - dy * CELL.size), dy * CELL.size); return out; };
  // A whole lap from what was drawn: turned(value) is what a step is half a lap later.
  const lap = (list, n, turned) => (list.length === n ? list : [...list, ...list.map(turned)]);

  // A body ready to dress: its heads, the body in every step of every animation, and how it stands. from: { colours, tall, withoutRow, size, standing:
  // { side, front, back }, animations: { <id>: { ms, bob, raise, reach, scale, size, side: [file], front: [file] } } }, as tools/characters.js and a
  // library's body (char-library.js dollOf) say it. read(file, [width, height]) gives a picture.
  function ready(from, read) {
    const head = heads(viewsOf(from.standing, from.size, read), from.colours, from.tall, from.withoutRow ?? null), moving = {};
    for (const [id, a] of Object.entries(from.animations)) moving[id] = animate({ ...a, side: a.side.map((f) => read(f, a.size)), front: a.front.map((f) => read(f, a.size)) }, head, from.colours);
    const still = moving.stand;
    return { from, head, moving, standing: { side: still.rows[2][0].map, front: still.rows[0][0].map, back: still.rows[3][0].map } };
  }
  const viewsOf = (files, size, read) => Object.fromEntries(Object.entries(files).map(([view, file]) => [view, read(file, size)]));

  // A part from its drawings, on a body that is ready: { json, sheets: { <file>: picture } }, as the library keeps it. part: { id, name, slot, kind,
  // materials, colours, ... } (tools/characters.js says which kinds there are and what each needs).
  function part(part, { from, head, moving, standing }, read) {
    const item = { kajiba: 'part', version: Library.VERSION, id: part.id, name: part.name, body: from.id, slot: part.slot, materials: part.materials }, sheets = {};
    if (part.kind === 'held') {
      sheets['held.png'] = read(part.pictures, null);
      return { json: Library.part({ ...item, held: { grip: part.grip } }), sheets };
    }
    item.animations = [];
    for (const [id, a] of Object.entries(from.animations)) {
      let made;
      if (part.kind === 'eyes') made = eyes(part, head, moving[id]);
      else if (part.kind === 'clothes' || part.kind === 'hanging') {
        if (!part.pictures[id]) continue;
        made = worn(part, Object.fromEntries(Object.entries(part.pictures[id]).map(([view, list]) => [view, list.map((f) => read(f, a.size))])), moving[id]);
      } else made = onHead(part, viewsOf(part.pictures, from.size, read), head, standing, moving[id]);
      item.animations.push(id);
      sheets[`${id}.png`] = made.sheet;
      for (const more of ['over', 'hides']) if (made[more]) { item[more] = true; sheets[`${id}.${more}.png`] = made[more]; }
    }
    return { json: Library.part(item), sheets };
  }

  // Where a drawing lies: its own middle is the head's, the ground and the scale are the film's, the same for every step.
  const placed = (drawing, { ground, inv }) => { const b = M.box(drawing, (part) => part === drawing.names.indexOf('head')); return { cx: (b.x0 + b.x1) / 2, ground, inv }; };

  // The standing figure's head, from the side, the front and behind. without: the row that is left out, counted from the top (not from the side).
  function heads(standing, colours, tall, without) {
    const out = {};
    for (const view of ['side', 'front', 'back']) {
      const drawing = M.classify(standing[view], colours), all = M.box(drawing, (part) => part !== AIR), at = placed(drawing, { ground: all.y1 + 1, inv: (all.y1 - all.y0 + 1) / tall });
      const { map } = M.cells(drawing, at), side = view === 'side';
      out[view] = { at, ...M.headOf(map, { side, without: side ? null : without }) };
      out[view].row = side || without === null ? null : out[view].top + without;
    }
    return out;
  }

  // An animation of the body: { side, front: [picture], scale: { side: { ground, inv }, front } (none: the standing figure's, for its own pictures),
  // bob: how many pixels lower the head is in each step, raise: the rows that move up under a shortened head, not from the side (char-map.js cells),
  // reach: how far in front a hidden hand is }.
  // Gives for each step and direction the map, and what the garments need of it.
  function animate(anim, head, colours) {
    const n = anim.ms.length, bob = anim.bob || new Array(n).fill(0);
    const step = (view) => (picture, s) => {
      const side = view === 'side', drawing = M.classify(picture, colours), at = { ...placed(drawing, (anim.scale && anim.scale[view]) || head[view].at), raise: side ? null : anim.raise };
      const map = M.body(M.cells(drawing, at).map, head[view], { side, dy: bob[s] }), far = side ? null : M.farLeg(drawing, at.inv);
      return { map, at, far: side ? ['armL', 'legL'] : far ? [far] : [], ear: side ? (head.side.top + bob[s] + 6) * CELL.size + head.side.left + 3 : -1 };
    };
    const side = anim.side.map(step('side')), front = lap(anim.front.map(step('front')), n, (q) => ({ ...q, map: M.mirror(q.map, M.swapSides), far: q.far.map(twin) }));
    const turnedEar = (ear) => ear - 2 * (ear % CELL.size) + CELL.size - 1;
    const rows = [front, steps(n, (s) => { const q = half(side, s); return { map: M.mirror(q.map, M.swapSides), far: q.far.map(twin), ear: turnedEar(q.ear) }; }), side, front.map((q) => ({ map: q.map.map(M.swapSides), far: q.far.map(twin), ear: -1 }))];
    return { n, bob, rows, side, front, reach: [0, -1, 1, 0].map((ahead) => ahead * (anim.reach || 0)) };
  }

  // The body's sheet (skin and shorts) and the points of its hands.
  function bodySheet(body, ramps) {
    const ramp = BODY.map((name) => (name === 'shorts' ? ramps[1] : ramps[0]));
    const hands = (arm) => body.rows.map((row, r) => row.map((q) => M.hand(q.map, arm, body.reach[r])));
    return { sheet: Stack.layCells(body.rows.map((row) => row.map((q) => Paint.paint(q.map, Paint.shadeBody(q.map, q), ramp)))), hands: { right: hands('armR'), left: hands('armL') } };
  }

  const swapLegs = (part) => { const name = Wear.CLOTHES[part], at = Wear.CLOTHES.indexOf(twin(name)); return part === AIR ? AIR : at; };
  const turn = (change) => (q) => ({ ...q, map: M.mirror(q.map, change), line: M.mirror(q.line, (v) => v, Float32Array), over: q.over && M.mirror(q.over) });

  // A garment's sheets for an animation. part: { kind: 'clothes' | 'hanging', colours, dark, legs, of: which material each of its names has, materials }.
  function worn(part, pictures, body) {
    const names = part.kind === 'hanging' ? ['main'] : Wear.CLOTHES, hanging = part.kind === 'hanging';
    const read = (view, steps_) => (picture, s) => {
      const q = steps_[s], drawn = M.cells(M.classify(picture, part.colours, { dark: part.dark }), q.at), side = view === 'side';
      if (hanging) return { ...Wear.hanging(drawn, q.map, { side }), line: drawn.line };
      return { map: Wear.clothes(drawn, q.map, { side, legs: part.legs }), line: drawn.line };
    };
    const n = body.n, change = hanging ? undefined : swapLegs, side = pictures.side.map(read('side', body.side));
    const front = lap(pictures.front.map(read('front', body.front)), n, turn(change));
    const back = pictures.back ? lap(pictures.back.map(read('back', body.front)), n, turn(change)) : front.map((q) => ({ ...q, map: hanging ? q.map : q.map.map(swapLegs) }));
    const rows = [front, steps(n, (s) => turn(change)(half(side, s))), side, back], ramps = names.map((name) => part.materials[part.of[name] || 0].ramp);
    const draw = (q, map, r, s) => Paint.paint(map, Paint.shadeWear(map, names, { line: hanging ? null : q.line, folds: hanging ? ['main'] : [], flat: ['belt'], far: body.rows[r][s].far.filter((f) => /leg/.test(f)) }), ramps);
    const out = { sheet: Stack.layCells(rows.map((row, r) => row.map((q, s) => draw(q, q.map, r, s)))) };
    if (hanging) { const none = new Int8Array(CELL.size ** 2).fill(AIR); out.over = Stack.layCells(rows.map((row, r) => row.map((q, s) => draw(q, r === 0 ? q.over : none, r, s)))); }
    return out;
  }

  // Something on the head: drawn once for each direction on the standing figure, it follows the head in every step. part: { kind: 'hat' | 'helmet' |
  // 'hair' | 'beard', colours, dark, parts: the drawing's names it consists of, of, materials }.
  function onHead(part, pictures, head, standing, body) {
    const views = {};
    for (const view of ['side', 'front', 'back']) {
      const h = head[view], shorter = (map) => M.mapWithoutRow(map, h.row), drawn = M.cells(M.classify(pictures[view], part.colours, { dark: part.dark }), h.at);
      const own = { ...drawn, map: shorter(drawn.map) }, under = standing[view], map = view === 'back' && part.kind === 'beard' ? new Int8Array(CELL.size ** 2).fill(AIR) : Wear.onHead(own, under, h, { kind: part.kind, parts: part.parts, back: view === 'back' });
      const hides = part.kind === 'hat' ? Wear.hiddenByHat(map) : part.kind === 'helmet' ? Wear.hiddenByHelmet(map, part.parts.indexOf('helmet'), own, under, { side: view === 'side' }) : null;
      views[view] = { map, hides };
    }
    const turned = { map: M.mirror(views.side.map), hides: views.side.hides && M.mirror(views.side.hides, (v) => v, Uint8Array) };
    const ramps = part.parts.map((name) => part.materials[part.of[name] || 0].ramp), rows = [views.front, turned, views.side, views.back];
    const sheetOf = (make) => Stack.layCells(rows.map((q) => steps(body.n, (s) => make(q, body.bob[s]))));
    const out = { sheet: sheetOf((q, dy) => { const map = down(q.map, dy); return Paint.paint(map, Paint.shadeWear(map, part.parts), ramps); }) };
    if (views.front.hides) out.hides = sheetOf((q, dy) => maskCell(down(q.hides, dy)));
    return out;
  }
  function maskCell(mask) {
    const out = new Uint8ClampedArray(mask.length * 4);
    mask.forEach((on, k) => { if (on) out.fill(255, k * 4, k * 4 + 4); });
    return out;
  }

  // Eyes, by rule: a dark lid, and an iris and a white under it, seven rows under the top of the head. Iris is the material's third tone.
  const LID = [29, 27, 51, 255], WHITE = [255, 255, 255, 255];
  function eyes(part, head, body) {
    const iris = [...Paint.bytes(part.materials[0].ramp[2]), 255], mid = CELL.size / 2;
    const cell = (dots, y) => { const out = new Uint8ClampedArray(CELL.size ** 2 * 4); for (const [x, white] of dots) { out.set(LID, (y * CELL.size + x) * 4); out.set(white ? WHITE : iris, ((y + 1) * CELL.size + x) * 4); } return out; };
    const face = Math.max(...head.side.pixels.filter((p) => p[1] === head.side.top + 8).map((p) => p[0])), y = (view, s) => head[view].top + 7 + body.bob[s];
    const right = [[face - 2, false], [face - 3, true]], left = right.map(([x, white]) => [CELL.size - 1 - x, white]), front = [[mid - 3, false], [mid - 4, true], [mid + 2, false], [mid + 3, true]];
    return { sheet: Stack.layCells([steps(body.n, (s) => cell(front, y('front', s))), steps(body.n, (s) => cell(left, y('side', s))), steps(body.n, (s) => cell(right, y('side', s))), steps(body.n, () => cell([], 0))]) };
  }

  const api = { ready, part, heads, animate, bodySheet, worn, onHead, eyes };
  root.CharBuild = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

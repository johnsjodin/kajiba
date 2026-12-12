// A character as files for a game: its animations cut to the cell the game wants and laid in one sheet, and the text that says what is where. What is
// written is a list of files; the page makes the PNGs. No browser APIs, nothing is changed in place.
//
// In the sheet each animation has four rows (down, left, right, up), one column for each step, the animations under each other.
(function (root) {
  'use strict';

  const { CELL } = root.CharMap || require('./char-map.js');
  const { DIRECTIONS, ORDER, emptySheet } = root.CharStack || require('./char-stack.js');

  // The cells a game can have, and the row under the feet in each: a pixel or two is left under them.
  const GROUND = { 32: 31, 48: 46, 64: CELL.ground };
  const CELLS = Object.keys(GROUND).map(Number);
  const KINDS = ['png', 'redot', 'rpg'];
  const blank = (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height });

  // Copies the cell at (fromX, fromY) of one sheet into another at (toX, toY), `size` a side. The figure's middle and its feet land where the size
  // has them. Gives back how many of its pixels there was no room for.
  function copyCell(from, fromX, fromY, to, toX, toY, size) {
    const left = (CELL.size - size) / 2, top = CELL.ground - GROUND[size];
    let lost = 0;
    for (let y = 0; y < CELL.size; y++) for (let x = 0; x < CELL.size; x++) {
      const i = ((fromY + y) * from.width + fromX + x) * 4;
      if (!from.data[i + 3]) continue;
      const cx = x - left, cy = y - top;
      if (cx < 0 || cy < 0 || cx >= size || cy >= size) lost++;
      else to.data.set(from.data.subarray(i, i + 4), ((toY + cy) * to.width + toX + cx) * 4);
    }
    return lost;
  }

  // The animations in one sheet: animations: [{ id, sheet, ms }], each sheet as char-stack.js makes them. { sheet, lost }.
  function lay(animations, size) {
    const out = blank(Math.max(...animations.map((a) => a.ms.length)) * size, animations.length * DIRECTIONS.length * size);
    let lost = 0;
    animations.forEach(({ sheet, ms }, a) => DIRECTIONS.forEach((_, r) => ms.forEach((time, s) => {
      lost += copyCell(sheet, s * CELL.size, r * CELL.size, out, s * size, (a * DIRECTIONS.length + r) * size, size);
    })));
    return { sheet: out, lost };
  }
  // Where each frame is: [{ name: 'walk_down', frames: [{ x, y, ms }] }], in the sheet's order.
  const framesOf = (animations, size) => animations.flatMap(({ id, ms }, a) => DIRECTIONS.map((direction, r) => ({
    name: id + '_' + direction, frames: ms.map((time, s) => ({ x: s * size, y: (a * DIRECTIONS.length + r) * size, ms: time })),
  })));

  // Aseprite's own JSON, which most game engines have a reader for. order: the files for each direction from behind to in front, when each part has a
  // sheet of its own. feet: the point in a cell the figure stands on.
  function aseprite(animations, size, image, sheet, order) {
    const tags = framesOf(animations, size), frames = [], frameTags = [];
    for (const tag of tags) {
      frameTags.push({ name: tag.name, from: frames.length, to: frames.length + tag.frames.length - 1, direction: 'forward' });
      tag.frames.forEach(({ x, y, ms }, s) => frames.push({
        filename: `${tag.name} ${s}`, frame: { x, y, w: size, h: size }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: size, h: size }, sourceSize: { w: size, h: size }, duration: ms,
      }));
    }
    const meta = { app: 'Kajiba Bloom', version: '1', image, format: 'RGBA8888', size: { w: sheet.width, h: sheet.height }, scale: '1', frameTags, feet: { x: size / 2, y: GROUND[size] }, ...(order ? { order } : {}) };
    return JSON.stringify({ frames, meta }, null, 2) + '\n';
  }

  // Redot's SpriteFrames (Godot's too). The picture is named without a folder: the engine looks for it beside the file. A frame's time is its
  // duration through the speed, so with the speed 10 a duration of 1 is 100 ms.
  const SPEED = 10;
  function spriteFrames(animations, size, image) {
    const tags = framesOf(animations, size), cut = tags.flatMap((tag) => tag.frames.map((f, s) => ({ ...f, id: `${tag.name}_${s}` })));
    const number = (v) => (Number.isInteger(v) ? v + '.0' : String(v)), text = (v) => JSON.stringify(v);
    return [
      '[gd_resource type="SpriteFrames" format=3]\n',
      `[ext_resource type="Texture2D" path=${text(image)} id="1"]\n`,
      ...cut.map((f) => `[sub_resource type="AtlasTexture" id=${text(f.id)}]\natlas = ExtResource("1")\nregion = Rect2(${f.x}, ${f.y}, ${size}, ${size})\n`),
      '[resource]',
      'animations = [' + tags.map((tag) => `{\n"frames": [${tag.frames.map((f, s) => `{\n"duration": ${number((f.ms * SPEED) / 1000)},\n"texture": SubResource(${text(`${tag.name}_${s}`)})\n}`).join(', ')}],\n"loop": true,\n"name": &${text(tag.name)},\n"speed": ${number(SPEED)}\n}`).join(', ') + ']',
    ].join('\n') + '\n';
  }

  // RPG Maker's sheet (MV and MZ): three pictures for each direction, a step, standing, the other step. The step is the one of the walk where the
  // feet are farthest apart from the side; the other is half a lap later. The $ tells RPG Maker there is one character in the file.
  const canRpg = (ids) => ids.includes('stand') && ids.includes('walk');
  function widestStep({ data, width }, steps) {
    const row = DIRECTIONS.indexOf('right'), LOW = 6; // the feet's rows
    const wide = (s) => {
      let least = CELL.size, most = -1;
      for (let y = CELL.ground - LOW; y < CELL.ground; y++) for (let x = 0; x < CELL.size; x++) if (data[((row * CELL.size + y) * width + s * CELL.size + x) * 4 + 3]) { least = Math.min(least, x); most = Math.max(most, x); }
      return most - least;
    };
    const half = Math.max(1, Math.floor(steps / 2));
    return Array.from({ length: half }, (_, s) => s).reduce((best, s) => (wide(s) > wide(best) ? s : best), 0);
  }
  // bodyWalk: the walk of the body alone, whose legs show.
  function rpgSheet(stand, walk, bodyWalk, size) {
    const steps = walk.ms.length, one = widestStep(bodyWalk, steps), other = (one + Math.floor(steps / 2)) % steps, sheet = blank(3 * size, DIRECTIONS.length * size);
    let lost = 0;
    DIRECTIONS.forEach((_, r) => [[walk, one], [stand, 0], [walk, other]].forEach(([from, s], c) => { lost += copyCell(from.sheet, s * CELL.size, r * CELL.size, sheet, c * size, r * size, size); }));
    return { sheet, lost };
  }

  // Everything to write, from one character.
  //   name: the files' name; kind: KINDS; size: CELLS; animations: [{ id, ms, sheet }]; bodyWalk: for RPG Maker
  //   pieces: null for the finished character in one sheet, or [{ id, sheets: [a sheet for each animation] }], a sheet for each
  // { files: [{ name, sheet } or { name, text }], lost }
  function files({ name, kind, size, animations, bodyWalk, pieces }) {
    if (kind === 'rpg') {
      const by = (id) => animations.find((a) => a.id === id), { sheet, lost } = rpgSheet(by('stand'), by('walk'), bodyWalk, size);
      return { files: [{ name: `$${name}.png`, sheet }], lost };
    }
    const out = [], whole = lay(animations, size), one = (file, sheet) => {
      out.push({ name: file + '.png', sheet });
      if (kind === 'redot') out.push({ name: file + '.tres', text: spriteFrames(animations, size, file + '.png') });
    };
    if (!pieces) {
      one(name, whole.sheet);
      if (kind === 'png') out.push({ name: name + '.json', text: aseprite(animations, size, name + '.png', whole.sheet) });
      return { files: out, lost: whole.lost };
    }
    let lost = 0;
    for (const { id, sheets } of pieces) { const laid = lay(animations.map((a, i) => ({ ...a, sheet: sheets[i] })), size); lost += laid.lost; one(`${name} ${id}`, laid.sheet); }
    const order = Object.fromEntries(DIRECTIONS.map((d) => [d, ORDER[d].filter((id) => pieces.some((p) => p.id === id)).map((id) => `${name} ${id}.png`)]));
    out.push({ name: name + '.json', text: aseprite(animations, size, `${name} ${pieces[0].id}.png`, whole.sheet, order) });
    return { files: out, lost };
  }
  // The pieces of each animation (char-stack.js pieces) as files wants them: one that an animation has not is an empty sheet there.
  function gather(perAnimation, animations) {
    const ids = [...new Set(perAnimation.flatMap((list) => list.map((p) => p.id)))];
    return ids.map((id) => ({ id, sheets: perAnimation.map((list, i) => { const piece = list.find((p) => p.id === id); return piece ? piece.sheet : emptySheet(animations[i].ms.length); }) }));
  }
  // The smallest cell nothing sticks out of, or the largest there is.
  const smallest = (animations) => CELLS.find((size) => lay(animations, size).lost === 0) || CELLS[CELLS.length - 1];

  const api = { CELLS, KINDS, GROUND, lay, framesOf, aseprite, spriteFrames, canRpg, widestStep, rpgSheet, files, gather, smallest };
  root.CharExport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

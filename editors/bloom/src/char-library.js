// The library of characters: what body.json, part.json and a saved character may say, and which files belong to them. It is read from a folder anyone
// can put files in, so everything is checked and only what is known is kept. No browser APIs; main and the page use the same file.
//
//   <library>/bodies/<body>/body.json, <animation>.png
//   <library>/parts/<body>/<part>/part.json, <animation>.png, <animation>.over.png, <animation>.hides.png, or held.png
(function (root) {
  'use strict';

  const { CELL } = root.CharMap || require('./char-map.js');
  const { isRamp } = root.CharPaint || require('./char-paint.js');
  const { SLOTS, DIRECTIONS, HELD } = root.CharStack || require('./char-stack.js');
  const { invisible } = root.Values || require('./values.js');

  const VERSION = 1;
  const MOST = { steps: 16, ms: 5000, materials: 8, animations: 32, name: 60, held: HELD };
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  // An id is also a folder's or a file's name: small letters, digits and single dashes, and none of the names Windows keeps for itself.
  const isId = (v) => typeof v === 'string' && v.length <= 40 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(v);
  const isWhole = (v, least, most) => Number.isInteger(v) && v >= least && v <= most;

  function need(ok, what) { if (!ok) throw new Error(what); }
  function nameOf(v) {
    const ok = typeof v === 'string' && v.length <= MOST.name && !/\p{Cf}/u.test(v) && ![...v].some((c) => invisible(c.codePointAt(0)));
    need(ok && v.replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim(), 'It has no name that can be shown.'); // some letters show nothing at all
    return v.trim();
  }
  const ours = (version) => need(version === VERSION, `It was made by another version of Kajiba (${Number.isFinite(version) ? version : 'unknown'}).`);
  // id: the name of the folder it lies in, when it is read from one. A file that says another is not what its place says it is.
  function head(json, kind, id) {
    need(isObject(json) && json.kajiba === kind, `This is not a ${kind} file.`);
    ours(json.version);
    need(isId(json.id), 'Its id is not one Kajiba can use.');
    need(id === undefined || json.id === id, 'It lies in a folder with another name than its own.');
    return { kajiba: kind, version: VERSION, id: json.id, name: nameOf(json.name) };
  }
  function materialsOf(list) {
    need(Array.isArray(list) && list.length <= MOST.materials, 'Its colours are not a list.');
    const all = new Set();
    return list.map((m) => {
      need(isObject(m) && isRamp(m.ramp), 'A colour is not four tones.');
      for (const hex of m.ramp) { need(!all.has(hex), `Two of its colours share ${hex}.`); all.add(hex); } // a pixel's colour says which tone it is
      return { name: nameOf(m.name), ramp: m.ramp.slice() };
    });
  }

  // A body: { id, name, tall, materials, animations: { <id>: { name, ms: [a time for each step], hands: { right, left } } } }, where hands.right is the
  // point of the hand, [x, y], for each direction and step.
  function body(json, id) {
    const out = head(json, 'body', id);
    need(isWhole(json.tall, 4, CELL.ground), 'Its height is not one that fits.');
    need(isObject(json.animations) && Object.keys(json.animations).length && Object.keys(json.animations).length <= MOST.animations, 'It has no animations.');
    out.tall = json.tall;
    out.materials = materialsOf(json.materials);
    out.animations = {};
    for (const [id, a] of Object.entries(json.animations)) {
      need(isId(id) && isObject(a), 'An animation has no name Kajiba can use.');
      need(areTimes(a.ms), `The times of ${id} are not right.`);
      out.animations[id] = { name: nameOf(a.name), ms: a.ms.slice(), hands: handsOf(a.hands, a.ms.length, id) };
    }
    return out;
  }
  const areTimes = (list) => Array.isArray(list) && list.length > 0 && list.length <= MOST.steps && list.every((ms) => isWhole(ms, 1, MOST.ms));
  function handsOf(hands, steps, id) {
    const point = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => isWhole(v, 0, CELL.size - 1));
    const rows = (list) => Array.isArray(list) && list.length === DIRECTIONS.length && list.every((row) => Array.isArray(row) && row.length === steps && row.every(point));
    need(isObject(hands) && rows(hands.right) && rows(hands.left), `The hands of ${id} are not right.`);
    return { right: hands.right.map((row) => row.map((p) => p.slice())), left: hands.left.map((row) => row.map((p) => p.slice())) };
  }

  // A part: { id, name, body, slot, materials } and either animations: ['stand', ...], each with its sheet, or held: { grip: [x, y] } for a thing in a
  // hand, which is drawn once and fits every animation. over and hides say that it has those sheets too.
  function part(json, id, bodyId) {
    const out = head(json, 'part', id);
    need(isId(json.body), 'It does not say which body it is for.');
    need(bodyId === undefined || json.body === bodyId, 'It is for another body than the one it lies with.');
    need(SLOTS.includes(json.slot), 'It does not say where it is worn.');
    Object.assign(out, { body: json.body, slot: json.slot, materials: materialsOf(json.materials) });
    if (json.held !== undefined) {
      need(json.slot === 'right' || json.slot === 'left', 'Only a thing in a hand is held.');
      need(isObject(json.held) && Array.isArray(json.held.grip) && json.held.grip.length === 2 && json.held.grip.every((v) => isWhole(v, 0, MOST.held - 1)), 'It does not say where it is held.');
      out.held = { grip: json.held.grip.slice() };
      return out;
    }
    need(Array.isArray(json.animations) && json.animations.length && json.animations.length <= MOST.animations && json.animations.every(isId) && new Set(json.animations).size === json.animations.length, 'It does not say which animations it is drawn for.');
    return Object.assign(out, { animations: json.animations.slice(), over: json.over === true && json.slot === 'back', hides: json.hides === true });
  }

  // A saved character: { name, body, colours, wear: { <slot>: { part, colours, hidden } }, times }. colours: for each material a ramp, or null for as it was
  // drawn. hidden: kept on, but not shown. times: the milliseconds of each step of an animation, where they are not the body's own.
  function character(json) {
    need(isObject(json) && json.kajiba === 'character', 'This is not a character file.');
    ours(json.version);
    need(isId(json.body), 'It does not say which body it has.');
    const colours = (list) => { need(list === undefined || (Array.isArray(list) && list.length <= MOST.materials && list.every((c) => c === null || isRamp(c))), 'A colour is not four tones.'); return (list || []).map((c) => c && c.slice()); };
    const out = { kajiba: 'character', version: VERSION, name: nameOf(json.name), body: json.body, colours: colours(json.colours), wear: {}, times: {} };
    for (const slot of SLOTS) {
      const worn = isObject(json.wear) ? json.wear[slot] : undefined;
      if (worn === undefined) continue;
      need(isObject(worn) && isId(worn.part), `It does not say what it wears (${slot}).`);
      out.wear[slot] = { part: worn.part, colours: colours(worn.colours), ...(worn.hidden === true ? { hidden: true } : {}) };
    }
    const times = isObject(json.times) ? Object.entries(json.times) : [];
    need(times.length <= MOST.animations && times.every(([id, ms]) => isId(id) && areTimes(ms)), 'The times of its steps are not right.');
    for (const [id, ms] of times) out.times[id] = ms.slice();
    return out;
  }

  // The pictures that belong to a body or a part, by name, with the size each must have (null: a held thing, at most MOST.held a side). bodyOf: the
  // body's checked json, whose animations say how many steps a sheet has.
  function files(item, bodyOf) {
    if (item.held) return [{ file: 'held.png', steps: null }];
    const list = item.kajiba === 'body' ? Object.keys(item.animations) : item.animations.filter((id) => Object.hasOwn(bodyOf.animations, id));
    return list.flatMap((id) => ['', ...(item.over ? ['.over'] : []), ...(item.hides ? ['.hides'] : [])].map((kind) => ({ file: `${id}${kind}.png`, animation: id, kind: kind.slice(1) || 'sheet', steps: bodyOf.animations[id].ms.length })));
  }

  // Whether a picture has the size its file must have. Asked before the picture is unpacked: its file can be small and the picture enormous.
  const fits = ({ steps }, width, height) => (steps === null ? isWhole(width, 1, MOST.held) && isWhole(height, 1, MOST.held) : width === steps * CELL.size && height === DIRECTIONS.length * CELL.size);

  const api = { VERSION, MOST, isId, body, part, character, files, fits };
  root.CharLibrary = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

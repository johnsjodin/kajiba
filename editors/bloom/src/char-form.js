// The rules of Bloom's Characters (Assemble): a character is the json char-library.js checks, and every change gives a new one. Which colours there are
// to choose from, how four tones are made of one colour, what Random does, and what a part lacks. No browser APIs, nothing is changed in place.
(function (root) {
  'use strict';

  const Library = root.CharLibrary || require('./char-library.js');
  const { CELL } = root.CharMap || require('./char-map.js');
  const { SLOTS, holdSheet } = root.CharStack || require('./char-stack.js');
  const { isHex, bytes } = root.CharPaint || require('./char-paint.js');

  // The places, in the order they are listed. The eyes are always worn, and their colour stands beside the skin's.
  const PLACES = [['hair', 'Hair'], ['beard', 'Beard'], ['head', 'Headwear'], ['clothes', 'Clothes'], ['legs', 'Legs'], ['feet', 'Feet'], ['hands', 'Gloves'], ['back', 'Cape'], ['right', 'Right hand'], ['left', 'Left hand']]
    .map(([id, name]) => ({ id, name }));

  // Colours to choose from: four tones each, dark to light.
  const ramps = (named) => Object.entries(named).map(([name, text]) => ({ name, ramp: text.split(' ') }));
  const COLOURS = ramps({
    Night: '221b4d 39338a 5450b8 7478dc', Sea: '0f2f38 1c5a66 2f8f95 62c4bf', Forest: '14301f 245c38 3f8a4e 6fb865', Gold: '5a3a12 9a6a24 dca83e f4d77a',
    Orange: '5a2410 a04a1c d8752c f2a65a', Crimson: '4a0f1c 8a1f2e b8323f d65451', Rose: '5a1c3c 9a3a66 d0648f f0a0bd', Violet: '2f1440 5a2a78 8a48ad b87ad6',
    Brown: '2e1a12 5c3823 8a5a35 b98450', Black: '14141c 2a2a36 444454 666678', Steel: '2a3242 62728a 9aacc0 d8e3ec', White: '5d6274 9aa1b4 cbd1dd f2f4f8',
  });
  const SKINS = ramps({
    Light: '6b3a2c bd7654 e8ac84 fbdcc0', Tan: '4f2a1e 9a5c3c c98a5c e6b183', Dark: '2e1a16 5c3527 85523a a9724f', Goblin: '24401f 47753a 74a64f a5cf74',
    Troll: '2b3350 4e6088 7a8fb5 a9bcd6', Undead: '3a3d3c 6f7a74 a2aea3 cfd8c9',
  });
  const PEOPLE = 3; // the first of them, which Random keeps to

  // Four tones of one colour, which is the third of them (the one most of a thing has). A colour near black or white is moved a little, so that there
  // is room for darker and lighter ones.
  function rampOf(hex) {
    if (!isHex(hex)) throw new Error('Not a colour: ' + hex);
    const rgb = bytes(hex), light = (Math.max(...rgb) + Math.min(...rgb)) / 2 / 255, to = Math.min(0.82, Math.max(0.2, light));
    const toward = (c, aim, part) => c + (aim - c) * part;
    const main = rgb.map((c) => (to > light ? toward(c, 255, (to - light) / (1 - light)) : to < light ? toward(c, 0, 1 - to / light) : c));
    const text = (list) => list.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');
    return [main.map((c) => c * 0.4), main.map((c) => c * 0.7), main, main.map((c) => toward(c, 255, 0.42))].map(text);
  }
  const EYES = Object.entries({ Green: '3fa860', Brown: '8a5a35', Amber: 'e0a030', Red: 'd04048', Violet: '9a5ad0', Grey: '8a94a4' }).map(([name, hex]) => ({ name, ramp: rampOf(hex) }));
  // Anything as text, in which the order something was put on in, or a time was set in, makes no difference.
  const textOf = (v) => JSON.stringify(v || null, (key, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
  const same = (a, b) => textOf(a) === textOf(b);

  // --- A character -----------------------------------------------------------------------------------------------------------

  const partsFor = (library, body, slot) => library.parts.filter((p) => p.body === body && p.slot === slot);
  const partOf = (library, character, slot) => {
    const worn = character.wear[slot];
    return (worn && library.parts.find((p) => p.body === character.body && p.slot === slot && p.id === worn.part)) || null;
  };
  const bodyOf = (library, character) => library.bodies.find((b) => b.id === character.body) || null;

  // A body with its eyes and nothing on.
  function fresh(library, body) {
    const eyes = partsFor(library, body, 'eyes')[0];
    return { kajiba: 'character', version: Library.VERSION, name: 'New character', body, colours: [], wear: eyes ? { eyes: { part: eyes.id, colours: [] } } : {}, times: {} };
  }
  // Colours without the nulls at the end, which say nothing.
  const chosen = (list) => list.slice(0, list.findLastIndex((c) => c) + 1);
  // Puts a part on, in place of the one there, or takes it off (null). colours: the ones it had the last time it was worn.
  function wear(character, slot, part, colours = []) {
    const { [slot]: gone, ...rest } = character.wear;
    return { ...character, wear: part ? { ...rest, [slot]: { part, colours: chosen(colours) } } : rest };
  }
  const bare = (character) => ({ ...character, wear: character.wear.eyes ? { eyes: character.wear.eyes } : {} });
  // Another colour (four tones, or null for as it was drawn) for material `i` of what is in `slot`, or of the body.
  function colour(character, slot, i, ramp) {
    const change = (list) => { const out = Array.from({ length: Math.max(list.length, i + 1) }, (_, k) => list[k] || null); out[i] = ramp; return chosen(out); };
    if (slot === 'body') return { ...character, colours: change(character.colours) };
    const worn = character.wear[slot];
    return worn ? { ...character, wear: { ...character.wear, [slot]: { ...worn, colours: change(worn.colours) } } } : character;
  }
  function hide(character, slot, hidden) {
    const { hidden: was, ...worn } = character.wear[slot];
    return { ...character, wear: { ...character.wear, [slot]: hidden ? { ...worn, hidden: true } : worn } };
  }

  // How long each step of an animation is shown, in milliseconds: the body's, or the character's own, as long as it has as many steps.
  function times(character, body, animation) {
    const own = Object.hasOwn(character.times, animation) ? character.times[animation] : null, drawn = body.animations[animation].ms;
    return own && own.length === drawn.length ? own : drawn;
  }
  function setTime(character, body, animation, step, ms) {
    const list = times(character, body, animation).map((was, s) => (s === step ? ms : was)), { [animation]: gone, ...rest } = character.times;
    return { ...character, times: same(list, body.animations[animation].ms) ? rest : { ...rest, [animation]: list } };
  }
  const LEAST_MS = 10;

  // Another part and colour in every place that has any. random: a number from 0 to 1, as Math.random. Never bare, and more often with hair and shoes
  // than with something in the hand.
  const OFTEN = { clothes: 1, hair: 0.8, legs: 0.8, feet: 0.8 }, SELDOM = 0.35;
  function randomly(library, character, random) {
    const any = (list) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];
    let out = bare(character);
    out = colour(out, 'body', 0, any([null, ...SKINS.slice(1, PEOPLE)].map((s) => s && s.ramp)));
    if (out.wear.eyes) out = colour(out, 'eyes', 0, any([null, ...EYES.map((e) => e.ramp)]));
    for (const { id } of PLACES) {
      const parts = partsFor(library, character.body, id);
      if (!parts.length || random() >= (OFTEN[id] || SELDOM)) continue;
      const part = any(parts);
      out = wear(out, id, part.id, part.materials.map(() => any([null, ...COLOURS.map((c) => c.ramp)])));
    }
    return out;
  }

  // The character on another body: what the new body has a part of the same name and place for stays on, and the colours stay.
  function onBody(library, character, body) {
    const out = { ...fresh(library, body), name: character.name, colours: character.colours };
    for (const slot of SLOTS) {
      const worn = character.wear[slot];
      if (worn && partsFor(library, body, slot).some((p) => p.id === worn.part)) out.wear = { ...out.wear, [slot]: worn };
    }
    return out;
  }

  // Why what is worn does not show, though it is not hidden: the places whose part is not in the library, and those whose part is not drawn for the
  // animation.
  const worn = (character) => SLOTS.filter((slot) => character.wear[slot] && !character.wear[slot].hidden);
  const gone = (library, character) => worn(character).filter((slot) => !partOf(library, character, slot));
  const draws = (part, animation) => !!part.held || part.animations.includes(animation);
  const lacking = (library, character, animation) => worn(character).filter((slot) => { const part = partOf(library, character, slot); return part && !draws(part, animation); });

  // --- Its pictures ----------------------------------------------------------------------------------------------------------

  // What char-stack.js puts together for an animation: { body, worn }, or null before the body's pictures are here. picturesOf(a part, or null for the
  // body) gives { held: picture }, or { sheet, over, hides } for the animation, or null.
  function dress(library, character, animation, picturesOf) {
    const body = bodyOf(library, character), drawn = body && picturesOf(null), out = {};
    if (!drawn) return null;
    for (const slot of worn(character)) {
      const part = partOf(library, character, slot), pictures = part && draws(part, animation) ? picturesOf(part) : null;
      if (!pictures) continue;
      const sheets = part.held ? { sheet: holdSheet({ ...pictures.held, grip: part.held.grip }, body.animations[animation].hands[slot]) } : pictures;
      out[slot] = { ...sheets, materials: part.materials, colours: character.wear[slot].colours };
    }
    return { body: { sheet: drawn.sheet, materials: body.materials, colours: character.colours }, worn: out };
  }
  // The animation a small picture of something shows: standing, or the first it is drawn for.
  const still = (body, part) => { const has = Object.keys(body.animations).filter((id) => !part || draws(part, id)); return has.includes('stand') ? 'stand' : has[0] || null; };
  // The box of the solid pixels of w × h of a picture from (x, y): { x, y, w, h }, or null when there are none.
  function boxOf({ data, width }, x, y, w, h) {
    let left = w, right = -1, top = h, bottom = -1;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (data[((y + j) * width + x + i) * 4 + 3]) { left = Math.min(left, i); right = Math.max(right, i); top = Math.min(top, j); bottom = j; }
    return right < 0 ? null : { x: x + left, y: y + top, w: right - left + 1, h: bottom - top + 1 };
  }
  // How many pixels a side of the cell's middle hold all that is drawn in a sheet, but at least `least`.
  function reach({ data, width, height }, least) {
    const half = CELL.size / 2;
    let most = least / 2;
    for (let k = 0; k < width * height; k++) if (data[k * 4 + 3]) { const x = (k % width) % CELL.size, y = Math.floor(k / width) % CELL.size; most = Math.max(most, half - x, x + 1 - half, half - y, y + 1 - half); }
    return most * 2;
  }

  const api = { dress, still, boxOf, reach, PLACES, COLOURS, SKINS, EYES, LEAST_MS, rampOf, textOf, same, partsFor, partOf, bodyOf, fresh, wear, bare, colour, hide, times, setTime, randomly, onBody, gone, draws, lacking };
  root.CharForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

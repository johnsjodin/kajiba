// A garment as a map of its own, from a drawing of it on the body and the body's map in the same step (char-map.js). The garment is drawn in colours
// nobody else has, so nothing is cut out; the rules here are what a drawing leaves open: the body never shows at the side of a robe, the head is
// in front of a collar, and what a hat hides. No browser APIs, nothing is changed in place.
//
// The drawing's parts are named by what they are: 'main', 'sleeve', 'belt', 'leg' are cloth; 'head', 'hand', 'foot', 'body' are the one who wears it.
(function (root) {
  'use strict';

  const Map_ = root.CharMap || require('./char-map.js');
  const { CELL, AIR, BODY, isArm, isLeg, beside } = Map_;
  const HEAD = 0;
  const CLOTHES = ['main', 'sleeve', 'belt', 'legR', 'legL'];
  const near = (map, k) => beside(k).filter((q) => q >= 0).map((q) => map[q]);

  // Without pixels that have no neighbour of the garment's.
  const joined = (map) => map.map((part, k) => (part !== AIR && near(map, k).some((q) => q !== AIR) ? part : AIR));

  // Something worn on the body: a robe, armour, a shirt. The map's parts are CLOTHES. legs: it covers the legs too.
  function clothes({ map: drawn, names }, body, { side = false, legs = false } = {}) {
    const part = (name) => CLOTHES.indexOf(name), [MAIN, SLEEVE, BELT] = [0, 1, 2];
    let out = new Int8Array(body.length).fill(AIR);
    body.forEach((under, k) => {
      const is = drawn[k] === AIR ? '' : names[drawn[k]];
      if (under === HEAD) return; // the head is in front of the collar
      if (legs && (is === 'leg' || (isLeg(under) && is !== 'main'))) {
        const leg = isLeg(under) ? under : near(body, k).find(isLeg);
        out[k] = part(leg === undefined ? 'legR' : BODY[leg]);
      } else if (is === 'main') out[k] = !side && isArm(under) ? SLEEVE : MAIN;
      else if (is === 'sleeve') out[k] = SLEEVE;
      else if (is === 'belt') out[k] = BELT;
      else if (is !== 'hand' && under !== AIR && !isLeg(under)) out[k] = isArm(under) ? SLEEVE : MAIN; // the body never shows beside it
    });
    if (side) for (let k = out.length - 1; k >= CELL.size; k--) { // the arms sit a pixel lower, as on the body
      if (body[k] === HEAD) continue;
      if (out[k - CELL.size] === SLEEVE) out[k] = SLEEVE; else if (out[k] === SLEEVE) out[k] = MAIN;
    }
    return joined(out);
  }

  // Something that hangs round the body, such as a cape: where it is seen on the bare body. Its collar lies over the clothes, from the front.
  function hanging({ map: drawn, names }, body, { side = false } = {}) {
    const MAIN = names.indexOf('main'), over = new Int8Array(body.length).fill(AIR);
    const out = joined(drawn.map((part, k) => (part === MAIN && body[k] !== HEAD && !(side && BODY[body[k]] === 'armR') ? 0 : AIR)));
    if (!side) out.forEach((part, k) => { if (part !== AIR && BODY[body[k]] === 'torso') over[k] = 0; });
    return { map: out, over };
  }

  // Something on the head, drawn once on the standing figure. parts: which of the drawing's parts it is; kind: how far down it can reach.
  // head: { top, bottom } of the head (char-map.js headOf); body: the standing body.
  const REACH = {
    hat: () => true,
    helmet: (y, k, head, body, name) => name !== 'plume' || y <= head.bottom - 2, // red below that is an arm
    beard: (y, k, head) => y < head.bottom + 7,
    hair: (y, k, head, body, name, back) => y <= head.bottom + 1 || (y <= head.bottom + 3 && (back || !isArm(body[k]))),
  };
  function onHead({ map: drawn, names }, body, head, { kind, parts, back = false }) {
    const out = drawn.map((part, k) => {
      const place = part === AIR ? -1 : parts.indexOf(names[part]);
      return place >= 0 && REACH[kind](Math.floor(k / CELL.size), k, head, body, names[part], back) ? place : AIR;
    });
    return joined(out);
  }

  // What something on the head hides of the head and the hair: 1 where hidden. A hat hides all above its brim, a helmet the skull and the ears: what is
  // air or the helmet itself where the head would be, and from the front and behind all that is outside it. The chin stays, whatever is drawn there.
  function hiddenByHat(worn) {
    const { size } = CELL, low = new Array(size).fill(-1), out = new Uint8Array(worn.length);
    worn.forEach((part, k) => { if (part !== AIR) low[k % size] = Math.floor(k / size); });
    return out.map((_, k) => (Math.floor(k / size) < low[k % size] ? 1 : 0));
  }
  function hiddenByHelmet(worn, shell, { map: drawn }, body, { side = false } = {}) {
    const { size } = CELL, columns = [];
    worn.forEach((part, k) => { if (part === shell) columns.push(k % size); });
    if (shell < 0 || !columns.length) throw new Error('There is no helmet in the drawing.'); // or the whole head would be hidden
    const x0 = Math.min(...columns), x1 = Math.max(...columns);
    return Uint8Array.from(body, (part, k) => (part === HEAD && (drawn[k] === AIR || worn[k] !== AIR || (!side && (k % size < x0 || k % size > x1))) ? 1 : 0));
  }

  const api = { CLOTHES, clothes, hanging, onHead, hiddenByHat, hiddenByHelmet, joined };
  root.CharWear = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

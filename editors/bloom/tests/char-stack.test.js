'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../src/char-stack.js');
const { CELL } = require('../src/char-map.js');
const { at } = require('./char-pictures.js');

const C = CELL.size;
const ramp = (n) => [1, 2, 3, 4].map((t) => `${n}${t}0000`);
// A sheet of one step with these pixels in every direction: { 'x,y': colour }.
function sheetOf(pixels, steps = 1, rows = [0, 1, 2, 3]) {
  const sheet = K.emptySheet(steps);
  for (const r of rows) for (const [p, hex] of Object.entries(pixels)) { const [x, y] = p.split(',').map(Number); sheet.data.set([...Buffer.from(hex, 'hex'), 255], ((r * C + y) * sheet.width + x) * 4); }
  return sheet;
}
const part = (n, pixels, more = {}) => ({ sheet: sheetOf(Object.fromEntries(pixels.map((p) => [p, ramp(n)[0]]))), materials: [{ ramp: ramp(n) }], ...more });
const seen = (sheet, x = 5, y = 5) => K.DIRECTIONS.map((_, r) => at(sheet, x, r * C + y).slice(0, 1));

test('every slot has its place in every direction, and no two layers the same', () => {
  for (const direction of K.DIRECTIONS) assert.deepEqual([...K.ORDER[direction]].sort(), ['body', 'over', ...K.SLOTS].sort(), direction);
});

test('stack: what is in front is a rule for each direction', () => {
  const worn = { clothes: part(2, ['5,5']), back: part(3, ['5,5']), right: part(4, ['5,5']), left: part(5, ['5,5']), head: part(6, ['5,5']) }, only = (...names) => Object.fromEntries(names.map((n) => [n, worn[n]]));
  const body = part(1, ['5,5']);
  assert.deepEqual(seen(K.stack(body, {})), ['1', '1', '1', '1']);
  assert.deepEqual(seen(K.stack(body, only('back'))), ['1', '3', '3', '3'], 'a cape is behind the body only from the front');
  assert.deepEqual(seen(K.stack(body, only('right'))), ['4', '1', '4', '1']);
  assert.deepEqual(seen(K.stack(body, only('left'))), ['5', '5', '1', '1']);
  assert.deepEqual(seen(K.stack(body, only('clothes', 'back', 'head'))), ['6', '6', '6', '6']);
});

test('stack: the collar of a cape lies over the clothes', () => {
  const back = part(3, [], { over: sheetOf({ '5,5': ramp(3)[1] }, 1, [0]) }), out = K.stack(part(1, ['5,5']), { clothes: part(2, ['5,5']), back });
  assert.deepEqual(seen(out), ['3', '2', '2', '2']);
  assert.deepEqual(seen(K.stack(part(1, ['5,5']), { back: { ...back, colours: [ramp(7)] } })), ['7', '1', '1', '1'], 'in the colours of the cape');
  assert.deepEqual(seen(K.stack(part(1, ['5,5']), { clothes: { ...back } })), ['1', '1', '1', '1'], 'nothing else has a collar');
});

test('stack: a hat hides the head, the hair and the eyes under it, not the clothes', () => {
  const head = part(6, [], { hides: sheetOf({ '5,5': 'ffffff', '6,5': 'ffffff' }) }), body = part(1, ['5,5', '6,5', '7,5']);
  const out = K.stack(body, { hair: part(2, ['5,5']), eyes: part(3, ['5,5']), clothes: part(4, ['6,5']), head });
  assert.deepEqual([5, 6, 7].map((x) => at(out, x, 5).slice(0, 1)), ['', '4', '1']);
});

test('stack: each part in the colours chosen for it, and the sheets it got are not changed', () => {
  const body = part(1, ['5,5']), clothes = part(2, ['6,5'], { colours: [['a10000', 'a20000', 'a30000', 'a40000']] }), before = clothes.sheet.data.slice();
  const out = K.stack({ ...body, colours: [['b10000', 'b20000', 'b30000', 'b40000']] }, { clothes });
  assert.deepEqual([at(out, 5, 5), at(out, 6, 5)], ['b10000', 'a10000']);
  assert.deepEqual(clothes.sheet.data, before);
});

test('pieces: laid on each other in the order of each direction they are the figure', () => {
  const pixels = ['5,5', '6,5', '7,5', '8,5'], body = part(1, pixels);
  const worn = {
    hair: part(2, ['5,5', '6,5']), clothes: part(3, ['6,5', '7,5'], { colours: [ramp(9)] }), right: part(4, ['7,5']), legs: { sheet: null },
    back: part(5, ['7,5', '8,5'], { over: sheetOf({ '8,5': ramp(5)[1] }, 1, [0]) }), head: part(6, ['9,5'], { hides: sheetOf({ '5,5': 'ffffff' }) }),
  };
  const apart = K.pieces(body, worn), whole = K.stack(body, worn), laid = K.emptySheet(1);
  assert.deepEqual(apart.map((p) => p.id), ['body', 'over', 'hair', 'head', 'clothes', 'back', 'right']);
  K.DIRECTIONS.forEach((direction, r) => {
    for (const id of K.ORDER[direction]) {
      const piece = apart.find((p) => p.id === id);
      for (let k = r * C * C; piece && k < (r + 1) * C * C; k++) if (piece.sheet.data[k * 4 + 3]) laid.data.set(piece.sheet.data.subarray(k * 4, k * 4 + 4), k * 4);
    }
  });
  assert.deepEqual(laid.data, whole.data);
  assert.equal(at(apart[0].sheet, 5, 5), '', 'what the hat hides is cut away');
});

test('stack: a part that is not drawn for the animation is left out, and one of another size is refused', () => {
  const body = part(1, ['5,5']);
  assert.deepEqual(seen(K.stack(body, { clothes: { sheet: null } })), ['1', '1', '1', '1']);
  assert.throws(() => K.stack(body, { clothes: { sheet: sheetOf({}, 2), materials: [] } }), /clothes has another size/);
  assert.throws(() => K.stack(body, { head: part(6, [], { hides: sheetOf({}, 2) }) }), /head has another size/);
});

test('layCells: a row for each direction and a column for each step', () => {
  const cell = (v) => new Uint8ClampedArray(C * C * 4).fill(v), sheet = K.layCells([[1, 2], [3, 4], [5, 6], [7, 8]].map((row) => row.map(cell)));
  assert.deepEqual([sheet.width, sheet.height], [2 * C, 4 * C]);
  assert.deepEqual([0, 1, 2, 3].map((r) => [0, 1].map((s) => sheet.data[((r * C + 9) * sheet.width + s * C + 9) * 4])), [[1, 2], [3, 4], [5, 6], [7, 8]]);
});

test('holdSheet: the grip is at the hand in every step, and nothing goes into the ground or out of its cell', () => {
  const thing = { data: new Uint8ClampedArray(3 * 4).map((_, i) => (i % 4 === 3 ? 255 : 16 * (Math.floor(i / 4) + 1))), width: 1, height: 3, grip: [0, 1] };
  const hands = [[[10, 20], [12, 20]], [[10, 0], [0, 20]], [[10, CELL.ground - 1], [1, 1]], [[C - 1, 20], [1, 1]]], sheet = K.holdSheet(thing, hands);
  const column = (r, s, x, y) => [0, 1, 2].map((j) => at(sheet, s * C + x, r * C + y + j).slice(0, 1));
  assert.deepEqual(column(0, 0, 10, 19), ['1', '2', '3']);
  assert.deepEqual(column(0, 1, 12, 19), ['1', '2', '3']);
  assert.deepEqual(column(1, 0, 10, 0), ['2', '3', '']);
  assert.equal(at(sheet, 10, C - 1), '', 'not into the direction above');
  assert.deepEqual(column(2, 0, 10, CELL.ground - 2), ['1', '2', '']);
});

test('holdSheet: a thing bigger than a cell is refused', () => {
  assert.throws(() => K.holdSheet({ data: new Uint8ClampedArray(0), width: 65, height: 1, grip: [0, 0] }, [[[1, 1]], [[1, 1]], [[1, 1]], [[1, 1]]]), /too big/);
});

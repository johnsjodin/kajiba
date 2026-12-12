'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/char-map.js');
const { mapOf, rowsOf, drawingOf } = require('./char-pictures.js');

const { CELL, AIR, LINE } = M, S = CELL.size, G = CELL.ground;
const LETTERS = 'hTsRLrl'; // BODY, in its order
const COLOURS = { h: [245, 220, 0], T: [128, 210, 0], x: [10, 10, 10], o: [255, 255, 255] };
const PALETTE = { head: [[245, 220, 0]], torso: [[128, 210, 0], [60, 120, 0]] };

test('classify: paper, line, and the nearest part, also by a second colour', () => {
  const drawing = M.classify(drawingOf(['.hT', 'xod'], { ...COLOURS, d: [62, 118, 4] }), PALETTE);
  assert.deepEqual([...drawing.parts], [AIR, 0, 1, LINE, AIR, 1]);
  assert.deepEqual(drawing.names, ['head', 'torso']);
  assert.equal(M.classify(drawingOf(['d'], { d: [80, 110, 60] }), PALETTE, { dark: 120 }).parts[0], LINE);
});

test('classify reads three bytes a pixel as well as four', () => {
  assert.deepEqual([...M.classify({ data: new Uint8Array([245, 220, 0, 255, 255, 255]), width: 2, height: 1 }, PALETTE).parts], [0, AIR]);
});

test('box: where a part is, and a stray pixel does not count', () => {
  const rows = Array.from({ length: 12 }, (_, y) => (y >= 4 && y < 9 ? '...hhhhh....' : y === 1 ? '..........h.' : '............'));
  const drawing = M.classify(drawingOf(rows, COLOURS), PALETTE);
  assert.deepEqual(M.box(drawing, (p) => p === 0), { x0: 3, x1: 7, y0: 4, y1: 8 });
  assert.equal(M.box(drawing, (p) => p === 1), null);
});

test('cells: each sprite pixel takes what fills most of it, with the feet above the ground', () => {
  const drawing = M.classify(drawingOf(['hhTT', 'hhTT', 'TTTT'], COLOURS, 4), PALETTE);
  const { map, line } = M.cells(drawing, { cx: 8, ground: 12, inv: 4 });
  assert.deepEqual(rowsOf(map, 'hT', S / 2 - 3, G - 4, 6, 5), ['......', '.hhTT.', '.hhTT.', '.TTTT.', '......']);
  assert.ok(line.every((v) => v === 0));
});

test('cells: a pixel of only line takes the part above it, and says it is line', () => {
  const { map, line } = M.cells(M.classify(drawingOf(['hh', 'xx', 'TT'], COLOURS, 4), PALETTE), { cx: 4, ground: 12, inv: 4 });
  assert.deepEqual(rowsOf(map, 'hT', S / 2 - 1, G - 3, 2, 3), ['hh', 'hh', 'TT']);
  assert.equal(line[(G - 2) * S + S / 2], 1);
});

test('cells: nothing is read under the ground, where a toe in the drawing can reach', () => {
  const { map } = M.cells(M.classify(drawingOf(['TT', 'TT'], COLOURS, 4), PALETTE), { cx: 4, ground: 4, inv: 4 });
  assert.equal(map.filter((p) => p !== AIR).length, 2);
});

test('cells: raised rows move up one, and the last of them comes twice', () => {
  const colours = { ...COLOURS }, drawing = M.classify(drawingOf(['hh', 'TT', 'hT', 'Th'], colours, 4), PALETTE), top = G - 4;
  const { map } = M.cells(drawing, { cx: 4, ground: 16, inv: 4, raise: [top, top + 1] });
  assert.deepEqual(rowsOf(map, 'hT', S / 2 - 1, top, 2, 4), ['TT', 'hT', 'hT', 'Th']);
});

test('settle: a pixel alone takes the part most of its neighbours have, never the fixed one', () => {
  const map = mapOf(['TTT', 'TRT', 'TTT'], LETTERS, 10, 10);
  assert.equal(M.settle(map, 0)[11 * S + 11], 1);
  assert.equal(map[11 * S + 11], 3, 'the map it got is not changed');
  const head = mapOf(['.h.', 'hRT', '.h.'], LETTERS, 10, 10);
  assert.equal(M.settle(head, 0)[11 * S + 11], 1);
  assert.equal(M.settle(mapOf(['TTT', 'ThT', 'TTT'], LETTERS, 10, 10), 0)[11 * S + 11], 0, 'the fixed part stays');
});

// Three rows of head, the widest in the middle, round the cell's middle.
const HEAD = ['.hh.', 'hhhh', 'hhhh', '.hh.'];
test('headOf: the same from both sides from the front, and with a row left out what is under it moves up', () => {
  const uneven = mapOf(['.hh.', 'hhh.', 'hhhh', '.hh.'], LETTERS, S / 2 - 2, 20), head = M.headOf(uneven);
  assert.equal(head.pixels.length, 12, 'the right half is the left one turned round');
  assert.deepEqual([head.top, head.bottom, head.left], [20, 23, S / 2 - 2]);
  const short = M.headOf(uneven, { without: 1 });
  assert.deepEqual([short.top, short.bottom, short.pixels.length], [20, 22, 8]);
});

test('headOf: from the side it has a nose, seven rows under the top', () => {
  const rows = Array.from({ length: 10 }, () => 'hhh'), head = M.headOf(mapOf(rows, LETTERS, 30, 10), { side: true });
  assert.equal(head.pixels.length, 31);
  assert.ok(head.pixels.some(([x, y]) => x === 33 && y === 17));
});

test('mapWithoutRow: what is under the row moves up, and null changes nothing', () => {
  const map = mapOf(['TT', 'RR', 'LL'], LETTERS, 10, 10);
  assert.deepEqual(rowsOf(M.mapWithoutRow(map, 11), LETTERS, 10, 10, 2, 3), ['TT', 'LL', '..']);
  assert.deepEqual(M.mapWithoutRow(map, null), map);
});

test('body: the head is the standing one wherever the step drew it, and follows dy', () => {
  const head = M.headOf(mapOf(HEAD, LETTERS, S / 2 - 2, 20)), step = mapOf(['hhhhhh', 'hhhhhh', '......', '......', '..TT..', '..TT..'], LETTERS, S / 2 - 3, 20);
  assert.deepEqual(rowsOf(M.body(step, head), LETTERS, S / 2 - 3, 20, 6, 6), ['..hh..', '.hhhh.', '.hhhh.', '..hh..', '..TT..', '..TT..']);
  assert.deepEqual(rowsOf(M.body(step, head, { dy: 1 }), LETTERS, S / 2 - 3, 20, 6, 6), ['......', '..hh..', '.hhhh.', '.hhhh.', '..hh..', '..TT..']);
});

test('body: no gap under the chin', () => {
  const head = M.headOf(mapOf(HEAD, LETTERS, S / 2 - 2, 20)), step = mapOf(['.TTTT.', '.TTTT.'], LETTERS, S / 2 - 3, 25);
  assert.deepEqual(rowsOf(M.body(step, head), LETTERS, S / 2 - 3, 23, 6, 3), ['..hh..', '.TTTT.', '.TTTT.']);
});

test('body: from the side it is never thinner than six pixels, the belly first, but a row with a leg is left', () => {
  const head = M.headOf(mapOf(['hh', 'hh'], LETTERS, S / 2 - 1, 20), { side: true });
  const step = mapOf(['TTTT', 'TTTT', 'TTTT', 'ssrr', 'rrrr'], LETTERS, 30, G - 6), rows = rowsOf(M.body(step, head, { side: true }), LETTERS, 28, G - 6, 8, 5);
  assert.deepEqual(rows, ['.TTTTTT.', '.TTTTTT.', '.TTTTTT.', '..ssrr..', '..rrrr..']);
});

test('armsLower: the near arm goes over everything but the head, the far one only over air, and the shoulder becomes body', () => {
  assert.deepEqual(rowsOf(M.armsLower(mapOf(['TRT', 'TRT', 'TTT'], LETTERS, 10, 10)), LETTERS, 10, 10, 3, 3), ['TTT', 'TRT', 'TRT']);
  assert.deepEqual(rowsOf(M.armsLower(mapOf(['TL.', 'TL.', 'TT.'], LETTERS, 10, 10)), LETTERS, 10, 10, 3, 3), ['TT.', 'TL.', 'TT.']);
});

test('mirror: turned round, with the sides exchanged when asked, and of the kind it got', () => {
  const map = mapOf(['RTl'], LETTERS, 10, 10);
  assert.deepEqual(rowsOf(M.mirror(map, M.swapSides), LETTERS, S - 13, 10, 3, 1), ['rTL']);
  assert.deepEqual(rowsOf(M.mirror(map), LETTERS, S - 13, 10, 3, 1), ['lTR']);
  assert.deepEqual(M.mirror(M.mirror(map, M.swapSides), M.swapSides), map);
  const line = new Float32Array(S * S);
  line[5] = 0.25;
  assert.equal(M.mirror(line)[S - 6], 0.25);
});

test('hand: the lowest pixel of the arm, or where it would be', () => {
  assert.deepEqual(M.hand(mapOf(['R.', 'R.', '.R'], LETTERS, 10, 20), 'armR'), [11, 22]);
  assert.deepEqual(M.hand(mapOf(['T'], LETTERS, 10, 20), 'armL'), [S / 2, G - 9]);
  assert.deepEqual(M.hand(mapOf(['T'], LETTERS, 10, 20), 'armL', -5), [S / 2 - 5, G - 9]);
  assert.deepEqual(M.hand(mapOf(['R'], LETTERS, 10, 20), 'armR', -5), [10, 20], 'a hand that is seen is where it is');
});

test('farLeg: the leg whose foot is clearly higher, and none when both are down', () => {
  const legs = { r: [250, 125, 0], l: [0, 205, 230] }, palette = { legR: [legs.r], legL: [legs.l] };
  const far = (rows) => M.farLeg(M.classify(drawingOf(rows, legs, 4), palette), 4);
  assert.equal(far(['rr.ll', 'rr.ll', '...ll', '...ll', '...ll']), 'legR');
  assert.equal(far(['rr.ll', 'rr...', 'rr...', 'rr...']), 'legL');
  assert.equal(far(['rr.ll', 'rr.ll', '...ll']), null);
});

test('cells: a pixel that is mostly paper is air', () => {
  const { map } = M.cells(M.classify(drawingOf(['T..', 'T..', 'T..'], COLOURS), PALETTE), { cx: 1.5, ground: 3, inv: 3 });
  assert.equal(map.filter((p) => p !== AIR).length, 0);
});

test('body: a stray pixel of an arm in the chest goes, and so does a thread of shorts down a leg', () => {
  const head = M.headOf(mapOf(HEAD, LETTERS, S / 2 - 2, 20)), x = S / 2 - 3;
  const out = M.body(mapOf(['TTTTTT', 'TTRTTT', 'TTTTTT'], LETTERS, x, 26), head);
  assert.deepEqual(rowsOf(out, LETTERS, x, 26, 6, 3), ['TTTTTT', 'TTTTTT', 'TTTTTT']);
  const legs = M.body(mapOf(['ssssss', 'rrrlll', 'rrslll', 'rrslll'], LETTERS, x, G - 4), head);
  assert.deepEqual(rowsOf(legs, LETTERS, x, G - 4, 6, 4), ['ssssss', 'rrrlll', 'rrrlll', 'rrrlll']);
});

test('body: from the side the arms sit a pixel lower than they were drawn', () => {
  const head = M.headOf(mapOf(['hh', 'hh'], LETTERS, S / 2 - 1, 20), { side: true }), x = S / 2 - 3, step = mapOf(Array(3).fill('TTRRTT').concat(['TTTTTT', 'TTTTTT']), LETTERS, x, 30);
  assert.deepEqual(rowsOf(M.body(step, head, { side: true }), LETTERS, x, 30, 6, 5), ['TTTTTT', 'TTRRTT', 'TTRRTT', 'TTRRTT', 'TTTTTT']);
  assert.deepEqual(rowsOf(M.body(step, head), LETTERS, x, 30, 6, 5)[0], 'TTRRTT');
});

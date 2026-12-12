'use strict';
// A little colour-coded figure, drawn here in letters, through the whole of tools/characters.js: drawings in, a library out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('../../../tools/characters.js');
const Library = require('../src/char-library.js');
const { CELL } = require('../src/char-map.js');
const { drawingOf, at } = require('./char-pictures.js');

const C = CELL.size, SCALE = 4;
const INK = { h: [245, 220, 0], T: [128, 210, 0], s: [125, 125, 125], R: [225, 20, 25], L: [0, 100, 235], r: [250, 125, 0], l: [0, 205, 230], m: [215, 10, 140], a: [120, 45, 165], c: [12, 88, 30], k: [38, 60, 130], e: [35, 80, 140], p: [230, 10, 15] };
const colours = (map) => Object.fromEntries(Object.entries(map).map(([name, letters]) => [name, [...letters].map((c) => INK[c])]));
const HEAD = ['....hhhh....', '...hhhhhh...', '..hhhhhhhh..', '..hhhhhhhh..', '..hhhhhhhh..', '..hhhhhhhh..', '..hhhhhhhh..', '..hhhhhhhh..', '..hhhhhhhh..', '...hhhhhh...'];
const FRONT = [...HEAD, '..RRTTTTLL..', '..RRTTTTLL..', '..RRssssLL..', '...rrrlll...', '...rrrlll...', '...rrrlll...', '...rrrlll...', '...rrrlll...'];
const LIFTED = [...FRONT.slice(0, 16), '......lll...', '......lll...']; // the right foot is up
const SIDE = [...HEAD, '...TTRRTT...', '...TTRRTT...', '...ssRRss...', '....rrrr....', '....rrrr....', '....rrrr....', '....rrrr....', '....rrrr....'];
const STEP = [...HEAD, '.RRTTTTTT...', '.RRTTTTTTLL.', '.RRTTTTTTLL.', '...ssssss...', '...rrllll...', '..rrr..lll..', '.rrr....lll.', '.rrr....lll.']; // the right arm and leg behind
const dressed = (rows, letters) => rows.map((row) => row.replace(/[^.]/g, (c) => letters[c] || c));
const ROBE = { T: 'm', s: 'm', R: 'a', L: 'a', r: 'm', l: 'm' };
const PICTURES = {
  front: FRONT, side: SIDE, 'walk-front': LIFTED, 'walk-side-0': SIDE, 'walk-side-1': STEP,
  robe: dressed(FRONT, ROBE), 'robe-side': dressed(SIDE, ROBE), 'robe-lifted': dressed(LIFTED, ROBE), 'robe-step': dressed(STEP, ROBE),
  cape: FRONT.map((row, y) => (y >= 10 && y < 17 ? 'cc' + row.slice(2, 10) + 'cc' : row)), 'cape-back': FRONT.map((row, y) => (y >= 10 && y < 17 ? row.replace(/[^.]/g, 'c') : row)), 'cape-side': SIDE.map((row, y) => (y >= 10 && y < 17 ? 'ccc' + row.slice(3) : row)),
  beard: FRONT.map((row, y) => (y === 9 || y === 10 ? '...llllll...' : row)), trousers: dressed(LIFTED, { ...ROBE, r: 'c', l: 'c' }), 'trousers-side': dressed(SIDE, { ...ROBE, r: 'c', l: 'c' }), 'trousers-step': dressed(STEP, { ...ROBE, r: 'c', l: 'c' }),
  hat: FRONT.map((row, y) => (y === 3 ? 'kkkkkkkkkkkk' : y < 3 ? dressed([row], { h: 'k' })[0] : row)),
  helmet: FRONT.map((row, y) => (y === 0 ? '....pppp....' : y < 4 ? dressed([row], { h: 'e' })[0] : y < 9 ? '..e' + row.slice(3, 9) + 'e..' : row)),
};
const read = (name, size) => {
  if (name === 'staff') return { data: new Uint8ClampedArray([...Buffer.from('300000ff310000ff320000ff', 'hex')]), width: 1, height: 3 };
  const drawing = drawingOf(PICTURES[name], INK, SCALE);
  assert.deepEqual(size, [drawing.width, drawing.height]);
  return drawing;
};
const ramp = (n) => ['10', '20', '30', '40'].map((v) => n + v + '00'), size = [12 * SCALE, FRONT.length * SCALE], pics = (front, side, back) => ({ front, side, back });
const source = (more = {}) => ({
  body: {
    id: 'doll', name: 'Doll', tall: 18, colours: colours({ head: 'h', torso: 'T', shorts: 's', armR: 'R', armL: 'L', legR: 'r', legL: 'l' }), materials: [{ name: 'Skin', ramp: ramp('a1') }, { name: 'Shorts', ramp: ramp('a2') }], size, standing: pics('front', 'side', 'front'),
    animations: {
      stand: { name: 'Stand', ms: [500], size, front: ['front'], side: ['side'] },
      walk: { name: 'Walk', ms: [100, 100], bob: [0, 1], size, front: ['walk-front'], side: ['walk-side-0', 'walk-side-1'] },
    }, ...more,
  },
  parts: [
    { id: 'eyes', name: 'Eyes', slot: 'eyes', kind: 'eyes', materials: [{ name: 'Eyes', ramp: ramp('b1') }] },
    { id: 'robe', name: 'Robe', slot: 'clothes', kind: 'clothes', of: {}, materials: [{ name: 'Cloth', ramp: ramp('b2') }], colours: colours({ head: 'h', main: 'm', sleeve: 'a' }), pictures: { stand: { front: ['robe'], side: ['robe-side'] }, walk: { front: ['robe-lifted'], side: ['robe-side', 'robe-step'] } } },
    { id: 'cape', name: 'Cape', slot: 'back', kind: 'hanging', of: {}, materials: [{ name: 'Cloth', ramp: ramp('b3') }], colours: colours({ head: 'h', body: 'TsRLrl', main: 'c' }), dark: 50, pictures: { stand: { front: ['cape'], side: ['cape-side'], back: ['cape-back'] } } },
    { id: 'hat', name: 'Hat', slot: 'head', kind: 'hat', of: {}, parts: ['hat'], materials: [{ name: 'Cloth', ramp: ramp('b4') }], colours: colours({ head: 'h', body: 'TsRLrl', hat: 'k' }), dark: 50, pictures: pics('hat', 'hat', 'hat') },
    { id: 'helmet', name: 'Helmet', slot: 'head', kind: 'helmet', of: { plume: 1 }, parts: ['helmet', 'plume'], materials: [{ name: 'Steel', ramp: ramp('b5') }, { name: 'Plume', ramp: ramp('b6') }], colours: colours({ head: 'h', body: 'TsLrl', helmet: 'e', plume: 'p' }), pictures: pics('helmet', 'helmet', 'helmet') },
    { id: 'beard', name: 'Beard', slot: 'beard', kind: 'beard', of: {}, parts: ['beard'], materials: [{ name: 'Beard', ramp: ramp('b7') }], colours: colours({ head: 'h', body: 'TsRLr', beard: 'l' }), pictures: pics('beard', 'beard', 'beard') },
    { id: 'trousers', name: 'Trousers', slot: 'legs', kind: 'clothes', legs: true, of: {}, materials: [{ name: 'Cloth', ramp: ramp('b8') }], colours: colours({ head: 'h', main: 'm', sleeve: 'a', leg: 'c' }), dark: 50, pictures: { walk: { front: ['trousers'], side: ['trousers-side', 'trousers-step'] } } },
    { id: 'staff', name: 'Staff', slot: 'right', kind: 'held', grip: [0, 1], materials: [{ name: 'Wood', ramp: ['300000', '310000', '320000', '330000'] }], pictures: 'staff' },
  ],
});
const library = build(source(), read), item = (id) => library.find((i) => i.json.id === id);
const cell = (sheet, r, s) => Array.from({ length: C }, (_, y) => Array.from({ length: C }, (_, x) => at(sheet, s * C + x, r * C + y)));
const solid = (rows) => rows.map((row) => row.map((hex) => hex !== ''));
const turned = (rows) => rows.map((row) => [...row].reverse());
const lowest = (rows) => rows.findLastIndex((row) => row.some(Boolean)), highest = (rows) => rows.findIndex((row) => row.some(Boolean));

test('every item is one the library takes, with exactly the files that belong to it', () => {
  const body = item('doll').json;
  assert.deepEqual(library.map((i) => i.folder.replace(/\\/g, '/')), ['bodies/doll', 'parts/doll/eyes', 'parts/doll/robe', 'parts/doll/cape', 'parts/doll/hat', 'parts/doll/helmet', 'parts/doll/beard', 'parts/doll/trousers', 'parts/doll/staff']);
  for (const { json, sheets } of library) {
    assert.deepEqual(Library[json.kajiba](json), json);
    assert.deepEqual(Object.keys(sheets).sort(), Library.files(json, body).map((f) => f.file).sort(), json.id);
    for (const { file, steps } of Library.files(json, body)) if (steps) assert.deepEqual([sheets[file].width, sheets[file].height], [steps * C, 4 * C], file);
  }
});

test('every pixel has a colour of its materials, so that every one can be given another', () => {
  for (const { json, sheets } of library) {
    const known = new Set([...json.materials.flatMap((m) => m.ramp), ...(json.id === 'eyes' ? ['1d1b33', 'ffffff'] : [])]);
    for (const [file, sheet] of Object.entries(sheets)) {
      if (file.includes('hides')) continue;
      const other = new Set();
      for (let i = 0; i < sheet.data.length; i += 4) if (sheet.data[i + 3]) { const hex = Buffer.from(sheet.data.subarray(i, i + 3)).toString('hex'); if (!known.has(hex)) other.add(hex); }
      assert.deepEqual([...other], [], `${json.id} ${file}`);
    }
  }
});

test('the feet stand on the row over the ground, and the head is as high in every direction', () => {
  const sheet = item('doll').sheets['stand.png'];
  for (let r = 0; r < 4; r++) { assert.equal(lowest(cell(sheet, r, 0)), CELL.ground - 1); assert.equal(highest(cell(sheet, r, 0)), CELL.ground - 18); }
});

test('left is right turned round half a lap later, and from the front the second half of the lap is the first turned round', () => {
  for (const [id, file] of [['doll', 'walk.png'], ['robe', 'walk.png']]) {
    const sheet = item(id).sheets[file];
    for (const s of [0, 1]) assert.deepEqual(solid(cell(sheet, 1, s)), solid(turned(cell(sheet, 2, 1 - s))), id);
    const [first, second] = [0, 1].map((s) => solid(cell(sheet, 0, s)).slice(CELL.ground - 5));
    assert.deepEqual(second, turned(first), id);
    assert.notDeepEqual(second, first, 'one foot is up');
  }
});

test('from the front the foot that is up is the far one, in both halves of the lap, and so is the leg of the clothes', () => {
  for (const id of ['doll', 'trousers']) for (const r of [0, 3]) for (const s of [0, 1]) {
    const row = cell(item(id).sheets['walk.png'], r, s)[CELL.ground - 4], half = [row.slice(0, C / 2), row.slice(C / 2)].map((list) => list.filter(Boolean).sort().at(-1));
    assert.ok(s === 0 ? half[0] < half[1] : half[1] < half[0], `${id} ${r} ${s}: ${half}`);
  }
});

test('the far leg is a tone darker than the near one, and so is it in trousers', () => {
  for (const id of ['doll', 'trousers']) {
    const row = cell(item(id).sheets['walk.png'], 2, 1)[CELL.ground - 3], leg = (from, to) => row.slice(from, to).filter(Boolean).sort().at(-1);
    assert.ok(leg(C / 2 - 6, C / 2) > leg(C / 2, C / 2 + 6), id + ': the near leg is behind in this step');
  }
});

test('what is on the head follows it, and so do the eyes', () => {
  const down = (id, file, r) => [0, 1].map((s) => highest(cell(item(id).sheets[file], r, s)));
  for (const [id, r] of [['hat', 0], ['hat', 1], ['helmet', 3], ['eyes', 0], ['eyes', 2]]) { const [a, b] = down(id, 'walk.png', r); assert.equal(Math.abs(b - a), 1, `${id} ${r}`); }
  assert.equal(highest(cell(item('eyes').sheets['walk.png'], 3, 0)), -1, 'none from behind');
});

test('what the hat hides moves with the head, and a beard is not seen from behind', () => {
  const [a, b] = [0, 1].map((s) => lowest(cell(item('hat').sheets['walk.hides.png'], 0, s)));
  assert.equal(b - a, 1);
  const beard = item('beard').sheets['stand.png'];
  assert.deepEqual([0, 3].map((r) => highest(cell(beard, r, 0)) >= 0), [true, false]);
});

test('raised rows are the same for the body and what it wears, and not from the side', () => {
  const plan = source(), top = CELL.ground - 18;
  plan.body.animations.stand.raise = [top + 10, top + 13];
  const raised = build(plan, read).find((i) => i.json.id === 'doll').sheets['stand.png'], was = item('doll').sheets['stand.png'];
  assert.notDeepEqual(cell(raised, 0, 0), cell(was, 0, 0));
  assert.deepEqual(cell(raised, 2, 0), cell(was, 2, 0));
});

test('a cape has a collar only from the front, and stands for the animations it was drawn for', () => {
  const { json, sheets } = item('cape');
  assert.deepEqual([json.animations, json.over, json.hides], [['stand'], true, false]);
  assert.deepEqual([1, 2, 3].map((r) => highest(cell(sheets['stand.over.png'], r, 0))), [-1, -1, -1]);
  assert.ok(lowest(cell(sheets['stand.png'], 3, 0)) > CELL.ground - 5);
});

test('the hands are where the arms end', () => {
  const { hands } = item('doll').json.animations.stand, y = CELL.ground - 6;
  const side = ([[x, row]]) => { assert.equal(row, y); return x < C / 2 ? 'left' : 'right'; };
  assert.deepEqual([side(hands.right[0]), side(hands.left[0])], ['left', 'right']);
  assert.deepEqual([side(hands.right[3]), side(hands.left[3])], ['right', 'left'], 'from behind they have changed sides');
  const plan = source();
  plan.body.animations.stand.reach = 5;
  const far = build(plan, read)[0].json.animations.stand.hands;
  assert.deepEqual([far.right[1][0][0], far.left[2][0][0]], [C / 2 - 5, C / 2 + 5], 'the hidden hand is in front, whichever way they face');
});

test('a head made a row shorter: the hat and the eyes stay on it, and the feet on the ground', () => {
  const short = build(source({ withoutRow: 8 }), read), was = item('doll').sheets['stand.png'], sheet = short[0].sheets['stand.png'];
  const skull = (s, r) => cell(s, r, 0).filter((row) => row.some(Boolean)).length;
  assert.equal(skull(sheet, 0), skull(was, 0), 'the body fills the row under the chin');
  assert.deepEqual(cell(sheet, 2, 0), cell(was, 2, 0), 'not from the side');
  assert.equal(lowest(cell(sheet, 0, 0)), CELL.ground - 1);
  const [longer, shorter] = [library, short].map((list) => highest(cell(list.find((i) => i.json.id === 'beard').sheets['stand.png'], 0, 0)));
  assert.equal(longer - shorter, 1, 'the beard moves up with the chin');
  assert.deepEqual(cell(short.find((i) => i.json.id === 'helmet').sheets['stand.png'], 2, 0), cell(item('helmet').sheets['stand.png'], 2, 0), 'nor what is on the head');
  assert.deepEqual(cell(short.find((i) => i.json.id === 'hat').sheets['stand.png'], 0, 0), cell(item('hat').sheets['stand.png'], 0, 0), 'the row is under the hat');
});

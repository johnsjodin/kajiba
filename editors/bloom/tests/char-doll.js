// A little colour-coded figure, drawn in letters, with a garment or two: what tools/characters.js builds a library from. Not a test.
'use strict';
const assert = require('node:assert/strict');
const { drawingOf } = require('./char-pictures.js');

const SCALE = 4;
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

module.exports = { source, read, PICTURES };

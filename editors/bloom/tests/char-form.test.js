'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/char-form.js');
const L = require('../src/char-library.js');
const { isRamp } = require('../src/char-paint.js');

const hands = (steps) => Array.from({ length: 4 }, () => Array.from({ length: steps }, () => [10, 40])), moves = (name, ms) => ({ name, ms, hands: { right: hands(ms.length), left: hands(ms.length) } });
const body = (id) => ({ id, name: id, tall: 20, materials: [{ name: 'Skin', ramp: ['a', 'b', 'c', 'd'] }, { name: 'Shorts', ramp: ['e'] }], animations: { stand: moves('Stand', [1000]), walk: moves('Walk', [100, 100]) } });
const part = (id, slot, more = {}) => ({ id, name: id, body: 'human', slot, materials: [{ name: 'Cloth' }], animations: ['stand', 'walk'], ...more });
const library = { bodies: [body('human'), body('troll')], parts: [part('eyes', 'eyes'), part('eyes', 'eyes', { body: 'troll' }), part('robe', 'clothes'), part('shirt', 'clothes'), part('hat', 'head'), part('hat', 'head', { body: 'troll' }), part('boots', 'feet', { animations: ['walk'] }), part('staff', 'right', { animations: undefined, held: { grip: [0, 0] } })] };
const start = () => F.fresh(library, 'human');
// Every character the rules make is one that can be saved and read again as it is.
const whole = (c) => { assert.deepEqual(L.character(JSON.parse(JSON.stringify(c))), c); return c; };
const RED = F.COLOURS.find((c) => c.name === 'Crimson').ramp;

test('a new character: the body with its eyes, and nothing on', () => {
  assert.deepEqual(whole(start()), { kajiba: 'character', version: 1, name: 'New character', body: 'human', colours: [], wear: { eyes: { part: 'eyes', colours: [] } }, times: {} });
  assert.deepEqual(F.fresh({ bodies: [body('human')], parts: [] }, 'human').wear, {});
});

test('a part goes on in place of another, off again, and nothing given is changed', () => {
  const first = start(), robed = F.wear(first, 'clothes', 'robe'), shirted = F.wear(robed, 'clothes', 'shirt', [RED]);
  assert.deepEqual(whole(shirted).wear.clothes, { part: 'shirt', colours: [RED] });
  assert.deepEqual([first.wear.clothes, robed.wear.clothes.part], [undefined, 'robe']);
  assert.deepEqual(F.wear(shirted, 'clothes', null), first);
  assert.deepEqual(F.bare(F.wear(shirted, 'head', 'hat')).wear, first.wear, 'the eyes stay');
});

test('colour: of the body and of a part, with null for the ones before it', () => {
  const c = F.colour(F.wear(start(), 'clothes', 'robe'), 'clothes', 1, RED);
  assert.deepEqual(whole(c).wear.clothes.colours, [null, RED]);
  assert.deepEqual(F.colour(c, 'clothes', 1, null).wear.clothes.colours, [], 'as it was drawn, as if none had been chosen');
  assert.deepEqual(whole(F.colour(c, 'body', 0, RED)).colours, [RED]);
  assert.equal(F.colour(c, 'head', 0, RED), c, 'nothing is worn there');
});

test('hide: the part stays on with its colours', () => {
  const c = F.wear(start(), 'clothes', 'robe', [RED]), hidden = F.hide(c, 'clothes', true);
  assert.deepEqual(whole(hidden).wear.clothes, { part: 'robe', colours: [RED], hidden: true });
  assert.deepEqual(F.hide(hidden, 'clothes', false), c);
});

test('times: the body\'s until one is changed, and the body\'s again when it is changed back', () => {
  const human = library.bodies[0], c = F.setTime(start(), human, 'walk', 1, 250);
  assert.deepEqual(F.times(start(), human, 'walk'), [100, 100]);
  assert.deepEqual([F.times(whole(c), human, 'walk'), F.times(c, human, 'stand')], [[100, 250], [1000]]);
  assert.deepEqual(F.setTime(c, human, 'walk', 1, 100), start());
  assert.deepEqual(F.times({ ...c, times: { walk: [5, 5, 5] } }, human, 'walk'), [100, 100], 'times for another number of steps are not its own');
});

test('the colours to choose from are ramps from dark to light, with names of their own', () => {
  const light = (hex) => parseInt(hex.slice(0, 2), 16) * 0.3 + parseInt(hex.slice(2, 4), 16) * 0.59 + parseInt(hex.slice(4), 16) * 0.11;
  for (const list of [F.COLOURS, F.SKINS, F.EYES]) {
    assert.equal(new Set(list.map((c) => c.name)).size, list.length);
    for (const { name, ramp } of list) {
      assert.ok(isRamp(ramp), name);
      assert.ok(ramp.every((hex, i) => !i || light(hex) > light(ramp[i - 1])), name);
    }
  }
});

test('rampOf: four different tones of any colour, the third as it was chosen unless it is too near black or white', () => {
  for (const hex of ['000000', 'ffffff', 'ff0000', '0000ff', '808080', 'ffff00', '010203', 'fefdfc']) assert.equal(new Set(F.rampOf(hex)).size, 4, hex), assert.ok(isRamp(F.rampOf(hex)), hex);
  assert.equal(F.rampOf('b8323f')[2], 'b8323f');
  assert.throws(() => F.rampOf('#b8323f'), /Not a colour/);
  assert.throws(() => F.rampOf('B8323F'), /Not a colour/);
});

test('Random: dressed from the library, within the body\'s parts and the colours there are', () => {
  let seed = 1;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const known = new Set(F.COLOURS.map((c) => c.ramp.join())), seen = new Set();
  for (let i = 0; i < 200; i++) {
    const c = whole(F.randomly(library, { ...start(), name: 'Mage', times: { walk: [80, 80] } }, random));
    assert.deepEqual([c.name, c.times], ['Mage', { walk: [80, 80] }]);
    assert.ok(c.wear.clothes && c.wear.eyes, 'never bare');
    assert.deepEqual(F.gone(library, c), []);
    for (const [slot, w] of Object.entries(c.wear)) { seen.add(w.part); if (slot !== 'eyes') for (const r of w.colours) assert.ok(r === null || known.has(r.join())); }
  }
  assert.deepEqual([...seen].sort(), ['boots', 'eyes', 'hat', 'robe', 'shirt', 'staff']);
  for (const edge of [0, 0.999999999]) whole(F.randomly(library, start(), () => edge));
});

test('another body keeps the name, the colours and what it has a part for', () => {
  const c = F.colour(F.wear(F.wear(start(), 'head', 'hat', [RED]), 'clothes', 'robe'), 'body', 0, RED), troll = F.onBody(library, { ...c, name: 'Mage', times: { walk: [1, 1] } }, 'troll');
  assert.deepEqual(whole(troll), { ...F.fresh(library, 'troll'), name: 'Mage', colours: [RED], wear: { eyes: { part: 'eyes', colours: [] }, head: { part: 'hat', colours: [RED] } } });
});

test('what does not show: a part the library has not, and one not drawn for the animation', () => {
  const c = F.wear(F.wear(F.wear(start(), 'feet', 'boots'), 'right', 'staff'), 'head', 'crown');
  assert.deepEqual(F.gone(library, c), ['head']);
  assert.deepEqual(F.lacking(library, c, 'stand'), ['feet'], 'a held thing is drawn for all');
  assert.deepEqual(F.lacking(library, c, 'walk'), []);
  assert.equal(F.partOf(library, c, 'feet').id, 'boots');
  assert.equal(F.partOf(library, c, 'hair'), null);
});

// --- Its pictures ---

const { CELL } = require('../src/char-map.js');
const K = require('../src/char-stack.js');

test('dress: what is worn and drawn for the animation, in its colours, with a held thing laid in the hand', () => {
  const sheet = (steps) => K.emptySheet(steps), drawn = { null: { sheet: sheet(1) }, robe: { sheet: sheet(1) }, boots: { sheet: sheet(1) }, hat: { sheet: sheet(1), hides: sheet(1) }, staff: { held: { data: new Uint8ClampedArray([1, 2, 3, 255]), width: 1, height: 1 } } };
  const asked = [], of = (part) => { const id = part && part.id; asked.push(id); return drawn[id] || null; };
  const c = F.hide(F.wear(F.wear(F.wear(F.wear(F.colour(start(), 'body', 0, RED), 'clothes', 'robe', [RED]), 'feet', 'boots'), 'right', 'staff'), 'head', 'hat'), 'head', true);
  const { body: own, worn } = F.dress(library, c, 'stand', of);
  assert.deepEqual([own.sheet, own.colours], [drawn.null.sheet, [RED]]);
  assert.deepEqual(Object.keys(worn), ['clothes', 'right'], 'not the hidden hat, the boots that are not drawn for Stand, nor the eyes whose pictures are not here');
  assert.deepEqual([worn.clothes.sheet, worn.clothes.colours, worn.clothes.materials], [drawn.robe.sheet, [RED], [{ name: 'Cloth' }]]);
  assert.deepEqual([...worn.right.sheet.data.slice((40 * CELL.size + 10) * 4, (40 * CELL.size + 10) * 4 + 4)], [1, 2, 3, 255], 'in the hand, by its grip');
  assert.deepEqual(asked, [null, 'robe', 'staff', 'eyes'].sort((a, b) => asked.indexOf(a) - asked.indexOf(b)), 'nothing is read that does not show');
  assert.equal(F.dress(library, c, 'stand', () => null), null, 'the body is not here yet');
  assert.equal(F.dress(library, { ...c, body: 'ghost' }, 'stand', of), null);
});

test('still: standing, or the first animation a part is drawn for', () => {
  assert.equal(F.still(body('human')), 'stand');
  assert.equal(F.still({ ...body('human'), animations: { walk: body('human').animations.walk, stand: body('human').animations.stand } }), 'stand', 'wherever it is in the list');
  assert.equal(F.still(body('human'), library.parts.find((p) => p.id === 'boots')), 'walk');
  assert.equal(F.still(body('human'), part('x', 'feet', { animations: ['jump'] })), null);
});

test('a hidden part is neither missed nor waited for', () => {
  const c = F.hide(F.hide(F.wear(F.wear(start(), 'feet', 'boots'), 'head', 'crown'), 'feet', true), 'head', true);
  assert.deepEqual([F.gone(library, c), F.lacking(library, c, 'stand')], [[], []]);
});

test('boxOf and reach: how large what is drawn is, in a part of a picture and in every cell', () => {
  const sheet = K.emptySheet(2), dot = (x, y) => { sheet.data[(y * sheet.width + x) * 4 + 3] = 255; };
  assert.equal(F.boxOf(sheet, 0, 0, 64, 64), null);
  assert.equal(F.reach(sheet, 48), 48, 'at least what is asked for');
  dot(30, 20); dot(33, 51); dot(64 + 5, 64 + 30);
  assert.deepEqual(F.boxOf(sheet, 0, 0, 64, 64), { x: 30, y: 20, w: 4, h: 32 });
  assert.deepEqual(F.boxOf(sheet, 64, 64, 64, 64), { x: 69, y: 94, w: 1, h: 1 });
  assert.equal(F.reach(sheet, 10), 54, 'the dot 27 from the middle of its own cell');
  dot(62, 30);
  assert.equal(F.reach(sheet, 10), 62, 'to the outer edge of the pixel');
  dot(63, 0);
  assert.equal(F.reach(sheet, 10), 64);
});

test('the same character however it came to be so: no order counts, and no colour that was not chosen', () => {
  const c = F.wear(F.wear(start(), 'clothes', 'robe', [RED]), 'hair', 'boots'), again = F.wear(c, 'clothes', 'robe', [RED]);
  assert.ok(F.same(again, c), 'put on again');
  assert.ok(!F.same(F.wear(c, 'clothes', 'robe', []), c));
  assert.ok(F.same(F.colour(F.colour(c, 'clothes', 1, RED), 'clothes', 1, null), c), 'a colour, and as it was drawn again');
  assert.deepEqual(F.wear(c, 'clothes', 'robe', [null, RED, null, null]).wear.clothes.colours, [null, RED]);
  assert.ok(!F.same([1, 2], [2, 1]), 'the order of a list counts');
  assert.ok(F.same(null, undefined));
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/char-export.js');
const K = require('../src/char-stack.js');
const { CELL } = require('../src/char-map.js');
const { at } = require('./char-pictures.js');

const C = CELL.size, FEET = CELL.ground - 1, MIDDLE = C / 2;
// A sheet with one pixel in each cell, under the middle of the figure, whose colour says its direction and step; more pixels where they are given.
function sheetOf(steps, more = []) {
  const sheet = K.emptySheet(steps), put = (r, s, x, y, rgb) => sheet.data.set([...rgb, 255], ((r * C + y) * sheet.width + s * C + x) * 4);
  for (let r = 0; r < 4; r++) for (let s = 0; s < steps; s++) put(r, s, MIDDLE, FEET, [r + 1, s + 1, steps]);
  for (const [r, s, x, y] of more) put(r, s, x, y, [9, 9, 9]);
  return sheet;
}
const hex = (...v) => Buffer.from(v).toString('hex');
const stand = () => ({ id: 'stand', ms: [1000], sheet: sheetOf(1) }), walk = (more) => ({ id: 'walk', ms: [100, 100, 150, 100], sheet: sheetOf(4, more) });

test('lay: a row for each direction and a column for each step, the feet where the cell has them', () => {
  for (const size of E.CELLS) {
    const { sheet, lost } = E.lay([stand(), walk()], size), foot = (c, r) => at(sheet, c * size + size / 2, (r + 1) * size - 1 - (size - E.GROUND[size]));
    assert.deepEqual([sheet.width, sheet.height, lost], [4 * size, 8 * size, 0]);
    assert.deepEqual([foot(0, 0), foot(1, 0), foot(0, 3), foot(0, 4), foot(3, 7)], [hex(1, 1, 1), '', hex(4, 1, 1), hex(1, 1, 4), hex(4, 4, 4)], String(size));
  }
  const whole = walk();
  assert.deepEqual(E.lay([whole], C).sheet.data, whole.sheet.data, 'the cell it is drawn in is left as it is');
});

test('lay: what there is no room for is counted and cut off, never put in the next cell', () => {
  const wide = [walk([[0, 1, 2, 30], [0, 1, MIDDLE, 3]])];
  for (const [size, lost] of [[64, 0], [48, 2], [32, 2]]) {
    const laid = E.lay(wide, size);
    assert.equal(laid.lost, lost, String(size));
    let seen = 0;
    for (let i = 3; i < laid.sheet.data.length; i += 4) if (laid.sheet.data[i]) seen++;
    assert.equal(seen, 16 + 2 - lost);
  }
  assert.equal(E.smallest([walk()]), 32);
  assert.equal(E.smallest([walk([[2, 2, MIDDLE - 20, FEET]])]), 48);
  assert.equal(E.smallest(wide), 64);
});

test('aseprite: every frame with its time, and a tag for each animation and direction', () => {
  const laid = E.lay([stand(), walk()], 48).sheet, json = JSON.parse(E.aseprite([stand(), walk()], 48, 'mage.png', laid));
  assert.equal(json.frames.length, 4 + 16);
  assert.deepEqual(json.frames[6], { filename: 'walk_down 2', frame: { x: 96, y: 192, w: 48, h: 48 }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: 48, h: 48 }, sourceSize: { w: 48, h: 48 }, duration: 150 });
  assert.deepEqual(json.meta.frameTags.map((t) => t.name), ['stand_down', 'stand_left', 'stand_right', 'stand_up', 'walk_down', 'walk_left', 'walk_right', 'walk_up']);
  assert.deepEqual(json.meta.frameTags[5], { name: 'walk_left', from: 8, to: 11, direction: 'forward' });
  assert.deepEqual([json.meta.image, json.meta.size, json.meta.feet], ['mage.png', { w: 192, h: 384 }, { x: 24, y: 46 }]);
});

// The whole file was read by Redot 26.3 (docs/character-generator.md); this holds what it was then.
test('spriteFrames: an animation for each direction, the picture beside it, and the times as parts of the speed', () => {
  const text = E.spriteFrames([walk()], 32, 'a "b".png');
  assert.ok(text.startsWith('[gd_resource type="SpriteFrames" format=3]\n\n[ext_resource type="Texture2D" path="a \\"b\\".png" id="1"]\n'));
  assert.ok(text.includes('[sub_resource type="AtlasTexture" id="walk_left_2"]\natlas = ExtResource("1")\nregion = Rect2(64, 32, 32, 32)\n'));
  assert.deepEqual([...text.matchAll(/"name": &"(\w+)"/g)].map((m) => m[1]), ['walk_down', 'walk_left', 'walk_right', 'walk_up']);
  assert.equal(text.split('"duration": 1.5,\n"texture": SubResource("walk_up_2")').length, 2);
  assert.equal(text.split('"duration": 1.0,').length, 13);
});

test('RPG Maker: the step where the feet are widest apart, standing, and the step half a lap later', () => {
  const right = K.DIRECTIONS.indexOf('right'), feet = [[right, 1, MIDDLE - 5, FEET], [right, 1, MIDDLE + 5, FEET], [right, 0, MIDDLE + 3, FEET], [right, 0, MIDDLE - 20, 10]], step = walk(feet);
  assert.equal(E.widestStep(step.sheet, 4), 1, 'an arm stretched out is no step');
  const { files, lost } = E.files({ name: 'Mage', kind: 'rpg', size: 48, animations: [stand(), step], bodyWalk: step.sheet });
  assert.deepEqual([files.length, files[0].name, files[0].sheet.width, files[0].sheet.height, lost], [1, '$Mage.png', 144, 192, 0]);
  assert.deepEqual([0, 1, 2].map((c) => at(files[0].sheet, c * 48 + 24, 48 + 45)), [hex(2, 2, 4), hex(2, 1, 1), hex(2, 4, 4)]);
  assert.ok(E.canRpg(['stand', 'walk']) && !E.canRpg(['walk']) && !E.canRpg(['stand']));
  assert.equal(E.widestStep(sheetOf(1), 1), 0);
});

test('files: the finished character, as each kind wants it', () => {
  const given = { name: 'Mage', size: 64, animations: [stand(), walk()], pieces: null };
  assert.deepEqual(E.files({ ...given, kind: 'png' }).files.map((f) => f.name), ['Mage.png', 'Mage.json']);
  assert.deepEqual(E.files({ ...given, kind: 'redot' }).files.map((f) => f.name), ['Mage.png', 'Mage.tres']);
});

test('files: a sheet for each part, and which lies in front in each direction', () => {
  const pieces = ['body', 'head', 'right'].map((id) => ({ id, sheets: [sheetOf(1), sheetOf(4)] })), given = { name: 'Mage', size: 64, animations: [stand(), walk()], pieces };
  const png = E.files({ ...given, kind: 'png' }).files;
  assert.deepEqual(png.map((f) => f.name), ['Mage body.png', 'Mage head.png', 'Mage right.png', 'Mage.json']);
  const { order } = JSON.parse(png[3].text).meta;
  assert.deepEqual(order.down, ['Mage body.png', 'Mage head.png', 'Mage right.png']);
  assert.equal(order.left[0], 'Mage right.png', 'the hand on the far side is behind');
  assert.deepEqual(E.files({ ...given, kind: 'redot' }).files.map((f) => f.name), ['Mage body.png', 'Mage body.tres', 'Mage head.png', 'Mage head.tres', 'Mage right.png', 'Mage right.tres', 'Mage.json']);
});

test('gather: a piece that an animation has not is an empty sheet there', () => {
  const robe = sheetOf(1), animations = [stand(), walk()], got = E.gather([[{ id: 'body', sheet: animations[0].sheet }, { id: 'clothes', sheet: robe }], [{ id: 'body', sheet: animations[1].sheet }]], animations);
  assert.deepEqual(got.map((p) => p.id), ['body', 'clothes']);
  assert.deepEqual(got[0].sheets, animations.map((a) => a.sheet));
  assert.equal(got[1].sheets[0], robe);
  assert.deepEqual([got[1].sheets[1].width, got[1].sheets[1].data.some((v) => v)], [4 * C, false]);
});

test('files: what there was no room for is counted over all the sheets', () => {
  const far = () => walk([[0, 1, 2, 30]]), given = { name: 'Mage', size: 48, bodyWalk: far().sheet, animations: [stand(), far()], pieces: null };
  assert.equal(E.files({ ...given, kind: 'png' }).lost, 1);
  assert.equal(E.files({ ...given, kind: 'png', pieces: ['body', 'clothes'].map((id) => ({ id, sheets: [sheetOf(1), far().sheet] })) }).lost, 2);
});

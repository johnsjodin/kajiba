'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/char-library.js');

const SKIN = ['101010', '202020', '303030', '404040'], RED = ['110000', '220000', '330000', '440000'];
const hands = (steps) => Array.from({ length: 4 }, () => Array.from({ length: steps }, () => [10, 40]));
const body = (more = {}) => ({ kajiba: 'body', version: 1, id: 'human', name: 'Human', tall: 26, materials: [{ name: 'Skin', ramp: SKIN }], animations: { walk: { name: 'Walk', ms: [100, 100], hands: { right: hands(2), left: hands(2) } } }, ...more });
const part = (more = {}) => ({ kajiba: 'part', version: 1, id: 'cape', name: 'Cape', body: 'human', slot: 'back', materials: [{ name: 'Cloth', ramp: RED }], animations: ['walk'], ...more });

test('body: what is known is kept, what is not is left out', () => {
  const given = body({ extra: 1, name: ' Human ' });
  assert.deepEqual(L.body(given), body());
  assert.notEqual(L.body(given).animations.walk.hands.right, given.animations.walk.hands.right, 'a copy of its own');
});

test('body: refused with a reason', () => {
  const walk = body().animations.walk, withWalk = (more) => body({ animations: { walk: { ...walk, ...more } } });
  for (const [json, why] of [
    [null, /not a body file/], [part(), /not a body file/], [body({ version: 2 }), /another version/], [body({ id: '../x' }), /id/], [body({ name: ' ' }), /name/], [body({ name: 'a\u202eb' }), /name/], [body({ name: 'a\u2028b' }), /name/], [body({ name: 'a\ud800b' }), /name/], [body({ name: '\u3164' }), /name/], [body({ version: { toString: 1 } }), /another version/], [body({ tall: 99 }), /height/],
    [body({ animations: {} }), /no animations/], [body({ animations: { 'a/b': walk } }), /animation/], [withWalk({ ms: [] }), /times/], [withWalk({ ms: [100, 0] }), /times/], [withWalk({ ms: Array(17).fill(1) }), /times/],
    [withWalk({ hands: { right: hands(2) } }), /hands/], [withWalk({ hands: { right: hands(1), left: hands(2) } }), /hands/], [withWalk({ hands: { right: hands(2), left: hands(2).map((row) => row.map(() => [64, 1])) } }), /hands/],
    [body({ materials: [{ name: 'Skin', ramp: SKIN.slice(1) }] }), /four tones/], [body({ materials: [{ name: 'A', ramp: SKIN }, { name: 'B', ramp: [...RED.slice(0, 3), SKIN[0]] }] }), /share 101010/],
  ]) assert.throws(() => L.body(json), why);
});

test('an id is a name every disk can have', () => {
  for (const id of ['human', 'wizard-hat', 'troll-2']) assert.ok(L.isId(id), id);
  for (const id of ['', 'A', 'a--b', '-a', 'a-', 'a.b', 'a b', 'con', 'com1', '__proto__', 'a'.repeat(41), 5]) assert.ok(!L.isId(id), String(id));
});

test('part: worn or held, and over only for something on the back', () => {
  assert.deepEqual(L.part(part({ over: true, hides: 'yes' })), part({ over: true, hides: false }));
  assert.equal(L.part(part({ slot: 'head', over: true, hides: true })).over, false);
  const staff = part({ slot: 'right', held: { grip: [1, 16] } });
  assert.deepEqual(L.part(staff).held, { grip: [1, 16] });
  assert.equal(L.part(staff).animations, undefined);
});

test('part: refused with a reason', () => {
  for (const [more, why] of [[{ body: 'x/y' }, /which body/], [{ slot: 'tail' }, /where it is worn/], [{ animations: [] }, /which animations/], [{ animations: ['walk', 'walk'] }, /which animations/], [{ held: { grip: [1, 1] } }, /in a hand/], [{ slot: 'left', held: { grip: [1, 64] } }, /where it is held/], [{ materials: 'red' }, /not a list/]]) assert.throws(() => L.part(part(more)), why);
});

test('character: the parts by slot with their colours, null for as it was drawn', () => {
  const given = { kajiba: 'character', version: 1, name: 'Mage', body: 'human', colours: [null, RED], wear: { head: { part: 'wizard-hat', colours: [RED] }, tail: { part: 'x' } } };
  assert.deepEqual(L.character(given), { ...given, wear: { head: { part: 'wizard-hat', colours: [RED] } }, times: {} });
  assert.deepEqual(L.character({ ...given, colours: undefined, wear: undefined }).wear, {});
  for (const [more, why] of [[{ kajiba: 'body' }, /not a character/], [{ version: 9 }, /another version/], [{ body: '..' }, /which body/], [{ colours: ['red'] }, /four tones/], [{ wear: { head: { part: '../hat' } } }, /what it wears \(head\)/], [{ times: { walk: [] } }, /times/], [{ times: { '../x': [100] } }, /times/], [{ times: { walk: [100, 1e9] } }, /times/]]) assert.throws(() => L.character({ ...given, ...more }), why);
  const more = { ...given, wear: { head: { part: 'wizard-hat', colours: [], hidden: true }, back: { part: 'cape', colours: [], hidden: 'no' } }, times: { walk: [80, 120] } };
  assert.deepEqual(L.character(more), { ...more, wear: { ...more.wear, back: { part: 'cape', colours: [] } } }, 'hidden, and times of its own');
});

test('files: the pictures of a body and of its parts, only for animations the body has', () => {
  const human = L.body(body()), names = (item) => L.files(item, human).map((f) => f.file);
  assert.deepEqual(L.files(human, human), [{ file: 'walk.png', animation: 'walk', kind: 'sheet', steps: 2 }]);
  assert.deepEqual(names(L.part(part({ over: true, hides: true, animations: ['walk', 'swing', 'constructor'] }))), ['walk.png', 'walk.over.png', 'walk.hides.png']);
  assert.deepEqual(L.files(L.part(part({ slot: 'right', held: { grip: [0, 0] } })), human), [{ file: 'held.png', steps: null }]);
});

test('a file from a folder is what the folder says it is', () => {
  assert.equal(L.body(body(), 'human').id, 'human');
  assert.throws(() => L.body(body(), 'troll'), /folder with another name/);
  assert.equal(L.part(part(), 'cape', 'human').id, 'cape');
  assert.throws(() => L.part(part(), 'hat', 'human'), /folder with another name/);
  assert.throws(() => L.part(part(), 'cape', 'troll'), /another body/);
});

test('fits: the size a picture must have, before it is unpacked', () => {
  assert.ok(L.fits({ steps: 2 }, 128, 256));
  assert.ok(!L.fits({ steps: 2 }, 64, 256) && !L.fits({ steps: 2 }, 128, 4096));
  assert.ok(L.fits({ steps: null }, 64, 1) && L.fits({ steps: null }, 4, 25));
  assert.ok(!L.fits({ steps: null }, 65, 1) && !L.fits({ steps: null }, 1, 4096) && !L.fits({ steps: null }, 0, 5));
});

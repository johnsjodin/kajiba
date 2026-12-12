// The library of characters and the saved ones, on the disk (main/characters.js), in temp folders.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../main/characters.js');
const { png, writeLibrary } = require('./helpers/characters.js');

function library(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-library-')), root = path.join(dir, 'characters');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeLibrary(root);
  return { dir, root, part: (id) => path.join(root, 'parts', 'doll', id) };
}
const mage = (more = {}) => ({ kajiba: 'character', version: 1, name: 'Mage', body: 'doll', colours: [], wear: { head: { part: 'hat', colours: [] } }, times: {}, ...more });

test('the library: its bodies and parts, and none of it broken', (t) => {
  const { root } = library(t), got = C.list(root);
  assert.deepEqual(got.bodies.map((b) => b.id), ['doll']);
  assert.deepEqual(got.parts.map((p) => p.id), ['beard', 'cape', 'eyes', 'hat', 'helmet', 'robe', 'staff', 'trousers']);
  assert.deepEqual(got.broken, []);
});

test('no library is an empty one', (t) => {
  const { dir } = library(t);
  assert.deepEqual(C.list(path.join(dir, 'nothing')), { bodies: [], parts: [], broken: [] });
});

test('a broken one is named with what is wrong, and the others are there; what is no folder of a part is passed by', (t) => {
  const { root, part } = library(t);
  fs.writeFileSync(path.join(part('hat'), 'part.json'), '{ "kajiba": "part"');
  fs.rmSync(path.join(part('robe'), 'part.json'));
  fs.writeFileSync(path.join(part('cape'), 'part.json'), ' '.repeat(C.MOST.json + 1));
  fs.renameSync(part('beard'), part('moustache'));
  fs.mkdirSync(part('Not an id'));
  fs.writeFileSync(path.join(root, 'parts', 'doll', 'notes'), 'mine');
  const got = C.list(root);
  assert.deepEqual(got.parts.map((p) => p.id), ['eyes', 'helmet', 'staff', 'trousers']);
  assert.deepEqual(got.broken, ['cape: part.json is too large', 'hat: part.json is not a file Kajiba can read', 'moustache: It lies in a folder with another name than its own.', 'robe: part.json is not there']);
});

test('a link to somewhere else is not followed', (t) => {
  const { dir, root, part } = library(t), away = path.join(dir, 'away');
  fs.renameSync(part('hat'), away);
  fs.symlinkSync(away, part('hat'), 'junction');
  assert.ok(!C.list(root).parts.some((p) => p.id === 'hat'));
  assert.throws(() => C.pictures(root, 'doll', 'hat', 'stand'), /link to somewhere else/);
  assert.throws(() => C.save(part('hat'), path.join(part('hat'), 'saved'), mage()) && C.save(root, part('hat'), mage()), /link to somewhere else/);
  assert.deepEqual(C.saved(root, part('hat')), { characters: [], broken: [] });
});

test('a whole folder of parts that is a link is not followed, and no more than a certain number are read', (t) => {
  const { dir, root } = library(t), parts = path.join(root, 'parts', 'doll'), away = path.join(dir, 'away');
  fs.renameSync(parts, away);
  fs.symlinkSync(away, parts, 'junction');
  assert.deepEqual([C.list(root).parts, C.list(root).broken], [[], []]);
  for (let i = 0; i < C.MOST.bodies + 5; i++) fs.mkdirSync(path.join(root, 'bodies', 'b' + i));
  const got = C.list(root);
  assert.equal(got.bodies.length + got.broken.length, C.MOST.bodies);
});

test('pictures: those of a body and of a part, as they are on the disk', (t) => {
  const { root, part } = library(t);
  assert.deepEqual(C.pictures(root, 'doll', null, 'walk').map((p) => [p.file, p.kind]), [['walk.png', 'sheet']]);
  const hat = C.pictures(root, 'doll', 'hat', 'stand');
  assert.deepEqual(hat.map((p) => [p.file, p.kind]), [['stand.png', 'sheet'], ['stand.hides.png', 'hides']]);
  assert.deepEqual(Buffer.from(hat[0].bytes), fs.readFileSync(path.join(part('hat'), 'stand.png')));
  assert.deepEqual(C.pictures(root, 'doll', 'staff', 'walk').map((p) => [p.file, p.kind]), [['held.png', 'held']], 'the same whatever it does');
  assert.throws(() => C.pictures(root, 'doll', 'trousers', 'stand'), /Trousers is not drawn for that animation/);
  assert.throws(() => C.pictures(root, 'doll', null, undefined), /not drawn/);
});

test('pictures: refused for another size, another kind of file, one that is not there, and a name that is no id', (t) => {
  const { root, part } = library(t), file = path.join(part('hat'), 'walk.png'), picture = (width, height) => png({ data: new Uint8Array(width * height * 4), width, height });
  for (const [bytes, why] of [[picture(64, 64), /Hat: walk\.png is 64 × 64 pixels/], [Buffer.from('RIFF a picture of another kind'), /not a PNG/], [picture(128, 256).subarray(0, 20), /not a PNG/], [Buffer.concat([Buffer.from('RIFF....'), picture(128, 256).subarray(8)]), /not a PNG/], [Buffer.alloc(C.MOST.picture + 1), /too large/]]) {
    fs.writeFileSync(file, bytes);
    assert.throws(() => C.pictures(root, 'doll', 'hat', 'walk'), why);
    assert.equal(C.pictures(root, 'doll', 'hat', 'stand').length, 2, 'the others are as good as they were');
  }
  fs.rmSync(file);
  assert.throws(() => C.pictures(root, 'doll', 'hat', 'walk'), /walk\.png is not there/);
  for (const [body, one] of [['..', undefined], ['doll', '../doll/hat'], ['doll', ''], [null, 'hat'], ['doll', {}]]) assert.throws(() => C.pictures(root, body, one, 'walk'), /no such part/);
});

test('a character is saved, read again, and replaced only when that is said', (t) => {
  const { root } = library(t), dir = path.join(root, C.SAVED), file = path.join(dir, 'Mage.json');
  assert.deepEqual(C.saved(root, dir), { characters: [], broken: [] });
  assert.deepEqual(C.save(root, dir, mage()), { name: 'Mage', file });
  assert.deepEqual(C.saved(root, dir).characters, [mage()]);
  assert.deepEqual(C.save(root, dir, mage({ wear: {} }), 'yes'), { taken: true }, 'only true replaces');
  assert.deepEqual(C.saved(root, dir).characters, [mage()]);
  C.save(root, dir, mage({ wear: {} }), true);
  assert.deepEqual(C.saved(root, dir).characters, [mage({ wear: {} })]);
});

test('saved: the newest first, each called what its file is called, and a broken one named', (t) => {
  const { root } = library(t), dir = path.join(root, C.SAVED);
  C.save(root, dir, mage());
  C.save(root, dir, mage({ name: 'Knight' }));
  fs.utimesSync(path.join(dir, 'Mage.json'), new Date(), new Date(Date.now() - 60000));
  fs.renameSync(path.join(dir, 'Knight.json'), path.join(dir, 'Sir Rowan.json'));
  fs.writeFileSync(path.join(dir, 'bad.json'), '[]');
  const got = C.saved(root, dir);
  assert.deepEqual(got.characters.map((c) => c.name), ['Sir Rowan', 'Mage']);
  assert.deepEqual(got.broken, ['bad.json: This is not a character file.']);
  fs.writeFileSync(path.join(dir, 'bad.json'), '{');
  assert.deepEqual(C.saved(root, dir).broken, ['bad.json is not a file Kajiba can read'], 'its name once');
});

test('save: a name no file can have, and what is no character, are refused', (t) => {
  const { root } = library(t), dir = path.join(root, C.SAVED);
  for (const name of ['../Mage', 'a:b', 'CON', 'Mage.', '']) assert.throws(() => C.save(root, dir, mage({ name })), /name/, name);
  assert.throws(() => C.save(root, dir, mage({ name: 'CON' })), /Windows keeps the name CON for itself/);
  assert.throws(() => C.save(root, dir, { name: 'Mage' }), /not a character/);
  assert.ok(!fs.existsSync(dir), 'nothing is made for it');
});

// A name is shown and saved without the spaces round it, so such a file would be saved over the one without them (security review 2026-12-12).
test('saved: a file whose name begins or ends with a space is not taken for the one without it', (t) => {
  const { root } = library(t), dir = path.join(root, C.SAVED);
  C.save(root, dir, mage());
  for (const name of ['Mage .json', ' Mage.json', 'Mage\u00a0.json']) fs.writeFileSync(path.join(dir, name), JSON.stringify(mage({ wear: {} })));
  const got = C.saved(root, dir);
  assert.deepEqual(got.characters, [mage()]);
  assert.equal(got.broken.length, 3);
  assert.ok(got.broken.every((b) => /its name begins or ends with a space/.test(b)), got.broken.join());
});

test('the limit on parts is for all the bodies together', (t) => {
  const { root } = library(t), was = C.list(root).parts.length, body = JSON.parse(fs.readFileSync(path.join(root, 'bodies', 'doll', 'body.json'), 'utf8'));
  fs.mkdirSync(path.join(root, 'bodies', 'twin'));
  fs.writeFileSync(path.join(root, 'bodies', 'twin', 'body.json'), JSON.stringify({ ...body, id: 'twin' }));
  for (const name of fs.readdirSync(path.join(root, 'parts', 'doll'))) {
    const json = JSON.parse(fs.readFileSync(path.join(root, 'parts', 'doll', name, 'part.json'), 'utf8')), to = path.join(root, 'parts', 'twin', name);
    fs.mkdirSync(to, { recursive: true });
    fs.writeFileSync(path.join(to, 'part.json'), JSON.stringify({ ...json, body: 'twin' }));
  }
  assert.equal(C.list(root).parts.length, was * 2);
  assert.equal(C.list(root, { ...C.MOST, parts: was + 2 }).parts.length, was + 2);
});

'use strict';
// The family Bloom writes in the .json beside a file (main/family-note.js), and when it does (main/library.js noteFamilies).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Note = require('../main/family-note.js');
const Library = require('../main/library.js');

test('a note counts for the file and the rules it was made with, and only for a family that is one', () => {
  const data = Note.add({}, 'qwen21', 100, 'checkpoint');
  assert.deepEqual(data, { kajiba: { family: 'qwen21', size: 100, rules: data.kajiba.rules } });
  assert.equal(Note.read(data, 100), 'qwen21');
  assert.equal(Note.read(data, 101), null, 'another file under the name');
  assert.equal(Note.read({ kajiba: { ...data.kajiba, rules: 0 } }, 100), null, 'older rules');
  for (const kajiba of [null, 'qwen21', ['qwen21'], { ...data.kajiba, family: 'constructor' }]) assert.equal(Note.read({ kajiba }, 100), null);
});

test('a LoRA has Forge\'s "sd version" too when it was empty; a person\'s own is never changed', () => {
  const sd = (data, family) => Note.add(data, family, 1, 'lora')['sd version'];
  assert.deepEqual(['qwen21', 'moss', 'klein', 'krea2', 'anima', 'xl', 'sd1'].map((f) => sd({}, f)), ['qwen21', 'moss', 'klein', 'krea', 'anima', 'xl', 'sd']);
  assert.equal(sd({ 'sd version': 'Unknown' }, 'moss'), 'moss');
  assert.equal(sd({ 'sd version': 'xl' }, 'moss'), 'xl');
  assert.equal(sd({}, 'wan'), undefined, 'Forge has no name for it that Bloom knows');
  // Read again by newer rules: Bloom's own is corrected, and one changed in Forge since is left.
  const noted = Note.add({ notes: 'n' }, 'moss', 1, 'lora');
  assert.deepEqual(Note.without(noted), { notes: 'n', kajiba: noted.kajiba });
  assert.equal(sd(noted, 'klein'), 'klein');
  assert.equal(sd({ ...noted, 'sd version': 'krea' }, 'klein'), 'krea');
});

test('the family read in a file is written once beside it, with all that was there', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-note-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (name) => path.join(dir, name), json = (name) => JSON.parse(fs.readFileSync(at(name + '.json'), 'utf8'));
  const file = (name, tensor, info) => {
    const head = Buffer.from(JSON.stringify({ [tensor]: { shape: [8] } })), len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(head.length));
    fs.writeFileSync(at(name + '.safetensors'), Buffer.concat([len, head]));
    if (info !== undefined) fs.writeFileSync(at(name + '.json'), typeof info === 'string' ? info : JSON.stringify(info));
  };
  const QWEN = 'transformer_blocks.0.img_mlp.gate_up.lora_A.weight', MOSS = 'layers.0.proj.q.lora_A.weight';
  const civitai = { status: 'found', base_model: 'Qwen 2' };
  file('bare', QWEN);
  file('looked', QWEN, { notes: 'mine', civitai_lookup: civitai });
  file('known', QWEN, { civitai_lookup: { base_model: 'Krea 2' } });
  file('forge', QWEN, { 'sd version': 'moss' });
  file('broken', QWEN, '{ not json');
  file('strange', 'some.weight');
  const names = ['bare', 'looked', 'known', 'forge', 'broken', 'strange', 'gone'].map((n) => n + '.safetensors');
  const families = () => Library.modelList([dir], names).map((e) => e.family);
  const before = families();
  assert.deepEqual(before, ['qwen21', 'qwen21', 'krea2', 'moss', 'qwen21', null, null]);
  assert.equal(fs.existsSync(at('bare.json')), false, 'a list only reads');

  Library.noteFamilies([dir], names, 'lora');
  assert.deepEqual([json('bare')['sd version'], json('bare').kajiba.family], ['qwen21', 'qwen21']);
  assert.deepEqual([json('looked').notes, json('looked').civitai_lookup, json('looked').kajiba.family], ['mine', civitai, 'qwen21']);
  for (const name of ['known', 'forge']) assert.equal('kajiba' in json(name), false, name + ' says its family already');
  assert.equal(fs.readFileSync(at('broken.json'), 'utf8'), '{ not json');
  assert.equal(fs.existsSync(at('strange.json')), false);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  assert.deepEqual(families(), before);
  // A file noted and never looked up is still one to look up on Civitai.
  assert.equal(Library.modelList([dir], names)[0].due, true);

  // Not written again, and another file put under the name is read and noted anew.
  const stamp = fs.statSync(at('bare.json')).mtimeMs;
  Library.noteFamilies([dir], names, 'lora');
  assert.equal(fs.statSync(at('bare.json')).mtimeMs, stamp);
  file('bare', MOSS);
  assert.equal(families()[0], 'moss');
  Library.noteFamilies([dir], names, 'lora');
  assert.deepEqual([json('bare')['sd version'], json('bare').kajiba.family], ['moss', 'moss']);
});

test('a note is read instead of the file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-note-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.safetensors'), 'no header');
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(Note.add({}, 'klein', 9, 'checkpoint')));
  assert.deepEqual(Library.modelFamilies([dir], ['a.safetensors']), { 'a.safetensors': 'klein' });
});

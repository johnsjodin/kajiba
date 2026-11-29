'use strict';
// Wave's presets on disk (main/presets.js): saved whole or not at all, and never anywhere else.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Presets = require('../main/presets.js');

function setUp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-presets-')), dir = path.join(root, 'presets'), bin = path.join(root, 'bin');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(bin);
  const thrown = [];
  const trash = async (folder) => {
    thrown.push(path.basename(folder));
    fs.renameSync(folder, path.join(bin, thrown.length + ''));
  };
  return { root, dir, bin, thrown, trash };
}
const bytes = (...list) => Uint8Array.from(list);

test('a preset and its sounds are saved and read back, and they are listed by kind, in order', async (t) => {
  const { dir, trash } = setUp(t);
  assert.deepEqual(Presets.list(dir, 'synth'), [], 'there is no folder yet');
  await Presets.save(dir, 'sampler', 'Old tape strings', { kind: 'sampler' }, [bytes(1, 2), bytes(3)], trash);
  for (const name of ['pad 10', 'Pad 2', 'bass']) await Presets.save(dir, 'synth', name, { name }, [], trash);
  assert.deepEqual([Presets.list(dir, 'synth'), Presets.list(dir, 'sampler'), Presets.list(dir, 'drums')], [['bass', 'Pad 2', 'pad 10'], ['Old tape strings'], []]);
  assert.deepEqual(Presets.read(dir, 'sampler', 'Old tape strings'), { data: { kind: 'sampler' }, sounds: 2 });
  assert.deepEqual([...Presets.sound(dir, 'sampler', 'Old tape strings', 2)], [3]);
  assert.throws(() => Presets.sound(dir, 'sampler', 'Old tape strings', 3), /missing/);
  assert.throws(() => Presets.read(dir, 'synth', 'Old tape strings'), /no preset called/);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'sampler')), ['Old tape strings'], 'nothing half-made is left beside it');
});

test('one that is replaced or removed is thrown away whole, and can be found again', async (t) => {
  const { dir, bin, thrown, trash } = setUp(t);
  await Presets.save(dir, 'sampler', 'Choir', { n: 1 }, [bytes(1), bytes(2)], trash);
  await Presets.save(dir, 'sampler', 'choir', { n: 2 }, [bytes(9)], trash);
  assert.deepEqual([Presets.list(dir, 'sampler'), thrown, fs.readdirSync(path.join(bin, '1'))], [['choir'], ['choir'], ['preset.json', 'sound-1.wav', 'sound-2.wav']]);
  assert.deepEqual(Presets.read(dir, 'sampler', 'choir'), { data: { n: 2 }, sounds: 1 }, 'none of the old sounds are left');
  await Presets.remove(dir, 'sampler', 'choir', trash);
  assert.deepEqual([Presets.list(dir, 'sampler'), thrown.length], [[], 2]);
  await assert.rejects(Presets.remove(dir, 'sampler', 'choir', trash), /no preset called/);
});

test('when the old one cannot be thrown away, or a sound cannot be written, the old one is still there', async (t) => {
  const { dir, trash } = setUp(t);
  await Presets.save(dir, 'synth', 'Pad', { n: 1 }, [], trash);
  await assert.rejects(Presets.save(dir, 'synth', 'Pad', { n: 2 }, [], async () => { throw new Error('the bin is full'); }), /the bin is full/);
  await assert.rejects(Presets.save(dir, 'synth', 'Pad', { n: 2 }, ['text'], trash), /not sounds/);
  await assert.rejects(Presets.save(dir, 'synth', 'Pad', { n: 2 }, Array.from({ length: Presets.MAX_SOUNDS + 1 }, () => bytes(1)), trash), /not sounds/);
  await assert.rejects(Presets.save(dir, 'synth', 'Pad', { text: 'x'.repeat(Presets.MAX_FILE) }, [], trash), /too large/);
  assert.deepEqual(Presets.read(dir, 'synth', 'Pad').data, { n: 1 });
  assert.deepEqual(fs.readdirSync(path.join(dir, 'synth')), ['Pad']);
});

test('no kind or name leads anywhere else', async (t) => {
  const { root, dir, trash } = setUp(t);
  fs.writeFileSync(path.join(root, 'preset.json'), '{"secret":true}');
  for (const name of ['', '.', '..', '../..', '..\\..', 'a/b', 'C:\\x', 'con', 'dot.', '.hidden', 'PROJEC~1', ' x', 'x?', null, 7, undefined, {}]) {
    assert.throws(() => Presets.read(dir, 'synth', name), /not a name a preset can have/, String(name));
    assert.throws(() => Presets.sound(dir, 'synth', name, 1), /not a name/);
    await assert.rejects(Presets.save(dir, 'synth', name, {}, [], trash), /not a name/);
    await assert.rejects(Presets.remove(dir, 'synth', name, trash), /not a name/);
  }
  for (const kind of ['', '..', 'other', 'constructor', null, undefined, ['synth']]) {
    assert.throws(() => Presets.list(dir, kind), /No presets of the kind/, String(kind));
    await assert.rejects(Presets.save(dir, kind, 'x', {}, [], trash), /No presets of the kind/);
  }
  for (const n of [0, -1, 1.5, '1', '../../x', NaN, null, Presets.MAX_SOUNDS + 1]) assert.throws(() => Presets.sound(dir, 'synth', 'x', n), /No such sound/, String(n));
});

test('a link inside the folder is not followed', async (t) => {
  const { root, dir, trash } = setUp(t);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'preset.json'), '{}');
  fs.mkdirSync(path.join(dir, 'synth'), { recursive: true });
  fs.symlinkSync(outside, path.join(dir, 'synth', 'Linked'), 'junction');
  fs.symlinkSync(outside, path.join(dir, 'drums'), 'junction');
  assert.deepEqual(Presets.list(dir, 'synth'), []);
  assert.throws(() => Presets.read(dir, 'synth', 'Linked'), /link to somewhere else/);
  await assert.rejects(Presets.save(dir, 'synth', 'Linked', {}, [], trash), /link to somewhere else/);
  assert.throws(() => Presets.list(dir, 'drums'), /link to somewhere else/);
  await assert.rejects(Presets.save(dir, 'drums', 'x', {}, [], trash), /link to somewhere else/);
  assert.deepEqual(fs.readdirSync(outside), ['preset.json']);
});

test('a file that is no preset is said in words', async (t) => {
  const { dir } = setUp(t);
  const folder = path.join(dir, 'synth', 'Broken');
  fs.mkdirSync(folder, { recursive: true });
  assert.deepEqual(Presets.list(dir, 'synth'), [], 'a folder with no preset.json is not one');
  fs.writeFileSync(path.join(folder, 'preset.json'), '{"a":');
  assert.throws(() => Presets.read(dir, 'synth', 'Broken'), /Broken cannot be read/);
  fs.writeFileSync(path.join(folder, 'preset.json'), ' '.repeat(Presets.MAX_FILE + 1));
  assert.throws(() => Presets.read(dir, 'synth', 'Broken'), /too large/);
});

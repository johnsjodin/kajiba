'use strict';
// What Bloom's copy of unsaved work writes (src/copies.js), against a stand-in for main/recovery.js that, as it does, takes away every
// file a copy does not name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../src/copies.js');
const BloomProject = require('../src/project.js');
const Layers = require('../src/layers.js');

function setUp() {
  const disk = new Map(), wrote = [];
  let data = null;
  const recovery = {
    async write(editor, name, bytes) { disk.set(name, bytes); wrote.push(bytes); },
    async save(editor, said) {
      data = said;
      for (const name of disk.keys()) if (!said.files.includes(name)) disk.delete(name);
    },
  };
  const copies = create({ recovery, encode: async (canvas) => canvas.pixels, fingerprint: async (bytes) => ({ size: bytes.length, sha256: 'a'.repeat(64) }) });
  // A step whose layers have these pixels; the same text is the same snapshot.
  const snaps = new Map();
  const step = (...pixels) => {
    let doc = Layers.create(4, 4);
    const state = { snaps: new Map(), name: 'ada', source: null };
    for (const p of pixels) {
      if (!snaps.has(p)) snaps.set(p, { canvas: { width: 4, pixels: p } });
      doc = Layers.add(doc, {});
      state.snaps.set(doc.active, snaps.get(p));
    }
    return { ...state, doc };
  };
  // What the copy on the disk gives back: each layer's pixels.
  const there = () => BloomProject.read(JSON.parse(data.data)).layers.map((layer) => disk.get(layer.file.name));
  return { copies, step, snaps, wrote, disk, there };
}

test('only a layer whose pixels have changed is written again, and a step gone back to after a copy without it is whole', async () => {
  const { copies, step, wrote, disk, there } = setUp();
  assert.equal(await copies.write(step('face', 'eyes'), 'Ada', true), true);
  await copies.write(step('face', 'eyes, green'), 'Ada', false);
  assert.deepEqual([wrote, there()], [['face', 'eyes', 'eyes, green'], ['face', 'eyes, green']]);
  // Undo: the first eyes' file went with the copy in between.
  await copies.write(step('face', 'eyes'), 'Ada', false);
  assert.deepEqual([there(), disk.size, wrote.length], [['face', 'eyes'], 2, 4]);
  // The copy was let go (a save) and there is a new one: every file again.
  disk.clear();
  await copies.write(step('face', 'eyes'), 'Ada', true);
  assert.deepEqual(there(), ['face', 'eyes']);
});

test('a step that gave its pixels up is not written: the copy before stays', async () => {
  const { copies, step, snaps, there } = setUp();
  await copies.write(step('face'), null, true);
  const next = step('face', 'eyes');
  snaps.get('eyes').canvas.width = 0;
  assert.equal(await copies.write(next, null, false), false);
  assert.deepEqual(there(), ['face']);
});

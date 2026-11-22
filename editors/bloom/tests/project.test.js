'use strict';
// Bloom's project file (src/project.js): what is written and what is read back.
const test = require('node:test');
const assert = require('node:assert/strict');
const Layers = require('../src/layers.js');
const P = require('../src/project.js');

const SHA = 'ab'.repeat(32);
const print = (name, size = 10, sha256 = SHA) => ({ name, size, sha256 });

// Two layers, the top one hidden, half see-through and in Multiply; the bottom one active.
function twoLayers() {
  let doc = Layers.add(Layers.create(64, 48), { name: '00042-1874' });
  doc = Layers.add(doc, { name: 'eyes', visible: false, opacity: 0.5, blend: 'multiply' });
  return Layers.setActive(doc, 1);
}

test('layerFiles: a file in layers/ per layer, named after it, safe, never two alike whatever the case', () => {
  const names = ['00042-1874', 'Layer 2', 'eyes', 'Eyes', '..\\..\\evil', 'con', 'Mouth: open?', ''].map((name) => ({ name }));
  assert.deepEqual(P.layerFiles(names), [
    'layers/00042-1874.png', 'layers/Layer 2.png', 'layers/eyes.png', 'layers/Eyes-2.png',
    'layers/evil.png', 'layers/image.png', 'layers/Mouth open.png', 'layers/image-2.png',
  ]);
  assert.deepEqual(P.layerFiles([{ name: 'face.final' }]), ['layers/face.final.png'], 'a dot in a layer\'s name is not taken for an ending');
});

test('validFile: only a safe PNG name one folder down in layers/', () => {
  for (const ok of ['layers/Ada.png', 'layers/face.final.png', 'layers/Layer 2.png']) assert.equal(P.validFile(ok), true, ok);
  for (const no of ['Ada.png', 'layers/Ada.jpg', 'layers/', 'layers/.png', 'layers/../x.png', 'layers/a/b.png', 'layers\\a.png',
    'layers/con.png', 'layers/a:b.png', 'layers/ a.png', 'project.json', 'layers/a.PNG', null, 5, undefined]) {
    assert.equal(P.validFile(no), false, String(no));
  }
});

test('build: the size, the layers in order with their settings and files, and which is active', () => {
  const doc = twoLayers();
  const json = P.build(doc, [print('layers/00042-1874.png', 100), print('layers/eyes.png', 20)], 'Ada', 'C:\\Forge\\00042-1874.png');
  assert.deepEqual(json, {
    kind: 'kajiba-bloom', version: 1, name: 'Ada', source: 'C:\\Forge\\00042-1874.png', width: 64, height: 48, active: 0,
    layers: [
      { name: '00042-1874', visible: true, opacity: 1, blend: 'source-over', file: { name: 'layers/00042-1874.png', size: 100, sha256: SHA } },
      { name: 'eyes', visible: false, opacity: 0.5, blend: 'multiply', file: { name: 'layers/eyes.png', size: 20, sha256: SHA } },
    ],
  });
  assert.equal(P.build(doc, [print('a'), print('b')], 'Ada', undefined).source, null, 'a pasted picture has no source');
  assert.equal(P.build(Layers.setActive(doc, 2), [print('a'), print('b')], 'Ada').active, 1);
  assert.throws(() => P.build(doc, [print('a')], 'Ada'), /Every layer needs its file/);
});

test('read gives back what build wrote', () => {
  const doc = twoLayers();
  const json = JSON.parse(JSON.stringify(P.build(doc, [print('layers/00042-1874.png', 100), print('layers/eyes.png', 20)], 'face.final', 'C:\\x.png')));
  assert.deepEqual(P.read(json), {
    name: 'face.final', source: 'C:\\x.png', width: 64, height: 48, active: 0,
    layers: [
      { name: '00042-1874', visible: true, opacity: 1, blend: 'source-over', file: { name: 'layers/00042-1874.png', size: 100, sha256: SHA } },
      { name: 'eyes', visible: false, opacity: 0.5, blend: 'multiply', file: { name: 'layers/eyes.png', size: 20, sha256: SHA } },
    ],
  });
});

const good = () => JSON.parse(JSON.stringify(P.build(twoLayers(), [print('layers/a.png'), print('layers/b.png')], 'Ada', null)));
const broken = (change) => {
  const json = good();
  change(json);
  return json;
};

test('read refuses what is not a Bloom project, or cannot be opened as one, with a sentence', () => {
  const cases = [
    [null, /not a Bloom project/], [[], /not a Bloom project/], ['text', /not a Bloom project/],
    [broken((j) => { j.kind = 'kajiba-wave'; }), /not a Bloom project/],
    [broken((j) => { delete j.version; }), /no version/],
    [broken((j) => { j.version = 2; }), /newer Bloom/],
    [broken((j) => { j.width = 0; }), /size is not one/],
    [broken((j) => { j.height = 9000; }), /size is not one/],
    [broken((j) => { j.width = '64'; }), /size is not one/],
    [broken((j) => { j.layers = []; }), /no layers/],
    [broken((j) => { j.layers = {}; }), /no layers/],
    [broken((j) => { j.layers = new Array(1001).fill(j.layers[0]); }), /more than 1000 layers/],
    [broken((j) => { j.layers[1] = null; }), /Layer 2 is not a layer/],
    [broken((j) => { delete j.layers[0].file; }), /Layer 1 has no file in layers\//],
    [broken((j) => { j.layers[0].file.name = '../../evil.png'; }), /Layer 1 has no file/],
    [broken((j) => { j.layers[0].file.name = 'layers/../../x.png'; }), /Layer 1 has no file/],
    [broken((j) => { j.layers[1].file.sha256 = 'nothex'; }), /Layer 2 has no fingerprint for layers\/b\.png/],
    [broken((j) => { j.layers[1].file.size = -1; }), /Layer 2 has no fingerprint/],
    [broken((j) => { j.layers[1].file.size = 1.5; }), /Layer 2 has no fingerprint/],
  ];
  for (const [json, message] of cases) assert.throws(() => P.read(json), message, JSON.stringify(json).slice(0, 80));
});

test('read puts right what can be put right', () => {
  const json = broken((j) => {
    j.layers[0] = { ...j.layers[0], name: '  \u0000', visible: 'no', opacity: 3, blend: 'nonsense' };
    j.layers[1] = { ...j.layers[1], name: 'eyes', visible: false, opacity: 'x', blend: 'screen' };
    j.layers[1].file.sha256 = SHA.toUpperCase();
    j.active = 7;
    j.name = 'a/b:c';
    j.source = 'x'.repeat(1001);
  });
  const read = P.read(json);
  assert.deepEqual(read.layers.map((l) => [l.name, l.visible, l.opacity, l.blend]), [['Layer 1', true, 1, 'source-over'], ['eyes', false, 1, 'screen']]);
  assert.equal(read.layers[1].file.sha256, SHA, 'the fingerprint in lower case');
  assert.equal(read.active, 1, 'an active layer that is not there: the top one');
  assert.equal(read.name, 'bc', 'the name is made safe as a file name');
  assert.equal(read.source, null, 'a path far too long to be one is dropped');
  assert.equal(P.read(broken((j) => { j.active = -1; })).active, 1);
  assert.equal(P.read(broken((j) => { j.layers[0].opacity = -2; })).layers[0].opacity, 0);
  assert.equal(P.read(broken((j) => { delete j.name; })).name, 'image');
});

test('same: a file is the saved one when its size and SHA-256 are', () => {
  const saved = print('layers/a.png', 10, SHA);
  assert.equal(P.same(saved, { size: 10, sha256: SHA }), true);
  assert.equal(P.same(saved, { size: 10, sha256: SHA.toUpperCase() }), true);
  assert.equal(P.same(saved, { size: 11, sha256: SHA }), false);
  assert.equal(P.same(saved, { size: 10, sha256: 'cd'.repeat(32) }), false);
  assert.equal(P.same(saved, null), false);
  assert.equal(P.same(null, { size: 10, sha256: SHA }), false);
});

test('hex: a digest as lower-case hex', () => {
  assert.equal(P.hex(new Uint8Array([0, 15, 16, 255]).buffer), '000f10ff');
  assert.equal(P.hex(new Uint8Array([171, 205])), 'abcd');
});

test('note: what the status line says about a layer file that is not as saved', () => {
  assert.equal(P.note({ kind: 'missing', file: 'layers/eyes.png', layer: 'eyes' }), 'layers/eyes.png is missing, so eyes is empty');
  assert.equal(P.note({ kind: 'unreadable', file: 'layers/eyes.png', layer: 'eyes' }), 'layers/eyes.png is not a picture Bloom can read, so eyes is empty');
  assert.equal(P.note({ kind: 'changed', file: 'layers/Ada.png', layer: 'Ada' }), 'layers/Ada.png has changed since the project was saved; Ada shows it as it is now');
  assert.equal(P.note({ kind: 'size', file: 'layers/Ada.png', layer: 'Ada', width: 10, height: 20 }), 'layers/Ada.png is 10 × 20, not the picture\'s size; Ada has it from the top left corner');
});

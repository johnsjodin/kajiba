'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Layers = require('../src/layers.js');

// Freezes a document all the way down, so a function that changes its input throws.
function frozen(doc) {
  doc.layers.forEach(Object.freeze);
  Object.freeze(doc.layers);
  return Object.freeze(doc);
}

function three() {
  let doc = Layers.create(100, 50);
  doc = Layers.add(doc, { name: 'Bottom' });
  doc = Layers.add(doc, { name: 'Middle' });
  doc = Layers.add(doc, { name: 'Top' });
  return frozen(doc);
}

const names = (doc) => doc.layers.map((l) => l.name);

test('create checks the size', () => {
  assert.deepEqual(Layers.create(10, 20), { width: 10, height: 20, layers: [], active: null, nextId: 1 });
  for (const [w, h] of [[0, 10], [10, 0], [-1, 5], [1.5, 5], [NaN, 5], ['10', 5], [Layers.MAX_SIDE + 1, 5], [Infinity, 5]]) {
    assert.throws(() => Layers.create(w, h), RangeError);
  }
});

test('add puts the layer above the active one and makes it active', () => {
  const doc = three();
  assert.deepEqual(names(doc), ['Bottom', 'Middle', 'Top']);
  assert.equal(doc.active, 3);
  const mid = Layers.add(Layers.setActive(doc, 1), { name: 'New' });
  assert.deepEqual(names(mid), ['Bottom', 'New', 'Middle', 'Top']);
  assert.equal(mid.active, 4);
  assert.equal(mid.nextId, 5);
  assert.deepEqual(Layers.get(mid, 4), { id: 4, name: 'New', visible: true, opacity: 1, blend: 'source-over' });
});

test('add names a layer by its id when no name is given', () => {
  assert.equal(Layers.activeLayer(Layers.add(three())).name, 'Layer 4');
});

test('remove keeps the last layer and moves the active one down', () => {
  const doc = three();
  const gone = Layers.remove(doc, 3);
  assert.deepEqual(names(gone), ['Bottom', 'Middle']);
  assert.equal(gone.active, 2);
  assert.equal(Layers.remove(doc, 1).active, 3);
  assert.equal(Layers.remove(Layers.setActive(doc, 1), 1).active, 2);
  const one = Layers.remove(Layers.remove(doc, 3), 2);
  assert.equal(Layers.remove(one, 1), one);
  assert.equal(Layers.remove(doc, 99), doc);
});

test('duplicate copies the settings under a new id', () => {
  const doc = frozen(Layers.set(three(), 2, { opacity: 0.4, blend: 'multiply', visible: false }));
  const out = Layers.duplicate(doc, 2);
  assert.deepEqual(names(out), ['Bottom', 'Middle', 'Middle copy', 'Top']);
  assert.deepEqual(Layers.get(out, 4), { id: 4, name: 'Middle copy', visible: false, opacity: 0.4, blend: 'multiply' });
  assert.equal(out.active, 4);
  assert.equal(Layers.duplicate(doc, 99), doc);
});

test('move stops at the ends', () => {
  const doc = three();
  assert.deepEqual(names(Layers.move(doc, 1, 1)), ['Middle', 'Bottom', 'Top']);
  assert.deepEqual(names(Layers.move(doc, 1, 99)), ['Middle', 'Top', 'Bottom']);
  assert.deepEqual(names(Layers.move(doc, 3, -1)), ['Bottom', 'Top', 'Middle']);
  assert.equal(Layers.move(doc, 3, 1), doc);
  assert.equal(Layers.move(doc, 1, -1), doc);
  assert.equal(Layers.move(doc, 2, 'x'), doc);
  assert.equal(Layers.move(doc, 99, 1), doc);
});

test('set takes only usable values', () => {
  const doc = three();
  assert.equal(Layers.get(Layers.set(doc, 2, { opacity: 0.25 }), 2).opacity, 0.25);
  assert.equal(Layers.get(Layers.set(doc, 2, { opacity: 7 }), 2).opacity, 1);
  assert.equal(Layers.get(Layers.set(doc, 2, { opacity: -3 }), 2).opacity, 0);
  assert.equal(Layers.get(Layers.set(doc, 2, { opacity: 'abc' }), 2).opacity, 1);
  assert.equal(Layers.get(Layers.set(doc, 2, { opacity: NaN }), 2).opacity, 1);
  assert.equal(Layers.get(Layers.set(doc, 2, { blend: 'screen' }), 2).blend, 'screen');
  assert.equal(Layers.get(Layers.set(doc, 2, { blend: 'copy' }), 2).blend, 'source-over');
  assert.equal(Layers.get(Layers.set(doc, 2, { blend: { toString: () => 'screen' } }), 2).blend, 'source-over');
  assert.equal(Layers.get(Layers.set(doc, 2, { visible: 0 }), 2).visible, false);
  assert.equal(Layers.get(Layers.set(doc, 2, { id: 77 }), 2).id, 2);
  assert.equal(Layers.set(doc, 2, null).layers[1].name, 'Middle');
  assert.equal(Layers.set(doc, 99, { opacity: 0 }), doc);
});

test('names are cleaned', () => {
  assert.equal(Layers.cleanName('  a \n\t b  ', 'x'), 'a b');
  assert.equal(Layers.cleanName(String.fromCharCode(0, 0x202e, 0x200b, 0xfeff, 0x2066, 0x2069, 0x061c), 'x'), 'x');
  assert.equal(Layers.cleanName('a' + String.fromCharCode(0x2067) + 'b', 'x'), 'a b');
  assert.equal(Layers.cleanName('', 'x'), 'x');
  assert.equal(Layers.cleanName(null, 'x'), 'x');
  // For the status line: the same name, with "…" only where it was cut.
  const long = 'portrait-ada_laughing-v2_final-crop-0001-seed-1527115941-steps-30-cfg-6.png';
  const cut = Layers.cleanName(long, 'x');
  assert.ok(cut.length < long.length, 'the test name is longer than a layer name');
  assert.equal(Layers.shownName(long, 'x'), cut + '…');
  assert.equal(Layers.shownName('  a \n b ', 'x'), 'a b', 'a short name is shown whole, with no dots');
  assert.equal(Layers.shownName('', 'x'), 'x');
  assert.equal(Layers.cleanName(42, 'x'), '42');
  assert.equal(Layers.cleanName('n'.repeat(500), 'x').length, 60);
  assert.equal(Layers.cleanName('<img src=x onerror=alert(1)>', 'x'), '<img src=x onerror=alert(1)>');
  const doc = three();
  assert.equal(Layers.get(Layers.set(doc, 2, { name: '   ' }), 2).name, 'Middle');
});

test('mergeDown names the receiver, and needs a layer below', () => {
  const doc = three();
  const merged = Layers.mergeDown(doc, 3);
  assert.deepEqual(names(merged.doc), ['Bottom', 'Middle']);
  assert.equal(merged.upper, 3);
  assert.equal(merged.lower, 2);
  assert.equal(merged.doc.active, 2);
  assert.equal(Layers.mergeDown(doc, 1), null);
  assert.equal(Layers.mergeDown(doc, 99), null);
});

test('flatten leaves one plain layer with a new id', () => {
  const out = Layers.flatten(three(), 'Flattened');
  assert.deepEqual(out.layers, [{ id: 4, name: 'Flattened', visible: true, opacity: 1, blend: 'source-over' }]);
  assert.equal(out.active, 4);
  assert.equal(out.nextId, 5);
});

test('resize checks the size', () => {
  const doc = three();
  assert.equal(Layers.resize(doc, 7, 9).width, 7);
  assert.equal(Layers.resize(doc, 7, 9).height, 9);
  assert.throws(() => Layers.resize(doc, 0, 9), RangeError);
  assert.throws(() => Layers.resize(doc, 7, 1e9), RangeError);
});

test('setActive ignores an unknown layer', () => {
  const doc = three();
  assert.equal(Layers.setActive(doc, 1).active, 1);
  assert.equal(Layers.setActive(doc, 99), doc);
});

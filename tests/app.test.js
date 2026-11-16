'use strict';
// The interface code (src/app.js) run against a stand-in browser (fake-dom.js).
// These tests are about state: layers, the undo history, which controls are
// disabled, what the status line says. What a picture looks like is tried in a
// real browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, event } = require('./fake-dom.js');

const png = (name, width, height) => ({ name, type: 'image/png', width, height });

// A started app with helpers bound to it.
function start() {
  const b = boot();
  const { $, app } = b;
  const state = app.state;
  const h = {
    ...b,
    state,
    status: () => $('status').textContent,
    isError: () => $('status').classList.contains('error'),
    steps: () => state.history.index,
    names: () => state.doc.layers.map((l) => l.name),
    size: () => state.doc.width + 'x' + state.doc.height,
    open: (width = 100, height = 80, name = 'pic.png') => app.addImages([png(name, width, height)], false),
    // A pointer event on the view at an image point.
    pointer(type, x, y, extra) {
      const v = state.view;
      const ev = event(type, { button: 0, pointerId: 1, clientX: v.x + x * v.zoom, clientY: v.y + y * v.zoom, ...(extra || {}) });
      $('view').dispatchEvent(ev);
      b.flush();
      return ev;
    },
    drag(points, extra) {
      h.pointer('pointerdown', points[0][0], points[0][1], extra);
      for (const p of points.slice(1)) h.pointer('pointermove', p[0], p[1], extra);
      const last = points[points.length - 1];
      h.pointer('pointerup', last[0], last[1], extra);
    },
    key(key, props, target) {
      const ev = event('keydown', { key, code: key === ' ' ? 'Space' : key, ...(props || {}) });
      (target || b.window).dispatchEvent(ev);
      b.flush();
      return ev;
    },
    type(id, value, kind) {
      $(id).value = value;
      $(id).dispatchEvent(event(kind || 'change'));
      b.flush();
    },
    click(id) {
      $(id).click();
      b.flush();
    },
    // The list shows the top layer first: row 0 is the top one.
    row(i) {
      const li = $('layer-list').children[i];
      return { box: li.children[0], button: li.children[1] };
    },
    disabled: (...ids) => ids.map((id) => $(id).disabled),
  };
  return h;
}

const BUTTONS = [
  'btn-undo', 'btn-redo', 'btn-copy', 'btn-save', 'tool-brush', 'tool-eraser', 'tool-pipette', 'tool-move', 'tool-crop',
  'btn-zoom-fit', 'btn-zoom-100', 'btn-zoom-out', 'btn-zoom-in', 'btn-layer-add', 'btn-layer-duplicate', 'btn-layer-remove',
  'btn-layer-up', 'btn-layer-down', 'btn-merge-down', 'btn-flatten', 'btn-crop-apply', 'btn-crop-clear', 'btn-scale',
  'btn-rotate-left', 'btn-rotate-right', 'btn-flip-h', 'btn-flip-v', 'btn-extend',
];

test('with no image, only Open and Paste can be used', () => {
  const h = start();
  assert.deepEqual(h.disabled('btn-open', 'btn-paste'), [false, false]);
  for (const id of BUTTONS) assert.equal(h.$(id).disabled, true, id);
  assert.deepEqual(h.disabled('brush-size', 'layer-name', 'crop-x', 'scale-w', 'add-left', 'save-format'), [true, true, true, true, true, true]);
  assert.equal(h.$('file-name').textContent, 'No image loaded');
  assert.equal(h.$('drop-hint').hidden, false);
  assert.equal(h.$('view').getAttribute('aria-label'), 'No image loaded');
  assert.equal(h.app.unsaved(), false);
});

test('opening an image enables what makes sense for one plain layer', async () => {
  const h = start();
  await h.open(100, 80, 'face.final.png');
  assert.equal(h.$('file-name').textContent, 'face.final, 100 × 80, 1 layer');
  assert.equal(h.status(), 'Opened face.final.png, 100 × 80');
  assert.equal(h.$('drop-hint').hidden, true);
  assert.equal(h.$('view').getAttribute('aria-label'), 'Image, 100 by 80 pixels, 1 layer');
  const off = ['btn-undo', 'btn-redo', 'btn-layer-remove', 'btn-layer-up', 'btn-layer-down', 'btn-merge-down', 'btn-flatten',
    'btn-crop-apply', 'btn-crop-clear', 'btn-scale', 'btn-extend'];
  for (const id of BUTTONS) assert.equal(h.$(id).disabled, off.includes(id), id);
  assert.equal(h.$('save-quality').disabled, true);
  h.type('save-format', 'jpeg');
  assert.equal(h.$('save-quality').disabled, false);
  assert.deepEqual([h.$('scale-w').value, h.$('scale-h').value], ['100', '80']);
});

test('layer buttons follow the active layer and the stack', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.click('btn-layer-add');
  assert.deepEqual(h.names(), ['pic', 'Layer 2', 'Layer 3']);
  assert.equal(h.state.doc.active, 3);
  assert.deepEqual(h.disabled('btn-layer-up', 'btn-layer-down', 'btn-merge-down', 'btn-layer-remove', 'btn-flatten'), [true, false, false, false, false]);
  h.row(2).button.click();
  assert.equal(h.state.doc.active, 1);
  assert.equal(h.status(), 'Active layer: pic');
  assert.deepEqual(h.disabled('btn-layer-up', 'btn-layer-down', 'btn-merge-down'), [false, true, true]);
  h.click('btn-layer-up');
  assert.deepEqual(h.names(), ['Layer 2', 'pic', 'Layer 3']);
  assert.deepEqual(h.disabled('btn-layer-up', 'btn-layer-down', 'btn-merge-down'), [false, false, false]);
});

test('the layer list shows the top layer first and marks the active one', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  assert.equal(h.$('layer-list').children.length, 2);
  assert.equal(h.row(0).button.textContent, 'Layer 2100%');
  assert.equal(h.row(0).button.getAttribute('aria-current'), 'true');
  assert.equal(h.row(1).button.getAttribute('aria-current'), null);
  assert.equal(h.row(0).button.title, 'Layer 2');
});

test('a brush stroke is one undo step and copies only the layer painted on', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  const before = new Map(h.state.snaps);
  const steps = h.steps();
  h.drag([[10, 10], [40, 10], [40, 30]]);
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.status(), 'Painted on Layer 2');
  assert.equal(h.state.snaps.get(1), before.get(1));
  assert.notEqual(h.state.snaps.get(2), before.get(2));
  h.click('tool-eraser');
  h.drag([[10, 10], [20, 10]]);
  assert.equal(h.status(), 'Erased on Layer 2');
  assert.equal(h.steps(), steps + 2);
});

test('undo and redo walk the steps and keep the layer being worked on', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.click('btn-layer-add');
  h.drag([[10, 10], [20, 10]]);          // on layer 3
  h.row(1).button.click();               // pick layer 2: not a step of its own
  h.drag([[10, 30], [20, 30]]);          // on layer 2
  assert.equal(h.state.doc.active, 2);
  h.key('z', { ctrlKey: true });
  assert.equal(h.status(), 'Undid: Brush stroke');
  assert.equal(h.state.doc.active, 2, 'undo must not move the active layer');
  h.key('y', { ctrlKey: true });
  assert.equal(h.status(), 'Redid: Brush stroke');
  assert.equal(h.state.doc.active, 2);
  assert.deepEqual(h.disabled('btn-undo', 'btn-redo'), [false, true]);
  h.key('z', { ctrlKey: true, shiftKey: true });
  assert.equal(h.status(), 'Redid: Brush stroke', 'nothing left to redo');
});

test('undo brings back a removed layer with its pixels, and falls back when the active layer is gone', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  const snap = h.state.snaps.get(2);
  h.click('btn-layer-remove');
  assert.deepEqual(h.names(), ['pic']);
  assert.equal(h.state.pix.has(2), false);
  h.click('btn-undo');
  assert.deepEqual(h.names(), ['pic', 'Layer 2']);
  assert.equal(h.state.snaps.get(2), snap);
  assert.equal(h.state.pix.has(2), true);
  h.click('btn-undo');                   // before the layer was added
  assert.deepEqual(h.names(), ['pic']);
  assert.equal(h.state.doc.active, 1);
  assert.equal(h.$('btn-undo').disabled, true);
});

test('a new action after undo drops what could be redone', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.click('btn-layer-add');
  h.click('btn-undo');
  assert.equal(h.$('btn-redo').disabled, false);
  h.click('btn-layer-duplicate');
  assert.equal(h.$('btn-redo').disabled, true);
  assert.deepEqual(h.names(), ['pic', 'Layer 2', 'Layer 2 copy']);
});

test('a hidden layer is not painted, moved or merged', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.row(0).box.click();
  assert.equal(h.status(), 'Hid Layer 2');
  assert.equal(h.$('btn-merge-down').disabled, true);
  const steps = h.steps();
  h.drag([[10, 10], [20, 10]]);
  assert.equal(h.status(), 'Error: Layer 2 is hidden. Show it to paint on it');
  assert.equal(h.isError(), true);
  h.click('tool-move');
  h.drag([[10, 10], [30, 20]]);
  assert.equal(h.status(), 'Error: Layer 2 is hidden. Show it to move it');
  h.$('btn-merge-down').dispatchEvent(event('click')); // even past the disabled button
  assert.equal(h.steps(), steps);
  assert.deepEqual(h.names(), ['pic', 'Layer 2']);
  h.row(0).box.click();
  assert.equal(h.$('btn-merge-down').disabled, false);
  assert.equal(h.isError(), false);
});

test('showing and hiding a layer keeps the focus on its checkbox', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  const box = h.row(1).box;
  box.focus();
  box.click();
  assert.notEqual(h.row(1).box, box, 'the list was rebuilt');
  assert.equal(h.document.activeElement, h.row(1).box);
  assert.equal(h.row(1).box.checked, false);
});

test('move drags the active layer by whole pixels, and a drag back to the start is no step', async () => {
  const h = start();
  await h.open();
  h.click('tool-move');
  const steps = h.steps();
  h.drag([[10, 10], [22.4, 15.6]]);
  assert.equal(h.status(), 'Moved pic by 12, 6');
  assert.equal(h.steps(), steps + 1);
  h.drag([[10, 10], [30, 30], [10, 10]]);
  assert.equal(h.steps(), steps + 1);
});

test('merge down and flatten', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.click('btn-layer-add');
  const lower = h.state.snaps.get(2);
  h.click('btn-merge-down');
  assert.deepEqual(h.names(), ['pic', 'Layer 2']);
  assert.equal(h.state.doc.active, 2);
  assert.notEqual(h.state.snaps.get(2), lower);
  assert.equal(h.status(), 'Merged Layer 3 into Layer 2');
  h.click('btn-flatten');
  assert.deepEqual(h.names(), ['Flattened']);
  assert.equal(h.state.pix.size, 1);
  assert.equal(h.$('btn-flatten').disabled, true);
  h.click('btn-undo');
  h.click('btn-undo');
  assert.deepEqual(h.names(), ['pic', 'Layer 2', 'Layer 3']);
  assert.equal(h.state.pix.size, 3);
});

test('opacity is one step when the slider is let go; blend mode and name are steps', async () => {
  const h = start();
  await h.open();
  const steps = h.steps();
  h.type('layer-opacity', 70, 'input');
  h.type('layer-opacity', 40, 'input');
  assert.equal(h.steps(), steps);
  assert.equal(h.state.doc.layers[0].opacity, 0.4);
  assert.equal(h.$('layer-opacity-out').textContent, '40%');
  h.type('layer-opacity', 40);
  assert.equal(h.steps(), steps + 1);
  h.type('layer-blend', 'multiply');
  assert.equal(h.state.doc.layers[0].blend, 'multiply');
  assert.equal(h.row(0).button.textContent, 'pic40%, Multiply');
  h.type('layer-blend', 'copy');
  assert.equal(h.state.doc.layers[0].blend, 'multiply');
  h.type('layer-name', '  Face \n <b> ');
  assert.equal(h.state.doc.layers[0].name, 'Face <b>');
  assert.equal(h.$('layer-name').value, 'Face <b>');
  const named = h.steps();
  h.type('layer-name', '   ');
  assert.equal(h.state.doc.layers[0].name, 'Face <b>');
  assert.equal(h.steps(), named, 'an empty name changes nothing');
  h.click('btn-undo');
  assert.equal(h.state.doc.layers[0].name, 'pic');
});

test('crop: drag a rectangle, Enter applies it, undo brings the size back', async () => {
  const h = start();
  await h.open(100, 80);
  h.key('c');
  assert.equal(h.state.tool, 'crop');
  h.drag([[10, 20], [30, 30], [60, 70]]);
  assert.deepEqual(h.state.crop, { x: 10, y: 20, width: 50, height: 50 });
  assert.deepEqual(['crop-x', 'crop-y', 'crop-w', 'crop-h'].map((id) => h.$(id).value), ['10', '20', '50', '50']);
  assert.deepEqual(h.disabled('btn-crop-apply', 'btn-crop-clear'), [false, false]);
  h.key('Enter');
  assert.equal(h.size(), '50x50');
  assert.equal(h.status(), 'Cropped to 50 × 50');
  assert.equal(h.state.crop, null);
  assert.deepEqual(h.disabled('btn-crop-apply', 'btn-crop-clear'), [true, true]);
  assert.deepEqual([h.$('scale-w').value, h.$('scale-h').value], ['50', '50']);
  h.click('btn-undo');
  assert.equal(h.size(), '100x80');
  assert.deepEqual([h.$('scale-w').value, h.$('scale-h').value], ['100', '80']);
});

test('crop: typed values are fitted, Escape drops the rectangle, the whole image is no step', async () => {
  const h = start();
  await h.open(100, 80);
  h.type('crop-x', 90);
  assert.deepEqual(h.state.crop, { x: 90, y: 0, width: 10, height: 80 });
  h.type('crop-w', 'abc');
  assert.deepEqual(h.state.crop, { x: 90, y: 0, width: 1, height: 80 });
  h.key('Escape');
  assert.equal(h.state.crop, null);
  assert.equal(h.status(), 'Crop rectangle dropped');
  h.type('crop-w', 5000);
  assert.deepEqual(h.state.crop, { x: 0, y: 0, width: 100, height: 80 });
  const steps = h.steps();
  h.click('btn-crop-apply');
  assert.equal(h.steps(), steps);
  assert.equal(h.state.crop, null);
});

test('Enter crops from the image, not from a control that has the focus', async () => {
  const h = start();
  await h.open(100, 80);
  h.type('crop-w', 40);
  h.key('Enter', {}, h.$('scale-keep'));
  h.key('Enter', {}, h.$('btn-layer-add'));
  assert.equal(h.size(), '100x80');
  h.key('Enter');
  assert.equal(h.size(), '40x80');
});

test('scale keeps the proportions when asked to, and the button follows the boxes', async () => {
  const h = start();
  await h.open(100, 80);
  h.type('scale-w', 50, 'input');
  assert.equal(h.$('scale-h').value, '40');
  assert.equal(h.$('btn-scale').disabled, false);
  h.type('scale-w', 100, 'input');
  assert.equal(h.$('btn-scale').disabled, true);
  h.$('scale-keep').click();
  h.type('scale-h', 20, 'input');
  assert.equal(h.$('scale-w').value, '100');
  h.click('btn-scale');
  assert.equal(h.size(), '100x20');
  assert.equal(h.$('btn-scale').disabled, true);
  h.type('scale-w', 1e9, 'input');
  h.click('btn-scale');
  assert.equal(h.size(), '8192x20');
});

test('rotate swaps the sides, flip keeps them, each is one step', async () => {
  const h = start();
  await h.open(100, 80);
  const steps = h.steps();
  h.click('btn-rotate-right');
  assert.equal(h.size(), '80x100');
  h.click('btn-rotate-left');
  assert.equal(h.size(), '100x80');
  h.click('btn-flip-h');
  h.click('btn-flip-v');
  assert.equal(h.size(), '100x80');
  assert.equal(h.steps(), steps + 4);
});

test('extend canvas grows the image and resets its boxes', async () => {
  const h = start();
  await h.open(100, 80);
  assert.equal(h.$('add-info').textContent, 'No change.');
  h.type('add-left', 10, 'input');
  h.type('add-bottom', 20, 'input');
  h.type('add-top', -5, 'input');
  assert.equal(h.$('add-info').textContent, 'New size: 110 × 100.');
  assert.equal(h.$('btn-extend').disabled, false);
  h.type('add-fill', 'color');
  h.click('btn-extend');
  assert.equal(h.size(), '110x100');
  assert.equal(h.status(), 'Canvas extended to 110 × 100, filled with #000000');
  assert.deepEqual(['add-left', 'add-top', 'add-right', 'add-bottom'].map((id) => h.$(id).value), ['0', '0', '0', '0']);
  assert.equal(h.$('btn-extend').disabled, true);
  h.type('add-right', 9000, 'input');
  assert.equal(h.$('btn-extend').disabled, true);
  assert.match(h.$('add-info').textContent, /^Too large/);
});

test('a dropped or pasted image becomes a layer; what cannot be used says so', async () => {
  const h = start();
  await h.open(100, 80);
  await h.app.addImages([png('..\\evil<b>.png', 50, 50)], true);
  assert.deepEqual(h.names(), ['pic', 'evilb']);
  assert.equal(h.size(), '100x80');
  await h.app.addImages([png('huge.png', 400, 300)], true, 'Pasted image');
  assert.deepEqual(h.names(), ['pic', 'evilb', 'Pasted image']);
  assert.match(h.status(), /cut off at the edges$/);
  const steps = h.steps();
  await h.app.addImages([png('giant.png', 9000, 10)], true);
  assert.match(h.status(), /^Error: giant\.png is too large/);
  await h.app.addImages([{ name: 'fake.png', type: 'image/png', broken: true }], true);
  assert.equal(h.status(), 'Error: Could not read fake.png');
  await h.app.addImages([{ name: 'notes.txt', type: 'text/plain' }], true);
  assert.equal(h.status(), 'Error: That is not an image this app can read');
  assert.equal(h.steps(), steps);
  assert.equal(h.state.busy, false);
  assert.equal(h.$('btn-open').disabled, false);
});

test('Open replaces the image and undo brings the old one back', async () => {
  const h = start();
  await h.open(100, 80, 'first.png');
  h.click('btn-layer-add');
  await h.open(40, 30, 'second.png');
  assert.equal(h.size(), '40x30');
  assert.deepEqual(h.names(), ['second']);
  assert.equal(h.state.name, 'second');
  h.click('btn-undo');
  assert.equal(h.size(), '100x80');
  assert.deepEqual(h.names(), ['first', 'Layer 2']);
  assert.equal(h.state.name, 'first');
  assert.equal(h.$('file-name').textContent, 'first, 100 × 80, 2 layers');
});

test('an image dropped while a drag is in progress is refused with a message', async () => {
  const h = start();
  await h.open();
  h.pointer('pointerdown', 10, 10);
  await h.app.addImages([png('late.png', 10, 10)], true);
  assert.equal(h.status(), 'Error: Busy with something else. Try again in a moment');
  h.pointer('pointerup', 10, 10);
  assert.deepEqual(h.names(), ['pic']);
});

test('unsaved work: changes count until they are saved, copied out or undone', async () => {
  const h = start();
  const closing = () => {
    const ev = event('beforeunload');
    h.window.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  assert.equal(closing(), false);
  await h.open();
  assert.equal(h.app.unsaved(), false);
  assert.equal(closing(), false);
  h.drag([[10, 10], [20, 10]]);
  assert.equal(h.app.unsaved(), true);
  assert.equal(closing(), true);
  h.click('btn-undo');
  assert.equal(closing(), false, 'undone back to what was opened');
  h.click('btn-redo');
  assert.equal(closing(), true);
  h.click('btn-copy');
  await new Promise((r) => setImmediate(r));
  assert.equal(h.clipboard.written.length, 1);
  assert.match(h.status(), /^Copied the image/);
  assert.equal(closing(), false);
  h.click('btn-layer-add');
  assert.equal(closing(), true);
  h.key('s', { ctrlKey: true });
  await new Promise((r) => setImmediate(r));
  assert.match(h.status(), /^Saved pic-edit\.png \(100 × 80/);
  assert.equal(closing(), false);
});

test('opening another image over unsaved work still counts as unsaved', async () => {
  const h = start();
  await h.open(100, 80, 'first.png');
  h.click('btn-layer-add');
  await h.open(40, 30, 'second.png');
  assert.equal(h.app.unsaved(), true);
});

test('the save name follows the format', async () => {
  const h = start();
  await h.open(100, 80, 'face.png');
  assert.equal((await h.app.buildImage('jpeg', 90)).name, 'face-edit.jpg');
  assert.equal((await h.app.buildImage('webp', 100)).name, 'face-edit.webp');
  assert.equal((await h.app.buildImage('nonsense')).name, 'face-edit.png');
});

test('tool keys pick tools, but not while typing in a box', async () => {
  const h = start();
  await h.open();
  for (const [key, tool] of [['e', 'eraser'], ['i', 'pipette'], ['v', 'move'], ['c', 'crop'], ['B', 'brush']]) {
    h.key(key);
    assert.equal(h.state.tool, tool);
    assert.equal(h.$('tool-' + tool).getAttribute('aria-pressed'), 'true');
  }
  h.key('e', {}, h.$('layer-name'));
  h.key('e', {}, h.$('crop-x'));
  h.key('e', { ctrlKey: true });
  assert.equal(h.state.tool, 'brush');
  assert.deepEqual(h.disabled('brush-size', 'brush-hardness', 'brush-opacity'), [false, false, false]);
  h.key('v');
  assert.deepEqual(h.disabled('brush-size', 'brush-hardness', 'brush-opacity'), [true, true, true]);
});

test('Ctrl+Z in a box that takes typing is left to the box', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  const steps = h.steps();
  for (const id of ['crop-x', 'layer-name', 'color-hex']) {
    const ev = h.key('z', { ctrlKey: true }, h.$(id));
    assert.equal(ev.defaultPrevented, false, id);
  }
  assert.equal(h.steps(), steps);
  assert.equal(h.key('z', { ctrlKey: true }, h.$('btn-layer-add')).defaultPrevented, true);
  assert.equal(h.steps(), steps - 1);
});

test('Space belongs to a focused control, and pans when the pointer is over the image', async () => {
  const h = start();
  await h.open();
  const space = (type, target) => {
    const ev = event(type, { code: 'Space', key: ' ' });
    (target || h.window).dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  assert.equal(space('keydown', h.$('scale-keep')), false);
  assert.equal(space('keyup', h.$('scale-keep')), false);
  h.pointer('pointermove', 10, 10);
  assert.equal(space('keydown', h.$('scale-keep')), true);
  const steps = h.steps();
  const view = { ...h.state.view };
  h.drag([[10, 10], [30, 25]]);
  assert.equal(h.steps(), steps, 'panning paints nothing');
  assert.equal(h.state.view.x, view.x + 20);
  assert.equal(h.state.view.y, view.y + 15);
  assert.equal(space('keyup', h.$('scale-keep')), true);
  assert.equal(space('keydown', h.$('layer-name')), false, 'a text box keeps its spaces');
  h.drag([[10, 10], [30, 25]]);
  assert.equal(h.steps(), steps + 1, 'Space let go: the brush paints again');
});

test('the wheel and the zoom buttons change the view, never the image', async () => {
  const h = start();
  await h.open(100, 80);
  assert.equal(h.state.view.zoom, 1);
  const steps = h.steps();
  h.pointer('wheel', 50, 40, { deltaY: -100 });
  assert.ok(h.state.view.zoom > 1);
  h.click('btn-zoom-out');
  h.click('btn-zoom-in');
  h.click('btn-zoom-100');
  assert.equal(h.state.view.zoom, 1);
  h.key('0', { ctrlKey: true });
  assert.deepEqual(h.state.view, { zoom: 1, x: 350, y: 260 });
  assert.equal(h.$('ro-zoom').textContent, '100%');
  assert.equal(h.steps(), steps);
});

test('colour: a good value is taken, a bad one is refused and the box put back', async () => {
  const h = start();
  await h.open();
  h.type('color-hex', 'fa0');
  assert.equal(h.state.color, '#ffaa00');
  assert.equal(h.$('color').value, '#ffaa00');
  assert.equal(h.status(), 'Colour #ffaa00');
  h.type('color-hex', 'red;');
  assert.equal(h.state.color, '#ffaa00');
  assert.equal(h.$('color-hex').value, '#ffaa00');
  assert.equal(h.isError(), true);
  h.type('color', '#102030', 'input');
  assert.equal(h.isError(), false);
  h.click('tool-pipette');
  h.drag([[10, 10]]);
  assert.match(h.status(), /^Nothing to pick there/);
  assert.equal(h.state.color, '#102030');
});

test('brush boxes take odd values without breaking a stroke', async () => {
  const h = start();
  await h.open();
  h.type('brush-size', 0);
  assert.equal(h.$('brush-size').value, '1');
  h.type('brush-size', 'abc');
  assert.equal(h.$('brush-size').value, '24');
  h.type('brush-hardness', 900);
  assert.equal(h.$('brush-hardness').value, '100');
  h.type('brush-opacity', -3);
  assert.equal(h.$('brush-opacity').value, '1');
  h.$('brush-size').value = 1e9;
  const steps = h.steps();
  h.drag([[-500, -500], [600, 700]]);
  assert.equal(h.steps(), steps + 1);
  h.key(']');
  assert.equal(h.$('brush-size').value, '500');
  h.key('[');
  assert.equal(h.$('brush-size').value, '417');
});

test('a click on the image takes the focus off the controls', async () => {
  const h = start();
  await h.open();
  h.$('layer-name').focus();
  h.$('layer-name').value = 'Typed';
  h.pointer('pointerdown', 10, 10);
  assert.equal(h.document.activeElement, h.document.body);
  h.pointer('pointerup', 10, 10);
});

'use strict';
// The interface code (src/app.js) run against a stand-in browser (fake-dom.js).
// These tests are about state: layers, the undo history, which controls are
// disabled, what the status line says. What a picture looks like is tried in a
// real browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, event } = require('./fake-dom.js');

const tick = () => new Promise((r) => setImmediate(r));
// Lets the page's promises run out: each call to Kajiba, each file made, is a turn.
const settle = async (turns = 12) => { for (let i = 0; i < turns; i++) await tick(); };

const png = (name, width, height) => ({ name, type: 'image/png', width, height });

// A started app with helpers bound to it.
function start(setup, replace) {
  const b = boot(setup, replace);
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
  'btn-undo', 'btn-redo', 'btn-copy', 'btn-project-save', 'btn-project-save-as', 'btn-file-export', 'btn-picture-save', 'tool-brush', 'tool-eraser', 'tool-pipette', 'tool-move', 'tool-crop',
  'btn-zoom-fit', 'btn-zoom-100', 'btn-zoom-out', 'btn-zoom-in', 'btn-layer-add', 'btn-layer-duplicate', 'btn-layer-remove',
  'btn-layer-up', 'btn-layer-down', 'btn-merge-down', 'btn-flatten', 'btn-crop-apply', 'btn-crop-clear', 'btn-scale',
  'btn-rotate-left', 'btn-rotate-right', 'btn-flip-h', 'btn-flip-v', 'btn-extend',
];

test('with no image, only Open, Open project and Paste can be used', () => {
  const h = start();
  assert.deepEqual(h.disabled('btn-file-open', 'btn-file-open', 'btn-project-open', 'btn-paste'), [false, false, false, false]);
  for (const id of BUTTONS) assert.equal(h.$(id).disabled, true, id);
  assert.deepEqual(h.disabled('brush-size', 'layer-name', 'crop-x', 'scale-w', 'add-left'), [true, true, true, true, true]);
  assert.equal(h.$('file-name').textContent, 'No image loaded');
  assert.equal(h.$('drop-hint').hidden, false);
  assert.equal(h.$('view').getAttribute('aria-label'), 'No image loaded');
  assert.equal(h.app.unsaved(), false);
});

test('with no image the format can still be chosen, since Many files saves in it', () => {
  const h = start();
  assert.equal(h.$('export-format').disabled, false, 'the format list');
  assert.equal(h.$('export-quality').disabled, true, 'PNG has no quality');
  assert.equal(h.$('btn-file-export').disabled, true, 'there is still nothing to export');
  assert.match(h.$('batch-info').textContent, /save as PNG\.$/);
  h.type('export-format', 'webp');
  assert.equal(h.$('export-quality').disabled, false, 'WebP has a quality');
  assert.match(h.$('batch-info').textContent, /save as WebP\.$/);
  assert.equal(h.$('btn-file-export').disabled, true);
  h.type('export-format', 'png');
  assert.equal(h.$('export-quality').disabled, true);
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
  assert.equal(h.$('export-quality').disabled, true);
  h.type('export-format', 'jpeg');
  assert.equal(h.$('export-quality').disabled, false);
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
  assert.equal(h.$('btn-file-open').disabled, false);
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
  h.kajiba.answers.save = '/out/pic-edit.png';
  h.key('E', { ctrlKey: true, shiftKey: true });
  await settle();
  assert.match(h.status(), /^Exported pic-edit\.png \(100 × 80/);
  assert.equal(closing(), false, 'exported counts as saved, as copied out does');
  h.click('btn-layer-add');
  assert.equal(closing(), true);
  h.project.choices = ['Ada'];
  h.key('s', { ctrlKey: true });
  await settle();
  assert.match(h.status(), /^Saved the project Ada: 3 layers/);
  assert.equal(closing(), false, 'saved in a project');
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
  // Refine's prompt is a textarea (UX review of stage 5, M6).
  for (const id of ['crop-x', 'layer-name', 'color-hex', 'ref-prompt']) {
    for (const key of ['z', 'y']) assert.equal(h.key(key, { ctrlKey: true }, h.$(id)).defaultPrevented, false, id + ' Ctrl+' + key);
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
  assert.equal(h.status(), 'Picked #64a01e at 10, 10');
  assert.equal(h.state.color, '#64a01e', 'the colour the opened picture has there');
  assert.equal(h.$('color-hex').value, '#64a01e');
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

// ---------- light and colour ----------

// A pointer event on the curve box at a curve value (see fake-dom.js: one pixel per step).
function curveEvent(h, type, x, y, extra) {
  const ev = event(type, { button: 0, pointerId: 2, clientX: 7 + x, clientY: 7 + (255 - y), ...(extra || {}) });
  h.$('curve').dispatchEvent(ev);
  h.flush();
  return ev;
}

const ADJUST_BUTTONS = ['btn-adjust-apply', 'btn-adjust-reset', 'btn-adjust-compare'];

test('light and colour: nothing can be applied until something is changed', async () => {
  const h = start();
  assert.deepEqual(h.disabled('adj-brightness', 'adj-hue', 'curve-channel', 'btn-curve-reset', ...ADJUST_BUTTONS), [true, true, true, true, true, true, true]);
  await h.open();
  assert.deepEqual(h.disabled('adj-brightness', 'adj-hue', 'curve-channel'), [false, false, false]);
  assert.deepEqual(h.disabled('btn-curve-reset', ...ADJUST_BUTTONS), [true, true, true, true]);
  assert.equal(h.$('adjust-scope').textContent, 'Applies to: pic');
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
});

test('a slider change is shown but is no undo step until it is applied', async () => {
  const h = start();
  await h.open();
  const steps = h.steps();
  const snap = h.state.snaps.get(1);
  h.type('adj-brightness', 30, 'input');
  h.type('adj-contrast', -20, 'input');
  assert.equal(h.$('adj-brightness-out').textContent, '+30');
  assert.equal(h.$('adj-contrast-out').textContent, '-20');
  assert.equal(h.steps(), steps);
  assert.equal(h.state.snaps.get(1), snap);
  assert.deepEqual(h.disabled(...ADJUST_BUTTONS, 'btn-undo', 'btn-redo'), [false, false, false, false, true]);
  assert.equal(h.app.unsaved(), true);
  h.click('btn-adjust-apply');
  assert.equal(h.steps(), steps + 1);
  assert.notEqual(h.state.snaps.get(1), snap);
  assert.equal(h.status(), 'Applied light and colour to pic');
  assert.deepEqual([h.$('adj-brightness').value, h.$('adj-contrast').value, h.$('adj-brightness-out').textContent], ['0', '0', '0']);
  assert.deepEqual(h.disabled(...ADJUST_BUTTONS), [true, true, true]);
  h.click('btn-undo');
  assert.equal(h.state.snaps.get(1), snap);
  assert.equal(h.status(), 'Undid: Light and colour');
});

test('Reset, Escape and undo drop changes that are only shown; a slider back at zero does too', async () => {
  const h = start();
  await h.open();
  const steps = h.steps();
  h.type('adj-saturation', 40, 'input');
  h.click('btn-adjust-reset');
  assert.equal(h.$('adj-saturation').value, '0');
  assert.equal(h.status(), 'Light and colour set back to zero. Redo brings the changes back');
  h.type('adj-hue', 90, 'input');
  h.key('Escape');
  assert.equal(h.$('adj-hue').value, '0');
  h.type('adj-red', 15, 'input');
  h.key('z', { ctrlKey: true });
  assert.equal(h.$('adj-red').value, '0');
  assert.equal(h.$('btn-undo').disabled, true, 'nothing was undone in the history');
  h.type('adj-blue', 15, 'input');
  h.type('adj-blue', 0, 'input');
  assert.deepEqual(h.disabled(...ADJUST_BUTTONS), [true, true, true]);
  assert.equal(h.steps(), steps);
  assert.equal(h.app.unsaved(), false);
});

test('Enter applies the changes, from the image but not from a control', async () => {
  const h = start();
  await h.open();
  const steps = h.steps();
  h.type('adj-brightness', 10, 'input');
  h.key('Enter', {}, h.$('btn-layer-add'));
  h.key('Enter', {}, h.$('scale-keep'));
  h.key('Enter', {}, h.$('layer-opacity'));
  assert.equal(h.steps(), steps);
  h.key('Enter');
  assert.equal(h.steps(), steps + 1);
  h.type('adj-brightness', 10, 'input');
  h.key('Enter', {}, h.$('adj-brightness'));
  assert.equal(h.steps(), steps + 2, 'a slider of the group keeps the focus after a drag, so Enter there applies');
});

test('any other action applies the shown changes first, as a step of their own', async () => {
  const actions = {
    'add a layer': (h) => h.click('btn-layer-add'),
    'paint': (h) => h.drag([[10, 10], [20, 10]]),
    'rotate': (h) => h.click('btn-rotate-right'),
    'flatten': (h) => { h.click('btn-layer-add'); h.type('adj-hue', 20, 'input'); h.click('btn-flatten'); },
    'rename': (h) => h.type('layer-name', 'Face'),
    'opacity': (h) => h.type('layer-opacity', 60, 'input'),
    'blend mode': (h) => h.type('layer-blend', 'screen'),
    'hide the layer': (h) => h.row(0).box.click(),
    'add an image': (h) => h.app.addImages([png('more.png', 10, 10)], true),
    'crop': (h) => { h.type('crop-w', 40); h.click('btn-crop-apply'); },
    'extend': (h) => { h.type('add-left', 5, 'input'); h.click('btn-extend'); },
  };
  for (const [name, act] of Object.entries(actions)) {
    const h = start();
    await h.open();
    h.type('adj-brightness', 25, 'input');
    await act(h);
    const labels = h.state.history.entries.map((e) => e.label);
    assert.ok(labels.includes('Light and colour'), name + ': ' + labels.join(' / '));
    assert.equal(h.$('adj-brightness').value, '0', name);
    assert.equal(h.$('btn-adjust-apply').disabled, true, name);
    if (name !== 'opacity') assert.notEqual(labels[labels.length - 1], 'Light and colour', name + ' is its own step after it');
  }
});

test('a value typed while changes are only shown is not lost when they are applied first', async () => {
  const h = start();
  await h.open();
  h.type('adj-brightness', 25, 'input');
  h.type('layer-name', 'Face');
  assert.equal(h.state.doc.layers[0].name, 'Face');
  h.type('adj-brightness', 25, 'input');
  h.type('layer-blend', 'screen');
  assert.equal(h.state.doc.layers[0].blend, 'screen');
  h.type('adj-brightness', 25, 'input');
  h.type('layer-opacity', 60, 'input');
  assert.equal(h.state.doc.layers[0].opacity, 0.6);
  assert.equal(h.$('layer-opacity').value, '60');
  h.type('adj-brightness', 25, 'input');
  h.type('layer-opacity', 35);
  assert.equal(h.state.doc.layers[0].opacity, 0.35);
  h.type('adj-brightness', 25, 'input');
  h.type('scale-w', 50, 'input');
  h.click('btn-scale');
  assert.equal(h.size(), '50x40');
  h.type('adj-brightness', 25, 'input');
  h.type('add-right', 7, 'input');
  h.click('btn-extend');
  assert.equal(h.size(), '57x40');
  h.type('adj-brightness', 25, 'input');
  h.type('crop-w', 20);
  h.click('btn-crop-apply');
  assert.equal(h.size(), '20x40');
});

test('picking another layer applies the shown changes; picking the same one does not', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  const steps = h.steps();
  h.type('adj-brightness', 25, 'input');
  h.row(0).button.click();
  assert.equal(h.steps(), steps);
  assert.equal(h.$('btn-adjust-apply').disabled, false);
  h.row(1).button.click();
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.$('adjust-scope').textContent, 'Applies to: pic');
  assert.equal(h.state.history.entries[h.steps()].label, 'Light and colour');
});

test('Export, Save project and Copy take the changes with them', async () => {
  const h = start();
  await h.open();
  h.type('adj-brightness', 25, 'input');
  h.click('btn-copy');
  await new Promise((r) => setImmediate(r));
  assert.equal(h.state.history.entries[h.steps()].label, 'Light and colour');
  assert.equal(h.app.unsaved(), false);
  h.type('adj-contrast', 25, 'input');
  h.kajiba.answers.save = '/out/pic-edit.png';
  h.click('btn-file-export');
  await settle();
  assert.equal(h.steps(), 2);
  assert.equal(h.app.unsaved(), false);
  h.type('adj-saturation', 25, 'input');
  h.project.current = 'Ada';
  h.click('btn-project-save');
  await settle();
  assert.equal(h.steps(), 3);
  assert.equal(h.state.history.entries[3].label, 'Light and colour');
  assert.equal(h.app.unsaved(), false);
});

test('Compare shows the layer as it was, and lets go when anything changes', async () => {
  const h = start();
  await h.open();
  h.type('adj-brightness', 25, 'input');
  h.click('btn-adjust-compare');
  assert.equal(h.$('btn-adjust-compare').getAttribute('aria-pressed'), 'true');
  assert.equal(h.status(), 'Showing the layer as it was. Press Compare again for the changes');
  assert.equal(h.$('adjust-scope').textContent, 'Showing as it was: pic');
  assert.equal(h.$('mat-scope').textContent, 'pic', 'Background\'s heading: another group\'s Compare is not its own');
  h.click('btn-adjust-compare');
  assert.equal(h.$('btn-adjust-compare').getAttribute('aria-pressed'), 'false');
  h.click('btn-adjust-compare');
  h.type('adj-brightness', 26, 'input');
  assert.equal(h.$('btn-adjust-compare').getAttribute('aria-pressed'), 'false');
  h.click('btn-adjust-compare');
  h.click('btn-adjust-apply');
  assert.equal(h.$('btn-adjust-compare').getAttribute('aria-pressed'), 'false');
  assert.equal(h.$('btn-adjust-compare').disabled, true);
});

test('a hidden layer cannot be adjusted', async () => {
  const h = start();
  await h.open();
  h.row(0).box.click();
  assert.deepEqual(h.disabled('adj-brightness', 'curve-channel', 'btn-curve-reset'), [true, true, true]);
  assert.equal(h.$('adjust-scope').textContent, 'Hidden layer, show it first: pic');
  assert.equal(h.$('curve').classList.contains('off'), true);
  assert.equal(h.$('curve').getAttribute('aria-disabled'), 'true');
  assert.equal(h.$('curve').tabIndex, -1);
  h.type('adj-brightness', 25, 'input'); // even past the disabled slider
  assert.equal(h.$('adj-brightness').value, '0');
  curveEvent(h, 'pointerdown', 100, 150);
  assert.equal(h.$('btn-adjust-apply').disabled, true);
});

test('curve: click adds a point, drag moves it, double-click removes it', async () => {
  const h = start();
  await h.open();
  curveEvent(h, 'pointerdown', 100, 150);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 100 gives 150');
  curveEvent(h, 'pointermove', 120, 200);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 120 gives 200');
  curveEvent(h, 'pointermove', 400, -50);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 254 gives 0', 'stays inside the box and before the last point');
  curveEvent(h, 'pointerup', 400, -50);
  curveEvent(h, 'pointermove', 50, 50);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 254 gives 0', 'let go: no longer dragged');
  assert.deepEqual(h.disabled('btn-curve-reset', 'btn-adjust-apply'), [false, false]);
  curveEvent(h, 'pointerdown', 3, 2);
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 3: 0 gives 0', 'a click near a point picks it');
  curveEvent(h, 'pointerup', 3, 2);
  curveEvent(h, 'dblclick', 254, 0);
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
  assert.deepEqual(h.disabled('btn-curve-reset', 'btn-adjust-apply'), [true, true]);
  curveEvent(h, 'dblclick', 0, 0);
  assert.equal(h.status(), 'Error: The first and last point stay. Move them instead');
  curveEvent(h, 'pointerdown', 100, 150);
  curveEvent(h, 'pointerup', 100, 150);
  curveEvent(h, 'dblclick', 0, 0);
  curveEvent(h, 'dblclick', 255, 255);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 100 gives 150', 'the end points stay with three points too');
});

test('curve: each channel has its own, and Reset curve straightens only the one shown', async () => {
  const h = start();
  await h.open();
  curveEvent(h, 'pointerdown', 100, 150);
  curveEvent(h, 'pointerup', 100, 150);
  h.type('curve-channel', 'r');
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
  assert.equal(h.$('btn-curve-reset').disabled, true);
  curveEvent(h, 'pointerdown', 50, 80);
  curveEvent(h, 'pointerup', 50, 80);
  h.click('btn-curve-reset');
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
  assert.equal(h.$('btn-adjust-apply').disabled, false, 'the curve for all channels is still bent');
  h.type('curve-channel', 'rgb');
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 3: 0 gives 0');
  h.click('btn-curve-reset');
  assert.equal(h.$('btn-adjust-apply').disabled, true);
});

test('curve: the keyboard picks, moves, adds and removes points', async () => {
  const h = start();
  await h.open();
  const press = (key, props) => {
    const ev = event('keydown', { key, ...(props || {}) });
    h.$('curve').dispatchEvent(ev);
    h.flush();
    return ev;
  };
  assert.equal(press('Insert').defaultPrevented, true);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 128 gives 128');
  press('ArrowUp', { shiftKey: true });
  press('ArrowRight');
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 129 gives 138');
  press('PageDown');
  assert.equal(h.$('curve-point').textContent, 'Point 3 of 3: 255 gives 255');
  press('PageDown');
  press('ArrowDown', { shiftKey: true });
  assert.equal(h.$('curve-point').textContent, 'Point 3 of 3: 255 gives 245');
  press('PageUp');
  press('Delete');
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
  press('Delete');
  assert.equal(h.status(), 'Error: The first and last point stay. Move them instead');
  press('End');
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 2: 255 gives 245');
  assert.equal(press('Home').defaultPrevented, true);
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
  assert.equal(press('b').defaultPrevented, false, 'other keys pass');
  assert.equal(h.$('btn-adjust-apply').disabled, false, 'the last point was lowered');
  const steps = h.steps();
  h.click('btn-adjust-apply');
  assert.equal(h.steps(), steps + 1);
});

test('a curve takes at most sixteen points', async () => {
  const h = start();
  await h.open();
  for (let i = 1; i <= 14; i++) {
    curveEvent(h, 'pointerdown', i * 15, i * 15);
    curveEvent(h, 'pointerup', i * 15, i * 15);
  }
  assert.match(h.$('curve-point').textContent, /of 16:/);
  curveEvent(h, 'pointerdown', 232, 100);
  assert.equal(h.status(), 'Error: A curve can have at most 16 points');
  assert.match(h.$('curve-point').textContent, /of 16:/);
  const ev = event('keydown', { key: 'Insert' });
  h.$('curve').dispatchEvent(ev);
  assert.equal(h.status(), 'Error: A curve can have at most 16 points', 'the same reason from the keyboard');
});

// ---------- the picture itself (see fake-dom.js for what it can and cannot see) ----------

const Adjust = require('../src/adjust.js');
const { patternAt } = require('./fake-dom.js');

// One pixel of a canvas, as [r, g, b, a].
const pixelOf = (canvas, x, y) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data);
const SPOTS = [[0, 0], [10, 10], [37, 61], [99, 79]];

test('an opened picture is on its layer, in its snapshot and in what is saved', async () => {
  const h = start();
  await h.open(100, 80);
  for (const [x, y] of SPOTS) {
    assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), patternAt(x, y));
    assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, x, y), patternAt(x, y));
  }
  assert.notEqual(h.state.pix.get(1), h.state.snaps.get(1).canvas, 'the snapshot is a copy, not the layer itself');
});

test('light and colour: the layer shows the change, Compare and Reset all put the old pixels back', async () => {
  const h = start();
  await h.open(100, 80);
  const layer = h.state.pix.get(1);
  const want = (x, y, settings) => Array.from(Adjust.apply(Uint8ClampedArray.from(patternAt(x, y)), settings));
  h.type('adj-brightness', 50, 'input');
  h.type('adj-hue', 120, 'input');
  const settings = { brightness: 50, hue: 120 };
  for (const [x, y] of SPOTS) {
    assert.deepEqual(pixelOf(layer, x, y), want(x, y, settings), 'shown at ' + x + ', ' + y);
    assert.notDeepEqual(pixelOf(layer, x, y), patternAt(x, y));
    assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, x, y), patternAt(x, y), 'the snapshot is untouched');
  }
  h.click('btn-adjust-compare');
  for (const [x, y] of SPOTS) assert.deepEqual(pixelOf(layer, x, y), patternAt(x, y), 'comparing');
  h.click('btn-adjust-compare');
  for (const [x, y] of SPOTS) assert.deepEqual(pixelOf(layer, x, y), want(x, y, settings), 'changes again');
  h.click('btn-adjust-reset');
  for (const [x, y] of SPOTS) assert.deepEqual(pixelOf(layer, x, y), patternAt(x, y), 'reset');
  h.type('adj-contrast', 40, 'input');
  h.type('adj-contrast', 0, 'input');
  for (const [x, y] of SPOTS) assert.deepEqual(pixelOf(layer, x, y), patternAt(x, y), 'slider back at zero');
  assert.equal(h.status(), 'Light and colour: nothing is changed');
});

test('light and colour: Apply records the changed pixels, undo and redo bring each state back', async () => {
  const h = start();
  await h.open(100, 80);
  const want = (x, y) => Array.from(Adjust.apply(Uint8ClampedArray.from(patternAt(x, y)), { saturation: -100, red: 40 }));
  h.type('adj-saturation', -100, 'input');
  h.type('adj-red', 40, 'input');
  h.click('btn-adjust-compare');           // even while the old picture is shown
  h.click('btn-adjust-apply');
  for (const [x, y] of SPOTS) {
    assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), want(x, y));
    assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, x, y), want(x, y), 'recorded');
  }
  h.click('btn-undo');
  for (const [x, y] of SPOTS) assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), patternAt(x, y), 'undone');
  h.click('btn-redo');
  for (const [x, y] of SPOTS) assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), want(x, y), 'redone');
});

test('light and colour: a change applied on the way into another action is the picture that action works on', async () => {
  const h = start();
  await h.open(100, 80);
  const want = Array.from(Adjust.apply(Uint8ClampedArray.from(patternAt(10, 10)), { brightness: -30 }));
  h.type('adj-brightness', -30, 'input');
  h.click('btn-adjust-compare');
  h.click('btn-layer-duplicate');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 10, 10), want);
  assert.deepEqual(pixelOf(h.state.pix.get(2), 10, 10), want, 'the copy is of the changed layer');
  assert.equal(h.status(), 'Applied light and colour to pic. Added pic copy');
});

test('a status line says so when shown changes were applied on the way', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.row(1).button.click();
  h.type('adj-hue', 30, 'input');
  assert.equal(h.status(), 'Light and colour changes are shown on pic. Enter or Apply keeps them, Escape or Reset all drops them');
  h.row(0).button.click();
  assert.equal(h.status(), 'Applied light and colour to pic. Active layer: Layer 2');
  h.row(1).button.click();
  assert.equal(h.status(), 'Active layer: pic', 'said once only');
  h.type('adj-hue', 30, 'input');
  h.click('btn-adjust-apply');
  assert.equal(h.status(), 'Applied light and colour to pic');
  h.click('btn-layer-add');
  assert.equal(h.status(), 'Added Layer 3');
});

test('Redo does nothing over shown changes, and brings dropped ones back', async () => {
  const h = start();
  await h.open(100, 80);
  h.click('btn-layer-add');
  h.row(0).box.click();                  // a step that does not touch the bottom layer's pixels
  h.click('btn-undo');
  h.row(1).button.click();
  assert.equal(h.$('btn-redo').disabled, false);
  h.type('adj-brightness', 50, 'input');
  const shown = pixelOf(h.state.pix.get(1), 10, 10);
  const steps = h.steps();
  h.key('y', { ctrlKey: true });
  assert.equal(h.steps(), steps, 'nothing was redone');
  assert.equal(h.$('adj-brightness').value, '50');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 10, 10), shown);
  assert.equal(h.app.unsaved(), true);

  h.key('Escape');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 10, 10), patternAt(10, 10));
  assert.equal(h.$('btn-redo').disabled, false);
  assert.match(h.$('btn-redo').title, /bring the light and colour changes back/);
  h.key('y', { ctrlKey: true });
  assert.equal(h.$('adj-brightness').value, '50');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 10, 10), shown, 'the dropped changes are shown again');
  assert.equal(h.steps(), steps);
  assert.equal(h.$('btn-adjust-apply').disabled, false);
  assert.match(h.$('btn-undo').title, /drop the light and colour changes/);

  h.click('btn-adjust-reset');
  h.click('btn-layer-add');              // something else was done: the dropped changes are gone
  h.row(1).button.click();
  h.key('y', { ctrlKey: true });
  assert.equal(h.$('adj-brightness').value, '0');
  assert.equal(h.$('btn-redo').title, 'Redo (Ctrl+Y or Ctrl+Shift+Z)', 'both keys, also as the page draws it (UX review L12)');
});

test('an action with nothing to do leaves shown changes alone', async () => {
  const h = start();
  await h.open(100, 80);
  h.type('adj-brightness', 20, 'input');
  const steps = h.steps();
  // Past the disabled buttons, as a key or a script could.
  for (const id of ['btn-layer-remove', 'btn-layer-up', 'btn-layer-down', 'btn-merge-down', 'btn-scale', 'btn-extend', 'btn-crop-apply']) {
    h.$(id).dispatchEvent(event('click'));
    assert.equal(h.steps(), steps, id);
    assert.equal(h.$('btn-adjust-apply').disabled, false, id);
  }
  h.type('crop-w', 5000);
  h.click('btn-crop-apply');
  assert.equal(h.steps(), steps, 'a crop to the whole image');
  assert.equal(h.$('adj-brightness').value, '20');
});

test('a straight curve with an extra point is no change', async () => {
  const h = start();
  await h.open();
  curveEvent(h, 'pointerdown', 100, 100);
  curveEvent(h, 'pointerup', 100, 100);
  assert.equal(h.$('curve-point').textContent, 'Point 2 of 3: 100 gives 100');
  assert.equal(h.$('btn-adjust-apply').disabled, true);
  assert.equal(h.app.unsaved(), false);
  assert.equal(h.$('btn-curve-reset').disabled, false, 'the extra point can still be taken away');
  h.click('btn-curve-reset');
  assert.equal(h.$('curve-point').textContent, 'Point 1 of 2: 0 gives 0');
  assert.equal(h.status(), 'Straightened the curve for all colours');
});

test('Enter and Escape mean the shown changes before a crop rectangle', async () => {
  const h = start();
  await h.open(100, 80);
  h.type('crop-w', 40);
  h.type('adj-brightness', 20, 'input');
  h.key('Enter');
  assert.equal(h.size(), '100x80');
  assert.equal(h.status(), 'Applied light and colour to pic');
  h.key('Enter');
  assert.equal(h.size(), '40x80');
  h.type('crop-w', 20);
  h.type('adj-brightness', 20, 'input');
  h.key('Escape');
  assert.equal(h.$('adj-brightness').value, '0');
  assert.deepEqual(h.state.crop, { x: 0, y: 0, width: 20, height: 80 });
  h.key('Escape');
  assert.equal(h.state.crop, null);
});

test('a button that turns itself off hands the focus on', async () => {
  const h = start();
  await h.open();
  h.type('adj-brightness', 20, 'input');
  h.$('btn-adjust-apply').focus();
  h.click('btn-adjust-apply');
  assert.equal(h.document.activeElement, h.$('adj-brightness'));
  h.type('adj-brightness', 20, 'input');
  h.$('btn-adjust-reset').focus();
  h.click('btn-adjust-reset');
  assert.equal(h.document.activeElement, h.$('adj-brightness'));
  curveEvent(h, 'pointerdown', 100, 150);
  curveEvent(h, 'pointerup', 100, 150);
  h.$('btn-curve-reset').focus();
  h.click('btn-curve-reset');
  assert.equal(h.document.activeElement, h.$('curve'));
});

test('the values beside the sliders: signed, and hue in degrees', async () => {
  const h = start();
  await h.open();
  h.type('adj-hue', 40, 'input');
  h.type('adj-contrast', -7, 'input');
  assert.equal(h.$('adj-hue-out').textContent, '+40°');
  assert.equal(h.$('adj-contrast-out').textContent, '-7');
  assert.equal(h.$('adj-red-out').textContent, '0');
});

// ---------- selection ----------

const Select = require('../src/select.js');
const CLEAR = [0, 0, 0, 0];
const SEL_BUTTONS = ['btn-deselect', 'btn-sel-clear', 'btn-sel-layer', 'xf-angle', 'xf-scale'];

// Drags a rectangle with the Select tool.
function selectRect(h, x0, y0, x1, y1) {
  h.key('m');
  h.drag([[x0, y0], [x1, y1]]);
}

const selBounds = (h) => Select.bounds(Select.flat(h.state.sel.rings));

test('selection: nothing to act on until something is selected', async () => {
  const h = start();
  assert.deepEqual(h.disabled('tool-select', 'tool-lasso', 'btn-select-all', 'sel-feather', ...SEL_BUTTONS, 'btn-xf-apply', 'btn-xf-cancel'),
    [true, true, true, true, true, true, true, true, true, true, true]);
  await h.open(100, 80);
  assert.deepEqual(h.disabled('tool-select', 'tool-lasso', 'btn-select-all', 'sel-feather'), [false, false, false, false]);
  assert.deepEqual(h.disabled(...SEL_BUTTONS, 'btn-xf-apply', 'btn-xf-cancel'), [true, true, true, true, true, true, true]);
  assert.equal(h.$('sel-info').textContent, 'Nothing is selected: the tools work on the whole layer.');
});

test('Select: a drag selects a rectangle, a click drops it, and neither is an undo step', async () => {
  const h = start();
  await h.open(100, 80);
  const steps = h.steps();
  selectRect(h, 10.3, 19.8, 60, 70);
  assert.equal(h.state.tool, 'select');
  assert.deepEqual(h.state.sel.rings, [[{ x: 10, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 70 }, { x: 10, y: 70 }]]);
  assert.equal(h.$('sel-info').textContent, 'Selected: 50 × 50 at 10, 20.');
  assert.match(h.status(), /^Selected 50 × 50\./);
  assert.deepEqual(h.disabled(...SEL_BUTTONS), [false, false, false, false, false]);
  h.drag([[5, 5]]);
  assert.equal(h.state.sel, null);
  assert.equal(h.status(), 'Nothing is selected: the tools work on the whole layer');
  assert.deepEqual(h.disabled(...SEL_BUTTONS), [true, true, true, true, true]);
  assert.equal(h.steps(), steps);
  assert.equal(h.app.unsaved(), false);
});

test('Lasso: draws round a part; what encloses nothing selects nothing', async () => {
  const h = start();
  await h.open(100, 80);
  h.key('l');
  h.drag([[10, 10], [50, 10], [50, 50], [10, 50]]);
  assert.equal(h.state.sel.rings[0].length, 4);
  assert.equal(h.$('sel-info').textContent, 'Selected: 40 × 40 at 10, 10.');
  h.drag([[10, 10], [30, 30], [50, 50]]);
  assert.equal(h.state.sel, null, 'three points on a line enclose nothing');
  h.drag([[-500, -500], [900, -500], [900, 900]]);
  assert.deepEqual(selBounds(h), { x: 0, y: 0, width: 100, height: 80 }, 'kept inside the image');
});

test('Select all, Deselect and their keys', async () => {
  const h = start();
  await h.open(100, 80);
  h.key('a', { ctrlKey: true });
  assert.deepEqual(selBounds(h), { x: 0, y: 0, width: 100, height: 80 });
  assert.equal(h.key('d', { ctrlKey: true }).defaultPrevented, true);
  assert.equal(h.state.sel, null);
  h.click('btn-select-all');
  h.key('Escape');
  assert.equal(h.state.sel, null);
  h.click('btn-select-all');
  h.click('btn-deselect');
  assert.equal(h.state.sel, null);
  assert.equal(h.key('a', { ctrlKey: true }, h.$('layer-name')).defaultPrevented, false, 'in a text box Ctrl+A is the box\'s');
  assert.equal(h.state.sel, null);
});

test('the soft edge belongs to the selection', async () => {
  const h = start();
  await h.open(100, 80);
  h.type('sel-feather', 8);
  selectRect(h, 10, 20, 60, 70);
  assert.equal(h.state.sel.feather, 8);
  assert.equal(h.$('sel-info').textContent, 'Selected: 50 × 50 at 10, 20, soft edge 8.');
  h.type('sel-feather', 999);
  assert.equal(h.$('sel-feather').value, '200');
  assert.equal(h.state.sel.feather, 200);
  h.type('sel-feather', 'abc');
  assert.equal(h.state.sel.feather, 0);
});

test('light and colour stays inside the selection', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 60, 70);
  h.type('adj-brightness', 50, 'input');
  const want = (x, y) => Array.from(Adjust.apply(Uint8ClampedArray.from(patternAt(x, y)), { brightness: 50 }));
  const layer = () => h.state.pix.get(1);
  for (const [x, y] of [[10, 20], [30, 40], [59, 69]]) assert.deepEqual(pixelOf(layer(), x, y), want(x, y), 'inside at ' + x + ', ' + y);
  for (const [x, y] of [[9, 20], [10, 19], [60, 40], [30, 70], [0, 0], [99, 79]]) assert.deepEqual(pixelOf(layer(), x, y), patternAt(x, y), 'outside at ' + x + ', ' + y);
  h.click('btn-adjust-apply');
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 30, 40), want(30, 40));
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 80, 40), patternAt(80, 40));
  assert.deepEqual(selBounds(h), { x: 10, y: 20, width: 50, height: 50 }, 'the selection stays');
});

test('Clear rubs out what is selected and nothing else; undo brings it back', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 60, 70);
  const steps = h.steps();
  h.key('Delete');
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.status(), 'Cleared what was selected on pic');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 40), CLEAR);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 9, 40), patternAt(9, 40));
  assert.deepEqual(pixelOf(h.state.pix.get(1), 60, 40), patternAt(60, 40));
  h.click('btn-undo');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 40), patternAt(30, 40));
  assert.notEqual(h.state.sel, null, 'the selection is still there');
  h.click('btn-sel-clear');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 40), CLEAR);
  h.key('Delete', {}, h.$('sel-feather'));
  assert.equal(h.steps(), steps + 1, 'Delete in a box is the box\'s');
});

test('To new layer copies what is selected to a layer of its own', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 60, 70);
  h.click('btn-sel-layer');
  assert.deepEqual(h.names(), ['pic', 'pic selection']);
  assert.equal(h.state.doc.active, 2);
  assert.deepEqual(pixelOf(h.state.pix.get(2), 30, 40), patternAt(30, 40));
  assert.deepEqual(pixelOf(h.state.pix.get(2), 5, 5), CLEAR);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 40), patternAt(30, 40), 'the layer it came from is as it was');
  assert.equal(h.status(), 'Copied what was selected on pic to the new layer pic selection');
});

test('Move drags what is selected; Apply makes it a step and the selection follows; undo puts both back', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  const steps = h.steps();
  h.key('v');
  h.drag([[15, 25], [30, 30], [45, 35]]);
  const layer = () => h.state.pix.get(1);
  assert.equal(h.steps(), steps, 'shown, not yet a step');
  assert.equal(h.app.unsaved(), true);
  assert.equal(h.status(), 'What is selected is moved by 30, 10. Enter or Apply keeps it, Escape or Cancel puts it back');
  assert.equal(h.$('sel-info').textContent, 'Selected: 20 × 20 at 40, 30.');
  assert.deepEqual(h.disabled('btn-xf-apply', 'btn-xf-cancel', 'btn-undo', 'btn-redo'), [false, false, false, true]);
  assert.deepEqual(pixelOf(layer(), 45, 35), patternAt(15, 25), 'the selected pixels are where they were dragged');
  assert.deepEqual(pixelOf(layer(), 59, 49), patternAt(29, 39));
  assert.deepEqual(pixelOf(layer(), 15, 25), CLEAR, 'and gone from where they were');
  assert.deepEqual(pixelOf(layer(), 35, 25), patternAt(35, 25), 'the rest is untouched');
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 15, 25), patternAt(15, 25), 'the snapshot is untouched');

  h.drag([[45, 35], [50, 35]]);
  assert.equal(h.status(), 'What is selected is moved by 35, 10. Enter or Apply keeps it, Escape or Cancel puts it back', 'a second drag goes on from the first');
  h.key('Enter');
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.state.history.entries[h.steps()].label, 'Transform selection');
  assert.deepEqual(selBounds(h), { x: 45, y: 30, width: 20, height: 20 });
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 50, 35), patternAt(15, 25));
  assert.deepEqual(h.disabled('btn-xf-apply', 'btn-xf-cancel'), [true, true]);

  h.click('btn-undo');
  assert.deepEqual(pixelOf(layer(), 15, 25), patternAt(15, 25));
  assert.deepEqual(selBounds(h), { x: 10, y: 20, width: 20, height: 20 }, 'the selection is back too');
  h.click('btn-redo');
  assert.deepEqual(pixelOf(layer(), 50, 35), patternAt(15, 25));
  assert.deepEqual(selBounds(h), { x: 45, y: 30, width: 20, height: 20 });
});

test('Cancel, Escape and undo put what is selected back', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  const steps = h.steps();
  h.key('v');
  for (const back of [() => h.click('btn-xf-cancel'), () => h.key('Escape'), () => h.key('z', { ctrlKey: true })]) {
    h.drag([[15, 25], [45, 35]]);
    assert.deepEqual(pixelOf(h.state.pix.get(1), 15, 25), CLEAR);
    back();
    assert.deepEqual(pixelOf(h.state.pix.get(1), 15, 25), patternAt(15, 25));
    assert.deepEqual(pixelOf(h.state.pix.get(1), 45, 35), patternAt(45, 35));
    assert.equal(h.steps(), steps);
    assert.equal(h.app.unsaved(), false);
    assert.deepEqual(selBounds(h), { x: 10, y: 20, width: 20, height: 20 });
  }
  assert.equal(h.status(), 'What is selected is back where it was');
});

test('Turn and Scale start a transform from their boxes; back at nothing is no step', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  const steps = h.steps();
  h.type('xf-angle', 15, 'input');
  assert.equal(h.status(), 'What is selected is turned 15°. Enter or Apply keeps it, Escape or Cancel puts it back');
  assert.equal(h.$('btn-xf-apply').disabled, false);
  h.type('xf-angle', 0, 'input');
  h.click('btn-xf-apply');
  assert.equal(h.steps(), steps, 'nothing was changed');
  assert.equal(h.$('btn-xf-apply').disabled, true);

  h.type('xf-scale', 50, 'input');
  assert.equal(h.$('sel-info').textContent, 'Selected: 10 × 10 at 15, 25.');
  h.type('xf-angle', 'abc', 'input');
  h.type('xf-scale', 1e9, 'input');
  assert.match(h.status(), /scaled to 1000%/);
  h.type('xf-scale', 200, 'input');
  h.click('btn-xf-apply');
  assert.equal(h.steps(), steps + 1);
  assert.deepEqual(selBounds(h), { x: 0, y: 10, width: 40, height: 40 });
  assert.deepEqual([h.$('xf-angle').value, h.$('xf-scale').value], ['0', '100'], 'the boxes start over');
});

test('any other action puts a moved selection down first, as a step of its own', async () => {
  const actions = {
    'add a layer': (h) => h.click('btn-layer-add'),
    'paint': (h) => { h.key('b'); h.drag([[10, 10], [20, 10]]); },
    'a light and colour change': (h) => h.type('adj-brightness', 20, 'input'),
    'a new selection': (h) => selectRect(h, 50, 50, 70, 70),
    'deselect': (h) => h.click('btn-deselect'),
    'clear': (h) => h.click('btn-sel-clear'),
    'copy': async (h) => { h.click('btn-copy'); await new Promise((r) => setImmediate(r)); },
  };
  for (const [name, act] of Object.entries(actions)) {
    const h = start();
    await h.open(100, 80);
    selectRect(h, 10, 20, 30, 40);
    h.key('v');
    h.drag([[15, 25], [45, 35]]);
    await act(h);
    const labels = h.state.history.entries.map((e) => e.label);
    assert.ok(labels.includes('Transform selection'), name + ': ' + labels.join(' / '));
    assert.equal(h.$('btn-xf-apply').disabled, true, name);
    assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 45, 35), name === 'clear' ? CLEAR : patternAt(15, 25), name);
  }
});

test('a hidden layer: what is selected on it is not cleared, moved or turned', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  h.row(0).box.click();
  assert.deepEqual(h.disabled('btn-sel-clear', 'xf-angle', 'xf-scale', 'btn-sel-layer', 'btn-deselect'), [true, true, true, false, false]);
  const steps = h.steps();
  h.key('Delete');
  assert.equal(h.status(), 'Error: pic is hidden. Show it to clear what is selected');
  h.key('v');
  h.drag([[15, 25], [45, 35]]);
  assert.equal(h.status(), 'Error: pic is hidden. Show it to move what is selected');
  h.type('xf-angle', 10, 'input');
  assert.equal(h.$('xf-angle').value, '0');
  assert.equal(h.steps(), steps);
  assert.equal(h.$('btn-xf-apply').disabled, true);
});

test('a selection does not outlive the size of its image', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  h.click('btn-rotate-right');
  assert.equal(h.state.sel, null);
  selectRect(h, 10, 20, 30, 40);
  h.click('btn-undo');
  assert.equal(h.state.sel, null, 'undone to another size');
  selectRect(h, 10, 20, 30, 40);
  await h.open(40, 30, 'other.png');
  assert.equal(h.state.sel, null);
});

test('a transform that changes nothing is as good as none', async () => {
  const h = start();
  await h.open(100, 80);
  h.click('btn-layer-add');
  h.click('btn-undo');
  h.row(0).button.click();
  selectRect(h, 10, 20, 30, 40);
  h.key('v');
  h.drag([[15, 25]]);                     // a plain click with Move
  assert.deepEqual(h.disabled('btn-xf-apply', 'btn-xf-cancel', 'btn-redo'), [true, true, false]);
  assert.equal(h.app.unsaved(), false);
  h.drag([[15, 25], [40, 40], [15, 25]]); // dragged away and back
  assert.equal(h.status(), 'What is selected is where it was');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 15, 25), patternAt(15, 25));
  h.type('xf-angle', 360, 'input');
  h.type('xf-angle', '', 'input');
  assert.deepEqual(h.disabled('btn-xf-apply', 'btn-xf-cancel', 'btn-redo'), [true, true, false]);
  assert.equal(h.$('btn-undo').title, 'Undo (Ctrl+Z)');
  h.key('y', { ctrlKey: true });
  assert.deepEqual(h.names(), ['pic', 'Layer 2'], 'Redo still works');
});

test('Enter and Escape work from the boxes of a move, turn or scale', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  const steps = h.steps();
  h.$('xf-angle').focus();
  h.type('xf-angle', 30, 'input');
  assert.equal(h.key('Escape', {}, h.$('xf-angle')).defaultPrevented, true);
  assert.equal(h.$('btn-xf-apply').disabled, true);
  assert.equal(h.$('xf-angle').value, '0');
  assert.equal(h.document.activeElement, h.$('tool-select'), 'the focus goes to the tool in use');
  h.$('xf-dx').focus();
  h.type('xf-dx', 12, 'input');
  h.type('xf-dy', -5, 'input');
  assert.equal(h.status(), 'What is selected is moved by 12, -5. Enter or Apply keeps it, Escape or Cancel puts it back');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 27, 20), patternAt(15, 25), 'moved from the boxes, without a pointer');
  h.key('Enter', {}, h.$('xf-dx'));
  assert.equal(h.steps(), steps + 1);
  assert.deepEqual(selBounds(h), { x: 22, y: 15, width: 20, height: 20 });
  assert.deepEqual(['xf-dx', 'xf-dy', 'xf-angle', 'xf-scale'].map((id) => h.$(id).value), ['0', '0', '0', '100']);
  assert.equal(h.key('z', { ctrlKey: true }, h.$('xf-angle')).defaultPrevented, false, 'Ctrl+Z in a box is the box\'s');
});

test('keys do nothing while a drag is on', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  h.key('v');
  const steps = h.steps();
  h.pointer('pointerdown', 15, 25);
  h.pointer('pointermove', 45, 35);
  h.key('Escape');
  h.key('Enter');
  h.key('Delete');
  h.key('b');
  assert.equal(h.steps(), steps);
  assert.equal(h.state.tool, 'move');
  h.pointer('pointermove', 50, 35);       // must not throw
  h.pointer('pointerup', 50, 35);
  assert.equal(h.status(), 'What is selected is moved by 35, 10. Enter or Apply keeps it, Escape or Cancel puts it back');
});

test('a stroke wholly outside the selection is no step, and says why', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  h.type('brush-size', 4);
  h.key('b');
  const steps = h.steps();
  h.drag([[70, 60], [90, 70]]);
  assert.equal(h.steps(), steps);
  assert.equal(h.status(), 'Nothing painted: the stroke was outside what is selected. Deselect (Ctrl+D) to work on the whole layer');
  h.key('e');
  h.drag([[70, 60], [90, 70]]);
  assert.match(h.status(), /^Nothing erased/);
  h.drag([[5, 25], [50, 25]]);            // across the selection
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.status(), 'Erased on pic');
  h.click('btn-deselect');
  h.drag([[70, 60], [90, 70]]);
  assert.equal(h.steps(), steps + 2, 'with nothing selected every stroke counts');
});

test('a selection moved off the image altogether is dropped; partly off, the status warns', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  h.type('xf-dx', 80, 'input');
  assert.match(h.status(), /The part outside the image will be cut off$/);
  h.type('xf-dx', 500, 'input');
  h.click('btn-xf-apply');
  assert.equal(h.state.sel, null);
  assert.deepEqual(h.disabled(...SEL_BUTTONS), [true, true, true, true, true]);
  h.click('btn-undo');
  assert.deepEqual(selBounds(h), { x: 10, y: 20, width: 20, height: 20 });
});

test('the texts say when the selection limits or blocks something', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 30, 40);
  assert.equal(h.$('adjust-scope').textContent, 'Applies to: what is selected on pic');
  assert.equal(h.$('view').getAttribute('aria-label'), 'Image, 100 by 80 pixels, 1 layer, 20 by 20 selected');
  h.type('adj-hue', 30, 'input');
  assert.equal(h.status(), 'Light and colour changes are shown on what is selected on pic. Enter or Apply keeps them, Escape or Reset all drops them');
  h.click('btn-adjust-reset');
  h.row(0).box.click();
  assert.equal(h.$('sel-info').textContent, 'Selected: 20 × 20 at 10, 20. The layer is hidden: show it to change what is selected.');
  h.row(0).box.click();
  h.click('btn-sel-layer');
  h.click('btn-sel-layer');
  assert.deepEqual(h.names(), ['pic', 'pic selection', 'pic selection'], 'the ending is not added twice');
});

test('Move without a selection still moves the whole layer', async () => {
  const h = start();
  await h.open(100, 80);
  h.key('v');
  h.drag([[10, 10], [22, 16]]);
  assert.equal(h.status(), 'Moved pic by 12, 6');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 12, 6), patternAt(0, 0));
  assert.deepEqual(pixelOf(h.state.pix.get(1), 5, 3), CLEAR);
});

// ---------- background and filters ----------

const Matte = require('../src/matte.js');
const Filters = require('../src/filters.js');
const WHITE = [255, 255, 255, 255];
const RED = [200, 30, 30, 255];

// A 60 x 40 picture: a red frame (x 10 to 49, y 8 to 31, 6 thick) on white, white inside the frame too.
function framed(x, y) {
  const inOuter = x >= 10 && x < 50 && y >= 8 && y < 32;
  const inInner = x >= 16 && x < 44 && y >= 14 && y < 26;
  return inOuter && !inInner ? RED : WHITE;
}
const openFramed = (h, name = 'figure.png') => h.app.addImages([{ name, type: 'image/png', width: 60, height: 40, at: framed }], false);
const MATTE_BUTTONS = ['btn-mat-apply', 'btn-mat-reset', 'btn-mat-compare'];
const FX_BUTTONS = ['btn-fx-apply', 'btn-fx-reset', 'btn-fx-compare'];

test('background and filters: off with no image, ready with one, nothing to apply yet', async () => {
  const h = start();
  assert.deepEqual(h.disabled('mat-tolerance', 'mat-mode', 'mat-clean', 'btn-mat-edge', 'btn-mat-brush', 'btn-mat-all', 'btn-save-layers', 'fx-blur', ...MATTE_BUTTONS, ...FX_BUTTONS),
    new Array(14).fill(true));
  await openFramed(h);
  assert.deepEqual(h.disabled('mat-tolerance', 'mat-mode', 'mat-clean', 'btn-mat-edge', 'btn-mat-brush', 'btn-save-layers', 'fx-blur'), new Array(7).fill(false));
  assert.deepEqual(h.disabled('btn-mat-all', ...MATTE_BUTTONS, ...FX_BUTTONS), new Array(7).fill(true));
  assert.equal(h.$('mat-scope').textContent, 'figure');
  assert.equal(h.$('mat-scope').title, 'Removes from: figure');
  assert.equal(h.$('mat-info').textContent, 'The colour to remove is taken from the border of the layer.');
  assert.equal(h.$('mat-key').style.backgroundImage || '', '', 'no colour yet: the bare checkerboard');
  assert.equal(h.$('fx-scope').textContent, 'Applies to: figure');
});

// John, 2026-12-11: "Två flikar". The line over the tabs says what the tab shown does while nothing is shown, and what is shown
// whichever tab is open.
test('background\'s two tabs: one shown at a time, and the line over them follows the tab while nothing is shown', async () => {
  const h = start();
  await openFramed(h);
  const shown = () => [h.$('mat-colour').hidden, h.$('mat-by-model').hidden, h.$('mat-tab-colour').getAttribute('aria-selected'), h.$('mat-tab-model').getAttribute('aria-selected')];
  assert.deepEqual(shown(), [false, true, 'true', 'false']);
  h.click('mat-tab-model');
  assert.deepEqual(shown(), [true, false, 'false', 'true']);
  assert.equal(h.$('mat-info').textContent, 'A model finds the figure, and the rest is removed.');
  h.click('mat-tab-colour');
  assert.equal(h.$('mat-info').textContent, 'The colour to remove is taken from the border of the layer.');
  h.click('btn-mat-edge');
  assert.equal(h.$('mat-info').textContent.startsWith('Removes #ffffff.'), true);
  h.click('mat-tab-model');
  assert.equal(h.$('mat-info').textContent.startsWith('Removes #ffffff.'), true, 'a removed colour is shown: the line says so on either tab');
  h.click('btn-mat-reset');
  assert.equal(h.$('mat-info').textContent, 'A model finds the figure, and the rest is removed.');
});

test('From the edge removes the background that reaches the edge, and keeps the same colour inside the figure', async () => {
  const h = start();
  await openFramed(h);
  const steps = h.steps();
  h.click('btn-mat-edge');
  const layer = () => h.state.pix.get(1);
  assert.equal(h.steps(), steps, 'shown, not yet a step');
  assert.equal(h.status(), 'The background is removed on figure. Enter or Apply keeps it, Escape or Reset drops it');
  assert.deepEqual(h.disabled(...MATTE_BUTTONS, 'btn-undo', 'btn-redo'), [false, false, false, false, true]);
  assert.equal(h.$('btn-undo').title, 'Undo: drop the background removal (Ctrl+Z)');
  assert.equal(h.app.unsaved(), true);
  assert.deepEqual(pixelOf(layer(), 2, 2), CLEAR, 'the background');
  assert.deepEqual(pixelOf(layer(), 12, 10), RED, 'the frame');
  assert.deepEqual(pixelOf(layer(), 30, 20), WHITE, 'the white inside the frame stays');
  const outside = 60 * 40 - 40 * 24;
  assert.equal(h.$('mat-info').textContent, 'Removes #ffffff. ' + Math.round((outside / 2400) * 100) + '% of the layer is then see-through.');
  assert.equal(h.$('mat-key').style.backgroundColor, '#ffffff');
  assert.equal(h.$('mat-key').style.backgroundImage, 'none', 'the checkerboard must not cover the colour');

  h.type('mat-mode', 'all');
  assert.deepEqual(pixelOf(layer(), 30, 20), CLEAR, 'everywhere: the white inside goes too');
  h.type('mat-mode', 'edges');
  h.click('btn-mat-apply');
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.state.history.entries[h.steps()].label, 'Remove background');
  assert.equal(h.status(), 'Removed the background on figure');
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 2, 2), CLEAR);
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 30, 20), WHITE);
  assert.deepEqual(h.disabled(...MATTE_BUTTONS), [true, true, true]);
  assert.equal(h.$('mat-info').textContent, 'Removes #ffffff.', 'the colour is kept');
  assert.equal(h.document.activeElement, h.document.body);
  h.click('btn-undo');
  assert.deepEqual(pixelOf(layer(), 2, 2), WHITE);
});

test('Brush colour removes the colour picked, and tolerance decides how much goes', async () => {
  const h = start();
  await openFramed(h);
  h.app.setColor('#c81e1e');
  h.click('btn-mat-brush');
  h.type('mat-mode', 'all');
  assert.equal(h.$('mat-info').textContent.startsWith('Removes #c81e1e.'), true);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 12, 10), CLEAR, 'the red frame goes');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), WHITE);
  h.type('mat-tolerance', 100, 'input');
  assert.equal(h.$('mat-tolerance-out').textContent, '100');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR, 'at full tolerance everything goes');
  h.type('mat-tolerance', 'abc', 'input');
  assert.equal(h.$('mat-tolerance').value, '3', 'a value that is no number falls back');
});

test('Reset, Escape and undo put the background back; Redo removes it again', async () => {
  const h = start();
  await openFramed(h);
  const steps = h.steps();
  for (const back of [() => h.click('btn-mat-reset'), () => h.key('Escape'), () => h.key('z', { ctrlKey: true })]) {
    h.click('btn-mat-edge');
    assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR);
    back();
    assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), WHITE);
    assert.equal(h.steps(), steps);
    assert.equal(h.app.unsaved(), false);
  }
  assert.equal(h.status(), 'The background is back. Redo brings the changes back');
  assert.equal(h.$('btn-redo').title, 'Redo: bring the background removal back (Ctrl+Y or Ctrl+Shift+Z)');
  h.key('y', { ctrlKey: true });
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR);
  assert.equal(h.status(), 'Removed the background again. Enter or Apply keeps it, Escape or Reset drops it');
  h.key('Enter', {}, h.$('mat-tolerance'));
  assert.equal(h.steps(), steps + 1, 'Enter on a slider of the group applies');
});

test('after Apply the same colour goes on being removed: nothing is guessed from what is left', async () => {
  const h = start();
  await openFramed(h);
  h.click('btn-mat-edge');
  h.click('btn-mat-apply');
  h.type('mat-tolerance', 6, 'input');
  assert.equal(h.$('mat-info').textContent.startsWith('Removes #ffffff.'), true);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 12, 10), RED, 'the frame, now at the border of what is left, stays');
  h.click('btn-mat-reset');
  h.click('btn-mat-edge');
  assert.equal(h.status(), 'Error: The border of this layer is see-through, so there is no colour to take from it. Pick the colour with the pipette, then press Brush colour');
  assert.deepEqual(h.disabled(...MATTE_BUTTONS), [true, true, true]);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 12, 10), RED);
  await openFramed(h, 'next.png');
  assert.equal(h.$('mat-info').textContent, 'The colour to remove is taken from the border of the layer.', 'a new image starts without a colour');
});

test('Same outline is refused from a layer that has none to give', async () => {
  const h = start();
  await openFramed(h, 'smile.png');
  await h.app.addImages([{ name: 'frown.png', type: 'image/png', width: 60, height: 40 }], true);
  assert.equal(h.$('mat-all-hint').textContent, 'Cuts every other layer to the shape of frown. Remove its background first.');
  const steps = h.steps();
  h.click('btn-mat-all');
  assert.equal(h.status(), 'Error: frown has no see-through part, so it has no outline to give. Remove its background first');
  h.click('btn-layer-add');
  h.click('btn-mat-all');
  assert.equal(h.status(), 'Error: Layer 3 is empty: giving its outline to the other layers would rub them out');
  assert.equal(h.steps(), steps + 1, 'only the added layer is a step');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 20), WHITE);
});

test('Compare shows the layer with its background, in the group that is changing it only', async () => {
  const h = start();
  await openFramed(h);
  h.click('btn-mat-edge');
  h.click('btn-mat-compare');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), WHITE);
  assert.equal(h.$('btn-mat-compare').getAttribute('aria-pressed'), 'true');
  assert.equal(h.$('mat-scope').textContent, 'As it was');
  assert.equal(h.$('mat-scope').title, 'Showing as it was: figure');
  assert.equal(h.$('btn-adjust-compare').getAttribute('aria-pressed'), 'false');
  assert.equal(h.$('adjust-scope').textContent, 'Applies to: figure');
  assert.deepEqual(h.disabled('btn-adjust-apply', 'btn-adjust-reset', 'btn-adjust-compare', ...FX_BUTTONS), new Array(6).fill(true));
  h.$('btn-adjust-compare').dispatchEvent(event('click')); // past the disabled button
  h.$('btn-fx-apply').dispatchEvent(event('click'));
  assert.equal(h.$('btn-mat-compare').getAttribute('aria-pressed'), 'true');
  assert.equal(h.steps(), 0);
  h.click('btn-mat-compare');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR);
});

test('a change of another kind applies the one that is shown first, as its own step', async () => {
  const cases = [
    ['Remove background', (h) => h.click('btn-mat-edge'), 'Light and colour', (h) => h.type('adj-brightness', 20, 'input')],
    ['Remove background', (h) => h.click('btn-mat-edge'), 'Filters', (h) => h.type('fx-scanlines', 40, 'input')],
    ['Light and colour', (h) => h.type('adj-brightness', 20, 'input'), 'Remove background', (h) => h.click('btn-mat-edge')],
    ['Filters', (h) => h.type('fx-scanlines', 40, 'input'), 'Remove background', (h) => h.type('mat-tolerance', 20, 'input')],
  ];
  for (const [first, doFirst, second, doSecond] of cases) {
    const h = start();
    await openFramed(h);
    doFirst(h);
    doSecond(h);
    const labels = h.state.history.entries.map((e) => e.label);
    assert.deepEqual(labels, ['Open figure', first], first + ' then ' + second);
    assert.equal(h.app.unsaved(), true);
    h.key('Enter');
    assert.deepEqual(h.state.history.entries.map((e) => e.label), ['Open figure', first, second], first + ' then ' + second);
  }
});

test('the background is removed inside the selection only', async () => {
  const h = start();
  await openFramed(h);
  selectRect(h, 0, 0, 30, 40);
  h.click('btn-mat-edge');
  assert.equal(h.$('mat-scope').textContent, 'Selection');
  assert.equal(h.$('mat-scope').title, 'Removes from: what is selected on figure');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 55, 2), WHITE, 'outside the selection the background stays');
});

test('filters: what is shown is what the maths gives, and Apply records it', async () => {
  const h = start();
  await h.open(40, 30);
  const source = h.state.pix.get(1).getContext('2d').getImageData(0, 0, 40, 30).data;
  h.type('fx-scanlines', 50, 'input');
  h.type('fx-gap', 2, 'input');
  h.type('fx-pixel', 4, 'input');
  const want = Filters.apply(source, 40, 30, { scanlines: 50, gap: 2, pixel: 4 });
  const at = (data, x, y) => Array.from(data.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
  for (const [x, y] of [[0, 0], [5, 1], [17, 12], [39, 29]]) assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), at(want, x, y), x + ', ' + y);
  assert.notDeepEqual(pixelOf(h.state.pix.get(1), 5, 1), patternAt(5, 1));
  assert.equal(h.status(), 'The filters are shown on pic. Enter or Apply keeps them, Escape or Reset drops them');
  assert.deepEqual([h.$('fx-scanlines-out').textContent, h.$('fx-gap-out').textContent, h.$('fx-pixel-out').textContent], ['50', '2', '4']);
  h.click('btn-fx-apply');
  assert.equal(h.state.history.entries[h.steps()].label, 'Filters');
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 17, 12), at(want, 17, 12));
  assert.deepEqual([h.$('fx-scanlines').value, h.$('fx-gap').value, h.$('fx-pixel').value], ['0', '3', '1'], 'the sliders start over');
  h.type('fx-gap', 5, 'input');
  assert.equal(h.$('btn-fx-apply').disabled, true, 'the gap alone changes nothing');
  h.type('fx-blur', 3, 'input');
  h.click('btn-fx-reset');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), at(want, 17, 12));
  assert.equal(h.status(), 'The filters are off. Redo brings the changes back');
});

test('Same outline on all layers gives every other layer the active layer\'s transparency', async () => {
  const h = start();
  await openFramed(h, 'smile.png');
  await h.app.addImages([{ name: 'frown.png', type: 'image/png', width: 60, height: 40 }], true);
  await h.app.addImages([{ name: 'wink.png', type: 'image/png', width: 60, height: 40 }], true);
  h.row(2).button.click();               // the bottom layer: the figure
  h.click('btn-mat-edge');
  const steps = h.steps();
  h.click('btn-mat-all');
  const labels = h.state.history.entries.map((e) => e.label);
  assert.deepEqual(labels.slice(-2), ['Remove background', 'Same outline on every layer']);
  assert.equal(h.steps(), steps + 2);
  assert.equal(h.status(), 'Removed the background on smile. Gave 2 layers the outline of smile');
  for (const id of [2, 3]) {
    assert.deepEqual(pixelOf(h.state.pix.get(id), 2, 2), CLEAR, 'layer ' + id + ' outside the figure');
    assert.deepEqual(pixelOf(h.state.pix.get(id), 30, 20), patternAt(30, 20), 'layer ' + id + ' inside it');
  }
  assert.deepEqual(pixelOf(h.state.pix.get(1), 12, 10), RED);
  h.click('btn-undo');
  assert.deepEqual(pixelOf(h.state.pix.get(2), 2, 2), patternAt(2, 2));
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR, 'the figure keeps its removed background');
});

test('Save each layer: one PNG a layer, with names that are safe and not the same', async () => {
  const h = start();
  await openFramed(h, 'figure.png');
  h.click('btn-layer-add');
  h.type('layer-name', 'Mouth: open?');
  h.click('btn-layer-add');
  h.type('layer-name', 'mouth open');
  h.click('btn-layer-add');
  h.type('layer-name', '..\\..\\evil');
  const images = await h.app.buildLayerImages();
  // each layer under its own name: the picture's name is not put in front of it
  assert.deepEqual(images.map((i) => i.name), ['figure.png', 'Mouth open.png', 'mouth open-2.png', 'evil.png']);
  const again = await h.app.buildLayerImages(new Set(['figure.png', 'figure-2.png', 'evil.png']));
  assert.deepEqual(again.map((i) => i.name), ['figure-3.png', 'Mouth open.png', 'mouth open-2.png', 'evil-2.png'],
    'a name that is taken in the folder is never used');
  assert.ok(images.every((i) => i.blob.type === 'image/png'));
  h.type('adj-brightness', 10, 'input');
  h.kajiba.answers.folder = '/out';
  h.click('btn-save-layers');
  await settle();
  assert.equal(h.status(), 'Saved 4 layers in out: figure.png, Mouth open.png, mouth open-2.png, evil.png');
  assert.deepEqual(h.kajiba.list('/out'), ['evil.png', 'figure.png', 'mouth open-2.png', 'Mouth open.png'].sort());
  assert.equal(h.state.history.entries[h.steps()].label, 'Light and colour', 'what was shown is saved, so it was applied first');
});

// ---------- mask, compare, many files ----------


// The framed figure with a full, opaque layer on top of it, a 20 x 20 hole
// rubbed in that layer at 10, 10: the top layer is "painted" everywhere else.
async function withPaintedLayer(h) {
  await openFramed(h, 'figure.png');
  await h.app.addImages([{ name: 'paint.png', type: 'image/png', width: 60, height: 40 }], true);
  selectRect(h, 10, 10, 30, 30);
  h.key('Delete');
  h.click('btn-deselect');
}

test('mask and many files: what can be used when', async () => {
  const h = start();
  assert.deepEqual(h.disabled('btn-mask-new', 'btn-mask-save', 'btn-mask-copy', 'mask-invert', 'btn-mask-cut', 'btn-mask-keep', 'btn-peek'), new Array(7).fill(true));
  assert.deepEqual(h.disabled('btn-batch-pick', 'batch-mode', 'batch-value', 'batch-crop', 'btn-batch-save'), [false, false, true, true, true], 'Many files needs no open image');
  await openFramed(h);
  assert.deepEqual(h.disabled('btn-mask-new', 'btn-mask-save', 'btn-mask-copy', 'mask-invert'), [false, false, false, false]);
  assert.deepEqual(h.disabled('btn-mask-cut', 'btn-mask-keep', 'btn-peek'), [true, true, true], 'these need a layer below');
  h.click('btn-layer-add');
  assert.deepEqual(h.disabled('btn-mask-cut', 'btn-mask-keep', 'btn-peek'), [false, false, false]);
});

test('New mask layer: a see-through layer on top, with the brush in hand', async () => {
  const h = start();
  await openFramed(h);
  h.key('c');
  h.click('btn-mask-new');
  assert.deepEqual(h.names(), ['figure', 'Mask']);
  assert.equal(h.$('mask-scope').textContent, 'The mask is what is painted on Mask.');
  assert.equal(h.$('mask-cut-hint').textContent, 'Cuts figure to the shape of what is painted on Mask.');
  assert.equal(h.state.doc.active, 2);
  assert.equal(h.state.doc.layers[1].opacity, 0.6);
  assert.equal(h.state.tool, 'brush');
  assert.equal(h.state.history.entries[h.steps()].label, 'Add mask layer');
  h.click('btn-undo');
  assert.deepEqual(h.names(), ['figure']);
});

test('the mask is what is painted on the active layer; an empty one is refused', async () => {
  const h = start();
  await withPaintedLayer(h);
  const made = await h.app.buildMask();
  assert.equal(made.name, 'figure-mask.png');
  assert.deepEqual([made.width, made.height, made.layer], [60, 40, 'paint']);
  assert.ok(Math.abs(made.painted - ((2400 - 400) / 2400) * 100) < 1e-6, 'all but the 20 x 20 hole: ' + made.painted);
  h.kajiba.answers.save = '/out/figure-mask.png';
  h.click('btn-mask-save');
  await settle();
  assert.equal(h.status(), 'Saved the mask figure-mask.png (60 × 40, 83.3% of paint is painted). Hide or remove paint before you save the picture itself');
  assert.ok(h.kajiba.get('/out/figure-mask.png'), 'written where the save dialog said');
  h.click('btn-mask-copy');
  await tick();
  await tick();
  assert.equal(h.status(), 'Copied the mask to the clipboard (60 × 40, 83.3% of paint is painted). Hide or remove paint before you save the picture itself');
  assert.equal(h.clipboard.written.length, 1);
  assert.equal(h.app.unsaved(), true, 'a mask saved is not the image saved');

  h.click('btn-layer-add');
  h.click('btn-mask-save');
  await tick();
  assert.equal(h.status(), 'Error: Nothing is painted on Layer 3, so the mask would be empty. Paint on a layer of its own what should be redone');
  h.click('btn-mask-copy');
  await tick();
  assert.equal(h.clipboard.written.length, 1, 'nothing more was copied');
});

test('Cut out and Keep only change the layer below where the active layer is painted', async () => {
  const h = start();
  await withPaintedLayer(h);
  const below = () => h.state.pix.get(1);
  const steps = h.steps();
  h.click('btn-mask-cut');
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.status(), 'Cut what paint covers out of figure');
  assert.deepEqual(pixelOf(below(), 2, 2), CLEAR, 'under the paint');
  assert.deepEqual(pixelOf(below(), 12, 12), RED, 'under the hole in the paint');
  assert.deepEqual(pixelOf(h.state.pix.get(2), 2, 2), patternAt(2, 2), 'the mask layer itself is as it was');
  h.click('btn-undo');
  h.click('btn-mask-keep');
  assert.equal(h.status(), 'Kept only what paint covers of figure');
  assert.deepEqual(pixelOf(below(), 2, 2), WHITE);
  assert.deepEqual(pixelOf(below(), 12, 12), CLEAR);
  h.click('btn-undo');

  h.click('btn-layer-add');
  const before = h.steps();
  h.click('btn-mask-cut');
  assert.equal(h.status(), 'Error: Nothing is painted on Layer 3, so there is nothing to cut with');
  assert.equal(h.steps(), before);
  h.row(2).button.click();               // the bottom layer has nothing below it
  h.$('btn-mask-cut').dispatchEvent(event('click'));
  assert.equal(h.steps(), before);
});

test('Compare shows the image without the active layer, records nothing, and ends with the next action', async () => {
  const h = start();
  await withPaintedLayer(h);
  const seen = () => {
    h.key('i');
    h.drag([[2, 2]]);
    return h.state.color;
  };
  const top = Values.rgbToHex(...patternAt(2, 2));
  assert.equal(seen(), top);
  const steps = h.steps();
  h.key('h');
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'true');
  assert.equal(h.status(), 'Showing the image without paint. Press H or Compare again to bring it back');
  assert.equal(seen(), '#ffffff', 'the layer below shows');
  assert.equal(h.state.doc.layers[1].visible, true, 'the layer is not hidden');
  assert.equal(h.steps(), steps);
  h.click('btn-peek');
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'false');
  assert.equal(seen(), top);

  h.key('h');
  h.click('btn-layer-add');              // any action ends the look
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'false');
  h.click('btn-undo');
  h.key('h');
  h.row(1).button.click();               // so does picking another layer
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'false');
  h.key('h');
  await h.app.buildImage('png');         // and what is saved is the whole image
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'false');
  assert.equal(h.key('h', {}, h.$('layer-name')).defaultPrevented, false);
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'false', 'H in a text box is a letter');
});

const Values = require('../src/values.js');

// Picks files in the Many files group the way the file dialog would.
function pickBatch(h, files) {
  h.$('batch-files').files = files;
  h.$('batch-files').dispatchEvent(event('change'));
}

test('Many files: the line says what will be done, and follows the controls', async () => {
  const h = start();
  assert.equal(h.$('batch-info').textContent, 'No files picked: save as PNG.');
  assert.equal(h.$('batch-unit').textContent, 'Value');
  pickBatch(h, [png('a.png', 100, 80), png('b.png', 50, 50)]);
  assert.equal(h.$('batch-info').textContent, '2 files: save as PNG.');
  assert.equal(h.status(), '2 files picked for Many files');
  assert.deepEqual(h.disabled('btn-batch-save', 'batch-value'), [false, true]);
  h.type('batch-mode', 'percent');
  assert.equal(h.$('batch-value').disabled, false);
  assert.equal(h.$('batch-info').textContent, '2 files: scale to 50%, save as PNG.');
  assert.equal(h.$('batch-unit').textContent, 'Percent');
  h.type('batch-mode', 'longest');
  assert.equal(h.$('batch-value').value, '1024', 'percent became pixels: the box starts from a value that fits');
  assert.equal(h.$('batch-unit').textContent, 'Pixels');
  h.type('batch-value', 256, 'input');
  assert.equal(h.$('batch-info').textContent, '2 files: longest side 256 px, save as PNG.');
  h.type('batch-mode', 'width');
  assert.equal(h.$('batch-value').value, '256', 'pixels stay pixels');
  assert.equal(h.$('batch-info').textContent, '2 files: width 256 px, save as PNG.');
  h.type('batch-value', 0, 'input');
  assert.equal(h.$('batch-info').textContent, '2 files: not scaled (the value must be above 0), save as PNG.');
  h.type('batch-mode', 'longest');
  h.type('batch-value', 256, 'input');
  h.type('export-format', 'webp');
  assert.equal(h.$('batch-info').textContent, '2 files: longest side 256 px, save as WebP.');

  await h.open(100, 80);
  assert.equal(h.$('batch-crop').disabled, true, 'no crop rectangle yet');
  h.type('crop-w', 40);
  assert.equal(h.$('batch-crop').disabled, false);
  h.$('batch-crop').click();
  assert.equal(h.$('batch-info').textContent, '2 files: crop to 40 × 80 at 0, 0, longest side 256 px, save as WebP.');
  h.key('Escape');
  assert.equal(h.$('batch-info').textContent, '2 files: longest side 256 px, save as WebP.', 'no rectangle, no crop');
  assert.equal(h.$('batch-crop').checked, false, 'the tick goes with the rectangle');
  h.type('crop-w', 30);
  assert.equal(h.$('batch-info').textContent, '2 files: longest side 256 px, save as WebP.', 'a new rectangle does not turn cropping on by itself');
});

test('Many files: every file gets the same treatment, a size of its own and a name that is free', async () => {
  const h = start();
  const files = [png('one.png', 100, 80), png('..\\two<x>.jpg', 50, 200), png('ONE.png', 10, 10),
    { name: 'broken.png', type: 'image/png', broken: true }, { name: 'notes.txt', type: 'text/plain' }, png('huge.png', 9000, 10)];
  const seen = [];
  const { made, notes } = await h.app.buildBatch(files, { scale: { mode: 'longest', value: 40 } }, 'webp', 90, new Set(['one.webp']),
    (done, of, name) => seen.push(done + '/' + of + ' ' + name));
  assert.deepEqual(made.map((f) => [f.name, f.width, f.height, f.blob.type]),
    [['one-2.webp', 40, 32, 'image/webp'], ['twox.webp', 10, 40, 'image/webp'], ['ONE-3.webp', 40, 40, 'image/webp']]);
  assert.deepEqual(notes, ['Could not read broken.png', 'notes.txt is not an image this app can read', 'huge.png is too large (9000 × 10)']);
  assert.equal(seen.length, 6);
  assert.equal(seen[0], '1/6 one.png');

  const cropped = await h.app.buildBatch([png('a.png', 100, 80), png('small.png', 20, 20)], { crop: { x: 30, y: 30, width: 50, height: 40 } }, 'png');
  assert.deepEqual(cropped.made.map((f) => [f.name, f.width, f.height]), [['a.png', 50, 40]]);
  assert.deepEqual(cropped.notes, ['small.png (20 × 20) lies outside the crop rectangle']);
});

test('Many files: saving goes file by file and tells what went wrong', async () => {
  const h = start();
  pickBatch(h, [png('one.png', 100, 80), { name: 'broken.png', type: 'image/png', broken: true }]);
  h.type('batch-mode', 'percent');
  h.click('btn-batch-save');
  await settle();
  assert.equal(h.status(), 'Save cancelled', 'no folder, nothing saved');
  assert.equal(h.state.busy, false);
  h.kajiba.answers.folder = 'C:\\Users\\anna\\Pictures';
  h.click('btn-batch-save');
  await settle();
  assert.equal(h.status(), 'Error: Saved 1 of 2 files in Pictures. Could not read broken.png');
  assert.equal(h.state.busy, false);
  assert.equal(h.$('btn-batch-save').disabled, false);
  pickBatch(h, []);
  assert.equal(h.$('btn-batch-save').disabled, true);
});

// ---------- found by the reviews of stage 5 ----------

test('no action ever works on an image with a layer left out by Compare', async () => {
  const actions = {
    flatten: (h) => h.click('btn-flatten'),
    'merge down': (h) => h.click('btn-merge-down'),
    'a light and colour change': (h) => h.type('adj-brightness', 20, 'input'),
    'a brush stroke': (h) => { h.key('b'); h.drag([[5, 5], [8, 5]]); },
    'a new selection': (h) => selectRect(h, 5, 5, 20, 20),
    'rotate': (h) => h.click('btn-rotate-right'),
    'cut with the mask': (h) => h.click('btn-mask-cut'),
  };
  for (const [name, act] of Object.entries(actions)) {
    const h = start();
    await withPaintedLayer(h);
    h.key('h');
    assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'true', name);
    act(h);
    assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'false', name + ' ends the look');
  }
  const h = start();
  await withPaintedLayer(h);
  h.key('h');
  h.click('btn-flatten');
  assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.active), 2, 2), patternAt(2, 2), 'the flattened image has the top layer in it');
});

test('Compare leaves a change that is only shown alone, and marks the layer in the list', async () => {
  const h = start();
  await withPaintedLayer(h);
  h.type('adj-brightness', 20, 'input');
  const steps = h.steps();
  h.key('h');
  assert.equal(h.steps(), steps, 'nothing was applied');
  assert.equal(h.$('btn-adjust-apply').disabled, false);
  assert.equal(h.row(0).button.textContent, 'paint100%, left out while comparing');
  h.key('h');
  assert.equal(h.row(0).button.textContent, 'paint100%');
  assert.equal(h.key('h', {}, h.$('layer-blend')).defaultPrevented, true, 'H on a list compares, it does not pick an entry');
  assert.equal(h.$('btn-peek').getAttribute('aria-pressed'), 'true');
  assert.equal(h.state.doc.layers[1].blend, 'source-over');
});

test('New mask layer goes on top, whichever layer is active', async () => {
  const h = start();
  await withPaintedLayer(h);
  h.row(1).button.click();               // the bottom layer is active
  h.click('btn-mask-new');
  assert.deepEqual(h.names(), ['figure', 'paint', 'Mask']);
  assert.equal(Layers.activeLayer(h.state.doc).name, 'Mask');
  assert.equal(h.$('mask-cut-hint').textContent, 'Cuts paint to the shape of what is painted on Mask.');
  h.row(2).button.click();
  assert.equal(h.$('mask-scope').textContent, 'The mask is what is painted on figure.');
  assert.equal(h.$('mask-cut-hint').textContent, 'figure has no layer below it to cut.');
});

test('a layer that is painted all over gives no mask: most likely the wrong layer', async () => {
  const h = start();
  await openFramed(h);
  h.click('btn-mask-save');
  await tick();
  assert.equal(h.status(), 'Error: Every pixel of figure is painted, so the mask would cover everything. Is the layer you painted the mask on the active one?');
  h.click('btn-mask-copy');
  await tick();
  assert.equal(h.clipboard.written.length, 0);
});

test('Save each layer into a folder never overwrites what is there', async () => {
  const h = start();
  await openFramed(h, 'figure.png');
  h.click('btn-layer-add');
  for (const name of ['FIGURE.png', 'figure-2.png', 'notes.txt']) h.kajiba.put('/out/' + name, 'old');
  h.kajiba.answers.folder = '/out';
  h.click('btn-save-layers');
  await settle();
  // the opened picture's layer under its own name (with a number, the name is taken),
  // and the layer the app named itself with the picture's name in front
  assert.equal(h.status(), 'Saved 2 layers in out: figure-3.png, figure-Layer 2.png');
  assert.deepEqual(h.kajiba.list('/out'), ['FIGURE.png', 'figure-2.png', 'figure-3.png', 'figure-Layer 2.png', 'notes.txt']);
  assert.equal(Buffer.from(h.kajiba.get('/out/FIGURE.png')).toString(), 'old', 'what was there is as it was');
  assert.equal(h.state.busy, false);
  assert.ok(h.kajiba.calls.includes('files.chooseFolder'));

  h.kajiba.answers.folder = null;
  h.click('btn-save-layers');
  await settle();
  assert.equal(h.status(), 'Save cancelled');
  assert.equal(h.state.busy, false);

  h.kajiba.answers.folder = '/out';
  h.kajiba.failWrite = () => 'Kajiba may not write in /out';
  h.click('btn-save-layers');
  await settle();
  assert.equal(h.status(), 'Error: Could not save the layers: Kajiba may not write in /out');
  assert.equal(h.kajiba.list('/out').length, 5);
  assert.equal(h.state.busy, false);
});

test('Many files into a folder: each file under a free name, and one that cannot be written does not stop the rest', async () => {
  const h = start();
  pickBatch(h, [png('one.png', 100, 80), png('two.png', 50, 50), png('ONE.png', 10, 10)]);
  h.kajiba.put('/out/one.png', 'old');
  h.kajiba.answers.folder = '/out';
  h.kajiba.failWrite = (name) => (name === 'two.png' ? 'the disk is full' : null);
  h.click('btn-batch-save');
  await settle();
  assert.deepEqual(h.kajiba.list('/out'), ['ONE-3.png', 'one-2.png', 'one.png'].sort());
  assert.equal(h.status(), 'Error: Saved 2 of 3 files in out. Could not save two.png: the disk is full');
  assert.equal(h.state.busy, false);
  assert.equal(h.$('btn-batch-save').disabled, false);
});

// ---------- folding groups and header menus ----------

const MENU_IDS = ['menu-image', 'menu-canvas', 'menu-crop', 'menu-batch'];
const openMenus = (h) => MENU_IDS.filter((id) => h.$(id).open);

// What a browser keeps for a page between visits.
function fakeStorage(initial) {
  const items = new Map(Object.entries(initial || {}));
  return { items, getItem: (key) => (items.has(key) ? items.get(key) : null), setItem: (key, value) => { items.set(key, String(value)); } };
}

test('the page starts with the layers and light and colour open, and the rest folded', () => {
  const h = start();
  assert.equal(h.$('grp-colour').open, true);
  assert.deepEqual(['grp-selection', 'grp-xf', 'grp-balance', 'grp-curve', 'grp-background', 'grp-outline', 'grp-filters', 'grp-mask'].map((id) => h.$(id).open), new Array(8).fill(false));
  assert.deepEqual(openMenus(h), []);
});

test('the crop tool opens the Crop menu and putting it down closes it; a selection tool opens Selection', async () => {
  const h = start();
  await h.open();
  h.$('menu-image').open = true;
  h.key('c');
  assert.deepEqual(openMenus(h), ['menu-crop'], 'one menu at a time');
  h.key('b');
  assert.deepEqual(openMenus(h), []);
  h.$('menu-canvas').open = true;
  h.key('e');
  assert.deepEqual(openMenus(h), ['menu-canvas'], 'a menu the tool did not open stays');
  h.key('m');
  assert.equal(h.$('grp-selection').open, true);
  h.key('l');
  assert.equal(h.$('grp-selection').open, true, 'from one selection tool to the other it stays');
  h.key('b');
  assert.equal(h.$('grp-selection').open, false, 'the tool opened it, so putting the tool down folds it');
  h.$('grp-selection').open = true;
  h.key('m');
  h.key('b');
  assert.equal(h.$('grp-selection').open, true, 'a group the user opened is left alone');
});

test('Escape closes a menu when no image is open', () => {
  const h = start();
  h.$('menu-batch').open = true;
  const ev = h.key('Escape');
  assert.deepEqual(openMenus(h), []);
  assert.equal(ev.defaultPrevented, true);
});

test('Escape closes an open menu only when it has nothing else to do', async () => {
  const h = start();
  await h.open();
  h.key('c');
  h.drag([[10, 10], [40, 40]]);
  assert.ok(h.state.crop);
  h.key('Escape');
  assert.equal(h.state.crop, null, 'first the crop rectangle');
  assert.deepEqual(openMenus(h), ['menu-crop']);
  h.key('Escape');
  assert.deepEqual(openMenus(h), []);
});

test('which groups are open is remembered, and a browser that keeps nothing does no harm', () => {
  const storage = fakeStorage({ 'image-editor-groups': JSON.stringify({ 'grp-filters': true, 'grp-colour': false, 'grp-mask': 'yes' }) });
  const h = start((dom) => { dom.window.localStorage = storage; });
  assert.equal(h.$('grp-filters').open, true);
  assert.equal(h.$('grp-colour').open, false);
  assert.equal(h.$('grp-mask').open, false, 'a value that is no yes or no is ignored');
  h.$('grp-mask').open = true;
  h.$('grp-mask').dispatchEvent(h.event('toggle'));
  const saved = JSON.parse(storage.items.get('image-editor-groups'));
  assert.equal(saved['grp-mask'], true);
  assert.equal(saved['grp-filters'], true);

  const broken = start((dom) => { dom.window.localStorage = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } }; });
  assert.equal(broken.$('grp-colour').open, true);
  broken.$('grp-colour').dispatchEvent(broken.event('toggle'));
});

test('F1 opens the help: with no image, with one, and from a box that is typed in', async () => {
  const h = start();
  let opened = 0;
  h.$('btn-help').addEventListener('click', () => { opened++; });
  assert.equal(h.key('F1').defaultPrevented, true, 'the browser\'s own help stays shut');
  assert.equal(opened, 1, 'with no image');
  await h.open();
  const steps = h.steps();
  h.key('F1');
  assert.equal(opened, 2, 'with an image');
  h.key('F1', {}, h.$('brush-size'));
  assert.equal(opened, 3, 'from a box');
  assert.equal(h.steps(), steps, 'it changes nothing in the image');
  assert.equal(h.key('b').defaultPrevented, false, 'other keys go on as before');
  assert.equal(opened, 3);
});

test('Space on a group heading folds it, it does not move the view', async () => {
  const h = start();
  await h.open();
  const ev = h.event('keydown', { key: ' ', code: 'Space' });
  ev.target = h.document.createElement('summary');
  h.window.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, false);
});

// ---------- found by the review of 2026-11-22 ----------

test('Delete and Backspace on a focused slider, checkbox or button leave the selection alone', async () => {
  const h = start();
  await h.open(100, 80);
  selectRect(h, 10, 20, 60, 70);
  const steps = h.steps();
  for (const id of ['fx-blur', 'mat-clean', 'btn-layer-add']) {
    for (const key of ['Delete', 'Backspace']) {
      h.key(key, {}, h.$(id));
      assert.equal(h.steps(), steps, key + ' on ' + id);
    }
  }
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 40), patternAt(30, 40));
  h.key('Backspace');
  assert.equal(h.steps(), steps + 1, 'with no control in the way it clears');
});

test('Merge down is off when the layer below is hidden', async () => {
  const h = start();
  await h.open();
  h.click('btn-layer-add');
  h.row(1).box.click(); // the bottom layer
  assert.deepEqual(h.names(), ['pic', 'Layer 2']);
  assert.equal(h.state.doc.active, h.state.doc.layers[1].id, 'the top layer is still the active one');
  assert.equal(h.$('btn-merge-down').disabled, true);
  const steps = h.steps();
  h.$('btn-merge-down').dispatchEvent(event('click')); // even past the disabled button
  assert.equal(h.steps(), steps);
  assert.deepEqual(h.names(), ['pic', 'Layer 2']);
  h.row(1).box.click();
  assert.equal(h.$('btn-merge-down').disabled, false);
});

test('back on an earlier image, background removal takes its colour from that image again', async () => {
  const h = start();
  const BLUE = [20, 40, 200, 255];
  await openFramed(h, 'a.png');
  h.click('btn-mat-edge');
  h.click('btn-mat-apply');
  await h.app.addImages([{ name: 'b.png', type: 'image/png', width: 60, height: 40, at: (x, y) => (framed(x, y) === WHITE ? BLUE : RED) }], false);
  h.click('btn-mat-edge');
  assert.match(h.$('mat-info').textContent, /^Removes #1428c8/);
  h.click('btn-undo'); // the background removal shown on b
  h.click('btn-undo'); // opening b
  assert.equal(h.state.name, 'a');
  assert.equal(h.$('mat-info').textContent, 'The colour to remove is taken from the border of the layer.');
});

test('a cancelled export or save does not count as saved', async () => {
  const h = start();
  await h.open();
  h.drag([[10, 10], [20, 10]]);
  h.key('E', { ctrlKey: true, shiftKey: true });
  await settle();
  assert.equal(h.status(), 'Export cancelled');
  assert.equal(h.app.unsaved(), true);
  h.key('s', { ctrlKey: true });
  await settle();
  assert.equal(h.status(), 'Save cancelled');
  assert.deepEqual(h.project.asked, [{ title: 'Save to which project?' }]);
  assert.equal(h.app.unsaved(), true);
  assert.equal(h.state.busy, false);
  h.kajiba.answers.save = 'C:\\Users\\anna\\Pictures\\pic-edit.png';
  h.key('E', { ctrlKey: true, shiftKey: true });
  await settle();
  assert.match(h.status(), /^Exported pic-edit\.png \(100 × 80, /);
  assert.ok(h.kajiba.get('C:\\Users\\anna\\Pictures\\pic-edit.png'));
  assert.equal(h.app.unsaved(), false);
});

test('a format the browser cannot write is an error, not a file of another kind', async () => {
  const h = start();
  await h.open();
  h.type('export-format', 'webp');
  h.blobs.type = 'image/png';
  h.kajiba.answers.save = '/out/pic-edit.webp';
  h.key('E', { ctrlKey: true, shiftKey: true });
  await settle();
  assert.equal(h.status(), 'Error: Could not export: This browser cannot write WebP images');
  assert.equal(h.kajiba.get('/out/pic-edit.webp'), null, 'nothing written');
  assert.equal(h.app.unsaved(), false, 'nothing was changed after opening');
});

test('Ctrl+V with a picture on the clipboard adds it as a layer; text is left alone', async () => {
  const h = start();
  await h.open(100, 80);
  const ev = event('paste', { clipboardData: { files: [png('clip.png', 20, 20)] } });
  h.window.dispatchEvent(ev);
  await settle();
  assert.equal(ev.defaultPrevented, true);
  assert.deepEqual(h.names(), ['pic', 'Pasted image']);
  const text = event('paste', { clipboardData: { files: [] } });
  h.window.dispatchEvent(text);
  await settle();
  assert.equal(text.defaultPrevented, false);
  assert.deepEqual(h.names(), ['pic', 'Pasted image']);
});

test('undo steps that fall off give their pixels back', async () => {
  const h = start();
  await h.open(10, 10);
  const opened = h.state.snaps.get(1);
  for (let i = 0; i < 101; i++) h.drag([[1, 1], [2, 1]]);
  assert.equal(opened.canvas.width, 0, 'the snapshot of the opened image is let go');
  assert.notEqual(h.state.snaps.get(1).canvas.width, 0, 'the one in use is not');
});

test('Save each layer writes nothing when every free name is taken', async () => {
  const h = start();
  await openFramed(h, 'figure.png');
  h.kajiba.put('/out/figure.png', 'old');
  for (let n = 2; n < 10000; n++) h.kajiba.put('/out/figure-' + n + '.png', 'old');
  h.kajiba.answers.folder = '/out';
  h.click('btn-save-layers');
  await settle();
  assert.equal(h.kajiba.list('/out').length, 9999, 'nothing written');
  assert.match(h.status(), /^Error: Could not save the layers: Every name from figure\.png to figure-9999\.png is taken/);
  assert.equal(h.state.busy, false);
});

// ---------- stage 2: shortcuts from the table, filters on their own thread ----------

const near = (a, b) => Math.abs(a - b) < 1e-9;

test('Alt and the wheel make the brush larger and smaller by the step of [ and ]; the wheel alone zooms', async () => {
  const h = start();
  await h.open(100, 80);
  const zoom = h.state.view.zoom;
  const up = h.pointer('wheel', 50, 40, { deltaY: -100, altKey: true });
  assert.equal(h.$('brush-size').value, '29', '24 times 1.2');
  assert.equal(up.defaultPrevented, true);
  assert.equal(h.state.view.zoom, zoom, 'Alt+wheel does not zoom');
  h.pointer('wheel', 50, 40, { deltaY: 100, altKey: true });
  assert.equal(h.$('brush-size').value, '24', '29 over 1.2');
  h.key('[');
  assert.equal(h.$('brush-size').value, '20', '[ takes the same step');
  h.key(']');
  assert.equal(h.$('brush-size').value, '24');
  h.pointer('wheel', 50, 40, { deltaY: -100 });
  assert.ok(near(h.state.view.zoom, zoom * 1.15), 'the wheel alone zooms');
  assert.equal(h.$('brush-size').value, '24', 'and leaves the brush alone');
  h.pointer('wheel', 50, 40, { deltaY: 100, ctrlKey: true });
  assert.ok(near(h.state.view.zoom, zoom), 'Ctrl+wheel (a pinch) zooms too');
  const was = h.state.view.zoom;
  const both = h.pointer('wheel', 50, 40, { deltaY: -100, ctrlKey: true, altKey: true });
  assert.deepEqual([h.state.view.zoom, h.$('brush-size').value], [was, '24'], 'Ctrl+Alt+wheel is nothing');
  assert.equal(both.defaultPrevented, true, 'and does not zoom the page either');
  h.$('brush-size').value = 1;
  h.pointer('wheel', 50, 40, { deltaY: 100, altKey: true });
  assert.equal(h.$('brush-size').value, '1', 'the brush is never smaller than 1');
});

test('the curve\'s channel list names its channels, and marks one whose curve is changed', async () => {
  const h = start();
  // The stand-in builds no <option>s from index.html: the list gets the four the page has.
  for (const value of ['rgb', 'r', 'g', 'b']) {
    const option = h.document.createElement('option');
    option.value = value;
    h.$('curve-channel').appendChild(option);
  }
  await h.open(40, 30);
  const names = () => h.$('curve-channel').options.map((o) => o.textContent);
  assert.deepEqual(names(), ['All', 'Red', 'Green', 'Blue']);
  h.type('curve-channel', 'r');
  h.$('curve').focus();
  h.key('ArrowUp', {}, h.$('curve'));
  assert.deepEqual(names(), ['All', 'Red (changed)', 'Green', 'Blue']);
});

test('the wheel without an image does nothing', () => {
  const h = start();
  const ev = h.pointer('wheel', 5, 5, { deltaY: -100, altKey: true });
  assert.equal(h.$('brush-size').value, '24');
  assert.equal(ev.defaultPrevented, false);
});

test('the keys of the table do what they say, and only with their own modifiers', async () => {
  const h = start();
  await h.open(100, 80);
  for (const [key, tool] of [['b', 'brush'], ['e', 'eraser'], ['i', 'pipette'], ['v', 'move'], ['m', 'select'], ['l', 'lasso'], ['c', 'crop'], ['B', 'brush']]) {
    h.key(key);
    assert.equal(h.state.tool, tool, key);
  }
  h.key('e', { altKey: true });
  assert.equal(h.state.tool, 'brush', 'Alt+E is no tool');
  h.key('e', { ctrlKey: true });
  assert.equal(h.state.tool, 'brush', 'Ctrl+E is no tool');
  const zoom = h.state.view.zoom;
  h.key('=');
  assert.ok(near(h.state.view.zoom, zoom * 1.25), '= zooms in like +');
  h.key('-');
  assert.ok(near(h.state.view.zoom, zoom));
  h.drag([[1, 1], [5, 5]]);
  const steps = h.steps();
  h.key('Z', { ctrlKey: true, shiftKey: true });
  assert.equal(h.steps(), steps, 'nothing to redo');
  h.key('z', { ctrlKey: true });
  assert.equal(h.steps(), steps - 1, 'Ctrl+Z undoes');
  h.key('Z', { ctrlKey: true, shiftKey: true });
  assert.equal(h.steps(), steps, 'Ctrl+Shift+Z redoes');
  h.key('z', { ctrlKey: true });
  h.key('y', { ctrlKey: true });
  assert.equal(h.steps(), steps, 'Ctrl+Y redoes');
  // In a box that takes typing, undo and redo are the box's own.
  h.key('z', { ctrlKey: true });
  for (const box of ['layer-name', 'brush-size']) {
    for (const [key, mods] of [['z', { ctrlKey: true }], ['y', { ctrlKey: true }], ['Z', { ctrlKey: true, shiftKey: true }]]) {
      const ev = h.key(key, mods, h.$(box));
      assert.deepEqual([ev.defaultPrevented, h.steps()], [false, steps - 1], box + ': ' + key);
    }
  }
});

// A layer as RGBA bytes, and the colour at one point of such bytes.
const bytesOf = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
const at = (data, width, x, y) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));

test('the filters are worked out on their own thread, and a newer setting throws away the run under way', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.workers.hold = true;
  h.type('fx-blur', 4, 'input');
  assert.equal(h.workers.started, 1);
  assert.equal(h.app.working(), true);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), patternAt(17, 12), 'the layer is as it was until the run is done');
  assert.equal(h.status(), 'The filters are shown on pic. Enter or Apply keeps them, Escape or Reset drops them');
  h.type('fx-blur', 8, 'input');
  assert.deepEqual([h.workers.started, h.workers.stopped], [2, 1], 'the run for 4 was stopped and one for 8 started');
  h.workers.release();
  h.flush();
  assert.equal(h.app.working(), false);
  const want = Filters.apply(source, 40, 30, { blur: 8 });
  for (const [x, y] of [[0, 0], [5, 1], [17, 12], [39, 29]]) assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), at(want, 40, x, y), x + ', ' + y);
  h.type('fx-blur', 8, 'input');
  assert.equal(h.workers.started, 2, 'the same setting again starts nothing');
  h.click('btn-fx-apply');
  assert.equal(h.state.history.entries[h.steps()].label, 'Filters');
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 17, 12), at(want, 40, 17, 12));
  assert.equal(h.workers.stopped, 2, 'applied: the worker and its copy of the layer are let go');
});

// Light and colour and Filters are shown together, worked out from the layer as it was each time (John, 2026-12-14: a slider in the one
// group set those in the other back to zero while what they had done stayed, so it could not be set back by hand).

const lookOf = (source, width, height, colour, filter) => Filters.apply(Adjust.apply(source, colour), width, height, filter);
const samePixels = (h, want, why) => assert.ok(Buffer.from(bytesOf(h.state.pix.get(1))).equals(Buffer.from(want)), why);

test('a slider in Filters leaves those in Light and colour as they are, and the other way round', async () => {
  const orders = {
    'Light and colour first': (h) => { h.type('adj-brightness', 30, 'input'); h.type('fx-scanlines', 40, 'input'); },
    'Filters first': (h) => { h.type('fx-scanlines', 40, 'input'); h.type('adj-brightness', 30, 'input'); },
  };
  for (const [name, act] of Object.entries(orders)) {
    const h = start();
    await h.open(40, 30);
    const source = bytesOf(h.state.pix.get(1));
    const steps = h.steps();
    act(h);
    assert.deepEqual([h.$('adj-brightness').value, h.$('fx-scanlines').value], ['30', '40'], name);
    assert.deepEqual([h.$('adj-brightness-out').textContent, h.$('fx-scanlines-out').textContent], ['+30', '40'], name);
    assert.equal(h.steps(), steps, name + ': nothing is applied on the way');
    assert.deepEqual(h.disabled(...ADJUST_BUTTONS, ...FX_BUTTONS), new Array(6).fill(false), name);
    assert.equal(h.status(), 'Light and colour and the filters are shown on pic. Enter or Apply keeps both, Escape drops the '
      + (name === 'Filters first' ? 'light and colour changes' : 'filters'), name);
    samePixels(h, lookOf(source, 40, 30, { brightness: 30 }, { scanlines: 40 }), name + ': both are seen, in the same order');
    // Each is set back by hand, and leaves nothing behind.
    h.type('adj-brightness', 0, 'input');
    samePixels(h, Filters.apply(source, 40, 30, { scanlines: 40 }), name + ': the filter alone');
    assert.equal(h.$('btn-adjust-apply').disabled, true, name);
    assert.equal(h.$('btn-fx-apply').disabled, false, name);
    h.type('adj-brightness', 30, 'input');
    h.type('fx-scanlines', 0, 'input');
    samePixels(h, Adjust.apply(source, { brightness: 30 }), name + ': the light alone');
    h.type('adj-brightness', 0, 'input');
    samePixels(h, source, name + ': the layer as it was');
    assert.equal(h.app.unsaved(), false, name);
    assert.equal(h.steps(), steps, name);
  }
});

test('Apply in either group, and Enter, keeps both as one undo step', async () => {
  for (const apply of [(h) => h.click('btn-adjust-apply'), (h) => h.click('btn-fx-apply'), (h) => h.key('Enter')]) {
    const h = start();
    await h.open(40, 30);
    const source = bytesOf(h.state.pix.get(1));
    h.type('adj-brightness', 30, 'input');
    h.type('fx-noise', 20, 'input');
    apply(h);
    assert.deepEqual(h.state.history.entries.map((e) => e.label), ['Open pic', 'Light and colour, filters']);
    assert.equal(h.status(), 'Applied light and colour and the filters to pic');
    samePixels(h, lookOf(source, 40, 30, { brightness: 30 }, { noise: 20 }));
    assert.deepEqual([h.$('adj-brightness').value, h.$('fx-noise').value], ['0', '0'], 'both start over');
    h.click('btn-undo');
    samePixels(h, source, 'one undo takes back both');
  }
});

test('Reset drops its own group and leaves the other shown; Redo brings it back', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  const both = lookOf(source, 40, 30, { brightness: 30 }, { scanlines: 40 });
  h.type('adj-brightness', 30, 'input');
  h.type('fx-scanlines', 40, 'input');
  h.click('btn-adjust-reset');
  assert.deepEqual([h.$('adj-brightness').value, h.$('fx-scanlines').value], ['0', '40']);
  samePixels(h, Filters.apply(source, 40, 30, { scanlines: 40 }));
  assert.equal(h.$('btn-redo').disabled, false);
  assert.equal(h.$('btn-redo').title, 'Redo: bring the light and colour changes back (Ctrl+Y or Ctrl+Shift+Z)');
  h.click('btn-redo');
  assert.deepEqual([h.$('adj-brightness').value, h.$('fx-scanlines').value], ['30', '40']);
  samePixels(h, both);
  h.click('btn-fx-reset');
  assert.deepEqual([h.$('adj-brightness').value, h.$('fx-scanlines').value], ['30', '0']);
  samePixels(h, Adjust.apply(source, { brightness: 30 }));
});

test('Escape and undo drop the group changed last, then the other, and Redo brings them back one by one', async () => {
  for (const drop of [(h) => h.key('Escape'), (h) => h.key('z', { ctrlKey: true })]) {
    const h = start();
    await h.open(40, 30);
    const values = () => [h.$('adj-brightness').value, h.$('fx-scanlines').value];
    h.type('adj-brightness', 30, 'input');
    h.type('fx-scanlines', 40, 'input');
    assert.equal(h.$('btn-undo').title, 'Undo: drop the filters (Ctrl+Z)');
    drop(h);
    assert.deepEqual(values(), ['30', '0']);
    assert.equal(h.$('btn-undo').title, 'Undo: drop the light and colour changes (Ctrl+Z)');
    drop(h);
    assert.deepEqual(values(), ['0', '0']);
    assert.equal(h.app.unsaved(), false);
    h.key('y', { ctrlKey: true });
    assert.deepEqual(values(), ['30', '0']);
    h.key('y', { ctrlKey: true });
    assert.deepEqual(values(), ['30', '40']);
    assert.equal(h.$('btn-redo').disabled, true, 'nothing more to bring back');
    // A new change instead of the second Redo: what was dropped is gone, as a step not redone is.
    drop(h);
    h.type('adj-brightness', 10, 'input');
    assert.equal(h.$('btn-redo').disabled, true);
    h.key('y', { ctrlKey: true });
    assert.deepEqual(values(), ['10', '0']);
    assert.equal(h.steps(), 0);
  }
});

test('Compare in either group shows the layer without both', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.type('adj-brightness', 30, 'input');
  h.type('fx-scanlines', 40, 'input');
  h.click('btn-fx-compare');
  samePixels(h, source);
  assert.deepEqual([h.$('adjust-scope').textContent, h.$('fx-scope').textContent], ['Showing as it was: pic', 'Showing as it was: pic']);
  h.click('btn-adjust-compare');
  samePixels(h, lookOf(source, 40, 30, { brightness: 30 }, { scanlines: 40 }));
});

test('light changed while a filter is worked out: the run under way is thrown away, and the newest of both is drawn', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.workers.hold = true;
  h.type('fx-blur', 4, 'input');
  h.type('adj-brightness', 30, 'input');
  assert.deepEqual([h.workers.started, h.workers.stopped], [2, 1]);
  h.workers.release();
  h.flush();
  samePixels(h, lookOf(source, 40, 30, { brightness: 30 }, { blur: 4 }));
  // The filter off again: the light alone is worked out in the page, at once.
  h.type('fx-blur', 0, 'input');
  assert.equal(h.app.working(), false);
  samePixels(h, Adjust.apply(source, { brightness: 30 }));
});

test('a filter turned off while it is worked out, with light shown: its late answer is not drawn', async () => {
  for (const off of [(h) => h.type('fx-blur', 0, 'input'), (h) => h.click('btn-fx-reset'), (h) => h.key('Escape')]) {
    const h = start();
    await h.open(40, 30);
    const source = bytesOf(h.state.pix.get(1));
    h.type('adj-brightness', 30, 'input');
    h.workers.hold = true;
    h.type('fx-blur', 4, 'input');
    off(h);
    h.workers.release();
    h.flush();
    assert.equal(h.app.working(), false);
    assert.deepEqual([h.$('adj-brightness').value, h.$('fx-blur').value], ['30', '0']);
    samePixels(h, Adjust.apply(source, { brightness: 30 }));
    h.click('btn-adjust-apply');
    assert.equal(h.status(), 'Applied light and colour to pic');
    samePixels(h, Adjust.apply(source, { brightness: 30 }));
  }
});

test('back at a setting already worked out while a newer one is under way: the newer one\'s late answer is not drawn', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.type('fx-blur', 4, 'input');
  h.workers.hold = true;
  h.type('fx-blur', 8, 'input');
  h.type('fx-blur', 4, 'input');
  h.workers.release();
  h.flush();
  assert.equal(h.app.working(), false);
  samePixels(h, Filters.apply(source, 40, 30, { blur: 4 }));
});

test('what was dropped does not come back once the other group is applied', async () => {
  const h = start();
  await h.open(40, 30);
  h.type('adj-brightness', 30, 'input');
  h.type('fx-scanlines', 40, 'input');
  h.click('btn-adjust-reset');
  h.click('btn-fx-apply');
  assert.deepEqual(h.state.history.entries.map((e) => e.label), ['Open pic', 'Filters']);
  assert.equal(h.$('btn-redo').disabled, true);
  h.key('y', { ctrlKey: true });
  assert.equal(h.$('adj-brightness').value, '0');
});

test('with a selection, both groups change only what is selected', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  selectRect(h, 0, 0, 20, 30);
  h.type('adj-brightness', 30, 'input');
  h.type('fx-scanlines', 40, 'input');
  const want = lookOf(source, 40, 30, { brightness: 30 }, { scanlines: 40 });
  assert.deepEqual(pixelOf(h.state.pix.get(1), 5, 12), at(want, 40, 5, 12));
  assert.deepEqual(pixelOf(h.state.pix.get(1), 30, 12), patternAt(30, 12));
  h.type('adj-brightness', 0, 'input');
  h.type('fx-scanlines', 0, 'input');
  samePixels(h, source);
});

test('light that would not fit in memory beside the filters is refused, and the slider goes back', async () => {
  const Work = require('../src/work.js');
  const alone = Work.bytes('look', 40, 30, { filter: { blur: 8 } });
  const h = start(null, { Work: { ...Work, LIMIT: alone } });
  await h.open(40, 30);
  h.type('fx-blur', 8, 'input');
  assert.equal(h.$('fx-blur').value, '8', 'the filter alone fits');
  h.type('adj-brightness', 30, 'input');
  assert.equal(h.$('adj-brightness').value, '0');
  assert.match(h.status(), /^Error: Not enough memory for the light and colour changes and filters at 40 × 30/);
  assert.equal(h.$('fx-blur').value, '8', 'and the filter stays');
});

test('when two runs do not fit in memory together, a newer setting waits for the run under way', async () => {
  const Work = require('../src/work.js');
  const need = Work.bytes('look', 40, 30, { filter: { blur: 8 } });
  // Room for one run of this size, not for two: a stopped worker frees its memory only later.
  const h = start(null, { Work: { ...Work, LIMIT: Math.floor(need * 1.5) } });
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.workers.hold = true;
  h.type('fx-blur', 4, 'input');
  h.type('fx-blur', 8, 'input');
  assert.deepEqual([h.workers.started, h.workers.stopped], [1, 0], 'the run for 4 goes on; no second worker');
  // The messages sent so far (the layer for the worker, then the run for 4), not those they lead to.
  for (const run of h.workers.queue.splice(0)) run();
  // That run is done, its answer dropped, and the run for 8 waits in the same worker.
  assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), patternAt(17, 12), 'the answer for 4 is not drawn');
  assert.equal(h.app.working(), true);
  assert.equal(h.workers.queue.length, 1, 'the run for 8 is asked for');
  h.workers.release();
  h.flush();
  assert.equal(h.app.working(), false);
  assert.equal(h.workers.started, 1);
  const want = Filters.apply(source, 40, 30, { blur: 8 });
  for (const [x, y] of [[0, 0], [17, 12], [39, 29]]) assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), at(want, 40, x, y), x + ', ' + y);
});

test('a run that is no longer wanted when it is done is not drawn', async () => {
  const h = start();
  await h.open(40, 30);
  h.workers.hold = true;
  h.type('fx-blur', 4, 'input');
  h.click('btn-fx-reset');
  h.workers.release();
  h.flush();
  assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), patternAt(17, 12));
  assert.equal(h.status(), 'The filters are off. Redo brings the changes back');
});

test('Apply while the run is under way waits for it, busy, and then applies the newest setting', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  const steps = h.steps();
  h.workers.hold = true;
  h.type('fx-blur', 6, 'input');
  h.click('btn-fx-apply');
  assert.equal(h.state.busy, true);
  assert.equal(h.status(), 'Working out the filters, then applying');
  assert.equal(h.steps(), steps, 'nothing applied yet');
  assert.deepEqual(h.disabled('fx-blur', 'btn-fx-apply', 'btn-fx-reset'), [true, true, true]);
  h.key('Escape');
  assert.equal(h.state.busy, true, 'Escape does not break off the wait');
  h.workers.release();
  h.flush();
  assert.equal(h.state.busy, false);
  assert.equal(h.steps(), steps + 1);
  assert.equal(h.state.history.entries[h.steps()].label, 'Filters');
  assert.equal(h.status(), 'Applied the filters to pic');
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 17, 12), at(Filters.apply(source, 40, 30, { blur: 6 }), 40, 17, 12));
  // Enter waits the same way.
  h.type('fx-noise', 30, 'input');
  h.key('Enter');
  assert.equal(h.state.busy, true);
  h.workers.release();
  h.flush();
  assert.deepEqual([h.state.busy, h.steps()], [false, steps + 2]);
});

test('Apply on the way into another action works the change out at once, in the page', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.workers.hold = true;
  h.type('fx-blur', 4, 'input');
  h.click('btn-layer-add');
  assert.equal(h.state.busy, false);
  assert.deepEqual(h.state.history.entries.slice(-2).map((e) => e.label), ['Filters', 'Add layer']);
  assert.deepEqual(pixelOf(h.state.snaps.get(1).canvas, 17, 12), at(Filters.apply(source, 40, 30, { blur: 4 }), 40, 17, 12));
  assert.equal(h.app.working(), false, 'the run under way was stopped');
  h.workers.release();
  h.flush();
  assert.equal(h.state.history.entries[h.steps()].label, 'Add layer', 'its late answer changes nothing');
});

test('the background removal runs on the same thread, and says how see-through the layer gets', async () => {
  const h = start();
  await openFramed(h);
  const source = bytesOf(h.state.pix.get(1));
  h.workers.hold = true;
  h.click('btn-mat-edge');
  assert.equal(h.app.working(), true);
  assert.equal(h.$('mat-info').textContent, 'Removes #ffffff.');
  h.workers.release();
  h.flush();
  const want = Matte.apply(source, 60, 40, { ...Matte.defaults(), key: { r: 255, g: 255, b: 255 } });
  // A canvas keeps no colour for a fully transparent pixel.
  const onCanvas = (p) => (p[3] === 0 ? CLEAR : p);
  for (const [x, y] of [[2, 2], [12, 10], [30, 20]]) assert.deepEqual(pixelOf(h.state.pix.get(1), x, y), onCanvas(at(want, 60, x, y)), x + ', ' + y);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 2, 2), CLEAR, 'the background is gone');
  const c = Matte.count(want);
  assert.equal(h.$('mat-info').textContent, 'Removes #ffffff. ' + Math.round(((c.clear + c.soft) / 2400) * 100) + '% of the layer is then see-through.');
});

test('without a worker the filters are worked out in the page, with the same result', async () => {
  for (const setup of [(dom) => { dom.globals.Worker = undefined; }, (dom) => { dom.workers.broken = true; }]) {
    const h = start(setup);
    await h.open(40, 30);
    const source = bytesOf(h.state.pix.get(1));
    h.type('fx-blur', 4, 'input');
    assert.equal(h.app.working(), false);
    assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), at(Filters.apply(source, 40, 30, { blur: 4 }), 40, 17, 12));
    h.click('btn-fx-apply');
    assert.equal(h.status(), 'Applied the filters to pic');
  }
});

test('a worker that breaks down hands the work to the page', async () => {
  const h = start();
  await h.open(40, 30);
  const source = bytesOf(h.state.pix.get(1));
  h.workers.crash = true;
  h.type('fx-blur', 4, 'input');
  assert.equal(h.app.working(), false);
  assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), at(Filters.apply(source, 40, 30, { blur: 4 }), 40, 17, 12));
  h.type('fx-blur', 6, 'input');
  assert.equal(h.workers.started, 1, 'no new worker is tried');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 17, 12), at(Filters.apply(source, 40, 30, { blur: 6 }), 40, 17, 12));
});

test('a run that fails says so, and the wait for Apply ends', async () => {
  const h = start();
  await h.open(40, 30);
  h.workers.hold = true;
  h.type('fx-blur', 4, 'input');
  h.click('btn-fx-apply');
  h.workers.queue.shift(); // the layer never reaches the worker
  h.workers.release();
  h.flush();
  assert.equal(h.state.busy, false);
  assert.equal(h.status(), 'Error: Could not work out the filters: the layer was not handed over');
  assert.equal(h.state.history.entries[h.steps()].label, 'Open pic', 'nothing was applied');
});

test('a filter that would need more memory than the limit is refused before it starts', async () => {
  const Work = require('../src/work.js');
  // 400 × 300 pixels: blur needs 120000 × 64 bytes (7.3 MB), noise 120000 × 32 (3.7 MB).
  const h = start(null, { Work: { ...Work, LIMIT: 5 * 1048576 } });
  await h.open(400, 300);
  h.type('fx-blur', 4, 'input');
  assert.equal(h.status(), 'Error: Not enough memory for the filters at 400 × 300: about 7.3 MB would be needed, and Bloom stops at 5.0 MB. Scale the picture down first (Image, Scale)');
  assert.deepEqual([h.$('fx-blur').value, h.$('fx-blur-out').textContent], ['0', '0'], 'the slider goes back');
  assert.equal(h.workers.started, 0, 'nothing was started');
  assert.equal(h.$('btn-fx-apply').disabled, true, 'nothing is shown');
  h.type('fx-noise', 20, 'input');
  assert.equal(h.status(), 'The filters are shown on pic. Enter or Apply keeps them, Escape or Reset drops them');
  h.type('fx-pixel', 4, 'input');
  assert.match(h.status(), /^Error: Not enough memory for the filters at 400 × 300: about 5\.5 MB/);
  assert.deepEqual([h.$('fx-noise').value, h.$('fx-pixel').value], ['20', '1'], 'what was allowed stays');
});

test('the background removal is refused the same way', async () => {
  const Work = require('../src/work.js');
  // 60 × 40 pixels from the border inwards with a soft edge: 2400 × (16 + 15) = 74400 bytes.
  const h = start(null, { Work: { ...Work, LIMIT: 70000 } });
  await openFramed(h);
  h.click('btn-mat-edge');
  assert.equal(h.status(), 'Error: Not enough memory for the background removal at 60 × 40: about 0.1 MB would be needed, and Bloom stops at 0.1 MB. Scale the picture down first (Image, Scale)');
  assert.equal(h.$('btn-mat-apply').disabled, true);
  h.type('mat-softness', 0, 'input');
  assert.equal(h.status(), 'The background is removed on figure. Enter or Apply keeps it, Escape or Reset drops it', 'without a soft edge it fits: 2400 × 26 = 62400');
});

'use strict';
// Files and projects in src/app.js, against the stand-in browser and the
// stand-in Kajiba of fake-dom.js (window.kajiba with a disk in memory, and the
// project box of shared/project-ui.js): Open file, a dropped file, Save
// project, Save project as, Open project, Export, and Save each layer and Save
// mask into a project. The real dialogs and the real disk are tried in
// tests/bloom-files.e2e.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot, event, patternAt, encodePicture, decodePicture } = require('./fake-dom.js');

const tick = () => new Promise((r) => setImmediate(r));
const settle = async (turns = 20) => { for (let i = 0; i < turns; i++) await tick(); };

function start(setup) {
  const b = boot(setup);
  const h = {
    ...b,
    state: b.app.state,
    status: () => b.$('status').textContent,
    steps: () => b.app.state.history.index,
    names: () => b.app.state.doc.layers.map((l) => l.name),
    click: async (id) => {
      b.$(id).click();
      b.flush();
      await settle();
    },
    key: async (key, props) => {
      const ev = event('keydown', { key, code: key, ...(props || {}) });
      b.window.dispatchEvent(ev);
      await settle();
      return ev;
    },
    type(id, value, kind) {
      b.$(id).value = value;
      b.$(id).dispatchEvent(event(kind || 'change'));
      b.flush();
    },
    row: (i) => b.$('layer-list').children[i].children,
  };
  return h;
}

const RED = [200, 30, 30, 255];
const BLUE = [20, 40, 200, 255];
const flat = (colour) => () => colour;
const pixelOf = (canvas, x, y) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data);
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const DIR = '/projects/Ada/image';
const text = (h, where) => Buffer.from(h.kajiba.get(where)).toString();

// A picture from Forge on the disk, opened with Open file, and a second layer on it:
// eyes, half see-through, Multiply, hidden; the bottom layer active.
async function twoLayers(h) {
  h.kajiba.put('/forge/00042-1874.png', encodePicture(60, 40, patternAt));
  h.kajiba.put('/forge/eyes.png', encodePicture(60, 40, flat(RED)));
  h.kajiba.answers.open = ['/forge/00042-1874.png', '/forge/eyes.png'];
  await h.click('btn-file-open');
  h.type('layer-opacity', 50);
  h.type('layer-blend', 'multiply');
  h.row(0)[0].click(); // hides eyes, the top row
  h.row(1)[1].click(); // makes the picture the active layer
  h.flush();
}

test('Open file: pictures from Kajiba\'s dialog, the first as the picture and the rest as layers, each path kept', async () => {
  const h = start();
  await twoLayers(h);
  assert.deepEqual(h.kajiba.calls.filter((c) => c === 'files.open'), ['files.open']);
  assert.deepEqual(h.names(), ['00042-1874', 'eyes']);
  assert.equal(h.state.name, '00042-1874');
  assert.equal(h.state.source, '/forge/00042-1874.png');
  assert.deepEqual(pixelOf(h.state.pix.get(1), 7, 9), Array.from(patternAt(7, 9)));
  assert.deepEqual(pixelOf(h.state.pix.get(2), 7, 9), RED);
  assert.equal(h.status(), 'Active layer: 00042-1874');

  const steps = h.steps();
  h.kajiba.answers.open = null; // Cancel
  await h.key('o', { ctrlKey: true });
  assert.equal(h.kajiba.calls.filter((c) => c === 'files.open').length, 2, 'Ctrl+O opens the dialog');
  assert.equal(h.steps(), steps, 'a cancelled dialog changes nothing');

  h.kajiba.put('/forge/notes.txt', 'hello');
  h.kajiba.answers.open = ['/forge/notes.txt'];
  h.$('menu-file').open = true;
  await h.click('btn-file-open');
  assert.equal(h.$('menu-file').open, false, 'the menu closes');
  assert.equal(h.status(), 'Error: That is not an image this app can read');
  assert.equal(h.steps(), steps);

  // A video or a sound names the editor for it.
  h.kajiba.put('/forge/clip.mp4', 'frames');
  h.kajiba.answers.open = ['/forge/clip.mp4'];
  await h.key('o', { ctrlKey: true });
  assert.equal(h.status(), 'Error: Could not open clip.mp4: it is a video: open it in Cut');
  assert.equal(h.steps(), steps);
});

test('a dropped picture keeps the path Kajiba gives it; undo takes the path back with the picture', async () => {
  const h = start();
  const file = new h.globals.File([encodePicture(30, 20, flat(BLUE))], 'drop.png', { type: 'image/png' });
  file.path = 'C:\\Pictures\\drop.png';
  h.window.dispatchEvent(event('drop', { dataTransfer: { files: [file] } }));
  await settle();
  assert.equal(h.status(), 'Opened drop.png, 30 × 20');
  assert.equal(h.state.source, 'C:\\Pictures\\drop.png');
  assert.ok(h.kajiba.calls.includes('files.dropped'));
  const pasted = new h.globals.File([encodePicture(30, 20, flat(RED))], 'b.png', { type: 'image/png' }); // no path, as from a browser
  h.window.dispatchEvent(event('drop', { dataTransfer: { files: [pasted] } }));
  await settle();
  assert.deepEqual(h.names(), ['drop', 'b'], 'dropped on an open picture: a layer');
  assert.equal(h.state.source, 'C:\\Pictures\\drop.png', 'the picture\'s source is the first one\'s');
  h.kajiba.put('/forge/x.png', encodePicture(5, 5, flat(RED)));
  h.kajiba.answers.open = ['/forge/x.png'];
  await h.click('btn-file-open');
  assert.equal(h.state.source, '/forge/x.png');
  await h.click('btn-undo');
  assert.deepEqual(h.names(), ['drop', 'b']);
  assert.equal(h.state.source, 'C:\\Pictures\\drop.png');
});

test('Save project: each layer a PNG in image/layers, and project.json with the settings and every file\'s fingerprint', async () => {
  const h = start();
  await twoLayers(h);
  assert.equal(h.$('project-name').textContent, 'No project');
  h.project.choices = ['Ada'];
  await h.key('s', { ctrlKey: true });
  assert.deepEqual(h.project.asked, [{ title: 'Save to which project?' }]);
  assert.deepEqual(h.confirms.asked, [], 'a project with no picture in it is not asked about');
  assert.equal(h.status(), 'Saved the project Ada: 2 layers, 60 × 40');
  assert.equal(h.project.current, 'Ada', 'the project is the page\'s now');
  assert.equal(h.$('project-name').textContent, 'Ada');
  assert.equal(h.$('project-info').textContent, 'Save project and Export write into Ada.');
  assert.equal(h.app.unsaved(), false);
  assert.equal(h.state.busy, false);

  assert.deepEqual(h.kajiba.list(DIR + '/layers'), ['00042-1874.png', 'eyes.png'], 'the opened picture\'s layer under its source file\'s name');
  assert.deepEqual(h.kajiba.list(DIR), ['project.json']);
  assert.equal(h.kajiba.get('/forge/00042-1874.png').length > 0, true, 'the source is left where it is');
  const json = JSON.parse(text(h, DIR + '/project.json'));
  const bottom = h.kajiba.get(DIR + '/layers/00042-1874.png');
  const top = h.kajiba.get(DIR + '/layers/eyes.png');
  assert.deepEqual(json, {
    kind: 'kajiba-bloom', version: 1, name: '00042-1874', source: '/forge/00042-1874.png', width: 60, height: 40, active: 0,
    layers: [
      { name: '00042-1874', visible: true, opacity: 1, blend: 'source-over', file: { name: 'layers/00042-1874.png', size: bottom.length, sha256: sha(bottom) } },
      { name: 'eyes', visible: false, opacity: 0.5, blend: 'multiply', file: { name: 'layers/eyes.png', size: top.length, sha256: sha(top) } },
    ],
  });
  assert.deepEqual(Array.from(decodePicture(bottom).at(7, 9)), Array.from(patternAt(7, 9)), 'the layer\'s own pixels');
  assert.deepEqual(Array.from(decodePicture(top).at(7, 9)), RED, 'whatever its opacity or whether it shows');

  // The next Save goes to the same project without asking; a layer that is gone leaves no file.
  h.row(0)[1].click(); // eyes
  h.flush();
  await h.click('btn-layer-remove');
  h.type('layer-name', 'face');
  await h.click('btn-project-save');
  assert.equal(h.project.asked.length, 1, 'not asked again');
  assert.deepEqual(h.kajiba.list(DIR + '/layers'), ['face.png'], 'the files of layers no longer there are removed');
  assert.deepEqual(JSON.parse(text(h, DIR + '/project.json')).layers.map((l) => l.file.name), ['layers/face.png']);
});

test('Open project rebuilds the picture as it was saved, as one undo step', async () => {
  const h = start();
  await twoLayers(h);
  h.project.choices = ['Ada'];
  await h.click('btn-project-save');

  // Something else is opened over it, then the project again.
  h.kajiba.put('/forge/other.png', encodePicture(20, 10, flat(BLUE)));
  h.kajiba.answers.open = ['/forge/other.png'];
  await h.click('btn-file-open');
  assert.deepEqual(h.names(), ['other']);
  const steps = h.steps();
  h.project.choices = ['Ada'];
  await h.key('O', { ctrlKey: true, shiftKey: true });
  assert.deepEqual(h.project.asked[1], { title: 'Open which project?', allowNew: false });
  assert.equal(h.status(), 'Opened the project Ada: 2 layers, 60 × 40');
  assert.equal(h.steps(), steps + 1, 'one undo step');
  assert.equal(h.state.history.entries[h.steps()].label, 'Open project Ada');
  assert.deepEqual(h.state.doc.layers.map((l) => [l.name, l.visible, l.opacity, l.blend]),
    [['00042-1874', true, 1, 'source-over'], ['eyes', false, 0.5, 'multiply']]);
  assert.equal(h.state.doc.active, h.state.doc.layers[0].id, 'the same layer is active');
  assert.deepEqual([h.state.doc.width, h.state.doc.height], [60, 40]);
  assert.equal(h.state.name, '00042-1874');
  assert.equal(h.state.source, '/forge/00042-1874.png');
  for (const [x, y] of [[0, 0], [7, 9], [59, 39]]) {
    assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.layers[0].id), x, y), Array.from(patternAt(x, y)));
    assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.layers[1].id), x, y), RED);
  }
  assert.equal(h.app.unsaved(), false, 'it is just as saved');
  assert.equal(h.project.current, 'Ada');

  await h.click('btn-undo');
  assert.deepEqual(h.names(), ['other'], 'undo brings back what was open');
  await h.click('btn-redo');
  assert.deepEqual(h.names(), ['00042-1874', 'eyes']);
});

test('undo across Open project brings the earlier project back with the earlier picture, so Ctrl+S saves where that picture belongs', async () => {
  // Found by the UX review 2026-11-22: the project stayed the opened one, and Ctrl+S wrote the other picture into it.
  const h = start();
  h.kajiba.put('/forge/one.png', encodePicture(60, 40, patternAt));
  h.kajiba.answers.open = ['/forge/one.png'];
  await h.click('btn-file-open');
  h.project.choices = ['One'];
  await h.key('s', { ctrlKey: true });
  const oneSaved = text(h, '/projects/One/image/project.json');
  h.kajiba.put('/forge/two.png', encodePicture(30, 20, flat(BLUE)));
  h.kajiba.answers.open = ['/forge/two.png'];
  await h.click('btn-file-open');
  h.project.choices = ['Two'];
  await h.key('S', { ctrlKey: true, shiftKey: true });
  assert.equal(h.project.current, 'Two');

  // In Two, Open project One, then Ctrl+Z.
  h.project.choices = ['One'];
  await h.key('O', { ctrlKey: true, shiftKey: true });
  assert.equal(h.project.current, 'One');
  await h.key('z', { ctrlKey: true });
  assert.equal(h.state.name, 'two');
  assert.equal(h.project.current, 'Two', 'the project goes back with the picture');
  assert.equal(h.$('project-name').textContent, 'Two');
  assert.equal(h.status(), 'Undid: Open project One: back in Two');
  await h.key('s', { ctrlKey: true });
  assert.equal(h.status(), 'Saved the project Two: 1 layer, 30 × 20');
  assert.equal(text(h, '/projects/One/image/project.json'), oneSaved, 'One is untouched');

  // Redo: One again, project and all.
  await h.key('y', { ctrlKey: true });
  assert.equal(h.state.name, 'one');
  assert.equal(h.project.current, 'One');
  assert.equal(h.status(), 'Redid: Open project One: back in One');
  // An ordinary step leaves the project.
  await h.click('btn-layer-add');
  await h.key('z', { ctrlKey: true });
  assert.equal(h.status(), 'Undid: Add layer');
  assert.equal(h.project.current, 'One');
});

test('opened from the start page with a project, Bloom opens its picture at once; with none it only remembers the project', async () => {
  const first = start();
  await twoLayers(first);
  first.project.choices = ['Ada'];
  await first.click('btn-project-save');

  const h = start((dom) => {
    for (const [key, file] of first.kajiba.disk) dom.kajiba.disk.set(key, file);
    dom.project.current = 'Ada';
  });
  await settle();
  assert.equal(h.status(), 'Opened the project Ada: 2 layers, 60 × 40');
  assert.deepEqual(h.names(), ['00042-1874', 'eyes']);
  assert.equal(h.steps(), 0);
  assert.equal(h.app.unsaved(), false);

  const empty = start((dom) => { dom.project.current = 'Bea'; });
  await settle();
  assert.equal(empty.state.doc, null);
  assert.equal(empty.status(), 'Bea has no Bloom picture yet. Save project saves the picture there.', 'as Cut and Wave say it (UX review 2026-11-22)');
  assert.equal(empty.$('project-name').textContent, 'Bea');
  empty.kajiba.put('/forge/a.png', encodePicture(8, 8, flat(RED)));
  empty.kajiba.answers.open = ['/forge/a.png'];
  await empty.click('btn-file-open');
  await empty.key('s', { ctrlKey: true });
  assert.deepEqual(empty.project.asked, [], 'Save goes to the project from the start page');
  assert.deepEqual(empty.kajiba.list('/projects/Bea/image/layers'), ['a.png']);
});

test('a layer file that is missing, changed, of another size or no picture is said, and the rest opens', async () => {
  const h = start();
  await twoLayers(h);
  await h.click('btn-layer-add'); // Layer 3, above the picture
  h.project.choices = ['Ada'];
  await h.click('btn-project-save');
  const files = h.kajiba.list(DIR + '/layers');
  assert.deepEqual(files, ['00042-1874.png', 'Layer 3.png', 'eyes.png']);

  h.kajiba.disk.delete((DIR + '/layers/eyes.png').toLowerCase());
  h.kajiba.put(DIR + '/layers/00042-1874.png', encodePicture(60, 40, flat(BLUE)));
  h.kajiba.put(DIR + '/layers/Layer 3.png', 'not a picture');
  const steps = h.steps();
  await h.app.openProject('Ada', true);
  assert.equal(h.status(), 'Error: Opened the project Ada: 3 layers, 60 × 40. '
    + 'layers/00042-1874.png has changed since the project was saved; 00042-1874 shows it as it is now. '
    + 'layers/Layer 3.png has changed since the project was saved; Layer 3 shows it as it is now. '
    + 'layers/Layer 3.png is not a picture Bloom can read, so Layer 3 is empty. '
    + 'layers/eyes.png is missing, so eyes is empty');
  assert.equal(h.steps(), steps + 1);
  assert.deepEqual(h.names(), ['00042-1874', 'Layer 3', 'eyes'], 'every layer is there, in its place');
  assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.layers[0].id), 5, 5), BLUE, 'the changed file as it is now');
  assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.layers[2].id), 5, 5), [0, 0, 0, 0], 'the missing one empty');
  assert.equal(h.state.doc.layers[2].opacity, 0.5, 'with its settings');
  assert.equal(h.app.unsaved(), true, 'not as saved: leaving asks');

  h.kajiba.put(DIR + '/layers/00042-1874.png', encodePicture(10, 20, flat(RED)));
  await h.app.openProject('Ada', true);
  assert.match(h.status(), /layers\/00042-1874\.png is 10 × 20, not the picture's size; 00042-1874 has it from the top left corner/);
  assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.layers[0].id), 5, 5), RED);
  assert.deepEqual(pixelOf(h.state.pix.get(h.state.doc.layers[0].id), 15, 5), [0, 0, 0, 0]);
});

test('a project.json that is no Bloom project is refused, and the open picture stays', async () => {
  const h = start();
  await twoLayers(h);
  const steps = h.steps();
  h.kajiba.put(DIR + '/project.json', JSON.stringify({ kind: 'kajiba-wave', version: 1 }));
  h.project.choices = ['Ada'];
  await h.click('btn-project-open');
  assert.equal(h.status(), 'Error: Could not open the project Ada: It is not a Bloom project');
  assert.equal(h.steps(), steps);
  assert.deepEqual(h.names(), ['00042-1874', 'eyes']);
  assert.equal(h.project.current, null, 'the project is not taken on');
  assert.equal(h.state.busy, false);

  h.project.choices = ['Bea'];
  await h.click('btn-project-open');
  assert.equal(h.status(), 'Bea has no Bloom picture yet. Save project saves the picture there.', 'as Cut and Wave say it');
  assert.equal(h.project.current, 'Bea', 'it becomes the project Save writes to, as in Cut and Wave');
  assert.deepEqual(h.names(), ['00042-1874', 'eyes'], 'the picture stays');
  h.project.choices = [null];
  await h.click('btn-project-open');
  assert.equal(h.steps(), steps, 'Cancel opens nothing');
});

test('Save project as asks even with a project, and asks before it replaces the picture in another one', async () => {
  const h = start();
  await twoLayers(h);
  h.project.current = 'Ada';
  await h.click('btn-project-save');
  const ada = text(h, DIR + '/project.json');

  h.project.choices = ['Bea'];
  await h.key('S', { ctrlKey: true, shiftKey: true });
  assert.deepEqual(h.project.asked, [{ title: 'Save as which project?' }]);
  assert.equal(h.project.current, 'Bea');
  assert.deepEqual(h.kajiba.list('/projects/Bea/image/layers'), ['00042-1874.png', 'eyes.png']);
  assert.deepEqual(h.confirms.asked, []);

  await h.click('btn-layer-add');
  h.project.choices = ['Ada'];
  h.confirms.answer = false;
  await h.click('btn-project-save-as');
  assert.deepEqual(h.confirms.asked, ['Replace the Bloom picture in Ada?']);
  assert.equal(h.status(), 'Save cancelled');
  assert.equal(text(h, DIR + '/project.json'), ada, 'Ada is untouched');
  assert.equal(h.project.current, 'Bea');
  assert.equal(h.app.unsaved(), true);

  h.project.choices = ['Ada'];
  h.confirms.answer = true;
  await h.click('btn-project-save-as');
  assert.equal(h.project.current, 'Ada');
  assert.equal(JSON.parse(text(h, DIR + '/project.json')).layers.length, 3);

  h.project.choices = ['Ada'];
  await h.click('btn-project-save-as');
  assert.equal(h.confirms.asked.length, 2, 'the project in use is not asked about');
});

test('a save that fails is said, the work stays unsaved, and the project is not taken on', async () => {
  const h = start();
  await twoLayers(h);
  h.kajiba.failWrite = (name) => (name === 'layers/eyes.png' ? 'the disk is full' : null);
  h.project.choices = ['Ada'];
  await h.click('btn-project-save');
  assert.equal(h.status(), 'Error: Could not save the project: the disk is full');
  assert.equal(h.app.unsaved(), true);
  assert.equal(h.project.current, null);
  assert.equal(h.kajiba.get(DIR + '/project.json'), null, 'no project.json for half a project');
  assert.equal(h.state.busy, false);
});

test('Export into the project: the image folder, never over a file, no dialog', async () => {
  const h = start();
  await twoLayers(h);
  h.project.current = 'Ada';
  await h.key('E', { ctrlKey: true, shiftKey: true });
  assert.match(h.status(), /^Exported 00042-1874-edit\.png into Ada \(60 × 40, /);
  assert.equal(h.$('project-info').textContent, 'Save project and Export write into Ada.');
  await h.click('btn-file-export');
  h.type('export-format', 'webp');
  await h.click('btn-file-export');
  assert.deepEqual(h.kajiba.list(DIR), ['00042-1874-edit-2.png', '00042-1874-edit.png', '00042-1874-edit.webp']);
  assert.equal(h.kajiba.calls.includes('files.saveAs'), false, 'no dialog');
  assert.equal(h.app.unsaved(), false, 'the picture has left the app');
  // what is exported is the picture as it shows: the hidden layer is left out
  assert.deepEqual(Array.from(decodePicture(h.kajiba.get(DIR + '/00042-1874-edit.png')).at(7, 9)), Array.from(patternAt(7, 9)));
});

test('Save picture: a PNG among Create\'s pictures at once, with what is shown, no dialog, whatever Export\'s format is', async () => {
  const h = start();
  await twoLayers(h);
  h.type('export-format', 'jpeg');
  h.type('adj-brightness', 20, 'input');
  await h.key('e', { ctrlKey: true });
  assert.equal(h.status(), 'Saved /pictures/2026-12-14/00000-edit.png (60 × 40)');
  assert.equal(h.state.tool, 'brush', 'not the Eraser\'s key');
  assert.equal(h.state.history.entries[h.state.history.index].label, 'Light and colour', 'what is shown is in it, and a step');
  assert.equal(h.app.unsaved(), false, 'the picture has left the app');
  await h.click('btn-picture-save');
  assert.deepEqual(h.kajiba.list('/pictures/2026-12-14'), ['00000-edit.png', '00001-edit.png']);
  const saved = Array.from(decodePicture(h.kajiba.get('/pictures/2026-12-14/00000-edit.png')).at(7, 9));
  assert.notDeepEqual(saved, Array.from(patternAt(7, 9)), 'the light is in the file');
  assert.equal(h.kajiba.calls.includes('files.saveAs'), false, 'no dialog');
  assert.equal(h.project.current, null, 'and no project');
});

test('a picture that could not be saved is said, and the work stays unsaved', async () => {
  const h = start();
  await twoLayers(h);
  h.kajiba.failWrite = () => 'the disk is full';
  await h.click('btn-picture-save');
  assert.equal(h.status(), 'Error: Could not save the picture: the disk is full');
  assert.deepEqual([h.app.unsaved(), h.state.busy], [true, false]);
});

test('Save each layer and Save mask go into the project when there is one', async () => {
  const h = start();
  await twoLayers(h);
  h.project.current = 'Ada';
  h.kajiba.put(DIR + '/eyes.png', 'old');
  await h.click('btn-save-layers');
  assert.equal(h.status(), 'Saved 2 layers into Ada: 00042-1874.png, eyes-2.png');
  assert.deepEqual(h.kajiba.list(DIR), ['00042-1874.png', 'eyes-2.png', 'eyes.png']);
  assert.equal(text(h, DIR + '/eyes.png'), 'old');
  assert.equal(h.kajiba.calls.includes('files.chooseFolder'), false);

  h.row(0)[1].click(); // eyes, painted all over: no mask
  h.flush();
  await h.click('btn-layer-add');
  // a layer with a hole is a mask: paint it by putting pixels in
  const layer = h.state.pix.get(h.state.doc.active);
  const ctx = layer.getContext('2d');
  ctx.putImageData({ data: new Uint8ClampedArray(4 * 10 * 10).fill(255), width: 10, height: 10 }, 0, 0);
  await h.click('btn-mask-save');
  assert.match(h.status(), /^Saved the mask 00042-1874-mask\.png into Ada \(60 × 40, /);
  assert.ok(h.kajiba.get(DIR + '/00042-1874-mask.png'));
  assert.equal(h.kajiba.calls.includes('files.saveAs'), false);
});

test('while the project box is open, keys pressed in it do not reach the picture', async () => {
  const h = start();
  await twoLayers(h);
  for (const id of ['btn-project-open', 'btn-project-save-as']) {
    let answer;
    h.project.choices = [new Promise((resolve) => { answer = resolve; })];
    await h.click(id);
    assert.equal(h.state.busy, true, id + ': busy while the box is open');
    await h.key('e');
    await h.key('Enter');
    assert.equal(h.state.tool, 'brush', id + ': E did not pick the eraser');
    answer(null);
    await settle();
    assert.equal(h.state.busy, false);
  }
});

test('the File menu holds the five commands, each closes it, and the shortcuts reach them', async () => {
  const h = start();
  for (const id of ['btn-file-open', 'btn-project-open', 'btn-project-save', 'btn-project-save-as', 'btn-file-export']) assert.ok(h.$(id), id);
  h.$('menu-file').open = true;
  h.project.choices = [null];
  await h.click('btn-project-open');
  assert.equal(h.$('menu-file').open, false);
  assert.deepEqual(h.project.asked, [{ title: 'Open which project?', allowNew: false }]);
  // with no picture there is nothing to save or export, by key or button
  await h.key('s', { ctrlKey: true });
  await h.key('S', { ctrlKey: true, shiftKey: true });
  await h.key('E', { ctrlKey: true, shiftKey: true });
  assert.equal(h.project.asked.length, 1);
  assert.equal(h.kajiba.calls.includes('files.saveAs'), false);
  const ev = await h.key('O', { ctrlKey: true, shiftKey: true });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(h.project.asked.length, 2);
});

test('the Wand selects the area of like colour, Shift adds and Alt takes away; the Bucket fills one; the tool groups follow', async () => {
  const Select = require('../src/select.js');
  const h = start();
  // White on the left, black on the right with a white square shut in it.
  const WHITE = [255, 255, 255, 255];
  const BLACK = [0, 0, 0, 255];
  const at = (x, y) => (x < 20 ? WHITE : x >= 28 && x < 32 && y >= 8 && y < 12 ? WHITE : BLACK);
  h.kajiba.put('/forge/two.png', encodePicture(40, 20, at));
  h.kajiba.answers.open = ['/forge/two.png'];
  await h.click('btn-file-open');
  const pointer = (x, y, extra) => {
    const v = h.state.view;
    for (const type of ['pointerdown', 'pointerup']) {
      h.$('view').dispatchEvent(event(type, { button: 0, pointerId: 1, clientX: v.x + x * v.zoom, clientY: v.y + y * v.zoom, ...(extra || {}) }));
    }
    h.flush();
  };
  const selected = (x, y) => !!h.state.sel && Select.contains(h.state.sel.rings, x + 0.5, y + 0.5);

  await h.key('w');
  assert.equal(h.state.tool, 'wand');
  assert.equal(h.$('tool-group-select').textContent, 'Wand', 'the group button shows the tool last picked');
  assert.deepEqual([h.$('fill-options').hidden, h.$('brush-options').hidden], [false, true], 'the toolbar shows the Wand\'s settings');

  pointer(2, 2);
  assert.equal(h.status(), 'Selected 20 × 20. The brush, the eraser and light and colour now stay inside it', 'as the rectangle says it');
  assert.deepEqual([selected(0, 0), selected(19, 19), selected(20, 5), selected(30, 10)], [true, true, false, false]);
  pointer(30, 10, { shiftKey: true });
  assert.match(h.status(), /^Added to the selection/);
  assert.deepEqual([selected(30, 10), selected(25, 10), selected(5, 5)], [true, false, true], 'the shut-in square added, the black between not');
  pointer(30, 10, { altKey: true });
  assert.deepEqual([selected(30, 10), selected(5, 5)], [false, true], 'Alt takes it away again');
  h.$('fill-contiguous').click();
  pointer(2, 2);
  assert.deepEqual([selected(30, 10), selected(25, 10)], [true, false], 'not contiguous: the white anywhere');

  // The Bucket fills the black with the brush colour; the white is left.
  await h.key('d', { ctrlKey: true });
  h.$('fill-contiguous').click(); // contiguous again
  h.type('color-hex', '#ff0000');
  await h.key('g');
  assert.equal(h.$('tool-group-paint').textContent, 'Bucket');
  const steps = h.steps();
  pointer(25, 5);
  const layer = h.state.pix.get(h.state.doc.active);
  assert.deepEqual(pixelOf(layer, 25, 5), [255, 0, 0, 255]);
  assert.deepEqual(pixelOf(layer, 5, 5), WHITE, 'the white is not filled');
  assert.deepEqual(pixelOf(layer, 30, 10), WHITE, 'nor the white shut in the black');
  assert.equal(h.steps(), steps + 1, 'one undo step');

  // The group buttons take up the tool last picked.
  await h.click('tool-group-select');
  assert.equal(h.state.tool, 'wand');
  await h.click('tool-group-paint');
  assert.equal(h.state.tool, 'bucket');
  await h.key('b');
  assert.deepEqual([h.state.tool, h.$('tool-group-paint').textContent, h.$('brush-options').hidden], ['brush', 'Brush', false]);
});

test('Edit > Invert and Fill (with the brush colour) change the active layer as one step each; Keep the shape keeps the see-through', async () => {
  // A picture whose left half is see-through: the keep-the-shape case.
  const h = start();
  const half = (x) => (x < 30 ? [0, 0, 0, 0] : [20, 40, 200, 255]);
  h.kajiba.put('/forge/half.png', encodePicture(60, 40, (x) => half(x)));
  h.kajiba.answers.open = ['/forge/half.png'];
  await h.click('btn-file-open');
  const layer = () => h.state.pix.get(h.state.doc.active);
  const steps = h.steps();

  await h.key('i', { ctrlKey: true });
  assert.equal(h.status(), 'Inverted on half');
  assert.deepEqual(pixelOf(layer(), 45, 9), [235, 215, 55, 255]);
  assert.equal(pixelOf(layer(), 5, 9)[3], 0, 'what was see-through stays so');
  assert.equal(h.steps(), steps + 1, 'one step');
  await h.click('btn-undo');
  assert.deepEqual(pixelOf(layer(), 45, 9), [20, 40, 200, 255], 'undo takes it back');

  h.type('color-hex', '#ffffff');
  assert.equal(h.$('fill-keep').checked, true, 'Keep the shape starts ticked');
  await h.click('btn-fill');
  assert.equal(h.status(), 'Filled with #ffffff on half');
  assert.deepEqual(pixelOf(layer(), 45, 9), [255, 255, 255, 255]);
  assert.equal(pixelOf(layer(), 5, 9)[3], 0, 'the shape is kept');
  await h.click('btn-undo');
  h.$('fill-keep').click(); // unticked
  await h.key('Backspace', { shiftKey: true });
  assert.deepEqual(pixelOf(layer(), 5, 9), [255, 255, 255, 255], 'Shift+Backspace fills the see-through too when the shape is not kept');

  // A hidden layer is not changed, and says why.
  h.row(0)[0].click();
  h.flush();
  await h.click('btn-invert');
  assert.match(h.status(), /is hidden\. Show it to change it$/);
});

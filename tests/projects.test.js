'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Projects = require('../main/projects.js');
const Files = require('../main/files.js');

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a project is a folder with a folder per editor and the editor own project.json', (t) => {
  const root = tempRoot(t);
  assert.equal(Projects.create(root, 'Ada skrattar'), 'Ada skrattar');
  const video = Projects.editorDir(root, 'Ada skrattar', 'cut');
  assert.equal(video, path.join(root, 'Ada skrattar', 'video'));
  assert.equal(Projects.editorDir(root, 'Ada skrattar', 'bloom'), path.join(root, 'Ada skrattar', 'image'));
  assert.equal(Projects.editorDir(root, 'Ada skrattar', 'wave'), path.join(root, 'Ada skrattar', 'audio'));
  assert.equal(Projects.load(root, 'Ada skrattar', 'cut'), null, 'no project file yet');
  Projects.save(root, 'Ada skrattar', 'cut', { app: 'cut', clips: [1, 2] });
  assert.deepEqual(JSON.parse(Projects.load(root, 'Ada skrattar', 'cut')), { app: 'cut', clips: [1, 2] });
  assert.equal(Projects.load(root, 'Ada skrattar', 'wave'), null, 'each editor its own file');
  assert.deepEqual(fs.readdirSync(video), ['project.json'], 'no half-written file left beside it');
});

test('a project name in use is refused, and so is one Windows would not take', (t) => {
  const root = tempRoot(t);
  Projects.create(root, 'Ada');
  assert.throws(() => Projects.create(root, 'Ada'), /already a project called Ada/);
  for (const bad of ['', 'a/b', '..', 'con', 'x?', 'dot.']) assert.throws(() => Projects.create(root, bad), /cannot be a folder name/, bad);
});

test('no project name leads out of the projects folder', (t) => {
  const root = tempRoot(t);
  for (const bad of ['..', '../x', 'a\\..\\..', '.', 'C:\\Windows', '']) {
    assert.throws(() => Projects.editorDir(root, bad, 'cut'), /not a name a project can have/, bad);
    assert.throws(() => Projects.load(root, bad, 'cut'), /not a name/, bad);
  }
  assert.throws(() => Projects.editorDir(root, 'Ada', 'photoshop'), /No editor called photoshop/);
  assert.throws(() => Projects.editorDir(root, 'Ada', '__proto__'), /No editor called/);
});

test('list gives the projects newest first, with the editors that have a project in them', (t) => {
  const root = tempRoot(t);
  assert.deepEqual(Projects.list(path.join(root, 'missing')), []);
  Projects.create(root, 'Old');
  Projects.create(root, 'New');
  fs.mkdirSync(path.join(root, '.hidden'));
  fs.mkdirSync(path.join(root, 'output', '2026-12-09'), { recursive: true }); // Bloom's generated pictures (main/output.js)
  assert.throws(() => Projects.create(root, 'Output'), /where Bloom keeps its generated pictures/);
  // Nor is it one by any other way to a project (codecheck 2026-12-09): saving, a folder, a file in it.
  assert.throws(() => Projects.save(root, 'output', 'bloom', {}), /the folder of Bloom's pictures/);
  assert.throws(() => Projects.editorDir(root, 'OUTPUT', 'cut'), /the folder of Bloom's pictures/);
  assert.equal(fs.existsSync(path.join(root, 'output', 'image')), false);
  fs.writeFileSync(path.join(root, 'notes.txt'), '');
  Projects.save(root, 'New', 'bloom', {});
  Projects.save(root, 'New', 'cut', {});
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(path.join(root, 'Old'), past, past);
  const listed = Projects.list(root);
  assert.deepEqual(listed.map((p) => p.name), ['New', 'Old']);
  assert.deepEqual(listed[0].editors, ['cut', 'bloom']);
  assert.deepEqual(listed[1].editors, []);
});

test('a project file that is not JSON says so', (t) => {
  const root = tempRoot(t);
  Projects.create(root, 'Ada');
  fs.writeFileSync(path.join(Projects.editorDir(root, 'Ada', 'cut'), 'project.json'), '{not json');
  assert.equal(Projects.load(root, 'Ada', 'cut'), '{not json', 'the page reads it (Session.parsed)');
});

test('each PNG frame export gets a folder of its own, from _1', (t) => {
  const root = tempRoot(t);
  const frames = path.join(root, 'frames');
  assert.equal(Files.makeNumberedFolder(frames, 'ada_laughing'), 'ada_laughing_1');
  assert.equal(Files.makeNumberedFolder(frames, 'ada_laughing'), 'ada_laughing_2');
  assert.throws(() => Files.makeNumberedFolder(frames, 'a/b'), /not a name/);
});

test('a project holds its own files, one folder deep, and never project.json that way', (t) => {
  const root = tempRoot(t);
  Projects.create(root, 'Ada');
  const file = Projects.writeFile(root, 'Ada', 'bloom', 'layers/eyes.png', 'one');
  assert.equal(file, path.join(root, 'Ada', 'image', 'layers', 'eyes.png'));
  Projects.writeFile(root, 'Ada', 'bloom', 'layers/eyes.png', 'two');
  assert.equal(fs.readFileSync(file, 'utf8'), 'two', 'a project file is replaced');
  Projects.writeFile(root, 'Ada', 'bloom', 'layers\\base.png', 'b');
  assert.deepEqual(fs.readdirSync(path.join(root, 'Ada', 'image', 'layers')).sort(), ['base.png', 'eyes.png']);
  for (const bad of ['../x.png', 'a/b/c.png', '', 'layers/../../x', 'con.png', 'project.json', 'PROJECT.JSON', 'a:b', null]) {
    assert.throws(() => Projects.fileIn(root, 'Ada', 'bloom', bad), /not a file a project can hold|written with Save project/, String(bad));
  }
  assert.deepEqual(Projects.prune(root, 'Ada', 'bloom', 'layers', ['EYES.png']), ['base.png']);
  assert.deepEqual(fs.readdirSync(path.join(root, 'Ada', 'image', 'layers')), ['eyes.png']);
  assert.deepEqual(Projects.prune(root, 'Ada', 'bloom', 'nothing-here', []), []);
});

test('a link inside the projects folder is not followed, and no short name reaches project.json', (t) => {
  const root = tempRoot(t);
  const outside = tempRoot(t);
  fs.mkdirSync(path.join(outside, 'video'));
  fs.writeFileSync(path.join(outside, 'video', 'project.json'), '{"secret":true}');
  fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
  assert.throws(() => Projects.load(root, 'linked', 'cut'), /is a link to somewhere else/);
  assert.throws(() => Projects.writeFile(root, 'linked', 'cut', 'x.bin', 'x'), /is a link/);
  assert.equal(fs.existsSync(path.join(outside, 'video', 'x.bin')), false, 'nothing written outside');
  // A link one level down, as the editor folder or inside it.
  Projects.create(root, 'Ada');
  fs.symlinkSync(path.join(outside, 'video'), path.join(root, 'Ada', 'video'), 'junction');
  assert.throws(() => Projects.load(root, 'Ada', 'cut'), /is a link/);
  assert.throws(() => Projects.editorDir(root, 'Ada', 'cut'), /is a link/);
  // An 8.3 short name is refused as a project file's name.
  for (const short of ['PROJEC~1.JSO', 'layers/EYES~1.PNG']) {
    assert.throws(() => Projects.fileIn(root, 'Ada', 'bloom', short), /not a file a project can hold/, short);
  }
});

test('a name too long to be taken is shortened, keeping its extension, not refused', (t) => {
  const root = tempRoot(t);
  const long = 'ada_laughing_' + 'x'.repeat(150) + '.mp4';
  assert.equal(Files.fit('short.mp4'), 'short.mp4');
  const fitted = Files.fit(long);
  assert.equal(fitted.length, 114);
  assert.ok(fitted.endsWith('.mp4') && fitted.startsWith('ada_laughing_x'));
  assert.equal(Files.writeNew(root, long, 'a'), fitted);
  assert.equal(Files.writeNew(root, long, 'b'), fitted.replace('.mp4', '-2.mp4'), 'numbered within the limit');
  assert.ok(Files.safeName(fitted.replace('.mp4', '-9999.mp4')), 'room for the largest number');
  assert.equal(Files.makeNumberedFolder(root, 'f'.repeat(150)), 'f'.repeat(114) + '_1');
});

test('writeWhole replaces a file in one step and leaves no part file', (t) => {
  const root = tempRoot(t);
  const file = path.join(root, 'project.json');
  Files.writeWhole(file, 'one');
  Files.writeWhole(file, 'two');
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(root), ['project.json']);
});

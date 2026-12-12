'use strict';
// Kajiba's home (main/home.js): the folder its projects and pictures go in when nothing else is chosen.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Home = require('../main/home.js');

const base = { packaged: true, execPath: 'C:\\Tools\\Kajiba\\Kajiba.exe', appPath: 'C:\\CKG\\apps\\kajiba', documents: 'C:\\Users\\a\\Documents' };

test('packaged, the folder Kajiba.exe is in; run from the repo, the repo', () => {
  assert.deepEqual(Home.find({ ...base, writable: () => true }), { dir: 'C:\\Tools\\Kajiba', moved: false });
  assert.deepEqual(Home.find({ ...base, packaged: false, writable: () => true }), { dir: 'C:\\CKG\\apps\\kajiba', moved: false });
});

test('a folder that cannot be written in (Program Files) gives Documents\\Kajiba, and says it moved', () => {
  const asked = [];
  const got = Home.find({ ...base, execPath: 'C:\\Program Files\\Kajiba\\Kajiba.exe', writable: (d) => { asked.push(d); return false; } });
  assert.deepEqual(got, { dir: path.join('C:\\Users\\a\\Documents', 'Kajiba'), moved: true });
  assert.deepEqual(asked, ['C:\\Program Files\\Kajiba']);
});

test('a test app\'s own home wins, when it is a whole path', () => {
  assert.deepEqual(Home.find({ ...base, env: { KAJIBA_HOME: 'C:\\Temp\\h' }, writable: () => false }), { dir: 'C:\\Temp\\h', moved: false });
  assert.equal(Home.find({ ...base, env: { KAJIBA_HOME: 'relative' }, writable: () => true }).dir, 'C:\\Tools\\Kajiba');
});

// The build takes away the program in out\Kajiba, which is the home of the Kajiba that runs from there.
test('npm run package leaves the projects and pictures in out\\Kajiba, and takes the rest away', (t) => {
  const fs = require('fs'), os = require('os');
  const { clear } = require('../tools/package.js');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-out-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  for (const dir of ['projects/Ada', 'Output/2026-12-11', 'resources/app', 'locales']) fs.mkdirSync(path.join(out, dir), { recursive: true });
  fs.writeFileSync(path.join(out, 'projects', 'Ada', 'project.json'), '{}');
  fs.writeFileSync(path.join(out, 'Kajiba.exe'), '');
  clear(out);
  assert.deepEqual(fs.readdirSync(out).sort(), ['Output', 'projects']);
  assert.equal(fs.existsSync(path.join(out, 'projects', 'Ada', 'project.json')), true);
  clear(path.join(out, 'not there')); // a first build
});

test('projects, output and characters are folders in the home; nothing else has one', () => {
  assert.equal(Home.defaultFor('C:\\K', 'projectsRoot'), path.join('C:\\K', 'projects'));
  assert.equal(Home.defaultFor('C:\\K', 'outputRoot'), path.join('C:\\K', 'output'));
  assert.equal(Home.defaultFor('C:\\K', 'charactersRoot'), path.join('C:\\K', 'characters'));
  assert.throws(() => Home.defaultFor('C:\\K', 'comfyRoot'), /no default folder/);
});

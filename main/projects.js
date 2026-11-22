// Project folders (design: "Projektmappen"). A project is one goal, such as
// "Ada skrattar", and lives in projects/<name>/ with one folder per editor:
// image/ (Bloom), video/ (Cut), audio/ (Wave). Each editor reads and writes
// only its own folder, and keeps its project in project.json there. Node's fs
// only, tested in node.
'use strict';
const fs = require('fs');
const path = require('path');
const Files = require('./files.js');

const FOLDERS = { cut: 'video', bloom: 'image', wave: 'audio' };
const PROJECT_FILE = 'project.json';
const MAX_PROJECT_FILE = 64 * 1024 * 1024; // a project.json is a list and some numbers; this is far above any real one

const folderOf = (editor) => {
  if (!Object.prototype.hasOwnProperty.call(FOLDERS, editor)) throw new Error('No editor called ' + editor);
  return FOLDERS[editor];
};

// The projects in `root`, newest first: { name, modified (ms), editors: ['cut', ...] }
// where `editors` are the ones with a project file. Folders that are not
// projects (hidden ones, files) are left out.
function list(root) {
  if (!root || !fs.existsSync(root)) return [];
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(root, entry.name);
    let modified = fs.statSync(dir).mtimeMs;
    const editors = [];
    for (const [editor, folder] of Object.entries(FOLDERS)) {
      const file = path.join(dir, folder, PROJECT_FILE);
      if (fs.existsSync(file)) {
        editors.push(editor);
        modified = Math.max(modified, fs.statSync(file).mtimeMs);
      }
    }
    out.push({ name: entry.name, modified, editors });
  }
  return out.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
}

// The folder of project `name` in `root`; throws when the name is not one a folder can have
// or would lead out of `root`.
function projectDir(root, name) {
  const clean = Files.safeName(name);
  if (!clean || clean !== name) throw new Error('"' + name + '" is not a name a project can have');
  const dir = path.join(root, clean);
  if (!Files.inside(root, dir) || dir === path.resolve(root)) throw new Error('"' + name + '" is not a name a project can have');
  return dir;
}

// Makes a new project folder. A name already in use is refused, not numbered:
// "Ada skrattar_2" is not what someone who typed "Ada skrattar" asked for.
function create(root, name) {
  const clean = Files.safeName(name);
  if (!clean) throw new Error('"' + String(name) + '" cannot be a folder name: leave out < > : " / \\ | ? * and a dot or space at the end');
  fs.mkdirSync(root, { recursive: true });
  const dir = projectDir(root, clean);
  if (fs.existsSync(dir)) throw new Error('There is already a project called ' + clean);
  fs.mkdirSync(dir);
  return clean;
}

// The editor's own folder in the project, made when it is not there yet.
function editorDir(root, name, editor) {
  const dir = path.join(projectDir(root, name), folderOf(editor));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// The editor's project.json read and parsed, or null when there is none. A file
// that is not JSON, or far too large to be a project, throws with a sentence.
function load(root, name, editor) {
  const file = path.join(projectDir(root, name), folderOf(editor), PROJECT_FILE);
  if (!fs.existsSync(file)) return null;
  if (fs.statSync(file).size > MAX_PROJECT_FILE) throw new Error(PROJECT_FILE + ' in ' + name + ' is too large to be a project');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(PROJECT_FILE + ' in ' + name + ' cannot be read: ' + err.message);
  }
}

// Writes the editor's project.json whole (never half a file).
function save(root, name, editor, data) {
  const dir = editorDir(root, name, editor);
  Files.writeWhole(path.join(dir, PROJECT_FILE), JSON.stringify(data, null, 2) + '\n');
  return path.join(dir, PROJECT_FILE);
}

module.exports = { FOLDERS, PROJECT_FILE, list, projectDir, create, editorDir, load, save, folderOf };

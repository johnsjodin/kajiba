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
// Bloom's generated pictures, by date (main/output.js), in the projects folder but no project.
const OUTPUT = 'output';
const isOutput = (name) => String(name).toLowerCase() === OUTPUT;
const MAX_DATA_FILE = 32 * 1024 * 1024; // another .json, such as Wave's song: read as a whole, it takes twenty times as much memory
const MAX_PROJECT_FILE = 64 * 1024 * 1024; // a project.json is a list and some numbers; this is far above any real one

const folderOf = (editor) => {
  if (!Object.prototype.hasOwnProperty.call(FOLDERS, editor)) throw new Error('No editor called ' + editor);
  return FOLDERS[editor];
};

// The projects in `root`, newest first: { name, modified (ms), editors: ['cut', ...] }
// where `editors` are the ones with a project file. Folders that are not
// projects (hidden ones, files, Bloom's output) are left out.
function list(root) {
  if (!root || !fs.existsSync(root)) return [];
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || isOutput(entry.name)) continue;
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
  if (!Files.isSafeName(name)) throw new Error('"' + name + '" is not a name a project can have');
  // Every way to a project comes here, so Bloom's picture folder is never taken for one (codecheck 2026-12-09: only create and list
  // refused it).
  if (isOutput(name)) throw new Error('"' + name + '" is the folder of Bloom\'s pictures, not a project');
  const dir = path.join(root, name);
  if (!Files.inside(root, dir) || dir === path.resolve(root)) throw new Error('"' + name + '" is not a name a project can have');
  // A project folder that is a link (a junction, a symbolic link) leads out of the projects folder.
  if (!Files.linkFree(root, dir)) throw new Error(name + ' is a link to somewhere else, not a project folder');
  return dir;
}

// A short 8.3 name (PROJEC~1.JSO) is another name for a file Windows already
// has: it would reach project.json by a side door (security review 2026-11-22).
const SHORT_NAME = /~\d/;

// Makes a new project folder. A name already in use is refused, not numbered:
// "Ada skrattar_2" is not what someone who typed "Ada skrattar" asked for.
function create(root, name) {
  const clean = Files.safeName(name);
  if (!clean) throw new Error('"' + String(name) + '" cannot be a folder name: leave out < > : " / \\ | ? * and a dot or space at the end');
  if (isOutput(clean)) throw new Error('"' + clean + '" is where Bloom keeps its generated pictures: pick another name');
  fs.mkdirSync(root, { recursive: true });
  const dir = projectDir(root, clean);
  if (fs.existsSync(dir)) throw new Error('There is already a project called ' + clean);
  fs.mkdirSync(dir);
  return clean;
}

// The editor's own folder in the project, made when it is not there yet.
function editorDir(root, name, editor) {
  const dir = path.join(projectDir(root, name), folderOf(editor));
  if (!Files.linkFree(root, dir)) throw new Error('The ' + folderOf(editor) + ' folder in ' + name + ' is a link to somewhere else');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// The text of the editor's project.json, or null when there is none. The page reads it itself (KajibaProject.load): an
// object with a million parts took the page 25 seconds to be given (security review 2026-11-29). A file far too
// large to be a project throws with a sentence.
function load(root, name, editor) {
  const file = path.join(projectDir(root, name), folderOf(editor), PROJECT_FILE);
  if (!Files.linkFree(root, file)) throw new Error('The ' + folderOf(editor) + ' folder in ' + name + ' is a link to somewhere else');
  if (!fs.existsSync(file)) return null;
  if (fs.statSync(file).size > MAX_PROJECT_FILE) throw new Error(PROJECT_FILE + ' in ' + name + ' is too large to be a project');
  return fs.readFileSync(file, 'utf8');
}

// Writes the editor's project.json whole (never half a file).
function save(root, name, editor, data) {
  const dir = editorDir(root, name, editor);
  Files.writeWhole(path.join(dir, PROJECT_FILE), JSON.stringify(data, null, 2) + '\n');
  return path.join(dir, PROJECT_FILE);
}

// A file inside the editor's folder of a project, by a path relative to it
// ("ada.png", "layers/eyes.png"): at most one folder deep, each part a name
// Windows takes, never project.json (that is load/save's). Throws otherwise.
function fileIn(root, name, editor, rel) {
  const parts = typeof rel === 'string' ? rel.split(/[\\/]/) : [];
  if (!parts.length || parts.length > 2 || parts.some((part) => !Files.isSafeName(part) || SHORT_NAME.test(part))) {
    throw new Error('"' + String(rel) + '" is not a file a project can hold');
  }
  if (parts.length === 1 && parts[0].toLowerCase() === PROJECT_FILE) throw new Error(PROJECT_FILE + ' is written with Save project');
  const dir = editorDir(root, name, editor);
  const file = path.join(dir, ...parts);
  if (!Files.linkFree(dir, file)) throw new Error('"' + rel + '" in ' + name + ' is a link to somewhere else');
  return file;
}

// The most bytes one of the project's own files may have to be read into a page, besides the limit for all files.
function mostBytes(rel) {
  return /\.json$/i.test(rel) ? MAX_DATA_FILE : Infinity;
}

// Writes one of the project's own files whole, replacing what was there (the
// layers of Bloom's project are rewritten at each save). Makes its folder.
function writeFile(root, name, editor, rel, bytes) {
  const file = fileIn(root, name, editor, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  Files.writeWhole(file, bytes);
  return file;
}

// Removes the files in a project folder (one deep, e.g. "layers") that are not in `keep`:
// a layer removed since the last save leaves no file behind.
function prune(root, name, editor, folder, keep) {
  const dir = path.dirname(fileIn(root, name, editor, folder + '/x'));
  if (!fs.existsSync(dir)) return [];
  const kept = new Set((keep || []).map((n) => n.toLowerCase()));
  const removed = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && !kept.has(entry.name.toLowerCase())) {
      fs.rmSync(path.join(dir, entry.name));
      removed.push(entry.name);
    }
  }
  return removed;
}

module.exports = { FOLDERS, PROJECT_FILE, OUTPUT, list, projectDir, create, editorDir, load, save, folderOf, fileIn, mostBytes, writeFile, prune };

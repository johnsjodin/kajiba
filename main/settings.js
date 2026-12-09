// Kajiba's own settings, in settings.json in Electron's userData folder: where
// the projects folder is, the files opened lately, where ComfyUI is (Bloom's engine; null: main/comfy.js's default) and where
// Forge is (Bloom imports its styles and wildcards once; null: main/library.js's default). Node's fs only, tested in node.
'use strict';
const fs = require('fs');
const path = require('path');
const Files = require('./files.js');

const FILE = 'settings.json';
const MAX_RECENT = 12;

const DEFAULTS = Object.freeze({ projectsRoot: null, recent: [], folders: {}, comfyRoot: null, forgeRoot: null });
const KIND = /^[a-z]+$/; // a kind of file that a dialog remembers its folder for, such as soundfonts

// The settings in `dir`, or the defaults when there are none or the file is
// broken (a broken settings file must not stop the app from starting).
function load(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    const given = raw.folders && typeof raw.folders === 'object' ? raw.folders : {};
    return {
      projectsRoot: typeof raw.projectsRoot === 'string' && path.isAbsolute(raw.projectsRoot) ? raw.projectsRoot : null,
      recent: Array.isArray(raw.recent) ? raw.recent.filter((p) => typeof p === 'string' && path.isAbsolute(p)).slice(0, MAX_RECENT) : [],
      folders: Object.fromEntries(Object.entries(given).filter(([kind, dir]) => KIND.test(kind) && typeof dir === 'string' && path.isAbsolute(dir))),
      comfyRoot: typeof raw.comfyRoot === 'string' && path.isAbsolute(raw.comfyRoot) ? raw.comfyRoot : null,
      forgeRoot: typeof raw.forgeRoot === 'string' && path.isAbsolute(raw.forgeRoot) ? raw.forgeRoot : null,
    };
  } catch (err) {
    return { ...DEFAULTS, recent: [], folders: {} };
  }
}

// The folders with this kind's as the one `file` is in.
const withFolder = (folders, kind, file) => ({ ...folders, [kind]: path.dirname(file) });

// Where a dialog for this kind opens: where one was opened last, or else `first`, if they are folders (`isDir`, which
// answers in a promise), or else undefined, and Windows chooses.
async function folderFor(folders, kind, first, isDir) {
  const last = Object.prototype.hasOwnProperty.call(folders, kind) ? folders[kind] : null;
  for (const dir of [last, first]) if (dir && (await isDir(dir))) return dir;
  return undefined;
}

function save(dir, settings) {
  fs.mkdirSync(dir, { recursive: true });
  Files.writeWhole(path.join(dir, FILE), JSON.stringify(settings, null, 2) + '\n');
}

// The recent list with `file` first, once, and at most MAX_RECENT long.
function withRecent(recent, file) {
  const key = (p) => path.resolve(p).toLowerCase();
  return [file].concat(recent.filter((p) => key(p) !== key(file))).slice(0, MAX_RECENT);
}

module.exports = { FILE, MAX_RECENT, DEFAULTS, KIND, load, save, withRecent, withFolder, folderFor };

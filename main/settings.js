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
      // Bloom's Prompt Smith (main/smith.js reads it checked); undefined until Kajiba has kept one, so that Forge's comes over once.
      ...(raw.promptSmith && typeof raw.promptSmith === 'object' && !Array.isArray(raw.promptSmith) ? { promptSmith: raw.promptSmith } : {}),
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

// The folders the Settings window shows and sets (docs/settings.md, John 2026-12-11): ComfyUI's and Forge's. The projects folder
// has its own way (projects:setRoot). `what` says what Kajiba does with the folder; a folder the user picks is checked by `check`,
// which says what is wrong with it, or null. ComfyUI and Forge are read when Kajiba starts, so a change counts from the next start.
const FOLDERS = Object.freeze({
  comfyRoot: { name: 'ComfyUI', what: 'Bloom starts ComfyUI from this folder' },
  forgeRoot: { name: 'Forge', what: 'Bloom copies Forge\'s styles, wildcards, tag lists, and Prompt Smith\'s presets and API key from this folder, once' },
});
const isFolderKey = (key) => Object.prototype.hasOwnProperty.call(FOLDERS, key);

// What is wrong with `dir` as the folder for `key`, or null. `missing` is ComfyUI's own check (main/comfy.js missing); a Forge
// folder must have Forge's webui (its launch.py) so that a wrong folder is not taken for one.
function check(key, dir, { exists, missing }) {
  if (!isFolderKey(key)) return 'Kajiba has no folder setting called ' + String(key);
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) return 'A folder must be a whole path';
  if (key === 'comfyRoot') return missing(dir);
  if (!exists(path.join(dir, 'launch.py'))) return 'Forge was not found in ' + dir + ': there is no launch.py.';
  return null;
}

// A folder on another computer (\\server\share, also as \\?\UNC\ or with forward slashes); \\?\C:\ and \\.\ are this computer's.
// A drive letter mapped to a share is not seen here.
const onNetwork = (dir) => /^(\\\\\?\\UNC\\|[\\/]{2}(?![?.][\\/]))/i.test(String(dir));

// What Kajiba asks before it keeps `dir` for `key`, or null. ComfyUI's folder is run from at every start, so one on a network
// share runs what anyone who can write there put in it: asked once, in Kajiba's own box (John, 2026-12-11: "En confirmation-ruta
// hade nog räckt"). Forge's is only read.
function askFirst(key, dir) {
  if (key !== 'comfyRoot' || !onNetwork(dir)) return null;
  return dir + ' is on another computer. Kajiba runs ComfyUI from it each time Bloom starts it, so anyone who can change the files there can change what runs on this computer. Use it?';
}

module.exports = { FILE, MAX_RECENT, DEFAULTS, KIND, FOLDERS, load, save, withRecent, withFolder, folderFor, check, isFolderKey, onNetwork, askFirst };

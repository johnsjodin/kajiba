// Kajiba's own settings, in settings.json in Electron's userData folder: where
// the projects folder is, where Bloom's pictures go without a project, the files opened lately, where ComfyUI is (Bloom's engine; null: main/comfy.js's default) and where
// Forge is (Bloom imports its styles and wildcards once; null: main/library.js's default). Node's fs only, tested in node.
'use strict';
const fs = require('fs');
const path = require('path');
const Files = require('./files.js');

const FILE = 'settings.json';
const MAX_RECENT = 12;

// projectsRoot, outputRoot and charactersRoot: null is the folder in Kajiba's home (main/home.js).
const DEFAULTS = Object.freeze({ projectsRoot: null, outputRoot: null, charactersRoot: null, recent: [], folders: {}, comfyRoot: null, forgeRoot: null });
const KIND = /^[a-z]+$/; // a kind of file that a dialog remembers its folder for, such as soundfonts

// The settings in `dir`, or the defaults when there are none or the file is
// broken (a broken settings file must not stop the app from starting).
function load(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    const given = raw.folders && typeof raw.folders === 'object' ? raw.folders : {};
    return {
      projectsRoot: typeof raw.projectsRoot === 'string' && path.isAbsolute(raw.projectsRoot) ? raw.projectsRoot : null,
      outputRoot: typeof raw.outputRoot === 'string' && path.isAbsolute(raw.outputRoot) ? raw.outputRoot : null,
      charactersRoot: typeof raw.charactersRoot === 'string' && path.isAbsolute(raw.charactersRoot) ? raw.charactersRoot : null,
      recent: Array.isArray(raw.recent) ? raw.recent.filter((p) => typeof p === 'string' && path.isAbsolute(p)).slice(0, MAX_RECENT) : [],
      folders: Object.fromEntries(Object.entries(given).filter(([kind, dir]) => KIND.test(kind) && typeof dir === 'string' && path.isAbsolute(dir))),
      comfyRoot: typeof raw.comfyRoot === 'string' && path.isAbsolute(raw.comfyRoot) ? raw.comfyRoot : null,
      forgeRoot: typeof raw.forgeRoot === 'string' && path.isAbsolute(raw.forgeRoot) ? raw.forgeRoot : null,
      // Bloom's Prompt Smith (main/smith.js reads it checked); undefined until Kajiba has kept one, so that Forge's comes over once.
      ...(raw.promptSmith && typeof raw.promptSmith === 'object' && !Array.isArray(raw.promptSmith) ? { promptSmith: raw.promptSmith } : {}),
      // Civitai's API key, encrypted (main/civitai-key.js checks it); undefined until one is typed, and Forge's counts.
      ...(typeof raw.civitaiKey === 'string' ? { civitaiKey: raw.civitaiKey } : {}),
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

// The folders the Settings window shows and sets (docs/settings.md, docs/first-run.md; John 2026-12-11): the projects, Bloom's
// pictures made without a project, ComfyUI and Forge, each kept the moment it is chosen. `what` says what Kajiba does with the
// folder; a folder the user picks is checked by `check`, which says what is wrong with it, or null. `now`: the folder counts at
// once; ComfyUI and Forge are read when Kajiba starts, so a change of those counts from the next start. `made`: Kajiba makes the
// folder when it writes there, so it has a default in Kajiba's home (main/home.js) rather than one of its own.
const FOLDERS = Object.freeze({
  projectsRoot: { name: 'Projects', what: 'Kajiba keeps its projects in this folder', now: true, made: true },
  outputRoot: { name: 'Pictures', what: 'Bloom saves the pictures it makes without a project open in this folder; with one open they go in the project', now: true, made: true },
  charactersRoot: { name: 'Characters', what: 'Bloom puts characters together from the bodies and parts in this folder, and saves a character here when no project is open', now: true, made: true },
  comfyRoot: { name: 'ComfyUI', what: 'Bloom starts ComfyUI from this folder' },
  forgeRoot: { name: 'Forge', what: 'Bloom copies Forge\'s styles, wildcards, tag lists, and Prompt Smith\'s presets and API key from this folder, once' },
});
const isFolderKey = (key) => Object.prototype.hasOwnProperty.call(FOLDERS, key);

// What is wrong with `dir` as the folder for `key`, or null. `missing` is ComfyUI's own check (main/comfy.js missing); a Forge
// folder must have Forge's webui (its launch.py) so that a wrong folder is not taken for one. The projects and the pictures may be
// any folder Kajiba can write in (`writable(dir)`), and the characters too, but not each other's (`folderOf(key)`, what is in use now): the pictures' day
// folders would stand among the projects.
function check(key, dir, { exists, missing, writable = () => true, folderOf = () => null }) {
  if (!isFolderKey(key)) return 'Kajiba has no folder setting called ' + String(key);
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) return 'A folder must be a whole path';
  if (FOLDERS[key].made) {
    const same = (other) => { const used = folderOf(other); return !!used && path.resolve(used).toLowerCase() === path.resolve(dir).toLowerCase(); };
    const taken = Object.keys(FOLDERS).find((other) => other !== key && FOLDERS[other].made && same(other));
    if (taken) return dir + ' is the ' + FOLDERS[taken].name + ' folder: choose another one';
    return writable(dir) ? null : 'Kajiba cannot write in ' + dir + ': choose a folder it may write in';
  }
  if (key === 'comfyRoot') return missing(dir);
  if (!exists(path.join(dir, 'launch.py'))) return 'Forge was not found in ' + dir + ': there is no launch.py.';
  return null;
}

// A folder on another computer: every path that begins with two slashes (\\server\share, \\?\UNC\, \\.\UNC\, forward slashes),
// except a drive's own in the long forms, \\?\C:\ and \\.\C:\ (security review 2026-12-11, first-run 1: \\.\UNC\ got past).
// A drive letter mapped to a share is not seen here.
const onNetwork = (dir) => /^[\\/]{2}(?![?.][\\/][a-z]:)/i.test(String(dir));

// What Kajiba asks before it keeps `dir` for `key`, or null. ComfyUI's folder is run from at every start, so one on a network
// share runs what anyone who can write there put in it: asked once, in Kajiba's own box (John, 2026-12-11: "En confirmation-ruta
// hade nog räckt"). Forge's is only read.
function askFirst(key, dir) {
  if (key !== 'comfyRoot' || !onNetwork(dir)) return null;
  return dir + ' is on another computer. Kajiba runs ComfyUI from it each time Bloom starts it, so anyone who can change the files there can change what runs on this computer. Use it?';
}

module.exports = { FILE, MAX_RECENT, DEFAULTS, KIND, FOLDERS, load, save, withRecent, withFolder, folderFor, check, isFolderKey, onNetwork, askFirst };

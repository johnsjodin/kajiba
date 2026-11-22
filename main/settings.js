// Kajiba's own settings, in settings.json in Electron's userData folder: where
// the projects folder is, and the files opened lately. Node's fs only, tested in node.
'use strict';
const fs = require('fs');
const path = require('path');
const Files = require('./files.js');

const FILE = 'settings.json';
const MAX_RECENT = 12;

const DEFAULTS = Object.freeze({ projectsRoot: null, recent: [] });

// The settings in `dir`, or the defaults when there are none or the file is
// broken (a broken settings file must not stop the app from starting).
function load(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    return {
      projectsRoot: typeof raw.projectsRoot === 'string' && path.isAbsolute(raw.projectsRoot) ? raw.projectsRoot : null,
      recent: Array.isArray(raw.recent) ? raw.recent.filter((p) => typeof p === 'string' && path.isAbsolute(p)).slice(0, MAX_RECENT) : [],
    };
  } catch (err) {
    return { ...DEFAULTS, recent: [] };
  }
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

module.exports = { FILE, MAX_RECENT, DEFAULTS, load, save, withRecent };

// Where Kajiba keeps what it makes when nothing else is chosen (docs/first-run.md; John, 2026-12-11: "Alla output-mappar som
// används av Kajiba ska börja med default-mappar inuti installationsmappen"): its own folder, the one Kajiba.exe is in, with
// projects\, output\ and characters\ in it. Run from the repo (npm start) that is the repo's folder; a test app gives its own (KAJIBA_HOME).
// When Kajiba's folder cannot be written in (installed under Program Files), Documents\Kajiba, and the Settings window says so.
// Pure but for `writable`, which is given; tested in node.
'use strict';
const path = require('path');

// The folders a setting of this name falls back on, in `home`.
const PARTS = Object.freeze({ projectsRoot: 'projects', outputRoot: 'output', charactersRoot: 'characters' });

// { dir, moved }: Kajiba's home, and whether it is Documents\Kajiba because its own folder cannot be written in.
// `writable(dir)` says whether a file can be made in `dir`.
function find({ env = {}, packaged, execPath, appPath, documents, writable }) {
  if (env.KAJIBA_HOME && path.isAbsolute(env.KAJIBA_HOME)) return { dir: env.KAJIBA_HOME, moved: false };
  const own = packaged ? path.dirname(execPath) : appPath;
  if (writable(own)) return { dir: own, moved: false };
  return { dir: path.join(documents, 'Kajiba'), moved: true };
}

// The folder for `key` in `home`.
function defaultFor(home, key) {
  if (!Object.prototype.hasOwnProperty.call(PARTS, key)) throw new Error('Kajiba has no default folder for ' + String(key));
  return path.join(home, PARTS[key]);
}

module.exports = { PARTS, find, defaultFor };

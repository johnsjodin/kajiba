// The user's own workflows (Load workflow), a file each in workflows/ of the settings folder. A name is one workflow's: saved again it
// replaces the old one only when the page says so, and the old file goes in the Recycle Bin. A file loaded before comes with the
// choices it was saved with (UX review 2026-12-12, M1: there was no way to tick one more control). tests/saved-workflows.test.js.
'use strict';
const fs = require('fs');
const path = require('path');
const Files = require('./files.js');

// Puts `file` (main/guess.js finish) in `dir`. have: Workflow.readFolders' answer; trash(path): async. Returns its name.
async function save(dir, file, have, { replace = false, trash }) {
  const old = have.files.get(file.name), mine = old && path.dirname(old) === dir;
  if (old && !(mine && replace)) throw new Error('Bloom has a workflow called ' + file.name + ' already: type another name');
  fs.mkdirSync(dir, { recursive: true });
  const base = file.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '') || 'workflow';
  // The new one is there before the old one goes, so that one of them always is.
  const made = Files.writeNew(dir, base + '.json', JSON.stringify(file, null, 2));
  if (old) {
    try {
      await trash(old);
    } catch (err) {
      fs.rmSync(path.join(dir, made), { force: true });
      throw err;
    }
  }
  return file.name;
}

// The names of those in `dir`: the ones that can be replaced.
const names = (dir, have) => [...have.files].filter(([, file]) => path.dirname(file) === dir).map(([name]) => name);

// The one of those that was made from the same graph as `draft`, loaded from `from` or named as the draft, or null. An author's newer
// file with other nodes in it is another graph, and starts with Bloom's guess.
function before(dir, have, draft, from) {
  const nodes = (graph) => JSON.stringify(Object.keys(graph).sort().map((id) => [id, graph[id].class_type]));
  const is = nodes(draft.graph), same = names(dir, have).map((name) => have.all.get(name)).filter((w) => nodes(w.graph) === is);
  return same.find((w) => w.name === draft.name) || same.find((w) => w.source.loaded === from) || null;
}

module.exports = { save, names, before };

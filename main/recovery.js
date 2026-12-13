// Copies of work that is not saved, so that a crash does not take it (docs/recovery.md): while an editor has unsaved work its page
// keeps a copy here (shared/recover.js), and takes it away when the work is saved or let go. One that is left was not let go: the
// app or the computer stopped, and the start page offers it (launcher/recover-row.js).
// A copy is a folder in recovery/ of the settings folder, laid out as a project is (main/projects.js), so that an editor writes and
// opens it with the code it has for projects: <id>/<image, video or audio>/ with the files and project.json, which is written last
// and whole. So what it names is always there: a crash in the middle of a new copy leaves the one before. A page reaches its own
// copy only, never by a name; the start page gives an id from the list. Node's fs only, tested in node.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const Files = require('./files.js');
const Projects = require('./projects.js');

function isAlive(pid) {
  try {
    process.kill(pid, 0); // asks only
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // there, and somebody else's
  }
}

// trash(folder) puts a folder in the Recycle Bin. The rest is for the tests.
function create({ dir, trash, pid = process.pid, now = Date.now, alive = isAlive, booted = Date.now() - os.uptime() * 1000 }) {
  const slots = new Map(); // which copy is whose: a page (its id) to { id, editor }

  const fileOf = (id, editor) => path.join(dir, id, Projects.folderOf(editor), Projects.PROJECT_FILE);
  const pidIn = (id) => Number((/-(\d+)(?:_\d+)?$/.exec(id) || [])[1]);
  const editorIn = (id) => id.slice(0, id.indexOf('-'));
  // What a copy says, or null when there is none whole.
  function read(id) {
    try {
      const said = JSON.parse(Projects.load(dir, id, editorIn(id)));
      return said && typeof said.data === 'string' ? { ...said, id, editor: editorIn(id) } : null;
    } catch (err) {
      return null;
    }
  }
  // Whether a page has it open: one here, or one of another Kajiba that runs. A process number is used again, but not for one
  // that kept its copy before the computer started.
  function inUse(id, said) {
    if ([...slots.values()].some((slot) => slot.id === id)) return true;
    const of = said ? said.pid : pidIn(id);
    return of !== pid && (said ? said.saved : fs.statSync(path.join(dir, id)).mtimeMs) > booted && alive(of);
  }

  function slotOf(owner, editor) {
    const had = slots.get(owner);
    if (had && had.editor === editor) return had.id;
    if (had) throw new Error('This page keeps a copy for ' + had.editor);
    Projects.folderOf(editor); // throws for one that is not an editor
    fs.mkdirSync(dir, { recursive: true });
    const id = Files.makeFolder(dir, editor + '-' + now().toString(36) + '-' + pid);
    slots.set(owner, { id, editor });
    return id;
  }
  const own = (owner) => {
    const slot = slots.get(owner);
    if (!slot) throw new Error('This page has no copy');
    return slot;
  };

  // The files of a copy, relative to the editor's folder ("a.wav", "layers/a.png").
  function filesIn(id, editor) {
    const base = Projects.editorDir(dir, id, editor), out = [];
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (entry.isFile() && entry.name !== Projects.PROJECT_FILE) out.push(entry.name);
      if (entry.isDirectory()) for (const name of fs.readdirSync(path.join(base, entry.name))) out.push(entry.name + '/' + name);
    }
    return out;
  }

  // One of the copy's files. A page gives a changed one a new name, so that the copy there is stays whole until `save`.
  const write = (owner, editor, rel, bytes) => Projects.writeFile(dir, slotOf(owner, editor), editor, rel, bytes);

  // The copy as it now is: `data` the editor's own text (its project), `files` the names it uses (the others go), `label` what the
  // start page calls it, `project` and `root` the project it was open in, `paths` the files elsewhere on the disk that it needs.
  function save(owner, editor, { label, project = null, root = null, data, files = [], paths = [] }) {
    const id = slotOf(owner, editor);
    Projects.save(dir, id, editor, { saved: now(), pid, label: String(label).slice(0, 200), project, root, paths, data: String(data) });
    const keep = new Set(files);
    for (const name of filesIn(id, editor)) if (!keep.has(name)) fs.rmSync(Projects.fileIn(dir, id, editor, name), { force: true });
  }

  // Its work is saved, or let go: the page's copy is of no more use.
  function drop(owner) {
    const slot = slots.get(owner);
    if (!slot) return;
    slots.delete(owner);
    fs.rmSync(path.join(dir, slot.id), { recursive: true, force: true });
  }

  // The page went away. A copy it did not drop is left, and is offered.
  const leave = (owner) => slots.delete(owner);

  // The copies that are left, newest first: { id, editor, label, project, saved }. A folder with no whole copy in it (a crash
  // during its first) holds nothing that can be opened, and is cleared away.
  function list() {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !Object.hasOwn(Projects.FOLDERS, editorIn(entry.name))) continue;
      const said = read(entry.name);
      if (inUse(entry.name, said)) continue;
      if (said) out.push({ id: said.id, editor: said.editor, label: said.label, project: said.project, saved: said.saved });
      else if (!fs.existsSync(fileOf(entry.name, editorIn(entry.name)))) fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
    }
    return out.sort((a, b) => b.saved - a.saved);
  }

  function left(id) {
    const said = typeof id === 'string' && Files.isSafeName(id) && Object.hasOwn(Projects.FOLDERS, editorIn(id)) ? read(id) : null;
    if (!said || inUse(id, said)) throw new Error('That copy is not there any more');
    return said;
  }

  // A copy that is left becomes the page's own, which goes on keeping it. Gives what it says.
  function take(owner, id) {
    const said = left(id);
    if (slots.has(owner)) throw new Error('This page keeps a copy already');
    slots.set(owner, { id, editor: said.editor });
    return said;
  }

  // One that is left, thrown away: to the Recycle Bin.
  const discard = (id) => trash(path.join(dir, left(id).id));

  const file = (owner, rel) => Projects.fileIn(dir, own(owner).id, own(owner).editor, rel);
  const names = (owner) => filesIn(own(owner).id, own(owner).editor);

  // The project the copy was open in, when saving there puts back what is in it: it is still there, in the same projects folder,
  // and the editor has saved nothing in it since the copy was made. Otherwise null, and Save project asks which.
  function homeOf(said, root) {
    if (!said.project || said.root !== root) return null;
    try {
      const at = Projects.projectDir(root, said.project);
      if (!fs.statSync(at).isDirectory()) return null;
      const saved = path.join(at, Projects.folderOf(said.editor), Projects.PROJECT_FILE);
      return fs.existsSync(saved) && fs.statSync(saved).mtimeMs > said.saved ? null : said.project;
    } catch (err) {
      return null;
    }
  }

  return { write, save, drop, leave, list, take, discard, file, names, homeOf };
}

module.exports = { create, isAlive };

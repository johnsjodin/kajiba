// What the pages may touch on disk. A page asks the main process to read or
// write by path; the main process only does it for what the user handed over:
// a file picked in a dialog or dropped on the page, a folder picked in a
// dialog, and the projects folder. Everything else is refused, so a page that
// went wrong (or text in a file that made it go wrong) cannot reach the rest
// of the disk. Pure bookkeeping, tested in node.
'use strict';
const path = require('path');
const Files = require('./files.js');

// Files a page may be handed when they are dropped on it: what the editors open.
const DROPPABLE = /\.(png|jpe?g|webp|gif|bmp|avif|mp4|m4v|mov|mkv|webm|avi|ogv|wav|mp3|ogg|oga|flac|m4a|aac|opus|aiff?|aifc|wma|caf|au|mka|json)$/i;

function create() {
  const files = new Set();   // single files the user handed over
  const folders = new Set(); // folders the user picked: what is in them may be read and new files written
  let projects = null;       // the projects folder

  const key = (p) => path.resolve(p).toLowerCase(); // Windows: one file, any case

  return {
    grantFile(file) { files.add(key(file)); },
    grantFolder(dir) { folders.add(key(dir)); },
    setProjects(dir) { projects = dir ? key(dir) : null; },

    // A dropped file is granted only when it is a kind of file an editor opens.
    grantDropped(file) {
      if (typeof file !== 'string' || !path.isAbsolute(file) || !DROPPABLE.test(file)) return false;
      files.add(key(file));
      return true;
    },

    canRead(file) {
      if (typeof file !== 'string' || !path.isAbsolute(file)) return false;
      if (files.has(key(file))) return true;
      return this.canWriteIn(path.dirname(file));
    },

    // Whether new files may be written in `dir`: a picked folder or a folder in it, or the projects folder.
    canWriteIn(dir) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
      if (projects && Files.inside(projects, key(dir))) return true;
      for (const granted of folders) if (Files.inside(granted, key(dir))) return true;
      return false;
    },
  };
}

module.exports = { create, DROPPABLE };

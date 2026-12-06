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
      if (typeof file !== 'string' || !path.isAbsolute(file) || oddPart(file)) return false;
      if (files.has(key(file))) return true;
      const root = rootOf(path.dirname(file));
      return !!root && Files.linkFree(root, file);
    },

    // Whether new files may be written in `dir`: a picked folder or a folder in
    // it, or the projects folder; never through a link inside it.
    canWriteIn(dir) {
      if (typeof dir !== 'string' || !path.isAbsolute(dir) || oddPart(dir)) return false;
      const root = rootOf(dir);
      return !!root && Files.linkFree(root, dir);
    },
  };

  // The granted folder (the projects folder or a picked one) that `dir` is in, or null.
  function rootOf(dir) {
    if (projects && Files.inside(projects, key(dir))) return projects;
    for (const granted of folders) if (Files.inside(granted, key(dir))) return granted;
    return null;
  }
}

// A part of a path that ends in a dot or a space ("x.", ".. "): Windows would
// read it as another name, and Explorer cannot remove such a folder
// (security review 2026-11-22). "." and ".." themselves are folded by resolve.
// Nor a part with a colon or a control character after the drive: NTFS reads
// "..::$INDEX_ALLOCATION" as "..", and Files.linkFree refuses only ".." itself
// (security review 2026-12-06 (2)).
const oddPart = (p) => p.split(/[\\/]/).slice(1).some((part) => part && part !== '.' && part !== '..' && (/[. ]$/.test(part) || /[:\u0000-\u001f]/.test(part)));

module.exports = { create, DROPPABLE };

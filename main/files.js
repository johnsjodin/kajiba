// File work for the main process: names that never overwrite, fingerprints,
// copying a source into a project, and project folders. Node's fs only, no
// Electron, so it is tested in node against temporary folders.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_NUMBER = 9999;
const MOST_PART = 32 * 1024 * 1024; // bytes that are read at a time from a large file

// Windows keeps these names for devices, whatever follows the first dot.
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const reserved = (name) => RESERVED.test(name.split('.')[0].trimEnd());

// A name for a file or folder that Windows accepts, or null: no folder parts,
// no characters Windows refuses, no control characters, not a device name, not
// ending in a dot or a space, at most 120 characters.
function safeName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(trimmed)) return null;
  if (/[. ]$/.test(trimmed) || trimmed === '.' || trimmed === '..') return null;
  if (reserved(trimmed)) return null;
  return trimmed;
}

// Whether a page's name is exactly one that can be used. (safeName(null) is null, so comparing the two says yes to it.)
const isSafeName = (name) => typeof name === 'string' && safeName(name) === name;

// "name.ext" split into its stem and extension (with the dot); a dot first is part of the stem.
function splitName(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' };
}

// A name made short enough to be taken, with room for a number (-9999): the
// stem is cut by whole characters and the extension kept. Generated clips have
// long names, and a name that was too long used to be refused only after a
// whole export had been made (code review 2026-11-22).
const FIT = 114;
function fit(name) {
  if (typeof name !== 'string' || name.trim().length <= FIT) return name;
  const { stem, ext } = splitName(name.trim());
  const keep = ext.length <= 16 ? ext : '';
  return Array.from(keep ? stem : name.trim()).slice(0, FIT - keep.length).join('').replace(/[. ]+$/, '') + keep;
}

// Whether no folder or file on the way from `base` down to `target` is a link
// (a symbolic link or a junction): a link inside the projects folder would
// lead reads and writes somewhere else (security review 2026-11-22). `base`
// itself, chosen by John, is not checked; a part that does not exist yet is fine.
function linkFree(base, target) {
  const from = path.resolve(base);
  const rel = path.relative(from, path.resolve(target));
  // Out of the folder is a first part that is "..", not a name that starts with two dots ("..intro.wav").
  if (rel.split(path.sep)[0] === '..' || path.isAbsolute(rel)) return false;
  let at = from;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    let stat;
    try {
      stat = fs.lstatSync(at);
    } catch (err) {
      return true; // not there yet: nothing below it is either
    }
    if (stat.isSymbolicLink()) return false;
  }
  return true;
}

// The n-th candidate for a name: the name itself, then stem-2.ext, stem-3.ext and so on.
function numbered(name, n) {
  if (n === 1) return name;
  const { stem, ext } = splitName(name);
  return stem + '-' + n + ext;
}

// Writes `bytes` into `dir` under `name`, or the first numbered name that is
// free, and never over a file that is there: the file is created with 'wx', so
// a name taken between the check and the write is passed over too. Returns the
// name used. Throws when every name up to -9999 is taken.
function writeNew(dir, name, bytes) {
  const clean = safeName(fit(name));
  if (!clean) throw new Error('"' + name + '" is not a name a file can have');
  for (let n = 1; n <= MAX_NUMBER; n++) {
    const candidate = numbered(clean, n);
    try {
      fs.writeFileSync(path.join(dir, candidate), bytes, { flag: 'wx' });
      return candidate;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('Every name from ' + clean + ' to ' + numbered(clean, MAX_NUMBER) + ' is taken in ' + dir);
}

// A new folder in `dir` named `name`, or the first numbered name that is free. Returns the name used.
function makeFolder(dir, name) {
  const clean = safeName(name);
  if (!clean) throw new Error('"' + name + '" is not a name a folder can have');
  for (let n = 1; n <= MAX_NUMBER; n++) {
    const candidate = n === 1 ? clean : clean + '_' + n;
    try {
      fs.mkdirSync(path.join(dir, candidate));
      return candidate;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('Every folder name from ' + clean + ' to ' + clean + '_' + MAX_NUMBER + ' is taken in ' + dir);
}

// A new folder in `dir` named base_1, or base_2 when that is taken, and so on:
// each export of PNG frames gets a folder of its own. Returns the name used.
function makeNumberedFolder(dir, base) {
  const clean = safeName(fit(base));
  if (!clean) throw new Error('"' + base + '" is not a name a folder can have');
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; n <= MAX_NUMBER; n++) {
    const candidate = clean + '_' + n;
    try {
      fs.mkdirSync(path.join(dir, candidate));
      return candidate;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('Every folder name from ' + clean + '_1 to ' + clean + '_' + MAX_NUMBER + ' is taken in ' + dir);
}

// Writes a file whole or not at all: a write that fails halfway leaves the old file as it was. The bytes are on the disk before the
// file takes its name, since a computer that stops may keep a new name and not what Windows still held for it.
function writeWhole(file, bytes) {
  const temp = file + '.' + process.pid + '.' + Date.now() + '.part';
  try {
    fs.writeFileSync(temp, bytes, { flush: true });
    fs.renameSync(temp, file);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
}

// What a file is: its size in bytes and the SHA-256 of its content (hex).
function fingerprint(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1 << 20);
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return { size: fs.statSync(file).size, sha256: hash.digest('hex') };
}

// Copies `source` into `dir` under its own name (numbered if the name is taken
// by another file), unless a file with the same fingerprint is already there:
// then that file's name is given back and nothing is copied. `known` is a list
// of { name, size, sha256 } for the files already in `dir` (what the project
// file says); the folder is not hashed in full each time. Returns
// { name, size, sha256, copied }.
function copyIn(dir, source, known) {
  const print = fingerprint(source);
  // A known name is a plain file name in `dir` whose content really is the
  // source's: the list comes from the page, so it is checked, not trusted
  // (code and security review 2026-11-22).
  const same = (known || []).find((k) => k && k.size === print.size && k.sha256 === print.sha256
    && isSafeName(k.name) && matches(path.join(dir, k.name), print));
  if (same) return { name: same.name, ...print, copied: false };
  const name = writeNew(dir, path.basename(source), fs.readFileSync(source));
  return { name, ...print, copied: true };
}

// Whether `file` is `root` itself or inside it, once both are resolved.
function inside(root, file) {
  const base = path.resolve(root);
  const full = path.resolve(file);
  return full === base || full.startsWith(base + path.sep);
}

// Whether the file at `file` is still the one with fingerprint `print`: a
// missing file, another size or other content are all "no".
function matches(file, print) {
  try {
    if (fs.statSync(file).size !== print.size) return false;
    return fingerprint(file).sha256 === print.sha256;
  } catch (err) {
    return false;
  }
}

// A part of a file that is too large to read whole. It is shorter when the file ends in it.
async function readPart(file, from, length) {
  if (!Number.isSafeInteger(from) || from < 0 || !Number.isInteger(length) || length < 1 || length > MOST_PART) throw new Error('There is no such part of ' + path.basename(file));
  const gone = (err) => { throw err.code === 'ENOENT' ? new Error(path.basename(file) + ' is not there any more') : err; };
  const out = new Uint8Array(length), opened = await fs.promises.open(file, 'r').catch(gone); // (a slow disk must not hold up every window)
  try {
    let count = 0;
    for (let n = -1; count < length && n !== 0; count += n) n = (await opened.read(out, count, length - count, from + count)).bytesRead;
    return count < length ? out.slice(0, count) : out;
  } finally {
    await opened.close();
  }
}

module.exports = {
  MOST_PART, readPart,
  MAX_NUMBER, safeName, isSafeName, splitName, numbered, fit, linkFree, writeNew, makeFolder, makeNumberedFolder, writeWhole,
  fingerprint, copyIn, inside, matches, reserved,
};

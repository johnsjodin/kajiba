'use strict';
// Kajiba's error logs (John, 2026-12-09: "Fel som kommer från motorn ... borde kanske loggas så man kan felsöka dem", a tab for
// ComfyUI's errors and one for Bloom's, "Logga med datum och klockslag", the app's log empty each day and the files kept on disk).
// One file a day for each kind, in logs/ of the settings folder (comfyui-2026-12-09.log); each entry its date and time and the
// text, newest last. Help > Error log shows today's (shared/help-menu.js); the files of other days stay where they are.
const fs = require('fs');
const path = require('path');

const KINDS = ['comfyui', 'cut', 'bloom', 'wave'];
const MAX_DAY = 1024 * 1024; // a day's file stops here, with a line that says so: an error in a loop cannot fill the disk
const MAX_ENTRY = 20000;     // characters of one entry; the rest is cut, and the entry says how much

const two = (n) => String(n).padStart(2, '0');
const day = (when) => when.getFullYear() + '-' + two(when.getMonth() + 1) + '-' + two(when.getDate());
const stamp = (when) => day(when) + ' ' + two(when.getHours()) + ':' + two(when.getMinutes()) + ':' + two(when.getSeconds());

const isKind = (kind) => KINDS.includes(kind);
function fileOf(dir, kind, when) {
  if (!isKind(kind)) throw new Error('Kajiba has no log called ' + String(kind));
  return path.join(dir, kind + '-' + day(when) + '.log');
}

// One entry: "[2026-12-09 14:03:12] text", and a blank line after.
function entry(text, when) {
  const body = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
  const cut = body.length > MAX_ENTRY ? body.slice(0, MAX_ENTRY) + '\n(cut: ' + (body.length - MAX_ENTRY) + ' more characters)' : body;
  return '[' + stamp(when) + '] ' + cut + '\n\n';
}

const FULL = 'The log is full for today: later errors are not written.';
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
// The day's file ends with FULL once an entry did not fit.
function full(file, size) {
  if (!size) return false;
  const tail = Buffer.alloc(Math.min(size, 200));
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, tail, 0, tail.length, size - tail.length); } finally { fs.closeSync(fd); }
  return tail.toString('utf8').includes(FULL);
}

// Adds an entry to the kind's file of the day; false when the day's file is full.
function append(dir, kind, text, when = new Date()) {
  const file = fileOf(dir, kind, when);
  const size = sizeOf(file);
  if (full(file, size)) return false;
  fs.mkdirSync(dir, { recursive: true });
  const line = entry(text, when), note = entry(FULL, when);
  // Room is kept for the note, so the file never passes MAX_DAY.
  if (size + Buffer.byteLength(line) + Buffer.byteLength(note) > MAX_DAY) {
    fs.appendFileSync(file, note);
    return false;
  }
  fs.appendFileSync(file, line);
  return true;
}

// The kind's entries of the day, or '' when there are none.
function read(dir, kind, when = new Date()) {
  try {
    return fs.readFileSync(fileOf(dir, kind, when), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

// The last `lines` lines of a program's output file (ComfyUI's comfy.log), for the entry when it stopped; '' when there is none.
function tail(file, lines = 40, bytes = 16384) {
  let text;
  try {
    const size = fs.statSync(file).size, start = Math.max(0, size - bytes), buf = Buffer.alloc(size - start);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    text = buf.toString('utf8');
  } catch {
    return '';
  }
  return text.replace(/\r\n?/g, '\n').trimEnd().split('\n').slice(-lines).join('\n');
}

module.exports = { KINDS, MAX_DAY, MAX_ENTRY, isKind, fileOf, entry, append, read, tail };

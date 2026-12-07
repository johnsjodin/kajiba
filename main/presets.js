// Wave's presets that one has saved, in the app's settings folder, so that every project has them: one folder for
// each, <dir>/<kind>/<name>/, with preset.json and its sounds beside it (sound-1.wav and on). A page can
// only reach them by kind and name. Node's fs only, tested in node.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Files = require('./files.js');

const KINDS = ['synth', 'sampler', 'drums'];
const FILE = 'preset.json';
// The same limits when one is saved and when it is opened. The largest preset.json Wave can make is far below
// this (tests/presets.test.js in Wave), and the sounds are as much as can be open in Wave, as 16-bit files.
const MAX_FILE = 1024 * 1024;
const MAX_BYTES = 1024 * 1024 * 1024 + 64 * 1024; // all of its sounds together
const MAX_SOUNDS = 576; // a sampler's zones (in all its layers) and a kit's drums, as many as Wave's engine has room for (tests/presets.test.js in Wave)
const MAX_NAME = 75; // a song keeps 80 characters of "mine:" and the name
const SHORT_NAME = /~\d/; // another name for what is there already (projects.js)
const OLD = 24 * 3600 * 1000; // ms

const soundFile = (n) => 'sound-' + n + '.wav';
const isName = (name) => Files.isSafeName(name) && name.length <= MAX_NAME && !name.startsWith('.') && !SHORT_NAME.test(name);

function kindDir(dir, kind) {
  if (!KINDS.includes(kind)) throw new Error('No presets of the kind ' + String(kind));
  const full = path.join(dir, kind);
  if (!Files.linkFree(dir, full)) throw new Error('The presets folder is a link to somewhere else');
  return full;
}

// The folder of a preset. Throws when the name is not one it can have.
function folderOf(dir, kind, name) {
  const base = kindDir(dir, kind);
  if (!isName(name)) throw new Error('"' + String(name) + '" is not a name a preset can have');
  const full = path.join(base, name);
  if (!Files.linkFree(dir, full)) throw new Error(name + ' is a link to somewhere else');
  return full;
}

const isPreset = (folder) => fs.existsSync(path.join(folder, FILE));

// Their names, in order. What is not a preset, or has a name that none can have, is left out.
function list(dir, kind) {
  const base = kindDir(dir, kind);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isName(entry.name) && isPreset(path.join(base, entry.name)))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }));
}

const isThere = (dir, file) => Files.linkFree(dir, file) && fs.existsSync(file);

// What a preset is: { text (of preset.json), sounds (how many it has: sound-1.wav and on) }. The page reads the text
// itself: an object with a million parts took the page 25 seconds to be given (security review 2026-11-29).
function read(dir, kind, name) {
  const folder = folderOf(dir, kind, name), file = path.join(folder, FILE);
  if (!isThere(dir, file)) throw new Error('There is no preset called ' + name);
  if (fs.statSync(file).size > MAX_FILE) throw new Error(name + ' is too large to be a preset');
  let sounds = 0, bytes = 0;
  while (sounds < MAX_SOUNDS && isThere(dir, path.join(folder, soundFile(sounds + 1)))) {
    bytes += fs.statSync(path.join(folder, soundFile(sounds + 1))).size;
    if (bytes > MAX_BYTES) throw new Error('The sounds of ' + name + ' are too large to be opened');
    sounds++;
  }
  return { text: fs.readFileSync(file, 'utf8'), sounds };
}

// The bytes of one of its sounds, the first one being 1.
function sound(dir, kind, name, n) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SOUNDS) throw new Error('No such sound in ' + name);
  const file = path.join(folderOf(dir, kind, name), soundFile(n));
  if (!isThere(dir, file)) throw new Error('Sound ' + n + ' of ' + name + ' is missing');
  if (fs.statSync(file).size > MAX_BYTES) throw new Error('Sound ' + n + ' of ' + name + ' is too large to be opened');
  return new Uint8Array(fs.readFileSync(file));
}

// ---- saving

// One thing is put in place or taken away at a time.
let last = Promise.resolve();
function inTurn(fn) {
  const mine = last.then(fn, fn);
  last = mine.catch(() => {});
  return mine;
}

// Whether a preset can be saved here. `replaces` is whether the page knows that it replaces one, and it is looked at again
// right before that: another Kajiba may have saved one since the page looked.
function check(folder, name, replaces) {
  if (!fs.existsSync(folder)) return;
  if (!isPreset(folder)) throw new Error('There is a folder called ' + name + ' among your presets that is not a preset. It has been left as it is');
  if (replaces !== true) throw new Error('There is already a preset called ' + name);
}

// Gives a folder its name. Windows refuses that while something has a file in it open (a search or virus program, for
// a moment), so it is tried a few times. Then its files are copied, and the one that makes it a preset last.
const WAITS = [0, 50, 150, 400]; // ms
async function place(made, folder) {
  for (const wait of WAITS) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      fs.renameSync(made, folder);
      return;
    } catch (err) {
      if (fs.existsSync(folder)) throw err;
    }
  }
  fs.mkdirSync(folder);
  try {
    for (const name of fs.readdirSync(made).filter((one) => one !== FILE).concat(FILE)) fs.copyFileSync(path.join(made, name), path.join(folder, name), fs.constants.COPYFILE_EXCL);
  } catch (err) {
    fs.rmSync(folder, { recursive: true, force: true });
    throw err;
  }
  fs.rmSync(made, { recursive: true, force: true, maxRetries: 3 });
}

// What was being saved when the app was closed.
function sweep(base) {
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const full = path.join(base, entry.name);
    if (entry.isDirectory() && /^\.[0-9a-f-]{36}$/.test(entry.name) && Date.now() - fs.statSync(full).mtimeMs > OLD) fs.rmSync(full, { recursive: true, force: true });
  }
}

// Begins to save a preset. Its sounds are given one at a time, and it becomes a preset when all of it is there. Gives
// { addSound(bytes), finish(data, trash), cancel() }. One that is replaced is thrown away (`trash` is given
// its folder, under its own name), so that it can be found again. Before that the new one has a name in the
// list, so whatever happens at the last moment, it is there.
function begin(dir, kind, name, replaces = false) {
  const folder = folderOf(dir, kind, name), base = path.dirname(folder);
  check(folder, name, replaces);
  fs.mkdirSync(base, { recursive: true });
  sweep(base);
  let made = path.join(base, '.' + crypto.randomUUID()), sounds = 0, bytes = 0, open = true;
  fs.mkdirSync(made);
  const cancel = () => {
    if (open) fs.rmSync(made, { recursive: true, force: true });
    open = false;
  };
  const going = () => { if (!open) throw new Error('That preset is not being saved any more'); };

  function addSound(data) {
    going();
    if (!(data instanceof Uint8Array) || sounds >= MAX_SOUNDS) throw new Error('Those are not sounds a preset can have');
    bytes += data.byteLength;
    if (bytes > MAX_BYTES) throw new Error('Its sounds are too large to be saved as a preset');
    fs.writeFileSync(path.join(made, soundFile(sounds + 1)), data, { flag: 'wx' });
    sounds++;
  }

  async function finish(data, trash) {
    going();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('That is not a preset');
    const text = JSON.stringify(data, null, 1) + '\n';
    if (Buffer.byteLength(text) > MAX_FILE) throw new Error('The preset is too large to be saved');
    fs.writeFileSync(path.join(made, FILE), text, { flag: 'wx' });
    if (!fs.existsSync(folder)) {
      await place(made, folder);
      open = false;
      return;
    }
    check(folder, name, replaces);
    const shown = nextName(base, name);
    await place(made, path.join(base, shown));
    made = path.join(base, shown);
    await trash(folder);
    open = false; // from here on it must never be taken away
    try {
      await place(made, folder);
    } catch (err) {
      throw new Error(err.message + '. It is saved as ' + shown + ', and the old one is in the Recycle Bin');
    }
  }

  return {
    addSound,
    cancel,
    finish: (data, trash) => inTurn(() => finish(data, trash)).catch((err) => {
      cancel();
      throw err;
    }),
  };
}

// A free name for the new one while the old one is still there.
function nextName(base, name) {
  for (let n = 1; n <= Files.MAX_NUMBER; n++) {
    const end = n === 1 ? ' (new)' : ' (new ' + n + ')', one = name.slice(0, MAX_NAME - end.length).trimEnd().replace(/\.+$/, '') + end;
    if (!fs.existsSync(path.join(base, one))) return one;
  }
  throw new Error('There are too many presets called ' + name);
}

const remove = (dir, kind, name, trash) => inTurn(async () => {
  const folder = folderOf(dir, kind, name);
  if (!isPreset(folder)) throw new Error('There is no preset called ' + name);
  await trash(folder);
});

module.exports = { KINDS, FILE, MAX_FILE, MAX_BYTES, MAX_SOUNDS, MAX_NAME, soundFile, list, read, sound, begin, remove };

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
const MAX_FILE = 4 * 1024 * 1024; // a preset.json is settings and names; this is far above any real one
const MAX_BYTES = 1024 * 1024 * 1024; // one of its sounds
const MAX_SOUNDS = 192; // all of a sampler's or a kit's, and more
const SHORT_NAME = /~\d/; // another name for what is there already (projects.js)

const soundFile = (n) => 'sound-' + n + '.wav';

function kindDir(dir, kind) {
  if (!KINDS.includes(kind)) throw new Error('No presets of the kind ' + String(kind));
  const full = path.join(dir, kind);
  if (!Files.linkFree(dir, full)) throw new Error('The presets folder is a link to somewhere else');
  return full;
}

// The folder of a preset. Throws when the name is not one it can have.
function folderOf(dir, kind, name) {
  const base = kindDir(dir, kind);
  if (typeof name !== 'string' || Files.safeName(name) !== name || name.startsWith('.') || SHORT_NAME.test(name)) throw new Error('"' + String(name) + '" is not a name a preset can have');
  const full = path.join(base, name);
  if (!Files.linkFree(dir, full)) throw new Error(name + ' is a link to somewhere else');
  return full;
}

// Their names, in order. A folder that is not a preset is left out.
function list(dir, kind) {
  const base = kindDir(dir, kind);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && fs.existsSync(path.join(base, entry.name, FILE)))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }));
}

const isThere = (dir, file) => Files.linkFree(dir, file) && fs.existsSync(file);

// What a preset is: { data (preset.json, parsed), sounds (how many it has: sound-1.wav and on) }.
function read(dir, kind, name) {
  const folder = folderOf(dir, kind, name), file = path.join(folder, FILE);
  if (!isThere(dir, file)) throw new Error('There is no preset called ' + name);
  if (fs.statSync(file).size > MAX_FILE) throw new Error(name + ' is too large to be a preset');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(name + ' cannot be read: ' + err.message);
  }
  let sounds = 0;
  while (sounds < MAX_SOUNDS && isThere(dir, path.join(folder, soundFile(sounds + 1)))) sounds++;
  return { data, sounds };
}

// The bytes of one of its sounds, the first one being 1.
function sound(dir, kind, name, n) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_SOUNDS) throw new Error('No such sound in ' + name);
  const file = path.join(folderOf(dir, kind, name), soundFile(n));
  if (!isThere(dir, file)) throw new Error('Sound ' + n + ' of ' + name + ' is missing');
  if (fs.statSync(file).size > MAX_BYTES) throw new Error('Sound ' + n + ' of ' + name + ' is too large to open');
  return new Uint8Array(fs.readFileSync(file));
}

// Saves a preset, whole or not at all. One with the same name is thrown away first (`trash` is given its folder), so
// that it can be found again. Gives the name it has.
async function save(dir, kind, name, data, sounds, trash) {
  const folder = folderOf(dir, kind, name), base = path.dirname(folder);
  const text = JSON.stringify(data, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_FILE) throw new Error('The preset is too large to be saved');
  if (!Array.isArray(sounds) || sounds.length > MAX_SOUNDS || !sounds.every((one) => one instanceof Uint8Array)) throw new Error('Those are not sounds a preset can have');
  fs.mkdirSync(base, { recursive: true });
  const made = path.join(base, '.' + crypto.randomUUID());
  try {
    fs.mkdirSync(made);
    sounds.forEach((bytes, i) => fs.writeFileSync(path.join(made, soundFile(i + 1)), bytes));
    fs.writeFileSync(path.join(made, FILE), text);
    if (fs.existsSync(folder)) await trash(folder);
    fs.renameSync(made, folder);
  } catch (err) {
    fs.rmSync(made, { recursive: true, force: true });
    throw err;
  }
  return name;
}

async function remove(dir, kind, name, trash) {
  const folder = folderOf(dir, kind, name);
  if (!fs.existsSync(path.join(folder, FILE))) throw new Error('There is no preset called ' + name);
  await trash(folder);
}

module.exports = { KINDS, FILE, MAX_FILE, MAX_SOUNDS, soundFile, list, read, sound, save, remove };

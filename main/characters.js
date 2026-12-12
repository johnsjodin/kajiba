// Bloom's characters on the disk (docs/character-generator.md): the library their bodies and parts come from, and the characters put together from
// it. The library is a folder anyone can put files in, so what a file may say is checked (editors/bloom/src/char-library.js), a picture's size is read
// from its header before it is given to a page to unpack, and a link to somewhere else is not followed. Node's fs only, tested in node.
'use strict';
const fs = require('fs');
const path = require('path');
const Files = require('./files.js');
const Png = require('./png.js');
const Library = require('../editors/bloom/src/char-library.js');

const SAVED = 'saved'; // in the library's folder: the characters saved with no project open
const FOLDER = 'characters'; // in a project's image folder
const MOST = { json: 256 * 1024, picture: 2 * 1024 * 1024, bodies: 64, parts: 2000, saved: 1000 }; // parts: for all the bodies together

function read(root, file, most) {
  if (!Files.linkFree(root, file)) throw new Error(path.basename(file) + ' is a link to somewhere else');
  if (!fs.existsSync(file)) throw new Error(path.basename(file) + ' is not there');
  const { size } = fs.statSync(file);
  if (size > most) throw new Error(path.basename(file) + ' is too large');
  return fs.readFileSync(file);
}
function readJson(root, file) {
  const text = read(root, file, MOST.json).toString('utf8').replace(/^﻿/, '');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(path.basename(file) + ' is not a file Kajiba can read');
  }
}
// The folders in `dir`, by name, that can be a body's or a part's; none when it is not there.
function foldersIn(root, dir, most) {
  if (!Files.linkFree(root, dir) || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && Library.isId(e.name)).map((e) => e.name).sort().slice(0, most);
}

const bodyFolder = (root, body) => path.join(root, 'bodies', body);
const partFolder = (root, body, part) => path.join(root, 'parts', body, part);
const readBody = (root, body) => Library.body(readJson(root, path.join(bodyFolder(root, body), 'body.json')), body);
const readPart = (root, body, part) => Library.part(readJson(root, path.join(partFolder(root, body, part), 'part.json')), part, body);

// Everything in the library: { bodies, parts, broken }, where broken says in words what could not be read and why.
function list(root, most = MOST) {
  const out = { bodies: [], parts: [], broken: [] };
  const take = (to, name, one) => { try { to.push(one()); } catch (err) { out.broken.push(name + ': ' + err.message); } };
  for (const body of foldersIn(root, path.join(root, 'bodies'), most.bodies)) take(out.bodies, body, () => readBody(root, body));
  for (const { id: body } of out.bodies) {
    for (const part of foldersIn(root, path.join(root, 'parts', body), most.parts - out.parts.length)) take(out.parts, part, () => readPart(root, body, part));
  }
  return out;
}

// The pictures of a body (part null) or of a part for one animation, as they lie in the library: [{ file, kind, bytes }] (char-library.js files),
// or the one picture of a held thing, whatever the animation. One that is missing, or has not the size it must have, stops it all: half a figure is
// worse than a sentence.
function pictures(root, body, part, animation) {
  if (!Library.isId(body) || (part !== null && !Library.isId(part))) throw new Error('There is no such part');
  const own = readBody(root, body), item = part ? readPart(root, body, part) : own, folder = part ? partFolder(root, body, part) : bodyFolder(root, body);
  const wanted = Library.files(item, own).filter((want) => item.held || want.animation === animation);
  if (!wanted.length) throw new Error(item.name + ' is not drawn for that animation');
  return wanted.map((want) => {
    const bytes = read(root, path.join(folder, want.file), MOST.picture), said = item.name + ': ' + want.file;
    if (!Png.isPng(bytes) || bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') throw new Error(said + ' is not a PNG picture');
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!Library.fits(want, width, height)) throw new Error(`${said} is ${width} × ${height} pixels, which is not the size it must have`);
    return { file: want.file, kind: want.kind || 'held', bytes: new Uint8Array(bytes) };
  });
}

// The characters saved in `dir`, newest first: { characters: [checked json], broken }. A character is called what its file is called, so that one
// renamed in File Explorer is saved over itself. base: the folder `dir` is in, from which no link leads.
function saved(base, dir) {
  const out = { characters: [], broken: [] };
  if (!Files.linkFree(base, dir) || !fs.existsSync(dir)) return out;
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && /\.json$/i.test(e.name))
    .map((e) => ({ name: e.name, time: fs.statSync(path.join(dir, e.name)).mtimeMs })).sort((a, b) => b.time - a.time).slice(0, MOST.saved);
  for (const { name } of files) {
    try {
      const { stem } = Files.splitName(name), one = Library.character({ ...readJson(base, path.join(dir, name)), name: stem });
      if (one.name !== stem) throw new Error('its name begins or ends with a space: rename the file'); // Save would write over the one without the space
      out.characters.push(one);
    } catch (err) {
      out.broken.push(err.message.startsWith(name) ? err.message : name + ': ' + err.message);
    }
  }
  return out;
}

// Saves a character under its name. One that is there already is replaced only with `replace`; without, nothing is written and the answer is
// { taken: true }. Else { name, file }.
function save(base, dir, json, replace) {
  const character = Library.character(json);
  if (Files.reserved(character.name)) throw new Error('Windows keeps the name ' + character.name + ' for itself: choose another one');
  if (!Files.isSafeName(character.name)) throw new Error('"' + character.name + '" cannot be a file name: leave out < > : " / \\ | ? * and a dot at the end');
  const file = path.join(dir, character.name + '.json');
  if (!Files.linkFree(base, file)) throw new Error('The folder of the characters is a link to somewhere else');
  if (fs.existsSync(file) && replace !== true) return { taken: true };
  fs.mkdirSync(dir, { recursive: true });
  Files.writeWhole(file, JSON.stringify(character, null, 2) + '\n');
  return { name: character.name, file };
}

module.exports = { SAVED, FOLDER, MOST, list, pictures, saved, save };

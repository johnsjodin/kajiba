// Builds a library of characters (editors/bloom/src/char-library.js says what is in one) from colour-coded drawings.
//   node tools/characters.js <source folder> <library folder>
// The source folder has source.json and the pictures it names:
//   { body: { id, name, tall, withoutRow, colours, materials, standing: { side, front, back },
//             animations: { <id>: { name, ms, bob, scale: { side: { ground, inv }, front }, size: [width, height], side: [file], front: [file] } } },
//     parts: [{ id, name, slot, kind, colours, dark, materials, of, legs, parts, pictures, grip }] }
// kind: 'clothes' and 'hanging' have pictures for each animation ({ <id>: { side, front, back } }), 'hat', 'helmet', 'hair' and 'beard' one for each
// direction ({ side, front, back }), 'eyes' none, and 'held' one picture of the thing, pixel for pixel, with its grip.
// The pictures are PNG, read and written with FFmpeg (main/ffmpeg.js). Everything is made before anything is written; then each item's pictures are
// replaced, and one it no longer has is taken away: they are made here, never edited.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const src = path.join(__dirname, '..', 'editors', 'bloom', 'src');
const Build = require(path.join(src, 'char-build.js'));
const { isPng } = require(path.join(__dirname, '..', 'main', 'png.js'));
const Library = require(path.join(src, 'char-library.js'));

// The body and its parts, ready to write: [{ folder, json, sheets: { <file>: picture } }]. read(file, [width, height] or null) gives a picture.
function build(source, read) {
  check(source);
  const { body: from, parts } = source, size = from.size, views = (files, at) => Object.fromEntries(Object.entries(files).map(([view, file]) => [view, read(file, at)]));
  const head = Build.heads(views(from.standing, size), from.colours, from.tall, from.withoutRow ?? null), moving = {}, out = [];
  const json = { kajiba: 'body', version: Library.VERSION, id: from.id, name: from.name, tall: from.tall, materials: from.materials, animations: {} }, sheets = {};
  for (const [id, a] of Object.entries(from.animations)) {
    moving[id] = Build.animate({ ...a, side: a.side.map((f) => read(f, a.size)), front: a.front.map((f) => read(f, a.size)) }, head, from.colours);
    const made = Build.bodySheet(moving[id], from.materials.map((m) => m.ramp));
    json.animations[id] = { name: a.name, ms: a.ms, hands: made.hands };
    sheets[`${id}.png`] = made.sheet;
  }
  const checked = Library.body(json);
  out.push({ folder: path.join('bodies', from.id), json: checked, sheets });
  const still = moving.stand, standing = { side: still.rows[2][0].map, front: still.rows[0][0].map, back: still.rows[3][0].map };
  for (const part of parts) {
    const item = { kajiba: 'part', version: Library.VERSION, id: part.id, name: part.name, body: from.id, slot: part.slot, materials: part.materials }, files = {};
    if (part.kind === 'held') {
      item.held = { grip: part.grip };
      files['held.png'] = read(part.pictures, null);
    } else {
      item.animations = [];
      for (const [id, a] of Object.entries(from.animations)) {
        let made;
        if (part.kind === 'eyes') made = Build.eyes(part, head, moving[id]);
        else if (part.kind === 'clothes' || part.kind === 'hanging') {
          if (!part.pictures[id]) continue;
          made = Build.worn(part, Object.fromEntries(Object.entries(part.pictures[id]).map(([view, list]) => [view, list.map((f) => read(f, a.size))])), moving[id]);
        } else made = Build.onHead(part, views(part.pictures, size), head, standing, moving[id]);
        item.animations.push(id);
        files[`${id}.png`] = made.sheet;
        for (const more of ['over', 'hides']) if (made[more]) { item[more] = true; files[`${id}.${more}.png`] = made[more]; }
      }
    }
    out.push({ folder: path.join('parts', from.id, part.id), json: Library.part(item), sheets: files });
  }
  return out;
}

// What the rules take for granted about a source, said in words.
function check({ body, parts }) {
  const need = (ok, what) => { if (!ok) throw new Error(what); };
  need(body.materials.length === 2, 'The body needs two materials: skin and shorts.');
  need(body.animations.stand, 'The body needs the animation stand.');
  for (const [id, a] of Object.entries(body.animations)) {
    const n = a.ms.length, list = (l) => Array.isArray(l) && (l.length === n || (n % 2 === 0 && l.length === n / 2));
    need(a.side.length === n && list(a.front), `${id} needs a picture from the side for each step, and from the front for each or for half of them.`);
    need(a.bob === undefined || (a.bob.length === n && a.bob.every((dy) => Number.isInteger(dy) && dy >= 0 && dy < 8)), `The bob of ${id} is not right.`);
  }
  need(Array.isArray(parts), 'There is no list of parts.');
}

function main([sourceFolder, libraryFolder]) {
  if (!sourceFolder || !libraryFolder) throw new Error('node tools/characters.js <source folder> <library folder>');
  const tools = require(path.join(__dirname, '..', 'main', 'ffmpeg.js')).locate();
  if (!tools) throw new Error('FFmpeg was not found.');
  const run = (args, input) => execFileSync(tools.ffmpeg, ['-v', 'error', ...args], { input, maxBuffer: 2 ** 30, windowsHide: true });
  const png = ({ data, width, height }) => run(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', 'pipe:0', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], Buffer.from(data));
  const seen = new Map();
  const read = (name, size) => {
    const file = path.resolve(sourceFolder, name), inside = path.relative(path.resolve(sourceFolder), file);
    if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`${name} is not in the source folder.`);
    const bytes = fs.readFileSync(file);
    if (!isPng(bytes)) throw new Error(`${name} is not a PNG.`);
    const [width, height] = size || [bytes.readUInt32BE(16), bytes.readUInt32BE(20)], key = [name, width, height].join(); // a PNG's header
    if (!seen.has(key)) seen.set(key, { data: new Uint8Array(run(['-f', 'png_pipe', '-i', 'pipe:0', '-vf', `scale=${width}:${height}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], bytes)), width, height });
    return seen.get(key);
  };
  const items = build(JSON.parse(fs.readFileSync(path.join(sourceFolder, 'source.json'), 'utf8')), read);
  for (const item of items) item.files = Object.entries(item.sheets).map(([file, sheet]) => [file, png(sheet)]);
  for (const { folder, json, files } of items) {
    const to = path.join(libraryFolder, folder), names = files.map(([file]) => file);
    fs.mkdirSync(to, { recursive: true });
    for (const old of fs.readdirSync(to)) if (old.endsWith('.png') && !names.includes(old)) fs.rmSync(path.join(to, old));
    for (const [file, bytes] of files) fs.writeFileSync(path.join(to, file), bytes);
    fs.writeFileSync(path.join(to, json.kajiba + '.json'), JSON.stringify(json) + '\n');
    console.log(folder, names.join(' '));
  }
}

module.exports = { build, main };
if (require.main === module) main(process.argv.slice(2));

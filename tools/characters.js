// Builds a library of characters (editors/bloom/src/char-library.js says what is in one) from colour-coded drawings.
//   node tools/characters.js <source folder> <library folder>
// The source folder has source.json and the pictures it names:
//   { body: { id, name, tall, withoutRow, colours, materials, standing: { side, front, back },
//             animations: { <id>: { name, ms, bob, scale: { side: { ground, inv }, front }, size: [width, height], side: [file], front: [file] } } },
//     parts: [{ id, name, slot, kind, colours, dark, materials, of, legs, parts, pictures, grip }] }
// kind: 'clothes' and 'hanging' have pictures for each animation ({ <id>: { side, front, back } }), 'hat', 'helmet', 'hair' and 'beard' one for each
// direction ({ side, front, back }), 'eyes' none, and 'held' one picture of the thing, pixel for pixel, with its grip.
// The pictures are read and written with FFmpeg (main/ffmpeg.js). The library's files are replaced: they are made, never edited, here.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const src = path.join(__dirname, '..', 'editors', 'bloom', 'src');
const Build = require(path.join(src, 'char-build.js'));
const Library = require(path.join(src, 'char-library.js'));

// The body and its parts, ready to write: [{ folder, json, sheets: { <file>: picture } }]. read(file, [width, height] or null) gives a picture.
function build(source, read) {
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

function main([sourceFolder, libraryFolder]) {
  if (!sourceFolder || !libraryFolder) throw new Error('node tools/characters.js <source folder> <library folder>');
  const tools = require(path.join(__dirname, '..', 'main', 'ffmpeg.js')).locate();
  if (!tools) throw new Error('FFmpeg was not found.');
  const run = (args, input) => execFileSync(tools.ffmpeg, ['-v', 'error', '-y', ...args], { input, maxBuffer: 2 ** 30, windowsHide: true });
  const sizeOf = (file) => { const b = fs.readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; }; // a PNG's header
  const seen = new Map();
  const read = (name, size) => {
    const file = path.join(sourceFolder, name), [width, height] = size || sizeOf(file), key = name + width;
    if (!seen.has(key)) seen.set(key, { data: new Uint8Array(run(['-i', file, '-vf', `scale=${width}:${height}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])), width, height });
    return seen.get(key);
  };
  for (const { folder, json, sheets } of build(JSON.parse(fs.readFileSync(path.join(sourceFolder, 'source.json'), 'utf8')), read)) {
    const to = path.join(libraryFolder, folder);
    fs.mkdirSync(to, { recursive: true });
    for (const [file, { data, width, height }] of Object.entries(sheets)) run(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', '-', '-frames:v', '1', path.join(to, file)], Buffer.from(data));
    fs.writeFileSync(path.join(to, json.kajiba + '.json'), JSON.stringify(json) + '\n');
    console.log(folder, Object.keys(sheets).join(' '));
  }
}

module.exports = { build };
if (require.main === module) main(process.argv.slice(2));

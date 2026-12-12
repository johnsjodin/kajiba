// tools/characters.js from files to files, with FFmpeg: the little doll's drawings as PNG in a folder, a library in another.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { main, build } = require('../tools/characters.js');
const { locate } = require('../main/ffmpeg.js');
const Doll = require('../editors/bloom/tests/char-doll.js');

const { ffmpeg } = locate();
const run = (args, input) => execFileSync(ffmpeg, ['-v', 'error', ...args], { input, windowsHide: true, maxBuffer: 2 ** 28 });
const png = ({ data, width, height }) => run(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', 'pipe:0', '-f', 'image2pipe', '-c:v', 'png', '-'], Buffer.from(data));

// The doll, standing, with a hat and a staff, and its pictures as files.
function folders(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-characters-')), from = path.join(dir, 'source'), to = path.join(dir, 'library');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(from);
  const plan = Doll.source(), size = plan.body.size;
  plan.parts = plan.parts.filter((part) => ['hat', 'staff'].includes(part.id));
  const text = (name) => name + '.png', all = (value) => (typeof value === 'string' ? text(value) : Array.isArray(value) ? value.map(all) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, all(v)])));
  for (const name of ['front', 'side', 'walk-front', 'walk-side-0', 'walk-side-1', 'hat', 'staff']) fs.writeFileSync(path.join(from, text(name)), png(Doll.read(name, size)));
  const built = build(plan, Doll.read), filed = JSON.parse(JSON.stringify(plan));
  filed.body.standing = all(filed.body.standing);
  for (const a of Object.values(filed.body.animations)) Object.assign(a, { side: all(a.side), front: all(a.front) });
  for (const part of filed.parts) part.pictures = all(part.pictures);
  const save = () => fs.writeFileSync(path.join(from, 'source.json'), JSON.stringify(filed));
  save();
  return { from, to, filed, built, save };
}
const quietly = (work) => { const log = console.log; console.log = () => {}; try { return work(); } finally { console.log = log; } };

test('the files hold the same pixels as the rules made, and a picture an item no longer has goes', (t) => {
  const { from, to, built } = folders(t), hat = path.join(to, 'parts', 'doll', 'hat');
  fs.mkdirSync(hat, { recursive: true });
  fs.writeFileSync(path.join(hat, 'walk.over.png'), 'old');
  fs.writeFileSync(path.join(hat, 'notes.txt'), 'mine');
  quietly(() => main([from, to]));
  for (const { folder, json, sheets } of built) {
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(to, folder, json.kajiba + '.json'), 'utf8')), json);
    for (const [file, sheet] of Object.entries(sheets)) assert.ok(run(['-i', path.join(to, folder, file), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']).equals(Buffer.from(sheet.data)), `${json.id} ${file}`);
  }
  assert.deepEqual(fs.readdirSync(hat).sort(), ['notes.txt', 'part.json', 'stand.hides.png', 'stand.png', 'walk.hides.png', 'walk.png']);
});

test('a picture outside the source folder, or that is not a PNG, stops it before anything is written', (t) => {
  const { from, to, filed, save } = folders(t);
  fs.writeFileSync(path.join(from, '..', 'outside.png'), fs.readFileSync(path.join(from, 'staff.png')));
  fs.writeFileSync(path.join(from, 'list.png'), 'ffconcat version 1.0\nfile staff.png\n');
  for (const [name, why] of [['../outside.png', /not in the source folder/], [path.join(from, '..', 'outside.png'), /not in the source folder/], ['list.png', /not a PNG/]]) {
    filed.parts.find((part) => part.id === 'staff').pictures = name;
    save();
    assert.throws(() => quietly(() => main([from, to])), why);
    assert.ok(!fs.existsSync(to));
  }
});

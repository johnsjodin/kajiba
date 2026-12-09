'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Files = require('../main/files.js');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a name from a page is one to use only when it is exactly that, and nothing that is no text is', () => {
  assert.deepEqual(['Ada', 'layers', 'a.png'].map(Files.isSafeName), [true, true, true]);
  assert.deepEqual([null, undefined, 7, {}, ['Ada'], '', ' Ada', 'Ada.', '..', 'a/b', 'con', 'x'.repeat(121)].map(Files.isSafeName), Array(12).fill(false));
  // Nobody compares the two in another place.
  const main = path.join(__dirname, '..', 'main');
  for (const file of fs.readdirSync(main).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(main, file), 'utf8').split('\n').filter((line) => !line.includes('const isSafeName =')).join('\n');
    assert.deepEqual(code.match(/safeName\([^()]*\) [!=]==.*/g), null, file);
  }
});

test('safeName takes what Windows takes and nothing else', () => {
  assert.equal(Files.safeName('Ada skrattar'), 'Ada skrattar');
  assert.equal(Files.safeName('  Ada  '), 'Ada', 'spaces round the name are taken away, not refused');
  assert.equal(Files.safeName('ada_laughing-0001.png'), 'ada_laughing-0001.png');
  assert.equal(Files.safeName('Åsa ränner'), 'Åsa ränner');
  for (const bad of ['', '   ', 'a/b', 'a\\b', '..', '.', 'a:b', 'what?', 'x*', 'a<b', 'tab\there', 'dot.', 'dot. ', 'con', 'CON.txt', 'aux.1.png', 'com1', 'LPT¹', 'x'.repeat(121), null, 7]) {
    assert.equal(Files.safeName(bad), null, JSON.stringify(bad));
  }
  assert.equal(Files.safeName('console.png'), 'console.png');
  assert.equal(Files.safeName('my.con.png'), 'my.con.png');
});

test('numbered gives the name, then stem-2.ext and on', () => {
  assert.equal(Files.numbered('a.png', 1), 'a.png');
  assert.equal(Files.numbered('a.png', 2), 'a-2.png');
  assert.equal(Files.numbered('a.b.png', 3), 'a.b-3.png');
  assert.equal(Files.numbered('noext', 2), 'noext-2');
  assert.equal(Files.numbered('.hidden', 2), '.hidden-2');
});

test('writeNew never writes over a file, and says when every name is taken', (t) => {
  const dir = tempDir(t);
  assert.equal(Files.writeNew(dir, 'a.png', 'one'), 'a.png');
  assert.equal(Files.writeNew(dir, 'a.png', 'two'), 'a-2.png');
  assert.equal(Files.writeNew(dir, 'A.png', 'three'), process.platform === 'win32' ? 'A-3.png' : 'A.png');
  assert.equal(fs.readFileSync(path.join(dir, 'a.png'), 'utf8'), 'one');
  assert.equal(fs.readFileSync(path.join(dir, 'a-2.png'), 'utf8'), 'two');
  assert.throws(() => Files.writeNew(dir, '../evil.png', 'x'), /not a name/);
  assert.throws(() => Files.writeNew(dir, 'nul.png', 'x'), /not a name/);
  fs.mkdirSync(path.join(dir, 'b.png'));
  assert.equal(Files.writeNew(dir, 'b.png', 'x'), 'b-2.png', 'a folder of that name counts as taken');
});

test('writeNew stops after -9999 without writing', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'f'), '');
  for (let n = 2; n <= Files.MAX_NUMBER; n++) fs.writeFileSync(path.join(dir, 'f-' + n), '');
  assert.throws(() => Files.writeNew(dir, 'f', 'x'), /Every name from f to f-9999 is taken/);
  assert.equal(fs.readdirSync(dir).length, Files.MAX_NUMBER);
});

test('makeFolder makes a new folder, numbered with _2 when the name is taken', (t) => {
  const dir = tempDir(t);
  assert.equal(Files.makeFolder(dir, 'ada_laughing'), 'ada_laughing');
  assert.equal(Files.makeFolder(dir, 'ada_laughing'), 'ada_laughing_2');
  assert.ok(fs.statSync(path.join(dir, 'ada_laughing_2')).isDirectory());
  assert.throws(() => Files.makeFolder(dir, 'a/b'), /not a name/);
});

test('a fingerprint is the size and the SHA-256 of the content', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'x.bin');
  fs.writeFileSync(file, 'abc');
  assert.deepEqual(Files.fingerprint(file), { size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
  const big = path.join(dir, 'big.bin');
  fs.writeFileSync(big, Buffer.alloc(3 * (1 << 20) + 5, 7));
  const print = Files.fingerprint(big);
  assert.equal(print.size, 3 * (1 << 20) + 5);
  assert.equal(print.sha256, require('crypto').createHash('sha256').update(fs.readFileSync(big)).digest('hex'), 'read in pieces, the same hash');
});

test('copyIn copies once per content, and numbers a different file of the same name', (t) => {
  const from1 = tempDir(t);
  const from2 = tempDir(t);
  const project = tempDir(t);
  fs.writeFileSync(path.join(from1, 'out.mp4'), 'first clip');
  fs.writeFileSync(path.join(from2, 'out.mp4'), 'second clip');
  const known = [];
  const a = Files.copyIn(project, path.join(from1, 'out.mp4'), known);
  assert.deepEqual([a.name, a.copied, a.size], ['out.mp4', true, 10]);
  known.push(a);
  const again = Files.copyIn(project, path.join(from1, 'out.mp4'), known);
  assert.deepEqual([again.name, again.copied], ['out.mp4', false], 'the same file twice is copied once');
  const b = Files.copyIn(project, path.join(from2, 'out.mp4'), known);
  assert.deepEqual([b.name, b.copied], ['out-2.mp4', true], 'another file of the same name gets a number');
  assert.equal(fs.readFileSync(path.join(project, 'out.mp4'), 'utf8'), 'first clip');
  assert.equal(fs.readFileSync(path.join(project, 'out-2.mp4'), 'utf8'), 'second clip');
  fs.rmSync(path.join(project, 'out.mp4'));
  const gone = Files.copyIn(project, path.join(from1, 'out.mp4'), known);
  assert.equal(gone.copied, true, 'a known file that is no longer there is copied again');
  // The known list comes from the page: a name whose content is something else, or a name that is a path, is not trusted.
  fs.writeFileSync(path.join(project, 'other.mp4'), 'another clip');
  const lied = Files.copyIn(project, path.join(from1, 'out.mp4'), [{ name: 'other.mp4', size: 10, sha256: a.sha256 }]);
  assert.equal(lied.copied, true, 'a known file with other content is not taken for the source');
  const outside = Files.copyIn(project, path.join(from1, 'out.mp4'), [{ name: '..\\' + path.basename(from1) + '\\out.mp4', size: 10, sha256: a.sha256 }]);
  assert.equal(outside.copied, true, 'a name that is a path is not looked at');
});

test('readPart reads a part of a file, as much of it as there is, without holding up the rest', async (t) => {
  const file = path.join(tempDir(t), 'large.sf2');
  fs.writeFileSync(file, Buffer.from(Array.from({ length: 200 }, (_, i) => i)));
  assert.deepEqual([...await Files.readPart(file, 10, 3)], [10, 11, 12]);
  assert.deepEqual([...await Files.readPart(file, 198, 10)], [198, 199]);
  assert.deepEqual([(await Files.readPart(file, 200, 5)).length, (await Files.readPart(file, 1e12, 5)).length, (await Files.readPart(file, 0, 200)).length], [0, 0, 200]);
  for (const [from, length] of [[-1, 5], [0.5, 5], [0, 0], [0, -1], [0, 1.5], [0, Files.MOST_PART + 1], [NaN, 5], ['0', 5], [0, '5'], [null, 5], [0, undefined], [2 ** 60, 1]]) {
    await assert.rejects(Files.readPart(file, from, length), /There is no such part of large\.sf2/, from + ' ' + length);
  }
  await assert.rejects(Files.readPart(file + 'x', 0, 5), /^Error: large\.sf2x is not there any more$/);
});

test('matches says whether a file is still the one fingerprinted', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'clip.mp4');
  fs.writeFileSync(file, 'frames');
  const print = Files.fingerprint(file);
  assert.equal(Files.matches(file, print), true);
  fs.writeFileSync(file, 'framez');
  assert.equal(Files.matches(file, print), false, 'same size, other content');
  fs.writeFileSync(file, 'frames and more');
  assert.equal(Files.matches(file, print), false, 'other size');
  fs.rmSync(file);
  assert.equal(Files.matches(file, print), false, 'gone');
});

// The first part of the way down is "..", out of the folder. A name that starts with two dots is in it (code review
// 2026-12-05: "..intro.wav" could never be read).
test('linkFree takes a name that starts with two dots, and nothing out of the folder', (t) => {
  const base = tempDir(t);
  fs.writeFileSync(path.join(base, '..intro.wav'), 'x');
  assert.equal(Files.linkFree(base, path.join(base, '..intro.wav')), true);
  assert.equal(Files.linkFree(base, path.join(base, '..sounds', 'a.wav')), true, 'a folder too, not there yet');
  assert.equal(Files.linkFree(base, base), true);
  for (const out of [path.join(base, '..'), path.join(base, '..', 'other'), path.join(base, '..', path.basename(base) + '-x', 'a.wav'), path.parse(base).root]) {
    assert.equal(Files.linkFree(base, out), false, out);
  }
});

test('inside tells a path in a folder from one outside it', () => {
  const root = path.resolve('/projects');
  assert.equal(Files.inside(root, path.join(root, 'Ada', 'video', 'a.mp4')), true);
  assert.equal(Files.inside(root, root), true);
  assert.equal(Files.inside(root, path.join(root, '..', 'other')), false);
  assert.equal(Files.inside(root, root + '-evil'), false, 'a sibling whose name starts the same');
});

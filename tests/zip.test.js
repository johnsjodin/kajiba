// main/zip.js: a zip read in memory, with zips made here (tests/helpers/make-zip.js) and one written by Windows' own tool.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const Zip = require('../main/zip.js');
const { makeZip } = require('./helpers/make-zip.js');

test('entries and their bytes, stored and deflated, with UTF-8 names', () => {
  const big = Buffer.from(JSON.stringify({ nodes: [], text: 'x'.repeat(5000) }));
  const zip = makeZip([{ name: 'flows/första.json', bytes: big }, { name: 'readme.txt', bytes: 'hi', store: true }]);
  const list = Zip.entries(zip);
  assert.deepStrictEqual(list.map((e) => [e.name, e.method, e.size]), [['flows/första.json', 8, big.length], ['readme.txt', 0, 2]]);
  assert.ok(Zip.read(zip, list[0], 1e6).equals(big));
  assert.strictEqual(Zip.read(zip, list[1], 1e6).toString(), 'hi');
});

test('a zip Windows wrote (Compress-Archive): its folder, its files, their bytes', () => {
  const zip = require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'zip', 'windows.zip'));
  const files = Zip.entries(zip).filter((e) => !e.name.endsWith('/'));
  assert.deepStrictEqual(files.map((e) => e.name.replace(/\\/g, '/')).sort(), ['flows/a.json', 'readme.txt']);
  const byName = (n) => files.find((e) => e.name.replace(/\\/g, '/') === n);
  assert.strictEqual(Zip.read(zip, byName('flows/a.json'), 1e6).toString(), '{"1":{"class_type":"KSampler","inputs":{"seed":1}}}');
  assert.strictEqual(Zip.read(zip, byName('readme.txt'), 1e6).toString(), 'hello '.repeat(200));
});

test('what is no zip, or a broken one, is said, not read past', () => {
  assert.throws(() => Zip.entries(Buffer.from('{"nodes": []}')), /not a zip/);
  const zip = makeZip([{ name: 'a.json', bytes: '{}' }]);
  assert.throws(() => Zip.entries(zip.subarray(0, zip.length - 30)), /not a zip|broken/);
  const cut = Buffer.from(zip);
  cut.writeUInt32LE(0xdeadbeef, 0); // the local header gone
  assert.throws(() => Zip.read(cut, Zip.entries(cut)[0], 1e6), /broken/);
});

test('a zip bomb stops at the most: an entry that inflates past it, whatever its directory says', () => {
  const zeros = Buffer.alloc(20 * 1024 * 1024); // 20 MB of zeros is some 20 KB deflated
  const zip = makeZip([{ name: 'bomb.json', bytes: zeros, size: 10 }]);
  assert.ok(zip.length < 100 * 1024);
  const [entry] = Zip.entries(zip);
  assert.throws(() => Zip.read(zip, entry, 1024 * 1024), /too large/);
  // And one that says its size honestly is refused before it is inflated.
  const honest = makeZip([{ name: 'bomb.json', bytes: zeros }]);
  assert.throws(() => Zip.read(honest, Zip.entries(honest)[0], 1024 * 1024), /too large/);
});

test('an entry whose size does not match what the directory says is broken', () => {
  const bytes = crypto.randomBytes(100);
  const zip = makeZip([{ name: 'a.json', bytes, size: 99 }]);
  assert.throws(() => Zip.read(zip, Zip.entries(zip)[0], 1e6), /broken/);
});

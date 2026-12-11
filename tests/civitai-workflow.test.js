// A workflow from Civitai (stage 8c): the workflows in its file (main/civitai-workflow.js), and the file read in memory, checked against
// its SHA256, with the key sent to Civitai's download address only (main/civitai-client.js bytes). Civitai is the stand-in.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const W = require('../main/civitai-workflow.js');
const Client = require('../main/civitai-client.js');
const FakeCivitai = require('./helpers/fake-civitai.js');
const { makeZip } = require('./helpers/make-zip.js');

const krea = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8')).graph;
const API = Buffer.from(JSON.stringify(krea)); // ComfyUI's API form
const UI = Buffer.from(JSON.stringify({ nodes: [{ id: 1, type: 'KSampler' }], links: [] })); // ComfyUI's own form
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('a .json is one workflow, named as the file', () => {
  const flows = W.flowsIn(UI, 'Seed Hunter v3.json');
  assert.deepStrictEqual(flows.map((f) => f.name), ['Seed Hunter v3']);
  assert.ok(flows[0].bytes.equals(UI));
  assert.throws(() => W.flowsIn(Buffer.from('{"models": []}'), 'list.json'), /not a ComfyUI workflow/);
});

test('a zip\'s workflows, in its order: not its folders, notes, macOS\'s forks, hidden files or a .json that is no workflow', () => {
  const zip = makeZip([
    { name: 'readme.txt', bytes: 'hi' },
    { name: 'flux/img2img.json', bytes: UI },
    { name: '__MACOSX/flux/._img2img.json', bytes: UI },
    { name: 'flux/.hidden.json', bytes: UI },
    { name: 'flux/models.json', bytes: '{"models": ["a.safetensors"]}' },
    { name: 'flux/Kontext API.JSON', bytes: API, store: true },
    { name: 'flux/example.png', bytes: 'not read' },
  ]);
  const flows = W.flowsIn(zip, 'flux.zip');
  assert.deepStrictEqual(flows.map((f) => f.name), ['img2img', 'Kontext API']);
  assert.ok(flows[1].bytes.equals(API));
  assert.throws(() => W.flowsIn(makeZip([{ name: 'readme.txt', bytes: 'hi' }]), 'empty.zip'), /empty\.zip has no ComfyUI workflow in it/);
  assert.throws(() => W.flowsIn(Buffer.from('PK nothing'), 'bad.zip'), /not a zip/);
});

// UX review 2026-12-11-9, L6: a file with more than are listed says so.
test('a zip lists at most MAX_FLOWS workflows, and says when it had more', () => {
  const many = (n) => makeZip(Array.from({ length: n }, (_, i) => ({ name: 'w' + String(i).padStart(2, '0') + '.json', bytes: UI })));
  const full = W.flowsIn(many(W.MAX_FLOWS), 'pack.zip');
  assert.deepEqual([full.length, Boolean(full.cut)], [W.MAX_FLOWS, false]);
  const more = W.flowsIn(many(W.MAX_FLOWS + 1), 'pack.zip');
  assert.deepEqual([more.length, more.cut], [W.MAX_FLOWS, true]);
});

// Code review 2026-12-11-flows, 1: one entry that did not unpack threw the good ones beside it away.
test('an entry that does not unpack is left out, and the workflows beside it are offered; with none, the reason is said', () => {
  const zip = makeZip([{ name: 'bad.json', bytes: '{}', size: 5 }, { name: 'good.json', bytes: UI }]);
  assert.deepStrictEqual(W.flowsIn(zip, 'pack.zip').map((f) => f.name), ['good']);
  assert.throws(() => W.flowsIn(makeZip([{ name: 'bad.json', bytes: '{}', size: 5 }]), 'pack.zip'), /pack\.zip has no ComfyUI workflow in it: The zip is broken at bad\.json/);
});

// Security review 2026-12-11-flows, 1 and 3: a PNG named .json had its text chunks unpacked; a .json alone had no limit of its own.
test('a .json is read as text, never as a picture, and alone it has the limit each workflow has', () => {
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40)]);
  assert.throws(() => W.flowsIn(png, 'flow.json'), /flow\.json is a picture, not a workflow file/);
  assert.throws(() => W.flowsIn(makeZip([{ name: 'flow.json', bytes: png }]), 'pack.zip'), /no ComfyUI workflow in it: flow\.json is a picture/);
  assert.throws(() => W.flowsIn(Buffer.alloc(W.MAX_FLOW + 1, 0x20), 'big.json'), /big\.json is too large for a workflow/);
});

test('a zip whose workflow files unpack past the limit together is refused before the last is unpacked', () => {
  const big = Buffer.alloc(W.MAX_FLOW - 1024, 0x20); // spaces: deflated to almost nothing
  const zip = makeZip([1, 2, 3, 4, 5].map((n) => ({ name: n + '.json', bytes: big })));
  assert.ok(zip.length < 2 * 1024 * 1024);
  assert.ok(5 * big.length > W.MAX_UNPACKED && 4 * big.length <= W.MAX_UNPACKED);
  assert.throws(() => W.flowsIn(zip, 'bomb.zip'), /unpacks to more than Kajiba reads/);
});

test('the file is read in memory through Civitai\'s storage, without the key there, and checked against its SHA256', async (t) => {
  const zip = makeZip([{ name: 'a.json', bytes: UI }]);
  const server = await FakeCivitai.start({ files: { 41: zip }, key: 'k1' });
  t.after(() => server.close());
  const api = Client.create({ base: server.base, key: () => 'k1' });
  const url = server.origin + '/api/download/models/41';
  const bytes = await api.bytes(url, { sha256: sha(zip), most: 1024 * 1024 });
  assert.ok(bytes.equals(zip));
  assert.deepStrictEqual(server.auth, ['Bearer k1', ''], 'the key went to the download address only');
  await assert.rejects(api.bytes(url, { sha256: 'ab'.repeat(32), most: 1024 * 1024 }), /SHA256 is not Civitai's/);
  await assert.rejects(api.bytes(url, { sha256: '', most: 1024 * 1024 }), /only with its SHA256/);
  await assert.rejects(api.bytes(url, { sha256: sha(zip), most: 10 }), /larger than Kajiba reads/);
});

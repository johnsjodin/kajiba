// main/lookup.js and main/civitai-client.js against a stand-in Civitai (tests/helpers/fake-civitai.js), on model files made here.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Lookup = require('../main/lookup.js');
const Client = require('../main/civitai-client.js');
const Library = require('../main/library.js');
const FakeCivitai = require('./helpers/fake-civitai.js');

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'civitai', name + '.json'), 'utf8'));
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-lookup-'));

// A safetensors file: its header (with sshs_model_hash, when given) and `size` bytes of data.
function safetensors(file, size, headerHash) {
  const head = Buffer.from(JSON.stringify(headerHash ? { __metadata__: { sshs_model_hash: headerHash } } : {}));
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(head.length));
  const data = Buffer.alloc(size, 7);
  for (let i = 0; i < size; i += 4096) data[i] = (i / 4096) & 255;
  const bytes = Buffer.concat([len, head, data]);
  fs.writeFileSync(file, bytes);
  return bytes;
}

// Civitai's answer for Eve, with the preview on the stand-in's server.
function eve(origin) {
  const version = fixture('Eve_illustrious.by-hash');
  version.images = [{ type: 'image', nsfwLevel: 1, url: origin + '/images/x/original=true/1.jpeg' }];
  return version;
}

test('a LoRA found by its SHA256: Forge\'s fields, the record and a preview are written beside it, and unknown keys stay', async (t) => {
  const civitai = await FakeCivitai.start();
  t.after(civitai.close);
  const dir = folder(), file = path.join(dir, 'Eve.safetensors');
  const bytes = safetensors(file, 3000);
  fs.writeFileSync(path.join(dir, 'Eve.json'), JSON.stringify({ 'activation text': 'my own words', mine: true }));
  Object.assign(civitai, {});
  const version = eve(civitai.origin);
  const look = Lookup.create({ api: Client.create({ base: civitai.base }), now: () => new Date('2026-12-11T10:00:00Z') });
  // The stand-in knows the file by the whole file's SHA256 only.
  civitai.asked.length = 0;
  const server = await FakeCivitai.start({ versions: { [sha(bytes)]: version }, models: { 2526937: fixture('Eve_illustrious.model') } });
  t.after(server.close);
  const look2 = Lookup.create({ api: Client.create({ base: server.base }), now: () => new Date('2026-12-11T10:00:00Z') });
  version.images[0].url = server.origin + '/images/x/original=true/1.jpeg';
  assert.deepStrictEqual(await look2.one(file, 'lora'), { status: 'found' });
  assert.deepStrictEqual(server.asked, ['/api/v1/model-versions/by-hash/' + sha(bytes), '/api/v1/models/2526937', '/images/x/width=512/1.jpeg']);
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'Eve.json'), 'utf8'));
  assert.strictEqual(info['activation text'], 'my own words', 'what was written is not written over');
  assert.strictEqual(info.mine, true);
  assert.strictEqual(info['sd version'], 'xl');
  assert.strictEqual(info.description, 'Illustrious · Eve | Stellar Blade');
  const record = info.civitai_lookup;
  assert.strictEqual(record.status, 'found');
  assert.strictEqual(record.schema, 1);
  assert.strictEqual(record.sha256, sha(bytes));
  assert.strictEqual(record.checked, '2026-12-11T10:00:00+00:00');
  assert.strictEqual(record.versions_checked, record.checked);
  assert.strictEqual(record.model_id, 2526937);
  assert.strictEqual(record.preview, 'Eve.preview.png');
  assert.ok(fs.existsSync(path.join(dir, 'Eve.preview.png')));
  assert.ok(!fs.existsSync(path.join(dir, 'Eve.json.tmp')));
  // Bloom's lists read it: found, not due again, with its page.
  const [entry] = Library.loraList([dir], ['Eve.safetensors'], 'illustrious');
  assert.strictEqual(entry.looked, 'found');
  assert.strictEqual(entry.due, false);
  assert.strictEqual(entry.family, 'illustrious');
  assert.strictEqual(entry.civitai, 'https://civitai.com/models/2526937?modelVersionId=2839978');
  void look;
});

test('a LoRA with a hash in its header is asked for by that first; a preview already there is kept', async (t) => {
  const header = 'ab'.repeat(32);
  const dir = folder(), file = path.join(dir, 'Eve.safetensors');
  safetensors(file, 100, header);
  fs.writeFileSync(path.join(dir, 'Eve.png'), 'mine');
  const server = await FakeCivitai.start({ versions: { [header.slice(0, 12)]: fixture('Eve_illustrious.by-hash') } });
  t.after(server.close);
  const look = Lookup.create({ api: Client.create({ base: server.base }) });
  assert.deepStrictEqual(await look.one(file, 'lora'), { status: 'found' });
  assert.deepStrictEqual(server.asked, ['/api/v1/model-versions/by-hash/' + header.slice(0, 12), '/api/v1/models/2526937']);
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'Eve.json'), 'utf8')).civitai_lookup;
  assert.strictEqual(record.short_hash, header.slice(0, 12));
  assert.ok(!('versions_checked' in record), 'the model page was not there');
  assert.ok(!('preview' in record));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'Eve.png'), 'utf8'), 'mine');
});

test('not found: the record keeps the SHA256, and the retry a month later asks with it without reading the file', async (t) => {
  const dir = folder(), file = path.join(dir, 'gone.safetensors');
  const bytes = safetensors(file, 500);
  const server = await FakeCivitai.start();
  t.after(server.close);
  let now = new Date('2026-10-01T00:00:00Z');
  const look = Lookup.create({ api: Client.create({ base: server.base }), now: () => now });
  assert.deepStrictEqual(await look.one(file, 'lora'), { status: 'not_found' });
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'gone.json'), 'utf8')).civitai_lookup;
  assert.strictEqual(record.status, 'not_found');
  assert.strictEqual(record.sha256, sha(bytes));
  assert.strictEqual(Library.loraList([dir], ['gone.safetensors'])[0].due, true, 'a month has gone since 2026-10-01');
  // The record's hash is used while the file is the same: a wrong one kept there is what is asked for.
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'gone.json'), 'utf8'));
  info.civitai_lookup.sha256 = 'c'.repeat(64);
  fs.writeFileSync(path.join(dir, 'gone.json'), JSON.stringify(info));
  server.asked.length = 0;
  now = new Date('2026-12-01T00:00:00Z');
  await look.one(file, 'lora');
  assert.deepStrictEqual(server.asked, ['/api/v1/model-versions/by-hash/' + 'c'.repeat(64)]);
});

test('a LoRA linked by hand in LoRA Info stays linked when its hash is not found', async (t) => {
  const dir = folder(), file = path.join(dir, 'l.safetensors');
  safetensors(file, 10);
  fs.writeFileSync(path.join(dir, 'l.json'), JSON.stringify({ civitai_lookup: { status: 'linked', model_id: 5, file_mtime: 1 } }));
  const server = await FakeCivitai.start();
  t.after(server.close);
  assert.deepStrictEqual(await Lookup.create({ api: Client.create({ base: server.base }) }).one(file, 'lora'), { status: 'linked' });
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'l.json'), 'utf8')).civitai_lookup;
  assert.strictEqual(record.status, 'linked');
  assert.strictEqual(record.model_id, 5);
});

test('a checkpoint\'s AutoV1 hit counts only when the size matches; otherwise its SHA256 decides', async (t) => {
  const dir = folder(), file = path.join(dir, 'ck.safetensors');
  const bytes = safetensors(file, 0x120000);
  const autov1 = Lookup.autov1(file);
  assert.strictEqual(autov1, sha(bytes.subarray(0x100000, 0x110000)).slice(0, 8));
  const wrong = { ...fixture('Eve_illustrious.by-hash'), files: [{ type: 'Model', sizeKB: 1 }] };
  const right = { ...fixture('Eve_illustrious.by-hash'), files: [{ type: 'Model', sizeKB: bytes.length / 1024 }] };
  const server = await FakeCivitai.start({ versions: { [autov1]: wrong, [sha(bytes)]: right } });
  t.after(server.close);
  assert.deepStrictEqual(await Lookup.create({ api: Client.create({ base: server.base }) }).one(file, 'checkpoint'), { status: 'found' });
  assert.deepStrictEqual(server.asked.slice(0, 2), ['/api/v1/model-versions/by-hash/' + autov1, '/api/v1/model-versions/by-hash/' + sha(bytes)]);
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'ck.json'), 'utf8'));
  assert.strictEqual(info.sd_version_str, 'SdVersion.SDXL');
  assert.ok(!('activation text' in info));
  assert.strictEqual(info.civitai_lookup.autov1_rejected, true);
  // With the size right, AutoV1 is enough: no SHA256 is read.
  fs.rmSync(path.join(dir, 'ck.json'));
  const fine = await FakeCivitai.start({ versions: { [autov1]: right } });
  t.after(fine.close);
  await Lookup.create({ api: Client.create({ base: fine.base }) }).one(file, 'checkpoint');
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'ck.json'), 'utf8')).civitai_lookup;
  assert.strictEqual(record.size_checked, true);
  assert.ok(!('sha256' in record));
});

test('Civitai that cannot answer leaves the .json as it was; a .json that does not read is never written over', async (t) => {
  const dir = folder(), file = path.join(dir, 'x.safetensors');
  safetensors(file, 10);
  for (const [status, kind, message] of [[429, 'rate', 'Civitai asks to wait 7 s'], [503, 'unavailable', 'Civitai answered 503']]) {
    const server = await FakeCivitai.start({ status, wait: 7 });
    t.after(server.close);
    await assert.rejects(Lookup.create({ api: Client.create({ base: server.base }) }).one(file, 'lora'), { kind, message });
    assert.ok(!fs.existsSync(path.join(dir, 'x.json')));
  }
  await assert.rejects(Lookup.create({ api: Client.create({ base: 'off' }) }).one(file, 'lora'), { kind: 'unavailable', message: 'Civitai is off in this app' });
  fs.writeFileSync(path.join(dir, 'x.json'), '{ broken');
  await assert.rejects(Lookup.create({ api: Client.create({ base: 'off' }) }).one(file, 'lora'), /does not read, so it is left as it is/);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'x.json'), 'utf8'), '{ broken');
  assert.strictEqual(Library.loraList([dir], ['x.safetensors'])[0].due, false);
});

test('the client: pictures only over https, and with a stand-in API only from it; answers kept small, no hash that is not one', async () => {
  const asked = [];
  const fetch = async (url) => { asked.push(url); return new Response('x'.repeat(10), { status: 200, headers: { 'content-type': 'text/html' } }); };
  const real = Client.create({ fetch });
  await assert.rejects(real.image('http://elsewhere.example/a.png'), /only over https/);
  await assert.rejects(real.image('https://image.example/a.png'), /not a picture/);
  // A stand-in's recorded answer names Civitai's image server: never asked.
  const client = Client.create({ base: 'https://civitai.example/api/v1', fetch });
  await assert.rejects(client.image('https://image.civitai.com/x/original=true/1.jpeg'), /only from https:\/\/civitai\.example/);
  await assert.rejects(client.image('https://civitai.example/images/a.png'), /not a picture/);
  assert.deepStrictEqual(asked, ['https://image.example/a.png', 'https://civitai.example/images/a.png']);
  await assert.rejects(client.versionByHash('../models/1'), /Not a hash/);
  await assert.rejects(client.model(-1), { kind: 'missing' });
  const big = Client.create({ base: 'https://civitai.example/api/v1', fetch: async () => new Response('{}', { headers: { 'content-length': String(64 * 1024 * 1024) } }) });
  await assert.rejects(big.model(1), /too large/);
  const down = Client.create({ base: 'https://civitai.example/api/v1', fetch: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(down.model(1), { kind: 'unavailable', message: 'Could not reach Civitai' });
});

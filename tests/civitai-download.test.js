// main/civitai-download.js, main/motrix.js and the client's downloads (main/civitai-client.js), against stand-ins for Civitai and
// Motrix (tests/helpers/fake-civitai.js, fake-motrix.js), into folders made here. Neither the real Civitai nor the real Motrix.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Client = require('../main/civitai-client.js');
const Motrix = require('../main/motrix.js');
const Download = require('../main/civitai-download.js');
const Lookup = require('../main/lookup.js');
const FakeCivitai = require('./helpers/fake-civitai.js');
const FakeMotrix = require('./helpers/fake-motrix.js');

const BYTES = crypto.randomBytes(300 * 1024);
const SHA = crypto.createHash('sha256').update(BYTES).digest('hex');

function versionOf(origin, over = {}) {
  const url = origin + '/api/download/models/7';
  return {
    id: 7, modelId: 3, name: 'v1', baseModel: 'Illustrious', trainedWords: ['catgirl'], downloadUrl: url,
    files: [{ name: 'cat ears.safetensors', type: 'Model', primary: true, sizeKB: BYTES.length / 1024, hashes: { SHA256: SHA.toUpperCase() }, downloadUrl: url }],
    images: [{ type: 'image', url: origin + '/images/original=true/pg.png', nsfwLevel: 1 }],
    ...over,
  };
}

// A stand-in Civitai with version 7 (whose addresses are its own) and its model page; `over` changes the version.
async function civitaiWith(options = {}, over = {}) {
  const o = { files: { 7: BYTES }, byId: {}, models: {}, ...options };
  const server = await FakeCivitai.start(o);
  o.byId[7] = versionOf(server.origin, over);
  o.models[3] = { id: 3, name: 'Cat Ears', description: '<p>Ears.</p>', modelVersions: [o.byId[7]] };
  server.byId = o.byId;
  return server;
}

function folders() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-dl-'));
  const forge = path.join(root, 'forge'), lora = path.join(forge, 'models', 'Lora'), comfy = path.join(root, 'comfy', 'loras');
  fs.mkdirSync(lora, { recursive: true });
  fs.mkdirSync(comfy, { recursive: true });
  return { root, forge, lora, comfy, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// A queue on the stand-ins; ended(id) resolves with an item's last event.
function queue(civitai, motrix, dirs, extra = {}) {
  const events = [], waiting = new Map();
  const api = Client.create({ base: civitai.base, key: extra.key });
  const look = Lookup.create({ api, now: () => new Date('2026-12-11T10:00:00Z') });
  let forgot = 0;
  const q = Download.create({
    api, forge: dirs.forge, poll: 20,
    motrix: Motrix.create({ config: () => (motrix ? { address: motrix.address, secret: 's3cret' } : null) }),
    folders: async () => [dirs.comfy, dirs.lora],
    annotate: (file, kind, version, sha) => look.known(file, kind, version, sha),
    forget: () => { forgot++; },
    send: (e) => {
      events.push(e);
      if (['done', 'failed', 'stopped'].includes(e.state) && waiting.has(e.id)) waiting.get(e.id)(e);
    },
  });
  const ended = (id) => new Promise((r) => waiting.set(id, r));
  return { q, events, ended, forgot: () => forgot };
}

const states = (events) => events.map((e) => e.state).filter((s, i, a) => s !== a[i - 1]);

test('by Kajiba: through Civitai\'s redirect into Forge\'s LoRA folder, checked, named, and with its info and preview', async () => {
  const dirs = folders(), server = await civitaiWith();
  try {
    const { q, events, ended, forgot } = queue(server, null, dirs);
    const end = ended(7);
    assert.strictEqual(q.start('loras', 7, 'Cat Ears v1'), true);
    assert.strictEqual(q.start('loras', 7, 'Cat Ears v1'), false); // once in the queue
    const last = await end;
    assert.strictEqual(last.state, 'done', last.message);
    assert.strictEqual(last.via, 'kajiba');
    assert.strictEqual(last.folder, dirs.lora);
    const file = path.join(dirs.lora, 'cat ears.safetensors');
    assert.ok(fs.readFileSync(file).equals(BYTES));
    assert.strictEqual(fs.existsSync(file + '.part'), false);
    assert.deepStrictEqual(fs.readdirSync(dirs.comfy), []);
    const info = JSON.parse(fs.readFileSync(path.join(dirs.lora, 'cat ears.json'), 'utf8'));
    assert.strictEqual(info['activation text'], 'catgirl');
    assert.strictEqual(info.civitai_lookup.status, 'found');
    assert.strictEqual(info.civitai_lookup.sha256, SHA);
    assert.strictEqual(info.civitai_lookup.version_id, 7);
    assert.ok(fs.existsSync(path.join(dirs.lora, 'cat ears.preview.png')));
    assert.deepStrictEqual(states(events), ['queued', 'downloading', 'done']);
    assert.strictEqual(forgot(), 1);
    assert.ok(server.asked.includes('/files/7'), 'the file came from where Civitai sent it');
    // A second time: it is there already, and nothing is fetched.
    const fetched = server.asked.filter((p) => p === '/files/7').length;
    const again = ended(7);
    q.start('loras', 7, 'Cat Ears v1');
    assert.strictEqual((await again).there, true);
    assert.strictEqual(server.asked.filter((p) => p === '/files/7').length, fetched);
  } finally {
    await server.close();
    dirs.done();
  }
});

test('a broken file is thrown away: its SHA256 is not Civitai\'s', async () => {
  const dirs = folders(), server = await civitaiWith({}, {});
  try {
    const v = (await (await fetch(server.base + '/model-versions/7')).json());
    v.files[0].hashes.SHA256 = 'a'.repeat(64);
    const o = { files: { 7: BYTES }, byId: { 7: v } };
    const broken = await FakeCivitai.start(o);
    v.files[0].downloadUrl = v.downloadUrl = broken.origin + '/api/download/models/7';
    try {
      const { q, ended } = queue(broken, null, dirs);
      const end = ended(7);
      q.start('loras', 7, 'Cat Ears v1');
      const last = await end;
      assert.strictEqual(last.state, 'failed');
      assert.match(last.message, /SHA256/);
      assert.deepStrictEqual(fs.readdirSync(dirs.lora), []);
    } finally {
      await broken.close();
    }
  } finally {
    await server.close();
    dirs.done();
  }
});

test('a model that wants a key says so; with Forge\'s key it comes, and the key goes to Civitai only', async () => {
  const dirs = folders(), server = await civitaiWith({ key: 'k3y' });
  try {
    const without = queue(server, null, dirs);
    let end = without.ended(7);
    without.q.start('loras', 7, 'Cat Ears v1');
    const refused = await end;
    assert.strictEqual(refused.state, 'failed');
    assert.equal(refused.message, 'Civitai wants an API key for this download: give it one in File > Settings, Bloom');
    server.auth.length = 0;
    const withKey = queue(server, null, dirs, { key: () => 'k3y' });
    end = withKey.ended(7);
    withKey.q.start('loras', 7, 'Cat Ears v1');
    assert.strictEqual((await end).state, 'done');
    // The key went with the download's first question, and not to the storage it was sent on to.
    assert.deepStrictEqual(server.auth, ['Bearer k3y', '']);
  } finally {
    await server.close();
    dirs.done();
  }
});

test('only .safetensors is downloaded: a pickle can run code', async () => {
  const dirs = folders();
  const server = await civitaiWith({}, { files: [{ name: 'old.ckpt', type: 'Model', primary: true, sizeKB: 1, hashes: {}, downloadUrl: 'x' }] });
  try {
    const { q, ended } = queue(server, null, dirs);
    const end = ended(7);
    q.start('loras', 7, 'Old');
    const last = await end;
    assert.strictEqual(last.state, 'failed');
    assert.match(last.message, /not a \.safetensors file/);
    assert.ok(!server.asked.some((p) => p.startsWith('/api/download')));
  } finally {
    await server.close();
    dirs.done();
  }
});

test('through Motrix when it runs: Civitai\'s signed address without the key, aria2\'s checksum, and Motrix\'s key', async () => {
  const dirs = folders(), server = await civitaiWith({ key: 'k3y' }), motrix = await FakeMotrix.start({ secret: 's3cret' });
  try {
    const { q, events, ended } = queue(server, motrix, dirs, { key: () => 'k3y' });
    const end = ended(7);
    q.start('loras', 7, 'Cat Ears v1');
    const last = await end;
    assert.strictEqual(last.state, 'done', last.message);
    assert.strictEqual(last.via, 'motrix');
    assert.ok(fs.readFileSync(path.join(dirs.lora, 'cat ears.safetensors')).equals(BYTES));
    assert.ok(fs.existsSync(path.join(dirs.lora, 'cat ears.json')));
    const add = motrix.calls.find((c) => c.method === 'aria2.addUri');
    assert.match(add.params[0][0], /\/files\/7\?signed=1$/);
    assert.deepStrictEqual(add.params[1], {
      dir: dirs.lora, out: 'cat ears.safetensors.part', 'allow-overwrite': 'true', checksum: 'sha-256=' + SHA, 'check-integrity': 'true',
    });
    assert.ok(motrix.tokens.every((t) => t === 's3cret'));
    assert.ok(states(events).includes('downloading'));
  } finally {
    await motrix.close();
    await server.close();
    dirs.done();
  }
});

test('the key never goes to Motrix: a file Civitai sends at once (an address that needs the key) comes by Kajiba', async () => {
  const dirs = folders(), server = await civitaiWith({ key: 'k3y', direct: true }), motrix = await FakeMotrix.start({ secret: 's3cret' });
  try {
    const { q, ended } = queue(server, motrix, dirs, { key: () => 'k3y' });
    const end = ended(7);
    q.start('loras', 7, 'Cat Ears v1');
    const last = await end;
    assert.strictEqual(last.state, 'done', last.message);
    assert.strictEqual(last.via, 'kajiba');
    assert.ok(fs.readFileSync(path.join(dirs.lora, 'cat ears.safetensors')).equals(BYTES));
    assert.ok(!motrix.calls.some((c) => c.method === 'aria2.addUri'));
    assert.ok(!JSON.stringify(motrix.calls).includes('k3y'));
  } finally {
    await motrix.close();
    await server.close();
    dirs.done();
  }
});

test('through Motrix the file is read again before it is named: one aria2 did not check is thrown away', async () => {
  const dirs = folders(), server = await civitaiWith(), motrix = await FakeMotrix.start({ spoil: true });
  try {
    const { q, ended } = queue(server, motrix, dirs);
    const end = ended(7);
    q.start('loras', 7, 'Cat Ears v1');
    const last = await end;
    assert.strictEqual(last.state, 'failed');
    assert.match(last.message, /SHA256/);
    assert.deepStrictEqual(fs.readdirSync(dirs.lora), []);
  } finally {
    await motrix.close();
    await server.close();
    dirs.done();
  }
});

test('a file Civitai gives no SHA256 for is not downloaded', async () => {
  const dirs = folders(), server = await civitaiWith();
  try {
    server.byId[7].files[0].hashes = {};
    const { q, ended } = queue(server, null, dirs);
    const end = ended(7);
    q.start('loras', 7, 'Cat Ears v1');
    const last = await end;
    assert.strictEqual(last.state, 'failed');
    assert.match(last.message, /no SHA256/);
    assert.ok(!server.asked.some((p) => p.startsWith('/api/download')));
  } finally {
    await server.close();
    dirs.done();
  }
});

test('Stop before the download proper has begun is kept: nothing is fetched', async () => {
  const dirs = folders(), server = await civitaiWith();
  try {
    let open;
    const gate = new Promise((r) => { open = r; });
    const events = [];
    let last;
    const done = new Promise((r) => { last = r; });
    const api = Client.create({ base: server.base });
    const q = Download.create({
      api, forge: dirs.forge, poll: 20,
      motrix: Motrix.create({ config: () => null }),
      folders: async () => { await gate; return [dirs.comfy, dirs.lora]; },
      annotate: async () => {}, forget: () => {},
      send: (e) => { events.push(e); if (['done', 'failed', 'stopped'].includes(e.state)) last(e); },
    });
    q.start('loras', 7, 'Cat Ears v1');
    while (!server.asked.some((p) => p.startsWith('/api/v1/model-versions/7'))) await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(q.stop(7), true);
    open();
    assert.strictEqual((await done).state, 'stopped');
    assert.ok(!server.asked.some((p) => p.startsWith('/api/download')));
    assert.deepStrictEqual(fs.readdirSync(dirs.lora), []);
  } finally {
    await server.close();
    dirs.done();
  }
});

test('Stop: a download in Motrix is removed there, and one in the queue is taken out', async () => {
  const dirs = folders(), server = await civitaiWith(), motrix = await FakeMotrix.start({ hold: true });
  try {
    const { q, ended } = queue(server, motrix, dirs);
    const end = ended(7);
    q.start('loras', 7, 'Cat Ears v1');
    const queued = ended(8);
    q.start('models', 8, 'Another');
    assert.deepStrictEqual(q.list().map((x) => x.id), [7, 8]);
    assert.strictEqual(q.stop(8), true);
    assert.strictEqual((await queued).state, 'stopped');
    while (!motrix.calls.some((c) => c.method === 'aria2.addUri')) await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(q.stop(7), true);
    assert.strictEqual((await end).state, 'stopped');
    assert.ok(motrix.calls.some((c) => c.method === 'aria2.forceRemove'));
    assert.ok(!fs.existsSync(path.join(dirs.lora, 'cat ears.safetensors')));
    assert.ok(!fs.existsSync(path.join(dirs.lora, 'cat ears.safetensors.part')));
  } finally {
    await motrix.close();
    await server.close();
    dirs.done();
  }
});

test('Motrix is asked on this computer only, and its key is read from its own settings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-motrix-'));
  try {
    assert.strictEqual(Motrix.readConfig(dir), null);
    fs.mkdirSync(path.join(dir, 'Motrix'));
    fs.writeFileSync(path.join(dir, 'Motrix', 'system.json'), JSON.stringify({ 'rpc-secret': 'abc', 'rpc-listen-port': 16801 }));
    assert.deepStrictEqual(Motrix.readConfig(dir), { address: 'http://127.0.0.1:16801', secret: 'abc' });
    const far = Motrix.create({ config: () => ({ address: 'http://example.com:16800', secret: 'abc' }), fetch: () => assert.fail('asked') });
    return far.add('u', { dir: 'd', out: 'o' }).then(() => assert.fail('added'), (err) => assert.match(err.message, /this computer/));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

'use strict';
// main/smith.js: Prompt Smith's presets and settings and Tag Autocomplete's lists, copied once from a Forge folder made here, and the
// request to the language model through a fetch that answers as OpenRouter and LM Studio do.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SmithMain = require('../main/smith.js');
const Smith = require('../editors/bloom/src/smith.js');

const crypt = { encrypt: (t) => 'enc:' + Buffer.from(t).toString('base64'), decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString() };

function forge(t, { config = {}, presets = { 'amateur-snapshot': 'Write it as a snapshot.', [Smith.FREE_STYLE]: 'Free.' }, tags = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-smith-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const f = path.join(root, 'forge'), dir = path.join(root, 'bloom');
  fs.mkdirSync(path.join(f, SmithMain.FORGE_PRESETS), { recursive: true });
  for (const [name, text] of Object.entries(presets)) fs.writeFileSync(path.join(f, SmithMain.FORGE_PRESETS, name + '.txt'), text);
  fs.writeFileSync(path.join(f, SmithMain.FORGE_PRESETS, 'readme.md'), 'not a preset');
  if (tags) {
    fs.mkdirSync(path.join(f, SmithMain.FORGE_TAGS), { recursive: true });
    fs.writeFileSync(path.join(f, SmithMain.FORGE_TAGS, 'danbooru.csv'), '1girl,0,6008644,"1girls"\n');
    fs.writeFileSync(path.join(f, SmithMain.FORGE_TAGS, 'e621.csv'), 'wolf,5,100,\n');
    fs.writeFileSync(path.join(f, SmithMain.FORGE_TAGS, 'extra-quality-tags.csv'), 'masterpiece,5,Quality tag,,\n');
  }
  fs.writeFileSync(path.join(f, 'config.json'), JSON.stringify(config));
  return { forge: f, dir };
}

function smith(where, fetch, start) {
  let record = start;
  const s = SmithMain.create({ ...where, get: () => record, set: (r) => { record = r; }, crypt, fetch: fetch || (() => { throw new Error('no fetch'); }) });
  return { s, record: () => record };
}

const reply = (status, body) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('Forge\'s presets, Prompt Smith\'s settings and Tag Autocomplete\'s chosen files come over once', async (t) => {
  const where = forge(t, { config: {
    prompt_smith_endpoint: 'https://openrouter.ai/api/v1/chat/completions', prompt_smith_model: 'qwen/qwen3-vl-30b-a3b-instruct',
    prompt_smith_api_key: ' sk-secret ', tac_tagFile: 'e621.csv', 'tac_extra.extraFile': 'extra-quality-tags.csv',
  } });
  const { s, record } = smith(where);
  assert.deepEqual(await s.importForge(), { presets: 2, settings: true, tags: 2 });
  assert.deepEqual(s.state(), { endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: 'qwen/qwen3-vl-30b-a3b-instruct', preset: '', hasKey: true, keyHost: 'openrouter.ai', presets: ['amateur-snapshot'] });
  assert.equal(record().key, crypt.encrypt('sk-secret')); // kept encrypted
  assert.equal(record().keyFor, 'https://openrouter.ai'); // for that address only
  assert.equal(JSON.stringify(s.state()).includes('secret'), false);
  assert.deepEqual(s.tagLists(), { tags: 'wolf,5,100,\n', extra: 'masterpiece,5,Quality tag,,\n' });
  // nothing comes over again: a preset made in Kajiba and a changed endpoint stay
  fs.writeFileSync(path.join(where.dir, 'presets', 'mine.txt'), 'Mine.');
  s.change({ endpoint: 'http://localhost:1234/v1/chat/completions' });
  assert.deepEqual(await s.importForge(), { presets: 0, settings: false, tags: 0 });
  assert.equal(s.state().endpoint, 'http://localhost:1234/v1/chat/completions');
  assert.deepEqual(s.state().presets, ['amateur-snapshot', 'mine']);
});

test('without Forge, or with a Forge that has neither, the defaults hold and nothing is made', async (t) => {
  const where = forge(t, { config: {}, tags: false, presets: {} });
  const { s } = smith(where);
  await s.importForge();
  assert.deepEqual(s.state(), { endpoint: Smith.DEFAULT_ENDPOINT, model: '', preset: '', hasKey: false, keyHost: '', presets: [] });
  assert.deepEqual(s.tagLists(), { tags: '', extra: '' });
  assert.equal(s.presetText(''), Smith.FALLBACK_SYSTEM);
  const none = smith({ dir: where.dir, forge: null }).s;
  assert.deepEqual(await none.importForge(), { presets: 0, settings: false, tags: 0 });
});

test('a change is checked: an endpoint must be http, a preset must be there, and a key of nothing takes it away', async (t) => {
  const where = forge(t);
  const { s, record } = smith(where);
  await s.importForge();
  assert.throws(() => s.change({ endpoint: 'file:///C:/x' }), /http or https/);
  assert.throws(() => s.change({ endpoint: 'https://me:pw@openrouter.ai/api/v1/chat/completions' }), /http or https/, 'no name and password in it');
  assert.throws(() => s.change({ preset: '../x' }), /no preset called/);
  assert.throws(() => s.change({ preset: 'nothing-here' }), /no preset called/);
  assert.throws(() => s.change({ model: 'x'.repeat(201) }), /at most 200/);
  assert.equal(s.change({ preset: 'amateur-snapshot', model: ' m ' }).preset, 'amateur-snapshot');
  assert.equal(s.state().model, 'm');
  assert.equal(s.change({ key: 'sk-1' }).hasKey, true);
  assert.equal(record().key, crypt.encrypt('sk-1'));
  assert.equal(s.change({ key: '' }).hasKey, false);
  assert.equal(s.change({ preset: '' }).preset, '');
});

test('the preset\'s text is the system prompt; no choice is the free style', async (t) => {
  const where = forge(t);
  const { s } = smith(where);
  await s.importForge();
  assert.equal(s.presetText(''), 'Free.');
  assert.equal(s.presetText('amateur-snapshot'), 'Write it as a snapshot.');
  assert.equal(s.presetText('..\\..\\config'), 'Free.');
});

test('Enhance sends the keywords with the preset and the key, and gives the prompt back', async (t) => {
  const where = forge(t, { config: { prompt_smith_endpoint: 'https://openrouter.ai/api/v1/chat/completions', prompt_smith_model: 'm/x', prompt_smith_api_key: 'sk-9' } });
  const sent = [];
  const { s } = smith(where, async (url, init) => {
    sent.push({ url, init });
    return reply(200, { choices: [{ message: { content: '<think>hm</think> A fox in deep snow at dawn.' } }] });
  });
  await s.importForge();
  s.change({ preset: 'amateur-snapshot' });
  const out = await s.enhance('fox, snow');
  assert.equal(out.prompt, 'A fox in deep snow at dawn.');
  assert.equal(out.preset, 'amateur-snapshot');
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer sk-9');
  assert.deepEqual(JSON.parse(sent[0].init.body), Smith.payload('Write it as a snapshot.', 'fox, snow', 'm/x', true));
  await assert.rejects(s.enhance('  '), /Write a few keywords/);
  await assert.rejects(s.enhance('x'.repeat(Smith.MAX_KEYWORDS + 1)), /too long/);
});

test('what goes wrong is said: an HTTP error, no text, an answer that is not JSON, a server that is not there, Stop', async (t) => {
  const where = forge(t);
  let answer;
  const { s } = smith(where, async (url, init) => {
    if (answer === 'unreachable') throw new TypeError('fetch failed');
    if (answer === 'wait') return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    return answer;
  });
  await s.importForge();
  answer = reply(401, 'No auth');
  await assert.rejects(s.enhance('fox'), { message: /^LM Studio answered 401: No auth/ });
  answer = reply(200, { choices: [{ message: { content: '' }, finish_reason: 'length' }] });
  await assert.rejects(s.enhance('fox'), { message: 'The model returned no text (finish reason: length).' });
  answer = reply(200, '<html>');
  await assert.rejects(s.enhance('fox'), { message: 'LM Studio did not answer in JSON' });
  answer = 'unreachable';
  await assert.rejects(s.enhance('fox'), { message: 'Could not reach LM Studio at ' + Smith.DEFAULT_ENDPOINT + '. Is the server running?' });
  // An address is said without its query, where a key could be (security review 2026-12-11).
  s.change({ endpoint: 'http://localhost:1234/v1/chat/completions?key=sk-x' });
  await assert.rejects(s.enhance('fox'), { message: 'Could not reach LM Studio at http://localhost:1234/v1/chat/completions. Is the server running?' });
  s.change({ endpoint: Smith.DEFAULT_ENDPOINT });
  // An answer larger than a prompt can be is refused while it comes, not after it is all in memory.
  let read = 0;
  const chunk = new Uint8Array(1024 * 1024);
  answer = { ok: true, status: 200, headers: new Headers(), body: new ReadableStream({ pull(c) { read += 1; c.enqueue(chunk); } }) };
  await assert.rejects(s.enhance('fox'), { message: 'The answer was larger than a prompt can be' });
  assert.ok(read <= 10, 'stopped at the limit: ' + read + ' MiB read');
  answer = { ok: true, status: 200, headers: new Headers({ 'content-length': String(9 * 1024 * 1024) }), body: new ReadableStream({ pull() { read = -1; } }, { highWaterMark: 0 }) };
  await assert.rejects(s.enhance('fox'), { message: 'The answer was larger than a prompt can be' });
  assert.notEqual(read, -1, 'a length too large is refused before reading');
  answer = new Response(JSON.stringify({ choices: [{ message: { content: 'A fox.' } }] }), { status: 200 });
  assert.equal((await s.enhance('fox')).prompt, 'A fox.', 'a real Response is read through its stream');
  answer = 'wait';
  const stop = new AbortController();
  const asked = s.enhance('fox', stop.signal);
  stop.abort();
  await assert.rejects(asked, (err) => err.stopped === true);
});

test('the endpoint\'s models are listed by id, with the key', async (t) => {
  const where = forge(t, { config: { prompt_smith_endpoint: 'https://openrouter.ai/api/v1/chat/completions', prompt_smith_api_key: 'sk-2' } });
  let asked;
  const { s } = smith(where, async (url, init) => {
    asked = { url, auth: init.headers.Authorization };
    return reply(200, { data: [{ id: 'b/two' }, { id: 'a/one' }, { id: 'a/one' }, {}, { id: 5 }] });
  });
  await s.importForge();
  assert.deepEqual(await s.models(), ['a/one', 'b/two']);
  assert.deepEqual(asked, { url: 'https://openrouter.ai/api/v1/models', auth: 'Bearer sk-2' });
});

test('a key goes only to the address it was given for, and never in clear over a network (security review 2026-12-11)', async (t) => {
  const where = forge(t, { config: { prompt_smith_endpoint: 'https://openrouter.ai/api/v1/chat/completions', prompt_smith_api_key: 'sk-5' } });
  const auth = [];
  const { s, record } = smith(where, async (url, init) => {
    auth.push([new URL(url).host, init.headers.Authorization || '']);
    return reply(200, { data: [], choices: [{ message: { content: 'ok' } }] });
  });
  await s.importForge();
  // A slip in the endpoint: the key stays kept, but goes nowhere else, and Settings says whose it is.
  assert.deepEqual(s.change({ endpoint: 'https://openrouter.example/api/v1/chat/completions' }), {
    endpoint: 'https://openrouter.example/api/v1/chat/completions', model: '', preset: '', hasKey: false, keyHost: 'openrouter.ai', presets: ['amateur-snapshot'],
  });
  await s.models();
  await s.enhance('fox');
  // LM Studio on this computer: none either, since it was not given for it.
  s.change({ endpoint: Smith.DEFAULT_ENDPOINT });
  await s.enhance('fox');
  // Back: it goes again.
  s.change({ endpoint: 'https://openrouter.ai/api/v1/chat/completions' });
  await s.enhance('fox');
  assert.deepEqual(auth, [['openrouter.example', ''], ['openrouter.example', ''], ['localhost:1234', ''], ['openrouter.ai', 'Bearer sk-5']]);
  // A key typed for an http address on a network is refused; for one on this computer it is taken, and goes there.
  s.change({ endpoint: 'http://192.168.1.20:1234/v1/chat/completions' });
  assert.throws(() => s.change({ key: 'sk-6' }), { message: 'A key is sent only over https, or to this computer: the endpoint is http' });
  assert.equal(record().key, crypt.encrypt('sk-5'), 'the kept one stays');
  s.change({ endpoint: Smith.DEFAULT_ENDPOINT });
  assert.equal(s.change({ key: 'sk-7' }).hasKey, true);
  assert.equal(record().keyFor, 'http://localhost:1234');
  // A key from Forge for an http address on a network is kept but never sent.
  const plain = forge(t, { config: { prompt_smith_endpoint: 'http://192.168.1.20:1234/v1/chat/completions', prompt_smith_api_key: 'sk-8' } });
  const sent = [];
  const other = smith(plain, async (url, init) => { sent.push(init.headers.Authorization || ''); return reply(200, { choices: [{ message: { content: 'ok' } }] }); }).s;
  await other.importForge();
  assert.equal(other.state().hasKey, false);
  await other.enhance('fox');
  assert.deepEqual(sent, ['']);
});

test('a kept key this Windows user cannot decrypt is said as what to do, and nothing is sent', async (t) => {
  const where = forge(t);
  let sent = 0;
  const record = { endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: 'm', preset: '', key: 'dpapi:AAAA', keyFor: 'https://openrouter.ai' };
  const s = SmithMain.create({
    ...where, get: () => record, set: () => {}, fetch: async () => { sent += 1; return reply(200, {}); },
    crypt: { encrypt: crypt.encrypt, decrypt: () => { throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.'); } },
  });
  const said = { message: 'The API key kept in File > Settings, Bloom, cannot be read by this Windows user: type it again there' };
  await assert.rejects(s.enhance('a fox'), said);
  await assert.rejects(s.models(), said);
  assert.equal(sent, 0);
  assert.equal(s.state().hasKey, true, 'it is still there, to be replaced or forgotten');
});

test('settings.json\'s record is read checked', () => {
  assert.deepEqual(SmithMain.readSettings(undefined), SmithMain.DEFAULTS);
  assert.deepEqual(SmithMain.readSettings({ endpoint: 'ftp://x', model: 5, preset: '../x', key: 3 }), SmithMain.DEFAULTS);
});

'use strict';
// Civitai's API key: kept encrypted in settings.json, Forge's LoRA Info key until one is kept (main/civitai-key.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const CivitaiKey = require('../main/civitai-key.js');

// A stand-in for safeStorage that shows it was used: the text reversed.
const crypt = {
  encrypt: (t) => 'dpapi:' + [...t].reverse().join(''),
  decrypt: (s) => { if (s.includes('#')) throw new Error('not this user'); return s.startsWith('dpapi:') ? [...s.slice(6)].reverse().join('') : s.replace(/^plain:/, ''); },
};
function forgeWith(key) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-forge-key-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(key === undefined ? {} : { lora_info_api_key: key }));
  return dir;
}
function make(forge) {
  let stored;
  const keys = CivitaiKey.create({ get: () => stored, set: (v) => { stored = v; }, crypt, forge });
  return { keys, stored: () => stored, put: (v) => { stored = v; } };
}

test('until a key is kept, Forge\'s LoRA Info key is the one, read when needed', (t) => {
  const forge = forgeWith(' abc123 ');
  t.after(() => fs.rmSync(forge, { recursive: true, force: true }));
  const { keys } = make(forge);
  assert.deepEqual(keys.state(), { from: 'forge' });
  assert.equal(keys.key(), 'abc123');
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ lora_info_api_key: 'changed' }));
  assert.equal(keys.key(), 'changed', 'never copied: Forge\'s as it is now');
});

test('no Forge and no key: none, and nothing is sent', () => {
  const { keys } = make(path.join(os.tmpdir(), 'kajiba-no-forge-here'));
  assert.deepEqual(keys.state(), { from: 'none' });
  assert.equal(keys.key(), '');
  assert.deepEqual(make(null).keys.state(), { from: 'none' });
});

test('a typed key is kept encrypted, trimmed, and goes before Forge\'s; forgetting it brings Forge\'s back', (t) => {
  const forge = forgeWith('forgekey');
  t.after(() => fs.rmSync(forge, { recursive: true, force: true }));
  const { keys, stored } = make(forge);
  assert.deepEqual(keys.change('  mine42  '), { from: 'kept' });
  assert.equal(stored(), 'dpapi:24enim', 'encrypted, never the text');
  assert.equal(keys.key(), 'mine42');
  assert.deepEqual(keys.change(''), { from: 'forge' });
  assert.equal(stored(), undefined);
  assert.equal(keys.key(), 'forgekey');
});

test('what is not a key is refused, and nothing changes', () => {
  const { keys, stored } = make(null);
  keys.change('good');
  for (const bad of ['two words', 'x'.repeat(CivitaiKey.MAX_KEY + 1), 'a\nb']) {
    assert.throws(() => keys.change(bad), /not an API key/);
  }
  assert.throws(() => keys.change(42), /text/);
  assert.equal(stored(), 'dpapi:doog');
});

test('a kept key this Windows user cannot read is said, not swapped for Forge\'s', (t) => {
  const forge = forgeWith('forgekey');
  t.after(() => fs.rmSync(forge, { recursive: true, force: true }));
  const { keys, put } = make(forge);
  put('dpapi:#other user');
  assert.deepEqual(keys.state(), { from: 'kept' });
  assert.throws(() => keys.key(), { message: CivitaiKey.UNREADABLE });
  put('not a kept key');
  assert.equal(keys.key(), 'forgekey', 'a broken value in settings.json is no key');
});

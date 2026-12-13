'use strict';
// The rules main/ipc.js follows for Bloom's engine and its pages (main/comfy-setup.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../main/comfy-setup.js');

test('the engine: off for a test app, a stand-in run as Node, or John\'s ComfyUI with its log in the settings folder', () => {
  assert.deepEqual(S.engineOptions({}, 'D:\\s', { KAJIBA_COMFY: 'off' }), { off: true, port: 8189 });
  assert.deepEqual(S.engineOptions({}, 'D:\\s', { KAJIBA_COMFY: 'C:\\t\\fake.js', KAJIBA_COMFY_PORT: '9001', KAJIBA_COMFY_ARGS: '--delay 3000' }, 'node.exe'), {
    port: 9001, command: { file: 'node.exe', args: ['C:\\t\\fake.js', '--port', '9001', '--delay', '3000'], env: { ELECTRON_RUN_AS_NODE: '1' } },
  });
  const { extra, ...real } = S.engineOptions({ comfyRoot: 'E:\\Comfy' }, 'D:\\s', {});
  assert.equal(typeof extra, 'function');
  assert.deepEqual(real, { port: 8189, root: 'E:\\Comfy', apps: [], log: path.join('D:\\s', 'comfy.log') });
  assert.deepEqual(S.engineOptions({}, 'D:\\s', { LOCALAPPDATA: 'C:\\L' }).apps, [path.join('C:\\L', 'Programs', 'ComfyUI'), path.join('C:\\L', 'Programs', '@comfyorgcomfyui-electron')], 'where ComfyUI Desktop\'s main.py may be');
  assert.equal(S.engineOptions({}, 'D:\\s', {}).root, 'C:\\AI\\ComfyUI');
});

test('ComfyUI starts with Kajiba\'s own node folder, named from its file\'s folder; without it when it cannot be made', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-nodes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = S.engineOptions({}, dir, {}).extra();
  assert.equal(file, path.join(dir, 'nodes.yaml'));
  assert.ok(fs.statSync(path.join(dir, 'nodes')).isDirectory());
  assert.match(fs.readFileSync(file, 'utf8'), /\nkajiba:\n {2}custom_nodes: nodes\n$/);
  // What is in the folder stays when ComfyUI starts again.
  fs.mkdirSync(path.join(dir, 'nodes', 'a-pack'));
  S.engineOptions({}, dir, {}).extra();
  assert.deepEqual(fs.readdirSync(path.join(dir, 'nodes')), ['a-pack']);
  // A settings folder that cannot hold it (here a file is in the way) stops no ComfyUI.
  const blocked = path.join(dir, 'file');
  fs.writeFileSync(blocked, '');
  assert.equal(S.engineOptions({}, blocked, {}).extra(), null);
});

test('Forge\'s folder: none for a test app, the test\'s, the settings\' or the usual one', () => {
  assert.equal(S.forgeFolder({ forgeRoot: 'E:\\Forge' }, { KAJIBA_FORGE: 'off' }), null);
  assert.equal(S.forgeFolder({ forgeRoot: 'E:\\Forge' }, { KAJIBA_FORGE: 'C:\\t\\forge' }), 'C:\\t\\forge');
  assert.equal(S.forgeFolder({ forgeRoot: 'E:\\Forge' }, {}), 'E:\\Forge');
  assert.equal(S.forgeFolder({}, {}), 'C:\\AI\\ForgeNeo');
});

test('the Civitai key is LoRA Info\'s in Forge\'s config, or none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-key-'));
  try {
    assert.equal(S.forgeKey(null), '');
    assert.equal(S.forgeKey(dir), '');
    fs.writeFileSync(path.join(dir, 'config.json'), '{ broken');
    assert.equal(S.forgeKey(dir), '');
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ lora_info_api_key: '  abc  ', prompt_smith_api_key: 'other' }));
    assert.equal(S.forgeKey(dir), 'abc');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a page that leaves Bloom has its jobs stopped and ComfyUI\'s models let go; one that comes back to Bloom only its jobs', () => {
  const bloom = 'kajiba://app/editors/bloom/index.html', start = 'kajiba://app/launcher/index.html';
  assert.deepEqual(S.onNavigate(bloom, start), { cancel: true, free: true });
  assert.deepEqual(S.onNavigate(bloom, bloom + '?project=a'), { cancel: true, free: false }, 'Bloom again: a new page, the old jobs no one\'s');
  assert.deepEqual(S.onNavigate(start, bloom), { cancel: false, free: false });
  assert.deepEqual(S.onNavigate('', start), { cancel: false, free: false });
  assert.equal(S.isBloom('kajiba://app/editors/bloomx/index.html'), false);
  // Cut has ComfyUI too (Create): the same rules, and from the one to the other lets go as well.
  const cut = 'kajiba://app/editors/cut/index.html';
  assert.deepEqual([S.editorOf(cut + '?project=a'), S.editorOf(bloom), S.editorOf(start), S.editorOf(undefined)], ['cut', 'bloom', null, null]);
  assert.deepEqual(S.onNavigate(cut, start), { cancel: true, free: true });
  assert.deepEqual(S.onNavigate(cut, cut + '?project=a'), { cancel: true, free: false });
  assert.deepEqual(S.onNavigate(bloom, cut), { cancel: true, free: true });
});

test('a page writes its editor\'s log, never ComfyUI\'s or one that is not there', () => {
  for (const kind of ['cut', 'bloom', 'wave']) assert.equal(S.pageWrites(kind), true, kind);
  for (const kind of ['comfyui', 'main', '../x', '', undefined]) assert.equal(S.pageWrites(kind), false, String(kind));
});

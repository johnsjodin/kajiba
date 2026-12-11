'use strict';
// Where ComfyUI is looked for before anyone is asked, and what it says it has (main/comfy-find.js, docs/first-run.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Find = require('../main/comfy-find.js');

const has = (...files) => (f) => files.includes(f);
const swarm = (R) => [path.join(R, 'venv', 'Scripts', 'python.exe'), path.join(R, 'ComfyUI', 'main.py')];
const portable = (R) => [path.join(R, 'python_embeded', 'python.exe'), path.join(R, 'ComfyUI', 'main.py')];

test('a running ComfyUI tells its folder by the whole path of its main.py, or Desktop\'s --base-directory', () => {
  assert.deepEqual(Find.fromArgv(['D:\\P\\ComfyUI\\main.py', '--windows-standalone-build']), ['D:\\P\\ComfyUI', 'D:\\P']);
  assert.deepEqual(Find.fromArgv(['E:\\App\\resources\\ComfyUI\\main.py', '--base-directory', 'D:\\Docs\\ComfyUI', '--port', '8000']),
    ['D:\\Docs\\ComfyUI', 'E:\\App\\resources\\ComfyUI', 'E:\\App\\resources']);
  for (const not of [['ComfyUI\\main.py'], ['main.py', '--base-directory', 'relative'], [], null, 'main.py', [7]]) assert.deepEqual(Find.fromArgv(not), [], JSON.stringify(not));
});

test('Desktop\'s folder is read from the two lines its app writes, and nothing else is taken for it', () => {
  assert.equal(Find.desktopBase('comfyui_desktop:\n  base_path: C:\\Users\\a\\Documents\\ComfyUI\n'), 'C:\\Users\\a\\Documents\\ComfyUI');
  assert.equal(Find.desktopBase('comfyui:\r\n  base_path: "D:\\C"\r\n'), 'D:\\C', 'an older file, quoted, with Windows line ends');
  assert.equal(Find.desktopBase('other:\n  base_path: D:\\C\n'), null, 'another section');
  assert.equal(Find.desktopBase('comfyui_desktop:\n  base_path: relative\n'), null);
  assert.equal(Find.desktopBase(null), null);
});

test('the folders are looked in in order, each once, and the first that is an install is offered', () => {
  const list = Find.candidates({ running: ['C:\\AI\\comfyui'], desktop: 'D:\\Docs\\ComfyUI', home: 'C:\\Users\\a', documents: 'D:\\Docs' });
  assert.deepEqual(list.slice(0, 3), ['C:\\AI\\comfyui', 'D:\\Docs\\ComfyUI', 'C:\\ComfyUI_windows_portable'], 'the running one first; the default and Documents\\ComfyUI once');
  assert.ok(list.includes(path.join('C:\\Users\\a', 'Desktop', 'ComfyUI_windows_portable')));
  assert.deepEqual(Find.first(['C:\\none', 'D:\\P'], has(...portable('D:\\P')), []), { root: 'D:\\P', kind: 'portable' });
  assert.equal(Find.first(['C:\\none'], has(), []), null);
});

test('look: a running ComfyUI before the places on the disk, Desktop\'s file, and the tests\' own folders', async () => {
  const env = { APPDATA: 'C:\\R', LOCALAPPDATA: 'C:\\L' };
  const ways = (files, argvs = {}, yaml = null) => ({
    env, home: 'C:\\Users\\a', documents: 'C:\\Users\\a\\Documents', exists: has(...files),
    read: (p) => (p === path.join('C:\\R', 'ComfyUI', 'extra_models_config.yaml') ? yaml : null),
    stats: async (port) => (argvs[port] ? { system: { argv: argvs[port] } } : null),
  });
  const both = [...swarm('C:\\AI\\ComfyUI'), ...portable('E:\\P')];
  assert.deepEqual(await Find.look(ways(both)), { root: 'C:\\AI\\ComfyUI', kind: 'beside' });
  assert.deepEqual(await Find.look(ways(both, { 8188: ['E:\\P\\ComfyUI\\main.py'] })), { root: 'E:\\P', kind: 'portable' });
  const app = path.join('C:\\L', 'Programs', 'ComfyUI');
  const desktop = [path.join('F:\\D', '.venv', 'Scripts', 'python.exe'), path.join(app, 'resources', 'ComfyUI', 'main.py')];
  assert.deepEqual(await Find.look(ways(desktop, {}, 'comfyui_desktop:\n  base_path: F:\\D\n')), { root: 'F:\\D', kind: 'desktop' });
  assert.equal(await Find.look(ways([])), null);
  // A folder on another computer, from a port or Desktop's file, is never looked in: looking opens a connection to that computer
  // (security review 2026-12-11, first-run 2). Choose folder still takes one, and asks first.
  const looked = [];
  const share = { ...ways([], { 8188: ['\\\\nas\\c\\ComfyUI\\main.py'], 8000: ['\\\\.\\UNC\\nas\\d\\ComfyUI\\main.py'] }, 'comfyui:\n  base_path: //nas/e\n'),
    exists: (p) => { looked.push(p); return false; } };
  assert.equal(await Find.look(share), null);
  assert.deepEqual(looked.filter((p) => /nas/i.test(p)), []);
  const asked = [];
  const own = { ...ways(portable('G:\\T')), env: { KAJIBA_COMFY_LOOK: ['G:\\none', 'G:\\T'].join(path.delimiter) }, stats: async (p) => { asked.push(p); return null; } };
  assert.deepEqual([await Find.look(own), asked], [{ root: 'G:\\T', kind: 'portable' }, []], 'no port is asked in a test');
});

test('what ComfyUI has is counted from its loaders\' lists, in both ways it writes a list', () => {
  const info = {
    LoraLoader: { input: { required: { lora_name: [['a', 'b', 'c']] } } },
    CheckpointLoaderSimple: { input: { required: { ckpt_name: ['COMBO', { options: ['x'] }] } } },
  };
  assert.deepEqual(Find.counted(info), { loras: 3, checkpoints: 1, diffusion: 0 });
  assert.equal(Find.countSaid(Find.counted(info)), '3 LoRAs and 1 checkpoint');
  assert.equal(Find.countSaid({ loras: 214, checkpoints: 12, diffusion: 3 }), '214 LoRAs, 12 checkpoints and 3 diffusion models');
  assert.deepEqual(Find.counted(null), { loras: 0, checkpoints: 0, diffusion: 0 });
});

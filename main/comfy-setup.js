// The rules main/ipc.js follows for Bloom's engine and its pages, apart from Electron so that they are tested in node
// (tests/comfy-setup.test.js; codecheck 2026-12-09: they were in ipc.js, which no test reaches).
'use strict';
const fs = require('fs');
const path = require('path');
const Comfy = require('./comfy.js');
const ComfyFind = require('./comfy-find.js');
const Library = require('./library.js');
const Log = require('./log.js');
const OwnNodes = require('./own-nodes.js');

// Bloom's engine (main/engine.js). KAJIBA_COMFY is for the tests: "off" (a test app starts no ComfyUI, tests/helpers/app.js), or
// a stand-in's script (tests/helpers/fake-comfy.js), run by this program as Node, with KAJIBA_COMFY_PORT and KAJIBA_COMFY_ARGS.
function engineOptions(settings, settingsDir, env = process.env, node = process.execPath) {
  const port = Number(env.KAJIBA_COMFY_PORT) || Comfy.PORT;
  if (env.KAJIBA_COMFY === 'off') return { off: true, port };
  if (env.KAJIBA_COMFY && /\.js$/.test(env.KAJIBA_COMFY)) {
    const more = env.KAJIBA_COMFY_ARGS ? env.KAJIBA_COMFY_ARGS.split(' ') : [];
    return { port, command: { file: node, args: [env.KAJIBA_COMFY, '--port', String(port), ...more], env: { ELECTRON_RUN_AS_NODE: '1' } } };
  }
  return { port, root: settings.comfyRoot || Comfy.DEFAULT_ROOT, apps: ComfyFind.apps(env), log: path.join(settingsDir, 'comfy.log'), extra: () => OwnNodes.prepare(settingsDir) };
}

// Where Bloom imports Forge's styles and wildcards from. KAJIBA_FORGE is for the tests: "off" (a test app imports nothing from
// John's Forge, tests/helpers/app.js) or a folder.
function forgeFolder(settings, env = process.env) {
  if (env.KAJIBA_FORGE === 'off') return null;
  return env.KAJIBA_FORGE || settings.forgeRoot || Library.DEFAULT_FORGE;
}

// The Civitai key John gave LoRA Info in Forge (config.json, lora_info_api_key), or ''. Read when a download needs it, never kept.
function forgeKey(forge) {
  if (!forge) return '';
  try {
    const key = JSON.parse(fs.readFileSync(path.join(forge, 'config.json'), 'utf8')).lora_info_api_key;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

// The editor a page is when ComfyUI works for it: 'bloom', 'cut' (Create) or null.
const editorOf = (url) => (/^kajiba:\/\/app\/editors\/(bloom|cut)\/index\.html/.exec(String(url || '')) || [])[1] || null;
const isBloom = (url) => editorOf(url) === 'bloom';

// A page that goes from `was` to `url`: its jobs stop when it was Bloom or Cut (a new Bloom page is a new page, its old jobs no
// one's), and ComfyUI lets go of its models when it leaves that editor for something else.
const onNavigate = (was, url) => ({ cancel: !!editorOf(was), free: !!editorOf(was) && editorOf(was) !== editorOf(url) });

// The logs a page may write: its editor's. ComfyUI's is written only by the main process, with ComfyUI's own words.
const pageWrites = (kind) => kind !== 'comfyui' && Log.isKind(kind);

module.exports = { engineOptions, forgeFolder, forgeKey, editorOf, isBloom, onNavigate, pageWrites };

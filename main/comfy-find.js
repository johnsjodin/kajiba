// Where ComfyUI is, looked for before anyone is asked (docs/first-run.md, "ComfyUI: en fråga, resten frågas ComfyUI"): a ComfyUI
// that answers already tells where it was started from, then the places the ways of installing it use. The first folder that is
// an install (main/comfy.js install) is offered on the start page with Use it. Also what ComfyUI says it has once it runs. The
// rules are pure; look() takes its ways to the disk and the network, so the tests give their own (tests/comfy-find.test.js).
'use strict';
const path = require('path');
const Comfy = require('./comfy.js');
const Settings = require('./settings.js');

// The ports a ComfyUI started by hand answers on: ComfyUI's own, and ComfyUI Desktop's (its constants.ts). Never Bloom's (8189).
const PORTS = Object.freeze([8188, 8000]);

// Where ComfyUI Desktop's app may be installed, for its main.py (Comfy.layouts). Not in Desktop's code: its installer is built by
// ToDesktop, whose settings are not in the repository, so these are the usual per-user folders for its name and its product name.
function apps(env) {
  const local = env.LOCALAPPDATA;
  return local ? [path.join(local, 'Programs', 'ComfyUI'), path.join(local, 'Programs', '@comfyorgcomfyui-electron')] : [];
}

const flag = (argv, name) => {
  const at = argv.indexOf(name);
  return at >= 0 && typeof argv[at + 1] === 'string' ? argv[at + 1] : null;
};

// The folders a running ComfyUI was started from, from its sys.argv (/system_stats): Desktop's --base-directory, and the folder
// of main.py and the one above it (a portable package or SwarmUI's). A main.py given without its whole path says nothing.
function fromArgv(argv) {
  if (!Array.isArray(argv) || typeof argv[0] !== 'string') return [];
  const base = flag(argv, '--base-directory');
  const found = base && path.isAbsolute(base) ? [base] : [];
  if (path.isAbsolute(argv[0]) && /main\.py$/i.test(argv[0])) found.push(path.dirname(argv[0]), path.dirname(path.dirname(argv[0])));
  return found;
}

// ComfyUI Desktop's own folder, from the YAML file its app keeps it in (comfyServerConfig.ts: comfyui_desktop.base_path, or
// comfyui.base_path in an older one), read as the two lines it writes; null when there is none.
function desktopBase(text) {
  let section = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const top = /^([A-Za-z_]\w*):\s*$/.exec(line);
    if (top) { section = top[1]; continue; }
    const m = /^\s+base_path:\s*['"]?(.+?)['"]?\s*$/.exec(line);
    if (m && (section === 'comfyui_desktop' || section === 'comfyui') && path.isAbsolute(m[1])) return m[1];
  }
  return null;
}

// The folders to look in, in order, each once: the running ones', John's, Desktop's, then where the portable package is mostly
// unpacked and a clone mostly made.
function candidates({ running = [], desktop = null, home = '', documents = '' }) {
  const list = [...running, Comfy.DEFAULT_ROOT, desktop, documents && path.join(documents, 'ComfyUI'),
    'C:\\ComfyUI_windows_portable', home && path.join(home, 'ComfyUI_windows_portable'),
    home && path.join(home, 'Desktop', 'ComfyUI_windows_portable'), 'C:\\ComfyUI', home && path.join(home, 'ComfyUI')];
  const seen = new Set();
  return list.filter((dir) => {
    if (!dir) return false;
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The first of `list` that is an install: { root, kind }, or null.
function first(list, exists, desktopApps) {
  for (const root of list) {
    const way = Comfy.install(root, exists, desktopApps);
    if (way) return { root, kind: way.kind };
  }
  return null;
}

// What `info` (/object_info) says ComfyUI has: its LoRAs, checkpoints and diffusion models, by the loaders' lists.
function counted(info) {
  const list = (cls, input) => {
    const spec = info && info[cls] && info[cls].input && info[cls].input.required && info[cls].input.required[input];
    if (!Array.isArray(spec)) return 0;
    if (Array.isArray(spec[0])) return spec[0].length;
    return spec[1] && Array.isArray(spec[1].options) ? spec[1].options.length : 0;
  };
  return { loras: list('LoraLoader', 'lora_name'), checkpoints: list('CheckpointLoaderSimple', 'ckpt_name'), diffusion: list('UNETLoader', 'unet_name') };
}

const many = (n, one, more) => n + ' ' + (n === 1 ? one : more);

// The start page's words for it: "214 LoRAs, 12 checkpoints and 3 diffusion models".
function countSaid({ loras, checkpoints, diffusion }) {
  const parts = [many(loras, 'LoRA', 'LoRAs'), many(checkpoints, 'checkpoint', 'checkpoints')];
  if (diffusion) parts.push(many(diffusion, 'diffusion model', 'diffusion models'));
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

// Looks: { root, kind } or null. ways: env, home, documents, exists(path), read(path) (a file's text, or null), stats(port)
// (the running ComfyUI's /system_stats, or null). KAJIBA_COMFY_LOOK, for the tests, is the folders to look in, and no port is asked.
async function look({ env, home, documents, exists, read, stats }) {
  const desktopApps = apps(env);
  if (env.KAJIBA_COMFY_LOOK) return first(env.KAJIBA_COMFY_LOOK.split(path.delimiter).filter(Boolean), exists, desktopApps);
  const running = [];
  for (const port of PORTS) {
    const answer = await stats(port).catch(() => null);
    running.push(...fromArgv(answer && answer.system && answer.system.argv));
  }
  const desktop = env.APPDATA ? desktopBase(read(path.join(env.APPDATA, 'ComfyUI', 'extra_models_config.yaml'))) : null;
  // A folder on another computer is not looked in: looking opens a connection to it, and sends who John is (security review
  // 2026-12-11, first-run 2). The port and the file are anyone's to write; Choose folder takes one, and asks first.
  const here = (dir) => !!dir && !Settings.onNetwork(dir);
  return first(candidates({ running: running.filter(here), desktop: here(desktop) ? desktop : null, home, documents }), exists, desktopApps);
}

module.exports = { PORTS, apps, fromArgv, desktopBase, candidates, first, counted, countSaid, look };

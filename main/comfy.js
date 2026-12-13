// ComfyUI as Bloom's engine (docs/bloom-generate.md, "Att starta ComfyUI"): where an install keeps what it is started from, the
// command that starts it, and one request to it. No Electron; tested in node (tests/comfy.test.js). The process is main/engine.js.
'use strict';
const http = require('http');
const path = require('path');

// Not ComfyUI's own 8188, so that a ComfyUI started by hand is never taken for Bloom's, nor Bloom's for it.
const PORT = 8189;
const HOST = '127.0.0.1';
// Where ComfyUI is on John's computer (SwarmUI's layout: the venv beside the ComfyUI folder). Settings can name another.
const DEFAULT_ROOT = 'C:\\AI\\ComfyUI';

const venvPython = (dir) => path.join(dir, 'Scripts', 'python.exe');

// The ways ComfyUI is installed on Windows (docs/first-run.md), each with the Python and main.py it is started with, from the
// folder one chooses:
// - beside: the venv beside the ComfyUI folder (SwarmUI's, John's C:\AI\ComfyUI);
// - portable: ComfyUI's portable package (ComfyUI_windows_portable), with its python_embeded;
// - inside: a clone of ComfyUI with its venv (venv or .venv) in it;
// - desktop: ComfyUI Desktop's own folder (its "base path": .venv, models, user, input, output), whose main.py is in the app,
//   in resources\ComfyUI of one of `apps` (where the app may be installed). Read from Desktop's code (Comfy-Org/desktop,
//   comfyServer.ts and virtualEnvironment.ts, 2026-12-11), not tried on an installed Desktop: the folder the app is installed in
//   was not in it, so `apps` holds the likely ones (main/comfy-find.js).
// `args`: what the install needs besides the port; Desktop's are the ones its app gives (comfyServer.ts coreLaunchArgs).
function layouts(root, apps = []) {
  const nested = path.join(root, 'ComfyUI');
  const list = [
    { kind: 'beside', python: venvPython(path.join(root, 'venv')), dir: nested, main: path.join(nested, 'main.py'), args: [] },
    { kind: 'portable', python: path.join(root, 'python_embeded', 'python.exe'), dir: nested, main: path.join(nested, 'main.py'), args: [] },
    { kind: 'inside', python: venvPython(path.join(root, 'venv')), dir: root, main: path.join(root, 'main.py'), args: [] },
    { kind: 'inside', python: venvPython(path.join(root, '.venv')), dir: root, main: path.join(root, 'main.py'), args: [] },
  ];
  for (const app of apps) {
    const code = path.join(app, 'resources', 'ComfyUI');
    list.push({
      kind: 'desktop', python: venvPython(path.join(root, '.venv')), dir: root, main: path.join(code, 'main.py'),
      args: ['--base-directory', root, '--user-directory', path.join(root, 'user'), '--input-directory', path.join(root, 'input'),
        '--output-directory', path.join(root, 'output'), '--front-end-root', path.join(code, 'web_custom_versions', 'desktop_app')],
    });
  }
  return list;
}

// The install at `root`: the first way whose Python and main.py are both there, or null. `exists` answers for a path.
function install(root, exists, apps = []) {
  if (!root) return null;
  return layouts(root, apps).find((way) => exists(way.python) && exists(way.main)) || null;
}

// How Bloom starts it: on this computer only, on Bloom's port, and never with a browser (a Windows standalone build opens one
// unless told not to, comfy/cli_args.py). `way` is install()'s; extra: a file of extra paths (main/own-nodes.js), or null.
const LEAN = '--cache-none';
// `lean`: each part of a workflow is let go of when it has done its work (Cut's Create: Wan's two models and its text encoder do not
// fit in 32 GB of memory together, docs/cut-generate.md). Bloom keeps them, so that the next picture starts at once.
function command(way, port = PORT, extra = null, lean = false) {
  return { file: way.python, args: [way.main, ...way.args, '--port', String(port), '--listen', HOST, '--disable-auto-launch', ...(lean ? [LEAN] : []), ...(extra ? ['--extra-model-paths-config', extra] : [])], cwd: way.dir };
}

// Why ComfyUI cannot be started from `root`, as a sentence for the page, or null when it can.
function missing(root, exists, apps = []) {
  if (!root) return 'No ComfyUI folder is set.';
  if (install(root, exists, apps)) return null;
  const mains = [...new Set(layouts(root, apps).map((way) => way.main))];
  if (mains.some((main) => exists(main))) {
    return 'ComfyUI in ' + root + ' has no Python: there is no venv\\Scripts\\python.exe beside it, no python_embeded\\python.exe and no .venv.';
  }
  return 'ComfyUI was not found in ' + root + ': there is no ComfyUI\\main.py or main.py in it, and it is not the folder of ComfyUI Desktop.';
}

// One request to ComfyUI on `port`: JSON out and in. A status that is not 2xx rejects with ComfyUI's own message when it gave one.
// `most`: the bytes the answer may have (the start page asks whatever answers on a port, and `timeout` is for a quiet connection,
// so one that keeps sending was never cut off; security review 2026-12-11, first-run 3).
function request(port, method, route, body, timeout = 10000, most = Infinity) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: HOST, port, method, path: route, timeout,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      const parts = [];
      let bytes = 0;
      res.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > most) req.destroy(new Error(route + ' answered with more than ' + most + ' bytes, longer than it may be'));
        else parts.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json === null ? text : json);
        else reject(new Error(answerError(res.statusCode, json, text)));
      });
    });
    req.on('timeout', () => req.destroy(new Error('ComfyUI did not answer in ' + Math.round(timeout / 1000) + ' s')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// A PNG into ComfyUI's temp folder under `name` (server.py /upload/image: type temp, overwrite, so that a job's own name is its
// picture), for a LoadImage that names it "name [temp]". ComfyUI empties temp when it starts. Answers the name ComfyUI gave it.
function upload(port, name, png, timeout = 60000) {
  const boundary = 'kajiba' + Math.random().toString(36).slice(2);
  const field = (key, value) => '--' + boundary + '\r\nContent-Disposition: form-data; name="' + key + '"\r\n\r\n' + value + '\r\n';
  const body = Buffer.concat([
    Buffer.from(field('type', 'temp') + field('overwrite', 'true')
      + '--' + boundary + '\r\nContent-Disposition: form-data; name="image"; filename="' + name + '"\r\nContent-Type: image/png\r\n\r\n'),
    png,
    Buffer.from('\r\n--' + boundary + '--\r\n'),
  ]);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: HOST, port, method: 'POST', path: '/upload/image', timeout,
      headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Content-Length': body.length },
    }, (res) => {
      const parts = [];
      res.on('data', (chunk) => parts.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        if (res.statusCode >= 200 && res.statusCode < 300 && json && typeof json.name === 'string') resolve(json.name);
        else reject(new Error('ComfyUI did not take the picture ' + name + ' (' + answerError(res.statusCode, json, text) + ')'));
      });
    });
    req.on('timeout', () => req.destroy(new Error('ComfyUI did not take the picture in ' + Math.round(timeout / 1000) + ' s')));
    req.on('error', reject);
    req.end(body);
  });
}

// ComfyUI's message for a refused request: /prompt answers { error: { message, details }, node_errors }.
function answerError(status, json, text) {
  const error = json && json.error;
  if (error && typeof error === 'object') return [error.message, error.details].filter(Boolean).join(': ') || 'ComfyUI answered ' + status;
  if (typeof error === 'string') return error;
  return 'ComfyUI answered ' + status + (text ? ': ' + String(text).slice(0, 200) : '');
}

// Whether a ComfyUI answers on `port`, and its version: null when nothing does.
async function probe(port, timeout = 2000) {
  try {
    const stats = await request(port, 'GET', '/system_stats', undefined, timeout);
    return stats && stats.system ? { version: String(stats.system.comfyui_version || '') } : null;
  } catch {
    return null;
  }
}

module.exports = { PORT, HOST, LEAN, DEFAULT_ROOT, layouts, install, command, missing, request, upload, answerError, probe };

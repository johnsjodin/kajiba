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

// The files an install at `root` is started from: its venv's Python and its main.py.
function install(root) {
  const dir = path.join(root, 'ComfyUI');
  return { python: path.join(root, 'venv', 'Scripts', 'python.exe'), dir, main: path.join(dir, 'main.py') };
}

// How Bloom starts it: on this computer only, on Bloom's port, and never with a browser (a Windows standalone build opens one
// unless told not to, comfy/cli_args.py).
function command(root, port = PORT) {
  const { python, dir, main } = install(root);
  return { file: python, args: [main, '--port', String(port), '--listen', HOST, '--disable-auto-launch'], cwd: dir };
}

// Why ComfyUI cannot be started from `root`, as a sentence for the page, or null when it can. `exists` answers for a path.
function missing(root, exists) {
  if (!root) return 'No ComfyUI folder is set.';
  const { python, main } = install(root);
  if (!exists(main)) return 'ComfyUI was not found in ' + root + ': there is no ComfyUI\\main.py.';
  if (!exists(python)) return 'ComfyUI in ' + root + ' has no Python: there is no venv\\Scripts\\python.exe.';
  return null;
}

// One request to ComfyUI on `port`: JSON out and in. A status that is not 2xx rejects with ComfyUI's own message when it gave one.
function request(port, method, route, body, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: HOST, port, method, path: route, timeout,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      const parts = [];
      res.on('data', (chunk) => parts.push(chunk));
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

module.exports = { PORT, HOST, DEFAULT_ROOT, install, command, missing, request, upload, answerError, probe };

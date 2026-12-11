// Motrix, John's download manager (aria2 inside, JSON-RPC on this computer): a download from Bloom's gallery goes there when it
// runs, so that John sees it, where it goes, how large it is and how long is left, and can pause or stop it (docs/bloom-generate.md,
// stage 8b). Its key (rpc-secret) is read from Motrix's own settings and goes only to Motrix, at 127.0.0.1. No Electron; fetch is
// given. tests/civitai-download.test.js, against tests/helpers/fake-motrix.js.
'use strict';
const fs = require('fs');
const path = require('path');

const PORT = 16800;
const TIMEOUT = 5000;

// Motrix's port and key from its system.json (%APPDATA%\Motrix), or null when there is none to read.
function readConfig(appData) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(appData, 'Motrix', 'system.json'), 'utf8')) || {};
    const port = Number.parseInt(c['rpc-listen-port'], 10);
    return { address: 'http://127.0.0.1:' + (port > 0 && port < 65536 ? port : PORT), secret: String(c['rpc-secret'] || '') };
  } catch {
    return null;
  }
}

// What aria2's state is in the gallery's words; active and waiting are 'downloading'.
const STATES = { active: 'downloading', waiting: 'downloading', paused: 'paused', complete: 'done', error: 'failed', removed: 'removed' };

// options: config() -> { address, secret } or null (no Motrix), fetch, timeout.
function create(options) {
  const fetch = options.fetch || globalThis.fetch, timeout = options.timeout || TIMEOUT;
  let id = 0;
  async function call(method, ...params) {
    const c = options.config();
    if (!c) throw new Error('Motrix is not set up');
    const u = new URL(c.address);
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') throw new Error('Motrix is asked on this computer only');
    const response = await fetch(new URL('/jsonrpc', u).href, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: c.secret ? ['token:' + c.secret, ...params] : params }),
    });
    const answer = await response.json().catch(() => ({}));
    if (answer.error) throw new Error('Motrix: ' + String(answer.error.message || 'it said no'));
    if (!response.ok) throw new Error('Motrix answered ' + response.status);
    return answer.result;
  }
  return {
    // Whether Motrix answers now.
    async running() {
      if (!options.config()) return false;
      try {
        await call('aria2.getVersion');
        return true;
      } catch {
        return false;
      }
    },
    // A download into `dir` as `out`, checked against its SHA256 by aria2 (which does it for HTTP only with check-integrity); returns
    // its gid. No headers are passed: an address Motrix gets needs no key.
    add(url, o) {
      const opts = { dir: o.dir, out: o.out, 'allow-overwrite': 'true' };
      if (o.sha256) Object.assign(opts, { checksum: 'sha-256=' + String(o.sha256).toLowerCase(), 'check-integrity': 'true' });
      return call('aria2.addUri', [url], opts);
    },
    // { state ('downloading', 'paused', 'done', 'failed', 'removed'), got, total, message }.
    async status(gid) {
      const s = await call('aria2.tellStatus', gid, ['status', 'totalLength', 'completedLength', 'errorMessage']);
      return { state: STATES[s.status] || 'downloading', got: Number(s.completedLength) || 0, total: Number(s.totalLength) || 0, message: String(s.errorMessage || '') };
    },
    remove: (gid) => call('aria2.forceRemove', gid),
  };
}

module.exports = { create, readConfig, PORT };

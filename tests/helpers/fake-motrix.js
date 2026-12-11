// A stand-in for Motrix's aria2 JSON-RPC in the test process (main/motrix.js): aria2.getVersion, aria2.addUri (which fetches the
// address and writes the file into the options' dir and out, checking the checksum as aria2 does: for HTTP only with
// check-integrity), aria2.tellStatus and aria2.forceRemove. start({ secret, hold: true to keep a download active until
// release(gid), spoil: true to write other bytes and not check, as an aria2 that skips the check would }). `calls` lists each call
// with its params (the token taken out) and `tokens` the tokens given. Never the real Motrix.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function start(options = {}) {
  const calls = [], tokens = [], downloads = new Map();
  let next = 1;
  async function fetchInto(d) {
    try {
      const headers = Object.fromEntries((d.opts.header || []).map((h) => [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1).trim()]));
      const response = await fetch(d.url, { headers });
      if (!response.ok) throw new Error('status ' + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (options.spoil) bytes[0] ^= 0xff;
      d.total = bytes.length;
      const want = d.opts['check-integrity'] === 'true' && !options.spoil && /^sha-256=(.+)$/.exec(d.opts.checksum || '');
      if (want && crypto.createHash('sha256').update(bytes).digest('hex') !== want[1]) throw new Error('Checksum validation failed');
      if (d.removed) return;
      fs.writeFileSync(path.join(d.opts.dir, d.opts.out), bytes);
      d.completed = bytes.length;
      if (options.hold) await new Promise((r) => { d.release = r; });
      if (!d.removed) d.status = 'complete';
    } catch (err) {
      d.status = 'error';
      d.error = err.message;
    }
  }
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const answer = (result, error) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(error ? { jsonrpc: '2.0', id: 1, error: { code: 1, message: error } } : { jsonrpc: '2.0', id: 1, result }));
      };
      let call;
      try { call = JSON.parse(body); } catch { return answer(null, 'Parse error'); }
      const params = (call.params || []).slice();
      if (typeof params[0] === 'string' && params[0].startsWith('token:')) tokens.push(params.shift().slice(6));
      else tokens.push(null);
      if (options.secret && tokens[tokens.length - 1] !== options.secret) return answer(null, 'Unauthorized');
      calls.push({ method: call.method, params });
      if (call.method === 'aria2.getVersion') return answer({ version: '1.36.0' });
      if (call.method === 'aria2.addUri') {
        const gid = String(next++).padStart(16, '0');
        const d = { url: params[0][0], opts: params[1] || {}, status: 'active', completed: 0, total: 0 };
        downloads.set(gid, d);
        fetchInto(d);
        return answer(gid);
      }
      if (call.method === 'aria2.tellStatus') {
        const d = downloads.get(params[0]);
        if (!d) return answer(null, 'GID not found');
        return answer({ status: d.status, totalLength: String(d.total), completedLength: String(d.completed), errorMessage: d.error || '' });
      }
      if (call.method === 'aria2.forceRemove') {
        const d = downloads.get(params[0]);
        if (d) { d.removed = true; d.status = 'removed'; if (d.release) d.release(); }
        return answer(params[0]);
      }
      return answer(null, 'Method not found');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const address = 'http://127.0.0.1:' + server.address().port;
    resolve({
      address, calls, tokens,
      release: (gid) => { const d = downloads.get(gid); if (d && d.release) d.release(); },
      close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
    });
  }));
}

module.exports = { start };

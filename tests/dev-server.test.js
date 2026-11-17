'use strict';
// Starts the test server on its own port and checks who it answers and what it
// lets a page save. Only this machine's own pages may read the project or write
// into tmp/, and nothing saved may be served back as a page or a script.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 18767;
const HOST = '127.0.0.1:' + PORT;
const TMP = path.resolve(__dirname, '..', 'tmp');
const SAVED = 'dev-server-test.wav';

let server = null;

test.before(() => new Promise((resolve, reject) => {
  server = spawn(process.execPath, [path.join(__dirname, 'dev-server.js'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  server.once('error', reject);
  server.once('exit', (code) => reject(new Error('The server stopped with code ' + code)));
  server.stdout.once('data', () => resolve());
}));

test.after(() => {
  if (server) server.kill();
  fs.rmSync(path.join(TMP, SAVED), { force: true });
});

// One request; headers are sent exactly as given, so Host can be anything.
function request(method, url, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: url, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('the app is served to its own host', async () => {
  const page = await request('GET', '/', { Host: HOST });
  assert.strictEqual(page.status, 200);
  assert.strictEqual(page.type, 'text/html');
  assert.match(page.body, /<title>Audio Editor<\/title>/);
  assert.strictEqual((await request('GET', '/src/dsp.js', { Host: 'localhost:' + PORT })).status, 200);
});

test('another host name is turned away, also for reading', async () => {
  assert.strictEqual((await request('GET', '/', { Host: 'evil.example:' + PORT })).status, 403);
  assert.strictEqual((await request('GET', '/', { Host: '127.0.0.1:' + (PORT + 1) })).status, 403);
});

test('a request from another site is turned away', async () => {
  const headers = { Host: HOST, Origin: 'https://evil.example' };
  assert.strictEqual((await request('GET', '/src/app.js', headers)).status, 403);
  assert.strictEqual((await request('POST', '/tmp/' + SAVED, headers, 'x')).status, 403);
  assert.strictEqual(fs.existsSync(path.join(TMP, SAVED)), false);
});

test('the page itself can save an export into tmp', async () => {
  const saved = await request('POST', '/tmp/' + SAVED, { Host: HOST, Origin: 'http://' + HOST }, 'pixels');
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(fs.readFileSync(path.join(TMP, SAVED), 'utf8'), 'pixels');
});

test('only export file types can be saved', async () => {
  const headers = { Host: HOST, Origin: 'http://' + HOST };
  for (const name of ['x.html', 'x.js', 'x.svg', 'x', 'x.wav.html', 'x.png']) {
    assert.strictEqual((await request('POST', '/tmp/' + name, headers, '<script>')).status, 400, name);
    assert.strictEqual(fs.existsSync(path.join(TMP, name)), false, name);
  }
});

test('a save cannot leave tmp', async () => {
  const headers = { Host: HOST, Origin: 'http://' + HOST };
  for (const url of ['/tmp/../x.wav', '/tmp/a/b.wav', '/tmp/..%2Fx.wav', '/x.wav', '/tmp/.x.wav']) {
    assert.strictEqual((await request('POST', url, headers, 'x')).status, 400, url);
  }
});

test('a read cannot leave the project', async () => {
  for (const url of ['/..%2F..%2Fpackage.json', '/%2e%2e/%2e%2e/x', '/..%5C..%5Cx']) {
    const res = await request('GET', url, { Host: HOST });
    assert.ok(res.status === 403 || res.status === 404, url + ' gave ' + res.status);
  }
});

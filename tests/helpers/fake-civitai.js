// A stand-in for Civitai's API in the test process: /api/v1/model-versions/by-hash/<hash>, /api/v1/models/<id>, and pictures at
// /images/<name>. Started on a free port; `base` is what main/civitai-client.js (or a test app's KAJIBA_CIVITAI) takes.
// start({ versions: { <hash>: version }, models: { <id>: model }, status: code for every answer, wait: seconds of a 429 }).
// `asked` lists each path asked for, in order.
'use strict';
const http = require('http');
const { tinyPng } = require('./tiny-png.js');

function start(options = {}) {
  const asked = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    asked.push(url.pathname);
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type, ...(code === 429 && options.wait !== undefined ? { 'Retry-After': String(options.wait) } : {}) });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    if (options.status) return send(options.status, { error: 'stand-in says ' + options.status });
    let m = /^\/api\/v1\/model-versions\/by-hash\/([0-9a-f]+)$/.exec(url.pathname);
    if (m) return options.versions && options.versions[m[1]] ? send(200, options.versions[m[1]]) : send(404, { error: 'Model not found' });
    m = /^\/api\/v1\/models\/(\d+)$/.exec(url.pathname);
    if (m) return options.models && options.models[m[1]] ? send(200, options.models[m[1]]) : send(404, { error: 'No model with id ' + m[1] });
    if (url.pathname.startsWith('/images/')) return send(200, tinyPng(), 'image/png');
    return send(404, { error: 'Not here' });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const origin = 'http://127.0.0.1:' + server.address().port;
    resolve({ origin, base: origin + '/api/v1', asked, close: () => new Promise((done) => server.close(done)) });
  }));
}

module.exports = { start };

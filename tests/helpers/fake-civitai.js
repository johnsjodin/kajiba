// A stand-in for Civitai's API in the test process: /api/v1/model-versions/by-hash/<hash>, /api/v1/models/<id>, and pictures at
// /images/<name>; for the gallery's search and downloads (stage 8b) also /api/v1/enums, /api/v1/models?<search>,
// /api/v1/model-versions/<id>, and /api/download/models/<id>, which sends the file from /files/<id> (as Civitai sends it on to its
// storage). Started on a free port; `base` is what main/civitai-client.js (or a test app's KAJIBA_CIVITAI) takes.
// start({ versions: { <hash>: version }, models: { <id>: model }, status: code for every answer, wait: seconds of a 429,
//   search: (URLSearchParams) -> answer (null: a 503), byId: { <version id>: version }, files: { <version id>: Buffer }, key: the key a download
//   wants (401 without it), direct: true to send the file at once, enums: [base models], delay: ms before a download address answers }).
// `asked` lists each path asked for, in order, and `searches` each search's parameters; `auth` the Authorization headers.
'use strict';
const http = require('http');
const { tinyPng } = require('./tiny-png.js');

function start(options = {}) {
  const asked = [], searches = [], auth = [];
  // A download address answers after options.delay ms, when it is set (a test does something while a file is on its way).
  const server = http.createServer((req, res) => {
    if (options.delay && req.url.startsWith('/api/download/')) setTimeout(() => answer(req, res), options.delay);
    else answer(req, res);
  });
  function answer(req, res) {
    const url = new URL(req.url, 'http://x');
    asked.push(url.pathname);
    const send = (code, body, type = 'application/json', headers = {}) => {
      res.writeHead(code, { 'Content-Type': type, ...headers, ...(code === 429 && options.wait !== undefined ? { 'Retry-After': String(options.wait) } : {}) });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    if (options.status) return send(options.status, { error: 'stand-in says ' + options.status });
    let m = /^\/api\/v1\/model-versions\/by-hash\/([0-9a-f]+)$/.exec(url.pathname);
    if (m) return options.versions && options.versions[m[1]] ? send(200, options.versions[m[1]]) : send(404, { error: 'Model not found' });
    m = /^\/api\/v1\/model-versions\/(\d+)$/.exec(url.pathname);
    if (m) return options.byId && options.byId[m[1]] ? send(200, options.byId[m[1]]) : send(404, { error: 'No version with id ' + m[1] });
    m = /^\/api\/v1\/models\/(\d+)$/.exec(url.pathname);
    if (m) return options.models && options.models[m[1]] ? send(200, options.models[m[1]]) : send(404, { error: 'No model with id ' + m[1] });
    if (url.pathname === '/api/v1/models') {
      searches.push(url.searchParams);
      const found = options.search ? options.search(url.searchParams) : { items: [], metadata: {} };
      return found === null ? send(503, { error: 'stand-in is down' }) : send(200, found); // a search answered null: Civitai is down
    }
    if (url.pathname === '/api/v1/enums') return send(200, { BaseModel: options.enums || ['SD 1.5', 'SDXL 1.0', 'Pony', 'Illustrious', 'NoobAI', 'Krea 2'] });
    m = /^\/api\/download\/models\/(\d+)$/.exec(url.pathname);
    if (m) {
      auth.push(req.headers.authorization || '');
      if (options.key && req.headers.authorization !== 'Bearer ' + options.key) return send(401, { error: 'Log in' });
      if (!options.files || !options.files[m[1]]) return send(404, { error: 'No file' });
      if (options.direct) return send(200, options.files[m[1]], 'application/octet-stream');
      return send(302, '', 'text/plain', { Location: '/files/' + m[1] + '?signed=1' });
    }
    m = /^\/files\/(\d+)$/.exec(url.pathname);
    if (m) {
      auth.push(req.headers.authorization || '');
      return options.files && options.files[m[1]] ? send(200, options.files[m[1]], 'application/octet-stream') : send(404, { error: 'No file' });
    }
    if (url.pathname.startsWith('/images/')) return send(200, tinyPng(), 'image/png');
    return send(404, { error: 'Not here' });
  }
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const origin = 'http://127.0.0.1:' + server.address().port;
    resolve({ origin, base: origin + '/api/v1', asked, searches, auth, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) });
  }));
}

module.exports = { start };

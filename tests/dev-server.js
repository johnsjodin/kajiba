'use strict';
// Local server for trying the app from a test: serves the project folder, and
// lets the page save a file into tmp/ (POST /tmp/<name>) so a saved image can be
// checked with ffprobe or pixel by pixel. Listens on 127.0.0.1 only. Not part of the app.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, 'tmp');
const PORT = Number(process.argv[2]) || 8766;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_UPLOAD = 256 * 1024 * 1024;

// Only this server's own pages may use it: a request under another host name
// (DNS rebinding) or a write sent by another site's page is refused.
const HOSTS = ['127.0.0.1:' + PORT, 'localhost:' + PORT];
const ORIGINS = HOSTS.map((host) => 'http://' + host);

http.createServer((req, res) => {
  if (!HOSTS.includes(req.headers.host)) {
    res.writeHead(403).end('Wrong host');
    return;
  }
  if (req.method !== 'GET' && !ORIGINS.includes(req.headers.origin)) {
    res.writeHead(403).end('Wrong origin');
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch (err) {
    res.writeHead(400).end('Bad path');
    return;
  }
  if (req.method === 'POST') {
    const match = /^\/tmp\/([A-Za-z0-9][A-Za-z0-9._-]{0,80})$/.exec(rel);
    if (!match) {
      res.writeHead(400).end('Bad name');
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_UPLOAD) req.destroy();
      else chunks.push(chunk);
    });
    req.on('end', () => {
      fs.mkdirSync(TMP, { recursive: true });
      fs.writeFileSync(path.join(TMP, match[1]), Buffer.concat(chunks));
      res.writeHead(200).end(String(size));
    });
    return;
  }
  const file = path.resolve(ROOT, '.' + (rel === '/' ? '/index.html' : rel));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end('Outside the project');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log('http://127.0.0.1:' + PORT));

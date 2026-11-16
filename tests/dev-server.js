'use strict';
// Local server for trying the app from a test: serves the project folder, and
// lets the page save a file into tmp/ (POST /tmp/<name>) so an export can be
// checked with ffprobe. Listens on 127.0.0.1 only. Not part of the app.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, 'tmp');
const PORT = Number(process.argv[2]) || 8765;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.mp4': 'video/mp4', '.png': 'image/png' };
const MAX_UPLOAD = 256 * 1024 * 1024;
const HOSTS = new Set(['127.0.0.1:' + PORT, 'localhost:' + PORT]);
const ORIGINS = new Set(['http://127.0.0.1:' + PORT, 'http://localhost:' + PORT]);

http.createServer((req, res) => {
  // Only this machine's own pages: another site open in the browser must not be
  // able to read the project through this server, or write into tmp/.
  if (!HOSTS.has(req.headers.host) || (req.headers.origin && !ORIGINS.has(req.headers.origin))) {
    res.writeHead(403).end('Not from here');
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
    // Exports only: nothing saved here can be served back as a page or a script.
    const match = /^\/tmp\/([A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(?:mp4|webm|gif|png|webp))$/.exec(rel);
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

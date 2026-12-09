// A stand-in for ComfyUI, so that no test starts the real one (18 s, a gigabyte, and absent on GitHub's runner). It answers the
// routes Kajiba asks for, as ComfyUI 0.44 does. Started as a program: node fake-comfy.js --port 8189 [--delay ms] [--die] [--log f].
// With --log it writes one line per request, so a test can see what Kajiba asked.
'use strict';
const http = require('http');
const fs = require('fs');

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : args[i + 1] === undefined || args[i + 1].startsWith('--') ? true : args[i + 1];
};
const port = Number(opt('port', 8189)), delay = Number(opt('delay', 0)), log = opt('log', null);

if (opt('die', false)) {
  setTimeout(() => process.exit(3), delay);
} else {
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const body = Buffer.concat(parts).toString('utf8');
      if (log) fs.appendFileSync(log, req.method + ' ' + req.url + (body ? ' ' + body : '') + '\n');
      const send = (status, json) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.method === 'GET' && req.url === '/system_stats') send(200, { system: { comfyui_version: '0.44.0-fake', os: 'nt' }, devices: [] });
      else if (req.method === 'POST' && req.url === '/free') send(200, {});
      else send(404, { error: 'not in the stand-in: ' + req.url });
    });
  });
  setTimeout(() => server.listen(port, '127.0.0.1'), delay);
}

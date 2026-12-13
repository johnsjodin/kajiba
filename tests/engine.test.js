'use strict';
// Bloom's engine (main/comfy.js, main/engine.js), with a stand-in ComfyUI (tests/helpers/fake-comfy.js) on a port of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const Comfy = require('../main/comfy.js');
const Engine = require('../main/engine.js');

const FAKE = path.join(__dirname, 'helpers', 'fake-comfy.js');

// A port nothing listens on now.
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const fake = (port, ...more) => ({ file: process.execPath, args: [FAKE, '--port', String(port), ...more], cwd: __dirname });
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-engine-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const has = (...files) => (f) => files.includes(f);

// Security review 2026-12-11 (first-run, 3): the start page asks whatever answers on 8188 and 8000, and one that never stops sending
// filled Kajiba's memory (the time limit is for a quiet connection).
test('an answer longer than its limit is cut off and refused, also from a server that keeps sending', { timeout: 10000 }, async (t) => {
  const http = require('http');
  const chunk = Buffer.alloc(64 * 1024, 32);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const more = () => { if (!res.destroyed) res.write(chunk, () => setImmediate(more)); };
    more();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  await assert.rejects(Comfy.request(port, 'GET', '/system_stats', undefined, 1500, 256 * 1024), /longer than/);
});

test('the command starts the install\'s own Python on Bloom\'s port, only on this computer, and with no browser', () => {
  const R = 'C:\\AI\\ComfyUI', python = path.join(R, 'venv', 'Scripts', 'python.exe'), main = path.join(R, 'ComfyUI', 'main.py');
  const cmd = Comfy.command(Comfy.install(R, has(python, main)));
  assert.deepEqual([cmd.file, cmd.cwd, cmd.args[0]], [python, path.join(R, 'ComfyUI'), main]);
  assert.deepEqual(cmd.args.slice(1), ['--port', '8189', '--listen', '127.0.0.1', '--disable-auto-launch']);
  assert.notEqual(Comfy.PORT, 8188, 'not the port of a ComfyUI started by hand');
  // With Kajiba's own node folder (main/own-nodes.js), last: the option takes every name after it.
  assert.deepEqual(Comfy.command(Comfy.install(R, has(python, main)), 8189, 'D:\\s\\nodes.yaml').args.slice(-2), ['--extra-model-paths-config', 'D:\\s\\nodes.yaml']);
});

// docs/first-run.md: the check takes the ways ComfyUI is installed, not only John's.
test('ComfyUI is found as SwarmUI, the portable package, a clone with its venv and ComfyUI Desktop install it', () => {
  const R = 'D:\\x', P = (...p) => path.join(R, ...p), APP = 'E:\\Apps\\ComfyUI';
  const way = (...files) => Comfy.install(R, has(...files), [APP]);
  assert.deepEqual([way(P('venv', 'Scripts', 'python.exe'), P('ComfyUI', 'main.py')).kind], ['beside']);
  const portable = way(P('python_embeded', 'python.exe'), P('ComfyUI', 'main.py'));
  assert.deepEqual([portable.kind, portable.python, portable.dir], ['portable', P('python_embeded', 'python.exe'), P('ComfyUI')]);
  assert.deepEqual([way(P('venv', 'Scripts', 'python.exe'), P('main.py')).dir, way(P('.venv', 'Scripts', 'python.exe'), P('main.py')).kind], [R, 'inside']);
  const desktop = way(P('.venv', 'Scripts', 'python.exe'), path.join(APP, 'resources', 'ComfyUI', 'main.py'));
  assert.deepEqual([desktop.kind, desktop.dir], ['desktop', R]);
  const cmd = Comfy.command(desktop, 8189);
  assert.deepEqual(cmd.args.slice(0, 3), [path.join(APP, 'resources', 'ComfyUI', 'main.py'), '--base-directory', R]);
  assert.deepEqual(cmd.args.slice(-5), ['--port', '8189', '--listen', '127.0.0.1', '--disable-auto-launch'], 'Bloom\'s port, after Desktop\'s own');
  assert.ok(cmd.args.includes('--front-end-root') && cmd.args.includes(P('output')));
  assert.equal(Comfy.install(R, has(P('.venv', 'Scripts', 'python.exe'), path.join(APP, 'resources', 'ComfyUI', 'main.py'))), null, 'Desktop only where its app is');
  assert.equal(way(P('python_embeded', 'python.exe'), P('main.py')), null, 'python_embeded is the portable package\'s, beside its ComfyUI folder');
});

test('a folder without ComfyUI says what is missing; a whole install says nothing', () => {
  const R = 'D:\\x', python = path.join(R, 'venv', 'Scripts', 'python.exe'), main = path.join(R, 'ComfyUI', 'main.py');
  assert.match(Comfy.missing(null, has()), /No ComfyUI folder/);
  assert.match(Comfy.missing(R, has(python)), /main\.py/);
  assert.match(Comfy.missing(R, has(main)), /no Python/);
  assert.match(Comfy.missing(R, has(path.join(R, 'main.py'))), /no Python/);
  assert.equal(Comfy.missing(R, has(main, python)), null);
});

test('a folder chosen counts at once when ComfyUI has not started from the one before, and from the next start when it has', async () => {
  const R = 'D:\\x', python = path.join(R, 'venv', 'Scripts', 'python.exe'), main = path.join(R, 'ComfyUI', 'main.py');
  const started = [];
  const engine = Engine.create({ port: await freePort(), root: 'C:\\none', exists: has(python, main), every: 10, limit: 30,
    spawn: (file) => { started.push(file); return { on() {}, pid: 0 }; }, kill: () => {} });
  assert.equal((await engine.start()).state, 'missing');
  assert.equal(engine.use(R), true, 'missing: the new folder is used');
  assert.equal(engine.state().state, 'idle');
  const tried = engine.start();
  assert.equal(engine.use('C:\\other'), false, 'starting: it stays');
  await tried;
  assert.deepEqual([started, engine.root()], [[python], R]);
  engine.stop();
});

test('ComfyUI\'s refusal reads as its own message', () => {
  assert.equal(Comfy.answerError(400, { error: { message: 'Prompt outputs failed validation', details: 'Required input is missing' } }), 'Prompt outputs failed validation: Required input is missing');
  assert.equal(Comfy.answerError(500, null, ''), 'ComfyUI answered 500');
});

test('the engine starts ComfyUI, says when it is ready, and stops every process it started', async (t) => {
  const port = await freePort(), dir = tmp(t), seen = [];
  const engine = Engine.create({ port, command: fake(port, '--delay', '300'), every: 50, log: path.join(dir, 'comfy.log') });
  engine.on((s) => seen.push(s.state));
  const ready = await engine.start();
  assert.equal(ready.state, 'ready');
  assert.equal(ready.ours, true);
  assert.equal(ready.version, '0.44.0-fake');
  assert.deepEqual(seen, ['starting', 'ready']);
  assert.equal((await engine.start()).state, 'ready', 'a second start is no new process');
  const pid = engine.pid();
  assert.ok(pid);
  engine.stop();
  assert.equal(engine.state().state, 'idle');
  assert.equal(await Comfy.probe(port, 500), null, 'nothing answers after the stop');
  assert.throws(() => process.kill(pid, 0), 'the process is gone');
});

test('a ComfyUI already on the port is used as it is, and not stopped', async (t) => {
  const port = await freePort();
  const { spawn } = require('child_process');
  const running = spawn(process.execPath, [FAKE, '--port', String(port)], { stdio: 'ignore' });
  t.after(() => running.kill());
  for (let i = 0; i < 50 && !(await Comfy.probe(port, 200)); i++) await new Promise((r) => setTimeout(r, 50));
  let started = 0;
  const engine = Engine.create({ port, command: fake(port), spawn: () => { started++; throw new Error('must not start'); } });
  const s = await engine.start();
  assert.equal(s.state, 'ready');
  assert.equal(s.ours, false);
  assert.equal(started, 0);
  engine.stop();
  assert.ok(await Comfy.probe(port, 500), 'the one that was running still answers');
});

test('a ComfyUI that stops while it starts is a failure with its log named, and a new start tries again', async (t) => {
  const port = await freePort(), dir = tmp(t), log = path.join(dir, 'comfy.log');
  const engine = Engine.create({ port, command: fake(port, '--die', '--delay', '100'), every: 50, log });
  const s = await engine.start();
  assert.equal(s.state, 'failed');
  assert.match(s.message, /stopped while it started \(exit code 3\)/);
  assert.ok(s.message.includes(log));
  const again = Engine.create({ port, command: fake(port), every: 50 });
  assert.equal((await again.start()).state, 'ready');
  again.stop();
});

test('no answer within the limit is a failure, and the process is stopped', async () => {
  const port = await freePort();
  const engine = Engine.create({ port, command: fake(port, '--delay', '5000'), every: 50, limit: 400 });
  const s = await engine.start();
  assert.equal(s.state, 'failed');
  assert.match(s.message, /did not answer in 0 s|did not answer/);
  assert.equal(engine.pid(), null);
});

test('a missing install is said, and nothing is started', async () => {
  const port = await freePort();
  let started = 0;
  const engine = Engine.create({ port, root: 'D:\\nowhere', exists: () => false, spawn: () => { started++; } });
  const s = await engine.start();
  assert.equal(s.state, 'missing');
  assert.match(s.message, /not found in D:\\nowhere/);
  assert.equal(started, 0);
});

test('a test app has no engine at all', async () => {
  const engine = Engine.create({ off: true, spawn: () => { throw new Error('must not start'); } });
  assert.equal((await engine.start()).state, 'off');
  assert.equal(await engine.free(), false);
});

test('free asks ComfyUI to let go of its models and memory', async (t) => {
  const port = await freePort(), dir = tmp(t), log = path.join(dir, 'asked.log');
  const engine = Engine.create({ port, command: fake(port, '--log', log), every: 50 });
  await engine.start();
  t.after(() => engine.stop());
  assert.equal(await engine.free(), true);
  assert.match(fs.readFileSync(log, 'utf8'), /POST \/free \{"unload_models":true,"free_memory":true\}/);
});

test('Cut\'s Create has ComfyUI started lean: one started for Bloom starts anew, and back again', { timeout: 30000 }, async (t) => {
  const port = await freePort(), log = path.join(tmp(t), 'asked.log');
  const engine = Engine.create({ port, command: fake(port, '--log', log), every: 30 });
  t.after(() => engine.stop());
  const lean = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l === 'LEAN').length : 0);
  assert.equal((await engine.start()).state, 'ready');
  const first = engine.pid();
  await engine.start();
  assert.deepEqual([engine.pid(), lean()], [first, 0]);
  assert.equal((await engine.start(true)).state, 'ready');
  const second = engine.pid();
  assert.notEqual(second, first);
  assert.equal(lean(), 1);
  await engine.start(true);
  assert.equal(engine.pid(), second, 'lean already: the same one');
  // Asked the other way while it starts: the last one asked for is what runs, and only one.
  engine.stop();
  const early = engine.start();
  while (!engine.pid()) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await engine.start(true)).state, 'ready');
  assert.equal(lean(), 2);
  await early;
  assert.equal(engine.state().state, 'ready');
});

test('a ComfyUI that was already running is used as it is, also by Cut', { timeout: 20000 }, async (t) => {
  const port = await freePort(), theirs = Engine.create({ port, command: fake(port), every: 30 });
  t.after(() => theirs.stop());
  await theirs.start();
  const engine = Engine.create({ port, command: fake(port), every: 30 });
  assert.deepEqual([(await engine.start()).ours, (await engine.start(true)).ours, engine.pid()], [false, false, null]);
});

test('lean is ComfyUI\'s --cache-none, before the folder option, which takes every name after it', () => {
  const R = 'C:\\AI\\ComfyUI', way = { python: path.join(R, 'python.exe'), main: path.join(R, 'main.py'), args: [], dir: R };
  assert.deepEqual(Comfy.command(way, 8189, 'D:\\nodes.yaml', true).args.slice(-4), ['--disable-auto-launch', '--cache-none', '--extra-model-paths-config', 'D:\\nodes.yaml']);
  assert.ok(!Comfy.command(way, 8189).args.includes('--cache-none'));
});

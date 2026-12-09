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

test('the command starts the install\'s own Python on Bloom\'s port, only on this computer, and with no browser', () => {
  const cmd = Comfy.command('C:\\AI\\ComfyUI');
  assert.equal(cmd.file, path.join('C:\\AI\\ComfyUI', 'venv', 'Scripts', 'python.exe'));
  assert.equal(cmd.cwd, path.join('C:\\AI\\ComfyUI', 'ComfyUI'));
  assert.deepEqual(cmd.args.slice(1), ['--port', '8189', '--listen', '127.0.0.1', '--disable-auto-launch']);
  assert.notEqual(Comfy.PORT, 8188, 'not the port of a ComfyUI started by hand');
});

test('a folder without ComfyUI says what is missing; a whole install says nothing', () => {
  const has = (...files) => (f) => files.includes(f);
  const { python, main } = Comfy.install('D:\\x');
  assert.match(Comfy.missing(null, has()), /No ComfyUI folder/);
  assert.match(Comfy.missing('D:\\x', has(python)), /main\.py/);
  assert.match(Comfy.missing('D:\\x', has(main)), /Python/);
  assert.equal(Comfy.missing('D:\\x', has(main, python)), null);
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

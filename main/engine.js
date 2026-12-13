// The ComfyUI process Bloom runs (docs/bloom-generate.md, "Att starta ComfyUI"). Bloom asks for it when Bloom opens; it is ready in
// about 18 s and loads no model until the first picture. A ComfyUI that already answers on the port is used as it is, and left
// running. One Kajiba started is stopped with every process under it when Kajiba quits (on Windows a stopped process leaves its
// children). No Electron; tested in node with a stand-in ComfyUI (tests/engine.test.js).
'use strict';
const fs = require('fs');
const { spawn, execFileSync } = require('child_process');
const Comfy = require('./comfy.js');

// Stops `pid` and everything it started.
function killTree(pid) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch { /* already gone */ }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// options: root (the install), apps (where ComfyUI Desktop's app may be, Comfy.layouts), port, command (instead of the install's,
// for a stand-in), extra (gives the file of extra paths it starts with, main/own-nodes.js prepare), log (a file for its output), every (ms between knocks while it starts), limit (ms before giving up), off (no
// engine at all: test apps).
function create(options = {}) {
  const port = options.port || Comfy.PORT, every = options.every || 500, limit = options.limit || 180000;
  const spawnFn = options.spawn || spawn, kill = options.kill || killTree, exists = options.exists || fs.existsSync;
  const listeners = new Set();
  let now = options.off ? { state: 'off' } : { state: 'idle' };
  let root = options.root;
  let child = null, starting = null, stopping = false;
  let lean = false; // how the one Kajiba starts or started is run (main/comfy.js command)

  const set = (next) => {
    now = { ...next, port };
    for (const fn of listeners) fn(now);
    return now;
  };

  async function run(way) {
    const there = await Comfy.probe(port);
    if (there) return set({ state: 'ready', version: there.version, ours: false });
    const given = options.command;
    const cmd = given ? { ...given, args: given.args.concat(way ? [Comfy.LEAN] : []) } : (() => {
      const why = Comfy.missing(root, exists, options.apps);
      return why ? { why } : Comfy.command(Comfy.install(root, exists, options.apps), port, options.extra ? options.extra() : null, way);
    })();
    if (cmd.why) return set({ state: 'missing', message: cmd.why });
    set({ state: 'starting' });
    const t0 = Date.now();
    const out = options.log ? fs.openSync(options.log, 'w') : 'ignore';
    let ended = null;
    try {
      child = spawnFn(cmd.file, cmd.args, { cwd: cmd.cwd, env: { ...process.env, ...cmd.env }, windowsHide: true, stdio: ['ignore', out, out] });
    } finally {
      if (typeof out === 'number') fs.closeSync(out);
    }
    const mine = child;
    mine.on('error', (err) => { ended = err.message; });
    mine.on('exit', (code) => {
      ended = ended || 'exit code ' + code;
      if (child === mine) child = null;
      if (!stopping && now.state === 'ready' && now.ours) set({ state: 'failed', message: 'ComfyUI stopped (' + ended + ').' + logNote() });
    });
    while (Date.now() - t0 < limit) {
      await sleep(every);
      if (stopping) return now;
      if (ended) return set({ state: 'failed', message: 'ComfyUI stopped while it started (' + ended + ').' + logNote() });
      const ok = await Comfy.probe(port);
      if (ok) return set({ state: 'ready', version: ok.version, ours: true, seconds: Math.round((Date.now() - t0) / 100) / 10 });
    }
    stop();
    return set({ state: 'failed', message: 'ComfyUI did not answer in ' + Math.round(limit / 1000) + ' s.' + logNote() });
  }
  const logNote = () => (options.log ? ' Its log: ' + options.log : '');

  // Starts it, or says how it stands: once ready (or missing) it is not started again; after a failure, a new call tries again.
  // `way`: lean for Cut's Create, not for Bloom. One that Kajiba started the other way starts anew; one that was already running is
  // used as it is.
  function start(way = false) {
    if (starting && lean !== way) {
      if (child) stop(); // not waited for: it would only be started again
      return starting.then(() => start(way));
    }
    if (now.state === 'ready' && now.ours && lean !== way) stop();
    if (now.state === 'off' || now.state === 'ready' || now.state === 'missing') return Promise.resolve(now);
    if (!starting) {
      stopping = false;
      lean = way;
      starting = run(way).catch((err) => set({ state: 'failed', message: String(err && err.message) })).finally(() => { starting = null; });
    }
    return starting;
  }

  // Stops the ComfyUI Kajiba started, with every process under it. One that was already running is not Kajiba's to stop.
  function stop() {
    stopping = true;
    const mine = child;
    child = null;
    if (mine && mine.pid) kill(mine.pid);
    if (now.state !== 'off') set({ state: 'idle' });
  }

  // Lets go of the models in memory (leaving Bloom), so that Forge or a game gets the graphics card. ComfyUI keeps running.
  async function free() {
    if (now.state !== 'ready') return false;
    try {
      await Comfy.request(port, 'POST', '/free', { unload_models: true, free_memory: true });
      return true;
    } catch {
      return false;
    }
  }

  // Starts from `dir` from now on, when nothing has started from the folder before (first start, docs/first-run.md: ComfyUI chosen
  // on the start page), and says whether it did; one starting or running stays as it is until Kajiba starts again.
  function use(dir) {
    if (starting || (now.state !== 'idle' && now.state !== 'missing')) return false; // `starting`: still knocking, before 'starting'
    root = dir;
    if (now.state === 'missing') set({ state: 'idle' });
    return true;
  }

  return {
    start, stop, free, use,
    root: () => root,
    state: () => now,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    pid: () => (child ? child.pid : null),
  };
}

module.exports = { create, killTree };

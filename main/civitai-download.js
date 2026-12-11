// Downloads from Bloom's gallery (docs/bloom-generate.md, stage 8b): one model version at a time, into the ComfyUI folder for its
// kind (Forge's when ComfyUI has it: main/civitai-search.js targetFolder), through Motrix when it runs (main/motrix.js: John sees it
// there) and else by Kajiba itself. The file is written as <name>.part, which neither ComfyUI nor Forge lists, and gets its name
// when it is whole and its SHA256 is Civitai's; then the .json and preview are written beside it as Find on Civitai writes them
// (main/lookup.js known), and the page that asked hears each step. Only .safetensors: a .ckpt or .pt can run code when it is
// loaded. No Electron. tests/civitai-download.test.js.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Search = require('./civitai-search.js');
const Families = require('./families.js');
const Files = require('./files.js');

const POLL = 1000; // ms between two questions to Motrix

// A file's SHA256, read in pieces.
const sha256Of = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 }).on('data', (d) => hash.update(d)).on('error', reject)
    .on('end', () => resolve(hash.digest('hex')));
});
const EVERY = 500; // ms between two progress events from Kajiba's own download

// options: api (main/civitai-client.js), motrix (main/motrix.js), folders(kind) -> ComfyUI's folders for it, forge (Forge's
// folder or null), annotate(file, kind, version, sha256), forget() (ComfyUI's lists are read again), send(event, owner), log(text),
// poll (ms).
function create(options) {
  const queue = [], log = options.log || (() => {}), poll = options.poll || POLL;
  let current = null; // { item, stop() }

  const say = (item, extra) => options.send({ id: item.id, name: item.name, tab: item.tab, ...extra }, item.owner);

  // tab: 'loras' or 'models'; id: the version's id; name: what the gallery calls it. Returns false when it is queued already.
  function start(tab, id, name, owner) {
    if (!Number.isInteger(id) || id <= 0) throw new Error('No version id');
    if (tab !== 'loras' && tab !== 'models') throw new Error('Nothing is downloaded for ' + tab);
    if ((current && current.item.id === id) || queue.some((q) => q.id === id)) return false;
    const item = { tab, id, name: String(name || 'Version ' + id).slice(0, 200), owner };
    queue.push(item);
    say(item, { state: 'queued', ahead: queue.length - 1 + (current ? 1 : 0) });
    if (!current) next();
    return true;
  }

  function stop(id) {
    const at = queue.findIndex((q) => q.id === id);
    if (at >= 0) {
      const [item] = queue.splice(at, 1);
      say(item, { state: 'stopped', message: 'Taken out of the queue' });
      return true;
    }
    if (current && current.item.id === id) {
      current.stop();
      return true;
    }
    return false;
  }

  async function next() {
    const item = queue.shift();
    if (!item) return;
    // Stop before the download proper has begun (while Civitai and ComfyUI are asked) is kept, and seen after each step (code
    // review 2026-12-11-civitai, 3).
    const run = { item, stopped: false, stop: () => { run.stopped = true; } };
    current = run;
    try {
      say(item, { state: 'done', ...(await one(item, run)) });
    } catch (err) {
      const stopped = run.stopped || err.kind === 'stopped';
      if (!stopped) log('Download of ' + item.name + ' failed: ' + err.message);
      say(item, { state: stopped ? 'stopped' : 'failed', message: stopped ? 'Stopped' : String(err.message), key: err.kind === 'key' });
    } finally {
      current = null;
      next();
    }
  }

  async function one(item, run) {
    const halt = () => { if (run.stopped) throw Object.assign(new Error('Stopped'), { kind: 'stopped' }); };
    const version = await options.api.version(item.id);
    halt();
    const file = Search.modelFile(version);
    if (!file) throw new Error('The version has no model file');
    const name = Files.safeName(path.basename(String(file.name)));
    if (!name) throw new Error('"' + file.name + '" is not a name a file can have');
    if (!Search.safeFile(name)) throw new Error(name + ' is not a .safetensors file: Kajiba downloads only those, for another kind can run code when it is loaded');
    const url = file.downloadUrl || version.downloadUrl;
    if (typeof url !== 'string' || !url) throw new Error('Civitai gives no download for it');
    const kind = Search.folderKind(item.tab, Families.ofBase(version.baseModel));
    // Every file placed is checked: one Civitai gives no SHA256 for is not downloaded (security and code review 2026-12-11).
    const sha256 = file.hashes && /^[0-9a-f]{64}$/i.test(file.hashes.SHA256 || '') ? file.hashes.SHA256.toLowerCase() : '';
    if (!sha256) throw new Error('Civitai gives no SHA256 for ' + name + ', so Kajiba could not check the file: it is not downloaded');
    const dirs = await options.folders(kind);
    halt();
    const dir = Search.targetFolder(dirs, options.forge);
    if (!dir) throw new Error('ComfyUI has no folder for ' + (kind === 'loras' ? 'LoRAs' : 'models'));
    if (dirs.some((d) => fs.existsSync(path.join(d, name)))) return { there: true, folder: dir, file: name, message: name + ' is on this computer already' };
    const size = Number(file.sizeKB) > 0 ? Math.round(file.sizeKB * 1024) : 0;
    const part = path.join(dir, name + '.part');
    // Motrix gets Civitai's signed address of the file, never the key: when Civitai sends the file itself (an address that needs
    // the key), Kajiba downloads it (security review 2026-12-11-civitai, 1).
    let link = null;
    if (await options.motrix.running()) {
      halt();
      link = await options.api.link(url);
    }
    halt();
    const via = link ? 'motrix' : 'kajiba';
    say(item, { state: 'downloading', via, got: 0, total: size, folder: dir });
    try {
      if (link) await byMotrix(item, run, link.url, dir, name + '.part', sha256, size);
      else await byKajiba(item, run, url, part, sha256, size);
    } catch (err) {
      // aria2 may hold the file a moment after a stop: what cannot be taken away now is not the error to say.
      for (const f of [part, part + '.aria2']) {
        try { fs.rmSync(f, { force: true }); } catch (left) { log('Left ' + f + ': ' + left.message); }
      }
      throw err;
    }
    const final = placed(dir, name, part);
    try {
      await options.annotate(final, item.tab === 'loras' ? 'lora' : 'checkpoint', version, sha256);
    } catch (err) {
      log('No info written beside ' + path.basename(final) + ': ' + err.message);
    }
    options.forget();
    return { via, folder: dir, file: path.basename(final) };
  }

  async function byKajiba(item, run, url, part, sha256, size) {
    const stopper = new AbortController();
    run.stop = () => { run.stopped = true; stopper.abort(); };
    let last = 0;
    await options.api.download(url, part, {
      sha256, size, signal: stopper.signal,
      progress: (got, total) => {
        if (Date.now() - last < EVERY) return;
        last = Date.now();
        say(item, { state: 'downloading', via: 'kajiba', got, total });
      },
    });
  }

  // Through Motrix: aria2 checks the SHA256 too, but Kajiba reads the whole file again before it is given its name, for aria2 checks
  // an HTTP download only with its settings (code review 2026-12-11-civitai, 2).
  async function byMotrix(item, run, url, dir, out, sha256, size) {
    const gid = await options.motrix.add(url, { dir, out, sha256 });
    run.stop = () => { run.stopped = true; options.motrix.remove(gid).catch(() => {}); };
    if (run.stopped) run.stop();
    for (;;) {
      await new Promise((r) => setTimeout(r, poll));
      let s;
      try {
        s = await options.motrix.status(gid);
      } catch (err) {
        throw new Error('Motrix stopped answering: ' + err.message + '. The download may go on there');
      }
      if (s.state === 'done') {
        say(item, { state: 'downloading', via: 'motrix', got: s.total || size, total: s.total || size, checking: true });
        if ((await sha256Of(path.join(dir, out))) !== sha256) throw new Error('The file came broken: its SHA256 is not Civitai\'s');
        return;
      }
      if (s.state === 'failed') throw new Error('Motrix: ' + (s.message || 'the download failed'));
      if (s.state === 'removed' || run.stopped) throw Object.assign(new Error('Stopped'), { kind: 'stopped' });
      say(item, { state: s.state === 'paused' ? 'paused' : 'downloading', via: 'motrix', got: s.got, total: s.total || size });
    }
  }

  // The .part given its name, or the first numbered one that is free (a file of that name came while it downloaded).
  function placed(dir, name, part) {
    const ext = name.slice(-'.safetensors'.length), stem = name.slice(0, -ext.length);
    for (let n = 1; n < 1000; n++) {
      const at = path.join(dir, n === 1 ? name : stem + '-' + n + ext);
      if (fs.existsSync(at)) continue;
      fs.renameSync(part, at);
      return at;
    }
    throw new Error('Every name for ' + name + ' is taken');
  }

  // What is queued and running now, for a page that opens the gallery again.
  const list = () => (current ? [current.item] : []).concat(queue).map((q) => ({ id: q.id, name: q.name, tab: q.tab }));

  return { start, stop, list };
}

module.exports = { create };

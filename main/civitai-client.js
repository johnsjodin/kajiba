// Civitai over HTTP, for Bloom's lookups (docs/bloom-generate.md, stage 8a), as LoRA Info's client.py: errors sorted so that
// "this file is not on Civitai" (a 404, `missing`) is never mixed up with "Civitai could not answer now" (`unavailable`) or "slow
// down" (`rate`, with the seconds Civitai asks for), or "lookups are off" (`off`). Only a 404 may be written down as not found.
// Lookups and searches send no key; a download (stage 8b) sends options.key() to Civitai's download address only, never on to the
// storage Civitai sends the file from, whose bytes are checked against the version's SHA256 (`key` when Civitai wants one).
// Every other address asked, also a redirect's, is Civitai's (https, civitai.com or a host under it) or, with
// another API (a test's stand-in), that server's: an address in an answer never sends Kajiba elsewhere (security review
// 2026-12-11), and a test never reaches Civitai (one did once, through a recorded answer). No Electron; fetch is given.
// tests/lookup.test.js.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const Http = require('./http.js');

const API = 'https://civitai.com/api/v1';
const TIMEOUT = 30 * 1000;
const MAX_JSON = 16 * 1024 * 1024;
const MAX_IMAGE = 30 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };

const MAX_REDIRECTS = 5;
// A model file Civitai gives no size for is stopped here (the largest checkpoints are some 30 GB).
const LARGEST = 64 * 1024 ** 3;

const failure = (kind, message, extra) => Object.assign(new Error(message), { kind }, extra);
// Whether a host is Civitai's: civitai.com, or one under it (image.civitai.com).
const civitaiHost = (host) => host === 'civitai.com' || host.endsWith('.civitai.com');

// options: base (the API's address; 'off' for none: a test app never reaches Civitai), fetch, timeout, key (a function giving the
// API key for downloads, or '').
function create(options = {}) {
  const base = options.base || API, timeout = options.timeout || TIMEOUT, fetch = options.fetch || globalThis.fetch;
  const origin = base === 'off' ? '' : new URL(base).origin;
  const allowed = (u) => (base === API ? u.protocol === 'https:' && civitaiHost(u.hostname) : u.origin === origin);

  // A download's answer: the time limit is for its headers, not for the file's bytes, which may take an hour; `signal` stops it all.
  async function answered(href, headers, signal) {
    const limit = new AbortController(), timer = setTimeout(() => limit.abort(), timeout);
    try {
      return await fetch(href, { headers, redirect: 'manual', signal: signal ? AbortSignal.any([signal, limit.signal]) : limit.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  // The answer for `url`, redirects followed one at a time, each to an allowed address only.
  async function open(url) {
    if (base === 'off') throw failure('off', 'Civitai is off in this app');
    let at = url, response;
    for (let hop = 0; ; hop++) {
      let u;
      try { u = new URL(at); } catch { throw failure('unavailable', 'Not an address: ' + at); }
      if (!allowed(u)) throw failure('unavailable', 'Kajiba asks only ' + (base === API ? 'Civitai' : origin) + ', not ' + u.origin);
      try {
        response = await fetch(u.href, { headers: { 'User-Agent': 'Kajiba' }, signal: AbortSignal.timeout(timeout), redirect: 'manual' });
      } catch (err) {
        throw failure('unavailable', err && err.name === 'TimeoutError' ? 'Civitai did not answer in ' + Math.round(timeout / 1000) + ' s' : 'Could not reach Civitai');
      }
      const to = response.status >= 300 && response.status < 400 && response.headers.get('location');
      if (!to) break;
      if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
      if (hop >= MAX_REDIRECTS) throw failure('unavailable', 'Civitai sent Kajiba around in circles');
      at = new URL(to, u).href;
    }
    if (response.status === 404) throw failure('missing', 'Not on Civitai');
    if (response.status === 429) {
      const wait = Number.parseInt(response.headers.get('retry-after'), 10);
      throw failure('rate', 'Civitai asks to wait ' + (Number.isFinite(wait) && wait >= 0 ? wait : 60) + ' s', { retryAfter: Number.isFinite(wait) ? wait : 60 });
    }
    if (!response.ok) throw failure('unavailable', 'Civitai answered ' + response.status);
    return response;
  }

  // A download's first answer, from Civitai's download address, with the key when there is one (options.key(): main/civitai-key.js)
  // and only there: { location } for the file's own address (a signed one on Civitai's storage, asked without the key), or
  // { response } when Civitai sends the file itself. 401 and 403: the model wants a key (`key`).
  async function first(url, signal) {
    if (base === 'off') throw failure('off', 'Civitai is off in this app');
    let u;
    try { u = new URL(url); } catch { throw failure('unavailable', 'Not an address: ' + url); }
    if (!allowed(u)) throw failure('unavailable', 'Kajiba asks only ' + (base === API ? 'Civitai' : origin) + ', not ' + u.origin);
    const key = options.key ? String(options.key() || '').trim() : '';
    const headers = { 'User-Agent': 'Kajiba', ...(key ? { Authorization: 'Bearer ' + key } : {}) };
    let response;
    try {
      response = await answered(u.href, headers, signal);
    } catch (err) {
      throw signal && signal.aborted ? failure('stopped', 'Stopped') : failure('unavailable', 'Could not reach Civitai');
    }
    const to = response.status >= 300 && response.status < 400 && response.headers.get('location');
    if (to) {
      if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
      const at = new URL(to, u);
      // The file's bytes come from where Civitai says, over https (a test's stand-in: its own address); their SHA256 is checked.
      if (base === API ? at.protocol !== 'https:' : at.origin !== origin) throw failure('unavailable', 'Civitai sent the download to ' + at.origin);
      return { location: at.href };
    }
    if (response.status === 401 || response.status === 403) {
      throw failure('key', key ? 'Civitai did not take the API key for this download: give it another in File > Settings, Bloom' : 'Civitai wants an API key for this download: give it one in File > Settings, Bloom');
    }
    if (response.status === 404) throw failure('missing', 'Not on Civitai');
    if (response.status === 429) throw failure('rate', 'Civitai asks to wait', { retryAfter: 60 });
    if (!response.ok) throw failure('unavailable', 'Civitai answered ' + response.status);
    return { response };
  }

  // The answer with a file's bytes: Civitai's own, or the storage's it sends the download to (asked without the key).
  async function fileAnswer(url, signal) {
    const got = await first(url, signal);
    if (!got.location) return got.response;
    let response;
    try {
      response = await answered(got.location, { 'User-Agent': 'Kajiba' }, signal);
    } catch {
      throw signal && signal.aborted ? failure('stopped', 'Stopped') : failure('unavailable', 'Could not reach Civitai\'s storage');
    }
    if (!response.ok) {
      if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
      throw failure('unavailable', 'Civitai\'s storage answered ' + response.status);
    }
    return response;
  }

  async function json(path) {
    const response = await open(base + path);
    const bytes = await Http.readLimited(response, MAX_JSON, 'Civitai\'s answer was too large');
    try {
      return JSON.parse(bytes.toString('utf8'));
    } catch {
      throw failure('unavailable', 'Civitai\'s answer did not read');
    }
  }

  return {
    // The version whose file has this hash (AutoV1, AutoV3, SHA256 ...).
    async versionByHash(hash) {
      if (!/^[0-9a-f]{8,64}$/i.test(String(hash))) throw new Error('Not a hash: ' + hash);
      return json('/model-versions/by-hash/' + String(hash).toLowerCase());
    },
    async model(id) {
      if (!Number.isInteger(id) || id <= 0) throw failure('missing', 'No model id');
      return json('/models/' + id);
    },
    // Civitai's base model names, as its filters take them (GET /enums, BaseModel); [] when the answer has none.
    async baseModels() {
      const answer = await json('/enums');
      const list = answer && (answer.BaseModel || answer.baseModels);
      return Array.isArray(list) ? list.filter((b) => typeof b === 'string') : [];
    },
    // One page of a search: path from main/civitai-search.js searchPath.
    async search(path) {
      if (!/^\/models\?/.test(String(path))) throw new Error('Not a search: ' + path);
      return json(path);
    },
    async version(id) {
      if (!Number.isInteger(id) || id <= 0) throw failure('missing', 'No version id');
      return json('/model-versions/' + id);
    },
    // What Motrix may be given for a download: { url } of the file itself, Civitai's signed address, which needs no key. Null when
    // Civitai sends the file at once: that address needs the key, and the key never goes to Motrix (security review 2026-12-11).
    async link(url) {
      const got = await first(url);
      if (got.location) return { url: got.location };
      if (got.response.body && got.response.body.cancel) got.response.body.cancel().catch(() => {});
      return null;
    },
    // A small file read in memory (a workflow, stage 8c): its bytes, at most `most`, checked against `sha256`, which it must have.
    async bytes(url, o = {}) {
      if (!/^[0-9a-f]{64}$/i.test(String(o.sha256 || ''))) throw new Error('A file is read only with its SHA256');
      const response = await fileAnswer(url);
      const bytes = await Http.readLimited(response, o.most || MAX_JSON, 'The file is larger than Kajiba reads');
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== String(o.sha256).toLowerCase()) throw failure('unavailable', 'The file came broken: its SHA256 is not Civitai\'s');
      return bytes;
    },
    // A model file written to `file` (made new or emptied), its bytes counted against `size` (at most a little more) and checked
    // against `sha256` when Civitai gives one. progress(bytes so far, bytes in all or 0); signal stops it (err.kind 'stopped').
    async download(url, file, o = {}) {
      const response = await fileAnswer(url, o.signal);
      const total = Number(response.headers.get('content-length')) || o.size || 0;
      const most = o.size ? Math.ceil(o.size * 1.01) + 1024 * 1024 : LARGEST;
      const hash = crypto.createHash('sha256'), out = await fs.promises.open(file, 'w');
      let size = 0;
      try {
        const reader = response.body.getReader();
        for (;;) {
          let part;
          try {
            part = await reader.read();
          } catch {
            throw o.signal && o.signal.aborted ? failure('stopped', 'Stopped') : failure('unavailable', 'The download broke off');
          }
          if (part.done) break;
          size += part.value.byteLength;
          if (size > most) {
            reader.cancel().catch(() => {});
            throw failure('unavailable', 'The file is larger than Civitai says');
          }
          hash.update(part.value);
          await out.write(part.value);
          if (o.progress) o.progress(size, total);
        }
      } finally {
        await out.close();
      }
      if (o.sha256 && hash.digest('hex') !== String(o.sha256).toLowerCase()) throw failure('unavailable', 'The file came broken: its SHA256 is not Civitai\'s');
      return { bytes: size };
    },
    // A picture from Civitai's image server: { bytes, ext }.
    async image(url) {
      const response = await open(String(url));
      const ext = TYPES[String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()];
      if (!ext) {
        if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
        throw failure('unavailable', 'The preview is not a picture');
      }
      return { bytes: await Http.readLimited(response, MAX_IMAGE, 'The preview was too large'), ext };
    },
  };
}

module.exports = { create, API };

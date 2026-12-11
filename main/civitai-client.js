// Civitai over HTTP, for Bloom's lookups (docs/bloom-generate.md, stage 8a), as LoRA Info's client.py: errors sorted so that
// "this file is not on Civitai" (a 404, `missing`) is never mixed up with "Civitai could not answer now" (`unavailable`) or "slow
// down" (`rate`, with the seconds Civitai asks for), or "lookups are off" (`off`). Only a 404 may be written down as not found. No
// key: lookups need none. Every address asked, also a redirect's, is Civitai's (https, civitai.com or a host under it) or, with
// another API (a test's stand-in), that server's: an address in an answer never sends Kajiba elsewhere (security review
// 2026-12-11), and a test never reaches Civitai (one did once, through a recorded answer). No Electron; fetch is given.
// tests/lookup.test.js.
'use strict';
const Http = require('./http.js');

const API = 'https://civitai.com/api/v1';
const TIMEOUT = 30 * 1000;
const MAX_JSON = 16 * 1024 * 1024;
const MAX_IMAGE = 30 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };

const MAX_REDIRECTS = 5;

const failure = (kind, message, extra) => Object.assign(new Error(message), { kind }, extra);
// Whether a host is Civitai's: civitai.com, or one under it (image.civitai.com).
const civitaiHost = (host) => host === 'civitai.com' || host.endsWith('.civitai.com');

// options: base (the API's address; 'off' for none: a test app never reaches Civitai), fetch, timeout.
function create(options = {}) {
  const base = options.base || API, timeout = options.timeout || TIMEOUT, fetch = options.fetch || globalThis.fetch;
  const origin = base === 'off' ? '' : new URL(base).origin;
  const allowed = (u) => (base === API ? u.protocol === 'https:' && civitaiHost(u.hostname) : u.origin === origin);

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

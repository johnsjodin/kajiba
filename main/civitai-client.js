// Civitai over HTTP, for Bloom's lookups (docs/bloom-generate.md, stage 8a), as LoRA Info's client.py: errors sorted so that
// "this file is not on Civitai" (a 404, `missing`) is never mixed up with "Civitai could not answer now" (`unavailable`) or "slow
// down" (`rate`, with the seconds Civitai asks for). Only a 404 may be written down as not found. No key: lookups need none.
// No Electron; fetch is given. tests/civitai-client.test.js.
'use strict';
const Http = require('./http.js');

const API = 'https://civitai.com/api/v1';
const TIMEOUT = 30 * 1000;
const MAX_JSON = 16 * 1024 * 1024;
const MAX_IMAGE = 30 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };

const failure = (kind, message, extra) => Object.assign(new Error(message), { kind }, extra);

// options: base (the API's address; 'off' for none: a test app never reaches Civitai), fetch, timeout.
function create(options = {}) {
  const base = options.base || API, timeout = options.timeout || TIMEOUT, fetch = options.fetch || globalThis.fetch;
  const origin = base === 'off' ? '' : new URL(base).origin;

  async function open(url) {
    if (base === 'off') throw failure('unavailable', 'Civitai is off in this app');
    let response;
    try {
      response = await fetch(url, { headers: { 'User-Agent': 'Kajiba' }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
    } catch (err) {
      throw failure('unavailable', err && err.name === 'TimeoutError' ? 'Civitai did not answer in ' + Math.round(timeout / 1000) + ' s' : 'Could not reach Civitai');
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
    // A picture from Civitai's image server (https): { bytes, ext }. With another API (a test's stand-in) only from that server, so
    // that a test never reaches Civitai through an address in a recorded answer (it did once, 2026-12-11).
    async image(url) {
      let u;
      try { u = new URL(url); } catch { throw failure('unavailable', 'Not an address: ' + url); }
      if (base !== API && u.origin !== origin) throw failure('unavailable', 'A picture is fetched only from ' + origin);
      if (u.protocol !== 'https:' && u.origin !== origin) throw failure('unavailable', 'A picture is fetched only over https');
      const response = await open(u.href);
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

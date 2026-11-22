// A file's fingerprint as the main process writes it (main/files.js: size and
// SHA-256 as lower-case hex), and a path in a folder the main process named.
// One copy for the three editors (code review 2026-11-22: there were three).
// Pure but for the digest, which the caller's crypto.subtle makes, so the same
// file runs in the page and in node tests.
(function (root) {
  'use strict';

  // A digest (an ArrayBuffer or bytes) as lower-case hex.
  function hex(digest) {
    const bytes = digest instanceof Uint8Array ? digest : new Uint8Array(digest);
    let out = '';
    for (const b of bytes) out += b.toString(16).padStart(2, '0');
    return out;
  }

  // The SHA-256 of `bytes` as hex, made by `subtle` (the page's crypto.subtle).
  const sha256 = async (bytes, subtle) => hex(await subtle.digest('SHA-256', bytes));

  // { size, sha256 } of `bytes`, as projects.copyIn and projects.check compare them.
  const fingerprint = async (bytes, subtle) => ({ size: bytes.length, sha256: await sha256(bytes, subtle) });

  // A file in a folder the main process named, with the folder's own separator.
  function join(dir, name) {
    const sep = String(dir).includes('\\') ? '\\' : '/';
    return String(dir).replace(/[\\/]+$/, '') + sep + name;
  }

  const api = { hex, sha256, fingerprint, join };
  root.KajibaPrints = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

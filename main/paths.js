// Which file a kajiba:// address serves. Pure, so it is tested in node.
//
// The app's pages are served as kajiba://app/<path>, not as file://: a page
// from file:// has no origin of its own, and Chromium holds back some things
// from it (workers, fetch). Only the start page, the editors and what they
// share are served; the tests, the documents, the main process and anything
// hidden are not.
'use strict';
const path = require('path');

const HOST = 'app';
const SERVED = ['launcher', 'editors', 'shared'];
const NEVER = new Set(['tests', 'docs', 'node_modules']);

const START = 'kajiba://' + HOST + '/launcher/index.html';

// The file under `root` for `url`, or null when the address is not one the app serves.
function fileFor(root, url) {
  let address;
  try {
    address = new URL(url);
  } catch (err) {
    return null;
  }
  if (address.protocol !== 'kajiba:' || address.host !== HOST) return null;
  let parts;
  try {
    parts = address.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch (err) {
    return null; // a broken %-escape
  }
  if (!parts.length || !SERVED.includes(parts[0])) return null;
  for (const part of parts) {
    // A part is checked once decoded: an encoded / (%2F) would otherwise hide a
    // folder in it, such as x%2F..%2F..%2Fdocs (security review 2026-11-22).
    // Windows takes any case and drops a dot or space at the end, so TESTS and
    // "tests." are tests too (security review 2026-11-22): compared that way.
    if (part === '..' || part.startsWith('.') || /[\\/:\0~]/.test(part) || /[. ]$/.test(part)) return null;
    if (NEVER.has(part.toLowerCase())) return null;
  }
  const base = path.resolve(root);
  const file = path.resolve(base, ...parts);
  return file.startsWith(base + path.sep) ? file : null;
}

// Whether a page may go to `url` inside the app's window.
const isAppAddress = (url) => typeof url === 'string' && url.startsWith('kajiba://' + HOST + '/');

// The help page an address shows ('editors/cut/help.html'), or null when it is
// not one: an editor has one help window, found again by this (UX review 2026-11-22).
function helpOf(url) {
  let address;
  try {
    address = new URL(url);
  } catch (err) {
    return null;
  }
  if (address.protocol !== 'kajiba:' || address.host !== HOST) return null;
  const m = /^\/editors\/([a-z]+)\/help\.html$/.exec(address.pathname);
  return m ? 'editors/' + m[1] + '/help.html' : null;
}

module.exports = { HOST, START, fileFor, isAppAddress, helpOf };

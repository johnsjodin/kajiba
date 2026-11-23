'use strict';
// The icons (shared/icons/, Phosphor Bold): shared/icons.css is written from the folder and up to
// date, every icon a page or script asks for (class "ic ic-<name>") is there, and the licence
// goes with them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Icons = require('../tools/icons.js');

const ROOT = path.join(__dirname, '..');

test('shared/icons.css is the one tools/icons.js writes', () => {
  assert.equal(fs.readFileSync(Icons.OUT, 'utf8'), Icons.css(Icons.names()), 'run node tools/icons.js');
});

test('every icon asked for is in shared/icons/, and the licence is there', () => {
  const have = new Set(Icons.names());
  const files = ['launcher', 'editors/bloom', 'editors/cut', 'editors/wave', 'shared']
    .flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => path.join(dir, String(f))))
    .filter((f) => /\.(html|js)$/.test(f) && !/tests[\\/]|vendor[\\/]/.test(f));
  const asked = new Set();
  for (const f of files) for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/\bic-([a-z0-9-]+)/g)) asked.add(m[1]);
  asked.delete('only'); // ic-only and ic-text say how an icon shows, not which (tools/icons.js)
  asked.delete('text');
  assert.ok(asked.size >= 20, 'icons asked for: ' + asked.size);
  for (const name of asked) assert.ok(have.has(name), `ic-${name} has no shared/icons/${name}.svg`);
  assert.match(fs.readFileSync(path.join(ROOT, 'shared', 'icons', 'LICENSE'), 'utf8'), /MIT License/);
});

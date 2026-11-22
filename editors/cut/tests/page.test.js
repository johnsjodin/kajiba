'use strict';
// index.html loads every script the editor has, each after the scripts it
// uses: the files are classic scripts that find each other as globals.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const scripts = [...page.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
const source = (src) => fs.readFileSync(path.join(dir, src), 'utf8');
// The global a script defines: root.Seq = api, or root.KajibaProject = { ... }.
const defines = (src) => (/\broot\.(\w+) = (?:api;|\{)/.exec(source(src)) || [])[1];

test('every file in src/ is loaded, once, and app.js last', () => {
  const own = fs.readdirSync(path.join(dir, 'src')).filter((f) => f.endsWith('.js')).map((f) => 'src/' + f).sort();
  assert.deepEqual(scripts.filter((s) => s.startsWith('src/')).sort(), own);
  assert.equal(new Set(scripts).size, scripts.length);
  assert.equal(scripts[scripts.length - 1], 'src/app.js');
  for (const shared of ['../../shared/history.js', '../../shared/keys.js', '../../shared/session.js', '../../shared/project-ui.js']) assert.ok(scripts.includes(shared), shared);
  // The project box needs Session (shared/project-ui.js says so; it does not require it).
  assert.ok(scripts.indexOf('../../shared/session.js') < scripts.indexOf('../../shared/project-ui.js'));
});

test('a script that uses another script is loaded after it', () => {
  const late = [];
  scripts.forEach((src, i) => {
    // project.js: root.Seq || require('./seq.js'); keys.js: root.Keys || require('../../../shared/keys.js')
    for (const m of source(src).matchAll(/root\.(\w+) \|\| require\('([^']+)'\)/g)) {
      const needed = path.posix.normalize(path.posix.join(path.posix.dirname(src), m[2]));
      const at = scripts.indexOf(needed);
      if (at < 0 || at > i) late.push(src + ' needs ' + needed);
      else assert.equal(defines(needed), m[1], needed + ' defines ' + m[1]);
    }
  });
  assert.deepEqual(late, []);
});

test('every global app.js names is defined by a script loaded before it', () => {
  const named = (/\/\* global ([^*]+)\*\//.exec(source('src/app.js')) || ['', ''])[1].split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(named.length >= 10, named.join());
  const loaded = new Set(scripts.slice(0, -1).map(defines));
  assert.deepEqual(named.filter((g) => !loaded.has(g)), []);
});

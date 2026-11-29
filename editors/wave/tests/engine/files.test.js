'use strict';
// The engine's files run where nothing can find files by itself, so their order and what they may use is
// checked here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CORE } = require('../../src/engine/files.js');

const folder = path.join(__dirname, '..', '..', 'src', 'engine');
const HOSTS = ['files.js', 'host.js', 'worklet.js', 'render-worker.js'];
const read = (file) => fs.readFileSync(path.join(folder, file), 'utf8');

test('every file is in the list, or is one that loads it', () => {
  assert.deepEqual(fs.readdirSync(folder).sort(), [...CORE, ...HOSTS].sort());
  assert.equal(new Set(CORE).size, CORE.length);
});

test('each file comes after the ones it uses, and gives the names they ask for', () => {
  for (const [i, file] of CORE.entries()) {
    for (const [, name, from] of read(file).matchAll(/need\('(\w+)', '\.\/([\w-]+\.js)'\)/g)) {
      const at = CORE.indexOf(from);
      assert.ok(at >= 0 && at < i, `${file} uses ${from}`);
      assert.ok(read(from).includes(`root.${name} = api`), `${from} does not give ${name}`);
    }
  }
});

test('the engine uses no clock, no chance of its own and no browser', () => {
  for (const file of CORE) {
    const code = read(file).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /Math\.random|Date\b|performance\.|currentTime|setTimeout|window\.|document\.|console\./, file);
  }
});

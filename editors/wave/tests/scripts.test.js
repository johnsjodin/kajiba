'use strict';
// index.html loads every file in src/, each after the files it needs. The page
// uses classic scripts, so a file loaded too early finds its globals missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
const at = (src) => scripts.indexOf(src);

test('every file in src is loaded by the page, and app.js last', () => {
  const files = fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => f.endsWith('.js')).map((f) => 'src/' + f);
  assert.deepEqual(files.filter((f) => at(f) < 0), []);
  assert.equal(scripts[scripts.length - 1], 'src/app.js');
});

test('each file comes after what it uses', () => {
  const NEEDS = {
    'src/fx.js': ['src/dsp.js'],
    'src/mp3.js': ['src/dsp.js', 'src/wav.js', 'vendor/lame.min.js'],
    'src/params.js': ['src/fx.js'],
    'src/keys.js': ['../../shared/keys.js'],
    '../../shared/project-ui.js': ['../../shared/session.js'],
    'src/app.js': ['../../shared/history.js', '../../shared/number-box.js', 'src/sel.js', 'src/len.js', 'src/clock.js', 'src/view.js', 'src/play.js', 'src/params.js', 'src/keys.js',
      'src/wav.js', 'src/project.js', '../../shared/session.js', '../../shared/prints.js', '../../shared/project-ui.js'],
  };
  for (const [file, needs] of Object.entries(NEEDS)) {
    for (const need of needs) {
      assert.ok(at(need) >= 0, need + ' is not loaded');
      assert.ok(at(need) < at(file), need + ' must come before ' + file);
    }
  }
});

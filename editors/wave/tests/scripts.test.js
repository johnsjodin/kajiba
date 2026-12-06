'use strict';
// index.html loads every file in src/, each after the files it needs. The page
// uses classic scripts, so a file loaded too early finds its globals missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { CORE } = require('../src/engine/files.js');

const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
const at = (src) => scripts.indexOf(src);

const src = path.join(__dirname, '..', 'src');
const jsIn = (folder) => fs.readdirSync(path.join(src, folder)).filter((f) => f.endsWith('.js')).map((f) => path.posix.join('src', folder, f));
// The page's own code: what the files in shell/ and the modes' folders put in WaveApp, and app.js.
const PAGE = [...jsIn('shell'), ...jsIn('edit'), ...jsIn('compose'), ...jsIn('sound'), ...jsIn('mix'), 'src/app.js'];

// The engine's files come first, in the order its worklet and its worker load them (engine/files.js).
test('every file in src is loaded by the page, app.js last and shell/base.js first of the page\'s own', () => {
  assert.deepEqual([...jsIn('.'), ...PAGE].filter((f) => at(f) < 0), []);
  assert.equal(scripts[scripts.length - 1], 'src/app.js');
  const engine = ['files.js', ...CORE, 'host.js'].map((f) => 'src/engine/' + f);
  assert.deepEqual(scripts.filter((f) => f.startsWith('src/engine/')), engine);
  assert.deepEqual(scripts.slice(at('src/shell/base.js')).sort(), [...PAGE].sort());
});

// What a file puts in WaveApp, and what it takes: at its top from the files before it, and as App.name() from
// any file, once all of them have loaded.
test('what a page file uses from another one is there, and what it needs at once is loaded before it', () => {
  const list = (s) => s.split(',').map((n) => n.split(':')[0].trim()).filter(Boolean);
  const gives = {};
  const order = PAGE.slice().sort((a, b) => at(a) - at(b));
  const code = Object.fromEntries(order.map((f) => [f, fs.readFileSync(path.join(__dirname, '..', f), 'utf8')]));
  for (const f of order) {
    const taken = list((/const \{([^}]*)\} = (?:App|WaveApp);/.exec(code[f]) || ['', ''])[1]);
    for (const name of taken) assert.ok(Object.hasOwn(gives, name), f + ' needs ' + name + ' from a file before it');
    // (A name taken as another one, `make: el`, is the first of them.)
    const given = list((/(?:window\.WaveApp = |Object\.assign\(App, )\{([^}]*)\}/.exec(code[f]) || ['', ''])[1]);
    for (const name of given) {
      assert.ok(!Object.hasOwn(gives, name), name + ' comes from both ' + gives[name] + ' and ' + f);
      gives[name] = f;
    }
  }
  assert.ok(Object.keys(gives).length > 30);
  for (const f of order) {
    for (const [, name] of code[f].replace(/\/\/.*$/gm, '').matchAll(/\bApp\.(\w+)/g)) assert.ok(Object.hasOwn(gives, name), f + ' uses App.' + name + ', which no file gives');
  }
});

// A pure file takes what it uses with need('WaveX', './x.js'): read from the code, so that a new one is never forgotten.
test('each pure file comes after those it needs, as its code says', () => {
  let count = 0;
  for (const file of scripts.filter((one) => one.startsWith('src/') && !PAGE.includes(one))) {
    for (const [, , needed] of fs.readFileSync(path.join(__dirname, '..', file), 'utf8').matchAll(/\bneed\('(\w+)', '([^']+)'\)/g)) {
      const other = path.posix.join(path.posix.dirname(file), needed);
      assert.ok(at(other) >= 0 && at(other) < at(file), file + ' needs ' + other + ' before it');
      count++;
    }
  }
  assert.ok(count > 60, 'it finds them: ' + count);
});

// Waves CLAUDE.md: only store.js (and player.js while it plays) sets work.at, and only store.js work.song, so that a change
// is one undo step. projects.js puts a song in a work that is not shown yet. (Code review 2026-12-06: mouse.js set work.at.)
test('only store.js sets where one is and the song, and player.js where one is while it plays', () => {
  const ALLOWED = { 'src/compose/store.js': ['at', 'song'], 'src/compose/player.js': ['at'], 'src/shell/projects.js': ['song'] };
  const found = [];
  for (const f of PAGE) {
    const code = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\/\/.*$/gm, '');
    for (const [, field] of code.matchAll(/\bwork\.(at|song)\s*=(?!=)/g)) found.push([f, field]);
    for (const [, fields] of code.matchAll(/Object\.assign\([^,]*\bwork\s*,\s*\{([^}]*)\}/g)) {
      for (const field of ['at', 'song']) if (new RegExp('\\b' + field + '\\b').test(fields)) found.push([f, field]);
    }
  }
  assert.deepEqual(found.filter(([f, field]) => !(ALLOWED[f] || []).includes(field)), []);
  assert.ok(found.length >= 6, 'it finds them: ' + found.length);
});

test('each file comes after what it uses', () => {
  const NEEDS = {
    'src/fx.js': ['src/dsp.js'],
    'src/mp3.js': ['src/dsp.js', 'src/wav.js', 'vendor/lame.min.js'],
    'src/params.js': ['src/fx.js'],
    'src/sounds.js': ['../../shared/history.js'],
    'src/project.js': ['src/sounds.js'],
    'src/song.js': ['src/engine/song.js', 'src/engine/score.js'],
    'src/transport.js': ['src/engine/score.js', 'src/song.js'],
    'src/compose.js': ['src/song.js', 'src/notes.js'],
    'src/knobs.js': ['src/engine/song.js'],
    'src/keys.js': ['../../shared/keys.js'],
    '../../shared/project-ui.js': ['../../shared/session.js'],
    'src/shell/base.js': ['../../shared/history.js', '../../shared/number-box.js', 'src/sel.js', 'src/len.js', 'src/clock.js', 'src/view.js', 'src/play.js', 'src/params.js', 'src/keys.js',
      'src/wav.js', 'src/project.js', '../../shared/session.js', '../../shared/prints.js', '../../shared/project-ui.js'],
  };
  for (const [file, needs] of Object.entries(NEEDS)) {
    for (const need of needs) {
      assert.ok(at(need) >= 0, need + ' is not loaded');
      assert.ok(at(need) < at(file), need + ' must come before ' + file);
    }
  }
});

'use strict';
// Which tests CI runs for a pull request (tools/ci-tests.js; John, 2026-12-11: "Tror vi kör för mycket CI-tester").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { testFiles, pick, run } = require('../tools/ci-tests.js');

const FILES = ['editors/bloom/tests/app.test.js', 'editors/cut/tests/cut.test.js', 'editors/wave/tests/wave.test.js', 'tests/paths.test.js'];

test('a change only in one editor runs its tests and Kajiba\'s own, not the other editors\'', () => {
  assert.deepEqual(pick(['editors/bloom/src/generate.js', 'editors/bloom/help.html'], FILES).files,
    ['editors/bloom/tests/app.test.js', 'tests/paths.test.js']);
  assert.deepEqual(pick(['editors/bloom/src/a.js', 'editors/wave/src/b.js'], FILES).files,
    ['editors/bloom/tests/app.test.js', 'editors/wave/tests/wave.test.js', 'tests/paths.test.js']);
  // A Markdown file in an editor is its own: Bloom's help test reads its README.
  assert.deepEqual(pick(['editors/bloom/README.md'], FILES).files, ['editors/bloom/tests/app.test.js', 'tests/paths.test.js']);
});

test('a change outside the editors runs every test; a Markdown file outside them runs Kajiba\'s own', () => {
  for (const p of ['shared/keys.js', 'main/main.js', 'launcher/index.html', 'tests/helpers/app.js', '.github/workflows/tests.yml', 'package.json', 'tools/ci-tests.js']) {
    assert.deepEqual(pick(['editors/bloom/src/a.js', p], FILES).files, FILES, p);
  }
  assert.deepEqual(pick(['CLAUDE.md', 'docs/x.md'], FILES).files, ['tests/paths.test.js']);
  // No paths (run by hand, or the diff failed): everything.
  assert.deepEqual(pick([], FILES).files, FILES);
  assert.deepEqual(pick(['', '  '], FILES).files, FILES);
  // Windows separators and a stray carriage return are read as the same path.
  assert.deepEqual(pick(['editors\\cut\\src\\a.js\r'], FILES).files, ['editors/cut/tests/cut.test.js', 'tests/paths.test.js']);
});

test('the test files are found as node --test finds them here, without node_modules, out, docs or hidden folders', () => {
  const found = testFiles();
  assert.ok(found.includes('tests/ci-tests.test.js'));
  assert.ok(found.some((f) => f.startsWith('editors/bloom/')) && found.some((f) => f.startsWith('editors/wave/')) && found.some((f) => f.startsWith('editors/cut/')));
  assert.ok(!found.some((f) => /(^|\/)(node_modules|out|docs|\.[^/]+)\//.test(f)), 'no worktree under .claude');
  assert.deepEqual(found, [...found].sort());
});

test('the run stops at the first red file, with the TAP of the files that ran', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-ci-tests-'));
  try {
    const file = (name, ok) => {
      const at = path.join(dir, name);
      fs.writeFileSync(at, "require('node:test')('" + name + "', () => { if (!" + ok + ") throw new Error('red'); });\n");
      return at;
    };
    const tap = path.join(dir, 'tests.tap');
    const quiet = console.log;
    console.log = () => {};
    let code;
    try {
      code = run([file('a.test.js', true), file('b.test.js', false), file('c.test.js', true)], tap, 'ignore');
    } finally {
      console.log = quiet;
    }
    assert.notEqual(code, 0);
    const text = fs.readFileSync(tap, 'utf8');
    assert.match(text, /ok 1 - a\.test\.js/);
    assert.match(text, /not ok 1 - b\.test\.js/);
    assert.ok(!text.includes('c.test.js'), 'the file after the red one did not run');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

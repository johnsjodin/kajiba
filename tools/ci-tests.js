// Which test files CI runs for a pull request, and the run itself, stopped at the first red file (John, 2026-12-11: "Tror vi
// kör för mycket CI-tester"; 79 runs of about 24 minutes in December, Windows minutes counted twice, and a red run ran on to the
// end). A change only in one editor's folder runs that editor's tests and Kajiba's own (tests/), which hold what the editors
// share; a change anywhere else (main/, shared/, launcher/, tests/, the workflow, package.json) runs all of them. A Markdown file
// outside the editors runs Kajiba's own only: no test reads one.
//   node tools/ci-tests.js <tap-file> [test files ...]     with CHANGED set to the changed paths, one a line; none means all
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', 'out', 'docs']);

// Every test file under `root`, as node --test finds them here (*.test.js), with / between the parts, in order.
function testFiles(root = ROOT) {
  const found = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.name.endsWith('.test.js')) found.push(path.relative(root, at).split(path.sep).join('/'));
    }
  })(root);
  return found.sort();
}

// The test files for the changed paths: { files, why }. Pure.
function pick(changed, files) {
  const paths = changed.map((p) => String(p).trim().replace(/\\/g, '/')).filter(Boolean);
  if (!paths.length) return { files, why: 'all: no changed paths given' };
  const editors = new Set();
  for (const p of paths) {
    const m = /^editors\/([^/]+)\//.exec(p);
    if (m) editors.add(m[1]);
    else if (!/\.md$/i.test(p)) return { files, why: 'all: ' + p + ' is outside the editors' };
  }
  const own = (f) => f.startsWith('tests/') || [...editors].some((e) => f.startsWith('editors/' + e + '/'));
  return { files: files.filter(own), why: editors.size ? 'Kajiba\'s own tests and ' + [...editors].sort().join(', ') + '\'s' : 'Kajiba\'s own tests' };
}

// One file at a time, as npm test does, the spec in the log and TAP appended to `tap`; stops at the first red file. The exit code.
// `stdio`: 'ignore' in this file's own test, whose inner red run would read as a failure in its log.
function run(files, tap, stdio = 'inherit') {
  fs.writeFileSync(tap, '');
  const part = tap + '.part';
  // A run of its own: under node --test (this file's test) NODE_TEST_CONTEXT makes the child report to it and end at 0.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const [i, file] of files.entries()) {
    console.log('\n=== ' + (i + 1) + ' of ' + files.length + ': ' + file);
    const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', '--test-reporter-destination=stdout',
      '--test-reporter=tap', '--test-reporter-destination=' + part, file], { cwd: ROOT, env, stdio });
    if (fs.existsSync(part)) {
      fs.appendFileSync(tap, fs.readFileSync(part));
      fs.rmSync(part);
    }
    if (r.status !== 0) {
      console.log('\nRed: ' + file + '. Stopped there; ' + (files.length - i - 1) + ' files did not run.');
      return r.status || 1;
    }
  }
  return 0;
}

if (require.main === module) {
  const [tap, ...named] = process.argv.slice(2);
  if (!tap) throw new Error('usage: node tools/ci-tests.js <tap-file> [test files ...]');
  const chosen = named.length ? { files: named, why: 'named by hand' } : pick((process.env.CHANGED || '').split('\n'), testFiles());
  console.log('Tests: ' + chosen.why + ', ' + chosen.files.length + ' files');
  process.exitCode = run(chosen.files, tap);
}

module.exports = { testFiles, pick, run };

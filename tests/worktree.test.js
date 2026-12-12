'use strict';
// The tool that makes and takes away a working copy (tools/worktree.js), against a small repository of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { add, remove } = require('../tools/worktree.js');

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe', windowsHide: true }).trim();

// Kajiba in small: main, develop, the ignored folders, and a node_modules with one file in it.
function repo(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-worktree-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, '.gitignore'), 'docs/\nnode_modules/\n.claude/\n');
  fs.writeFileSync(path.join(root, 'app.js'), '1\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');
  git(root, 'checkout', '-q', '-b', 'develop');
  fs.mkdirSync(path.join(root, 'node_modules', 'electron'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'electron', 'index.js'), 'electron');
  return root;
}

const modules = (dir) => fs.readFileSync(path.join(dir, 'node_modules', 'electron', 'index.js'), 'utf8');
const branches = (root) => git(root, 'branch', '--format=%(refname:short)').split('\n');
const commit = (dir) => { fs.writeFileSync(path.join(dir, 'app.js'), '2\n'); git(dir, 'commit', '-q', '-a', '-m', 'second'); };

test('a copy has the packages, and taking it away leaves them in Kajiba', (t) => {
  const root = repo(t), dir = add(root, 'spots');
  assert.equal(dir, path.join(root, '.claude', 'worktrees', 'spots'));
  assert.equal(git(dir, 'branch', '--show-current'), 'spots');
  assert.equal(modules(dir), 'electron');
  commit(dir);
  git(root, 'merge', '-q', '--ff-only', 'spots');
  assert.deepEqual(remove(root, 'spots'), ['the working copy', 'the branch spots']);
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(branches(root), ['develop', 'main']);
  assert.equal(modules(root), 'electron');
});

test('a copy is found from inside another copy', (t) => {
  const root = repo(t), one = add(root, 'one');
  assert.equal(add(one, 'two'), path.join(root, '.claude', 'worktrees', 'two'));
  remove(one, 'two');
  assert.equal(fs.existsSync(one), true);
});

test('a copy with something develop has not got is left as it was', (t) => {
  const root = repo(t), dir = add(root, 'spots');
  fs.writeFileSync(path.join(dir, 'new.js'), '');
  assert.throws(() => remove(root, 'spots'), /not committed: \?\? new\.js/);
  fs.unlinkSync(path.join(dir, 'new.js'));
  // Ignored by git, so git itself would have deleted it without a word.
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'review.md'), 'x');
  assert.throws(() => remove(root, 'spots'), /not committed: !! docs\//);
  fs.rmSync(path.join(dir, 'docs'), { recursive: true });
  commit(dir);
  assert.throws(() => remove(root, 'spots'), /commits that are not in develop/);
  assert.equal(modules(dir), 'electron');
  assert.ok(branches(root).includes('spots'));
});

test('a copy git will not take away works again', (t) => {
  const root = repo(t), dir = add(root, 'spots');
  git(root, 'worktree', 'lock', dir);
  assert.throws(() => remove(root, 'spots'), /lock/);
  assert.equal(modules(dir), 'electron');
  git(root, 'worktree', 'unlock', dir);
});

test('it is not run from inside the copy it takes away', (t) => {
  const root = repo(t), dir = add(root, 'spots');
  assert.throws(() => remove(root, 'spots', path.join(dir, 'docs')), /from inside/);
  assert.equal(modules(dir), 'electron');
});

test('a folder a program stands in is said, and the next run finishes', async (t) => {
  const root = repo(t), dir = add(root, 'spots');
  const holder = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: dir, windowsHide: true });
  t.after(() => holder.kill());
  await new Promise((done) => holder.stdout.once('data', done));
  assert.throws(() => remove(root, 'spots'), /held by a program/);
  assert.equal(modules(root), 'electron');
  await new Promise((done) => { holder.once('exit', done); holder.kill(); });
  assert.deepEqual(remove(root, 'spots'), ['an empty folder', 'the branch spots']);
  assert.equal(fs.existsSync(dir), false);
});

test('what an older cleaning left is cleared: a folder with only the junction, or only the branch', (t) => {
  const root = repo(t), dir = path.join(root, '.claude', 'worktrees', 'old');
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  assert.deepEqual(remove(root, 'old'), ['an empty folder']);
  assert.equal(modules(root), 'electron');
  git(root, 'branch', 'old');
  assert.deepEqual(remove(root, 'old'), ['the branch old']);
  assert.throws(() => remove(root, 'old'), /no working copy and no branch/);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'kept.txt'), '');
  assert.throws(() => remove(root, 'old'), /has files.*kept\.txt/);
});

test('main, develop and a path are no names, and nothing is made twice', (t) => {
  const root = repo(t);
  for (const name of ['main', 'develop', '..', 'a/b', 'C:\\x', '', undefined]) {
    assert.throws(() => add(root, name), /not a name/);
    assert.throws(() => remove(root, name), /not a name/);
  }
  git(root, 'branch', 'taken');
  assert.throws(() => add(root, 'taken'), /branch taken already/);
  add(root, 'spots');
  assert.throws(() => add(root, 'spots'), /there already/);
});

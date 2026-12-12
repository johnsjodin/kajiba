// A working copy of Kajiba for one change (CLAUDE.md, "Samlingsgrenen develop"), made and taken away the same way every time:
//   node tools/worktree.js add <name>       .claude/worktrees/<name> on a new branch <name> from develop, with Kajiba's node_modules
//   node tools/worktree.js remove <name>    takes the copy and its branch away, once the branch is in develop
// The copy's node_modules is a junction to Kajiba's own, and the junction goes first, so that nothing that deletes the copy can follow it
// into the real folder. Nothing is lost: a copy with changes, with files git ignores (a review in docs/), or with commits develop has not
// got is left as it is, and said so. It also clears what an older remove left: a folder without files, or only the branch.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = 'develop';
const KEPT = [BASE, 'main'];

function git(dir, ...args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    throw new Error('git ' + args.slice(0, 2).join(' ') + ': ' + String(err.stderr || err.message).trim());
  }
}

const gitSays = (dir, ...args) => { try { git(dir, ...args); return true; } catch { return false; } };
const same = (a, b) => path.relative(a, b) === '';
const within = (dir, at) => { const r = path.relative(dir, at); return !r.startsWith('..') && !path.isAbsolute(r); };
const hasBranch = (root, name) => gitSays(root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + name);

// Kajiba's own folder first, then every working copy: [{ dir, branch }], branch null when it has none.
function copies(at) {
  return git(at, 'worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean).map((block) => {
    const lines = block.split('\0'), of = (key) => (lines.find((l) => l.startsWith(key + ' ')) || '').slice(key.length + 1);
    return { dir: path.resolve(of('worktree')), branch: of('branch').replace('refs/heads/', '') || null };
  });
}

function place(at, name) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name || '') || KEPT.includes(name)) throw new Error('"' + name + '" is not a name for a working copy');
  const all = copies(at), root = all[0].dir, dir = path.join(root, '.claude', 'worktrees', name);
  return { root, dir, copy: all.find((c) => same(c.dir, dir)) };
}

const link = (root, dir) => fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'junction');

// Takes the junction away and not what it points to. A node_modules of the copy's own (npm ci there) is left for git to delete.
function unlink(dir) {
  const at = path.join(dir, 'node_modules'), is = fs.lstatSync(at, { throwIfNoEntry: false });
  if (!is || !is.isSymbolicLink()) return false;
  fs.unlinkSync(at);
  return true;
}

function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    return e.isDirectory() ? filesIn(at) : [at];
  });
}

function add(at, name) {
  const { root, dir } = place(at, name);
  if (!fs.existsSync(path.join(root, 'node_modules'))) throw new Error('no node_modules in ' + root + ': run npm ci there first');
  if (fs.existsSync(dir)) throw new Error(dir + ' is there already');
  if (hasBranch(root, name)) throw new Error('there is a branch ' + name + ' already');
  git(root, 'worktree', 'add', dir, '-b', name, BASE);
  link(root, dir);
  return dir;
}

// What would be lost with the copy, as a sentence, or null.
function loss(root, copy) {
  const said = git(copy.dir, 'status', '--porcelain', '--ignored', '-z').split('\0').filter((l) => l && !/^(!!|\?\?) node_modules\/?$/.test(l));
  if (said.length) return 'it has files that are not committed: ' + said.slice(0, 5).join(', ') + (said.length > 5 ? ' and ' + (said.length - 5) + ' more' : '');
  if (!gitSays(root, 'merge-base', '--is-ancestor', git(copy.dir, 'rev-parse', 'HEAD').trim(), BASE)) return 'it has commits that are not in ' + BASE;
  return null;
}

function removeBranch(root, name) {
  if (!name || KEPT.includes(name) || !hasBranch(root, name)) return false;
  if (!gitSays(root, 'merge-base', '--is-ancestor', 'refs/heads/' + name, BASE)) throw new Error('the branch ' + name + ' has commits that are not in ' + BASE);
  git(root, 'branch', '-D', name); // -D, as -d asks about the branch Kajiba's folder stands on; the line above asked about develop
  return true;
}

// Returns what was taken away, in words.
function remove(at, name, cwd = process.cwd()) {
  const { root, dir, copy } = place(at, name), gone = [];
  if (within(dir, cwd)) throw new Error('this is run from inside ' + dir + ', and Windows does not delete a folder something stands in: run it from ' + root);
  if (copy && fs.existsSync(dir)) {
    const lost = loss(root, copy);
    if (lost) throw new Error(name + ' is left as it was: ' + lost);
    const linked = unlink(dir);
    try {
      git(root, 'worktree', 'remove', dir);
    } catch (err) {
      // Git refused (a locked copy): the copy works again. Or it got part of the way: the folder is cleared below.
      if (copies(root).some((c) => same(c.dir, dir))) {
        if (linked && fs.existsSync(dir)) link(root, dir);
        throw err;
      }
    }
    gone.push('the working copy');
  }
  if (fs.existsSync(dir)) {
    unlink(dir);
    const left = copy ? [] : filesIn(dir); // a copy was looked through above, and what git did not get to is in develop
    if (left.length) throw new Error(dir + ' is no working copy but has files, look at them first: ' + left.slice(0, 5).join(', '));
    try {
      fs.rmSync(dir, { recursive: true, maxRetries: 5, retryDelay: 200 });
    } catch (err) {
      throw new Error(dir + ' is held by a program, often a shell standing in it: close it and run this again (' + err.code + ')');
    }
    if (!copy) gone.push('an empty folder');
  }
  if (copy) git(root, 'worktree', 'prune');
  const branch = copy ? copy.branch : name;
  if (removeBranch(root, branch)) gone.push('the branch ' + branch);
  if (!gone.length) throw new Error('there is no working copy and no branch ' + name);
  return gone;
}

module.exports = { add, remove };

if (require.main === module) {
  const [what, name, ...rest] = process.argv.slice(2);
  try {
    if (!['add', 'remove'].includes(what) || !name || rest.length) throw new Error('usage: node tools/worktree.js add|remove <name>');
    if (what === 'add') console.log('made ' + add(__dirname, name));
    else console.log('took away ' + remove(__dirname, name).join(' and '));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

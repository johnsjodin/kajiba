'use strict';
// The copies of unsaved work (main/recovery.js) in a temporary folder, and when one is due (shared/recover.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Recovery = require('../main/recovery.js');
const Recover = require('../shared/recover.js');

function setUp(t, options = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-recovery-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const dir = path.join(work, 'recovery'), binned = [];
  // A Kajiba of its own for each call: `pid` as it would have, `running` those that are alive.
  const kajiba = (pid, running = [pid], more = {}) => Recovery.create({
    dir, pid, alive: (n) => running.includes(n), booted: 0, trash: async (folder) => { binned.push(path.basename(folder)); fs.rmSync(folder, { recursive: true }); }, ...options, ...more,
  });
  return { work, dir, binned, kajiba };
}
const bytes = (text) => new TextEncoder().encode(text);
const keep = (r, owner, label, data = '{}', files = [], more = {}) => r.save(owner, 'bloom', { label, data, files, ...more });

test('a copy is offered only when the page or the app went away without letting it go', (t) => {
  const { kajiba } = setUp(t);
  const one = kajiba(100);
  one.write(1, 'bloom', 'layers/a.png', bytes('a'));
  keep(one, 1, 'Ada', '{"a":1}', ['layers/a.png']);
  assert.deepEqual(one.list(), [], 'the page has it open');
  assert.deepEqual(kajiba(200, [100, 200]).list(), [], 'and so does another Kajiba that runs');
  // The app stopped: the next one offers it.
  const two = kajiba(200);
  assert.deepEqual(two.list().map((c) => [c.editor, c.label]), [['bloom', 'Ada']]);
  // The page stopped, and the app goes on.
  one.leave(1);
  assert.equal(one.list().length, 1);
  // Opened, it is that page's, which keeps it until the work is saved.
  const [{ id }] = two.list();
  assert.equal(two.take(5, id).data, '{"a":1}');
  assert.equal(fs.readFileSync(two.file(5, 'layers/a.png'), 'utf8'), 'a');
  assert.deepEqual(two.list(), []);
  assert.throws(() => two.take(6, id), /not there any more/);
  two.drop(5);
  two.leave(5);
  assert.deepEqual(two.list(), []);
  assert.throws(() => two.take(6, id), /not there any more/);
});

test('a process number used again hides a copy only when that process could have made it', (t) => {
  const { kajiba } = setUp(t);
  keep(kajiba(100, [100], { now: () => 5000 }), 1, 'Before the computer started');
  assert.equal(kajiba(200, [100, 200], { booted: 9000 }).list().length, 1);
  assert.equal(kajiba(200, [100, 200], { booted: 1000 }).list().length, 0);
});

test('a crash in the middle of a new copy leaves the one before, whole, and a first one that was never whole is cleared away', (t) => {
  const { dir, kajiba } = setUp(t);
  const one = kajiba(100);
  one.write(1, 'bloom', 'layers/a.png', bytes('a'));
  keep(one, 1, 'Ada', 'first', ['layers/a.png']);
  one.write(1, 'bloom', 'layers/b.png', bytes('b')); // and no save
  one.write(2, 'wave', 'c.wav', bytes('c'));
  const two = kajiba(200), list = two.list();
  assert.equal(list.length, 1);
  assert.equal(two.take(1, list[0].id).data, 'first');
  assert.equal(fs.readFileSync(two.file(1, 'layers/a.png'), 'utf8'), 'a');
  assert.deepEqual(fs.readdirSync(dir), [list[0].id]);
  // The next save of what is there lets the files it does not use go.
  keep(two, 1, 'Ada', 'second', ['layers/b.png']);
  assert.deepEqual(two.names(1), ['layers/b.png']);
});

test('one whose text cannot be read is left where it is, and not offered', (t) => {
  const { dir, kajiba } = setUp(t);
  const one = kajiba(100);
  keep(one, 1, 'Ada');
  const [id] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, id, 'image', 'project.json'), '{"saved":');
  assert.deepEqual(kajiba(200).list(), []);
  assert.deepEqual(fs.readdirSync(dir), [id]);
});

test('newest first; thrown away goes to the Recycle Bin; a page reaches no other folder', async (t) => {
  const { work, binned, kajiba } = setUp(t);
  let at = 1000;
  const one = kajiba(100, [100], { now: () => (at += 1000) });
  keep(one, 1, 'older');
  keep(one, 2, 'newer');
  const two = kajiba(200);
  assert.deepEqual(two.list().map((c) => c.label), ['newer', 'older']);
  const { id } = two.list()[0];
  await two.discard(id);
  assert.deepEqual([binned, two.list().map((c) => c.label)], [[id], ['older']]);
  fs.mkdirSync(path.join(work, 'bloom-other', 'image'), { recursive: true });
  fs.writeFileSync(path.join(work, 'bloom-other', 'image', 'project.json'), '{"data":"x","saved":1,"pid":1}');
  for (const bad of ['..\\bloom-other', '../bloom-other', '..', '', null, 'constructor-1', undefined]) {
    assert.throws(() => two.take(9, bad), /not there any more/, String(bad));
    assert.throws(() => two.discard(bad), /not there any more/, String(bad));
  }
  assert.throws(() => two.file(9, 'layers/a.png'), /no copy/);
  assert.throws(() => one.write(1, 'bloom', '../../../out.png', bytes('x')), /not a file a project can hold/);
  assert.throws(() => one.write(1, 'wave', 'a.wav', bytes('x')), /keeps a copy for bloom/);
  assert.throws(() => one.write(3, 'constructor', 'a.wav', bytes('x')), /No editor/);
});

test('a copy goes back to its project only when nothing has been saved there since', (t) => {
  const { work, kajiba } = setUp(t);
  const root = path.join(work, 'projects'), saved = path.join(root, 'Ada', 'image', 'project.json');
  const r = kajiba(100), said = { project: 'Ada', root, editor: 'bloom', saved: Date.now() };
  assert.equal(r.homeOf(said, root), null, 'the project is gone');
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  assert.equal(r.homeOf(said, root), 'Ada', 'never saved');
  fs.writeFileSync(saved, '{}');
  fs.utimesSync(saved, new Date(said.saved - 5000), new Date(said.saved - 5000));
  assert.equal(r.homeOf(said, root), 'Ada');
  assert.equal(r.homeOf(said, path.join(work, 'another')), null, 'another projects folder');
  fs.utimesSync(saved, new Date(said.saved + 5000), new Date(said.saved + 5000));
  assert.equal(r.homeOf(said, root), null, 'saved since');
  assert.equal(r.homeOf({ ...said, project: '..' }, root), null);
});

test('a copy is due when the work has changed and been left alone, or has changed for half a minute', () => {
  const a = {}, b = {}, c = {};
  const look = (values, kept, seen, waited) => Recover.due({ values, kept, seen, since: 0, at: waited });
  assert.equal(look([a], null, null, 0), false, 'just changed');
  assert.equal(look([a], null, [a], 5000), true, 'left alone');
  assert.equal(look([b], [a], [c], 10000), false, 'still at work');
  assert.equal(look([b], [a], [c], Recover.MOST), true);
  assert.equal(look([a], [a], [a], Recover.MOST), false, 'the copy has it');
  assert.equal(look([a, b], [a], [a, b], 0), true, 'one more value is another work');
});

test('when a copy was made is said with the day when it was not today', () => {
  const today = new Date(2026, 11, 13, 18, 0);
  assert.equal(Recover.when(new Date(2026, 11, 13, 9, 5).getTime(), today), '09:05');
  assert.equal(Recover.when(new Date(2026, 11, 12, 23, 59).getTime(), today), '12 December, 23:59');
  assert.match(Recover.openedText({ saved: Date.now(), project: 'Ada' }), /It is not saved: Save project puts it in Ada$/);
  assert.match(Recover.openedText({ saved: Date.now(), project: null }), /Save project asks where$/);
});

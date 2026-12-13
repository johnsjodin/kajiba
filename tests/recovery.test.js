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

test('one that cannot be read is said to be there, and can only be thrown away', async (t) => {
  const { dir, binned, kajiba } = setUp(t);
  const one = kajiba(100);
  keep(one, 1, 'Ada');
  const [id] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, id, 'image', 'project.json'), '{"saved":');
  const two = kajiba(200);
  assert.deepEqual(two.list().map((c) => [c.id, c.editor, c.broken]), [[id, 'bloom', true]]);
  assert.throws(() => two.take(1, id), /cannot be read/);
  await two.discard(id);
  assert.deepEqual([binned, two.list()], [[id], []]);
});

test('a copy that one Kajiba has opened is not offered by another', (t) => {
  const { kajiba } = setUp(t);
  const at = { now: () => 5000, booted: 4000 };
  keep(kajiba(100, [100], at), 1, 'Ada');
  const two = kajiba(200, [200], { ...at, now: () => 6000 }), three = kajiba(300, [200, 300], at);
  const [{ id }] = two.list();
  const said = two.take(1, id);
  assert.deepEqual([said.saved, said.editor, three.list()], [5000, 'bloom', []]);
  assert.throws(() => three.discard(id), /not there any more/);
  two.leave(1); // it could not be opened: offered again
  assert.equal(two.list()[0].label, 'Ada');
});

test('a page that is let go writes no more of a copy it was in the middle of, until it turns out to stay', (t) => {
  const { dir, kajiba } = setUp(t);
  const r = kajiba(100);
  r.write(1, 'bloom', 'layers/a.png', bytes('a')); // the first copy, on its way
  r.drop(1, true);
  assert.throws(() => r.write(1, 'bloom', 'layers/b.png', bytes('b')), /let its work go/);
  assert.throws(() => keep(r, 1, 'Ada'), /let its work go/);
  assert.deepEqual(fs.readdirSync(dir), []);
  r.leave(1);
  keep(r, 1, 'Ada');
  assert.equal(fs.readdirSync(dir).length, 1);
  r.drop(1); // saved, and the page goes on: the next work has a copy of its own
  keep(r, 1, 'Ada');
  assert.equal(fs.readdirSync(dir).length, 1);
});

// shared/recover.js in a page of its own: what the editor says, and the main process's answers.
async function page() {
  const at = { saved: false, busy: false, work: ['one'], said: [], calls: [], fail: null, hold: null, time: 1 };
  const call = (name) => async (...args) => {
    at.calls.push([name, ...args].join(' '));
    if (at.fail) throw new Error(at.fail);
  };
  const vm = require('vm'), ticks = [];
  const sandbox = { Date: { now: () => at.time }, setInterval: (fn) => ticks.push(fn), kajiba: { recovery: { drop: call('drop'), back: call('back') } } };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/recover.js'), 'utf8'), sandbox);
  const write = call('write');
  at.copies = sandbox.KajibaRecover.attach({
    unsaved: () => !at.saved, busy: () => at.busy, now: () => at.work, say: (text) => at.said.push(text),
    write: async (fresh) => { await at.hold; await write(fresh); return at.answer; },
  });
  const settle = () => new Promise((done) => setImmediate(done));
  at.tick = async () => { at.time += Recover.TICK; ticks[0](); await settle(); };
  at.settle = settle;
  at.took = () => at.calls.splice(0);
  return at;
}

test('the copy of a page: when the work is still, not while it is busy, again only when it has changed, and gone once saved', async () => {
  const p = await page();
  await p.tick();
  assert.deepEqual(p.took(), [], 'just seen');
  p.busy = true;
  await p.tick();
  p.busy = false;
  assert.deepEqual(p.took(), []);
  await p.tick();
  assert.deepEqual(p.took(), ['write true']);
  await p.tick();
  p.work = ['two'];
  await p.tick();
  assert.deepEqual(p.took(), []);
  p.answer = false; // the work went on under it
  await p.tick();
  p.answer = undefined;
  await p.tick();
  await p.tick();
  assert.deepEqual(p.took(), ['write false', 'write false']);
  // Saved: the copy goes, and one that cannot be removed is tried again.
  p.saved = true;
  p.fail = 'EBUSY';
  await p.tick();
  p.fail = null;
  await p.tick();
  await p.tick();
  assert.deepEqual(p.took(), ['drop', 'drop']);
  // Work again: a copy with every file.
  p.saved = false;
  await p.tick();
  await p.tick();
  assert.deepEqual(p.took(), ['write true']);
  p.saved = true;
  await p.copies.end();
  p.saved = false;
  await p.tick();
  await p.tick();
  assert.deepEqual(p.took(), ['drop true false'], 'none after the page is left');
});

test('a copy that cannot be kept is said once, leaves no files, and the same work is not tried again for half a minute', async () => {
  const p = await page();
  p.fail = 'the disk is full';
  for (let i = 0; i < 7; i++) await p.tick();
  assert.deepEqual(p.took(), ['write true', 'drop']);
  await p.tick();
  assert.deepEqual(p.took(), ['write true', 'drop']);
  p.work = ['two'];
  await p.tick();
  await p.tick();
  assert.deepEqual([p.took(), p.said], [['write true', 'drop'], ['No copy of the unsaved work could be kept, in case of a crash: the disk is full']]);
});

test('a page that goes away saved, in the middle of a copy: nothing is said, and one that stays after all keeps copies again', async () => {
  const p = await page();
  let go;
  p.hold = new Promise((done) => { go = done; });
  await p.tick();
  await p.tick(); // the copy is on its way
  p.saved = true;
  p.copies.gone();
  p.saved = false;
  p.hold = null;
  go();
  await p.settle();
  assert.deepEqual([p.took(), p.said], [['drop true false', 'write true'], []]);
  await p.tick();
  assert.deepEqual(p.took(), ['back', 'write true']);
});

test('leaving does not wait for a copy on its way', async () => {
  const p = await page();
  p.hold = new Promise(() => {}); // it never comes through
  await p.tick();
  await p.tick();
  await p.copies.end();
  assert.deepEqual(p.took(), ['drop true true']);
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

test('one opened after a crash and left unsaved goes to the Recycle Bin, and one saved does not', async (t) => {
  const { dir, binned, kajiba } = setUp(t);
  keep(kajiba(100), 1, 'Ada');
  const two = kajiba(200), [{ id }] = two.list();
  two.take(1, id);
  await two.drop(1, true, true);
  assert.deepEqual([binned, fs.readdirSync(dir)], [[id], []]);
  keep(two, 2, 'new work'); // not from a crash: Don't save is the answer
  await two.drop(2, true, true);
  keep(kajiba(100), 1, 'Ada');
  two.take(3, two.list()[0].id);
  await two.drop(3);
  assert.deepEqual([binned, fs.readdirSync(dir)], [[id], []]);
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
  assert.equal(Recover.when(new Date(2026, 11, 12, 23, 59).getTime(), today), '12 Dec 2026, 23:59');
  assert.match(Recover.openedText({ saved: Date.now(), project: 'Ada' }), /It is not saved: Save project puts it in Ada$/);
  assert.match(Recover.openedText({ saved: Date.now(), project: null }), /Save project asks where$/);
  assert.match(Recover.openedText({ saved: Date.now(), project: null, was: 'Ada' }), /asks where, because Ada has been saved later or is gone$/);
});

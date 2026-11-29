'use strict';
// Wave's presets on disk (main/presets.js): saved whole or not at all, never gone, and never anywhere else.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Presets = require('../main/presets.js');

function setUp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-presets-')), dir = path.join(root, 'presets'), bin = path.join(root, 'bin');
  const { renameSync, copyFileSync, statSync, writeFileSync } = fs;
  t.after(() => {
    Object.assign(fs, { renameSync, copyFileSync, statSync, writeFileSync });
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(bin);
  const thrown = [];
  const trash = async (folder) => {
    thrown.push(path.basename(folder));
    renameSync(folder, path.join(bin, thrown.length + ''));
  };
  // The whole of a save, as the page does it.
  const save = async (kind, name, data, sounds = [], { replaces = false, bin: put = trash } = {}) => {
    const job = Presets.begin(dir, kind, name, replaces);
    try {
      for (const one of sounds) job.addSound(one);
    } catch (err) {
      job.cancel();
      throw err;
    }
    await job.finish(data, put);
  };
  const inside = (kind) => fs.readdirSync(path.join(dir, kind));
  return { root, dir, bin, thrown, trash, save, inside };
}
const bytes = (...list) => Uint8Array.from(list);
const textOf = (dir, kind, name) => JSON.parse(Presets.read(dir, kind, name).text);

test('a preset and its sounds are saved and read back, and they are listed by kind, in order', async (t) => {
  const { dir, save, inside } = setUp(t);
  assert.deepEqual(Presets.list(dir, 'synth'), [], 'there is no folder yet');
  await save('sampler', 'Old tape strings', { kind: 'sampler' }, [bytes(1, 2), bytes(3)]);
  for (const name of ['pad 10', 'Pad 2', 'bass']) await save('synth', name, { name });
  assert.deepEqual([Presets.list(dir, 'synth'), Presets.list(dir, 'sampler'), Presets.list(dir, 'drums')], [['bass', 'Pad 2', 'pad 10'], ['Old tape strings'], []]);
  assert.deepEqual([textOf(dir, 'sampler', 'Old tape strings'), Presets.read(dir, 'sampler', 'Old tape strings').sounds], [{ kind: 'sampler' }, 2]);
  assert.equal(typeof Presets.read(dir, 'synth', 'bass').text, 'string', 'the page reads it: an object with very many parts takes it half a minute to be given');
  assert.deepEqual([...Presets.sound(dir, 'sampler', 'Old tape strings', 2)], [3]);
  assert.throws(() => Presets.sound(dir, 'sampler', 'Old tape strings', 3), /missing/);
  assert.throws(() => Presets.read(dir, 'synth', 'Old tape strings'), /no preset called/);
  assert.deepEqual(inside('sampler'), ['Old tape strings'], 'nothing half-made is left beside it');
});

test('one that is replaced or removed is thrown away whole under its own name, and can be found again', async (t) => {
  const { dir, bin, thrown, trash, save, inside } = setUp(t);
  await save('sampler', 'Choir', { n: 1 }, [bytes(1), bytes(2)]);
  await save('sampler', 'choir', { n: 2 }, [bytes(9)], { replaces: true });
  assert.deepEqual([inside('sampler'), thrown, fs.readdirSync(path.join(bin, '1'))], [['choir'], ['choir'], ['preset.json', 'sound-1.wav', 'sound-2.wav']]);
  assert.deepEqual([textOf(dir, 'sampler', 'choir'), Presets.read(dir, 'sampler', 'choir').sounds], [{ n: 2 }, 1], 'none of the old sounds are left');
  await Presets.remove(dir, 'sampler', 'choir', trash);
  assert.deepEqual([Presets.list(dir, 'sampler'), thrown.length], [[], 2]);
  await assert.rejects(Presets.remove(dir, 'sampler', 'choir', trash), /no preset called/);
  assert.deepEqual(inside('sampler'), []);
});

test('nothing is replaced that the page does not know about, also when it came while it was being saved', async (t) => {
  const { dir, thrown, trash, save, inside } = setUp(t);
  await save('synth', 'Lead', { n: 1 });
  assert.throws(() => Presets.begin(dir, 'synth', 'Lead'), /already a preset called Lead/);
  for (const replaces of [1, 'yes', {}, null]) assert.throws(() => Presets.begin(dir, 'synth', 'Lead', replaces), /already/);
  const late = Presets.begin(dir, 'synth', 'Bass');
  await save('synth', 'Bass', { n: 2 });
  await assert.rejects(late.finish({ n: 3 }, trash), /already a preset called Bass/);
  assert.deepEqual([textOf(dir, 'synth', 'Lead'), textOf(dir, 'synth', 'Bass'), thrown, inside('synth').sort()], [{ n: 1 }, { n: 2 }, [], ['Bass', 'Lead']]);
  // A folder with someone's own files is never thrown away, whatever the page says.
  fs.mkdirSync(path.join(dir, 'synth', 'My samples'));
  fs.writeFileSync(path.join(dir, 'synth', 'My samples', 'kick.wav'), 'kick');
  for (const replaces of [false, true]) assert.throws(() => Presets.begin(dir, 'synth', 'My samples', replaces), /not a preset. It has been left as it is/);
  await assert.rejects(Presets.remove(dir, 'synth', 'My samples', trash), /no preset called/);
  assert.deepEqual([fs.readFileSync(path.join(dir, 'synth', 'My samples', 'kick.wav'), 'utf8'), thrown], ['kick', []]);
  // Two at once: each is whole, and nothing is lost.
  await Promise.all([3, 4].map((n) => save('synth', 'Lead', { n }, [bytes(n)], { replaces: true })));
  const { n } = textOf(dir, 'synth', 'Lead');
  assert.deepEqual([[...Presets.sound(dir, 'synth', 'Lead', 1)], thrown, inside('synth').sort()], [[n], ['Lead', 'Lead'], ['Bass', 'Lead', 'My samples']]);
});

const locked = () => { throw Object.assign(new Error('EPERM: something has it open'), { code: 'EPERM' }); };

test('when the new folder cannot be given its name, its files are put there one by one', async (t) => {
  const { dir, thrown, save, inside } = setUp(t), { renameSync } = fs;
  let tries = 0;
  await save('sampler', 'Choir', { n: 1 }, [bytes(1), bytes(2)]);
  fs.renameSync = (from, to) => (path.basename(to) === 'Choir' ? (tries++, locked()) : renameSync(from, to));
  await save('sampler', 'Choir', { n: 2 }, [bytes(7)], { replaces: true });
  assert.ok(tries > 2, 'it is tried again first');
  assert.deepEqual([textOf(dir, 'sampler', 'Choir'), [...Presets.sound(dir, 'sampler', 'Choir', 1)], inside('sampler'), thrown], [{ n: 2 }, [7], ['Choir'], ['Choir']]);
  // Only for a moment: then there is no need to.
  tries = 0;
  fs.renameSync = (from, to) => (path.basename(to) === 'Choir' && tries++ < 1 ? locked() : renameSync(from, to));
  fs.copyFileSync = locked;
  await save('sampler', 'Choir', { n: 3 }, [bytes(8)], { replaces: true });
  assert.deepEqual([textOf(dir, 'sampler', 'Choir'), inside('sampler')], [{ n: 3 }, ['Choir']]);
});

test('the preset is never gone: it is in the list under another name when nothing else can be done', async (t) => {
  const { dir, thrown, trash, save, inside } = setUp(t), { renameSync, copyFileSync } = fs;
  await save('sampler', 'Choir', { n: 1 }, [bytes(1)]);
  fs.renameSync = (from, to) => (path.basename(to) === 'Choir' ? locked() : renameSync(from, to));
  fs.copyFileSync = (from, to, ...rest) => (to.endsWith('preset.json') ? locked() : copyFileSync(from, to, ...rest));
  await assert.rejects(save('sampler', 'Choir', { n: 2 }, [bytes(5)], { replaces: true }), /EPERM.*It is saved as Choir \(new\), and the old one is in the Recycle Bin/);
  assert.deepEqual([Presets.list(dir, 'sampler'), textOf(dir, 'sampler', 'Choir (new)'), [...Presets.sound(dir, 'sampler', 'Choir (new)', 1)], inside('sampler'), thrown], [['Choir (new)'], { n: 2 }, [5], ['Choir (new)'], ['Choir']]);
  // The app ends right after the old one has gone: the same.
  Object.assign(fs, { renameSync, copyFileSync });
  await save('sampler', 'Bells', { n: 1 });
  const job = Presets.begin(dir, 'sampler', 'Bells', true);
  let listed = null;
  await job.finish({ n: 2 }, async (folder) => {
    await trash(folder);
    listed = Presets.list(dir, 'sampler');
  });
  assert.deepEqual([listed, Presets.list(dir, 'sampler')], [['Bells (new)', 'Choir (new)'], ['Bells', 'Choir (new)']]);
  // A new name has no old one to say anything about, and nothing is left of it.
  fs.renameSync = locked;
  fs.copyFileSync = locked;
  await assert.rejects(save('sampler', 'New', { n: 1 }), (err) => /EPERM/.test(err.message) && !/Recycle|saved as/.test(err.message));
  assert.deepEqual(Presets.list(dir, 'sampler'), ['Bells', 'Choir (new)']);
  assert.equal(inside('sampler').length, 2);
});

test('when something is wrong before that, the old one is as it was, and nothing is left of the new one', async (t) => {
  const { dir, trash, save, inside } = setUp(t);
  await save('synth', 'Pad', { n: 1 });
  const again = (data, sounds, bin = trash) => save('synth', 'Pad', data, sounds, { replaces: true, bin });
  await assert.rejects(again({ n: 2 }, [], async () => { throw new Error('the bin is full'); }), /the bin is full/);
  await assert.rejects(again({ n: 2 }, ['text']), /not sounds/);
  await assert.rejects(again({ n: 2 }, Array.from({ length: Presets.MAX_SOUNDS + 1 }, () => bytes(1))), /not sounds/);
  await assert.rejects(again({ text: 'x'.repeat(Presets.MAX_FILE) }, []), /too large/);
  for (const bad of [undefined, null, 5, 'text', [], () => {}]) await assert.rejects(again(bad, []), /not a preset/, String(bad));
  assert.deepEqual([textOf(dir, 'synth', 'Pad'), inside('synth')], [{ n: 1 }, ['Pad']]);
  // One that has been given up, or is done, takes nothing more.
  const job = Presets.begin(dir, 'synth', 'Pad', true);
  job.addSound(bytes(1));
  job.cancel();
  assert.throws(() => job.addSound(bytes(2)), /not being saved any more/);
  await assert.rejects(job.finish({}, trash), /not being saved any more/);
  assert.deepEqual([textOf(dir, 'synth', 'Pad'), inside('synth')], [{ n: 1 }, ['Pad']]);
  const done = Presets.begin(dir, 'synth', 'Other');
  await done.finish({ n: 5 }, trash);
  done.cancel();
  await assert.rejects(done.finish({ n: 6 }, trash), /not being saved any more/);
  assert.deepEqual(textOf(dir, 'synth', 'Other'), { n: 5 });
});

test('what was being saved when the app was closed is taken away a day later, and nothing else is', async (t) => {
  const { dir, save, inside } = setUp(t);
  await save('synth', 'Pad', {});
  Presets.begin(dir, 'synth', 'Lost').addSound(bytes(1));
  Presets.begin(dir, 'synth', 'Now').addSound(bytes(1));
  const [old, now] = inside('synth').filter((name) => name.startsWith('.'));
  for (const name of ['.mine', 'Kept']) fs.mkdirSync(path.join(dir, 'synth', name));
  const before = new Date(Date.now() - 25 * 3600 * 1000);
  for (const name of [old, '.mine', 'Kept', 'Pad']) fs.utimesSync(path.join(dir, 'synth', name), before, before);
  await save('synth', 'Another', {});
  assert.deepEqual(inside('synth').sort(), ['.mine', now, 'Another', 'Kept', 'Pad'].sort());
});

test('the limits are the same when one is saved and when it is opened', async (t) => {
  const { dir, save } = setUp(t), { statSync } = fs;
  const text = (length) => ({ t: 'x'.repeat(length - JSON.stringify({ t: '' }, null, 1).length - 1) });
  await save('synth', 'Largest', text(Presets.MAX_FILE));
  assert.equal(Presets.read(dir, 'synth', 'Largest').text.length, Presets.MAX_FILE);
  await assert.rejects(save('synth', 'Larger', text(Presets.MAX_FILE + 1)), /too large/);
  fs.appendFileSync(path.join(dir, 'synth', 'Largest', 'preset.json'), ' ');
  assert.throws(() => Presets.read(dir, 'synth', 'Largest'), /too large/);
  // How many sounds, and how large they are together.
  await save('synth', 'Many', {}, Array.from({ length: Presets.MAX_SOUNDS }, () => bytes(1)));
  for (let n = 1; n <= 5; n++) fs.writeFileSync(path.join(dir, 'synth', 'Many', Presets.soundFile(Presets.MAX_SOUNDS + n)), 'x');
  assert.equal(Presets.read(dir, 'synth', 'Many').sounds, Presets.MAX_SOUNDS);
  let each = Presets.MAX_BYTES / Presets.MAX_SOUNDS;
  fs.statSync = (file, ...rest) => (String(file).endsWith('.wav') ? { size: each } : statSync(file, ...rest));
  assert.equal(Presets.read(dir, 'synth', 'Many').sounds, Presets.MAX_SOUNDS);
  each++;
  assert.throws(() => Presets.read(dir, 'synth', 'Many'), /too large/);
  each = Presets.MAX_BYTES + 1;
  assert.throws(() => Presets.sound(dir, 'synth', 'Many', 1), /too large/);
  fs.statSync = statSync;
  // Bytes that say how large they are, so that a gigabyte need not be made.
  class Large extends Uint8Array { get byteLength() { return Presets.MAX_BYTES / 2; } }
  const job = Presets.begin(dir, 'synth', 'Huge');
  fs.writeFileSync = () => {};
  job.addSound(new Large(1));
  job.addSound(new Large(1));
  assert.throws(() => job.addSound(bytes(1)), /too large to be saved/);
  job.cancel();
});

test('no kind or name leads anywhere else, and only names that can be used are listed', async (t) => {
  const { root, dir, trash, save } = setUp(t);
  fs.writeFileSync(path.join(root, 'preset.json'), '{"secret":true}');
  const long = 'x'.repeat(Presets.MAX_NAME);
  for (const name of ['', '.', '..', '../..', '..\\..', 'a/b', 'C:\\x', 'con', 'dot.', '.hidden', 'PROJEC~1', ' x', 'x?', long + 'x', null, 7, undefined, {}, ['x']]) {
    assert.throws(() => Presets.read(dir, 'synth', name), /not a name a preset can have/, String(name));
    assert.throws(() => Presets.sound(dir, 'synth', name, 1), /not a name/);
    assert.throws(() => Presets.begin(dir, 'synth', name), /not a name/);
    await assert.rejects(Presets.remove(dir, 'synth', name, trash), /not a name/);
  }
  for (const kind of ['', '..', 'other', 'constructor', null, undefined, ['synth']]) {
    assert.throws(() => Presets.list(dir, kind), /No presets of the kind/, String(kind));
    assert.throws(() => Presets.begin(dir, kind, 'x'), /No presets of the kind/);
  }
  for (const n of [0, -1, 1.5, '1', '../../x', NaN, null, Presets.MAX_SOUNDS + 1]) assert.throws(() => Presets.sound(dir, 'synth', 'x', n), /No such sound/, String(n));
  await save('synth', long, { n: 1 });
  await save('synth', long, { n: 2 }, [], { replaces: true });
  for (const name of ['Take~1', long + 'x', '.x']) {
    fs.mkdirSync(path.join(dir, 'synth', name));
    fs.writeFileSync(path.join(dir, 'synth', name, 'preset.json'), '{}');
  }
  assert.deepEqual([Presets.list(dir, 'synth'), textOf(dir, 'synth', long)], [[long], { n: 2 }]);
});

test('a link inside the folder is not followed', async (t) => {
  const { root, dir, trash } = setUp(t);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'preset.json'), '{}');
  fs.mkdirSync(path.join(dir, 'synth'), { recursive: true });
  fs.symlinkSync(outside, path.join(dir, 'synth', 'Linked'), 'junction');
  fs.symlinkSync(outside, path.join(dir, 'drums'), 'junction');
  assert.deepEqual(Presets.list(dir, 'synth'), []);
  assert.throws(() => Presets.read(dir, 'synth', 'Linked'), /link to somewhere else/);
  for (const replaces of [false, true]) assert.throws(() => Presets.begin(dir, 'synth', 'Linked', replaces), /link to somewhere else/);
  await assert.rejects(Presets.remove(dir, 'synth', 'Linked', trash), /link to somewhere else/);
  assert.throws(() => Presets.list(dir, 'drums'), /link to somewhere else/);
  assert.throws(() => Presets.begin(dir, 'drums', 'x'), /link to somewhere else/);
  assert.deepEqual(fs.readdirSync(outside), ['preset.json']);
});

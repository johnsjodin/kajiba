'use strict';
// window.kajiba in the real app: what a page may read and write, and the
// project folders, with the main process's dialogs answered by the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs } = require('./helpers/app.js');

test('window.kajiba: files and projects through the main process', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-work-'));
  const projects = path.join(work, 'projects');
  const forge = path.join(work, 'forge');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'ada.png'), Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  fs.writeFileSync(path.join(forge, 'clip.mp4'), 'a clip');
  fs.writeFileSync(path.join(work, 'secret.txt'), 'not for pages');
  const { app, page, errors, close, home } = await launch();
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  const k = (fn, ...args) => page.evaluate(fn, ...args);

  await t.test('only Kajiba gets window.kajiba, and no Node', async () => {
    assert.equal(await k(() => typeof window.kajiba.files.open + typeof window.kajiba.projects.save), 'functionfunction');
    assert.equal(await k(() => typeof window.require + typeof window.process + typeof window.kajiba.ipc), 'undefinedundefinedundefined');
  });

  await t.test('a file is readable once the user picked it, and not before', async () => {
    const file = path.join(forge, 'ada.png');
    await assert.rejects(k((p) => window.kajiba.files.read(p), file), /may not read/);
    await answerDialogs(app, { paths: [file] });
    const opened = await k(async () => {
      const [f] = await window.kajiba.files.open({ title: 'Open' });
      return { name: f.name, path: f.path, bytes: Array.from(f.data) };
    });
    assert.deepEqual(opened, { name: 'ada.png', path: file, bytes: [137, 80, 78, 71, 1, 2, 3] });
    assert.deepEqual(Array.from(await k((p) => window.kajiba.files.read(p).then((d) => Array.from(d)), file)), [137, 80, 78, 71, 1, 2, 3]);
    await assert.rejects(k((p) => window.kajiba.files.read(p), path.join(work, 'secret.txt')), /may not read/);
    assert.deepEqual(await k(() => window.kajiba.files.recent()), [file]);
    await answerDialogs(app, {});
    assert.deepEqual(await k(() => window.kajiba.files.open({})), [], 'a cancelled dialog gives nothing');
  });

  await t.test('a large file is read in parts once the user picked it, and is not among the recent ones', async () => {
    const file = path.join(work, 'large.sf2');
    fs.writeFileSync(file, Buffer.from([1, 2, 3, 4, 5]));
    await assert.rejects(k((p) => window.kajiba.files.part(p, 0, 2), file), /may not read/);
    await answerDialogs(app, { paths: [file] });
    assert.deepEqual(await k(() => window.kajiba.files.open({ inParts: true })), [{ path: file, name: 'large.sf2', size: 5 }]);
    assert.deepEqual(await k((p) => window.kajiba.files.part(p, 1, 3).then((d) => Array.from(d)), file), [2, 3, 4]);
    await assert.rejects(k((p) => window.kajiba.files.part(p, 0, 1e9), file), /There is no such part/);
    assert.ok(!(await k(() => window.kajiba.files.recent())).includes(file));
    await answerDialogs(app, {});
  });

  await t.test('new files go only where the user said, and never over a file', async () => {
    const out = path.join(work, 'out');
    fs.mkdirSync(out);
    await assert.rejects(k((d) => window.kajiba.files.writeNew(d, 'a.png', new Uint8Array([1])), out), /may not write/);
    await answerDialogs(app, { paths: [out] });
    assert.equal(await k(() => window.kajiba.files.chooseFolder({})), out);
    assert.equal(await k((d) => window.kajiba.files.writeNew(d, 'a.png', new Uint8Array([1])), out), 'a.png');
    assert.equal(await k((d) => window.kajiba.files.writeNew(d, 'a.png', new Uint8Array([2])), out), 'a-2.png');
    await assert.rejects(k((d) => window.kajiba.files.writeNew(d, '..\\evil.png', new Uint8Array([3])), out), /Error: "\.\.\\evil\.png" is not a name a file can have$/);
    const frames = await k((d) => window.kajiba.files.numberedFolder(d, 'ada_laughing'), out);
    assert.equal(frames, path.join(out, 'ada_laughing_1'));
    assert.deepEqual(fs.readdirSync(out).sort(), ['a-2.png', 'a.png', 'ada_laughing_1']);
  });

  await t.test('Save as writes where the dialog says', async () => {
    const target = path.join(work, 'saved.png');
    await answerDialogs(app, { file: target });
    assert.equal(await k(() => window.kajiba.files.saveAs({ suggestedName: 'x.png', data: new Uint8Array([9, 9]) })), target);
    assert.deepEqual(Array.from(fs.readFileSync(target)), [9, 9]);
    await answerDialogs(app, {});
    assert.equal(await k(() => window.kajiba.files.saveAs({ suggestedName: 'x.png', data: new Uint8Array([1]) })), null);
  });

  await t.test('projects: the folder, a new project, its files and its project file', async () => {
    // Kajiba's own projects folder until another is chosen (docs/first-run.md); a chosen one counts at once.
    assert.equal(await k(() => window.kajiba.projects.root()), path.join(home, 'projects'));
    await answerDialogs(app, { paths: [projects] });
    assert.equal((await k(() => window.kajiba.settings.chooseFolder('projectsRoot'))).folders.projectsRoot.inUse, projects);
    assert.equal(await k(() => window.kajiba.projects.root()), projects);
    assert.equal(await k(() => window.kajiba.projects.create('Ada skrattar')), 'Ada skrattar');
    const video = await k(() => window.kajiba.projects.folder('Ada skrattar', 'cut'));
    assert.equal(video, path.join(projects, 'Ada skrattar', 'video'));

    // A source the page may not read cannot be copied in; one the user dropped can.
    const clip = path.join(forge, 'clip.mp4');
    await assert.rejects(k((p) => window.kajiba.projects.copyIn('Ada skrattar', 'cut', p, []), clip), /may not read/);
    await assert.rejects(k((p) => window.kajiba.projects.copyIn('Ada skrattar', 'cut', p, []), path.join(work, 'secret.txt')), /may not read/);
    await answerDialogs(app, { paths: [clip] });
    await k(() => window.kajiba.files.open({}));
    const copied = await k((p) => window.kajiba.projects.copyIn('Ada skrattar', 'cut', p, []), clip);
    assert.deepEqual([copied.name, copied.copied, copied.size], ['clip.mp4', true, 6]);
    const again = await k(({ p, known }) => window.kajiba.projects.copyIn('Ada skrattar', 'cut', p, known), { p: clip, known: [copied] });
    assert.equal(again.copied, false);

    await k((c) => window.kajiba.projects.save('Ada skrattar', 'cut', { app: 'cut', files: [c] }), copied);
    // A project file with very many parts does not freeze the page (it took 23 seconds as an object).
    const audio = path.join(projects, 'Ada skrattar', 'audio');
    fs.mkdirSync(audio, { recursive: true });
    fs.writeFileSync(path.join(audio, 'project.json'), '{"junk":[' + '[],'.repeat(1390000) + '[]]}');
    const [parts, ms] = await k(async () => {
      const start = performance.now(), { junk } = window.Session.parsed(await window.kajiba.projects.load('Ada skrattar', 'wave'), 'Ada skrattar');
      return [junk.length, performance.now() - start];
    });
    assert.equal(parts, 1390001);
    assert.ok(ms < 4000, Math.round(ms) + ' ms');
    fs.rmSync(audio, { recursive: true });
    assert.deepEqual(JSON.parse(await k(() => window.kajiba.projects.load('Ada skrattar', 'cut'))), { app: 'cut', files: [copied] });
    assert.deepEqual(await k((c) => window.kajiba.projects.check('Ada skrattar', 'cut', [c, { name: '..\\x', size: 1, sha256: 'x' }]), copied),
      [{ name: 'clip.mp4', ok: true, missing: false }, { name: '..\\x', ok: false, missing: true }]);
    fs.writeFileSync(path.join(video, 'clip.mp4'), 'a clop');
    assert.deepEqual(await k((c) => window.kajiba.projects.check('Ada skrattar', 'cut', [c]), copied), [{ name: 'clip.mp4', ok: false, missing: false }], 'changed, not missing');

    // A project's own file gives back its fingerprint; many files get a numbered folder of their own.
    const own = await k(() => window.kajiba.projects.writeFile('Ada skrattar', 'wave', 'a-project.wav', new Uint8Array([1, 2, 3])));
    assert.deepEqual(own, { name: 'a-project.wav', size: 3, sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81' });
    // A file one folder down (Bloom's layers) is checked too.
    const layer = await k(() => window.kajiba.projects.writeFile('Ada skrattar', 'bloom', 'layers/eyes.png', new Uint8Array([7])));
    assert.deepEqual(await k((l) => window.kajiba.projects.check('Ada skrattar', 'bloom', [l, { ...l, name: 'layers/gone.png' }]), layer),
      [{ name: 'layers/eyes.png', ok: true, missing: false }, { name: 'layers/gone.png', ok: false, missing: true }]);
    const pieces = await k(() => window.kajiba.projects.exportFolder('Ada skrattar', 'wave', 'laugh', 'pieces'));
    assert.equal(pieces, path.join(projects, 'Ada skrattar', 'audio', 'pieces', 'laugh_1'));
    await assert.rejects(k(() => window.kajiba.projects.exportFolder('Ada skrattar', 'wave', 'laugh', '../x')), /not a folder a project can hold/);
    const listed = await k(() => window.kajiba.projects.list());
    assert.deepEqual(listed.map((p) => [p.name, p.editors]), [['Ada skrattar', ['cut']]]);
    // Files inside the projects folder may be read without a dialog.
    assert.equal((await k((p) => window.kajiba.files.read(p).then((d) => d.length), path.join(video, 'project.json'))) > 10, true);
  });

  await t.test('FFmpeg through the bridge, only on files the page may read', async () => {
    if (!(await k(() => window.kajiba.media.available()))) return; // FFmpeg is not installed here
    const clip = path.join(__dirname, '..', 'editors', 'cut', 'tests', 'fixtures', 'testsrc-12f-16fps.mp4');
    await assert.rejects(k((p) => window.kajiba.media.probe(p), clip), /may not read/);
    await answerDialogs(app, { paths: [clip] });
    await k(() => window.kajiba.files.open({}));
    const info = await k((p) => window.kajiba.media.probe(p), clip);
    assert.deepEqual([info.frames, info.fps], [12, 16]);
    const mp4 = await k((p) => window.kajiba.media.toMp4(p).then((b) => [b.length > 1000, String.fromCharCode(...b.slice(4, 8))]), clip);
    assert.deepEqual(mp4, [true, 'ftyp']);
    const ogv = await k(async () => {
      const t = window.kajiba.media.theora;
      const id = await t.start({ width: 16, height: 8, fps: 8 });
      for (let i = 0; i < 4; i++) await t.frame(id, new Uint8Array(16 * 8 * 4).fill(40 * i));
      const bytes = await t.finish(id);
      return String.fromCharCode(...bytes.slice(0, 4));
    });
    assert.equal(ogv, 'OggS');
    await assert.rejects(k(() => window.kajiba.media.theora.frame(999, new Uint8Array(4))), /No Theora export/);
  });

  await t.test('the projects folder is remembered', async () => {
    const settings = JSON.parse(fs.readFileSync(path.join(await app.evaluate(({ app: a }) => a.getPath('userData')), 'settings.json'), 'utf8'));
    assert.equal(settings.projectsRoot, projects);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

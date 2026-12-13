'use strict';
// The copy of unsaved work in the real app (docs/recovery.md): Kajiba is ended without being closed, as by a blue screen or Task
// Manager, and started again on the same settings folder; the start page offers the work, and each editor opens it as it was. And
// the ways out that leave nothing behind: Save, Don't save, thrown away.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { launch, answerDialogs } = require('./helpers/app.js');

const CLIP = path.join(__dirname, '..', 'editors', 'cut', 'tests', 'fixtures', 'testsrc-12f-16fps.mp4');

function setUp(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-recover-'));
  const userData = path.join(work, 'user'), projects = path.join(work, 'projects');
  fs.mkdirSync(userData);
  fs.mkdirSync(path.join(projects, 'Ada'), { recursive: true });
  let running = null;
  t.after(async () => { if (running) await running.close(); fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const copies = () => (fs.existsSync(path.join(userData, 'recovery')) ? fs.readdirSync(path.join(userData, 'recovery')) : []);
  return {
    work, userData, projects, copies,
    // Where the copies' own files are, and what is in them.
    inCopy: (folder) => path.join(userData, 'recovery', copies()[0], folder),
    async start() {
      running = await launch({ userData, settings: { projectsRoot: projects } });
      await running.page.waitForSelector('#recover-row[data-looked]', { state: 'attached' });
      return running;
    },
    // Ends the app at once, every process of it: nothing in it gets to do anything more.
    async crash() {
      const gone = new Promise((done) => running.app.process().once('exit', done));
      spawnSync('taskkill', ['/pid', String(running.app.process().pid), '/T', '/F']);
      await gone;
      running = null;
    },
  };
}
const row = (page) => page.evaluate(() => {
  const r = document.getElementById('recover-row');
  return r.hidden ? null : { editor: r.dataset.editor, said: document.getElementById('recover-said').textContent };
});
const status = (page, re) => page.waitForFunction((source) => new RegExp(source).test(document.getElementById('status').textContent), re.source, { timeout: 30000 });

// A picture of two layers: green on the left half, and a red square in a layer of its own at half opacity.
async function paint(page) {
  await page.waitForFunction(() => window.ImageEditor);
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 60;
    c.height = 40;
    const g = c.getContext('2d');
    g.fillStyle = '#00ff00';
    g.fillRect(0, 0, 30, 40);
    await window.ImageEditor.openUrl(c.toDataURL(), 'ada.png');
    g.clearRect(0, 0, 60, 40);
    g.fillStyle = '#ff0000';
    g.fillRect(40, 10, 10, 10);
    await window.ImageEditor.addUrl(c.toDataURL(), 'eyes.png');
  });
}
const picture = (page) => page.evaluate(() => {
  const { state } = window.ImageEditor;
  const at = (id, x, y) => Array.from(state.pix.get(id).getContext('2d').getImageData(x, y, 1, 1).data);
  return {
    layers: state.doc.layers.map((l) => [l.name, at(l.id, 5, 5), at(l.id, 45, 15)]), size: [state.doc.width, state.doc.height], name: state.name,
    unsaved: window.ImageEditor.unsaved(), mode: document.body.dataset.mode, address: location.search,
  };
});

test('Bloom: the picture comes back after Kajiba is ended, the copy is kept by itself, and Save lets it go', async (t) => {
  const at = setUp(t);
  let { page } = await at.start();
  assert.equal(await row(page), null, 'nothing to offer');
  await page.goto('kajiba://app/editors/bloom/index.html?project=Ada');
  await paint(page);
  const before = await picture(page);
  // By itself, once the picture has been left alone: two looks, five seconds apart.
  await page.waitForTimeout(13000);
  assert.equal(at.copies().length, 1);
  await at.crash();

  let app = await at.start();
  page = app.page;
  const offered = await row(page);
  assert.equal(offered.editor, 'bloom');
  assert.match(offered.said, /^Bloom closed with unsaved work\. Copy from \d\d:\d\d: ada, in the project Ada\.$/);
  await page.click('#btn-recover-open');
  await page.waitForURL('**/editors/bloom/index.html');
  await status(page, /Opened the copy from \d\d:\d\d\. It is not saved: Save project puts it in Ada$/);
  const after = await picture(page);
  assert.deepEqual({ ...after, address: '' }, { ...before, mode: 'edit', unsaved: true, address: '' });
  assert.equal(await page.evaluate(() => window.KajibaProject.current()), 'Ada');

  // It is the page's copy from here on, changed with the picture and ended a second time: what was done since is there.
  await page.click('#btn-layer-add');
  await page.evaluate(() => window.ImageEditor.copies.soon());
  assert.equal(at.copies().length, 1, 'the same copy');
  assert.equal(fs.readdirSync(at.inCopy('image/layers')).length, 3);
  await at.crash();
  app = await at.start();
  page = app.page;
  await page.click('#btn-recover-open');
  await status(page, /Opened the copy/);
  assert.equal((await picture(page)).layers.length, 3);

  // Saved: the copy goes when the page is left, also at once, and nothing is offered.
  await page.keyboard.press('Control+s');
  await status(page, /^Saved the project Ada: 3 layers/);
  await page.click('#btn-home');
  await page.waitForURL('**/launcher/index.html');
  await page.waitForSelector('#recover-row[data-looked]', { state: 'attached' });
  assert.equal(await row(page), null);
  assert.deepEqual(at.copies(), []);
  assert.deepEqual(app.errors, []);
});

test('Bloom: undo to an earlier step after a copy keeps that step\'s pixels too; a page that stops leaves its copy; thrown away goes to the bin', async (t) => {
  const at = setUp(t);
  const { app, page, errors } = await at.start();
  await page.goto('kajiba://app/editors/bloom/index.html');
  await paint(page);
  const soon = () => page.evaluate(() => window.ImageEditor.copies.soon());
  await soon();
  // The layer filled with black and back: the first pixels' file went with the copy in between, and is written again.
  await page.evaluate(() => { document.getElementById('btn-invert').click(); });
  await soon();
  await page.evaluate(() => window.ImageEditor.undo());
  await soon();
  const said = JSON.parse(JSON.parse(fs.readFileSync(path.join(at.inCopy('image'), 'project.json'), 'utf8')).data);
  assert.deepEqual(said.layers.map((l) => l.file.name.slice(7)).sort(), fs.readdirSync(at.inCopy('image/layers')).sort());

  // An export is no reason to let it go while the page is open: the layers are nowhere else. Leaving is, and nothing is asked.
  await answerDialogs(app, { file: path.join(at.work, 'out.png') });
  await page.keyboard.press('Control+Shift+e');
  await status(page, /^Exported/);
  assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), false);
  await soon();
  assert.equal(at.copies().length, 1);
  await page.click('#btn-home');
  await page.waitForSelector('#recover-row[data-looked]', { state: 'attached' });
  assert.deepEqual([await row(page), at.copies()], [null, []]);

  // Don't save lets it go.
  await page.goto('kajiba://app/editors/bloom/index.html');
  await paint(page);
  await soon();
  await page.click('#btn-home');
  await page.click('#btn-leave-discard');
  await page.waitForSelector('#recover-row[data-looked]', { state: 'attached' });
  assert.deepEqual([await row(page), at.copies(), fs.existsSync(path.join(at.userData, 'recycled'))], [null, [], false]);

  // The page stops: Kajiba goes back to the start page, which offers the copy. (The box is answered.)
  await page.goto('kajiba://app/editors/bloom/index.html');
  await paint(page);
  await soon();
  await app.evaluate(({ dialog, BrowserWindow }) => {
    dialog.showMessageBox = async (win, box) => { globalThis.__box = box.detail; return { response: 0 }; };
    BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();
  });
  const look = () => app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    return /launcher/.test(webContents.getURL()) && !webContents.isLoading()
      ? webContents.executeJavaScript('document.getElementById("recover-row").dataset.looked === "" && document.getElementById("recover-said").textContent') : null;
  }).catch(() => null);
  let offered = null;
  for (let i = 0; i < 100 && !offered; i++) { offered = await look(); if (!offered) await new Promise((done) => setTimeout(done, 100)); }
  assert.match(offered, /^Bloom closed with unsaved work\. Copy from \d\d:\d\d: ada\.$/);
  assert.match(await app.evaluate(() => globalThis.__box), /offers the last copy/);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('document.getElementById("btn-recover-away").click()'));
  for (let i = 0; i < 50 && at.copies().length; i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(at.copies(), []);
  assert.equal(fs.readdirSync(path.join(at.userData, 'recycled')).length, 1);
  assert.deepEqual(errors, []);
});

test('Cut: the sequence comes back with its trims, from the videos where they are; one that is gone is said', async (t) => {
  const at = setUp(t);
  const one = path.join(at.work, 'one'), two = path.join(at.work, 'two');
  for (const dir of [one, two]) fs.mkdirSync(dir);
  // Two videos of the same name, from two folders.
  fs.copyFileSync(CLIP, path.join(one, 'walk.mp4'));
  fs.copyFileSync(path.join(path.dirname(CLIP), 'testsrc-7f-24fps.mp4'), path.join(two, 'walk.mp4'));
  let app = await at.start(), { page } = app;
  const open = async () => { await page.waitForFunction(() => window.VideoEditor); await page.evaluate(() => window.VideoEditor.ready); };
  await page.goto('kajiba://app/editors/cut/index.html');
  await open();
  for (const [i, dir] of [one, two].entries()) {
    await answerDialogs(app.app, { paths: [path.join(dir, 'walk.mp4')] });
    await page.keyboard.press('Control+o');
    await page.waitForFunction((n) => window.VideoEditor.state.clips.length === n && !window.VideoEditor.state.busy, i + 1);
  }
  const clips = () => page.evaluate(() => window.VideoEditor.state.clips.map((c) => [c.source.name, c.source.path, c.source.frames.length, c.first, c.last, c.reverse]));
  // A trim as the app makes one: a new list.
  await page.evaluate(() => { const { state } = window.VideoEditor; state.clips = state.clips.map((c, i) => (i ? c : { ...c, first: 2, last: 9, reverse: true })); });
  const before = await clips();
  // Exported: leaving would not ask, but the sequence is in no project, so there is a copy of it.
  await answerDialogs(app.app, { file: path.join(at.work, 'out.mp4') });
  await page.keyboard.press('Control+Shift+e');
  await status(page, /^Exported/);
  assert.equal(await page.evaluate(() => window.VideoEditor.unsaved()), false);
  await page.evaluate(() => window.VideoEditor.copies.soon());
  await at.crash();

  app = await at.start();
  page = app.page;
  assert.match((await row(page)).said, /: 2 clips of walk\.mp4 and 1 more\.$/);
  await page.click('#btn-recover-open');
  await open();
  assert.deepEqual(await clips(), before);
  assert.match(await page.textContent('#status'), /It is not saved: Save project asks where/);
  assert.equal(await page.evaluate(() => window.VideoEditor.unsaved()), true);
  await at.crash();

  fs.rmSync(path.join(one, 'walk.mp4'));
  app = await at.start();
  page = app.page;
  await page.click('#btn-recover-open');
  await open();
  assert.deepEqual((await clips()).map((c) => c[1]), [path.join(two, 'walk.mp4')]);
  assert.match(await page.textContent('#status'), /asks where\. walk\.mp4 is not where it was\. 1 clip is not in it$/);
  await at.crash();

  // With none of them there, nothing is opened, and the copy stays.
  fs.rmSync(path.join(two, 'walk.mp4'));
  app = await at.start();
  page = app.page;
  await page.click('#btn-recover-open');
  await open();
  assert.match(await page.textContent('#status'), /Could not open the copy: walk\.mp4 is not where it was\. walk\.mp4 is not where it was\. The copy is still on the start page$/);
  await page.click('#btn-home');
  await page.waitForSelector('#recover-row:not([hidden])');
  assert.equal(at.copies().length, 1);
});

test('Wave: the sounds and the song come back; nothing is saved over in the project without asking', async (t) => {
  const at = setUp(t);
  let app = await at.start(), { page } = app;
  await page.goto('kajiba://app/editors/wave/index.html?project=Ada');
  await page.evaluate(() => window.AudioEditor.ready);
  await page.evaluate(() => {
    const tone = (n, step) => Float32Array.from({ length: n }, (_, i) => Math.round(Math.sin(i * step) * 16000) / 32767);
    window.AudioEditor.setDoc([tone(8000, 0.05)], 22050, 'laugh.wav');
    window.AudioEditor.setDoc([tone(4000, 0.1), tone(4000, 0.2)], 44100, 'step.wav');
    window.WaveApp.setMode('compose');
  });
  await page.evaluate(() => {
    window.WaveApp.changeSong('Tempo', (song) => ({ ...song, tempo: 97 }));
  });
  const held = () => page.evaluate(() => ({
    sounds: window.AudioEditor.state.work.sounds.map((s) => [s.name, s.doc.sr, s.doc.chs.length, s.doc.chs[0].length, s.doc.chs[0][100], s.tab]),
    tempo: window.AudioEditor.state.work.song.tempo, hasSong: window.AudioEditor.hasSong(),
  }));
  const before = await held();
  assert.equal(before.tempo, 97);
  await page.evaluate(() => window.WaveApp.copies.soon());
  const files = fs.readdirSync(at.inCopy('audio')).sort();
  assert.equal(files.filter((f) => /\.wav$/.test(f)).length, 2);
  // A change of one thing writes that thing only.
  await page.evaluate(() => { window.WaveApp.changeSong('Tempo', (song) => ({ ...song, tempo: 98 })); });
  await page.evaluate(() => window.WaveApp.copies.soon());
  const then = fs.readdirSync(at.inCopy('audio'));
  assert.deepEqual(then.filter((f) => /\.wav$/.test(f)).sort(), files.filter((f) => /\.wav$/.test(f)));
  await at.crash();

  app = await at.start();
  page = app.page;
  const offered = await row(page);
  assert.equal(offered.editor, 'wave');
  assert.match(offered.said, /: the song, laugh\.wav and 1 more sound, in the project Ada\.$/);
  await page.click('#btn-recover-open');
  await page.waitForFunction(() => window.AudioEditor);
  await page.evaluate(() => window.AudioEditor.ready);
  const after = await held();
  assert.deepEqual(after.sounds.map((s) => s.filter((v, i) => i !== 4)), before.sounds.map((s) => s.filter((v, i) => i !== 4)));
  after.sounds.forEach((s, i) => assert.ok(Math.abs(s[4] - before.sounds[i][4]) < 1e-4));
  assert.equal(after.tempo, 98);
  assert.match(await page.textContent('#status'), /It is not saved: Save project puts it in Ada/);
  assert.equal(await page.evaluate(() => window.AudioEditor.unsaved()), true);
  await page.keyboard.press('Control+s');
  await status(page, /Ada/);
  await page.waitForFunction(() => !window.AudioEditor.state.busy && !window.AudioEditor.unsaved());
  await page.click('#btn-home');
  await page.waitForSelector('#recover-row[data-looked]', { state: 'attached' });
  assert.deepEqual([await row(page), at.copies()], [null, []]);
  assert.ok(fs.existsSync(path.join(at.projects, 'Ada', 'audio', 'project.json')));
  assert.deepEqual(app.errors, []);
});

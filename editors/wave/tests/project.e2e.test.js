'use strict';
// Wave's files and projects in the real app: Open file through the main
// process (and FFmpeg for a video), Save project, Export and Save pieces into
// the project, Open project with files missing or changed, and the warning
// before unsaved work is left. Dialogs are answered by the test; every file is
// checked on disk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { launch, answerDialogs } = require('../../../tests/helpers/app.js');
const WAV = require('../src/wav.js');

const FIXTURES = path.join(__dirname, 'fixtures');
const SILENT_CLIP = path.join(__dirname, '..', '..', 'cut', 'tests', 'fixtures', 'testsrc-12f-16fps.mp4'); // a video with no sound

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const print = (dir, name) => ({ name, size: fs.statSync(path.join(dir, name)).size, sha256: sha(path.join(dir, name)) });
const tone = (n, sr, freq) => {
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = Math.sin((2 * Math.PI * freq * i) / sr) * 0.5;
  return ch;
};
const writeWav = (file, chs, sr) => fs.writeFileSync(file, Buffer.from(WAV.encodeWav(chs, sr)));
const sorted = (dir) => fs.readdirSync(dir).sort();

// The page's state, and waiting for a job to be done with a status line that matches.
const now = (page) => page.evaluate(() => {
  const s = window.AudioEditor.state;
  return {
    name: s.name, sr: s.doc && s.doc.sr, channels: s.doc && s.doc.chs.length, length: s.doc ? s.doc.chs[0].length : 0,
    busy: s.busy, unsaved: window.AudioEditor.unsaved(), source: s.source && s.source.path,
    status: document.getElementById('status').textContent, error: document.getElementById('status').classList.contains('error'),
    project: document.getElementById('project-name').textContent,
  };
});
const until = async (page, pattern) => {
  await page.waitForFunction((re) => !window.AudioEditor.state.busy && new RegExp(re).test(document.getElementById('status').textContent), pattern.source);
  return now(page);
};
const openWave = async (page, project) => {
  await page.goto('kajiba://app/editors/wave/index.html' + (project ? '?project=' + encodeURIComponent(project) : ''));
  await page.waitForFunction(() => window.AudioEditor && !window.AudioEditor.state.busy);
  await page.evaluate(() => window.AudioEditor.ready);
};
// A button in the File menu: the menu is opened first, as a hand would.
const fileMenu = async (page, id) => {
  await page.click('#menu-file > summary');
  await page.click('#' + id);
};
// The project box: a new project by name, or one in the list.
const newProject = async (page, name) => {
  await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
  await page.type('dialog.kajiba-dialog form input', name);
  await page.press('dialog.kajiba-dialog form input', 'Enter');
};
const pickProject = async (page, name) => {
  await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button');
  await page.click('dialog.kajiba-dialog .kajiba-project-list button >> text="' + name + '"');
};

test('Wave with FFmpeg: open, save, export, pieces and open again', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-wave-'));
  const projects = path.join(work, 'projects');
  const forge = path.join(work, 'forge');
  fs.mkdirSync(projects);
  fs.mkdirSync(forge);
  const laugh = path.join(forge, 'laugh.wav');
  const SR = 22050;
  const N = SR / 2;
  writeWav(laugh, [tone(N, SR, 440)], SR);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await answerDialogs(app, {}); // a file dialog the test did not expect is cancelled, never shown
  await openWave(page);
  const ada = path.join(projects, 'Ada skrattar', 'audio');
  const json = () => JSON.parse(fs.readFileSync(path.join(ada, 'project.json'), 'utf8'));
  if (!(await page.evaluate(() => window.AudioEditor.state.ffmpeg))) {
    t.skip('FFmpeg is not installed here');
    return;
  }

  await t.test('Open file goes through the main process, keeps the path and the WAV\'s own rate', async () => {
    let s = await now(page);
    assert.equal(s.project, 'No project');
    await answerDialogs(app, { paths: [laugh] });
    await fileMenu(page, 'btn-open');
    s = await until(page, /^Loaded laugh\.wav/);
    assert.deepEqual([s.name, s.sr, s.channels, s.length, s.source, s.unsaved], ['laugh.wav', SR, 1, N, laugh, false]);
  });

  await t.test('an edit is unsaved work; Ctrl+S with no project asks, makes it, and writes the files', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 1025));
    await page.click('#wave', { position: { x: 400, y: 120 } }); // the keys to the sound, the selection kept by select() below
    await page.evaluate(() => window.AudioEditor.select(0, 1025));
    await page.keyboard.press('Delete');
    let s = await until(page, /^Delete done/);
    assert.equal(s.length, N - 1025);
    assert.equal(s.unsaved, true);
    await page.keyboard.press('Control+S');
    await newProject(page, 'Ada skrattar'); // a space in the box is typed, not played
    s = await until(page, /^Saved the project/);
    assert.equal(s.status, 'Saved the project Ada skrattar: laugh-project.wav, and laugh.wav copied in.');
    assert.deepEqual(sorted(ada), ['laugh-project.wav', 'laugh.wav', 'project.json']);
    assert.deepEqual(fs.readFileSync(path.join(ada, 'laugh.wav')), fs.readFileSync(laugh), 'the source copied as it is');
    assert.deepEqual(json(), {
      app: 'wave', version: 1, name: 'laugh.wav', sampleRate: SR, channels: 1, samples: N - 1025,
      source: print(ada, 'laugh.wav'), edit: print(ada, 'laugh-project.wav'),
    });
    assert.equal(fs.statSync(path.join(ada, 'laugh-project.wav')).size, 44 + (N - 1025) * 2);
    assert.match(page.url(), /\?project=Ada(\+|%20)skrattar$/);
    assert.deepEqual([s.project, s.unsaved, s.source], ['Ada skrattar', false, path.join(ada, 'laugh.wav')]);
  });

  let saved = null; // the samples of the sound as last saved, every 97th
  await t.test('the next save replaces the project\'s WAV and copies nothing again', async () => {
    const before = sha(path.join(ada, 'laugh-project.wav'));
    await page.evaluate(() => window.AudioEditor.select(0, 1000));
    await page.click('#btn-fade-in');
    await until(page, /^Fade in done/);
    await page.keyboard.press('Control+S');
    const s = await until(page, /^Saved the project/);
    assert.equal(s.status, 'Saved the project Ada skrattar: laugh-project.wav.');
    assert.equal(await page.locator('dialog').count(), 0, 'no box the second time');
    assert.deepEqual(sorted(ada), ['laugh-project.wav', 'laugh.wav', 'project.json']);
    assert.notEqual(sha(path.join(ada, 'laugh-project.wav')), before);
    assert.deepEqual(json().edit, print(ada, 'laugh-project.wav'));
    saved = await page.evaluate(() => Array.from(window.AudioEditor.state.doc.chs[0].filter((v, i) => i % 97 === 0)));
  });

  await t.test('Export goes into the project with no dialog, and never over a file', async () => {
    await answerDialogs(app, {}); // a dialog would be cancelled, and the export would fail
    await page.keyboard.press('Control+Shift+E');
    let s = await until(page, /^Export/);
    assert.match(s.status, /^Exported laugh-edit\.wav in the project Ada skrattar \(\d+ kB\)$/);
    await page.keyboard.press('Control+Shift+E');
    s = await until(page, /^Exported laugh-edit-2/);
    await page.click('#btn-export-mp3');
    s = await until(page, /^Exported laugh-edit\.mp3/);
    assert.deepEqual(sorted(ada), ['laugh-edit-2.wav', 'laugh-edit.mp3', 'laugh-edit.wav', 'laugh-project.wav', 'laugh.wav', 'project.json']);
    assert.deepEqual(fs.readFileSync(path.join(ada, 'laugh-edit.wav')), fs.readFileSync(path.join(ada, 'laugh-edit-2.wav')));
    assert.equal(fs.readFileSync(path.join(ada, 'laugh-edit.mp3')).length > 500, true);
  });

  await t.test('an export of the selection alone does not count as saved; of the whole sound it does', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 2000));
    await page.click('#btn-reverse');
    await until(page, /^Reverse done/);
    await page.check('#export-selection');
    await page.click('#btn-export-wav');
    let s = await until(page, /^Exported laugh-edit-3/);
    assert.equal(s.unsaved, true);
    await page.uncheck('#export-selection');
    await page.click('#btn-export-wav');
    s = await until(page, /^Exported laugh-edit-4/);
    assert.equal(s.unsaved, false);
    assert.equal(fs.statSync(path.join(ada, 'laugh-edit-3.wav')).size, 44 + 2000 * 2);
  });

  await t.test('Save pieces in a project: a numbered folder of its own each time', async () => {
    await page.evaluate(() => {
      const sr = 8000;
      const ch = new Float32Array(sr * 3);
      for (const at of [0.2, 1.2, 2.2]) for (let i = 0; i < 1600; i++) ch[Math.round(at * sr) + i] = Math.sin(i / 3) * 0.5;
      window.AudioEditor.setDoc([ch], sr, 'knocks.wav');
    });
    await page.click('#menu-split > summary');
    await page.click('#btn-split-find');
    await until(page, /^Found 3 pieces/);
    await page.click('#btn-split-save');
    let s = await until(page, /^Saved 3/);
    assert.equal(s.status, 'Saved 3 pieces in pieces\\knocks_1 in the project Ada skrattar.');
    await page.click('#menu-split > summary');
    await page.click('#btn-split-save');
    s = await until(page, /^Saved 3 pieces in pieces\\knocks_2/);
    assert.deepEqual(sorted(path.join(ada, 'pieces')), ['knocks_1', 'knocks_2']);
    assert.deepEqual(sorted(path.join(ada, 'pieces', 'knocks_1')), ['knocks-01.wav', 'knocks-02.wav', 'knocks-03.wav']);
    // Undo brings back the laugh, which is the sound that was saved.
    await page.click('#wave', { position: { x: 400, y: 120 } });
    await page.keyboard.press('Control+Z');
    s = await now(page);
    assert.deepEqual([s.name, s.unsaved, s.source], ['laugh.wav', false, path.join(ada, 'laugh.wav')]);
  });

  await t.test('a project from the start page is opened at once, as it was saved', async () => {
    // As it was saved, not as it was exported: the reverse after the last save is not in the project.
    await openWave(page, 'Ada skrattar');
    const s = await now(page);
    assert.equal(s.status, 'Opened the project Ada skrattar.');
    assert.deepEqual([s.name, s.sr, s.length, s.unsaved, s.project, s.source], ['laugh.wav', SR, N - 1025, false, 'Ada skrattar', path.join(ada, 'laugh.wav')]);
    const again = await page.evaluate(() => Array.from(window.AudioEditor.state.doc.chs[0].filter((v, i) => i % 97 === 0)));
    assert.equal(again.length, saved.length);
    assert.ok(again.every((v, i) => Math.abs(v - saved[i]) < 1 / 16000), 'the samples are the saved ones, to 16 bits');
  });

  await t.test('Open project says when the edited sound has changed, and opens it anyway', async () => {
    writeWav(path.join(ada, 'laugh-project.wav'), [tone(1000, SR, 880)], SR);
    await page.keyboard.press('Control+Shift+O');
    await pickProject(page, 'Ada skrattar');
    const s = await until(page, /^Opened the project/);
    assert.equal(s.status, 'Opened the project Ada skrattar: laugh-project.wav has changed since the project was saved.');
    assert.equal(s.error, true);
    assert.equal(s.length, 1000);
  });

  await t.test('with the edited sound missing, the source is opened instead', async () => {
    fs.rmSync(path.join(ada, 'laugh-project.wav'));
    await fileMenu(page, 'btn-open-project');
    await pickProject(page, 'Ada skrattar');
    const s = await until(page, /^Opened the project/);
    assert.equal(s.status, 'Opened the project Ada skrattar: the edited sound laugh-project.wav is missing, so the source laugh.wav was opened instead.');
    assert.deepEqual([s.length, s.sr, s.name], [N, SR, 'laugh.wav']);
  });

  await t.test('with both missing, nothing is opened and the sound stays', async () => {
    fs.renameSync(path.join(ada, 'laugh.wav'), path.join(work, 'laugh-away.wav'));
    await page.keyboard.press('Control+Shift+O');
    await pickProject(page, 'Ada skrattar');
    const s = await until(page, /^Could not open/);
    assert.equal(s.status, 'Could not open the project Ada skrattar: the edited sound laugh-project.wav is missing; the source sound laugh.wav is missing.');
    assert.equal(s.length, N, 'the sound that was open is still there');
  });

  await t.test('Save project as: another project, and a source that is gone does not stop the save', async () => {
    await page.keyboard.press('Control+Shift+S');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    const before = (await now(page)).status;
    await page.keyboard.press('Control+S'); // inside the box: does nothing, saves nowhere
    await page.waitForTimeout(300);
    assert.equal(await page.locator('dialog').count(), 1);
    assert.equal((await now(page)).status, before);
    await newProject(page, 'Ben');
    const s = await until(page, /^Saved the project Ben/);
    assert.match(s.status, /^Saved the project Ben: laugh-project\.wav\. The source sound could not be copied in \(.+\), so the project has only the edited sound\.$/);
    assert.equal(s.project, 'Ben');
    const ben = path.join(projects, 'Ben', 'audio');
    assert.deepEqual(sorted(ben), ['laugh-project.wav', 'project.json']);
    const data = JSON.parse(fs.readFileSync(path.join(ben, 'project.json'), 'utf8'));
    assert.equal(data.source, null);
    assert.deepEqual(data.edit, print(ben, 'laugh-project.wav'));
    assert.equal(fs.existsSync(path.join(ada, 'laugh-project.wav')), false, 'Ada\'s project is left as it was');
    fs.renameSync(path.join(work, 'laugh-away.wav'), path.join(ada, 'laugh.wav'));
  });

  await t.test('a video: its sound through FFmpeg, and Save project copies the clip in', async () => {
    const clip = path.join(forge, 'tone-clip.mp4');
    fs.copyFileSync(path.join(FIXTURES, 'tone-clip.mp4'), clip);
    await answerDialogs(app, { paths: [clip] });
    await page.keyboard.press('Control+O');
    let s = await until(page, /^Loaded tone-clip\.mp4/);
    assert.equal(s.sr, 32000, 'the clip\'s own rate, through a WAV');
    assert.ok(Math.abs(s.length - 16000) < 1100, 'about half a second: ' + s.length);
    await page.keyboard.press('Control+S');
    s = await until(page, /^Saved the project Ben/);
    assert.equal(s.status, 'Saved the project Ben: tone-clip-project.wav, and tone-clip.mp4 copied in.');
    const ben = path.join(projects, 'Ben', 'audio');
    assert.deepEqual(sorted(ben), ['laugh-project.wav', 'project.json', 'tone-clip-project.wav', 'tone-clip.mp4']);
    const data = JSON.parse(fs.readFileSync(path.join(ben, 'project.json'), 'utf8'));
    assert.deepEqual([data.name, data.sampleRate, data.source, data.edit], ['tone-clip.mp4', 32000, print(ben, 'tone-clip.mp4'), print(ben, 'tone-clip-project.wav')]);
  });

  await t.test('a sound the browser engine cannot read goes to FFmpeg; a video with no sound says so', async () => {
    const aiff = path.join(forge, 'tone.aiff');
    fs.copyFileSync(path.join(FIXTURES, 'tone.aiff'), aiff);
    await answerDialogs(app, { paths: [aiff] });
    await fileMenu(page, 'btn-open');
    let s = await until(page, /^Loaded tone\.aiff/);
    assert.deepEqual([s.sr, s.length], [16000, 4000]);
    await answerDialogs(app, { paths: [SILENT_CLIP] });
    await fileMenu(page, 'btn-open');
    s = await until(page, /^Could not read/);
    assert.equal(s.status, 'Could not read testsrc-12f-16fps.mp4: there is no sound in it.');
    assert.equal(s.name, 'tone.aiff');
  });

  await t.test('Mix in file opens its file the same way', async () => {
    await answerDialogs(app, { paths: [path.join(forge, 'tone-clip.mp4')] });
    await page.click('#btn-mix-choose');
    const s = await until(page, /^Chose tone-clip\.mp4/);
    assert.match(s.status, /^Chose tone-clip\.mp4 \(0\.5\d s\) to mix in\.$/);
    assert.equal(await page.textContent('#mix-name'), 'tone-clip.mp4');
  });

  await t.test('a source missing when the project was opened keeps its fingerprint there, and only there', async () => {
    // Ada again, whole: the edited sound was removed above, so the source opens; save writes it back.
    await page.keyboard.press('Control+Shift+O');
    await pickProject(page, 'Ada skrattar');
    await until(page, /^Opened the project Ada skrattar: the edited sound/);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Ada skrattar: laugh-project\.wav\.$/);
    const source = json().source;
    assert.deepEqual(source, print(ada, 'laugh.wav'));
    fs.renameSync(path.join(ada, 'laugh.wav'), path.join(work, 'laugh-away.wav'));
    await page.keyboard.press('Control+Shift+O');
    await pickProject(page, 'Ada skrattar');
    let s = await until(page, /^Opened the project/);
    assert.equal(s.status, 'Opened the project Ada skrattar: the source sound laugh.wav is missing.');
    assert.equal(s.source, null, 'nothing to copy');
    await page.keyboard.press('Control+S');
    s = await until(page, /^Saved the project/);
    assert.equal(s.status, 'Saved the project Ada skrattar: laugh-project.wav.');
    assert.deepEqual(json().source, source, 'the fingerprint is kept, so the next open says the file is missing');
    await page.keyboard.press('Control+Shift+S');
    await newProject(page, 'Cleo');
    s = await until(page, /^Saved the project Cleo/);
    assert.equal(s.status, 'Saved the project Cleo: laugh-project.wav. The source sound laugh.wav is missing, so the project has only the edited sound.');
    assert.equal(JSON.parse(fs.readFileSync(path.join(projects, 'Cleo', 'audio', 'project.json'), 'utf8')).source, null);
    fs.renameSync(path.join(work, 'laugh-away.wav'), path.join(ada, 'laugh.wav'));
  });

  await t.test('Save project as into a project that has a Wave sound asks first; Cancel and Escape save nothing', async () => {
    const adaJson = fs.readFileSync(path.join(ada, 'project.json'));
    const adaFiles = sorted(ada);
    for (const answer of ['Escape', 'cancel']) {
      await page.keyboard.press('Control+Shift+S');
      await pickProject(page, 'Ada skrattar');
      await page.waitForSelector('#replace-box');
      assert.equal(await page.textContent('#replace-box h2'), 'Replace the Wave sound in Ada skrattar?');
      if (answer === 'Escape') await page.keyboard.press('Escape');
      else await page.click('#btn-replace-no');
      const s = await until(page, /^Save project cancelled$/);
      assert.equal(s.project, 'Cleo', answer + ': still in Cleo');
      assert.equal(await page.locator('#replace-box').count(), 0);
      assert.deepEqual(fs.readFileSync(path.join(ada, 'project.json')), adaJson, answer + ': Ada untouched');
      assert.deepEqual(sorted(ada), adaFiles);
    }
    // The current project picked again is a plain save, with no box.
    await page.keyboard.press('Control+Shift+S');
    await pickProject(page, 'Cleo');
    await until(page, /^Saved the project Cleo/);
    // Replace saves, and the work goes on in Ada.
    await page.keyboard.press('Control+Shift+S');
    await pickProject(page, 'Ada skrattar');
    await page.waitForSelector('#replace-box');
    await page.click('#btn-replace-yes');
    const s = await until(page, /^Saved the project Ada skrattar/);
    assert.equal(s.project, 'Ada skrattar');
    assert.notDeepEqual(fs.readFileSync(path.join(ada, 'project.json')), adaJson);
  });

  await t.test('undo across Open project brings the earlier project back with the sound, so Ctrl+S saves where it belongs', async () => {
    // Found by the UX review 2026-11-22: the project stayed the opened one, and Ctrl+S wrote this sound into it.
    const cleo = path.join(projects, 'Cleo', 'audio');
    const cleoJson = fs.readFileSync(path.join(cleo, 'project.json'));
    const here = await now(page);
    assert.equal(here.project, 'Ada skrattar');
    await page.keyboard.press('Control+Shift+O');
    await pickProject(page, 'Cleo');
    await until(page, /^Opened the project Cleo/);
    await page.click('#wave', { position: { x: 30, y: 40 } }); // the keys go to the sound
    await page.keyboard.press('Control+z');
    let s = await until(page, /^Undo/);
    assert.deepEqual([s.status, s.project, s.name], ['Undo: back in Ada skrattar', 'Ada skrattar', here.name]);
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('project')), 'Ada skrattar', 'the address follows');
    await page.keyboard.press('Control+s');
    s = await until(page, /^Saved the project/);
    assert.match(s.status, /^Saved the project Ada skrattar/);
    assert.deepEqual(fs.readFileSync(path.join(cleo, 'project.json')), cleoJson, 'Cleo untouched');
    await page.keyboard.press('Control+y');
    s = await until(page, /^Redo/);
    assert.deepEqual([s.status, s.project], ['Redo: back in Cleo', 'Cleo']);
    await page.keyboard.press('Control+z'); // back in Ada skrattar for the tests that follow
    await until(page, /^Undo/);
  });

  await t.test('a loud sound opened, saved and opened and saved again keeps every sample', async () => {
    // The top and bottom integers and some between.
    const n = 4000;
    const ints = new Int16Array(n);
    for (let i = 0; i < n; i++) ints[i] = [32767, 32766, -32768, 30001, -12345, 1, -1, 0][i % 8];
    const head = Buffer.from(WAV.encodeWav([new Float32Array(n)], 8000)).subarray(0, 44);
    const loud = path.join(forge, 'loud.wav');
    fs.writeFileSync(loud, Buffer.concat([head, Buffer.from(ints.buffer)]));
    await answerDialogs(app, { paths: [loud] });
    await page.keyboard.press('Control+O');
    await until(page, /^Loaded loud\.wav/);
    // The engine reads a positive n as n / 32767 and a negative one as n / 32768 (src/wav.js writes the same way).
    const read = await page.evaluate(() => Array.from(window.AudioEditor.state.doc.chs[0].slice(0, 5)));
    assert.deepEqual(read, [1, Math.fround(32766 / 32767), -1, Math.fround(30001 / 32767), Math.fround(-12345 / 32768)]);
    await page.keyboard.press('Control+Shift+S');
    await newProject(page, 'Loud');
    await until(page, /^Saved the project Loud/);
    const dir = path.join(projects, 'Loud', 'audio');
    const data = () => fs.readFileSync(path.join(dir, 'loud-project.wav')).subarray(44);
    assert.deepEqual(data(), Buffer.from(ints.buffer), 'the first save');
    await openWave(page, 'Loud');
    await page.evaluate(() => window.AudioEditor.select(0, 10)); // a change, so that the save is not of the file as opened
    await page.click('#btn-reverse');
    await until(page, /^Reverse done/);
    await page.click('#wave', { position: { x: 400, y: 120 } });
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Loud/);
    assert.deepEqual(data(), Buffer.from(ints.buffer), 'the second save, after opening the first');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });

  // Last: a navigation that is refused leaves Playwright waiting (root CLAUDE.md).
  // Kajiba's own box (shared/leave.js), not Windows' (John, 2026-11-23).
  await t.test('leaving with unsaved work asks, in Kajiba\'s box; Cancel keeps the page', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 500));
    await page.click('#btn-reverse');
    await until(page, /^Reverse done/);
    assert.equal((await now(page)).unsaved, true);
    const asked = await app.evaluate(() => globalThis.__asked || 0);
    await page.click('#btn-home');
    await page.waitForSelector('#leave-box[open]');
    await page.click('#btn-leave-cancel');
    assert.equal(await page.isVisible('#leave-box'), false);
    assert.equal(await app.evaluate(() => globalThis.__asked || 0), asked, 'Windows\' box was not shown');
    assert.match(page.url(), /editors\/wave\/index\.html/);
  });
});

test('Wave without FFmpeg, and with no project: dialogs for everything', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-wave-'));
  const projects = path.join(work, 'projects');
  const out = path.join(work, 'out');
  fs.mkdirSync(projects);
  fs.mkdirSync(out);
  // FFmpeg out of the PATH while the app starts: it looks there (main/ffmpeg.js).
  const PATH = process.env.PATH;
  process.env.PATH = PATH.split(path.delimiter).filter((dir) => !fs.existsSync(path.join(dir, 'ffmpeg.exe')) && !fs.existsSync(path.join(dir, 'ffmpeg'))).join(path.delimiter);
  let launched;
  try {
    launched = await launch({ settings: { projectsRoot: projects } });
  } finally {
    process.env.PATH = PATH;
  }
  const { app, page, errors, close } = launched;
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await answerDialogs(app, {}); // a file dialog the test did not expect is cancelled, never shown
  await openWave(page);
  // The open dialog answers with `paths` and keeps what it was asked.
  const answerOpen = (paths) => app.evaluate(({ dialog }, answer) => {
    dialog.showOpenDialog = async (win, options) => { globalThis.__open = options; return { canceled: false, filePaths: answer }; };
  }, paths);

  await t.test('FFmpeg is not there: the dialog offers sound only, and a file it would have read says so', async () => {
    assert.equal(await page.evaluate(() => window.kajiba.media.available()), false);
    const aiff = path.join(work, 'tone.aiff');
    fs.copyFileSync(path.join(FIXTURES, 'tone.aiff'), aiff);
    await answerOpen([aiff]);
    await fileMenu(page, 'btn-open');
    const s = await until(page, /^Could not read/);
    assert.match(s.status, /^Could not read tone\.aiff: .+\. FFmpeg is not there, so Wave opens only what the browser engine plays itself: WAV, MP3, OGG, FLAC, M4A and Opus\.$/);
    const asked = await app.evaluate(() => globalThis.__open);
    assert.deepEqual(asked.filters, [
      { name: 'Sound', extensions: ['wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'weba'] },
      { name: 'All files', extensions: ['*'] },
    ]);
    assert.equal(asked.title, 'Open a sound, or the sound of a video');
  });

  await t.test('a generated sound is unsaved work, and Export with no project asks where', async () => {
    await page.click('#menu-generate > summary');
    await page.click('#btn-generate');
    let s = await until(page, /^Made a new sound/);
    assert.deepEqual([s.name, s.unsaved, s.source, s.project], ['generated.wav', true, null, 'No project']);
    const target = path.join(out, 'beep.wav');
    await answerDialogs(app, { file: target });
    await page.click('#btn-export-wav');
    s = await until(page, /^Exported/);
    assert.match(s.status, /^Exported .*beep\.wav \(\d+ kB\)$/);
    assert.equal(fs.statSync(target).size, 44 + 8820 * 2, '0.2 s at 44100 Hz');
    assert.equal(s.unsaved, false);
    await answerDialogs(app, {});
    await page.click('#btn-export-mp3');
    s = await until(page, /^Export cancelled$/);
  });

  await t.test('Save pieces with no project: a folder that has one of the names is refused', async () => {
    await page.evaluate(() => {
      const sr = 8000;
      const ch = new Float32Array(sr * 2);
      for (const at of [0.2, 1.2]) for (let i = 0; i < 1600; i++) ch[Math.round(at * sr) + i] = Math.sin(i / 3) * 0.5;
      window.AudioEditor.setDoc([ch], sr, 'knocks.wav');
    });
    await page.click('#menu-split > summary');
    await page.click('#btn-split-find');
    await until(page, /^Found 2 pieces/);
    fs.writeFileSync(path.join(out, 'KNOCKS-02.wav'), 'old');
    await answerDialogs(app, { paths: [out] });
    await page.click('#btn-split-save');
    let s = await until(page, /^The folder/);
    assert.equal(s.status, 'The folder ' + out + ' already has knocks-02.wav. Nothing was saved: choose an empty folder, or move them first.');
    assert.deepEqual(sorted(out), ['KNOCKS-02.wav', 'beep.wav']);
    const empty = path.join(work, 'empty');
    fs.mkdirSync(empty);
    await answerDialogs(app, { paths: [empty] });
    await page.click('#menu-split > summary');
    await page.click('#btn-split-save');
    s = await until(page, /^Saved 2/);
    assert.equal(s.status, 'Saved 2 pieces in ' + empty + '.');
    assert.deepEqual(sorted(empty), ['knocks-01.wav', 'knocks-02.wav']);
  });

  await t.test('a generated sound saved in a project has no source', async () => {
    await page.click('#wave', { position: { x: 400, y: 120 } });
    await page.keyboard.press('Control+Z'); // back to the generated beep
    await fileMenu(page, 'btn-save');
    await newProject(page, 'Beep');
    const s = await until(page, /^Saved the project/);
    assert.equal(s.status, 'Saved the project Beep: generated-project.wav.');
    const dir = path.join(projects, 'Beep', 'audio');
    assert.deepEqual(sorted(dir), ['generated-project.wav', 'project.json']);
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
    assert.deepEqual([data.name, data.source, data.edit, data.sampleRate], ['generated.wav', null, print(dir, 'generated-project.wav'), 44100]);
  });

  await t.test('a project with nothing from Wave is remembered for Save', async () => {
    fs.mkdirSync(path.join(projects, 'Empty'));
    await openWave(page, 'Empty');
    const s = await now(page);
    assert.equal(s.status, 'The project Empty has no sound from Wave yet. Save project saves the sound there.');
    assert.equal(s.project, 'Empty');
    assert.equal(s.length, 0);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

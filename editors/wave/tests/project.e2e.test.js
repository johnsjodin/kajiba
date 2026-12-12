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
// Open project in a flow that has unsaved work it does not want to keep.
const pickOver = async (page, name) => {
  await pickProject(page, name);
  await page.click('#btn-leave-discard');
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
    // No key Wave has is taken from the box (Kajiba's CLAUDE.md; code review 2026-12-06: the modes' keys were). F1 opens the help from anywhere.
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    const taken = await page.evaluate(async () => {
      const box = document.querySelector('dialog.kajiba-dialog form input'), out = [];
      const seen = (ev) => out.push(ev.key + (ev.ctrlKey ? '+Ctrl' : '') + ': ' + ev.defaultPrevented);
      window.addEventListener('keydown', seen);
      for (const [key, ctrlKey] of [['F3', false], ['F5', false], ['w', true], [' ', true], ['Tab', true]]) box.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === ' ' ? 'Space' : key === 'w' ? 'KeyW' : key, ctrlKey, bubbles: true, cancelable: true }));
      window.removeEventListener('keydown', seen);
      return out;
    });
    assert.deepEqual(taken, ['F3: false', 'F5: false', 'w+Ctrl: false', ' +Ctrl: false', 'Tab+Ctrl: false']);
    assert.equal(await page.evaluate(() => window.AudioEditor.state.mode), 'edit');
    // With real keys: Space with Ctrl (Play song) or Shift never presses the box's buttons (UX review 2026-12-06 (2), M1: Ctrl+Space
    // made the project once the box kept Wave's keys from it).
    await page.fill('dialog.kajiba-dialog form input', 'Ada skrattar');
    await page.focus('dialog.kajiba-dialog form button[type=submit]');
    for (const key of ['Control+Space', 'Shift+Space']) await page.keyboard.press(key);
    await page.waitForTimeout(100);
    assert.deepEqual([await page.isVisible('dialog.kajiba-dialog'), fs.existsSync(ada)], [true, false]);
    await page.fill('dialog.kajiba-dialog form input', '');
    await newProject(page, 'Ada skrattar'); // a space in the box is typed, not played
    s = await until(page, /^Saved the project/);
    assert.equal(s.status, 'Saved the project Ada skrattar: laugh-project.wav, and laugh.wav copied in.');
    assert.deepEqual(sorted(ada), ['laugh-project.wav', 'laugh.wav', 'project.json']);
    assert.deepEqual(fs.readFileSync(path.join(ada, 'laugh.wav')), fs.readFileSync(laugh), 'the source copied as it is');
    assert.deepEqual(json(), {
      app: 'wave', version: 2, nextId: 2, shown: 1, song: null,
      sounds: [{ id: 1, name: 'laugh.wav', sampleRate: SR, channels: 1, samples: N - 1025, source: print(ada, 'laugh.wav'), edit: print(ada, 'laugh-project.wav') }],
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
    assert.deepEqual(json().sounds[0].edit, print(ada, 'laugh-project.wav'));
    saved = await page.evaluate(() => Array.from(window.AudioEditor.state.doc.chs[0].filter((v, i) => i % 97 === 0)));
  });

  // Ctrl+S from the box keeps the focus there, so only taking the name first (endRename in app.js) saves it.
  await t.test('a name half typed in its tab when Ctrl+S is pressed is the name that is saved', async () => {
    await page.evaluate(() => window.WaveApp.setStatus('-'));
    await page.click('#btn-rename');
    await page.keyboard.type('ada-laugh');
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project/);
    assert.deepEqual([json().sounds[0].name, await page.locator('.sound-tab input.rename').count()], ['ada-laugh.wav', 0]);
    // And back, for what follows.
    await page.click('#btn-rename');
    await page.keyboard.type('laugh');
    await page.keyboard.press('Enter');
    await until(page, /^Renamed ada-laugh\.wav to laugh\.wav/);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project/);
    assert.deepEqual([json().sounds[0].name, sorted(ada)], ['laugh.wav', ['laugh-project.wav', 'laugh.wav', 'project.json']]);
  });

  await t.test('Export goes into the project with no dialog, and never over a file', async () => {
    await answerDialogs(app, {}); // a dialog would be cancelled, and the export would fail
    await page.keyboard.press('Control+Shift+E');
    let s = await until(page, /^Export/);
    assert.match(s.status, /^Exported laugh-edit\.wav in the project Ada skrattar \(\d+ kB\)$/);
    await page.keyboard.press('Control+Shift+E');
    s = await until(page, /^Exported laugh-edit-2/);
    await page.click('#btn-export-mp3');
    s = await until(page, /^Export/);
    assert.match(s.status, /^Exported laugh\.mp3 /, 'another kind than the source\'s takes no name of it');
    assert.deepEqual(sorted(ada), ['laugh-edit-2.wav', 'laugh-edit.wav', 'laugh-project.wav', 'laugh.mp3', 'laugh.wav', 'project.json']);
    assert.deepEqual(fs.readFileSync(path.join(ada, 'laugh-edit.wav')), fs.readFileSync(path.join(ada, 'laugh-edit-2.wav')));
    assert.equal(fs.readFileSync(path.join(ada, 'laugh.mp3')).length > 500, true);
  });

  await t.test('an export of the selection alone does not count as saved; of the whole sound it does', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 2000));
    await page.click('#btn-reverse');
    await until(page, /^Reverse done/);
    await page.selectOption('#export-what', 'selection');
    await page.click('#btn-export-wav');
    let s = await until(page, /^Exported laugh-edit-3/);
    assert.equal(s.unsaved, true);
    await page.selectOption('#export-what', 'sound');
    await page.click('#btn-export-wav');
    s = await until(page, /^Exported laugh-edit-4/);
    assert.equal(s.unsaved, false);
    assert.equal(fs.statSync(path.join(ada, 'laugh-edit-3.wav')).size, 44 + 2000 * 2);
  });

  await t.test('OGG through FFmpeg: named as the sound, every sample in it, and opened again from its start', async (st) => {
    await page.evaluate(() => window.AudioEditor.select(0, 0));
    const { length } = await now(page);
    await page.selectOption('#ogg-quality', '3');
    await page.click('#btn-export-ogg');
    let s = await until(page, /^Export/);
    assert.match(s.status, /^Exported laugh\.ogg in the project Ada skrattar \(\d+ kB\)$/, 'another kind than the source has its own name');
    const ogg = fs.readFileSync(path.join(ada, 'laugh.ogg'));
    assert.equal(ogg.toString('latin1', 0, 4), 'OggS');
    const last = ogg.lastIndexOf('OggS', ogg.length, 'latin1');
    assert.equal(ogg.readUInt32LE(last + 6) + ogg.readUInt32LE(last + 10) * 2 ** 32, length, 'its last page says how many samples it has');
    assert.equal(s.unsaved, false);
    // The browser engine reads it itself. Its decoder (FFmpeg's, as FFmpeg's own) stops a little before the end that the file
    // gives, so it comes back shorter: measured 144 samples at 22050 Hz (2026-12-06). It starts where the sound starts.
    await answerDialogs(app, { paths: [path.join(ada, 'laugh.ogg')] });
    await page.keyboard.press('Control+O');
    s = await until(page, /^Loaded laugh\.ogg/);
    const back = await page.evaluate(async ([file, sr]) => {
      const bytes = await window.kajiba.files.read(file);
      const got = (await new OfflineAudioContext(1, 1, sr).decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).getChannelData(0);
      const want = window.AudioEditor.state.work.sounds.find((one) => one.name === 'laugh.wav').doc.chs[0];
      let best = 0, lag = 0;
      for (let k = -300; k <= 300; k++) {
        let sum = 0;
        for (let i = 300; i < 4000; i++) sum += want[i] * got[i + k];
        if (sum > best) { best = sum; lag = k; }
      }
      return { lag, lost: want.length - got.length };
    }, [path.join(ada, 'laugh.ogg'), SR]);
    assert.equal(back.lag, 0, 'no silence before it');
    assert.ok(back.lost >= 0 && back.lost <= 256, back.lost + ' samples fewer at the end');
    st.diagnostic('the OGG read back by the browser engine: ' + back.lost + ' samples fewer at the end, of ' + length);
    await page.click('#wave', { position: { x: 400, y: 120 } });
    await page.keyboard.press('Control+W'); // nothing changed in it, so it asks nothing
    await until(page, /^Closed laugh\.ogg/);
    await page.selectOption('#ogg-quality', '5');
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
    // The knocks are new and not saved, so closing them asks first. The laugh is as it was saved.
    await page.click('.sound-tab.shown .close');
    await page.waitForSelector('#leave-box[open]');
    assert.equal(await page.textContent('#leave-box h2'), 'Save changes before closing knocks.wav?');
    await page.click('#btn-leave-cancel');
    assert.equal((await now(page)).name, 'knocks.wav');
    await page.click('.sound-tab.shown .close');
    await page.click('#btn-leave-discard');
    s = await until(page, /^Closed knocks\.wav/);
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
    assert.equal(data.sounds[0].source, null);
    assert.deepEqual(data.sounds[0].edit, print(ben, 'laugh-project.wav'));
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
    assert.equal(s.status, 'Saved the project Ben: 2 sounds, tone-clip-project.wav written, and tone-clip.mp4 copied in.');
    const ben = path.join(projects, 'Ben', 'audio');
    assert.deepEqual(sorted(ben), ['laugh-project.wav', 'project.json', 'tone-clip-project.wav', 'tone-clip.mp4']);
    const data = JSON.parse(fs.readFileSync(path.join(ben, 'project.json'), 'utf8'));
    assert.deepEqual(data.sounds.map((one) => one.name), ['laugh.wav', 'tone-clip.mp4']);
    const [, { id, sampleRate, source, edit }] = data.sounds;
    assert.deepEqual([id, data.shown, sampleRate, source, edit], [2, 2, 32000, print(ben, 'tone-clip.mp4'), print(ben, 'tone-clip-project.wav')]);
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
    await pickOver(page, 'Ada skrattar'); // the sounds opened in Ben are not saved
    await until(page, /^Opened the project Ada skrattar: the edited sound/);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Ada skrattar: laugh-project\.wav\.$/);
    const { source } = json().sounds[0];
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
    assert.deepEqual(json().sounds[0].source, source, 'the fingerprint is kept, so the next open says the file is missing');
    await page.keyboard.press('Control+Shift+S');
    await newProject(page, 'Cleo');
    s = await until(page, /^Saved the project Cleo/);
    assert.equal(s.status, 'Saved the project Cleo: laugh-project.wav. The source sound laugh.wav is missing, so the project has only the edited sound.');
    assert.equal(JSON.parse(fs.readFileSync(path.join(projects, 'Cleo', 'audio', 'project.json'), 'utf8')).sounds[0].source, null);
    fs.renameSync(path.join(work, 'laugh-away.wav'), path.join(ada, 'laugh.wav'));
  });

  await t.test('Save project as into a project that has a Wave sound asks first; Cancel and Escape save nothing', async () => {
    const adaJson = fs.readFileSync(path.join(ada, 'project.json'));
    const adaFiles = sorted(ada);
    for (const answer of ['Escape', 'cancel']) {
      await page.keyboard.press('Control+Shift+S');
      await pickProject(page, 'Ada skrattar');
      await page.waitForSelector('#replace-box');
      assert.equal(await page.textContent('#replace-box h2'), 'Replace what Wave has in Ada skrattar?');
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

  // docs/first-run.md: the sounds stay, with no project; undo goes back to it first, as the newest step, while nothing is done after.
  await t.test('Close project keeps the sounds with no project; undo brings the project back before the sound\'s own steps', async () => {
    const steps = () => page.evaluate(() => window.AudioEditor.state.history.undo.length);
    if (!(await steps())) { // a step of the sound's own, for undo to have something to pass by
      await page.click('#wave', { position: { x: 30, y: 40 } });
      await page.click('#btn-reverse');
      await until(page, /^Reverse/);
    }
    const here = await now(page), had = await steps();
    assert.deepEqual([here.project, had > 0], ['Ada skrattar', true]);
    await page.click('#menu-file > summary');
    await page.click('#btn-close-project');
    let s = await until(page, /^Closed the project/);
    assert.equal(s.status, 'Closed the project Ada skrattar. What is open stays open; Save project asks for a project');
    assert.deepEqual([s.project, s.name, s.length, s.unsaved], ['No project', here.name, here.length, here.unsaved]);
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('project')), null, 'the address follows');
    assert.equal(await page.isDisabled('#btn-close-project'), true, 'nothing to close now');
    await page.keyboard.press('Escape'); // the File menu
    await page.click('#wave', { position: { x: 30, y: 40 } }); // the keys go to the sound
    await page.keyboard.press('Control+z');
    s = await until(page, /^Undo/);
    assert.deepEqual([s.status, s.project, s.length], ['Undo: back in Ada skrattar', 'Ada skrattar', here.length]);
    assert.equal(await steps(), had, 'none of the sound\'s own steps was undone');
    await page.keyboard.press('Control+y');
    s = await until(page, /^Redo/);
    assert.deepEqual([s.status, s.project, s.length], ['Redo', 'No project', here.length]);
    await page.keyboard.press('Control+z'); // back in Ada skrattar for the tests that follow
    s = await until(page, /^Undo/);
    assert.equal(s.project, 'Ada skrattar');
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

  await t.test('Every sound into the project, each as an OGG named as it is, and a taken name numbered', async () => {
    await page.evaluate(() => {
      for (const name of ['coin.wav', 'door.wav']) window.AudioEditor.setDoc([Float32Array.from({ length: 4000 }, (_, i) => 0.3 * Math.sin(i / 7))], 8000, name);
    });
    // The project has the sounds saved in it before too: each is named as WaveProject.exportName says (tests/project.test.js).
    const names = await page.evaluate(() => window.AudioEditor.state.work.sounds.filter((one) => one.doc).map((one) => window.WaveProject.exportName(one.name, 'ogg', one.source)));
    assert.ok(names.length > 3 && ['coin.ogg', 'door.ogg', 'loud.ogg'].every((name) => names.includes(name)) && new Set(names).size === names.length, names.join(', '));
    await page.selectOption('#export-what', 'all');
    await page.click('#btn-export-ogg');
    let s = await until(page, /^Export/);
    assert.equal(s.status, 'Exported ' + names.length + ' sounds as OGG in the project Loud.');
    const dir = path.join(projects, 'Loud', 'audio');
    const oggs = () => sorted(dir).filter((f) => f.endsWith('.ogg'));
    assert.deepEqual(oggs(), [...names].sort());
    for (const f of oggs()) assert.equal(fs.readFileSync(path.join(dir, f)).toString('latin1', 0, 4), 'OggS', f);
    await page.click('#btn-export-ogg');
    s = await until(page, /^Export/);
    assert.equal(s.status, 'Exported ' + names.length + ' sounds as OGG in the project Loud. ' + names.length + ' names were taken, so they got a number.');
    assert.deepEqual(oggs(), [...names, ...names.map((name) => name.replace(/\.ogg$/, '-2.ogg'))].sort());
    await page.selectOption('#export-what', 'sound');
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
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects }, noFfmpeg: true });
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
    assert.equal(asked.title, 'Open sounds, or the sound of videos');
    assert.ok(asked.properties.includes('multiSelections'));
  });

  await t.test('a generated sound is unsaved work, and Export with no project asks where', async () => {
    await page.click('#menu-generate > summary');
    assert.equal(await page.isDisabled('#btn-generate'), true, 'there is nothing to insert into');
    await page.click('#btn-generate-new');
    let s = await until(page, /^Made a new sound/);
    assert.deepEqual([s.name, s.unsaved, s.source, s.project], ['generated.wav', true, null, 'No project']);
    // FFmpeg makes an OGG, so without it the button is off and says why.
    assert.deepEqual([await page.isDisabled('#btn-export-ogg'), await page.isDisabled('#btn-export-wav'), await page.isDisabled('#ogg-quality')], [true, false, true]);
    for (const id of ['#btn-export-ogg', '#ogg-quality']) assert.match(await page.getAttribute(id, 'title'), /\. FFmpeg makes it, and Kajiba did not find FFmpeg$/, id);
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
    await page.click('.sound-tab.shown .close'); // the knocks
    await page.click('#btn-leave-discard');
    await until(page, /^Closed knocks/);
    await fileMenu(page, 'btn-save');
    await newProject(page, 'Beep');
    const s = await until(page, /^Saved the project/);
    assert.equal(s.status, 'Saved the project Beep: generated-project.wav.');
    const dir = path.join(projects, 'Beep', 'audio');
    assert.deepEqual(sorted(dir), ['generated-project.wav', 'project.json']);
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
    assert.deepEqual(data.sounds, [{ id: 1, name: 'generated.wav', sampleRate: 44100, channels: 1, samples: 8820, source: null, edit: print(dir, 'generated-project.wav') }]);
  });

  // A row of sounds in one project, from a project of version 1.
  const dir = path.join(projects, 'Steps', 'audio');
  const steps = () => JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
  const tabs = () => page.$$eval('.sound-tab', (all) => all.map((one) => (one.classList.contains('changed') ? '• ' : '') + one.querySelector('[role="tab"]').textContent + (one.classList.contains('shown') ? ' <' : '')));
  const tab = (name) => page.click('.sound-tab [role="tab"][aria-label^="' + name.replace('• ', '') + '"]');
  const open = async (name, freq) => {
    const file = path.join(work, name);
    if (!fs.existsSync(file)) writeWav(file, [tone(4000, 8000, freq)], 8000);
    await answerDialogs(app, { paths: [file] });
    await page.keyboard.press('Control+O');
    await until(page, new RegExp('^Loaded ' + name.replace('.', '\\.')));
  };

  await t.test('a project of version 1 opens with its sound, and becomes version 2 only when it is saved', async () => {
    fs.mkdirSync(dir, { recursive: true });
    writeWav(path.join(dir, 'left-project.wav'), [tone(4000, 8000, 300)], 8000);
    const old = { app: 'wave', version: 1, name: 'left.wav', sampleRate: 8000, channels: 1, samples: 4000, source: null, edit: print(dir, 'left-project.wav') };
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(old));
    await openWave(page, 'Steps');
    const s = await now(page);
    assert.deepEqual([s.status, s.name, s.length, s.unsaved], ['Opened the project Steps.', 'left.wav', 4000, false]);
    assert.deepEqual(steps(), old);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Steps: left-project\.wav\.$/);
    const { name, sampleRate, channels, samples, source, edit } = old;
    assert.deepEqual(steps(), { app: 'wave', version: 2, nextId: 2, shown: 1, song: null, sounds: [{ id: 1, name, sampleRate, channels, samples, source, edit }] });
  });

  await t.test('opened files are added, each with its own undo, and in a project they are unsaved work', async () => {
    await open('right.wav', 500);
    assert.equal((await now(page)).unsaved, true);
    assert.deepEqual(await tabs(), ['left.wav', 'right.wav <']);
    await page.evaluate(() => window.AudioEditor.select(0, 1000));
    await page.click('#btn-delete');
    await until(page, /^Delete done/);
    assert.deepEqual(await tabs(), ['left.wav', '• right.wav <']);
    await tab('left.wav');
    let s = await now(page);
    assert.deepEqual([s.name, s.length], ['left.wav', 4000]);
    assert.equal(await page.isDisabled('#btn-undo'), true, 'nothing to undo in this one');
    await page.click('#wave', { position: { x: 400, y: 120 } });
    await page.keyboard.press('Control+Z');
    await tab('• right.wav');
    s = await now(page);
    assert.equal(s.length, 3000, 'undo in one sound left the other alone');
    assert.equal(await page.evaluate(() => window.AudioEditor.state.cursor), 0);
    await page.click('#wave', { position: { x: 400, y: 120 } });
    await page.keyboard.press('Control+Z');
    await until(page, /^Undo$/);
    assert.equal((await now(page)).length, 4000);
    await page.keyboard.press('Control+Y');
    await until(page, /^Redo$/);
  });

  await t.test('a copy has its own name and changes on its own', async () => {
    await page.click('#btn-duplicate');
    let s = await until(page, /^Made right_2\.wav$/);
    assert.equal(s.length, 3000);
    await page.evaluate(() => window.AudioEditor.select(0, 500));
    await page.click('#btn-delete');
    await until(page, /^Delete done/);
    assert.deepEqual(await tabs(), ['left.wav', '• right.wav', '• right_2.wav <']);
    await tab('• right.wav');
    s = await now(page);
    assert.equal(s.length, 3000);
  });

  await t.test('the arrows go between the tabs while one has the keyboard, and not in the sound', async () => {
    const cursor = () => page.evaluate(() => window.AudioEditor.state.cursor);
    const before = await cursor();
    await page.focus('.sound-tab.shown [role="tab"]');
    for (const [key, name] of [['ArrowRight', 'right_2.wav'], ['ArrowRight', 'left.wav'], ['ArrowLeft', 'right_2.wav'], ['Home', 'left.wav'], ['End', 'right_2.wav'], ['ArrowLeft', 'right.wav']]) {
      await page.keyboard.press(key);
      assert.equal((await now(page)).name, name, key);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-selected')), 'true', 'the shown tab has the keyboard');
    }
    assert.equal(await cursor(), before);
  });

  await t.test('Save project writes only what has changed, or is not as it was on disk', async () => {
    const left = fs.statSync(path.join(dir, 'left-project.wav')).mtimeMs;
    await page.keyboard.press('Control+S');
    let s = await until(page, /^Saved the project Steps/);
    assert.equal(s.status, 'Saved the project Steps: 3 sounds, right-project.wav and right_2-project.wav written, and right.wav copied in.');
    assert.equal(s.unsaved, false);
    assert.equal(fs.statSync(path.join(dir, 'left-project.wav')).mtimeMs, left, 'the one that had not changed is left alone');
    assert.deepEqual(sorted(dir), ['left-project.wav', 'project.json', 'right-project.wav', 'right.wav', 'right_2-project.wav']);
    const data = steps();
    assert.deepEqual([data.nextId, data.shown], [4, 2]);
    assert.deepEqual(data.sounds.map((one) => [one.id, one.name, one.samples, one.source && one.source.name, one.edit]), [
      [1, 'left.wav', 4000, null, print(dir, 'left-project.wav')],
      [2, 'right.wav', 3000, 'right.wav', print(dir, 'right-project.wav')],
      [3, 'right_2.wav', 2500, 'right.wav', print(dir, 'right_2-project.wav')],
    ]);
    await page.keyboard.press('Control+S');
    s = await until(page, /none of them changed/);
    assert.equal(s.status, 'Saved the project Steps: 3 sounds, none of them changed.');
    // Something else has written over one of them: that file is left alone, and the sound gets a new one.
    const good = print(dir, 'left-project.wav');
    writeWav(path.join(dir, 'left-project.wav'), [tone(10, 8000, 100)], 8000);
    const theirs = print(dir, 'left-project.wav');
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Steps: 3 sounds, left-project-2\.wav written\.$/);
    assert.deepEqual(print(dir, 'left-project.wav'), theirs);
    assert.deepEqual([print(dir, 'left-project-2.wav').sha256, steps().sounds[0].edit.name], [good.sha256, 'left-project-2.wav']);
    // One that is gone is written again under its own name.
    fs.rmSync(path.join(dir, 'left-project-2.wav'));
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Steps: 3 sounds, left-project-2\.wav written\.$/);
  });

  await t.test('closing a sound takes it out of the project at the next save, its files stay, and its id is not used again', async () => {
    await tab('right_2.wav');
    await page.click('.sound-tab.shown .close');
    let s = await until(page, /^Closed right_2\.wav\. It leaves Steps at the next save\. Its files stay there\.$/);
    assert.equal(s.name, 'right.wav', 'the one before the last is shown');
    assert.equal(s.unsaved, true);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Steps: 2 sounds, none of them changed, and 1 sound taken out\.$/);
    assert.equal(fs.existsSync(path.join(dir, 'right_2-project.wav')), true);
    await page.click('#btn-duplicate');
    await until(page, /^Made right_2\.wav$/);
    await page.keyboard.press('Control+S');
    s = await until(page, /right_2-project/);
    assert.equal(s.status, 'Saved the project Steps: 3 sounds, right_2-project-2.wav written.', 'and the closed one\'s file is not written over');
    assert.deepEqual(steps().sounds.map((one) => one.id), [1, 2, 4]);
  });

  await t.test('a project opens with all its sounds, the same one shown, and one that is missing does not stop the others', async () => {
    await openWave(page, 'Steps');
    assert.deepEqual(await tabs(), ['left.wav', 'right.wav', 'right_2.wav <']);
    assert.equal((await now(page)).unsaved, false);
    const before = steps();
    fs.renameSync(path.join(dir, 'left-project-2.wav'), path.join(work, 'left-away.wav'));
    await openWave(page, 'Steps');
    let s = await now(page);
    assert.equal(s.status, 'Opened the project Steps: the edited sound left-project-2.wav is missing.');
    assert.equal(s.error, true);
    assert.deepEqual(await tabs(), ['left.wav', 'right.wav', 'right_2.wav <']);
    await tab('left.wav');
    s = await now(page);
    assert.deepEqual([s.name, s.length, s.unsaved], ['left.wav', 0, false]);
    assert.equal(await page.textContent('#drop-hint'), 'The files of this sound are missing: the edited sound left-project-2.wav is missing. Put them back in the project\'s audio folder and open the project again, or close the sound.');
    assert.equal(await page.isDisabled('#btn-play'), true);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Steps: 3 sounds, none of them changed\.$/);
    assert.deepEqual(steps(), { ...before, shown: 1 }, 'what the project says about it is kept');
    // In another project there is nothing to write for it.
    await page.keyboard.press('Control+Shift+S');
    await newProject(page, 'Steps two');
    s = await until(page, /^Saved the project Steps two/);
    assert.equal(s.status, 'Saved the project Steps two: 2 sounds, right-project.wav and right_2-project.wav written, and right.wav copied in. left.wav is missing, so it was left out.');
    fs.renameSync(path.join(work, 'left-away.wav'), path.join(dir, 'left-project-2.wav'));
    await openWave(page, 'Steps');
    assert.equal((await now(page)).length, 4000, 'and when its file is back, so is the sound');
  });

  await t.test('Open project asks first when there is unsaved work, and Cancel and a save that fails stay', async () => {
    const asked = async (button) => {
      await page.keyboard.press('Control+Shift+O');
      await pickProject(page, 'Beep');
      await page.waitForSelector('#leave-box[open]');
      assert.equal(await page.textContent('#leave-box h2'), 'Save changes before opening Beep?');
      await page.click('#btn-leave-' + button);
    };
    const reverse = async () => {
      await page.evaluate(() => window.AudioEditor.select(0, 500));
      await page.click('#btn-reverse');
      await until(page, /^Reverse done/);
      assert.equal((await now(page)).unsaved, true);
    };
    await reverse();
    const before = steps();
    await asked('cancel');
    let s = await until(page, /^Open project cancelled$/);
    assert.deepEqual([s.project, s.unsaved], ['Steps', true]);
    assert.deepEqual(steps(), before);
    // Save saves where the work belongs, and then the other one opens.
    await asked('save');
    s = await until(page, /^Opened the project Beep/);
    assert.equal(s.project, 'Beep');
    assert.notDeepEqual(steps(), before);
    // Don't save leaves the project as it was. The change is an undo away until something else is done.
    await page.click('#wave', { position: { x: 30, y: 60 } });
    await page.keyboard.press('Control+Z');
    await until(page, /^Undo: back in Steps$/);
    await reverse();
    const kept = steps();
    await asked('discard');
    await until(page, /^Opened the project Beep/);
    assert.deepEqual(steps(), kept);
    await page.click('#wave', { position: { x: 30, y: 60 } });
    await page.keyboard.press('Control+Z');
    s = await until(page, /^Undo: back in Steps$/);
    assert.equal(s.unsaved, true);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Steps: 3 sounds/);
  });

  await t.test('a file of a closed sound is never written over, also when its original is opened again', async () => {
    const original = path.join(work, 'step.wav');
    writeWav(original, [tone(4000, 8000, 700)], 8000);
    const folder = path.join(projects, 'Over', 'audio');
    fs.mkdirSync(path.join(projects, 'Over'));
    await openWave(page, 'Over');
    const cutAndSave = async () => {
      await page.evaluate(() => window.AudioEditor.select(0, 1500));
      await page.click('#btn-delete');
      await until(page, /^Delete done/);
      await page.keyboard.press('Control+S');
      await until(page, /^Saved the project Over/);
    };
    await open('step.wav', 700);
    await cutAndSave();
    const edit = print(folder, 'step-project.wav');
    await page.keyboard.press('Control+W');
    await until(page, /^Closed step\.wav/);
    await open('step.wav', 700);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Over/);
    assert.deepEqual(print(folder, 'step-project.wav'), edit, 'the edit that was saved is still there');
    // A changed copy that is closed, and then another copy with the same name.
    await page.click('#btn-duplicate');
    await cutAndSave();
    const copy = print(folder, 'step_2-project.wav');
    await page.keyboard.press('Control+W');
    await until(page, /^Closed step_2\.wav/);
    await page.click('#btn-duplicate');
    await until(page, /^Made step_2\.wav$/);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Over: 2 sounds, step_2-project-2\.wav written, and 1 sound taken out\.$/);
    assert.deepEqual(print(folder, 'step_2-project.wav'), copy);
    await openWave(page, 'Steps');
  });

  await t.test('a project that did not open, or that something else has saved, is not replaced without a question', async () => {
    const folder = path.join(projects, 'Broken', 'audio'), file = path.join(folder, 'project.json');
    fs.mkdirSync(folder, { recursive: true });
    const gone = { name: 'x-project.wav', size: 1, sha256: 'a'.repeat(64) };
    const good = JSON.stringify({ app: 'wave', version: 2, nextId: 4, shown: 1, sounds: [1, 2, 3].map((id) => ({ id, name: id + '.wav', source: null, edit: { ...gone, name: id + '-project.wav' } })) });
    const saveIsStopped = async (pattern) => {
      const before = fs.readFileSync(file);
      await page.keyboard.press('Control+S');
      await until(page, pattern);
      assert.deepEqual(fs.readFileSync(file), before);
    };
    const saveAsks = async (title) => {
      const before = fs.readFileSync(file);
      await page.keyboard.press('Control+S');
      await page.waitForSelector('#replace-box');
      assert.equal(await page.textContent('#replace-box h2'), title);
      await page.click('#btn-replace-no');
      await until(page, /^Save project cancelled$/);
      assert.deepEqual(fs.readFileSync(file), before);
    };
    for (const [content, opens] of [[good, /^Could not open/], ['{"app":"wave","version":2,"sounds":[{}]}', /^Could not open/]]) {
      fs.writeFileSync(file, content);
      await openWave(page, 'Broken');
      await until(page, opens);
      await open('right.wav', 500);
      await saveAsks('Replace what Wave has in Broken?');
    }
    // One that cannot be read at all may have anything in it.
    fs.writeFileSync(file, '{"app":"wave", half a fi');
    await saveIsStopped(/^Save project failed: project\.json in Broken cannot be read/);
    // Replace puts this work there. After that it belongs there, until something else saves it.
    fs.writeFileSync(file, good);
    await page.keyboard.press('Control+S');
    await page.click('#btn-replace-yes');
    await until(page, /^Saved the project Broken/);
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Broken/);
    fs.writeFileSync(file, good);
    await saveAsks('Replace what has changed in Broken?');
    await openWave(page, 'Steps');
  });

  await t.test('a sound whose name cannot be a file name is saved, and so are the others', async () => {
    fs.mkdirSync(path.join(projects, 'Names'));
    await openWave(page, 'Names');
    await page.evaluate(() => { for (const name of ['kick.wav', 'loop~120bpm.wav', 'a:b.wav']) window.AudioEditor.setDoc([new Float32Array(100).fill(0.1)], 8000, name); });
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Names: 3 sounds/);
    assert.deepEqual(sorted(path.join(projects, 'Names', 'audio')), ['a-b-project.wav', 'kick-project.wav', 'loop-120bpm-project.wav', 'project.json']);
    await openWave(page, 'Names');
    assert.deepEqual(await tabs(), ['kick.wav', 'loop~120bpm.wav', 'a:b.wav <']);
    await openWave(page, 'Steps');
  });

  await t.test('several files open at once, and a file that cannot be read is said', async () => {
    const bad = path.join(work, 'bad.wav');
    fs.writeFileSync(bad, 'not a sound');
    for (const name of ['one.wav', 'two.wav']) writeWav(path.join(work, name), [tone(100, 8000, 300)], 8000);
    await answerDialogs(app, { paths: ['one.wav', 'bad.wav', 'two.wav'].map((name) => path.join(work, name)) });
    await page.keyboard.press('Control+O');
    const s = await until(page, /^Loaded 2 sounds/);
    assert.match(s.status, /^Loaded 2 sounds\. Could not read bad\.wav: /);
    assert.deepEqual([s.error, s.name], [true, 'two.wav']);
    assert.deepEqual((await tabs()).slice(-2), ['one.wav', 'two.wav <']);
    for (let k = 0; k < 2; k++) { await page.keyboard.press('Control+W'); await until(page, /^Closed/); }
  });

  await t.test('Ctrl+Tab goes between the sounds, and the list has them all', async () => {
    const shown = async () => (await now(page)).name;
    const first = await shown();
    await page.keyboard.press('Control+Tab');
    assert.notEqual(await shown(), first);
    await page.keyboard.press('Control+Shift+Tab');
    assert.equal(await shown(), first);
    assert.deepEqual(await page.$$eval('#sound-list option', (all) => all.map((one) => one.textContent)), ['1. left.wav', '2. right.wav', '3. right_2.wav']);
    await page.selectOption('#sound-list', { label: '1. left.wav' });
    assert.equal(await shown(), 'left.wav');
    // With the keyboard in the row, it goes with the sound that is shown, so that Delete closes the one it is on (UX review
    // 2026-12-06-4, M5).
    await page.focus('.sound-tab.shown [role="tab"]');
    for (const key of ['Control+Tab', 'Control+Tab', 'Control+Shift+Tab']) {
      await page.keyboard.press(key);
      assert.ok(await page.evaluate(() => document.activeElement === document.querySelector('.sound-tab.shown [role="tab"]')), key + ' to ' + await shown());
    }
    await page.evaluate(() => document.activeElement.blur());
  });

  await t.test('after a click on a tab the keys are the sound\'s; with the keyboard they are the row\'s, and Delete closes', async () => {
    await tab('right.wav');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY');
    const before = await page.evaluate(() => window.AudioEditor.state.cursor);
    await page.keyboard.press('ArrowRight');
    const s = await now(page);
    assert.equal(s.name, 'right.wav');
    assert.ok((await page.evaluate(() => window.AudioEditor.state.cursor)) > before);
    // One stop for Tab in the row of tabs, whatever the number of sounds.
    assert.deepEqual(await page.$$eval('#tabs button', (all) => all.filter((one) => one.tabIndex === 0).map((one) => one.textContent)), ['right.wav']);
    await page.click('#btn-duplicate');
    await until(page, /^Made right_3\.wav$/);
    await page.focus('.sound-tab.shown [role="tab"]');
    await page.keyboard.press('Delete');
    await page.click('#btn-leave-cancel');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'right_3.wav', 'Cancel gives the keyboard back to the tab');
    await page.keyboard.press('Delete');
    await page.click('#btn-leave-discard');
    await until(page, /^Closed right_3\.wav$/);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-selected')), 'true');
  });

  await t.test('with many sounds no tab moves, the row stays where it is scrolled, and the status is one line', async () => {
    const opened = await page.evaluate(() => {
      for (let k = 1; k <= 30; k++) window.AudioEditor.setDoc([new Float32Array(800).fill(0.1)], 8000, 'footstep_gravel_' + k + '.wav', { opened: true });
      return window.AudioEditor.state.work.sounds.length;
    });
    assert.equal(opened, 33);
    const look = () => page.evaluate(() => {
      const row = document.getElementById('tabs');
      return { left: row.scrollLeft, widths: [...new Set([...row.children].map((one) => one.offsetWidth))], footer: document.getElementById('status').offsetHeight, play: document.getElementById('btn-play').getBoundingClientRect().y };
    });
    await page.evaluate(() => { document.getElementById('tabs').scrollLeft = 1000; });
    const before = await look();
    assert.equal(before.widths.length, 1);
    await page.click('#btn-reverse');
    await until(page, /^Reverse done/);
    assert.deepEqual(await look(), before, 'an edit moves nothing');
    const name = await page.evaluate(() => {
      const row = document.getElementById('tabs').getBoundingClientRect();
      const box = [...document.querySelectorAll('.sound-tab')].find((one) => one.getBoundingClientRect().x > row.x + 200);
      window.scrollWas = document.getElementById('tabs').scrollLeft;
      window.crossAt = box.querySelector('.close').getBoundingClientRect().toJSON();
      return box.querySelector('[role="tab"]').textContent;
    });
    const at = await page.evaluate(() => [window.crossAt.x + 10, window.crossAt.y + 10]);
    await page.mouse.click(...at);
    await until(page, new RegExp('^Closed ' + name.replace('.', '\\.')));
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, at), 'close ic-only ic-x', 'the next cross is under the pointer');
    assert.equal(await page.evaluate(() => document.getElementById('tabs').scrollLeft === window.scrollWas), true);
    await page.evaluate(() => { document.getElementById('status').textContent = 'A very long message. '.repeat(200); });
    const long = await look();
    assert.deepEqual([long.footer, long.play], [before.footer, before.play]);
    assert.deepEqual(await page.$$eval('.sound-tab .end', (all) => all.slice(-2).map((one) => one.textContent)), ['l_29.wav', 'l_30.wav'], 'the names can be told apart');
    await openWave(page, 'Steps');
  });

  await t.test('undo after Open project goes back only until something is done there', async () => {
    const go = async (name) => {
      await page.keyboard.press('Control+Shift+O');
      await pickProject(page, name);
      await until(page, new RegExp('^Opened the project ' + name + '\\.$'));
      await page.click('#wave', { position: { x: 30, y: 60 } });
    };
    await go('Beep');
    await page.keyboard.press('Control+Z');
    assert.equal((await until(page, /^Undo: back in Steps$/)).project, 'Steps');
    assert.deepEqual(await tabs(), ['left.wav <', 'right.wav', 'right_2.wav']);
    await page.keyboard.press('Control+Y');
    assert.equal((await until(page, /^Redo: back in Beep$/)).project, 'Beep');
    await page.keyboard.press('Control+A');
    await page.click('#btn-reverse');
    await until(page, /^Reverse done/);
    await page.keyboard.press('Control+Z');
    await until(page, /^Undo$/);
    // Something has been done in Beep, so one Ctrl+Z too many does not leave it, also when it has been saved.
    assert.equal(await page.isDisabled('#btn-undo'), true);
    await page.keyboard.press('Control+Z');
    assert.equal((await now(page)).project, 'Beep');
    await page.keyboard.press('Control+S');
    await until(page, /^Saved the project Beep/);
    await page.keyboard.press('Control+Z');
    assert.equal((await now(page)).project, 'Beep');
  });

  await t.test('a project from a newer Wave is neither opened nor written over', async () => {
    const file = path.join(projects, 'Newer', 'audio', 'project.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"app":"wave","version":3,"sounds":[]}');
    await page.keyboard.press('Control+Shift+O');
    await pickProject(page, 'Newer');
    let s = await until(page, /^Could not open/);
    assert.equal(s.status, 'Could not open the project Newer: project.json was saved by a newer version of Wave');
    assert.equal(s.project, 'Beep');
    await page.keyboard.press('Control+Shift+S');
    await pickProject(page, 'Newer');
    s = await until(page, /^Save project failed/); // and it does not even ask
    assert.equal(s.status, 'Save project failed: project.json was saved by a newer version of Wave');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"app":"wave","version":3,"sounds":[]}');
  });

  await t.test('a project with nothing from Wave is remembered for Save', async () => {
    fs.mkdirSync(path.join(projects, 'Empty'));
    await openWave(page, 'Empty');
    const s = await now(page);
    assert.equal(s.status, 'The project Empty has nothing from Wave yet. Save project saves what is open here there.');
    assert.equal(s.project, 'Empty');
    assert.equal(s.length, 0);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

test('Wave with no project: Rename, the names exports get, and Every sound into a folder', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-wave-'));
  const projects = path.join(work, 'projects');
  const out = path.join(work, 'out');
  fs.mkdirSync(projects);
  fs.mkdirSync(out);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await answerDialogs(app, {});
  await openWave(page);
  if (!(await page.evaluate(() => window.AudioEditor.state.ffmpeg))) {
    t.skip('FFmpeg is not installed here');
    return;
  }
  const take = path.join(work, 'take3.wav');
  writeWav(take, [tone(4410, 44100, 440)], 44100);
  // The save dialog answers with a new file in `out`, and keeps what it was asked.
  const answerSave = () => app.evaluate(({ dialog }, dir) => {
    let n = 0;
    dialog.showSaveDialog = async (win, options) => { globalThis.__save = options; return { canceled: false, filePath: dir + '\\saved-' + (++n) + '.wav' }; };
  }, out);
  const tabBox = page.locator('.sound-tab.shown input.rename');
  const focused = () => page.evaluate(() => document.activeElement && (document.activeElement.getAttribute('role') || document.activeElement.tagName));
  const suggested = async () => (await app.evaluate(() => globalThis.__save.defaultPath)).split(/[\\/]/).pop();

  await t.test('an opened file exports with -edit; renamed in its tab, it exports with the new name', async () => {
    await answerDialogs(app, { paths: [take] });
    await page.keyboard.press('Control+O');
    await until(page, /^Loaded take3\.wav/);
    await answerSave();
    await page.click('#btn-export-wav');
    await until(page, /^Exported/);
    assert.equal(await suggested(), 'take3-edit.wav', 'not the name of the file it came from');
    await page.dblclick('.sound-tab.shown [role="tab"]');
    assert.equal(await tabBox.inputValue(), 'take3', 'the name without its ending');
    assert.equal(await focused(), 'INPUT');
    await page.keyboard.type('coin:pickup'); // the name is selected, so it is replaced
    await page.keyboard.press('Enter');
    const s = await until(page, /^Renamed/);
    assert.equal(s.name, 'coin-pickup.wav');
    assert.equal(s.status, 'Renamed take3.wav to coin-pickup.wav.');
    assert.deepEqual([await tabBox.count(), await focused()], [0, 'tab'], 'the box is gone, and the keys are the tab\'s');
    assert.equal(await page.textContent('#file-name'), 'coin-pickup.wav');
    await page.click('#btn-export-wav');
    await until(page, /^Exported/);
    assert.equal(await suggested(), 'coin-pickup.wav');
  });

  await t.test('Escape keeps the old name, another sound\'s name gets a number, and an empty one is refused', async () => {
    await page.click('#btn-rename');
    await page.keyboard.type('nope');
    await page.keyboard.press('Escape');
    assert.deepEqual([(await now(page)).name, await tabBox.count()], ['coin-pickup.wav', 0]);
    await page.evaluate(() => window.AudioEditor.setDoc([new Float32Array(800).fill(0.2)], 8000, 'door.wav'));
    await page.click('#btn-rename');
    await page.keyboard.type('coin-pickup.WAV');
    await page.keyboard.press('Enter');
    let s = await until(page, /^Renamed/);
    assert.equal(s.status, 'Renamed door.wav to coin-pickup_2.wav, since another sound is called coin-pickup.wav.');
    await page.click('#btn-rename');
    await page.keyboard.press('Delete');
    await page.click('#wave', { position: { x: 400, y: 120 } }); // leaving the box takes what is in it
    s = await until(page, /^A sound needs/);
    assert.deepEqual([s.status, s.error, s.name], ['A sound needs a name: coin-pickup_2.wav kept its own.', true, 'coin-pickup_2.wav']);
    // A mode key takes a name half typed first, and the box is not left behind.
    await page.click('#btn-rename');
    await page.keyboard.type('door');
    await page.keyboard.press('F3');
    await page.waitForFunction(() => window.AudioEditor.state.mode === 'compose');
    await page.keyboard.press('F2');
    await page.waitForFunction(() => window.AudioEditor.state.mode === 'edit');
    assert.deepEqual([(await now(page)).name, await tabBox.count()], ['door.wav', 0]);
  });

  await t.test('Rename looks as Duplicate does, and a middle click while a name is typed takes it first', async () => {
    // As the tabs beside them: as high, flat, with a seam (UX review 2026-12-06-4, M4). The mouse is not over either.
    await page.mouse.move(600, 400);
    const looks = await page.evaluate(() => ['btn-rename', 'btn-duplicate'].map((id) => {
      const el = document.getElementById(id), { top, height } = el.getBoundingClientRect(), s = getComputedStyle(el);
      return [Math.round(top), Math.round(height), s.backgroundColor, s.borderLeft, s.borderBottomWidth];
    }));
    assert.deepEqual(looks[0], looks[1]);
    // The box asks about the sound by the name it has just been given (L6).
    await page.click('#btn-rename');
    await page.keyboard.type('middle');
    await page.click('.sound-tab.shown', { button: 'middle' });
    await page.waitForSelector('#leave-box[open]');
    assert.equal(await page.textContent('#leave-box h2'), 'Save changes before closing middle.wav?');
    await page.click('#btn-leave-cancel');
    assert.deepEqual([(await now(page)).name, await tabBox.count()], ['middle.wav', 0]);
    await page.click('#btn-rename');
    await page.keyboard.type('door.ogg'); // as the next test has it, and an ending Wave opens is left out (L5)
    await page.keyboard.press('Enter');
    await until(page, /^Renamed middle\.wav to door\.wav\. The ending stays \.wav\.$/);
  });

  await t.test('Its selection only while there is one, and Every sound into a folder, never over a file', async () => {
    await page.evaluate(() => window.AudioEditor.select(0, 100));
    await page.selectOption('#export-what', 'selection');
    await page.click('#wave', { position: { x: 400, y: 120 } }); // a click lets go of the selection
    await page.waitForFunction(() => !window.AudioEditor.state.sel);
    assert.deepEqual([await page.inputValue('#export-what'), await page.isDisabled('#export-what option[value="selection"]')], ['sound', true]);
    await page.selectOption('#export-what', 'all');
    await answerDialogs(app, { paths: [out] });
    await page.click('#btn-export-ogg');
    let s = await until(page, /^Export/);
    assert.equal(s.status, 'Exported 2 sounds as OGG in ' + out + '.');
    const oggs = () => sorted(out).filter((f) => f.endsWith('.ogg'));
    assert.deepEqual(oggs(), ['coin-pickup.ogg', 'door.ogg']);
    await page.click('#btn-export-ogg');
    s = await until(page, /^Export/);
    assert.equal(s.status, 'Exported 2 sounds as OGG in ' + out + '. 2 names were taken, so they got a number.');
    assert.deepEqual(oggs(), ['coin-pickup-2.ogg', 'coin-pickup.ogg', 'door-2.ogg', 'door.ogg']);
    assert.equal((await now(page)).unsaved, false, 'every sound exported whole counts as saved');
    await answerDialogs(app, {});
    await page.click('#btn-export-wav');
    s = await until(page, /^Export/);
    assert.equal(s.status, 'Export cancelled');
    await page.selectOption('#export-what', 'sound');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

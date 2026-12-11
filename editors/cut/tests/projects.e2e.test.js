'use strict';
// Cut's files and projects in the real app under Playwright: Open file through
// the main process's dialog (answered by the test), Save project with its
// copies and fingerprints, exports into the project that never replace a file,
// Ogg Theora, the frame shown as an export, Open project with a missing and a
// changed file, non-MP4 videos through FFmpeg and without it, an old Video
// Editor project, and the warning before unsaved work is left.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, answerDialogs, answerLeave } = require('../../../tests/helpers/app.js');
const FF = require('../../../main/ffmpeg.js');

const fixture = (name) => path.join(__dirname, 'fixtures', name);
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tools = FF.locate(null);

// The folders on disk: Forge's output folder, another folder with a file of the
// same name, and the projects folder.
function makeWork() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-cut-'));
  const dirs = { work, forge: path.join(work, 'forge'), other: path.join(work, 'other'), projects: path.join(work, 'projects') };
  for (const dir of [dirs.forge, dirs.other, dirs.projects]) fs.mkdirSync(dir);
  fs.copyFileSync(fixture('testsrc-12f-16fps.mp4'), path.join(dirs.forge, 'a.mp4'));
  fs.copyFileSync(fixture('testsrc-7f-24fps.mp4'), path.join(dirs.forge, 'b.mp4'));
  fs.copyFileSync(fixture('commented-3f.mp4'), path.join(dirs.other, 'a.mp4'));
  return dirs;
}

// Video files Chromium plays but Cut's reader does not (WebM), and one it does not play at all (AVI).
async function makeOtherVideos(dir) {
  await FF.run(tools.ffmpeg, ['-v', 'error', '-y', '-i', fixture('testsrc-12f-16fps.mp4'), '-c:v', 'libvpx-vp9', '-b:v', '200k', path.join(dir, 'c.webm')]);
  await FF.run(tools.ffmpeg, ['-v', 'error', '-y', '-i', fixture('testsrc-7f-24fps.mp4'), '-c:v', 'mpeg4', '-q:v', '3', path.join(dir, 'd.avi')]);
}

// What the page shows and holds, for the checks.
const cut = (page) => page.evaluate(() => ({
  clips: window.VideoEditor.state.clips.map((c) => c.source.name + ' ' + c.first + '-' + c.last),
  paths: window.VideoEditor.state.clips.map((c) => c.source.path),
  frames: window.VideoEditor.state.clips.map((c) => c.source.frames.length),
  guessed: window.VideoEditor.state.clips.map((c) => !!c.source.guessed),
  unsaved: window.VideoEditor.unsaved(),
  project: document.getElementById('project-name').textContent,
  address: location.search,
  status: document.getElementById('status').textContent,
}));

// Clicks from inside the page, so that Playwright never waits for a page change.
const click = (page, id) => page.evaluate((el) => setTimeout(() => document.getElementById(el).click()), id);
// Waits until the status line says `re` and the page is no longer busy.
async function settled(page, re) {
  await page.waitForFunction((source) => !window.VideoEditor.state.busy
    && new RegExp(source).test(document.getElementById('status').textContent), re.source, { timeout: 60000 });
  return page.textContent('#status');
}
async function openCut(page) {
  await page.click('#open-cut');
  await page.waitForURL('**/editors/cut/index.html');
  await page.evaluate(() => window.VideoEditor.ready);
}
const pickFormat = (page, value) => page.evaluate((v) => {
  const select = document.getElementById('export-format');
  select.value = v;
  select.dispatchEvent(new Event('change'));
}, value);

test('Cut: files and projects', async (t) => {
  const dirs = makeWork();
  if (tools) await makeOtherVideos(dirs.forge);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: dirs.projects } });
  t.after(async () => { await close(); fs.rmSync(dirs.work, { recursive: true, force: true }); });
  const video = path.join(dirs.projects, 'Ada laughing', 'video');
  // Leaving with unsaved work is answered Leave without a real box, whatever goes wrong below.
  await answerLeave(app, 0);
  await openCut(page);

  await t.test('Open file reads the clips through the dialog and keeps their paths; a freshly opened sequence is not unsaved', async () => {
    assert.equal((await cut(page)).project, 'No project');
    await answerDialogs(app, { paths: [path.join(dirs.forge, 'a.mp4'), path.join(dirs.forge, 'b.mp4')] });
    await click(page, 'btn-open');
    assert.match(await settled(page, /^Added/), /^Added 2 clips$/);
    const now = await cut(page);
    assert.deepEqual(now.clips, ['a.mp4 0-11', 'b.mp4 0-6']);
    assert.deepEqual(now.paths, [path.join(dirs.forge, 'a.mp4'), path.join(dirs.forge, 'b.mp4')]);
    assert.equal(now.unsaved, false);
  });

  await t.test('a change makes the sequence unsaved', async () => {
    await page.fill('#trim-last', '10');
    await page.press('#trim-last', 'Enter');
    assert.deepEqual((await cut(page)).clips, ['a.mp4 0-9', 'b.mp4 0-6']);
    assert.equal((await cut(page)).unsaved, true);
  });

  await t.test('Ctrl+S with no project asks for one, copies the clips in and writes project.json with fingerprints', async () => {
    await page.keyboard.press('Control+S');
    await page.waitForSelector('dialog.kajiba-dialog[open]');
    assert.equal(await page.textContent('dialog.kajiba-dialog h2'), 'Save to which project?');
    await page.fill('dialog.kajiba-dialog input[type="text"]', 'Ada laughing');
    await page.click('dialog.kajiba-dialog button[type="submit"]');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada laughing: 2 clips, copied in a.mp4, b.mp4');
    assert.deepEqual(fs.readdirSync(video).sort(), ['a.mp4', 'b.mp4', 'project.json']);
    const json = JSON.parse(fs.readFileSync(path.join(video, 'project.json'), 'utf8'));
    assert.deepEqual([json.app, json.version, json.fps, json.crop], ['cut', 2, 16, null]);
    assert.deepEqual(json.clips.map((c) => [c.file.name, c.file.size, c.file.sha256, c.frames, c.first, c.last]), [
      ['a.mp4', fs.statSync(path.join(dirs.forge, 'a.mp4')).size, sha(path.join(dirs.forge, 'a.mp4')), 12, 0, 9],
      ['b.mp4', fs.statSync(path.join(dirs.forge, 'b.mp4')).size, sha(path.join(dirs.forge, 'b.mp4')), 7, 0, 6],
    ]);
    const now = await cut(page);
    assert.deepEqual(now.paths, [path.join(video, 'a.mp4'), path.join(video, 'b.mp4')], 'later saves start from the copies, which are the same files');
    assert.equal(now.project, 'Ada laughing');
    assert.equal(now.address, '?project=Ada+laughing');
    assert.equal(now.unsaved, false);
  });

  await t.test('another file of the same name is copied in beside it; a file already there is not copied again', async () => {
    const before = fs.statSync(path.join(video, 'a.mp4')).mtimeMs;
    await answerDialogs(app, { paths: [path.join(dirs.other, 'a.mp4')] });
    await page.keyboard.press('Control+O');
    await settled(page, /^Added 1 clip/);
    assert.equal((await cut(page)).unsaved, true, 'a clip added to a sequence is a change');
    await page.keyboard.press('Control+S');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada laughing: 3 clips, copied in a-2.mp4');
    assert.deepEqual(fs.readdirSync(video).sort(), ['a-2.mp4', 'a.mp4', 'b.mp4', 'project.json']);
    assert.equal(fs.statSync(path.join(video, 'a.mp4')).mtimeMs, before);
    const json = JSON.parse(fs.readFileSync(path.join(video, 'project.json'), 'utf8'));
    assert.deepEqual(json.clips.map((c) => c.file.name), ['a.mp4', 'b.mp4', 'a-2.mp4']);
    assert.equal(json.clips[2].file.sha256, sha(path.join(dirs.other, 'a.mp4')));
    await page.keyboard.press('Control+S');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada laughing: 3 clips');
    assert.deepEqual(fs.readdirSync(video).sort(), ['a-2.mp4', 'a.mp4', 'b.mp4', 'project.json']);
  });

  await t.test('Export writes into the project with no dialog, and never over a file', async () => {
    await answerDialogs(app, {}); // a dialog would be cancelled: none must open
    await pickFormat(page, 'mp4');
    await page.keyboard.press('Control+Shift+E');
    assert.match(await settled(page, /^Export/), /^Exported a-edit\.mp4 in Ada laughing \(20 frames of 64 × 48 at 16 fps, /);
    await page.keyboard.press('Control+Shift+E');
    assert.match(await settled(page, /^Exported a-edit-2/), /^Exported a-edit-2\.mp4 in Ada laughing/);
    for (const name of ['a-edit.mp4', 'a-edit-2.mp4']) {
      const info = tools ? await FF.probe(tools, path.join(video, name)) : null;
      if (info) assert.deepEqual([info.frames, info.width, info.height], [20, 64, 48], name);
    }
  });

  await t.test('PNG files go into frames/<name>_1, then _2, in the project', async () => {
    await pickFormat(page, 'frames');
    assert.match(await page.textContent('#export-info'), /^20 PNG files of 64 × 48, a-0001\.png and up, in a new folder under frames in the project\.$/);
    for (const n of [1, 2]) {
      await page.keyboard.press('Control+Shift+E');
      await settled(page, new RegExp('^Exported 20 PNG files .*a_' + n));
      const dir = path.join(video, 'frames', 'a_' + n);
      const files = fs.readdirSync(dir).sort();
      assert.equal(files.length, 20);
      assert.deepEqual([files[0], files[19]], ['a-0001.png', 'a-0020.png']);
    }
  });

  await t.test('Ogg Theora: every frame, at the frame rate, cropped and scaled as every export is', { skip: !tools && 'FFmpeg is not here' }, async () => {
    await page.evaluate(() => {
      document.getElementById('crop-group').open = true;
      for (const [id, v] of [['crop-x', 8], ['crop-y', 4], ['crop-w', 40], ['crop-h', 24]]) document.getElementById(id).value = String(v);
      document.getElementById('crop-h').dispatchEvent(new Event('change'));
      const scale = document.getElementById('export-scale');
      scale.value = '0.5';
      scale.dispatchEvent(new Event('change'));
    });
    await pickFormat(page, 'ogv');
    assert.match(await page.textContent('#export-info'), /^20 frames of 20 × 12 at 16 fps, Theora, which Redot plays\.$/);
    await page.keyboard.press('Control+Shift+E');
    assert.match(await settled(page, /^Export/), /^Exported a-edit\.ogv in Ada laughing \(20 frames of 20 × 12 at 16 fps, Theora, /);
    // Theora writes a frame that repeats the one before as an empty packet,
    // which a decoder shows as the same picture for one more frame: ffprobe's
    // decoded-frame count is then lower, so the frames are counted as packets,
    // and the length must be 20 frames at 16 fps.
    const ogv = path.join(video, 'a-edit.ogv');
    const info = await FF.probe(tools, ogv);
    const { stdout } = await FF.run(tools.ffprobe, ['-v', 'error', '-count_packets', '-show_entries', 'stream=nb_read_packets,r_frame_rate,codec_name', '-of', 'json', ogv]);
    const stream = JSON.parse(stdout.toString('utf8')).streams[0];
    assert.deepEqual([stream.codec_name, Number(stream.nb_read_packets), stream.r_frame_rate], ['theora', 20, '16/1']);
    assert.deepEqual([info.fps, info.width, info.height, info.seconds], [16, 20, 12, 1.25]);
    assert.equal(fs.readFileSync(path.join(video, 'a-edit.ogv')).subarray(0, 4).toString('latin1'), 'OggS');
    // The picture is what every export draws: the PNG files export of the same
    // sequence, frame by frame, through the same 4:2:0 colour as Theora's.
    await pickFormat(page, 'frames');
    await page.keyboard.press('Control+Shift+E');
    await settled(page, /^Exported 20 PNG files of 20 × 12/);
    // fps=16 shows a repeated frame again where Theora stored an empty packet.
    const raw = async (input, frame) => (await FF.run(tools.ffmpeg, ['-v', 'error', '-i', input, '-vf', 'fps=16,select=eq(n\\,' + frame + '),format=yuv420p',
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])).stdout;
    for (const frame of [0, 12, 19]) {
      const a = await raw(ogv, frame);
      const b = await raw(path.join(video, 'frames', 'a_3', 'a-' + String(frame + 1).padStart(4, '0') + '.png'), 0);
      assert.equal(a.length, 20 * 12 * 3);
      let sum = 0;
      for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
      assert.ok(sum / a.length < 8, 'frame ' + (frame + 1) + ' is ' + (sum / a.length).toFixed(1) + ' levels off on average');
    }
    await page.evaluate(() => {
      const scale = document.getElementById('export-scale');
      scale.value = '1';
      scale.dispatchEvent(new Event('change'));
      document.getElementById('btn-crop-reset').click();
      document.getElementById('crop-group').open = false;
    });
  });

  await t.test('the frame shown is an export with a save dialog that starts in the project\'s image folder', async () => {
    const target = path.join(dirs.projects, 'Ada laughing', 'image', 'smile.png');
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async (win, options) => { globalThis.__saveOptions = options; return { canceled: false, filePath: file }; };
    }, target);
    await pickFormat(page, 'frame');
    assert.equal(await page.isDisabled('#export-scale'), true, 'a frame is saved at full size');
    await page.evaluate(() => window.VideoEditor.setPos(3));
    await page.keyboard.press('Control+Shift+E');
    assert.equal(await settled(page, /^Saved|^Could not/), 'Saved ' + target);
    const options = await app.evaluate(() => globalThis.__saveOptions);
    assert.equal(options.defaultPath, path.join(dirs.projects, 'Ada laughing', 'image', 'a-frame004.png'));
    assert.equal(fs.readFileSync(target).subarray(1, 4).toString('latin1'), 'PNG');
    await pickFormat(page, 'mp4');
  });

  await t.test('the project opens again from the start page\'s address, from its own folder', async () => {
    assert.equal((await cut(page)).unsaved, true, 'the crop was taken away after the last export');
    await page.keyboard.press('Control+S');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada laughing: 3 clips');
    assert.equal((await cut(page)).unsaved, false);
    await page.goto('kajiba://app/editors/cut/index.html?project=Ada%20laughing');
    await page.evaluate(() => window.VideoEditor.ready);
    const now = await cut(page);
    assert.match(now.status, /^Opened Ada laughing: 3 clips$/);
    assert.deepEqual(now.clips, ['a.mp4 0-9', 'b.mp4 0-6', 'a-2.mp4 0-2']);
    assert.deepEqual(now.paths, ['a.mp4', 'b.mp4', 'a-2.mp4'].map((f) => path.join(video, f)));
    assert.equal(now.unsaved, false);
    assert.equal(now.project, 'Ada laughing');
  });

  await t.test('Open project says which file is missing and which has changed, and opens the rest', async () => {
    fs.rmSync(path.join(video, 'a-2.mp4'));
    fs.appendFileSync(path.join(video, 'b.mp4'), Buffer.from([0]));
    await page.keyboard.press('Control+Shift+O');
    await page.waitForSelector('dialog.kajiba-dialog[open]');
    assert.equal(await page.textContent('dialog.kajiba-dialog h2'), 'Open which project?');
    assert.equal(await page.isHidden('dialog.kajiba-dialog form'), true, 'no new project when opening');
    await page.click('dialog.kajiba-dialog .kajiba-project-list button');
    assert.equal(await settled(page, /^Opened|^Could not/),
      'Opened Ada laughing: 1 clip. a-2.mp4 is missing from the project folder; b.mp4 has changed since the project was saved. Clips of those files were left out');
    assert.deepEqual((await cut(page)).clips, ['a.mp4 0-9']);
    assert.equal(await page.evaluate(() => document.getElementById('status').classList.contains('error')), true);
  });

  await t.test('with clips left out the sequence is unsaved, and Save project asks before it drops them', async () => {
    // Code review 2026-11-22: the next Ctrl+S wrote project.json without them, with no word.
    assert.equal((await cut(page)).unsaved, true);
    const saved = fs.readFileSync(path.join(video, 'project.json'));
    for (const answer of ['Escape', 'cancel']) {
      await page.keyboard.press('Control+S');
      await page.waitForSelector('#replace-box');
      assert.equal(await page.textContent('#replace-box h2'), 'Save Ada laughing without the clips left out?');
      if (answer === 'Escape') await page.keyboard.press('Escape');
      else await page.click('#btn-replace-no');
      assert.equal(await settled(page, /^Not saved/), 'Not saved');
      assert.deepEqual(fs.readFileSync(path.join(video, 'project.json')), saved, answer + ': the project keeps its clips');
    }
  });

  await t.test('a project.json opened with Open file opens as its project', async () => {
    await answerDialogs(app, { paths: [path.join(video, 'project.json')] });
    await page.keyboard.press('Control+O');
    assert.match(await settled(page, /^Opened|^Could not/), /^Opened Ada laughing: 1 clip\. a-2\.mp4 is missing/);
  });

  await t.test('a Video Editor project still opens by file name, with the videos opened after it', async () => {
    const old = path.join(dirs.forge, 'smile-project.json');
    fs.writeFileSync(old, JSON.stringify({ app: 'video-editor', version: 1, fps: 12, crop: null, clips: [
      { file: 'b.mp4', frames: 7, first: 1, last: 5, reverse: true },
      { file: 'a.mp4', frames: 12, first: 2, last: 8 },
    ] }));
    await answerDialogs(app, { paths: [old] });
    await page.keyboard.press('Control+O');
    // a.mp4 is a clip in the sequence already, and serves (as before Kajiba).
    assert.equal(await settled(page, /needs/), 'smile-project.json needs b.mp4. Add it with Open file, or drop it on the page.');
    assert.equal(await page.textContent('#btn-open-project'), 'Cancel project');
    await answerDialogs(app, { paths: [path.join(dirs.forge, 'a.mp4'), path.join(dirs.forge, 'b.mp4')] });
    await page.keyboard.press('Control+O');
    assert.equal(await settled(page, /^Opened/), 'Opened smile-project.json: 2 clips');
    const now = await cut(page);
    assert.deepEqual(now.clips, ['b.mp4 1-5', 'a.mp4 2-8']);
    assert.equal(await page.inputValue('#fps'), '12');
    assert.equal(now.project, 'Ada laughing', 'the project stays where Save goes');
  });

  await t.test('a video that is not an MP4 is read through FFmpeg, exactly; the original is what Save copies in', { skip: !tools && 'FFmpeg is not here' }, async () => {
    // a.mp4 again: a second source with the same content as the one in the sequence.
    await answerDialogs(app, { paths: [path.join(dirs.forge, 'c.webm'), path.join(dirs.forge, 'd.avi'), path.join(dirs.forge, 'a.mp4')] });
    await page.keyboard.press('Control+O');
    assert.equal(await settled(page, /^Added/), 'Added 3 clips. c.webm was read through FFmpeg. d.avi was read through FFmpeg');
    const now = await cut(page);
    assert.deepEqual(now.clips.slice(2), ['c.webm 0-11', 'd.avi 0-6', 'a.mp4 0-11']);
    assert.deepEqual(now.guessed.slice(2), [false, false, false]);
    await page.keyboard.press('Control+Shift+S');
    await page.waitForSelector('dialog.kajiba-dialog[open]');
    assert.equal(await page.textContent('dialog.kajiba-dialog h2'), 'Save as which project?');
    await page.fill('dialog.kajiba-dialog input[type="text"]', 'Ada blinks');
    await page.click('dialog.kajiba-dialog button[type="submit"]');
    assert.equal(await settled(page, /^Saved|^Could not/), 'Saved Ada blinks: 5 clips, copied in b.mp4, a.mp4, c.webm, d.avi');
    const blinks = path.join(dirs.projects, 'Ada blinks', 'video');
    assert.deepEqual(fs.readdirSync(blinks).sort(), ['a.mp4', 'b.mp4', 'c.webm', 'd.avi', 'project.json'], 'the same content once');
    assert.equal(sha(path.join(blinks, 'c.webm')), sha(path.join(dirs.forge, 'c.webm')), 'the WebM itself, not the MP4 made of it');
    assert.equal((await cut(page)).project, 'Ada blinks');
    await page.goto('kajiba://app/editors/cut/index.html?project=Ada%20blinks');
    await page.evaluate(() => window.VideoEditor.ready);
    assert.deepEqual((await cut(page)).clips, ['b.mp4 1-5', 'a.mp4 2-8', 'c.webm 0-11', 'd.avi 0-6', 'a.mp4 0-11']);
  });

  const pickProject = async (title, name) => {
    await page.waitForSelector('dialog.kajiba-dialog[open]');
    assert.equal(await page.textContent('dialog.kajiba-dialog h2'), title);
    // The name is in a span of its own in the row (shared/project-ui.js), matched exactly.
    await page.click('dialog.kajiba-dialog .kajiba-project-list button:has(.kajiba-project-name:text-is("' + name + '"))');
  };
  const json = (project) => fs.readFileSync(path.join(dirs.projects, project, 'video', 'project.json'), 'utf8');

  await t.test('undo across Open project brings back the project the sequence came from; redo the opened one', async () => {
    const before = (await cut(page)).clips;
    assert.equal(before.length, 5);
    await page.keyboard.press('Control+Shift+O');
    await pickProject('Open which project?', 'Ada laughing');
    await settled(page, /^Opened Ada laughing: 1 clip/);
    assert.equal((await cut(page)).project, 'Ada laughing');
    await page.keyboard.press('Control+Z');
    let now = await cut(page);
    assert.deepEqual(now.clips, before);
    assert.deepEqual([now.project, now.address, now.status], ['Ada blinks', '?project=Ada+blinks', 'Undo: back in Ada blinks']);
    const laughing = json('Ada laughing');
    await page.keyboard.press('Control+S');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada blinks: 5 clips');
    assert.equal(json('Ada laughing'), laughing, 'nothing saved where the undone opening was');
    await page.keyboard.press('Control+Y');
    now = await cut(page);
    assert.deepEqual([now.clips, now.project, now.status], [['a.mp4 0-9'], 'Ada laughing', 'Redo: back in Ada laughing']);
    // An ordinary undo step leaves the project alone.
    await page.keyboard.press('Delete');
    await page.keyboard.press('Control+Z');
    now = await cut(page);
    assert.deepEqual([now.clips, now.project, now.status], [['a.mp4 0-9'], 'Ada laughing', 'Undo']);
  });

  // docs/first-run.md: what is open stays, with no project; undo across it as across Open project.
  await t.test('Close project keeps the sequence with no project; undo brings the project back, redo closes it again', async () => {
    const saved = (await cut(page)).unsaved;
    await page.click('#menu-file > summary');
    await page.click('#btn-close-project');
    let now = await cut(page);
    assert.deepEqual([now.clips, now.project, now.address, now.unsaved], [['a.mp4 0-9'], 'No project', '', saved]);
    assert.equal(now.status, 'Closed the project Ada laughing. What is open stays open; Save project asks for a project');
    assert.equal(await page.isDisabled('#btn-close-project'), true, 'nothing to close now');
    await page.keyboard.press('Escape'); // the File menu
    await page.keyboard.press('Control+Z');
    now = await cut(page);
    assert.deepEqual([now.clips, now.project, now.address, now.status], [['a.mp4 0-9'], 'Ada laughing', '?project=Ada+laughing', 'Undo: back in Ada laughing']);
    await page.keyboard.press('Control+Y');
    now = await cut(page);
    assert.deepEqual([now.project, now.status], ['No project', 'Redo']);
    // Save project asks for one now; Escape saves nothing, and the project is not touched.
    const laughing = json('Ada laughing');
    await page.keyboard.press('Control+S');
    await page.waitForSelector('dialog.kajiba-dialog[open]');
    assert.equal(await page.textContent('dialog.kajiba-dialog h2'), 'Save to which project?');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.kajiba-dialog[open]', { state: 'detached' });
    assert.equal(json('Ada laughing'), laughing);
    await page.keyboard.press('Control+Z'); // the project again, for the steps after this one
    assert.equal((await cut(page)).project, 'Ada laughing');
  });

  await t.test('Save project as into a project that has a Cut sequence asks first; Cancel leaves both as they were', async () => {
    const blinks = json('Ada blinks');
    const laughing = json('Ada laughing');
    await page.keyboard.press('Control+Shift+S');
    await pickProject('Save as which project?', 'Ada blinks');
    await page.waitForSelector('#replace-box[open]');
    assert.equal(await page.textContent('#replace-box h2'), 'Replace the Cut sequence in Ada blinks?');
    await page.click('#btn-replace-no');
    assert.equal(await settled(page, /^Not saved/), 'Not saved');
    assert.deepEqual([json('Ada blinks'), json('Ada laughing')], [blinks, laughing]);
    assert.equal((await cut(page)).project, 'Ada laughing');
    await page.keyboard.press('Control+Shift+S');
    await pickProject('Save as which project?', 'Ada blinks');
    await page.waitForSelector('#replace-box[open]');
    await page.keyboard.press('Escape');
    assert.equal(await settled(page, /^Not saved/), 'Not saved');
    assert.equal(json('Ada blinks'), blinks);
    await page.keyboard.press('Control+Shift+S');
    await pickProject('Save as which project?', 'Ada blinks');
    await page.click('#btn-replace-yes');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada blinks: 1 clip');
    assert.deepEqual(JSON.parse(json('Ada blinks')).clips.map((c) => c.file.name), ['a.mp4']);
    assert.equal(json('Ada laughing'), laughing);
    assert.equal((await cut(page)).project, 'Ada blinks');
    // Into the current project it is a plain save: no question.
    await page.keyboard.press('Control+Shift+S');
    await pickProject('Save as which project?', 'Ada blinks');
    assert.equal(await settled(page, /^Saved/), 'Saved Ada blinks: 1 clip');
    assert.equal(await page.$('#replace-box'), null);
  });

  // Kajiba's own box (shared/leave.js), not Windows' (John, 2026-11-23).
  await t.test('leaving with unsaved changes asks first, in Kajiba\'s box; Cancel keeps the page', async () => {
    await page.fill('#fps', '20');
    await page.press('#fps', 'Enter');
    assert.equal((await cut(page)).unsaved, true);
    const asked = await app.evaluate(() => globalThis.__asked);
    assert.equal(asked, 0, 'nothing before asked: every page change before was saved work');
    await page.click('#btn-home');
    await page.waitForSelector('#leave-box[open]');
    assert.equal(await page.textContent('#leave-box h2'), 'Save changes before leaving?');
    await page.click('#btn-leave-cancel');
    assert.equal(await page.isVisible('#leave-box'), false);
    assert.equal(await app.evaluate(() => globalThis.__asked), 0, 'Windows\' box was not shown');
    assert.match(page.url(), /editors\/cut\/index\.html\?project=Ada(%20|\+)blinks$/);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

test('Cut without FFmpeg: works as before, and says so where it matters', { skip: !tools && 'FFmpeg is not here to make the files' }, async (t) => {
  const dirs = makeWork();
  await makeOtherVideos(dirs.forge);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: dirs.projects }, noFfmpeg: true });
  t.after(async () => { await close(); fs.rmSync(dirs.work, { recursive: true, force: true }); });
  await answerLeave(app, 0);
  await openCut(page);
  assert.equal(await page.evaluate(() => window.kajiba.media.available()), false);

  await t.test('a WebM is read with its frame count worked out, and an AVI is turned down with the reason', async () => {
    await answerDialogs(app, { paths: [path.join(dirs.forge, 'c.webm'), path.join(dirs.forge, 'd.avi')] });
    await page.keyboard.press('Control+O');
    const said = await settled(page, /^Added/);
    assert.equal(said, 'Added 1 clip. c.webm: frame count worked out from the frame rate box (FFmpeg is not there to count the frames). '
      + 'Could not read d.avi: The browser could not read this video. FFmpeg is not there to turn it into an MP4');
    const now = await cut(page);
    assert.deepEqual(now.guessed, [true]);
  });

  await t.test('Ogg Theora cannot be picked, and the line says why', async () => {
    await pickFormat(page, 'ogv');
    assert.equal(await page.textContent('#export-info'), 'Ogg Theora needs FFmpeg, which is not there.');
    assert.equal(await page.isDisabled('#btn-export'), true);
  });

  await t.test('without a project, Export asks where with the save dialog, and PNG files go into a new folder in a chosen one', async () => {
    await pickFormat(page, 'mp4');
    const setFps = async (value) => {
      await page.fill('#fps', value);
      await page.press('#fps', 'Enter');
    };
    await setFps('12');
    assert.equal((await cut(page)).unsaved, true, 'a new frame rate is a change');
    const target = path.join(dirs.work, 'out.mp4');
    await answerDialogs(app, { file: target });
    await page.keyboard.press('Control+Shift+E');
    assert.match(await settled(page, /^Export/), new RegExp('^Exported ' + target.replace(/\\/g, '\\\\') + ' \\('));
    assert.equal(fs.readFileSync(target).subarray(4, 8).toString('latin1'), 'ftyp');
    assert.equal((await cut(page)).unsaved, false, 'exported: nothing to lose');
    await setFps('13');
    await answerDialogs(app, {});
    await page.keyboard.press('Control+Shift+E');
    assert.equal(await settled(page, /^Export/), 'Export cancelled');
    assert.equal((await cut(page)).unsaved, true, 'a cancelled export saved nothing');
    await pickFormat(page, 'frames');
    assert.match(await page.textContent('#export-info'), /in a new folder in the folder you choose\.$/);
    const out = path.join(dirs.work, 'out');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'c-0001.png'), 'not replaced');
    await answerDialogs(app, { paths: [out] });
    await page.keyboard.press('Control+Shift+E');
    await settled(page, /^Exported/);
    assert.deepEqual(fs.readdirSync(out).sort(), ['c-0001.png', 'c_1']);
    assert.equal(fs.readFileSync(path.join(out, 'c-0001.png'), 'utf8'), 'not replaced');
    assert.ok(fs.readdirSync(path.join(out, 'c_1')).length > 5);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

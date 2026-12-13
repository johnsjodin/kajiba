'use strict';
// Cut's Create in the real app (src/create.js), with a stand-in ComfyUI (tests/helpers/fake-comfy.js): a picture becomes clips that
// are saved, read and put in the sequence, the tries change place, Cancel keeps what is done, what ComfyUI lacks is said, the keys go
// where they belong, and Bloom's Send to Cut brings its picture. FFmpeg writes the clips, so it must be there. KAJIBA_SKIP_E2E=1
// leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { answerDialogs } = require('../../../tests/helpers/app.js');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const FAKE = path.join(__dirname, '..', '..', '..', 'tests', 'helpers', 'fake-comfy.js');
const PICTURE = path.join(__dirname, '..', '..', '..', 'shared', 'icon.png'); // any square picture

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function open(t, args = '', editor = 'cut') {
  const { launch } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-create-')), log = path.join(dir, 'comfy.log'), forge = path.join(dir, 'forge');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' })); // Bloom's first workflow: one the stand-in has
  const { app, page, errors } = await launch({
    settings: { projectsRoot: path.join(dir, 'projects'), outputRoot: path.join(dir, 'pictures') }, forge,
    comfy: { script: FAKE, port: await freePort(), args: '--log ' + log + ' ' + args },
  });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await page.click('#open-' + editor);
  await page.waitForURL('**/editors/' + editor + '/index.html');
  return { app, page, errors, dir, log };
}

const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);
const says = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i).textContent), [id, re.source], { timeout: 60000 });
const sequence = (page) => page.evaluate(() => window.VideoEditor.state.clips.map((c) => c.source.name));
const shownTry = (page) => page.evaluate(() => [...document.querySelectorAll('.cg-try')].findIndex((b) => b.getAttribute('aria-current') === 'true'));
const logged = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');

async function withPicture(t, args = '--wan') {
  const it = await open(t, args);
  await it.page.waitForFunction(() => window.VideoEditor);
  assert.equal(logged(it.log), '', 'ComfyUI does not start with Cut');
  await it.page.click('#mode-create');
  await answerDialogs(it.app, { paths: [PICTURE] });
  await it.page.click('#cg-open');
  await it.page.waitForSelector('#cg-first canvas');
  return it;
}

test('a picture becomes clips: saved, in the sequence, and the tries change place', { skip }, async (t) => {
  const { page, errors, dir, log } = await withPicture(t);
  await says(page, 'cg-engine', /^ComfyUI ready$/);
  assert.match(logged(log), /^LEAN$/m, 'started the way clips need it');
  assert.equal(await text(page, 'cg-first-label'), 'First frame: icon.png');
  assert.deepEqual(await page.evaluate(() => [document.getElementById('cg-w').value, document.getElementById('cg-h').value]), ['480', '480'], 'Medium, in the picture\'s shape');
  await page.click('[data-area="small"]');
  assert.deepEqual(await page.evaluate(() => [document.getElementById('cg-w').value, document.getElementById('cg-h').value]), ['384', '384']);
  await page.fill('#cg-prompt', 'She smiles. Ino, home.'); // I, O and Space are the box's here
  await page.fill('#cg-seed', '7');
  await page.fill('#cg-count', '3');
  await says(page, 'cg-time', /^About .* each, .* for 3 on the graphics card it was tried on\.$/);
  await page.focus('#cg-secs');
  await page.keyboard.press('Home'); // 1 s: the slider's own key
  assert.equal(await text(page, 'cg-secs-out'), '1 s, 17 frames');
  await page.focus('#cg-prompt');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => !document.getElementById('cg-progress').hidden || document.querySelectorAll('.cg-try').length);
  await says(page, 'status', /^Made 3 clips$/);

  assert.equal(await page.inputValue('#cg-prompt'), 'She smiles. Ino, home.');
  const day = fs.readdirSync(path.join(dir, 'pictures', 'video'))[0];
  const files = fs.readdirSync(path.join(dir, 'pictures', 'video', day)).sort();
  assert.equal(files.length, 3);
  assert.deepEqual(await sequence(page), [files[0]], 'the first try, once');
  assert.equal(await shownTry(page), 0);
  assert.equal(await page.evaluate(() => window.VideoEditor.state.clips[0].source.frames.length), 17);
  assert.equal(await page.inputValue('#fps'), '16');
  assert.match(await text(page, 'clip-settings'), /She smiles\. Ino, home\./);
  assert.equal(await page.evaluate(() => window.VideoEditor.unsaved()), false, 'a clip that is a file already, alone in the sequence');

  // Another try in its place, keeping the trim; undo takes it back, and redo.
  await page.evaluate(() => { window.VideoEditor.state.clips[0].last = 9; });
  await page.click('.cg-try:nth-child(3)');
  await page.waitForFunction((name) => window.VideoEditor.state.clips[0].source.name === name, files[2]);
  assert.deepEqual(await sequence(page), [files[2]]);
  assert.equal(await page.evaluate(() => window.VideoEditor.state.clips[0].last), 9);
  assert.equal(await shownTry(page), 2);
  await page.click('#strip');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await sequence(page), [files[0]]);
  assert.equal(await shownTry(page), 0);
  // None in the sequence: a click puts it last again.
  await page.keyboard.press('Delete');
  assert.deepEqual(await sequence(page), []);
  assert.match(await text(page, 'cg-tries-note'), /^None is/);
  await page.click('.cg-try:nth-child(2)');
  assert.deepEqual(await sequence(page), [files[1]]);

  // Its seed, and the frame shown as the next clip's first.
  await page.click('#cg-seed-take');
  assert.equal(await page.inputValue('#cg-seed'), '8');
  await page.click('#cg-frame-shown');
  await page.waitForFunction(() => document.getElementById('cg-first-label').textContent !== 'First frame: icon.png');
  // Create's keys are Edit's no more: O would trim, and Trim is not shown.
  await page.focus('#strip');
  const last = await page.evaluate(() => window.VideoEditor.state.clips[0].last);
  await page.keyboard.press('o');
  assert.equal(await page.evaluate(() => window.VideoEditor.state.clips[0].last), last);
  await says(page, 'cg-time', /as the last one went/);
  assert.deepEqual(errors, []);
});

test('Cancel stops the run and keeps the clips that are done; the clip on its way has its place', { skip }, async (t) => {
  const { page, errors, dir } = await withPicture(t, '--wan --step 400');
  await page.click('[data-area="small"]');
  await page.fill('#cg-count', '3');
  await page.waitForSelector('#cg-run:enabled', { timeout: 30000 });
  await page.click('#cg-run');
  await says(page, 'cg-doing', /^Making clip 1 of 3/);
  assert.equal(await text(page, 'cg-run'), 'Cancel');
  assert.equal(await page.isVisible('#strip-coming'), true);
  assert.match(await text(page, 'clip-list'), /1\. Being made/);
  await page.waitForFunction(() => window.VideoEditor.state.clips.length === 1, null, { timeout: 60000 });
  assert.equal(await page.isVisible('#strip-coming'), false, 'the clip itself is there');
  await page.keyboard.press('Escape');
  await says(page, 'status', /^Cancelled\. The clips that were done are kept$/);
  assert.equal(await text(page, 'cg-run'), 'Generate');
  assert.equal(await page.isHidden('#cg-progress'), true);
  const day = fs.readdirSync(path.join(dir, 'pictures', 'video'))[0];
  assert.equal(fs.readdirSync(path.join(dir, 'pictures', 'video', day)).length, await page.evaluate(() => document.querySelectorAll('.cg-try').length), 'every clip that was saved is a try');
  assert.deepEqual(errors, []);
});

test('without Wan the line under Generate says what is missing, and Edit is as it was', { skip }, async (t) => {
  const { page, errors } = await withPicture(t, '');
  await says(page, 'cg-time', /^ComfyUI has not got Wan 2\.2 I2V A14B/);
  assert.equal(await page.isDisabled('#cg-run'), true);
  await page.keyboard.press('Control+Enter');
  assert.equal(await page.isHidden('#cg-progress'), true);
  await page.click('#mode-edit');
  assert.equal(await page.isVisible('#export-group'), true);
  assert.equal(await page.isVisible('#create'), false);
  assert.deepEqual(errors, []);
});

test('Bloom\'s Send to Cut brings the picture shown to Create', { skip }, async (t) => {
  const { page, errors, log } = await open(t, '', 'bloom');
  await page.click('#mode-gen');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready' && document.getElementById('gen-sampler').options.length > 1, null, { timeout: 30000 });
  assert.equal(await page.isDisabled('#gen-to-cut'), true, 'nothing to send yet');
  assert.doesNotMatch(logged(log), /LEAN/, 'Bloom\'s ComfyUI keeps its models');
  await page.fill('#gen-prompt', 'a portrait');
  await page.click('#gen-run');
  await page.waitForSelector('#gen-to-cut:enabled', { timeout: 30000 });
  const name = await page.evaluate(() => document.getElementById('gen-file-name').textContent.split(',')[0]);
  await page.evaluate(() => setTimeout(() => document.getElementById('gen-to-cut').click()));
  await page.waitForURL('**/editors/cut/index.html*');
  await page.waitForSelector('#cg-first canvas');
  assert.equal(await text(page, 'cg-first-label'), 'First frame: ' + name);
  assert.equal(await page.getAttribute('#mode-create', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => location.search), '', 'a reload does not bring it again');
  await says(page, 'cg-engine', /^ComfyUI ready$/);
  assert.equal(logged(log).match(/LEAN/g).length, 1, 'started again, lean');
  await page.goto('kajiba://app/editors/bloom/index.html');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 30000 });
  assert.equal(logged(log).match(/LEAN/g).length, 1, 'and Bloom gets its own way back');
  assert.deepEqual(errors, []);
});

const FIXTURE = path.join(__dirname, 'fixtures', 'testsrc-12f-16fps.mp4');
const addClip = (page) => page.evaluate(([bytes]) => window.VideoEditor.addUrl(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/mp4' })), 'first.mp4'), [Array.from(fs.readFileSync(FIXTURE))]);

test('what is typed counts for Ctrl+Enter, within its bounds, and the words go to Wan as written', { skip }, async (t) => {
  const { page, errors } = await withPicture(t);
  await says(page, 'cg-engine', /^ComfyUI ready$/);
  await page.click('[data-area="small"]');
  await page.focus('#cg-secs');
  await page.keyboard.press('Home');
  await page.fill('#cg-prompt', 'she walks {slowly|quickly} to __place__');
  await page.fill('#cg-seed', '5');
  await page.fill('#cg-w', '250');
  await page.keyboard.press('Control+Enter');
  await says(page, 'status', /^Made 1 clip$/);
  assert.deepEqual(await page.evaluate(() => { const s = window.VideoEditor.state.clips[0].source; return [s.width, s.height]; }), [256, 384]);
  assert.match(await text(page, 'clip-settings'), /she walks \{slowly\|quickly\} to __place__/);
  await page.fill('#cg-count', '12');
  await page.keyboard.press('Control+Enter');
  await says(page, 'cg-doing', /of 9/);
  assert.equal(await page.inputValue('#cg-count'), '9');
  await page.keyboard.press('Escape');
  await says(page, 'status', /^Cancelled/);
  assert.deepEqual(errors, []);
});

test('a clip that is done leaves Edit as it is, goes in no other project, and leaving Cut asks first', { skip }, async (t) => {
  const { page, errors } = await withPicture(t, '--wan --step 500');
  await addClip(page);
  assert.match(await text(page, 'cg-fit-note'), /^In the sequence: fitted to 64 × 48$/);
  await page.click('[data-area="small"]');
  await page.focus('#cg-secs');
  await page.keyboard.press('Home');
  // Half a number in Trim, in Edit.
  await page.click('#cg-run');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cg-run', 'the focus stays, on Cancel');
  await page.click('#mode-edit');
  await page.fill('#trim-last', '5');
  await page.waitForFunction(() => window.VideoEditor.state.clips.length === 2, null, { timeout: 60000 });
  assert.deepEqual(await page.evaluate(() => [window.VideoEditor.state.pos, document.getElementById('trim-last').value, document.activeElement.id]), [0, '5', 'trim-last']);
  await says(page, 'status', /fitted to 64 × 48/);

  // Another project, in the middle of a run: a try, and not in its sequence.
  await page.click('#mode-create');
  await page.click('#cg-run');
  await says(page, 'cg-doing', /step/);
  await page.evaluate(() => { window.VideoEditor.state.clips = []; window.KajibaProject.setCurrent('Other'); });
  await says(page, 'status', /not put in this project$/);
  assert.deepEqual(await sequence(page), []);
  assert.match(await text(page, 'cg-tries-note'), /^None is/);
  await page.evaluate(() => window.KajibaProject.setCurrent(null));

  // Leaving in the middle: Stay goes on, Leave stops it.
  await page.click('#cg-run');
  await says(page, 'cg-doing', /step/);
  const leave = () => page.evaluate(() => setTimeout(() => document.querySelector('header a[href*="launcher"]').click()));
  await leave();
  await page.waitForSelector('#leave-box');
  assert.equal(await text(page, 'leave-box-title'), 'Stop making the clip?');
  await page.keyboard.press('Escape');
  assert.equal(await text(page, 'cg-run'), 'Cancel');
  await leave();
  await page.waitForSelector('#leave-box');
  await page.evaluate(() => setTimeout(() => document.getElementById('btn-leave-discard').click()));
  await page.waitForFunction(() => /launcher/.test(location.href) || document.getElementById('leave-box-title')?.textContent === 'Save changes before leaving?');
  assert.deepEqual(errors, []);
});

test('Generate pressed while ComfyUI starts waits for it, Escape lets the wait go, and the error log has ComfyUI\'s too', { skip }, async (t) => {
  const { page, errors } = await withPicture(t, '--wan --delay 3000 --step 20');
  await page.click('[data-area="small"]');
  await page.focus('#cg-secs');
  await page.keyboard.press('Home');
  assert.equal(await text(page, 'cg-engine'), 'Starting ComfyUI');
  await page.click('#cg-run');
  assert.equal(await text(page, 'cg-doing'), 'Waits for ComfyUI to start');
  await page.keyboard.press('Escape');
  assert.equal(await text(page, 'cg-run'), 'Generate');
  await page.click('#cg-run');
  await says(page, 'status', /^Made 1 clip$/);
  // ComfyUI's errors are in Cut's log too.
  await page.evaluate(() => document.getElementById('btn-error-log').click());
  await page.waitForSelector('dialog.kajiba-error-log[open]');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.kajiba-error-log [role="tab"]')].map((b) => b.textContent)), ['ComfyUI', 'Cut']);
  assert.deepEqual(errors, []);
});

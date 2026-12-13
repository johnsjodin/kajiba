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
  assert.match(await text(page, 'cg-tries-note'), /^None of them/);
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
  const { page, errors } = await open(t, '', 'bloom');
  await page.click('#mode-gen');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready' && document.getElementById('gen-sampler').options.length > 1, null, { timeout: 30000 });
  assert.equal(await page.isDisabled('#gen-to-cut'), true, 'nothing to send yet');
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
  assert.deepEqual(errors, []);
});

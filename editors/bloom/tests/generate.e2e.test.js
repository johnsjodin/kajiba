'use strict';
// Bloom's Generate mode in the real app (src/generate.js), with a stand-in ComfyUI (tests/helpers/fake-comfy.js) on a port of its
// own: the workflow and ComfyUI's lists, Generate with Count, the results and the header, Cancel, a box out of bounds, Send to
// Edit, and Edit's keys doing nothing while Generate shows. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const FAKE = path.join(__dirname, '..', '..', '..', 'tests', 'helpers', 'fake-comfy.js');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function open(t, args) {
  const { launch } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-ui-')), projects = path.join(dir, 'projects');
  const port = await freePort();
  const { app, page, errors } = await launch({ settings: { projectsRoot: projects }, comfy: { script: FAKE, port, args } });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.click('#mode-gen');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  return { app, page, errors, projects };
}

const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);

test('Generate makes pictures with the workflow and the boxes, shows them, names them in the header and sends one to Edit', { skip }, async (t) => {
  const { page, errors, projects } = await open(t);
  assert.equal(await page.getAttribute('#mode-gen', 'aria-pressed'), 'true');
  assert.equal(await page.isHidden('#layers-panel'), true, 'no layers in Generate');
  assert.equal(await page.inputValue('#gen-workflow'), 'Krea 2 Turbo: text to image');
  assert.equal(await page.inputValue('#gen-file-model'), 'JANK2_v1.0_INT8_CONVROT.safetensors');
  assert.deepEqual(await page.evaluate(() => [...document.getElementById('gen-sampler').options].map((o) => o.value)), ['euler', 'euler_ancestral', 'dpmpp_2m']);
  assert.equal(await page.isVisible('#gen-files-missing'), false);
  assert.match(await page.getAttribute('#gen-negative', 'class'), /unused/, 'CFG 1: the negative does nothing');

  // A box out of bounds is said, and nothing is sent.
  await page.fill('#gen-steps', '0');
  await page.click('#gen-run');
  assert.equal(await text(page, 'gen-lora-note'), 'Steps must be from 1 to 1000');
  await page.fill('#gen-steps', '3');

  await page.fill('#gen-prompt', 'a fox at dusk');
  await page.click('#gen-r-16-9');
  assert.deepEqual([await page.inputValue('#gen-w'), await page.inputValue('#gen-h')], ['1344', '768']);
  await page.fill('#gen-seed', '40');
  await page.fill('#gen-count', '2');
  await page.click('#gen-lora-add');
  await page.selectOption('#gen-loras select', 'Detailer-KREA2.safetensors');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Cancel');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === 2, null, { timeout: 15000 });
  assert.equal(await text(page, 'gen-file-name'), '00001-41.png, 1344 × 768, seed 41');
  assert.match(await text(page, 'gen-saved'), /^Saved in output\\\d{4}-\d\d-\d\d$/);
  const day = fs.readdirSync(path.join(projects, 'output'))[0];
  assert.deepEqual(fs.readdirSync(path.join(projects, 'output', day)).sort(), ['00000-40.png', '00001-41.png']);
  assert.equal(await page.getAttribute('.gen-thumb:last-child', 'aria-current'), 'true');

  // The first picture again, and its seed.
  await page.click('.gen-thumb:first-child');
  assert.equal(await text(page, 'gen-file-name'), '00000-40.png, 1344 × 768, seed 40');
  await page.fill('#gen-seed', '-1');
  await page.click('#gen-seed-reuse');
  assert.equal(await page.inputValue('#gen-seed'), '40');

  await page.click('#gen-send');
  await page.waitForFunction(() => document.body.dataset.mode === 'edit' && window.ImageEditor.state.doc);
  assert.equal(await page.getAttribute('#mode-edit', 'aria-pressed'), 'true');
  assert.match(await text(page, 'file-name'), /^00000-40, /);
  assert.equal(await page.isHidden('#gen-panel'), true);
  // Edit's keys do nothing while Generate shows, where Edit's picture is not seen: E does not pick the Eraser, Ctrl+A selects
  // nothing.
  await page.click('#mode-gen');
  const tool = await page.evaluate(() => window.ImageEditor.state.tool);
  await page.click('#gen-view');
  await page.keyboard.press('e');
  await page.keyboard.press('Control+a');
  assert.equal(await page.evaluate(() => window.ImageEditor.state.tool), tool);
  assert.equal(await page.evaluate(() => window.ImageEditor.state.sel), null);
  // With a picture in Edit, the next one comes as a layer.
  await page.click('.gen-thumb:last-child');
  await page.click('#gen-send');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  assert.deepEqual(errors, []);
});

test('Cancel stops the run and keeps what was made; Bloom keeps the mode and the boxes for the next time', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 200');
  await page.fill('#gen-prompt', 'kept for the next time');
  await page.fill('#gen-steps', '20');
  await page.fill('#gen-count', '3');
  await page.click('#gen-run');
  await page.waitForFunction(() => /^Step \d+ of 20, run 1 of 3$/.test(document.getElementById('gen-progress').textContent));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate');
  assert.equal(await page.locator('.gen-thumb').count(), 0, 'nothing was finished');
  assert.equal(await page.isVisible('#gen-count'), true);

  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value);
  assert.equal(await page.evaluate(() => document.body.dataset.mode), 'generate');
  assert.equal(await page.inputValue('#gen-prompt'), 'kept for the next time');
  assert.equal(await page.inputValue('#gen-count'), '3');
  assert.deepEqual(errors, []);
});

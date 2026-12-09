'use strict';
// Bloom's engine in the real app, with a stand-in ComfyUI (tests/helpers/fake-comfy.js) on a port of its own: Bloom starts it when
// Bloom opens and says so in the header, lets go of the models when the page leaves Bloom, and Kajiba stops it when it quits.
// A test app without options.comfy starts no ComfyUI at all, and the header says nothing.
// KAJIBA_SKIP_E2E=1 leaves it out.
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

test('Bloom starts its engine when it opens, frees it when left, and Kajiba stops it when it quits', { skip }, async (t) => {
  const { launch } = require('../../../tests/helpers/app.js');
  const Comfy = require('../../../main/comfy.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-comfy-')), asked = path.join(dir, 'asked.log');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const port = await freePort();
  const { app, page } = await launch({ comfy: { script: FAKE, port, args: '--delay 1500 --log ' + asked } });
  let closed = false;
  t.after(async () => { if (!closed) await app.close(); });

  assert.equal(await Comfy.probe(port, 300), null, 'the start page starts nothing');
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'Starting ComfyUI');
  assert.equal(await page.getAttribute('#gen-engine', 'class'), 'engine starting');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  assert.match(await page.getAttribute('#gen-engine', 'title'), new RegExp('0\\.44\\.0-fake, started by Bloom in [\\d.]+ s, on port ' + port));
  assert.ok(await Comfy.probe(port, 500), 'the stand-in answers');

  // To the start page and back: the models are let go of, ComfyUI keeps running, and Bloom finds it ready.
  await page.click('#btn-home');
  await page.waitForURL('**/launcher/index.html');
  for (let i = 0; i < 40 && !(fs.existsSync(asked) && /POST \/free/.test(fs.readFileSync(asked, 'utf8'))); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(fs.readFileSync(asked, 'utf8'), /POST \/free \{"unload_models":true,"free_memory":true\}/);
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready');

  await app.close();
  closed = true;
  for (let i = 0; i < 40 && (await Comfy.probe(port, 200)); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await Comfy.probe(port, 300), null, 'the stand-in is gone with Kajiba');
});

test('a test app starts no ComfyUI, and the header says nothing about one', { skip }, async (t) => {
  const { launch } = require('../../../tests/helpers/app.js');
  const { app, page } = await launch();
  t.after(() => app.close());
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.waitForFunction(() => window.kajiba && document.readyState === 'complete');
  assert.equal(await page.evaluate(async () => (await window.kajiba.comfy.state()).state), 'off');
  assert.equal(await page.isHidden('#gen-engine'), true);
});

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

test('a job from Bloom runs in ComfyUI, its picture saved in output/ and handed to the page, and output/ is no project',{ skip }, async (t) => {
  const { launch } = require('../../../tests/helpers/app.js');
  const Png = require('../../../main/png.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-')), projects = path.join(dir, 'projects');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const port = await freePort();
  const { app, page } = await launch({ settings: { projectsRoot: projects, outputRoot: path.join(projects, 'output') }, comfy: { script: FAKE, port } });
  t.after(() => app.close());
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });

  const seen = await page.evaluate(async () => {
    const { workflows, broken } = await window.kajiba.comfy.workflows();
    const krea = workflows.find((w) => w.name === 'Krea 2 Turbo: text to image');
    const lists = await window.kajiba.comfy.lists(krea.name);
    const events = [];
    const over = new Promise((resolve) => window.kajiba.comfy.onJob((e) => {
      events.push(e);
      if (e.type === 'done' || e.type === 'error') resolve();
    }));
    const id = await window.kajiba.comfy.run({ workflow: krea.name, values: { prompt: 'a fox', seed: 77, steps: 3 }, loras: [{ name: lists.loras[0], weight: 0.5 }] });
    await over;
    return { broken, steps: krea.values.steps, models: lists.model, id, events: events.map((e) => ({ ...e, picture: e.picture && e.picture.slice(0, 22) })) };
  });
  assert.deepEqual(seen.broken, []);
  assert.equal(seen.steps, 8);
  assert.ok(seen.models.includes('JANK2_v1.0_INT8_CONVROT.safetensors'));
  const types = seen.events.map((e) => e.type);
  assert.deepEqual([types[0], types[1], types.at(-1)], ['queued', 'start', 'done'], types.join());
  const result = seen.events.find((e) => e.type === 'result');
  assert.equal(result.id, seen.id);
  assert.equal(result.picture, 'data:image/png;base64,');
  assert.equal(path.basename(result.file), '00000-77.png');
  assert.equal(path.dirname(path.dirname(result.file)), path.join(projects, 'output'));
  assert.match(Png.texts(fs.readFileSync(result.file)).parameters, /^a fox <lora:Detailer-KREA2:0\.5>\n/);

  // The start page does not list output/ as a project.
  await page.click('#btn-home');
  await page.waitForURL('**/launcher/index.html');
  await page.waitForFunction(() => window.kajiba && document.readyState === 'complete');
  assert.deepEqual(await page.evaluate(async () => (await window.kajiba.projects.list()).map((p) => p.name)), []);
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

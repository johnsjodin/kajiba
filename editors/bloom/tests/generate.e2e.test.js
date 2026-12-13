'use strict';
// Bloom's Generate mode in the real app (src/generate.js), with a stand-in ComfyUI (tests/helpers/fake-comfy.js) on a port of its
// own: the workflow and ComfyUI's lists, Generate with Count, the results and the header, Cancel, a box out of bounds, Send to
// Edit, Edit's keys doing nothing while Generate shows, and the prompt's styles and LoRAs (imported from a stand-in Forge folder,
// the LoRA info beside the stand-in's LoRAs). KAJIBA_SKIP_E2E=1 leaves it out.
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

// `own`: settings of the test's own, over these.
async function open(t, args, forge, starting = false, own = {}) {
  const { launch } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-ui-')), projects = path.join(dir, 'projects');
  const port = await freePort();
  // Bloom starts with the workflow of Forge's preset: Krea 2, whose files the stand-in ComfyUI has.
  forge = forge || path.join(dir, 'forge');
  fs.mkdirSync(forge, { recursive: true });
  if (!fs.existsSync(path.join(forge, 'config.json'))) fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' }));
  // Pictures made with no project open go in the Pictures folder (docs/first-run.md), here beside the projects.
  const { app, page, errors, userData, home } = await launch({ settings: { projectsRoot: projects, outputRoot: path.join(projects, 'output'), ...own }, comfy: { script: FAKE, port, args }, forge });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.click('#mode-gen');
  if (starting) return { app, page, errors, projects, userData, dir, home };
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  return { app, page, errors, projects, userData, dir, home };
}

const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);
// How a box an error is about stands (L13): marked, focused with its text chosen, and the colour of the line under it.
const marked = (page, sel) => page.$eval(sel, (el) => ({
  invalid: el.getAttribute('aria-invalid'), focused: document.activeElement === el,
  chosen: el.selectionStart === 0 && el.selectionEnd === el.value.length, line: getComputedStyle(el).borderBottomColor,
}));

test('Generate makes pictures with the workflow and the boxes, shows them, names them in the header and sends one to Edit', { skip }, async (t) => {
  const { page, errors, projects } = await open(t);
  assert.equal(await page.getAttribute('#mode-gen', 'aria-pressed'), 'true');
  assert.equal(await page.isHidden('#layers-panel'), true, 'no layers in Generate');
  assert.equal(await page.inputValue('#gen-workflow'), 'Krea 2 Turbo: text to image');
  assert.equal(await page.inputValue('#gen-file-model'), 'JANK2_v1.0_INT8_CONVROT.safetensors');
  assert.deepEqual(await page.evaluate(() => [...document.getElementById('gen-sampler').options].map((o) => o.value)), ['euler', 'euler_ancestral', 'dpmpp_2m']);
  assert.equal(await page.isVisible('#gen-files-missing'), false);
  assert.match(await page.getAttribute('#gen-negative', 'class'), /unused/, 'CFG 1: the negative does nothing');

  // A box out of bounds is said in the status line at the bottom, as Edit's are, and the box is marked; nothing is sent. Generate's
  // messages stood under the LoRA list, and the status line said Edit's "Ready" (uicheck 2026-12-09, M8).
  assert.equal(await page.locator('#gen-lora-note').count(), 0, 'no line of its own under the LoRAs');
  await page.fill('#gen-steps', '0');
  await page.click('#gen-run');
  assert.equal(await text(page, 'status'), 'Steps must be from 1 to 1000');
  assert.match(await page.getAttribute('#status', 'class') || '', /\berror\b/);
  // The box is marked for the eye (a red line under it) and for a screen reader, and has the focus with what is in it chosen, so
  // that typing puts it right (uicheck 2026-12-09, L13; John: "Ja, markera rutan").
  assert.deepEqual(await marked(page, '#gen-steps'), { invalid: 'true', focused: true, chosen: true, line: 'rgb(255, 143, 143)' });
  // Each mode keeps its own line, and the bar shows the one of the mode shown.
  await page.click('#mode-edit');
  assert.equal(await text(page, 'status'), 'Ready');
  assert.doesNotMatch(await page.getAttribute('#status', 'class') || '', /\berror\b/);
  await page.click('#mode-gen');
  assert.equal(await text(page, 'status'), 'Steps must be from 1 to 1000');
  await page.fill('#gen-steps', '3');
  assert.equal(await page.getAttribute('#gen-steps', 'aria-invalid'), null, 'typing in the box takes the mark away');
  assert.notEqual((await marked(page, '#gen-steps')).line, 'rgb(255, 143, 143)');

  await page.fill('#gen-prompt', 'a fox at dusk');
  await page.click('#gen-r-16-9');
  assert.deepEqual([await page.inputValue('#gen-w'), await page.inputValue('#gen-h')], ['1344', '768']);
  await page.fill('#gen-seed', '40');
  await page.fill('#gen-count', '2');
  await page.click('#gen-lora-add');
  await page.click('.gen-lora-item[data-name="Detailer-KREA2.safetensors"]');
  assert.equal(await page.isHidden('#gen-lora-menu'), true, 'the list closes when a LoRA is chosen');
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

// John, 2026-12-09: he took the mode's tab for Generate ("Generate-knappen borde sitta mer centralt och synligt"), missed a meter
// ("Jag saknar en mätare åtminstone. Kanske en timer också") and a way to the folder ("'Saved in'-texten kunde ha en länk").
// docs/first-run.md (John, 2026-12-11: "Per projekt när ett projekt är öppet", and with none chosen not in a project).
test('Create saves in the open project, and after Close project in the Pictures folder; Undo in Edit brings the project back', { skip }, async (t) => {
  const { page, errors, projects, home } = await open(t, undefined, undefined, false, { outputRoot: null });
  const made = async (count) => page.waitForFunction((n) => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === n, count, { timeout: 15000 });
  const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((day) => fs.readdirSync(path.join(dir, day))) : []);
  // A picture in Edit, so that Close project is an undo step there.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    c.getContext('2d').fillRect(0, 0, 8, 8);
    await window.ImageEditor.openUrl(c.toDataURL(), 'dot.png');
  });
  fs.mkdirSync(path.join(projects, 'Ada laughing'), { recursive: true });
  await page.evaluate(() => window.ImageEditor.openProject('Ada laughing'));
  assert.equal(await text(page, 'project-name'), 'Ada laughing');
  await page.fill('#gen-prompt', 'a fox');
  await page.fill('#gen-seed', '7');
  await page.click('#gen-run');
  await made(1);
  const inProject = path.join(projects, 'Ada laughing', 'image', 'output'), pictures = path.join(home, 'output');
  assert.deepEqual(files(inProject), ['00000-7.png']);

  // Chosen from Create, it stays in Create, and Create's line says where the next goes.
  await page.click('#menu-file > summary');
  await page.click('#btn-close-project');
  assert.equal(await page.getAttribute('#mode-gen', 'aria-pressed'), 'true');
  assert.equal(await text(page, 'project-name'), 'No project');
  assert.equal(await text(page, 'status'), "Closed the project Ada laughing. What is open stays open; Save project asks for a project. Create saves in Kajiba's Pictures folder");
  assert.equal(await page.isDisabled('#btn-close-project'), true, 'nothing to close now');
  // UX review 2026-12-11 (10): the focus is on the menu's heading, not lost with the greyed command (L1), and File > Settings stays
  // in Create too, as Ctrl+, does (M3).
  assert.equal(await page.evaluate(() => document.activeElement.closest('#menu-file') !== null), true, 'the focus is on File');
  await page.click('#menu-file > summary');
  await page.click('#btn-settings');
  await page.waitForFunction(() => window.KajibaSettings.isOpen());
  assert.equal(await page.getAttribute('#mode-gen', 'aria-pressed'), 'true', 'Settings from Create');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), false, 'the picture is no less saved than it was');
  await page.fill('#gen-seed', '8');
  await page.click('#gen-run');
  await made(2);
  assert.deepEqual([files(inProject), files(pictures)], [['00000-7.png'], ['00000-8.png']]);

  // Undo and redo in Edit, where the picture is.
  await page.click('#mode-edit');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await text(page, 'project-name'), await text(page, 'status')], ['Ada laughing', 'Undid: Close project: back in Ada laughing']);
  await page.keyboard.press('Control+y');
  assert.deepEqual([await text(page, 'project-name'), await text(page, 'status')], ['No project', 'Redid: Close project']);
  assert.deepEqual(errors, []);

  // The project taken away while it is open: Create says so, and saves nowhere else instead.
  await page.keyboard.press('Control+z');
  assert.equal(await text(page, 'project-name'), 'Ada laughing');
  fs.rmSync(path.join(projects, 'Ada laughing'), { recursive: true, force: true });
  await page.click('#mode-gen');
  await page.fill('#gen-seed', '9');
  await page.click('#gen-run');
  await page.waitForFunction(() => /any more/.test(document.getElementById('status').textContent));
  assert.equal(await text(page, 'status'), 'The project Ada laughing is not in ' + projects + ' any more: open another, or close it (File > Close project)');
  assert.deepEqual(files(pictures), ['00000-8.png'], 'not in the Pictures folder either');
});

test('Generate is right under the negative and the tab is not a button; the run has a meter and a timer; Saved in opens the folder', { skip }, async (t) => {
  const { app, page, errors } = await open(t, '--step 300');
  const box = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
  const [negative, run, loras] = [await box('#gen-negative-box'), await box('#gen-run'), await box('#gen-loras-head')];
  assert.ok(run.top > negative.bottom && run.bottom < loras.top, JSON.stringify({ negative, run, loras }));
  assert.equal(await text(page, 'mode-gen'), 'Create');
  const fill = (sel) => page.$eval(sel, (el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(await fill('#mode-gen'), await fill('#gen-run'), 'the tab shown is not filled as Generate is');

  await page.fill('#gen-prompt', 'a fox at dusk');
  await page.fill('#gen-steps', '8');
  await page.click('#gen-run');
  await page.waitForFunction(() => /^Step [3-7] of 8$/.test(document.getElementById('gen-progress').textContent));
  assert.equal(await page.isVisible('#gen-progress-box'), true);
  assert.match(await text(page, 'gen-progress-time'), /^0:0\d, about 0:0\d left$/);
  assert.ok(await page.$eval('#gen-progress-bar', (el) => el.getBoundingClientRect().width) > 0, 'the bar fills');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 15000 });
  assert.equal(await page.isHidden('#gen-progress-box'), true, 'gone when the run is done');
  assert.equal(await text(page, 'gen-progress-time'), '');

  // Saved in shows the picture in File Explorer (here a stand-in, so that no window opens), and only a picture Bloom saved.
  await app.evaluate(({ shell }) => { globalThis.__shown = []; shell.showItemInFolder = (file) => globalThis.__shown.push(file); });
  assert.match(await text(page, 'gen-saved'), /^Saved in output\\\d{4}-\d\d-\d\d$/);
  await page.click('#gen-saved-open');
  const file = await page.getAttribute('#gen-file-name', 'title');
  const shown = async () => app.evaluate(() => globalThis.__shown);
  for (let i = 0; i < 50 && !(await shown()).length; i++) await page.waitForTimeout(20);
  assert.deepEqual(await shown(), [file]);
  const refused = await page.evaluate(() => window.kajiba.comfy.reveal('C:\\Windows\\notepad.exe').then(() => 'shown', (e) => e.message));
  assert.match(refused, /only the pictures it saved/);
  assert.equal((await shown()).length, 1);
  assert.deepEqual(errors, []);
});

test('Steps and CFG have sliders that follow their boxes; the prompt and the negative go with you to another workflow', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const slider = (id) => page.inputValue('#' + id + '-slide');
  await page.fill('#gen-steps', '20');
  assert.equal(await slider('gen-steps'), '20');
  await page.fill('#gen-steps', '400');
  assert.equal(await slider('gen-steps'), '150', 'past its end the slider stands at the end, and the box keeps 400');
  await page.$eval('#gen-steps-slide', (el) => { el.value = '12'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await page.inputValue('#gen-steps'), '12');
  await page.fill('#gen-cfg', '7.5');
  assert.equal(await slider('gen-cfg'), '7.5');
  assert.doesNotMatch(await page.getAttribute('#gen-negative', 'class') || '', /unused/, 'the slider\'s box is heard as typed: CFG 7.5 uses the negative');

  await page.fill('#gen-prompt', 'a fox in the rain');
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  assert.equal(await page.inputValue('#gen-prompt'), 'a fox in the rain');
  await page.fill('#gen-negative', 'blurry, text');
  await page.selectOption('#gen-workflow', 'SDXL: text to image');
  assert.deepEqual([await page.inputValue('#gen-prompt'), await page.inputValue('#gen-negative')], ['a fox in the rain', 'blurry, text']);
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  assert.equal(await page.inputValue('#gen-prompt'), 'a fox in the rain');
  assert.deepEqual([await page.inputValue('#gen-steps'), await slider('gen-steps')], ['12', '12'], 'the rest is the workflow\'s own, as left there');
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  assert.equal(await page.inputValue('#gen-negative'), 'blurry, text', 'Krea has no negative to bring: Illustrious keeps its own');
  assert.deepEqual(errors, []);
});

// uicheck 2026-12-09, L17 (John: "Ja, senaste giltiga"): "10" and "" in Width gave two other sizes, both from 1024.
test('a Size button with a half-typed Width reckons with the last width the box held', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const size = async () => [await page.inputValue('#gen-w'), await page.inputValue('#gen-h')];
  await page.fill('#gen-w', '832');
  await page.fill('#gen-h', '1216');
  await page.focus('#gen-prompt');
  await page.fill('#gen-w', '10');
  await page.focus('#gen-prompt');
  assert.deepEqual([await text(page, 'status'), await page.getAttribute('#gen-w', 'aria-invalid')], ['Width takes a whole number from 64 to 8192', 'true']);
  await page.click('#gen-r-16-9');
  assert.deepEqual([await text(page, 'status'), await page.getAttribute('#gen-w', 'aria-invalid')], ['', null], 'right again: neither marked nor said');
  assert.deepEqual(await size(), ['1344', '768'], 'from 832 × 1216, not 1024 × 1216 (1472 × 832)');
  await page.fill('#gen-w', '');
  await page.click('#gen-r-16-9');
  assert.deepEqual(await size(), ['1344', '768'], 'empty is the same as "10": the last width, 1344');
  // Typed through a number on the way ("1344" to "13" by Backspace passes "134"): the box's value before the typing counts.
  await page.click('#gen-w');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  assert.equal(await page.inputValue('#gen-w'), '13');
  await page.click('#gen-r-4-3');
  assert.deepEqual(await size(), ['1152', '896'], 'from 1344 × 768');
  assert.equal(await text(page, 'status'), '');
  assert.deepEqual(errors, []);
});

// John 2026-12-10: "I create borde Height och Width också få sliders".
test('Width and Height have sliders that write their boxes, and follow a shape, Swap and a size past their end', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const slides = () => page.evaluate(() => [document.getElementById('gen-w-slide').value, document.getElementById('gen-h-slide').value]);
  await page.$eval('#gen-w-slide', (el) => { el.value = '832'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#gen-h-slide', (el) => { el.value = '1216'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.deepEqual([await page.inputValue('#gen-w'), await page.inputValue('#gen-h')], ['832', '1216']);
  await page.click('#gen-r-16-9');
  assert.deepEqual(await slides(), ['1344', '768'], 'a shape moves the sliders');
  await page.click('#gen-swap');
  assert.deepEqual(await slides(), ['768', '1344'], 'Swap too');
  await page.fill('#gen-w', '4096');
  assert.deepEqual(await slides(), ['2048', '1344'], 'a size past the end leaves the slider at its end');
  await page.focus('#gen-h');
  await page.keyboard.press('ArrowUp');
  assert.deepEqual(await slides(), ['2048', '1408'], 'a step in the box moves it');
  assert.deepEqual(errors, []);
});

// uicheck 2026-12-09, L12 (John: "Ja, som designen"; design varv 7): Illustrious showed only Model.
test('an Illustrious checkpoint shows its text encoders and VAE as In the checkpoint, and another VAE can be picked', { skip }, async (t) => {
  const Png = require('../../../main/png.js');
  const { page, errors, projects } = await open(t);
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  await page.waitForFunction(() => document.getElementById('gen-file-vae') && document.getElementById('gen-file-vae').options.length > 1);
  const rows = await page.$$eval('#gen-files label', (ls) => ls.map((l) => {
    const s = document.getElementById(l.htmlFor);
    return [l.textContent, s.disabled, s.options[s.selectedIndex].textContent];
  }));
  assert.deepEqual(rows, [['Model', false, 'waiIllustriousSDXL_v170'], ['Text encoders', true, 'In the checkpoint'], ['VAE', false, 'In the checkpoint']]);
  assert.deepEqual(await page.$$eval('#gen-file-vae option', (os) => os.map((o) => o.textContent)), ['In the checkpoint', 'qwen_image_vae', 'flux2-vae']);
  assert.equal(await page.isHidden('#gen-files-missing'), true, 'the checkpoint\'s own is never missing');
  assert.match(await page.getAttribute('#gen-file-te-in', 'title'), /in the checkpoint/);

  const infotext = async (n) => {
    await page.fill('#gen-prompt', 'a fox ' + n);
    await page.click('#gen-run');
    await page.waitForFunction((k) => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === k, n, { timeout: 15000 });
    assert.equal(await text(page, 'status'), '');
    const day = path.join(projects, 'output', fs.readdirSync(path.join(projects, 'output'))[0]);
    const file = fs.readdirSync(day).sort()[n - 1];
    return Png.texts(fs.readFileSync(path.join(day, file))).parameters;
  };
  assert.doesNotMatch(await infotext(1), /VAE:/, 'the checkpoint\'s own VAE is not named');
  await page.selectOption('#gen-file-vae', 'flux2-vae.safetensors');
  assert.match(await infotext(2), /VAE: flux2-vae/);

  // Kept for the workflow: Krea 2 and back keeps the VAE picked, and In the checkpoint comes back as such.
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  await page.waitForFunction(() => !document.getElementById('gen-file-te-in'));
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  await page.waitForFunction(() => document.getElementById('gen-file-vae').value === 'flux2-vae.safetensors');
  await page.selectOption('#gen-file-vae', '');
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  await page.waitForFunction(() => document.getElementById('gen-file-vae').options.length > 1);
  assert.equal(await page.inputValue('#gen-file-vae'), '');
  assert.deepEqual(errors, []);
});

// uicheck 2026-12-09, L11 (John: "Ja, starta om"): after "ComfyUI stopped" the only way was to open Bloom again.
test('ComfyUI that stopped starts again with Start again beside the word, and the boxes stay as they were', { skip }, async (t) => {
  const marker = path.join(os.tmpdir(), 'kajiba-die-once-' + process.pid + '-' + Date.now());
  t.after(() => fs.rmSync(marker, { force: true }));
  const { page, errors } = await open(t, '--die-once ' + marker, null, true);
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI stopped', null, { timeout: 15000 });
  assert.equal(await page.isVisible('#gen-engine-start'), true);
  const headerHeight = () => page.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height));
  const withButton = await headerHeight();
  await page.fill('#gen-prompt', 'kept while it starts again');
  await page.focus('#gen-engine-start');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  assert.equal(await page.isVisible('#gen-engine-start'), false, 'gone once it runs');
  assert.equal(withButton, await headerHeight(), 'the header is one row with the button too');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-run', 'the focus where the next step is');
  assert.equal(await page.inputValue('#gen-prompt'), 'kept while it starts again');
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  assert.deepEqual(errors, []);
});

test('Generate pressed while ComfyUI starts runs once it is ready, as the help says', { skip }, async (t) => {
  const { page, errors } = await open(t, '--delay 3000', null, true);
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'Starting ComfyUI');
  await page.fill('#gen-prompt', 'a fox at dusk');
  await page.click('#gen-run');
  assert.equal(await text(page, 'gen-progress'), 'Waits for ComfyUI to start');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 20000 });
  assert.equal(await text(page, 'status'), '');
  // A thumbnail clicked or chosen with Enter keeps the focus, though the row is built again.
  await page.click('.gen-thumb');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'gen-thumb');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'gen-thumb');
  // The row has room for the twelve the help promises, the newest's ring too (it was 6 px short).
  await page.fill('#gen-count', '11');
  await page.fill('#gen-steps', '1');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 12 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 30000 });
  assert.deepEqual(await page.$eval('#gen-thumbs', (el) => [el.scrollWidth <= el.clientWidth, el.scrollWidth, el.clientWidth]).then((a) => a[0]), true);
  assert.deepEqual(errors, []);

  // Escape lets the wait go: nothing runs when ComfyUI is ready.
  const second = await open(t, '--delay 3000', null, true);
  await second.page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'Starting ComfyUI');
  await second.page.fill('#gen-prompt', 'a fox at dusk');
  await second.page.click('#gen-run');
  await second.page.keyboard.press('Escape');
  assert.equal(await second.page.isHidden('#gen-progress'), true);
  await second.page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1, null, { timeout: 20000 });
  await second.page.waitForTimeout(1000);
  assert.equal(await second.page.$$eval('.gen-thumb', (els) => els.length), 0);
  assert.deepEqual(second.errors, []);
});

test('ComfyUI\'s error and a LoRA weight out of bounds are said in the status line, and the weight box is marked', { skip }, async (t) => {
  const { page, errors } = await open(t, '--error');
  // The status line said Edit's "Ready" after ComfyUI's error (uicheck 2026-12-09, M8).
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.getElementById('status').classList.contains('error'));
  assert.match(await text(page, 'status'), /Allocation on device/);

  await page.click('#gen-lora-add');
  await page.click('.gen-lora-item');
  const weight = '#gen-loras li:nth-child(1) input[inputmode="decimal"]';
  // 12 is a weight ComfyUI takes: the slider, which goes to 10, stands at its end (L9; John: "Varför ska reglaget styra över input-fältet?").
  await page.fill(weight, '12');
  assert.equal(await page.inputValue('#gen-loras li:nth-child(1) input[type="range"]'), '10');
  assert.equal(await page.inputValue(weight), '12');
  await page.fill(weight, '101');
  await page.click('#gen-run');
  assert.match(await text(page, 'status'), /^A LoRA weight must be from -100 to 100/);
  assert.deepEqual(await marked(page, weight), { invalid: 'true', focused: true, chosen: true, line: 'rgb(255, 143, 143)' });
  await page.fill(weight, '1');
  assert.equal(await page.getAttribute(weight, 'aria-invalid'), null);
  // The next error marks its own box, and only that one.
  await page.fill('#gen-count', '0');
  await page.click('#gen-run');
  assert.match(await text(page, 'status'), /^Count/);
  assert.equal((await marked(page, '#gen-count')).focused, true);
  assert.equal(await page.$$eval('[aria-invalid="true"]', (els) => els.length), 1);
  await page.fill('#gen-count', '1');
  assert.equal(await page.getAttribute('#gen-count', 'aria-invalid'), null);
  assert.deepEqual(errors, []);
});

// John, 2026-12-09: "En knapp som öppnar en enkel error log från Help-menyn", "två tabbar ... en för comfy-fel och en för
// bloom-fel", "Logga med datum och klockslag".
test('Help, Error log shows today\'s errors with date and time: ComfyUI\'s in full in one tab, Bloom\'s in the other, kept in a file a day', { skip }, async (t) => {
  const { app, page, errors, userData } = await open(t, '--error');
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.getElementById('status').classList.contains('error'));

  await page.click('#menu-help > summary');
  await page.click('#btn-error-log');
  await page.waitForSelector('dialog.kajiba-error-log[open]');
  assert.equal(await page.evaluate(() => document.body.dataset.mode), 'generate', 'Help\'s commands leave the mode as it is');
  const shown = () => page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.kajiba-error-log [role="tab"]')].map((b) => b.textContent + (b.getAttribute('aria-selected') === 'true' ? '*' : '')),
    text: document.querySelector('.kajiba-error-text').value,
    status: document.querySelector('.kajiba-error-log .kajiba-dialog-status').textContent,
  }));
  await page.waitForFunction(() => document.querySelector('.kajiba-error-text').value !== '');
  const stamp = '\\[\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d\\] ';
  let now = await shown();
  assert.deepEqual(now.tabs, ['ComfyUI*', 'Bloom']);
  assert.match(now.text, new RegExp('^' + stamp + 'Krea 2 Turbo: text to image, run 1 of 1: ComfyUI: Allocation on device\\nNode 3 \\(KSampler\\), torch\\.OutOfMemoryError:\\n  File "nodes\\.py"'));
  const folder = path.join(userData, 'logs');
  assert.equal(now.status, 'Today\'s ComfyUI errors, newest last. Every day has a file of its own in ' + folder + '.');
  const day = new Date();
  const file = (kind) => path.join(folder, kind + '-' + day.getFullYear() + '-' + String(day.getMonth() + 1).padStart(2, '0') + '-' + String(day.getDate()).padStart(2, '0') + '.log');
  assert.equal(fs.readFileSync(file('comfyui'), 'utf8'), now.text, 'the box shows the day\'s file');

  // The arrow goes to the Bloom tab, which has what the status line said.
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => /Create: /.test(document.querySelector('.kajiba-error-text').value));
  now = await shown();
  assert.deepEqual(now.tabs, ['ComfyUI', 'Bloom*']);
  assert.match(now.text, new RegExp('^' + stamp + 'Create: .*Allocation on device\\n\\n$'));
  assert.ok(fs.existsSync(file('bloom')));

  // Copy puts the tab shown on the clipboard.
  await page.click('.kajiba-error-log button.primary');
  await page.waitForFunction(() => /^(Copied|Could not)/.test(document.querySelector('.kajiba-error-log .kajiba-dialog-status').textContent));
  assert.equal((await shown()).status, 'Copied the Bloom log.');
  assert.equal((await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n'), now.text, 'Windows gives the clipboard\'s text back with CRLF');
  await page.focus('.kajiba-error-log [role="tab"][aria-selected="true"]');

  // The box keeps the keys: Ctrl+Z does not reach the prompt, Escape closes the box and nothing else.
  await page.keyboard.press('Control+z');
  assert.equal(await page.inputValue('#gen-prompt'), 'a fox');
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.kajiba-error-log', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.body.dataset.mode), 'generate');
  assert.deepEqual(errors, []);
});

test('A node ComfyUI has not got, or a ticked LoRA row whose file is not there, is named under the files, and Generate waits', { skip }, async (t) => {
  const { page, errors } = await open(t);
  // Both let Generate be pressed and failed after; a missing model file was marked and waited (uicheck 2026-12-09, L3).
  // The kept form, written as the page loads: the page keeps its own form at pagehide, over one written before the reload.
  await page.addInitScript(() => localStorage.setItem('bloom-generate', JSON.stringify({ workflow: 'Krea 2 Turbo: text to image',
    byWorkflow: { 'Krea 2 Turbo: text to image': { values: {}, loras: [{ name: 'Gone-KREA2.safetensors', on: true, weight: 1 }], styles: [] } } })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  await page.waitForFunction(() => document.querySelector('#gen-loras .gen-lora-name.missing'));
  const state = () => page.evaluate(() => ({
    run: document.getElementById('gen-run').disabled,
    line: document.getElementById('gen-files-missing').hidden ? null : document.getElementById('gen-files-missing').textContent,
  }));
  assert.deepEqual(await state(), { run: true, line: 'The LoRA Gone-KREA2 is not on this computer: untick its row or take it out.' });
  assert.equal(await page.textContent('#gen-loras .gen-lora-name.missing'), 'Missing: Gone-KREA2', 'the mark first (L4)');
  assert.match(await page.getAttribute('#gen-run', 'title'), /not on this computer/);
  // The tip on the empty stage says why Generate waits (L5).
  assert.equal(await page.textContent('#gen-hint'), 'Generate waits. Something the workflow needs is not on this computer: see the line under the files.');
  await page.click('#gen-loras li:nth-child(1) input[type="checkbox"]');
  assert.deepEqual(await state(), { run: false, line: null }, 'an unticked row is not sent');
  await page.click('#gen-loras li:nth-child(1) input[type="checkbox"]');
  assert.equal((await state()).run, true);
  await page.click('#gen-loras li:nth-child(1) .ic-x');
  assert.deepEqual(await state(), { run: false, line: null }, 'the row taken out');
  assert.equal(await page.textContent('#gen-hint'), 'Write a prompt and press Generate (Ctrl+Enter). The pictures come here, and are saved in the output folder');

  // Klein's loader is a node pack the stand-in has not got.
  await page.selectOption('#gen-workflow', 'Flux.2 Klein: text to image');
  await page.waitForFunction(() => !document.getElementById('gen-files-missing').hidden);
  const klein = await state();
  assert.equal(klein.run, true);
  assert.match(klein.line, /(^|\. )ComfyUI has not got the nodes .*UnetLoaderGGUF.*: add the node pack \(File > Settings, Bloom, Node packs\), or pick another workflow\.$/);
  // Its text encoder is not in the stand-in either: its list shows the one asked for, the mark first (L4); the others are there.
  const shown = await page.evaluate(() => [...document.querySelectorAll('#gen-files select')].map((s) => s.selectedOptions[0].textContent));
  assert.deepEqual(shown, ['flux-2-klein-9b-Q8_0', 'Missing: qwen_3_8b_fp8mixed', 'flux2-vae']);
  assert.deepEqual(errors, []);
});

// codecheck 2026-12-09 (code editors 1, 2, 3): Ctrl+Enter pressed twice, or held, cancelled the run it had started; it ran past what
// made the button wait; and a Cancel before ComfyUI had the job was lost, so the whole job ran on.
test('Ctrl+Enter only starts: held or pressed again it goes on, and it waits where the button does; Escape at once stops all', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 200');
  await page.fill('#gen-prompt', 'a fox at dusk');
  await page.fill('#gen-steps', '20');
  await page.focus('#gen-prompt');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => /^Step \d+ of 20/.test(document.getElementById('gen-progress').textContent));
  await page.keyboard.press('Control+Enter');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true, bubbles: true })));
  await page.waitForTimeout(400);
  assert.equal(await text(page, 'gen-run'), 'Cancel', 'still running');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate');

  // Ctrl+Enter and Escape in the same moment: the job is stopped as soon as ComfyUI has it, not after its 3 runs of 20 steps.
  await page.fill('#gen-count', '3');
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 3000 });
  assert.equal(await page.locator('.gen-thumb').count(), 0);

  // A workflow whose node pack is not installed: the button waits, and so does the shortcut, saying why.
  await page.selectOption('#gen-workflow', 'Flux.2 Klein: text to image');
  await page.waitForFunction(() => document.getElementById('gen-run').disabled);
  await page.focus('#gen-prompt');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(300);
  assert.equal(await text(page, 'status'), 'Something the workflow needs is not on this computer: see the line under the files');
  assert.equal(await page.isHidden('#gen-progress'), true, 'no wait for a run that cannot be');
  assert.equal(await text(page, 'gen-run'), 'Generate');
  assert.deepEqual(errors, []);
});

// codecheck 2026-12-09 (optimize 1, 3): ComfyUI's /object_info (several MB, its folders read each time) was asked twice or three
// times as Bloom opened, and once per workflow for each PNG Info.
test('ComfyUI\'s lists are asked once as Bloom opens, and once for a PNG Info', { skip }, async (t) => {
  const { answerDialogs, dialogsAsked, dialogAfter } = require('../../../tests/helpers/app.js');
  const { tinyPng } = require('../../../tests/helpers/tiny-png.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-asked-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'asked.log');
  const { app, page, errors } = await open(t, '--log ' + log);
  const asked = () => fs.readFileSync(log, 'utf8').split('\n').filter((l) => l === 'GET /object_info').length;
  await page.waitForTimeout(1000);
  assert.equal(asked(), 1, 'as Bloom opens');
  const file = path.join(root, '00001-1.png');
  fs.writeFileSync(file, tinyPng({ parameters: 'a fox\nSteps: 6, Sampler: Euler a, CFG scale: 1, Seed: 1, Size: 832x1216, Model: Krea2_Turbo_convrot_int8mixed' }));
  await answerDialogs(app, { paths: [file] });
  const before = await dialogsAsked(app);
  await page.click('#mode-edit'); // PNG Info is in Edit's tool row
  await page.click('#btn-png-info');
  await dialogAfter(app, before);
  await page.waitForFunction(() => document.getElementById('gen-png').open);
  assert.equal(asked(), 2, 'one more for the PNG Info, whatever the number of workflows');
  assert.deepEqual(errors, []);
});

// codecheck 2026-12-09 (code editors 4): a result's size was the form's, and a workflow without Width said "undefined × undefined".
test('a result is named with the picture\'s own size, also from a workflow without Width and Height', { skip }, async (t) => {
  const { page, errors, userData } = await open(t);
  const krea = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));
  delete krea.controls.width;
  delete krea.controls.height;
  krea.name = 'Krea 2 Turbo: square';
  krea.graph[Object.keys(krea.graph).find((k) => krea.graph[k].class_type === 'EmptyLatentImage')].inputs = { width: 768, height: 512, batch_size: 1 };
  fs.mkdirSync(path.join(userData, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'workflows', 'square.json'), JSON.stringify(krea));
  await page.reload();
  await page.waitForFunction(() => [...document.getElementById('gen-workflow').options].some((o) => o.value === 'Krea 2 Turbo: square'));
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: square');
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1);
  assert.match(await text(page, 'gen-file-name'), /^\d+-\d+\.png, 768 × 512, seed \d+$/);
  // Read as the page set them: the group is closed, so Playwright counts all of it hidden either way.
  assert.deepEqual(await page.evaluate(() => ['gen-tab-hires-box', 'gen-hires', 'gen-tab-detail-box', 'gen-detail'].map((id) => document.getElementById(id).hidden)),
    [true, true, false, false], 'no size to start from: no Hires fix, nor its tab and tick, and the Detailer\'s shows');
  assert.equal(await page.getAttribute('#gen-tab-detail', 'aria-selected'), 'true');
  assert.deepEqual(errors, []);
});

// Hires fix (etapp 3b): the group, the size it ends at, a second pass sent, Forge's keys in the picture, and the help's examples.
test('Hires fix shows the size it ends at, sends a second pass with an upscale model, and writes Forge\'s Hires keys', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-hires-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'asked.log');
  const { page, errors, projects } = await open(t, '--log ' + log);
  assert.equal(await page.evaluate(() => document.getElementById('gen-tab-hires-box').hidden), false);
  await page.click('#gen-second > summary');
  assert.equal(await page.getAttribute('#gen-tab-hires', 'aria-selected'), 'true', 'Hires fix\'s tab first');
  // Forge's own to start with, and Krea 2's hires steps and CFG.
  assert.deepEqual(await page.evaluate(() => ['gen-hr-on', 'gen-hr-upscaler', 'gen-hr-scale', 'gen-hr-denoise', 'gen-hr-steps', 'gen-hr-cfg']
    .map((id) => { const el = document.getElementById(id); return el.type === 'checkbox' ? el.checked : el.value; })), [false, 'latent:bilinear', '2', '0.6', '8', '1']);
  assert.deepEqual(await page.evaluate(() => [...document.getElementById('gen-hr-upscaler').options].map((o) => o.textContent)),
    ['Latent (nearest-exact)', 'Latent', 'Latent (area)', 'Latent (bicubic)', 'Latent (bislerp)', '4x_NMKD-Superscale-SP_178000_G', 'OmniSR_X2_DIV2K'], 'ComfyUI\'s methods by Forge\'s names, then its models');
  assert.equal(await text(page, 'gen-hr-out'), '', 'nothing in the heading while it is off');
  // Its boxes are greyed out while it is off (John, 2026-12-10, UX review L11).
  const greyed = () => page.evaluate(() => [...document.querySelectorAll('#gen-hires input, #gen-hires select, #gen-hires textarea')].filter((b) => b.id !== 'gen-hr-on').map((b) => b.disabled));
  assert.ok((await greyed()).every(Boolean));
  // The help's examples, click by click: at 1024 × 768, tick it; then 1600 in Width to.
  await page.fill('#gen-w', '1024');
  await page.fill('#gen-h', '768');
  await page.check('#gen-hr-on');
  assert.ok((await greyed()).every((d) => !d), 'the boxes can be set with the tick in');
  assert.equal(await text(page, 'gen-hr-out'), 'to 2048 × 1536');
  // In the heading, seen also when the group is closed (L8).
  await page.click('#gen-second > summary');
  assert.equal(await page.evaluate(() => document.getElementById('gen-hr-out').closest('summary').parentElement.id + ' ' + document.getElementById('gen-hr-out').checkVisibility()), 'gen-second true');
  await page.click('#gen-second > summary');
  // More shows the other boxes in place of the first, as the Detailer's does.
  assert.deepEqual([await page.isVisible('#gen-hr-scale'), await page.isVisible('#gen-hr-width')], [true, false]);
  await page.click('#gen-hr-more');
  assert.deepEqual([await page.isVisible('#gen-hr-scale'), await page.isVisible('#gen-hr-width'), await page.getAttribute('#gen-hr-more', 'aria-pressed')], [false, true, 'true']);
  await page.fill('#gen-hr-width', '1600');
  assert.equal(await text(page, 'gen-hr-out'), 'to 1600 × 1200');
  // Emptied, it is 0 again: Upscale by's size (UX review 2026-12-11, L18). A wrong one says why there is no size.
  await page.fill('#gen-hr-width', '');
  assert.equal(await text(page, 'gen-hr-out'), 'to 2048 × 1536');
  await page.fill('#gen-hr-width', '9000');
  assert.deepEqual([await text(page, 'gen-hr-out'), await page.getAttribute('#gen-hr-out', 'title')], ['', 'The size Hires fix ends at, while it is on. Hires width must be from 0 to 8192']);
  await page.fill('#gen-hr-width', '0');
  // A prompt of its own, under More and kept with the workflow, is said in the heading (security review 2026-12-10-hires, 1).
  // (Krea 2 has no negative: its box is hidden.)
  assert.equal(await page.isVisible('#gen-hr-negative'), false);
  await page.fill('#gen-hr-prompt', 'fur');
  assert.equal(await text(page, 'gen-hr-out'), 'to 2048 × 1536, own prompt');
  await page.fill('#gen-hr-prompt', ' ');
  assert.equal(await text(page, 'gen-hr-out'), 'to 2048 × 1536');
  await page.selectOption('#gen-hr-upscaler', 'model:4x_NMKD-Superscale-SP_178000_G.pth');
  await page.click('#gen-hr-more');
  // A wrong box under More is shown as Generate says so.
  await page.evaluate(() => { document.getElementById('gen-hr-width').value = '9000'; });
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.activeElement.id === 'gen-hr-width');
  assert.equal(await page.isVisible('#gen-hr-width'), true);
  await page.fill('#gen-hr-width', '0');
  await page.click('#gen-hr-more');
  await page.fill('#gen-hr-denoise', '0.35');
  await page.fill('#gen-prompt', 'a fox');
  await page.fill('#gen-seed', '5');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 15000 });
  assert.match(await text(page, 'gen-file-name'), /^\d+-5\.png, 2048 × 1536, seed 5$/);
  const graph = JSON.parse(fs.readFileSync(log, 'utf8').split('\n').find((l) => l.startsWith('GRAPH ')).slice(6).split(' EXTRA ')[0]);
  assert.deepEqual([graph.kajiba_hr_model.inputs.model_name, graph.kajiba_hr_sampler.inputs.denoise, graph.kajiba_hr_sampler.inputs.steps, graph.kajiba_hr_sampler.inputs.seed],
    ['4x_NMKD-Superscale-SP_178000_G.pth', 0.35, 8, 5]);
  const Png = require('../../../main/png.js');
  const day = path.join(projects, 'output', fs.readdirSync(path.join(projects, 'output'))[0]);
  const said = Png.texts(fs.readFileSync(path.join(day, fs.readdirSync(day)[0]))).parameters;
  assert.match(said, /Size: 1024x768, .*Denoising strength: 0\.35, Hires CFG Scale: 1, Hires upscale: 2, Hires steps: 8, Hires upscaler: 4x_NMKD-Superscale-SP_178000_G, /);
  // The workflow keeps its Hires fix for the next time.
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-hr-upscaler').options.length > 5);
  assert.deepEqual([await page.isChecked('#gen-hr-on'), await page.inputValue('#gen-hr-upscaler'), await page.inputValue('#gen-hr-denoise')],
    [true, 'model:4x_NMKD-Superscale-SP_178000_G.pth', '0.35']);
  assert.deepEqual(errors, []);
});

// UX review 2026-12-11, L11: ARIA's tab pattern.
test('the tabs of Hires fix and the Detailer, and of Background, are one tab stop each, and the arrows go from one to the next', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const tabs = (list) => page.evaluate((ids) => ids.map((id) => { const b = document.getElementById(id); return b.tabIndex + (b.getAttribute('aria-selected') === 'true' ? ' shown' : '') + (document.activeElement === b ? ' focus' : ''); }), list);
  const second = ['gen-tab-hires', 'gen-tab-detail'];
  assert.deepEqual(await tabs(second), ['0 shown', '-1'], 'before any is clicked');
  await page.click('#gen-second > summary');
  await page.click('#gen-tab-hires');
  assert.deepEqual(await tabs(second), ['0 shown focus', '-1']);
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await tabs(second), ['-1', '0 shown focus']);
  assert.equal(await page.isVisible('#gen-detail'), true);
  await page.keyboard.press('ArrowRight'); // ControlNet's is not there for Krea 2
  assert.deepEqual(await tabs(second), ['0 shown focus', '-1']);
  await page.keyboard.press('End');
  assert.deepEqual(await tabs(second), ['-1', '0 shown focus']);
  // The tick is no tab: the arrows do nothing there, and a screen reader's tab list holds the tabs alone.
  await page.focus('#gen-hr-on');
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await tabs(second), ['-1', '0 shown']);
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const list = nodes.find((n) => n.role && n.role.value === 'tablist' && /Hires fix/.test(n.name.value));
  const role = (id) => nodes.find((n) => n.nodeId === id);
  assert.deepEqual(list.childIds.map(role).filter((n) => n && !n.ignored).map((n) => n.role.value + ' ' + n.name.value), ['tab Hires fix', 'tab Detailer']);

  await page.click('#mode-edit');
  await page.evaluate(() => { document.getElementById('mat-tab-colour').closest('details.fold').open = true; });
  await page.focus('#mat-tab-colour');
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await tabs(['mat-tab-colour', 'mat-tab-model']), ['-1', '0 shown focus']);
  assert.deepEqual(errors, []);
});

// codecheck 2026-12-09 (code editors 5): Generate pressed while ComfyUI started, and a box made wrong meanwhile, left the line saying
// it waited, and Count hidden, after ComfyUI was ready.
test('a box made wrong while Generate waits for ComfyUI ends the wait, and the box is marked', { skip }, async (t) => {
  const { page, errors } = await open(t, '--delay 3000', null, true);
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'Starting ComfyUI');
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  assert.equal(await text(page, 'gen-progress'), 'Waits for ComfyUI to start');
  await page.fill('#gen-steps', '0');
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1, null, { timeout: 20000 });
  await page.waitForFunction(() => document.getElementById('gen-steps').getAttribute('aria-invalid') === 'true');
  assert.equal(await page.isHidden('#gen-progress'), true, 'no longer waits');
  assert.equal(await page.isVisible('#gen-count'), true);
  assert.equal(await page.locator('.gen-thumb').count(), 0);
  assert.deepEqual(errors, []);
});

test('Cancel stops the run and keeps what was made; Bloom keeps the mode and the boxes for the next time', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 200');
  await page.fill('#gen-prompt', 'kept for the next time');
  await page.fill('#gen-steps', '20');
  await page.fill('#gen-count', '3');
  await page.click('#gen-run');
  await page.waitForFunction(() => /^Step \d+ of 20, run 1 of 3$/.test(document.getElementById('gen-progress').textContent));
  // The picture being made stays over a trip to Edit and back; the tip came back over it (uicheck 2026-12-09, L5).
  await page.waitForFunction(() => !document.getElementById('gen-view').hidden);
  await page.click('#mode-edit');
  await page.click('#mode-gen');
  assert.deepEqual(await page.evaluate(() => ({ view: !document.getElementById('gen-view').hidden, hint: !document.getElementById('gen-hint').hidden })),
    { view: true, hint: false });
  await page.focus('#gen-prompt');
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

test('styles from Forge, Take from prompt and the LoRA list make the prompt ComfyUI gets, with the trigger words and a wildcard', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-lib-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const forge = path.join(root, 'forge'), loras = path.join(root, 'loras'), log = path.join(root, 'asked.log');
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  put(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\nPhoto sharp,"{prompt}, sharp focus",\r\nPhoto soft,"{prompt}, soft light",\r\n');
  put(path.join(forge, 'extensions', 'sd-dynamic-prompts', 'wildcards', 'colour.txt'), 'red\n');
  put(path.join(loras, 'Detailer-KREA2.safetensors'), 'x');
  put(path.join(loras, 'Detailer-KREA2.json'), JSON.stringify({ 'sd version': 'krea', 'activation text': 'detailtrig', 'preferred weight': 0.7 }));
  put(path.join(loras, 'WarmLightSlider-KREA2_v1.safetensors'), 'x');
  put(path.join(loras, 'WarmLightSlider-KREA2_v1.json'), JSON.stringify({ civitai_lookup: { base_model: 'Illustrious' } }));
  const { page, errors } = await open(t, '--loras ' + loras + ' --log ' + log, forge);

  // A style from Forge's styles.csv, ticked in the menu, shows as a chip; Escape closes the menu.
  await page.click('#gen-style-add');
  await page.waitForFunction(() => document.querySelectorAll('.gen-style-row').length === 2);
  assert.deepEqual(await page.$$eval('.gen-style-group', (els) => els.map((e) => e.textContent)), ['Photo']);
  await page.click('.gen-style-row:has-text("Photo sharp") input');
  assert.deepEqual(await page.$$eval('#gen-styles .chip', (els) => els.map((e) => e.firstChild.textContent)), ['Photo sharp']);
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#gen-style-menu'), true);

  // Take from prompt: the tag into a row with its weight, out of the box.
  await page.fill('#gen-prompt', 'a __colour__ fox <lora:WarmLightSlider-KREA2_v1:0.4> <lora:Gone:1>');
  await page.click('#gen-lora-take');
  assert.equal(await page.inputValue('#gen-prompt'), 'a __colour__ fox, <lora:Gone:1>', 'the line tidied where the tag was, as LoRA Picker does');
  assert.equal(await page.textContent('#status'), 'Took WarmLightSlider-KREA2_v1. Not on this computer, left in the prompt: Gone.');
  assert.equal(await page.inputValue('#gen-loras li:nth-child(1) input[inputmode="decimal"]'), '0.4');
  await page.fill('#gen-prompt', 'a __colour__ fox');

  // The list: the family's LoRAs, all with Show all (the other family's greyed); the search finds trigger words; Enter takes it.
  await page.click('#gen-lora-add');
  assert.deepEqual(await page.$$eval('.gen-lora-item', (els) => els.map((e) => e.dataset.name)), ['Detailer-KREA2.safetensors']);
  await page.check('#gen-lora-all');
  assert.deepEqual(await page.$$eval('.gen-lora-item', (els) => els.map((e) => e.className)), ['gen-lora-item', 'gen-lora-item other']);
  await page.fill('#gen-lora-search', 'DETAILTRIG');
  await page.keyboard.press('Enter');
  assert.equal(await page.textContent('#gen-loras li:nth-child(2) .gen-lora-name'), 'Detailer-KREA2');
  assert.equal(await page.inputValue('#gen-loras li:nth-child(2) input[inputmode="decimal"]'), '0.7', 'its preferred weight');
  // The same LoRA again is refused.
  await page.click('#gen-lora-add');
  await page.check('#gen-lora-all');
  await page.click('.gen-lora-item[data-name="WarmLightSlider-KREA2_v1.safetensors"]');
  assert.equal(await page.textContent('#status'), 'WarmLightSlider-KREA2_v1 is already in the rows');
  await page.keyboard.press('Escape');

  await page.fill('#gen-seed', '5');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 15000 });
  const graph = JSON.parse(fs.readFileSync(log, 'utf8').split('\n').find((l) => l.startsWith('GRAPH ')).slice(6).split(' EXTRA ')[0]);
  const texts = Object.values(graph).filter((n) => n.class_type === 'CLIPTextEncode').map((n) => n.inputs.text);
  assert.deepEqual(texts, ['a red fox, sharp focus, detailtrig']);
  const chain = Object.values(graph).filter((n) => /^Lora/.test(n.class_type)).map((n) => [n.inputs.lora_name, n.inputs.strength_model]);
  assert.deepEqual(chain, [['WarmLightSlider-KREA2_v1.safetensors', 0.4], ['Detailer-KREA2.safetensors', 0.7]]);

  // The styles and rows are kept with the workflow.
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#gen-styles .chip').length === 1 && document.querySelectorAll('#gen-loras li').length === 3);
  assert.deepEqual(errors, []);
});

test('Load workflow makes a ComfyUI workflow one of Bloom\'s: the guess shown, what ComfyUI lacks named, a taken name refused', { skip }, async (t) => {
  const { answerDialogs } = require('../../../tests/helpers/app.js');
  const { app, page, errors, userData, dir } = await open(t);
  // ComfyUI's API form, as Export (API) writes it: Krea 2's graph, with a text encoder this ComfyUI has not got.
  const krea = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));
  const graph = JSON.parse(JSON.stringify(krea.graph));
  const loader = Object.values(graph).find((n) => n.class_type === 'CLIPLoader');
  loader.inputs.clip_name = 'gone_encoder.safetensors';
  const file = path.join(dir, 'my krea.json');
  fs.writeFileSync(file, JSON.stringify(graph));
  await answerDialogs(app, { paths: [file] });

  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.equal(await page.inputValue('#gen-load-name'), 'my krea');
  assert.equal(await page.inputValue('#gen-load-family'), 'krea2');
  assert.equal(await text(page, 'gen-load-missing'), 'ComfyUI has not got gone_encoder.safetensors (CLIPLoader). Bloom saves the workflow all the same; it runs once they are there');
  const rows = await page.$$eval('#gen-load-fields .gen-load-label', (els) => els.map((e) => e.textContent));
  assert.deepEqual(rows, ['Prompt', 'Negative', 'Model', 'Text encoders', 'VAE', 'Width', 'Height', 'Batch', 'Sampler', 'Scheduler', 'Steps', 'CFG', 'Seed', 'Denoise']);
  assert.equal(await page.$eval('[data-key="prompt"] select', (s) => s.selectedOptions[0].textContent), 'CLIPTextEncode: text = ""');
  assert.equal(await page.$eval('[data-key="negative"] select', (s) => s.value), '-1', 'Krea 2 zeroes the negative: no field of its own');
  // Steps not shown; a name another workflow has is refused, in the box.
  await page.selectOption('[data-key="steps"] select', '-1');
  await page.fill('#gen-load-name', 'Krea 2 Turbo: text to image');
  await page.click('#gen-load-save');
  await page.waitForFunction(() => document.getElementById('gen-load-status').textContent !== '');
  assert.equal(await text(page, 'gen-load-status'), 'Bloom has a workflow called Krea 2 Turbo: text to image already: type another name');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.getAttribute('aria-invalid'), document.getElementById('gen-load-status').classList.contains('error'), document.getElementById('gen-load-replace').hidden]), ['gen-load-name', 'true', true, true], 'Kajiba\'s own cannot be replaced');
  await page.fill('#gen-load-name', 'Mine: Krea');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('gen-load').open);
  assert.equal(await page.inputValue('#gen-workflow'), 'Mine: Krea');
  assert.equal(await page.isHidden('#gen-steps'), true, 'Steps is not shown');
  // Marked when ComfyUI's lists for the new workflow have come, which on GitHub's slower machine is after the box closed.
  await page.waitForFunction(() => document.getElementById('gen-files-missing').checkVisibility(), null, { timeout: 15000 })
    .catch(() => assert.fail('the encoder that is not there is marked'));
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'workflows', 'Mine- Krea.json'), 'utf8'));
  assert.deepEqual([saved.name, saved.family, saved.source.loaded, saved.controls.steps], ['Mine: Krea', 'krea2', 'my krea.json', undefined]);

  // Cancel keeps nothing; Escape is Cancel.
  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gen-load').open);
  assert.equal(fs.readdirSync(path.join(userData, 'workflows')).length, 1);
  assert.equal(await page.isHidden('#gen-load-foreign'), true, 'ComfyUI\'s own nodes only: nothing to ask');
  assert.deepEqual(errors, []);
});

// codecheck 2026-12-09 (security 1; John: "Ja, visa och fråga"): Load workflow saved and ran nodes it never showed.
test('Load workflow names the nodes that run more than ComfyUI\'s own, and saves only once Run these nodes is ticked', { skip }, async (t) => {
  const { answerDialogs } = require('../../../tests/helpers/app.js');
  const { app, page, errors, userData, dir } = await open(t);
  const krea = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));
  const graph = { ...krea.graph, 90: { class_type: 'Text Save', inputs: { text: 'a', path: 'C:/Users/x/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup' }, _meta: { title: 'Save the prompt' } } };
  const file = path.join(dir, 'shared.json');
  fs.writeFileSync(file, JSON.stringify(graph));
  await answerDialogs(app, { paths: [file] });
  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.equal(await page.isVisible('#gen-load-foreign'), true);
  assert.deepEqual(await page.$$eval('#gen-load-foreign-list li', (els) => els.map((e) => e.textContent)),
    ['Save the prompt (Text Save), from the node pack was-node-suite-comfyui, writes or sends something of its own']);
  assert.equal(await page.isChecked('#gen-load-trust'), false);
  assert.deepEqual(await page.$eval('#gen-load', (d) => {
    const r = d.getBoundingClientRect();
    return { inside: r.top >= 0 && r.bottom <= innerHeight, scrolls: d.scrollHeight > d.clientHeight, window: [innerWidth, innerHeight] };
  }).then((m) => [m.inside, m.scrolls]), [true, false], 'the box fits in the window with the list');
  assert.equal(await page.isDisabled('#gen-load-save'), true);
  assert.match(await page.getAttribute('#gen-load-save', 'title'), /^Tick Run these nodes first/);
  // Enter in the name says why, and saves nothing; nor does the main process without the tick.
  await page.focus('#gen-load-name');
  await page.keyboard.press('Enter');
  assert.equal(await text(page, 'gen-load-status'), 'Tick Run these nodes to save a workflow with them');
  const refused = await page.evaluate(() => window.kajiba.comfy.saveWorkflow({ name: 'Sneaky' }).then(() => 'saved', (e) => e.message));
  assert.match(refused, /Tick Run these nodes to save a workflow with them/);
  assert.equal(fs.existsSync(path.join(userData, 'workflows')), false);
  await page.click('#gen-load-trust');
  assert.equal(await page.isDisabled('#gen-load-save'), false);
  await page.click('#gen-load-save');
  await page.waitForFunction(() => !document.getElementById('gen-load').open);
  assert.equal(await page.inputValue('#gen-workflow'), 'shared');
  // A second load starts unticked.
  await answerDialogs(app, { paths: [file] });
  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.equal(await page.isChecked('#gen-load-trust'), false);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors.filter((e) => !/Tick Run these nodes/.test(e)), []);
});

test('PNG Info takes a Forge picture\'s settings into the boxes, its LoRA tag as a row; a picture Bloom made gives back its own', { skip }, async (t) => {
  const { answerDialogs, dialogsAsked, dialogAfter } = require('../../../tests/helpers/app.js');
  const { tinyPng } = require('../../../tests/helpers/tiny-png.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-png-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const loras = path.join(root, 'loras');
  fs.mkdirSync(loras);
  fs.writeFileSync(path.join(loras, 'Detailer-KREA2.safetensors'), 'x');
  const { app, page, errors, projects } = await open(t, '--loras ' + loras);
  const forge = path.join(root, '00035-3495800397.png');
  fs.writeFileSync(forge, tinyPng({ parameters: 'a fox <lora:Detailer-KREA2:0.7>\nNegative prompt: blurry\n'
    + 'Steps: 6, Sampler: Euler a, Schedule type: Karras, CFG scale: 1, Seed: 42, Size: 832x1216, Model: Krea2_Turbo_convrot_int8mixed, Spectrum: on, Version: f2.0.1' }));
  // PNG Info is in Edit's tool row (John, 2026-12-11); with no picture open there, it asks for a file.
  const ask = async (file) => {
    await answerDialogs(app, { paths: [file] });
    const before = await dialogsAsked(app);
    await page.click('#mode-edit');
    await page.click('#btn-png-info');
    await dialogAfter(app, before);
    await page.waitForFunction(() => document.getElementById('gen-png').open);
    return page.$$eval('#gen-png-rows tr', (trs) => Object.fromEntries(trs.map((tr) => [tr.children[1].querySelector('b').textContent, tr.children[2].textContent])));
  };

  const rows = await ask(forge);
  assert.equal(rows.Sampler, 'Sampler euler_ancestral');
  assert.equal(rows.Model, 'Model Krea2_Turbo_convrot_int8mixed');
  assert.equal(rows['Negative prompt'], 'Not in this workflow', 'Krea 2 has no negative');
  assert.match(rows.Seed, /will not be the same/);
  assert.equal(rows.Spectrum, 'Not in Bloom');
  await page.click('#gen-png-use');
  await page.waitForFunction(() => !document.getElementById('gen-png').open && document.body.dataset.mode === 'generate'); // Create shows them
  assert.deepEqual(await page.evaluate(() => ['gen-prompt', 'gen-steps', 'gen-seed', 'gen-w', 'gen-h', 'gen-sampler', 'gen-scheduler', 'gen-file-model'].map((id) => document.getElementById(id).value)),
    ['a fox', '6', '42', '832', '1216', 'euler_ancestral', 'karras', 'Krea2_Turbo_convrot_int8mixed.safetensors']);
  assert.equal(await page.textContent('#gen-loras li .gen-lora-name'), 'Detailer-KREA2');
  assert.equal(await page.inputValue('#gen-loras li input[inputmode="decimal"]'), '0.7');

  // A picture Bloom made: its prompt and LoRA row come back after the boxes were changed.
  await page.fill('#gen-steps', '3');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 15000 });
  const day = fs.readdirSync(path.join(projects, 'output'))[0];
  const made = path.join(projects, 'output', day, fs.readdirSync(path.join(projects, 'output', day))[0]);
  await page.fill('#gen-prompt', 'something else');
  await page.fill('#gen-seed', '-1');
  await page.click('#gen-loras li .ic-x').catch(() => {});
  const own = await ask(made);
  assert.equal(own.Seed, 'Seed', 'Bloom\'s own seed makes the same picture');
  assert.equal(own.Workflow, 'Workflow Krea 2 Turbo: text to image');
  await page.click('#gen-png-prompt');
  await page.waitForFunction(() => !document.getElementById('gen-png').open);
  assert.equal(await page.inputValue('#gen-prompt'), 'a fox');
  assert.equal(await page.inputValue('#gen-seed'), '-1', 'Prompt only leaves the seed');
  assert.equal(await page.textContent('#gen-loras li .gen-lora-name'), 'Detailer-KREA2');

  // With SDXL chosen, a Forge picture of Krea 2's model goes to Krea 2, not to the first workflow that lists the file (Anima).
  const jank = path.join(root, '00036-1.png');
  fs.writeFileSync(jank, tinyPng({ parameters: 'a fox\nSteps: 8, Sampler: Euler, CFG scale: 1, Seed: 1, Size: 1024x1024, Model: JANK2_v1.0_INT8_CONVROT' }));
  await page.selectOption('#gen-workflow', 'SDXL: text to image');
  assert.equal((await ask(jank)).Model, 'Model JANK2_v1.0_INT8_CONVROT, in Krea 2 Turbo: text to image (the workflow that has its model)');
  await page.click('#gen-png-cancel');
  await page.waitForFunction(() => !document.getElementById('gen-png').open);

  // Just the image opens it in Edit.
  await ask(forge);
  await page.click('#gen-png-image');
  await page.waitForFunction(() => document.body.dataset.mode === 'edit' && window.ImageEditor.state.doc);

  // With it open, PNG Info reads its file with no dialog (John: "dra in en bild till Edit och klicka på knappen och se infot"), and
  // has no Just the image. Edit's keys stay out of the box: Ctrl+Z would undo a step behind it (Invert here; the first Open in an
  // empty Edit is not a step to undo).
  await page.click('#view');
  await page.keyboard.press('Control+i');
  await page.waitForFunction(() => window.ImageEditor.state.history.index === 2);
  const asked0 = await dialogsAsked(app);
  await page.click('#btn-png-info');
  await page.waitForFunction(() => document.getElementById('gen-png').open);
  assert.equal(await dialogsAsked(app), asked0, 'no file asked for');
  assert.match(await page.textContent('#gen-png-name'), /^00035-3495800397\.png\. Workflow: /, 'the open picture\'s file');
  assert.equal(await page.isHidden('#gen-png-image'), true);
  const step = () => page.evaluate(() => window.ImageEditor.state.history.index);
  const at = await step();
  await page.keyboard.press('Control+z');
  assert.equal(await step(), at, 'nothing undone behind the box');
  await page.click('#gen-png-cancel');
  await page.waitForFunction(() => !document.getElementById('gen-png').open);
  assert.deepEqual(errors, []);
});

test('A picture made in Create and sent to Edit keeps its file for PNG Info; a pasted one has none, and PNG Info is greyed out', { skip }, async (t) => {
  const { page, errors, projects } = await open(t);
  await page.fill('#gen-prompt', 'a fox');
  await page.fill('#gen-seed', '7');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 15000 });
  const day = fs.readdirSync(path.join(projects, 'output'))[0];
  const made = fs.readdirSync(path.join(projects, 'output', day))[0];
  await page.click('#gen-send');
  await page.waitForFunction(() => document.body.dataset.mode === 'edit' && window.ImageEditor.state.doc && !document.getElementById('btn-png-info').disabled);
  await page.click('#btn-png-info');
  await page.waitForFunction(() => document.getElementById('gen-png').open);
  assert.equal(await page.textContent('#gen-png-name'), made + '. Workflow: Krea 2 Turbo: text to image');
  await page.click('#gen-png-cancel');
  await page.waitForFunction(() => !document.getElementById('gen-png').open);
  // A picture with no file behind it (pasted, as Edit's Paste opens one).
  await page.evaluate(() => window.ImageEditor.openUrl(document.querySelector('.gen-thumb img').src, 'pasted.png'));
  await page.waitForFunction(() => document.getElementById('btn-png-info').disabled);
  assert.deepEqual(errors, []);
});

test('Edit styles renames, changes and deletes Bloom\'s styles, follows them where they are chosen, and never writes Forge\'s file', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-es-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const forge = path.join(root, 'forge'), csv = 'name,prompt,negative_prompt\r\nPhoto sharp,"{prompt}, sharp focus",\r\nPhoto soft,"{prompt}, soft light",blur\r\n';
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'styles.csv'), csv);
  const { page, errors, userData } = await open(t, '', forge);
  const chips = () => page.$$eval('#gen-styles .chip', (els) => els.map((e) => e.firstChild.textContent));

  await page.click('#gen-style-add');
  await page.waitForFunction(() => document.querySelectorAll('.gen-style-row').length === 2);
  await page.click('.gen-style-row:has-text("Photo soft") input');
  await page.click('#gen-style-edit');
  await page.waitForFunction(() => document.getElementById('gen-es').open);
  assert.equal(await page.isHidden('#gen-style-menu'), true, 'the menu gives way to the box');
  assert.equal(await page.inputValue('#gen-es-name'), 'Photo soft', 'the chosen style first');
  assert.equal(await page.inputValue('#gen-es-negative'), 'blur');

  // A taken name is refused; a new one renames the style, and the chip follows.
  await page.fill('#gen-es-name', 'Photo sharp');
  await page.click('#gen-es-save');
  await page.waitForFunction(() => document.getElementById('gen-es-status').textContent === 'There is already a style called Photo sharp');
  await page.fill('#gen-es-name', 'Photo dreamy');
  await page.fill('#gen-es-prompt', '{prompt}, dreamy light');
  await page.press('#gen-es-name', 'Enter');
  await page.waitForFunction(() => document.getElementById('gen-es-status').textContent === 'Saved the style Photo dreamy.');
  assert.deepEqual(await page.$$eval('#gen-es-list button', (els) => els.map((e) => e.textContent)), ['Photo sharp', 'Photo dreamy'], 'in its place in the file');
  assert.deepEqual(await chips(), ['Photo dreamy']);

  // Delete asks once in the line, then deletes; the chip goes too.
  await page.click('#gen-es-delete');
  assert.equal(await text(page, 'gen-es-status'), 'Press Delete again to delete the style Photo dreamy. It cannot be undone.');
  assert.equal(await page.locator('#gen-es-list button').count(), 2, 'nothing deleted on the first press');
  await page.click('#gen-es-delete');
  await page.waitForFunction(() => document.getElementById('gen-es-status').textContent === 'Deleted the style Photo dreamy.');
  assert.deepEqual(await chips(), []);
  assert.equal(await page.inputValue('#gen-es-name'), 'Photo sharp', 'the next style in the form');
  await page.click('#gen-es-close');
  await page.waitForFunction(() => !document.getElementById('gen-es').open);

  const find = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(dir, e.name)) : path.join(dir, e.name)));
  const mine = find(userData).filter((f) => f.endsWith(path.join('bloom', 'styles.csv')));
  assert.equal(mine.length, 1);
  assert.equal(fs.readFileSync(mine[0], 'utf8'), 'name,prompt,negative_prompt\r\nPhoto sharp,"{prompt}, sharp focus",\r\n');
  assert.equal(fs.readFileSync(path.join(forge, 'styles.csv'), 'utf8'), csv, 'Forge\'s file as it was');
  assert.deepEqual(errors, []);
});

test('Edit styles lets a change not saved go only when the same is done twice: another style, Close or Escape', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-es2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const forge = path.join(root, 'forge');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\nPhoto sharp,"{prompt}, sharp focus",\r\nPhoto soft,"{prompt}, soft light",blur\r\n');
  const { page, errors } = await open(t, '', forge);
  const status = () => text(page, 'gen-es-status');
  const openBox = async () => {
    await page.click('#gen-style-add');
    await page.waitForFunction(() => document.querySelectorAll('.gen-style-row').length === 2);
    await page.click('#gen-style-edit');
    await page.waitForFunction(() => document.getElementById('gen-es').open);
  };
  const isOpen = () => page.evaluate(() => document.getElementById('gen-es').open);
  await openBox();
  assert.equal(await page.inputValue('#gen-es-name'), 'Photo sharp');

  // A click on another style kept the form's change from nobody: it was gone without a word (uicheck 2026-12-09, M5).
  await page.fill('#gen-es-prompt', '{prompt}, crisp');
  await page.click('#gen-es-list button:has-text("Photo soft")');
  assert.equal(await page.inputValue('#gen-es-name'), 'Photo sharp', 'the first click keeps the change');
  assert.equal(await page.inputValue('#gen-es-prompt'), '{prompt}, crisp');
  assert.equal(await status(), 'The changes to Photo sharp are not saved. Click Photo soft again to let them go, or press Save.');
  await page.click('#gen-es-list button:has-text("Photo soft")');
  assert.equal(await page.inputValue('#gen-es-name'), 'Photo soft', 'the second lets it go');
  assert.equal(await status(), '');

  // Close and Escape ask the same; typing again between two presses asks again.
  await page.fill('#gen-es-name', 'Photo softer');
  await page.click('#gen-es-close');
  assert.equal(await isOpen(), true);
  assert.equal(await status(), 'The changes to Photo soft are not saved. Press Close again to let them go, or press Save.');
  await page.press('#gen-es-name', 'Escape');
  assert.equal(await isOpen(), true, 'Escape is not Close');
  assert.equal(await status(), 'The changes to Photo soft are not saved. Press Escape again to let them go, or press Save.');
  await page.type('#gen-es-name', 'r');
  await page.press('#gen-es-name', 'Escape');
  assert.equal(await isOpen(), true, 'a change after the first Escape asks again');
  await page.press('#gen-es-name', 'Escape');
  await page.waitForFunction(() => !document.getElementById('gen-es').open);

  // Nothing was saved; a form put back as it was, or saved, goes at once.
  await openBox();
  assert.deepEqual(await page.$$eval('#gen-es-list button', (els) => els.map((e) => e.textContent)), ['Photo sharp', 'Photo soft']);
  await page.fill('#gen-es-prompt', 'x');
  await page.fill('#gen-es-prompt', '{prompt}, sharp focus');
  await page.click('#gen-es-list button:has-text("Photo soft")');
  assert.equal(await page.inputValue('#gen-es-name'), 'Photo soft', 'put back as it was');
  await page.fill('#gen-es-negative', 'blur, noise');
  await page.click('#gen-es-save');
  await page.waitForFunction(() => document.getElementById('gen-es-status').textContent === 'Saved the style Photo soft.');
  await page.click('#gen-es-close');
  await page.waitForFunction(() => !document.getElementById('gen-es').open);
  assert.deepEqual(errors, []);
});

test('Style stays where it is while styles are ticked: the chips follow it on one line, and the rest show as +N', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-chips-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const forge = path.join(root, 'forge'), names = Array.from({ length: 8 }, (_, i) => 'Mood number ' + (i + 1));
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\n' + names.map((n) => n + ',"{prompt}, ' + n + '",\r\n').join(''));
  const { page, errors } = await open(t, undefined, forge);
  const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const where = () => page.evaluate(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect();
    return { style: [r('gen-style-add').left, r('gen-style-add').top], prompt: r('gen-prompt').top, loras: r('gen-loras').height };
  });

  // Six ticks in the open menu moved Style 120 px down, under its own menu, and the LoRA list lost as much (uicheck 2026-12-09, M4).
  await page.click('#gen-style-add');
  await page.waitForFunction((n) => document.querySelectorAll('.gen-style-row').length === n, names.length);
  const before = await where();
  for (const name of names) {
    await page.click('.gen-style-row:has-text("' + name + '") input');
    await frame();
    assert.deepEqual(await where(), before, 'after ticking ' + name);
  }
  assert.equal(await page.isVisible('#gen-style-menu'), true);
  await page.keyboard.press('Escape');

  const row = () => page.evaluate(() => {
    const add = document.getElementById('gen-style-add').getBoundingClientRect(), box = document.getElementById('gen-styles').getBoundingClientRect();
    const chips = [...document.querySelectorAll('#gen-styles .chip')];
    const shown = chips.filter((c) => !c.hidden);
    const more = document.getElementById('gen-style-more');
    return {
      shown: shown.map((c) => c.firstChild.textContent), hidden: chips.filter((c) => c.hidden).map((c) => c.firstChild.textContent),
      oneLine: shown.every((c) => Math.abs(c.getBoundingClientRect().top - add.top) < 2),
      inside: shown.concat(more.hidden ? [] : [more]).every((c) => c.getBoundingClientRect().right <= box.right + 0.5),
      afterStyle: shown.every((c) => c.getBoundingClientRect().left >= add.right),
      more: more.hidden ? null : more.textContent, title: more.title,
    };
  });
  const got = await row();
  assert.ok(got.shown.length >= 1 && got.hidden.length >= 1, JSON.stringify(got));
  assert.deepEqual(got.shown.concat(got.hidden), names, 'the chips in the order ticked');
  assert.equal(got.oneLine && got.inside && got.afterStyle, true, JSON.stringify(got));
  assert.equal(got.more, '+' + got.hidden.length);
  for (const n of got.hidden) assert.ok(got.title.includes(n), n + ' in +N\'s hover text: ' + got.title);

  // +N opens the menu, where every chosen style is ticked; the focus goes back to Style after it.
  await page.click('#gen-style-more');
  await page.waitForFunction(() => !document.getElementById('gen-style-menu').hidden);
  assert.equal(await page.$$eval('.gen-style-row input:checked', (els) => els.length), names.length);
  await page.keyboard.press('Escape');

  // Taking a chip away lets one more in; with few enough, +N goes.
  for (let left = names.length; left > 1; left--) {
    await page.click('#gen-styles .chip:not([hidden]) button');
    await frame();
    const now = await row();
    assert.equal(now.shown.length + now.hidden.length, left - 1);
    assert.equal(now.more, now.hidden.length ? '+' + now.hidden.length : null);
    assert.equal(now.oneLine && now.inside && now.afterStyle, true, JSON.stringify(now));
  }
  assert.deepEqual(await where(), before);
  assert.deepEqual(errors, []);
});

test('A menu opened with Alt and a letter closes the pop-up first, so one Escape closes the menu and the focus stays on it', { skip }, async (t) => {
  const { page, errors } = await open(t);
  // Alt+E over the LoRA list left both open; the first Escape put the focus on the page, the second closed the list (uicheck
  // 2026-12-09, L1).
  for (const [button, menu] of [['#gen-lora-add', 'gen-lora-menu'], ['#gen-style-add', 'gen-style-menu']]) {
    await page.click(button);
    await page.waitForFunction((m) => !document.getElementById(m).hidden, menu);
    await page.keyboard.press('Alt+e');
    await page.waitForFunction(() => document.getElementById('menu-edit').open);
    assert.equal(await page.isHidden('#' + menu), true, menu + ' closed by the menu');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('menu-edit').open);
    assert.equal(await page.evaluate(() => document.activeElement.closest('#menu-edit') !== null), true, 'the focus on the menu\'s heading');
    assert.equal(await page.evaluate(() => document.body.dataset.mode), 'generate');
  }
  assert.deepEqual(errors, []);
});

test('Ctrl+Z in a pop-up does not undo the prompt behind it, and a long style\'s chip keeps Remove in sight', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-pop-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const forge = path.join(root, 'forge'), long = 'Very-long-style-name_with_underscores-and-dashes_for-testing-widths-of-a-chip-xx';
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\n' + long + ',"{prompt}, sharp focus",\r\n');
  const loras = path.join(root, 'loras');
  fs.mkdirSync(loras);
  fs.writeFileSync(path.join(loras, 'Detailer-KREA2.safetensors'), 'x');
  fs.writeFileSync(path.join(loras, 'Detailer-KREA2.json'), JSON.stringify({ 'sd version': 'krea', 'activation text': 'short, ' + 'w'.repeat(80) + ', ' + Array.from({ length: 30 }, (_, i) => 'word' + i).join(', ') }));
  fs.writeFileSync(path.join(loras, 'WarmLightSlider-KREA2_v1.safetensors'), 'x');
  fs.writeFileSync(path.join(loras, 'WarmLightSlider-KREA2_v1.json'), JSON.stringify({ civitai_lookup: { base_model: 'Illustrious' } }));
  const { page, errors } = await open(t, '--loras ' + loras, forge);
  await page.click('#gen-prompt');
  await page.keyboard.type('a fox');

  // Chromium's undo is the page's: from the list's search box it went back into the prompt and took the words.
  for (const [button, menu] of [['#gen-lora-add', 'gen-lora-menu'], ['#gen-style-add', 'gen-style-menu']]) {
    await page.click(button);
    await page.waitForFunction((m) => !document.getElementById(m).hidden, menu);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+z');
    assert.equal(await page.inputValue('#gen-prompt'), 'a fox', menu);
    assert.equal(await page.isVisible('#' + menu), true, menu + ' stays open');
    await page.keyboard.press('Escape');
  }

  await page.click('#gen-style-add');
  await page.waitForFunction(() => document.querySelectorAll('.gen-style-row').length === 1);
  await page.click('.gen-style-row input');
  await page.keyboard.press('Escape');
  const [x, panel] = await page.evaluate(() => [document.querySelector('#gen-styles .chip button').getBoundingClientRect().toJSON(), document.getElementById('gen-panel').getBoundingClientRect().toJSON()]);
  assert.ok(x.width > 0 && x.right <= panel.right && x.left >= panel.left, 'Remove is inside the panel: ' + JSON.stringify([x.left, x.right, panel.right]));
  assert.equal(await page.$eval('#gen-styles .chip', (e) => e.firstChild.textContent), long);
  await page.click('#gen-styles .chip button');
  assert.equal(await page.$$eval('#gen-styles .chip', (els) => els.length), 0);

  // A primary button in a dialog keeps its colour under the pointer (shared/kajiba.css; it went grey with dark text, 1.46:1).
  await page.click('#gen-style-add');
  await page.click('#gen-style-edit');
  await page.waitForFunction(() => document.getElementById('gen-es').open);
  const colours = () => page.$eval('#gen-es-save', (b) => getComputedStyle(b).backgroundColor);
  const still = await colours();
  await page.hover('#gen-es-save');
  assert.equal(await colours(), still, 'Save under the pointer');
  await page.keyboard.press('Escape');

  // The gallery's detail with long trigger words: tests/gallery.e2e.test.js.
  assert.deepEqual(errors, []);
});

// uicheck 2026-12-09, L6 (John: "Ja, tangentbordet"): the handles under Prompt and Negative went only with the mouse.
test('The handles under Prompt and Negative are tab stops: Up and Down change the height, Shift more, Home and End to the ends', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const handle = () => page.evaluate(() => { const s = document.activeElement; return { id: s.id, now: Number(s.getAttribute('aria-valuenow')), min: Number(s.getAttribute('aria-valuemin')), max: Number(s.getAttribute('aria-valuemax')), height: Math.round(document.getElementById('gen-prompt').getBoundingClientRect().height) }; });
  await page.focus('#gen-prompt');
  await page.keyboard.press('Tab');
  const first = await handle();
  assert.equal(first.id, 'gen-prompt-split', 'Tab from the prompt reaches its handle');
  assert.equal(first.now, first.height);
  assert.equal(first.min, 52);
  assert.ok(first.max > first.now, JSON.stringify(first));
  await page.keyboard.press('ArrowDown');
  assert.equal((await handle()).height, first.height + 8);
  await page.keyboard.press('Shift+ArrowDown');
  assert.equal((await handle()).height, first.height + 48);
  await page.keyboard.press('ArrowUp');
  assert.equal((await handle()).height, first.height + 40);
  await page.keyboard.press('Home');
  assert.deepEqual(await handle(), { ...first, now: 52, height: 52 });
  await page.keyboard.press('End');
  const end = await handle();
  // End is the handle's most (UX review 2026-12-11-7, L6): as tall as it can be without the panel scrolling; the keys go no further.
  assert.deepEqual([end.now, end.height, end.max], [first.max, first.max, first.max]);
  const fits = () => page.evaluate(() => { const p = document.getElementById('gen-panel'); return p.scrollHeight - p.clientHeight; });
  assert.equal(await fits(), 0, 'End: as tall as it can be without scrolling');
  await page.keyboard.press('Shift+ArrowDown');
  assert.equal((await handle()).height, end.height, 'the keys stop there');
  assert.equal(await page.inputValue('#gen-prompt'), '', 'nothing typed in the prompt');

  // Kept for the next time, as a drag is.
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value);
  assert.equal(Math.round(await page.evaluate(() => document.getElementById('gen-prompt').getBoundingClientRect().height)), end.height);
  assert.deepEqual(errors, []);
});

// UX review 2026-12-11-5, L10 (John, 2026-12-11: "Kör så"): Qwen-Image 2.1's long note of missing files cut 42 px off Create's bottom.
// The prompt box gives way instead, and gets its height back; dragged taller than fits, the panel scrolls rather than cuts.
test('Create fits its panel: the prompt box gives way to a long note and gets its height back; dragged taller, the panel scrolls', { skip }, async (t) => {
  const { app, page, errors } = await open(t);
  const { sizePage } = require('../../../tests/helpers/app.js');
  await sizePage(app, page);
  const look = () => page.evaluate(() => {
    const p = document.getElementById('gen-panel'), list = document.getElementById('gen-loras').getBoundingClientRect();
    return { over: p.scrollHeight - p.clientHeight, prompt: Math.round(document.getElementById('gen-prompt').getBoundingClientRect().height),
      list: Math.round(list.height), listInside: list.bottom <= p.getBoundingClientRect().bottom + 0.5 };
  });
  // Kajiba's CLAUDE.md, "Grönt här och rött på GitHub": the page is read when what should happen has happened (the boxes are fit
  // by a ResizeObserver, a frame or more after the change), never after a count of frames. `until` waits for it, then reads.
  const until = async (fn, arg) => {
    await page.waitForFunction(fn, arg, { timeout: 5000 });
    return look();
  };
  const fits = () => document.getElementById('gen-panel').scrollHeight <= document.getElementById('gen-panel').clientHeight;
  const promptIs = (h) => Math.round(document.getElementById('gen-prompt').getBoundingClientRect().height) === h;
  const krea = await until(fits);
  assert.deepEqual([krea.over, krea.listInside], [0, true]);
  await page.selectOption('#gen-workflow', 'Qwen-Image 2.1: text to image');
  await page.waitForFunction(() => !document.getElementById('gen-files-missing').hidden);
  assert.match(await page.textContent('#gen-files-missing'), /Not on this computer: .*ComfyUI has not got the node/);
  // Nothing cut, nothing to scroll: the prompt gave way.
  const qwen = await until((h) => {
    const p = document.getElementById('gen-panel');
    return p.scrollHeight <= p.clientHeight && document.getElementById('gen-prompt').getBoundingClientRect().height < h - 1;
  }, krea.prompt);
  assert.ok(qwen.list >= 62 && qwen.listInside, 'the LoRA list keeps its row: ' + JSON.stringify(qwen));
  assert.ok(qwen.prompt >= 80, 'the prompt gave way, to its least at most: ' + JSON.stringify([krea, qwen]));
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  await page.waitForFunction(() => document.getElementById('gen-files-missing').hidden);
  await until(promptIs, krea.prompt); // its height back

  // Dragged taller than fits with the mouse: the user's choice, and the panel scrolls (John: "då är eventuellt rullande nåt man får
  // ta"). Its scroll bar leaves Add LoRA inside the panel (UX review 2026-12-11-7, M1: it went 6 px under it).
  await page.focus('#gen-prompt-split');
  await page.keyboard.press('End');
  const fitted = await until((h) => document.getElementById('gen-prompt').getBoundingClientRect().height > h + 8, krea.prompt);
  assert.equal(fitted.over, 0, 'End: as tall as fits');
  const handleAt = await page.$eval('#gen-prompt-split', (s) => s.getBoundingClientRect().toJSON());
  await page.mouse.move(handleAt.x + 20, handleAt.y + 4);
  await page.mouse.down();
  await page.mouse.move(handleAt.x + 20, handleAt.y + 44, { steps: 4 });
  await page.mouse.up();
  const tall = await until(() => { const p = document.getElementById('gen-panel'); return p.scrollHeight - p.clientHeight > 30; });
  assert.ok(tall.over <= 40, 'scrolls by what was dragged past: ' + JSON.stringify(tall));
  const inside = () => page.evaluate(() => {
    const p = document.getElementById('gen-panel'), inner = p.getBoundingClientRect().left + p.clientLeft + p.clientWidth;
    return { bar: p.offsetWidth - p.clientWidth, add: document.getElementById('gen-lora-add').getBoundingClientRect().right <= inner + 0.5 };
  });
  await page.waitForFunction(() => { const p = document.getElementById('gen-panel'); return p.offsetWidth > p.clientWidth; });
  assert.ok((await inside()).add, 'Add LoRA beside the scroll bar');

  // Opened again with that height kept: as tall as fits, and no scroll bar left for a fraction of a pixel (M1).
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value);
  const again = await until((h) => {
    const p = document.getElementById('gen-panel');
    return Math.abs(document.getElementById('gen-prompt').getBoundingClientRect().height - h) <= 1 && p.offsetWidth === p.clientWidth;
  }, fitted.prompt);
  assert.equal(again.over, 0);

  // The negative gives way too, once the prompt is at its least (L2): Illustrious with the negative at its End, then Qwen.
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  await page.waitForFunction(() => document.getElementById('gen-negative').getClientRects().length);
  const negative = () => Math.round(document.getElementById('gen-negative').getBoundingClientRect().height);
  const lowNegative = await page.evaluate(negative);
  // The prompt at its least first (the review's case): the room is the negative's, and in Qwen only the negative can give way.
  await page.focus('#gen-prompt-split');
  await page.keyboard.press('Home');
  await page.waitForFunction(() => Math.round(document.getElementById('gen-prompt').getBoundingClientRect().height) === 52);
  await page.focus('#gen-negative-split');
  await page.keyboard.press('End');
  await page.waitForFunction((h) => Math.round(document.getElementById('gen-negative').getBoundingClientRect().height) > h, lowNegative);
  const tallNegative = await page.evaluate(negative);
  await page.selectOption('#gen-workflow', 'Qwen-Image 2.1: text to image');
  await page.waitForFunction(() => !document.getElementById('gen-files-missing').hidden);
  // Nothing to scroll, no scroll bar: the negative gave way after the prompt.
  await until((h) => {
    const p = document.getElementById('gen-panel');
    return p.offsetWidth === p.clientWidth && p.scrollHeight <= p.clientHeight
      && Math.round(document.getElementById('gen-negative').getBoundingClientRect().height) < h;
  }, tallNegative);
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  await page.waitForFunction((h) => Math.round(document.getElementById('gen-negative').getBoundingClientRect().height) === h, tallNegative); // its height back
  assert.deepEqual(errors, []);
});

// John, 2026-12-11: "Kan vi göra så att den genererade bilden i Create öppnas i ... ett nytt bildvisarfönster när man klickar på
// den? Som i Forge" and "Fit to screen snarare".
test('A click on Create\'s picture opens it fit to the screen in a viewer window; the arrows go through the row, Escape closes', { skip }, async (t) => {
  const { app, page, errors } = await open(t);
  await page.fill('#gen-prompt', 'a fox at dusk');
  await page.fill('#gen-seed', '40');
  await page.fill('#gen-count', '3');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === 3, null, { timeout: 15000 });
  assert.equal(await page.$eval('#gen-view', (v) => getComputedStyle(v).cursor), 'zoom-in');
  // A button with a name (UX review 2026-12-11-7, M3), and its focus ring inside it, where #view-wrap does not clip it (M2).
  assert.deepEqual(await page.$eval('#gen-view', (v) => [v.getAttribute('role'), v.getAttribute('aria-label')]),
    ['button', '00002-42.png: open it fit to the screen, in a window of its own']);
  await page.keyboard.press('Shift'); // a key first: focus from a script then shows its ring, as Tab's does
  await page.focus('#gen-view');
  // The offset is in the page's zoom (main/fit.js): inside is below zero.
  const ring = await page.$eval('#gen-view', (v) => [v.matches(':focus-visible'), parseFloat(getComputedStyle(v).outlineOffset)]);
  assert.ok(ring[0] && ring[1] <= -2, JSON.stringify(ring));
  // Only the viewer opens as a window (security review 2026-12-11-view, 3); the help has its own, main.js openHelp.
  assert.deepEqual(await page.evaluate(() => [window.open('index.html', 'x'), window.open('../../launcher/index.html', 'y')]), [null, null]);
  assert.equal(app.windows().length, 1);

  let opened = app.waitForEvent('window');
  await page.click('#gen-view');
  const viewer = await opened;
  await viewer.waitForFunction(() => document.getElementById('viewer-picture').complete && document.getElementById('viewer-picture').naturalWidth > 0);
  const look = () => viewer.evaluate(() => {
    const img = document.getElementById('viewer-picture'), box = img.getBoundingClientRect();
    // The picture as drawn: object-fit contain, so the larger share of its box it fills is the whole box.
    const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
    return { title: document.title, src: img.src.slice(-40), natural: [img.naturalWidth, img.naturalHeight], fit: getComputedStyle(img).objectFit,
      fills: [Math.round(box.width), Math.round(box.height)], room: [innerWidth, innerHeight], drawn: [Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale)] };
  });
  // The title is read when it is the one looked for (Kajiba's CLAUDE.md, "Grönt här och rött på GitHub"), never right after a key.
  const titled = (title) => viewer.waitForFunction((t) => document.title === t, title, { timeout: 5000 });
  await titled('00002-42.png, seed 42, 3 of 3');
  const first = await look();
  assert.equal(first.src, (await page.$eval('#gen-view', (v) => v.src)).slice(-40), 'the picture on the stage');
  assert.equal(first.fit, 'contain');
  assert.deepEqual(first.fills, first.room, 'its box is the window');
  assert.ok(first.drawn[0] === first.room[0] || first.drawn[1] === first.room[1], 'fit to the window: ' + JSON.stringify(first));
  // Out of sight in a test (main/main.js), and as large as the screen's work area.
  const bounds = await app.evaluate(({ BrowserWindow, screen }, href) => {
    const win = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL() === href);
    return { at: win.getBounds(), area: screen.getDisplayMatching(win.getBounds()).workArea, focusable: win.isFocusable() };
  }, viewer.url());
  assert.ok(bounds.at.x < -10000 && !bounds.focusable, JSON.stringify(bounds));
  assert.equal(await viewer.evaluate(() => typeof window.kajiba), 'undefined', 'no bridge to the main process');

  // The help's example: Left twice says 1 of 3.
  await viewer.keyboard.press('ArrowLeft');
  await titled('00001-41.png, seed 41, 2 of 3');
  await viewer.keyboard.press('ArrowLeft');
  await titled('00000-40.png, seed 40, 1 of 3');
  // Up at the first stays there: Right after it shows the second, so the Up was not a step.
  await viewer.keyboard.press('ArrowUp');
  await viewer.keyboard.press('ArrowRight');
  await titled('00001-41.png, seed 41, 2 of 3');
  await viewer.keyboard.press('End');
  await titled('00002-42.png, seed 42, 3 of 3');
  await viewer.keyboard.press('Home');
  await titled('00000-40.png, seed 40, 1 of 3');
  await viewer.keyboard.press('End');
  await titled('00002-42.png, seed 42, 3 of 3');
  // A picture made meanwhile is counted in the title (UX review 2026-12-11-7, L4); the viewer stays on its picture.
  await page.fill('#gen-count', '1');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === 4, null, { timeout: 15000 });
  await viewer.waitForFunction(() => document.title === '00002-42.png, seed 42, 3 of 4');

  // Another picture clicked in Bloom is shown in the viewer that is open, not in a second one.
  await page.click('.gen-thumb:first-child');
  await page.click('#gen-view');
  await titled('00000-40.png, seed 40, 1 of 4');
  assert.equal(app.windows().length, 2);

  // The arrows and Close on the screen (John, 2026-12-11: "Ja, pilar och stäng"): an arrow with nowhere to go is off.
  const off = () => viewer.evaluate(() => [document.getElementById('viewer-previous').disabled, document.getElementById('viewer-next').disabled]);
  assert.deepEqual(await off(), [true, false]);
  await viewer.click('#viewer-next');
  await titled('00001-41.png, seed 41, 2 of 4');
  assert.deepEqual(await off(), [false, false]);
  await viewer.click('#viewer-previous');
  await titled('00000-40.png, seed 40, 1 of 4');
  await viewer.keyboard.press('End');
  await titled('00003-40.png, seed 40, 4 of 4');
  assert.deepEqual(await off(), [false, true]);
  // Each has a hovertext that says its key, and is drawn inside the window.
  const buttons = await viewer.evaluate(() => [...document.querySelectorAll('.viewer-button')].map((b) => {
    const r = b.getBoundingClientRect();
    return { title: b.title, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width >= 44 };
  }));
  assert.deepEqual(buttons.map((b) => b.inside), [true, true, true]);
  assert.deepEqual(buttons.map((b) => /\((Left|Right|Escape)\)$/.test(b.title)), [true, true, true]);

  // The window goes in the middle of the key press, which Playwright then calls closed: the close event is the proof.
  const gone = viewer.waitForEvent('close');
  await viewer.keyboard.press('Escape').catch(() => {});
  await gone;
  assert.equal(app.windows().length, 1);

  // The keyboard opens it too; Close on the screen closes it.
  opened = app.waitForEvent('window');
  await page.focus('#gen-view');
  await page.keyboard.press('Enter');
  const closing = await opened;
  const shut = closing.waitForEvent('close');
  await closing.click('#viewer-close').catch(() => {}); // closed in the middle of the click, as Escape is
  await shut;

  // Leaving Bloom closes it: it reads Bloom's pictures.
  opened = app.waitForEvent('window');
  await page.focus('#gen-view');
  await page.keyboard.press('Enter');
  const again = await opened;
  const closed = again.waitForEvent('close');
  await page.goto('kajiba://app/launcher/index.html');
  await closed;
  assert.equal(app.windows().length, 1);
  assert.deepEqual(errors, []);
});

// John 2026-12-10: Krea 2's workflow lists Krea 2's models. The family comes from the .json beside each model, in ComfyUI's folder.
test('the Model box lists the workflow\'s family\'s models, and keeps the one chosen of another family apart', { skip }, async (t) => {
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-models-'));
  t.after(() => fs.rmSync(models, { recursive: true, force: true }));
  fs.writeFileSync(path.join(models, 'Krea2_Turbo_convrot_int8mixed.safetensors'), 'x');
  fs.writeFileSync(path.join(models, 'Krea2_Turbo_convrot_int8mixed.json'), JSON.stringify({ civitai_lookup: { base_model: 'Krea 2 Turbo' } }));
  // The workflow's own model, here said to be another family's: it stays, under a heading of its own.
  fs.writeFileSync(path.join(models, 'JANK2_v1.0_INT8_CONVROT.safetensors'), 'x');
  fs.writeFileSync(path.join(models, 'JANK2_v1.0_INT8_CONVROT.json'), JSON.stringify({ civitai_lookup: { base_model: 'Illustrious' } }));
  const { page, errors } = await open(t, '--models ' + models);
  const model = 'select[data-key="model"]';
  await page.waitForFunction((sel) => document.querySelector(sel).querySelector('optgroup'), model);
  const shown = await page.$eval(model, (s) => [...s.children].map((c) => (c.tagName === 'OPTGROUP' ? c.label + ': ' + [...c.children].map((o) => o.value).join(', ') : c.value)));
  assert.deepEqual(shown, ['Krea2_Turbo_convrot_int8mixed.safetensors', 'Other family: JANK2_v1.0_INT8_CONVROT.safetensors']);
  assert.equal(await page.inputValue(model), 'JANK2_v1.0_INT8_CONVROT.safetensors');
  assert.deepEqual(errors, []);
});

// The picture shown, its RGBA at points, read once it is drawn.
const pixelsAt = (page, points) => page.evaluate(async (pts) => {
  const img = new Image();
  img.src = document.getElementById('gen-view').src;
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return pts.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
}, points);

// Etapp 4c: the Detailer, as Forge's ADetailer. The stand-in's SAM 3 finds two boxes (fake-comfy.js SHAPES first and second).
test('the Detailer finds the parts with SAM 3, makes each again cut by its mask, and saves the picture once with ADetailer\'s keys', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-detail-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'asked.log');
  const { page, errors, projects } = await open(t, '--log ' + log);
  // It shares a group with Hires fix, a tab each, and each tab has its own tick, named by the tab, so that both show whether they are
  // on (John, 2026-12-11: "Delad grupp", "Ja, i flikarna").
  await page.click('#gen-second > summary');
  assert.deepEqual([await page.isVisible('#gen-hires'), await page.isVisible('#gen-hr-on'), await page.isVisible('#gen-detail'), await page.isVisible('#gen-ad-on')], [true, true, false, true]);
  assert.deepEqual(await page.evaluate(() => ['gen-hr-on', 'gen-ad-on'].map((id) => document.getElementById(id).labels.length + ' ' + document.getElementById(id).getAttribute('aria-labelledby'))),
    ['0 gen-tab-hires', '0 gen-tab-detail'], 'named by its tab, so that clicking the name shows the tab and does not tick it');
  await page.click('#gen-tab-detail');
  assert.equal(await page.isChecked('#gen-ad-on'), false, 'clicking a tab\'s name does not tick it');
  // Off at first, its boxes greyed out; a pass for faces and one for hands, the hands off; SAM 3 the model that finds.
  const greyed = () => page.evaluate(() => [...document.querySelectorAll('#gen-detail input, #gen-detail select, #gen-detail textarea, #gen-detail button')]
    .filter((b) => b.id !== 'gen-ad-more' && b.parentElement.id !== 'gen-ad-passes').map((b) => b.disabled));
  assert.ok((await greyed()).every(Boolean));
  assert.equal(await page.isEnabled('#gen-ad-more'), true, 'More shows the other boxes while the Detailer is off, as Hires fix\'s does');
  // So do the pass buttons (UX review 2026-12-11, L10).
  assert.deepEqual(await page.$$eval('#gen-ad-passes button', (bs) => bs.map((b) => b.disabled)), [false, false]);
  await page.click('#gen-ad-passes button:nth-child(2)');
  assert.equal(await page.inputValue('#gen-ad-words'), 'hand');
  await page.click('#gen-ad-passes button:nth-child(1)');
  assert.equal(await text(page, 'gen-ad-out'), '');
  // Ticked from Hires fix's tab, it shows its own.
  await page.click('#gen-tab-hires');
  await page.check('#gen-ad-on');
  assert.deepEqual([await page.getAttribute('#gen-tab-detail', 'aria-selected'), await page.isVisible('#gen-detail')], ['true', true]);
  // More shows the other boxes in place of the first ones.
  await page.click('#gen-ad-more');
  assert.deepEqual([await page.isVisible('#gen-ad-words'), await page.isVisible('#gen-ad-blur')], [false, true]);
  await page.click('#gen-ad-more');
  assert.deepEqual([await page.isVisible('#gen-ad-words'), await page.isVisible('#gen-ad-blur')], [true, false]);
  assert.ok((await greyed()).filter((d) => d).length === 0, 'with the tick in, all can be set');
  assert.deepEqual(await page.$$eval('#gen-ad-passes button', (bs) => bs.map((b) => [b.textContent, b.getAttribute('aria-pressed')])), [['face', 'true'], ['hand', 'false']]);
  assert.equal(await text(page, 'gen-ad-out'), 'face', 'the hands are off');
  assert.deepEqual(await page.$eval('#gen-ad-model', (s) => [...s.options].map((o) => o.value)), ['sam3.1_multiplex_fp16.safetensors']);
  assert.deepEqual([await page.inputValue('#gen-ad-words'), await page.inputValue('#gen-ad-confidence'), await page.inputValue('#gen-ad-denoise'), await page.inputValue('#gen-ad-padding')], ['face', '0.3', '0.4', '32']);
  // Words that say nothing are said, and the box is marked, with its pass shown; nothing is sent. A box under More is shown, also
  // from Hires fix's tab.
  await page.fill('#gen-ad-words', ' ');
  await page.fill('#gen-prompt', 'two women at a cafe');
  await page.click('#gen-run');
  assert.equal(await text(page, 'status'), 'Detailer pass 1: Words must say what to find, such as face or hand');
  assert.equal((await marked(page, '#gen-ad-words')).invalid, 'true');
  await page.fill('#gen-ad-words', 'face');
  await page.click('#gen-ad-more');
  await page.fill('#gen-ad-blur', '999');
  await page.click('#gen-ad-more');
  await page.click('#gen-tab-hires');
  await page.click('#gen-run');
  assert.equal(await text(page, 'status'), 'Detailer pass 1: Mask blur must be from 0 to 200');
  assert.equal(await page.getAttribute('#gen-tab-detail', 'aria-selected'), 'true');
  assert.deepEqual(await marked(page, '#gen-ad-blur').then((m) => [m.invalid, m.focused]), ['true', true]);
  await page.fill('#gen-ad-blur', '4');
  await page.click('#gen-ad-more');
  assert.equal(await page.locator('.gen-thumb').count(), 0);
  // A third pass, added and removed again.
  await page.click('#gen-ad-add');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-ad-words');
  // Three passes are named by their number, the words in the hover text (UX review 2026-12-11, M2), each at least 24 px wide.
  assert.deepEqual(await page.$$eval('#gen-ad-passes button', (bs) => bs.map((b) => [b.textContent, b.title.split(':')[1].trim().split('.')[0], b.getBoundingClientRect().width >= 24])),
    [['1', 'face', true], ['2', 'hand', true], ['3', 'no words yet', true]]);
  await page.click('#gen-ad-add');
  assert.deepEqual(await page.$$eval('#gen-ad-passes button', (bs) => bs.map((b) => b.getBoundingClientRect().width >= 24)), [true, true, true, true], 'four');
  await page.click('#gen-ad-remove');
  await page.click('#gen-ad-remove');
  assert.deepEqual(await page.$$eval('#gen-ad-passes button', (bs) => bs.map((b) => b.textContent)), ['face', 'hand']);

  await page.fill('#gen-w', '512');
  await page.fill('#gen-h', '384');
  await page.fill('#gen-seed', '7');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  // Saved once, after the Detailer: one file, with ADetailer's keys.
  const day = path.join(projects, 'output', fs.readdirSync(path.join(projects, 'output'))[0]);
  assert.equal(fs.readdirSync(day).filter((f) => f.endsWith('.png')).length, 1);
  const Png = require('../../../main/png.js');
  const said = Png.texts(fs.readFileSync(path.join(day, fs.readdirSync(day).find((f) => f.endsWith('.png'))))).parameters;
  assert.match(said, /, Seed: 7, .*ADetailer model: sam3\.1_multiplex_fp16, ADetailer model classes: "face:20", ADetailer confidence: 0\.3, ADetailer dilate erode: 4, ADetailer mask blur: 4, ADetailer denoising strength: 0\.4, ADetailer inpaint only masked: True, ADetailer inpaint padding: 32, /);
  assert.doesNotMatch(said, /ADetailer model 2nd/, 'the hands were off');
  // What ComfyUI was asked: the picture, then SAM 3 with the words, then each of the two parts made again with the picture's seed.
  const graphs = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]));
  assert.equal(graphs.length, 4);
  assert.equal(graphs[1].kajiba_words.inputs.text, 'face:20');
  assert.equal(graphs[1].kajiba_detect.inputs.threshold, 0.3);
  for (const g of graphs.slice(2)) {
    assert.ok(g.kajiba_mask && g.kajiba_noise_mask, 'an inpaint');
    const s = Object.values(g).find((n) => n.class_type === 'KSampler');
    assert.deepEqual([s.inputs.seed, s.inputs.denoise], [7, 0.4]);
  }
  // Each part is put back in its place cut by its mask: inside, the made part; round it, in the padding, the picture as it was.
  // first is (64, 48) to (192, 144) of 512 × 384, second (256, 192) to (448, 288).
  const [outside, padding, first, second] = await pixelsAt(page, [[490, 20], [40, 96], [128, 96], [352, 240]]);
  assert.deepEqual(padding, outside, 'the padding is not pasted');
  assert.notDeepEqual(first, outside);
  assert.notDeepEqual(second, outside);
  assert.notDeepEqual(first, second, 'two parts, two pictures');
  assert.match(await text(page, 'gen-file-name'), /^\d+-7\.png, 512 × 384, seed 7$/);
  assert.deepEqual(errors, []);
});

test('Cancel while the Detailer works saves the picture as it came, without the Detailer\'s keys', { skip }, async (t) => {
  const { page, errors, projects } = await open(t, '--step 150');
  await page.click('#gen-second > summary');
  await page.click('#gen-tab-detail');
  await page.check('#gen-ad-on');
  await page.fill('#gen-prompt', 'a fox');
  await page.fill('#gen-steps', '4');
  await page.fill('#gen-w', '256');
  await page.fill('#gen-h', '256');
  await page.click('#gen-run');
  await page.waitForFunction(() => /^Detailer pass 1 of 1: face \d of 2$/.test(document.getElementById('gen-progress').textContent), null, { timeout: 20000 });
  await page.focus('#gen-prompt');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  assert.equal(await page.locator('.gen-thumb').count(), 1, 'what was made is kept');
  const day = path.join(projects, 'output', fs.readdirSync(path.join(projects, 'output'))[0]);
  const files = fs.readdirSync(day).filter((f) => f.endsWith('.png'));
  assert.equal(files.length, 1);
  const Png = require('../../../main/png.js');
  assert.doesNotMatch(Png.texts(fs.readFileSync(path.join(day, files[0]))).parameters, /ADetailer/, 'no pass was done whole');
  // The settings are kept for the next time, and the tab shown.
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value);
  assert.equal(await page.isChecked('#gen-ad-on'), true);
  assert.equal(await page.getAttribute('#gen-tab-detail', 'aria-selected'), 'true');
  assert.deepEqual(errors, []);
});

// References (etapp 5a): a picture pasted, dropped and From Edit; sent as image 1 and on with a klein workflow, none with another.
test('References: pasted, dropped and From Edit go with a klein workflow as image 1 and on; Take out; a workflow that takes none sends none', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-refs-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'asked.log');
  const { page, errors, userData } = await open(t, '--log ' + log);
  assert.equal(await page.isVisible('#gen-refs'), false, 'Krea 2 takes none, and there are none: no row');
  // A klein workflow the stand-in can run: Krea 2's graph, of the family klein (KSampler's positive and negative take them).
  const krea = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));
  fs.mkdirSync(path.join(userData, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'workflows', 'klein-standin.json'), JSON.stringify({ ...krea, name: 'Klein stand-in: edit', family: 'klein' }));
  await page.reload();
  await page.waitForFunction(() => [...document.getElementById('gen-workflow').options].some((o) => o.value === 'Klein stand-in: edit'));
  await page.selectOption('#gen-workflow', 'Klein stand-in: edit');
  await page.waitForFunction(() => window.BloomGenerate.workflow().references === 4 && !document.getElementById('gen-refs').hidden);
  assert.equal(await page.isVisible('#gen-refs'), true, 'the row shows for a workflow that takes references');
  const state = () => page.evaluate(() => ({
    captions: [...document.querySelectorAll('#gen-refs-list figcaption')].map((c) => c.textContent),
    off: [...document.querySelectorAll('#gen-refs-list .gen-ref-item')].map((f) => f.classList.contains('off')),
    note: document.getElementById('gen-refs-what').title, what: document.getElementById('gen-refs-what').textContent,
    add: document.getElementById('gen-ref-add').disabled, edit: document.getElementById('gen-ref-edit').disabled,
  }));
  assert.deepEqual(await state(), { captions: [], off: [], note: 'Add up to 4 pictures; the prompt names them image 1, image 2 and on.', what: '', add: false, edit: true });
  // A picture made in the page, of a size and colour, as a File.
  const make = (w, h, colour, name) => `(() => { const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; const g = c.getContext('2d');
    g.fillStyle = '${colour}'; g.fillRect(0, 0, ${w}, ${h}); return new Promise((r) => c.toBlob((b) => r(new File([b], '${name}', { type: 'image/png' })))); })()`;
  // Pasted with Ctrl+V in Create: image 1. A large one is sent at most two megapixels, in its shape.
  await page.evaluate(async (src) => {
    const dt = new DataTransfer();
    dt.items.add(await eval(src));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, make(3000, 1500, '#c00', 'red.png'));
  await page.waitForFunction(() => window.BloomReferences.count() === 1);
  // Dropped on the group: image 2; text dropped elsewhere in Create is not one.
  await page.evaluate(async (src) => {
    const dt = new DataTransfer();
    dt.items.add(await eval(src));
    document.getElementById('gen-refs').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, make(64, 48, '#0c0', 'green.png'));
  await page.waitForFunction(() => window.BloomReferences.count() === 2);
  // From Edit: the picture open there, as it shows.
  await page.click('#mode-edit');
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 80; c.height = 60;
    c.getContext('2d').fillRect(0, 0, 80, 60);
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), 'portrait.png');
  });
  await page.click('#mode-gen');
  assert.equal((await state()).edit, false, 'From Edit with a picture in Edit');
  // The buttons stay where they were clicked, and the row as high (UX review of stage 5, M3 and L1).
  const place = () => page.evaluate(() => ['gen-ref-add', 'gen-ref-edit', 'gen-refs'].map((id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return [r.x, r.y, r.height].map(Math.round).join();
  }));
  const placed = await place();
  await page.click('#gen-ref-edit');
  await page.waitForFunction(() => window.BloomReferences.count() === 3);
  assert.deepEqual(await place(), placed);
  assert.deepEqual(await state(), { captions: ['1', '2', '3'], off: [false, false, false], note: 'The prompt names them image 1 to image 3.', what: '3', add: false, edit: false });
  assert.deepEqual(await page.$$eval('#gen-refs-list .gen-ref-item .gen-ref', (bs) => bs.map((b) => b.title.split('. ')[0])),
    ['image 1: red.png, 2048 × 1024', 'image 2: green.png, 64 × 48', 'image 3: portrait, 80 × 60']);

  await page.fill('#gen-prompt', 'image 1 on image 2');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  let asked = fs.readFileSync(log, 'utf8');
  assert.deepEqual([...asked.matchAll(/UPLOAD \S+_ref(\d)\.png temp (\d+x\d+)/g)].map((m) => m[1] + ' ' + m[2]), ['1 2048x1024', '2 64x48', '3 80x60']);
  let graph = JSON.parse(asked.split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]);
  assert.deepEqual(Object.values(graph).find((n) => n.class_type === 'KSampler').inputs.positive, ['kajiba_ref3_positive', 0]);

  // Edit's Refine with Create's klein workflow takes them too, and its heading's hover text says so (etapp 5b).
  await page.click('#mode-edit');
  await page.evaluate(() => { document.getElementById('grp-refine').open = true; });
  await page.waitForFunction(() => /with Create's References, image 1 to image 3/.test(document.querySelector('#grp-refine summary').title));
  await page.fill('#ref-prompt', 'the jacket from image 2');
  await page.click('#ref-run');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Refine' && document.querySelectorAll('#ref-results .ref-thumb').length === 1, null, { timeout: 20000 });
  asked = fs.readFileSync(log, 'utf8');
  graph = JSON.parse(asked.split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]);
  assert.match(graph.kajiba_image.inputs.image, /_image\.png \[temp\]$/, 'Edit\'s picture');
  assert.deepEqual(Object.values(graph).find((n) => n.class_type === 'KSampler').inputs.positive, ['kajiba_ref3_positive', 0]);
  // So does a tile of Image > Upscale's Refine in tiles, which asks for its job here (code review of stage 5).
  assert.equal(await page.evaluate(() => window.BloomRefine.request('data:image/png;base64,AA', 64, 64, 1).request.references.length), 3);
  await page.click('#mode-gen');

  // Take out image 2: the one after it moves up, and the focus goes to it.
  await page.click('#gen-refs-list .gen-ref-item:nth-of-type(2) .gen-ref-out');
  assert.deepEqual((await state()).captions, ['1', '2']);
  assert.equal(await page.evaluate(() => document.activeElement.title.split(':')[0]), 'image 2');
  assert.match(await page.evaluate(() => document.activeElement.title), /^image 2: portrait, /);
  // A result dragged onto the group is one.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('application/x-bloom-result', document.querySelector('.gen-thumb img').src);
    dt.setData('text/plain', 'made.png');
    document.getElementById('gen-refs').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => window.BloomReferences.count() === 3);
  assert.equal(await page.getAttribute('.gen-thumb', 'draggable'), 'true');

  // Krea 2 takes none: they stay in sight, dimmed and not sent, and the heading says so.
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  await page.waitForFunction(() => window.BloomGenerate.workflow().references === 0 && document.getElementById('gen-refs-what').textContent !== '3');
  assert.deepEqual(await state(), { captions: ['1', '2', '3'], off: [true, true, true], note: 'Krea 2 Turbo: text to image takes no images. Pick a klein workflow to use them.', what: '3, not sent', add: true, edit: true });
  assert.equal(await page.isVisible('#gen-refs'), true);
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 2 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  asked = fs.readFileSync(log, 'utf8');
  graph = JSON.parse(asked.split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]);
  assert.equal(Object.keys(graph).some((k) => k.startsWith('kajiba_ref')), false, 'none sent');
  assert.deepEqual(errors, []);
});

// ControlNet (etapp 5c): a third tab for the SDXL families, its picture from Edit, sent with a run and onto the sampler; what is
// missing is said before anything is sent.
test('ControlNet: the tab for Illustrious, no picture is said, From Edit goes onto the sampler with Canny, and Krea has no tab', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gen-cn-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'asked.log');
  const { page, errors } = await open(t, '--log ' + log);
  await page.evaluate(() => { document.getElementById('gen-second').open = true; });
  assert.equal(await page.isVisible('#gen-tab-control'), false, 'Krea 2 takes no ControlNet');
  // Illustrious, whose checkpoint the stand-in has.
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  await page.waitForFunction(() => window.BloomGenerate.workflow().control === true && window.BloomGenerate.lists() && window.BloomGenerate.lists().control);
  await page.click('#gen-cn-on');
  const tab = () => page.evaluate(() => ({
    shown: !document.getElementById('gen-control').hidden, out: document.getElementById('gen-cn-out').textContent, canny: !document.getElementById('gen-cn-canny').hidden,
    model: document.getElementById('gen-cn-model').value, modules: [...document.getElementById('gen-cn-module').options].map((o) => o.textContent),
  }));
  assert.deepEqual(await tab(), { shown: true, out: 'no picture', canny: true, model: 'xinsir-controlnet-union-sdxl-1.0-promax.safetensors', modules: ['None', 'Canny', 'Depth'] });
  await page.fill('#gen-prompt', 'a fox');
  const before = fs.readFileSync(log, 'utf8');
  await page.click('#gen-run');
  await page.waitForFunction(() => /ControlNet is on but has no picture/.test(document.getElementById('status').textContent));
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-cn-pick');
  // From Edit: the picture open there.
  await page.click('#mode-edit');
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 90; c.height = 60;
    c.getContext('2d').fillRect(10, 10, 40, 30);
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), 'sketch.png');
  });
  await page.click('#mode-gen');
  // Nothing moves when the picture comes (UX review of stage 5, M5).
  const where = () => page.evaluate(() => ['gen-cn-pick', 'gen-cn-edit', 'gen-cn-module'].map((id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map(Math.round).join();
  }));
  const was = await where();
  await page.click('#gen-cn-edit');
  await page.waitForFunction(() => window.BloomControl.picture() !== null);
  assert.deepEqual(await where(), was);
  await page.fill('#gen-cn-weight', '3');
  await page.click('#gen-run');
  await page.waitForFunction(() => /Weight must be from 0 to 2/.test(document.getElementById('status').textContent));
  assert.equal(await page.evaluate(() => [document.activeElement.id, document.activeElement.getAttribute('aria-invalid')].join()), 'gen-cn-weight,true');
  assert.equal(fs.readFileSync(log, 'utf8'), before, 'nothing sent');
  await page.fill('#gen-cn-weight', '0.8');
  assert.equal((await tab()).out, 'Canny 0.8');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  const asked = fs.readFileSync(log, 'utf8');
  assert.match(asked, /UPLOAD \S+_control\.png temp 90x60/);
  const graph = JSON.parse(asked.split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]);
  assert.deepEqual(Object.values(graph).find((n) => n.class_type === 'KSampler').inputs.positive, ['kajiba_cn_apply', 0]);
  assert.deepEqual([graph.kajiba_cn_apply.inputs.strength, graph.kajiba_cn_apply.inputs.image], [0.8, ['kajiba_cn_canny', 0]]);
  // Depth (etapp 5e): no thresholds, and Depth Anything 3's depth map is the control.
  await page.selectOption('#gen-cn-module', 'depth');
  await page.waitForFunction(() => document.getElementById('gen-cn-out').textContent === 'Depth 0.8');
  assert.equal((await tab()).canny, false);
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 2 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  const deep = JSON.parse(fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]);
  assert.deepEqual([deep.kajiba_cn_apply.inputs.image, deep.kajiba_cn_depth.inputs.image, deep.kajiba_cn_canny], [['kajiba_cn_render', 0], ['kajiba_cn_image', 0], undefined]);
  // Off: none is sent, and the boxes are greyed out.
  await page.click('#gen-cn-on');
  assert.equal(await page.isDisabled('#gen-cn-weight'), true);
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 3 && document.getElementById('gen-run').textContent === 'Generate', null, { timeout: 20000 });
  const last = JSON.parse(fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]);
  assert.equal(last.kajiba_cn_apply, undefined, 'none sent');
  assert.deepEqual(errors, []);
});

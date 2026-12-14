'use strict';
// From pictures (src/pictures.js) in the real app, with the stand-in ComfyUI: the box in its two tabs, what is sent to ComfyUI for
// each, and what stays Create's own. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const ROOT = path.join(__dirname, '..', '..', '..');
const KLEIN = 'Klein stand-in: edit', LORA = 'Detailer-KREA2', OTHER = 'WarmLightSlider-KREA2_v1';

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// Create, with ComfyUI ready and a workflow the stand-in can run that takes references: Krea 2's graph, of the family klein.
async function open(t) {
  const { launch, sizePage } = require(path.join(ROOT, 'tests', 'helpers', 'app.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-from-')), projects = path.join(dir, 'projects'), forge = path.join(dir, 'forge'), log = path.join(dir, 'asked.log');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' }));
  const { app, page, errors, userData } = await launch({
    settings: { projectsRoot: projects, outputRoot: path.join(projects, 'output') },
    comfy: { script: path.join(ROOT, 'tests', 'helpers', 'fake-comfy.js'), port: await freePort(), args: '--log ' + log }, forge,
  });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const krea = JSON.parse(fs.readFileSync(path.join(ROOT, 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));
  fs.mkdirSync(path.join(userData, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'workflows', 'klein-standin.json'), JSON.stringify({ ...krea, name: KLEIN, family: 'klein' }));
  await page.evaluate(() => localStorage.setItem('bloom-prompt-box', '{"pinned":true}')); // the prompt stays out after a run
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await sizePage(app, page, 1707, 889);
  await page.click('#mode-gen');
  await ready(page);
  const asked = () => fs.readFileSync(log, 'utf8');
  return { app, page, errors, asked, output: path.join(projects, 'output'), graph: () => JSON.parse(asked().split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]) };
}
async function ready(page) {
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
}

const node = (graph, type) => Object.values(graph).find((n) => n.class_type === type);
const count = (page, tab, n) => page.waitForFunction(([which, want]) => window.BloomPictures.count(which) === want, [tab, n]);
const status = (page) => page.evaluate(() => document.getElementById('gen-from-status').textContent);
const made = (page, n) => page.waitForFunction((want) => document.querySelectorAll('.gen-thumb').length === want && document.getElementById('gen-run').textContent === 'Generate', n, { timeout: 20000 });
// The model of a workflow in the open box, the first it lists or the one called `name`.
async function pick(page, workflow, name = '') {
  await page.waitForFunction((w) => [...document.querySelectorAll('#gen-from-model optgroup')].some((g) => g.label === w), workflow);
  const value = await page.evaluate(([w, n]) => [...[...document.querySelectorAll('#gen-from-model optgroup')].find((g) => g.label === w).children].find((o) => o.text.startsWith(n)).value, [workflow, name]);
  await page.selectOption('#gen-from-model', value);
}
// A picture of this size made in the page, given to `to`: pasted in the window, or dropped on the element.
const give = (page, to, width, height, name) => page.evaluate(async ([sel, w, h, n]) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), dt = new DataTransfer();
  c.getContext('2d').fillRect(0, 0, w, h);
  dt.items.add(new File([await new Promise((r) => c.toBlob(r))], n, { type: 'image/png' }));
  if (sel === 'paste') window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  else document.querySelector(sel).dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, [to, width, height, name]);
async function inEdit(page, width, height, name) {
  await page.click('#mode-edit');
  await page.evaluate(async ([w, h, n]) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').fillRect(0, 0, w, h);
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), n);
  }, [width, height, name]);
  await page.click('#mode-gen');
}
const cards = (page) => page.evaluate(() => [...document.querySelectorAll('#gen-from-references button.from-pic')].map((b) => b.title.split('. ')[0]));

test('References: pasted, dropped and From Edit are image 1 and on, made with a model of the box\'s own; Create\'s own Generate has none', { skip }, async (t) => {
  const { page, errors, asked, graph } = await open(t);
  // Create lists no workflow that can do nothing without a picture; the box does, and is there whatever Create has chosen.
  const inCreate = await page.evaluate(() => [...document.getElementById('gen-workflow').options].map((o) => o.value));
  assert.equal(inCreate.includes('MOSS Image: edit'), false);
  assert.ok(inCreate.includes(KLEIN));
  await page.click('#gen-from-open');
  await page.waitForFunction(() => document.querySelectorAll('#gen-from-model optgroup').length > 1);
  const listed = await page.$$eval('#gen-from-model optgroup', (gs) => gs.map((g) => g.label));
  assert.ok(listed.includes('MOSS Image: edit') && listed.includes(KLEIN), listed.join(', '));
  assert.equal(listed.includes('Krea 2 Turbo: text to image'), false, 'it takes no pictures');
  assert.deepEqual(await page.evaluate(() => [document.getElementById('gen-from-run').disabled, document.getElementById('gen-from-run').title, document.activeElement.id]), [true, 'Add a picture first', 'gen-from-prompt']);
  assert.deepEqual(await page.$$eval('#gen-from-references .empty', (es) => es.map((e) => [...e.querySelectorAll('button')].map((b) => b.disabled).join())), ['false,true', 'true,true', 'true,true', 'true,true'], 'the next one only; Edit has no picture');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => [window.BloomPictures.isOpen(), document.activeElement.id].join()), 'false,gen-from-open');

  // Pasted in Create: the box opens with it. Dropped on the box: the next. A large one is kept at most two megapixels, in its shape.
  await give(page, 'paste', 3000, 1500, 'red.png');
  await count(page, 'references', 1);
  assert.equal(await page.evaluate(() => window.BloomPictures.isOpen()), true);
  await give(page, '#gen-from', 64, 48, 'green.png');
  await count(page, 'references', 2);
  await page.click('#gen-from-close');
  await inEdit(page, 80, 60, 'portrait.png');
  await page.click('#gen-from-open');
  await page.click('#gen-from-references .from-card:nth-child(3) .ic-image');
  await count(page, 'references', 3);
  assert.deepEqual(await cards(page), ['image 1: red.png, 2048 × 1024', 'image 2: green.png, 64 × 48', 'image 3: portrait, 80 × 60']);
  assert.match(await page.evaluate(() => document.activeElement.title), /^image 3: /, 'the focus stays by the picture added');

  // A model, a prompt, a size and steps of the box's own; Create's stay as they are.
  await pick(page, KLEIN);
  await page.fill('#gen-from-prompt', 'image 1 on image 2');
  assert.deepEqual(await page.$$eval('#gen-from-size option', (os) => os.map((o) => o.text)), ['As Create: 1024 × 1024', 'As image 1: 1456 × 720', 'As image 2: 1184 × 880', 'As image 3: 1184 × 880']);
  await page.selectOption('#gen-from-size', '0');
  await page.click('#gen-from-more');
  assert.deepEqual([await page.isVisible('#gen-from-size'), await page.isVisible('#gen-from-steps')], [false, true]);
  assert.match(await page.evaluate(() => document.getElementById('gen-from-count').textContent), /^Size: as image 1, 1456 × 720/, 'the size is said while its list is away');
  await page.fill('#gen-from-steps', '0');
  await page.keyboard.press('Control+Enter');
  assert.equal(await status(page), 'Steps must be from 1 to 1000');
  assert.equal(await page.evaluate(() => [document.activeElement.id, document.activeElement.getAttribute('aria-invalid')].join()), 'gen-from-steps,true');
  assert.equal(/GRAPH /.test(asked()), false, 'nothing sent');
  await page.fill('#gen-from-steps', '3');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => !window.BloomPictures.isOpen());
  await made(page, 1);
  assert.deepEqual([...asked().matchAll(/UPLOAD \S+_ref(\d)\.png temp (\d+x\d+)/g)].map((m) => m[1] + ' ' + m[2]), ['1 2048x1024', '2 64x48', '3 80x60']);
  let sent = graph();
  assert.deepEqual(node(sent, 'KSampler').inputs.positive, ['kajiba_ref3_positive', 0]);
  assert.equal(node(sent, 'KSampler').inputs.steps, 3);
  assert.ok(Object.values(sent).some((n) => n.inputs.width === 1456 && n.inputs.height === 720), 'the size of image 1');
  assert.ok(JSON.stringify(sent).includes('image 1 on image 2'));
  assert.deepEqual(await page.evaluate(() => ['gen-workflow', 'gen-prompt', 'gen-steps', 'gen-w'].map((id) => document.getElementById(id).value)), ['Krea 2 Turbo: text to image', '', '8', '1024'], 'Create as it was');

  // Edit's Refine with a model that takes them has them too, and says so; its button opens the box (John, 2026-12-13).
  await page.selectOption('#gen-workflow', KLEIN);
  await page.click('#mode-edit');
  await page.evaluate(() => { document.getElementById('grp-refine').open = true; });
  await page.waitForFunction(() => /with the References of From pictures, image 1 to image 3/.test(document.querySelector('#grp-refine summary').title));
  await page.fill('#ref-prompt', 'the jacket from image 2');
  await page.click('#ref-run');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Refine again' && document.querySelectorAll('#ref-results .ref-thumb').length === 1, null, { timeout: 20000 });
  sent = graph();
  assert.match(sent.kajiba_image.inputs.image, /_image\.png \[temp\]$/, 'Edit\'s picture');
  assert.deepEqual(node(sent, 'KSampler').inputs.positive, ['kajiba_ref3_positive', 0]);
  assert.equal(await page.evaluate(() => window.BloomRefine.request('data:image/png;base64,AA', 64, 64, 1).request.references.length), 3, 'and a tile of Upscale');
  await page.click('#ref-pictures');
  assert.equal(await page.evaluate(() => window.BloomPictures.isOpen()), true);

  // A picture dropped beside the open box is not put in Edit behind it.
  await give(page, 'body', 30, 30, 'beside.png');
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => [window.ImageEditor.state.doc.layers.length, window.BloomPictures.count('references')]), [2, 3], 'Edit\'s picture and its Refined layer');

  // Take out image 2: the one after it moves up, and the focus goes to it.
  await page.click('#gen-from-references .from-card:nth-child(2) .from-out');
  assert.deepEqual((await cards(page)).map((c) => c.split(',')[0]), ['image 1: red.png', 'image 2: portrait']);
  assert.match(await page.evaluate(() => document.activeElement.title), /^image 2: portrait, /);
  await page.click('#gen-from-close');

  // A result dragged onto Create's button opens the box with it; Create's own Generate sends no picture.
  await page.click('#mode-gen');
  assert.equal(await page.getAttribute('.gen-thumb', 'draggable'), 'true');
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('application/x-bloom-result', document.querySelector('.gen-thumb img').src);
    dt.setData('text/plain', 'made.png');
    document.getElementById('gen-from-open').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await count(page, 'references', 3);
  // Four is the most: a fifth is refused, and said in the box.
  await give(page, '#gen-from', 20, 20, 'four.png');
  await count(page, 'references', 4);
  await give(page, '#gen-from', 20, 20, 'five.png');
  await page.waitForFunction(() => document.getElementById('gen-from-status').textContent === 'References takes 4 pictures: take one out first');
  // Two at once when there is room for one: the one read last is refused, as a fifth is.
  await page.click('#gen-from-references .from-card:nth-child(4) .from-out');
  await count(page, 'references', 3);
  await page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 900, height: 900 });
    c.getContext('2d').fillRect(0, 0, 900, 900);
    const png = await new Promise((r) => c.toBlob(r));
    for (const name of ['a.png', 'b.png']) {
      const dt = new DataTransfer();
      dt.items.add(new File([png], name, { type: 'image/png' }));
      document.getElementById('gen-from').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }
  });
  await page.waitForFunction(() => document.getElementById('gen-from-status').textContent === 'References takes 4 pictures: take one out first');
  assert.equal(await page.evaluate(() => window.BloomPictures.count('references')), 4);
  await page.click('#gen-from-close');
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  await made(page, 2);
  assert.equal(Object.keys(graph()).some((k) => k.startsWith('kajiba_ref')), false, 'none sent');

  // The box's settings are kept for the next time, the pictures are not.
  await page.reload();
  await ready(page);
  await page.click('#gen-from-open');
  await page.waitForFunction((w) => document.getElementById('gen-from-model').value.includes(w), KLEIN);
  assert.equal(await page.inputValue('#gen-from-prompt'), 'image 1 on image 2');
  assert.equal(await page.evaluate(() => window.BloomPictures.count('references')), 0);
  assert.deepEqual(errors, []);
});

test('over Edit the box keeps the keys and the focus, says what comes and goes, and why nothing can be made', { skip }, async (t) => {
  const { page, errors } = await open(t);
  await inEdit(page, 60, 40, 'behind');
  await page.click('#mode-edit');
  await page.evaluate(() => { document.getElementById('grp-refine').open = true; });
  const alpha = () => page.evaluate(() => { const s = window.ImageEditor.state; return s.pix.get(s.doc.active).getContext('2d').getImageData(30, 20, 1, 1).data[3]; });
  await page.click('#ref-pictures');
  assert.match(await status(page), /^In Edit, Refine and Inpaint take these pictures/);
  // Ctrl+Enter with nothing to make it from says so.
  await page.keyboard.press('Control+Enter');
  assert.equal(await status(page), 'Add a picture first');
  await page.click('#gen-from-references .ic-image');
  await count(page, 'references', 1);
  await page.waitForFunction(() => document.getElementById('gen-from-status').textContent === 'image 1 is in');
  const focused = () => page.evaluate(() => { const e = document.activeElement; return e.title || e.id || e.tagName; });
  assert.match(await focused(), /^image 1: behind, /);
  await give(page, 'paste', 300, 900, 'two.png');
  await page.waitForFunction(() => document.getElementById('gen-from-status').textContent === 'image 2 is in');
  assert.match(await focused(), /^image 1: behind, /, 'the focus stays on its card');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  assert.equal(await alpha(), 255, 'the layer behind is not cleared');
  // A file dropped on a picture takes its place; what is no picture is refused.
  await give(page, '#gen-from-references .from-card:nth-child(1) .from-pic', 400, 400, 'one.png');
  await page.waitForFunction(() => /one\.png/.test(document.querySelector('#gen-from-references .from-name').textContent));
  assert.equal(await page.evaluate(() => window.BloomPictures.count('references')), 2);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    document.getElementById('gen-from').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  assert.equal(await status(page), 'That is not a picture: drop a png, jpg, webp, bmp or gif');
  // The size chosen goes with its picture.
  await page.selectOption('#gen-from-size', '1');
  const size = () => page.evaluate(() => document.getElementById('gen-from-size').selectedOptions[0].text);
  const tall = (await size()).split(': ')[1];
  await page.click('#gen-from-references .from-card:nth-child(1) .from-out');
  assert.equal(await status(page), 'image 1 is taken out');
  assert.equal(await size(), 'As image 1: ' + tall);
  await page.click('#gen-from-references .from-card:nth-child(1) .from-out');
  assert.match(await size(), /^As Create: /);
  await give(page, 'paste', 300, 900, 'three.png');
  await count(page, 'references', 1);
  assert.match(await size(), /^As Create: /, 'and does not come back with the next');
  // The button in Edit says how many go with Refine: none with Krea, which takes none.
  await page.click('#gen-from-close');
  assert.equal(await page.getAttribute('#ref-pictures', 'data-count'), '');
  assert.match(await page.getAttribute('#ref-pictures', 'title'), /The one there now does not go: Krea 2 Turbo: text to image takes none$/);
  await page.waitForFunction((w) => [...document.querySelectorAll('#ref-model optgroup')].some((g) => g.label === w), KLEIN);
  await page.selectOption('#ref-model', await page.evaluate((w) => [...document.querySelectorAll('#ref-model optgroup')].find((g) => g.label === w).children[0].value, KLEIN));
  assert.equal(await page.getAttribute('#ref-pictures', 'data-count'), '1');
  // Create's Count and Batch are said where Generate is, and an empty prompt shows the one that goes.
  await page.click('#mode-gen');
  await page.fill('#gen-count', '2');
  await page.fill('#gen-prompt', 'a red fox');
  await page.click('#gen-from-open');
  assert.match(await page.textContent('#gen-from-count'), /^2 pictures: Create's Count 2/);
  assert.match(await page.getAttribute('#gen-from-prompt', 'placeholder'), /Empty: Create's prompt, "a red fox"$/);
  assert.ok((await page.textContent('#gen-from-workflow')).length > 0);
  // Four pictures for ControlNet: three have a place, and that is said.
  await page.click('#gen-from-tab-control');
  await page.evaluate(async () => {
    const dt = new DataTransfer(), c = Object.assign(document.createElement('canvas'), { width: 20, height: 20 });
    c.getContext('2d').fillRect(0, 0, 20, 20);
    const png = await new Promise((r) => c.toBlob(r));
    for (const n of ['1.png', '2.png', '3.png', '4.png']) dt.items.add(new File([png], n, { type: 'image/png' }));
    document.getElementById('gen-from').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => /left out$/.test(document.getElementById('gen-from-status').textContent));
  assert.equal(await status(page), 'Picture 1, Picture 2, Picture 3 are in. ControlNet takes 3 pictures: the rest were left out');
  assert.equal(await page.evaluate(() => window.BloomPictures.count('control')), 3);
  assert.deepEqual(errors, []);
});

test('an empty prompt is Create\'s, and Use the same LoRAs takes Create\'s along or loads none at all', { skip }, async (t) => {
  const { page, errors, graph } = await open(t);
  await page.selectOption('#gen-workflow', KLEIN);
  await page.waitForFunction((w) => window.BloomGenerate.workflow().name === w && document.getElementById('gen-sampler').options.length > 1, KLEIN);
  assert.equal(await page.evaluate((n) => window.BloomGenerate.takeLora(null, { name: n + '.safetensors', stem: n, weight: 0.6 }), LORA), '');
  await page.fill('#gen-prompt', 'a red fox <lora:' + OTHER + ':0.5>');
  await page.click('#gen-from-open');
  await give(page, '#gen-from', 64, 48, 'one.png');
  await count(page, 'references', 1);
  await pick(page, KLEIN);
  assert.equal(await page.isChecked('#gen-from-loras'), true, 'ticked from the start');
  assert.equal(await page.textContent('#gen-from-along'), LORA + ' 0.6, ' + OTHER + ' 0.5');
  await page.click('#gen-from-run');
  await made(page, 1);
  const loras = () => Object.values(graph()).filter((n) => /Lora/.test(n.class_type)).map((n) => n.inputs.lora_name);
  assert.deepEqual(loras().sort(), [LORA + '.safetensors', OTHER + '.safetensors']);
  assert.ok(/"a red fox/.test(JSON.stringify(graph())), 'Create\'s prompt');
  await page.click('#gen-from-open');
  await page.uncheck('#gen-from-loras');
  assert.equal(await page.textContent('#gen-from-along'), 'None is loaded');
  await page.click('#gen-from-run');
  await made(page, 2);
  assert.deepEqual(loras(), [], 'neither the row nor the one the prompt names');
  assert.equal(JSON.stringify(graph()).includes('<lora:'), false);
  assert.deepEqual(errors, []);
});

test('ControlNet: a model and a picture of its own go onto the sampler with Canny or Depth; a wrong number is said and marked', { skip }, async (t) => {
  const { page, errors, asked, graph } = await open(t);
  await inEdit(page, 90, 60, 'sketch.png');
  await page.click('#gen-from-open');
  await page.click('#gen-from-tab-control');
  await page.waitForFunction(() => document.getElementById('gen-cn-model-1').value.startsWith('xinsir'));
  assert.equal(await page.isDisabled('#gen-cn-weight-1'), true, 'no picture, nothing to set');
  assert.deepEqual(await page.$$eval('#gen-cn-module-1 option', (os) => os.map((o) => o.textContent)), ['None', 'Canny', 'Depth']);
  assert.equal(await page.getAttribute('#gen-from-run', 'title'), 'Add a picture first');
  await pick(page, 'Illustrious: text to image');
  await page.click('#gen-from-control .ic-image');
  await count(page, 'control', 1);
  assert.deepEqual(await page.$$eval('#gen-from-size option', (os) => os.map((o) => o.text)), ['As Create: 1024 × 1024', 'As picture 1: 1248 × 832']);
  await page.fill('#gen-from-prompt', 'a fox');
  await page.fill('#gen-cn-weight-1', '3');
  await page.click('#gen-from-run');
  assert.equal(await status(page), 'Picture 1\'s Weight must be from 0 to 2');
  assert.equal(await page.evaluate(() => [document.activeElement.id, document.activeElement.getAttribute('aria-invalid')].join()), 'gen-cn-weight-1,true');
  assert.equal(/GRAPH /.test(asked()), false, 'nothing sent');
  await page.fill('#gen-cn-weight-1', '0.8');
  await page.click('#gen-from-run');
  await made(page, 1);
  assert.match(asked(), /UPLOAD \S+_control1\.png temp 90x60/);
  let sent = graph();
  assert.deepEqual(node(sent, 'KSampler').inputs.positive, ['kajiba_cn_1_apply', 0]);
  assert.deepEqual([sent.kajiba_cn_1_apply.inputs.strength, sent.kajiba_cn_1_apply.inputs.image], [0.8, ['kajiba_cn_1_canny', 0]]);
  // Depth (etapp 5e): no thresholds, and Depth Anything 3's depth map is the control.
  await page.click('#gen-from-open');
  assert.equal(await page.getAttribute('#gen-from-tab-control', 'aria-selected'), 'true', 'the tab last shown');
  await page.selectOption('#gen-cn-module-1', 'depth');
  assert.equal(await page.isVisible('#gen-cn-low-1'), false);
  await page.click('#gen-from-run');
  await made(page, 2);
  sent = graph();
  assert.deepEqual([sent.kajiba_cn_1_apply.inputs.image, sent.kajiba_cn_1_depth.inputs.image, sent.kajiba_cn_1_canny], [['kajiba_cn_1_render', 0], ['kajiba_cn_1_image', 0], undefined]);
  // A picture dropped on a card goes there, in the place of the one it has.
  await page.click('#gen-from-open');
  await give(page, '#gen-from-control .from-card:nth-child(1)', 40, 40, 'other.png');
  await page.waitForFunction(() => /other\.png, 40 × 40/.test(document.querySelector('#gen-from-control .from-name').textContent));
  assert.equal(await page.evaluate(() => window.BloomPictures.count('control')), 1);
  await page.click('#gen-from-close');
  assert.deepEqual(errors, []);
});

test('ControlNet: three pictures each with settings of their own, left out without the tick, and read back by PNG Info', { skip }, async (t) => {
  const { app, page, errors, graph, output } = await open(t);
  const { answerDialogs } = require(path.join(ROOT, 'tests', 'helpers', 'app.js'));
  const card = (i) => '#gen-from-control .from-card:nth-child(' + i + ')';
  const inPlace = () => page.evaluate(() => [...document.querySelectorAll('#gen-from-control .from-card')].map((c) => (c.querySelector('.from-name') ? c.querySelector('.from-name').textContent.split(',')[0] : '')));
  await page.click('#gen-from-open');
  await page.click('#gen-from-tab-control');
  await page.waitForFunction(() => document.getElementById('gen-cn-model-3').value.startsWith('xinsir'));
  await pick(page, 'Illustrious: text to image');
  await page.fill('#gen-from-prompt', 'a fox');
  // Dropped on the third card, then anywhere: each keeps its place.
  await give(page, card(3), 30, 20, 'c.png');
  await count(page, 'control', 1);
  assert.equal(await status(page), 'Picture 3 is in');
  await give(page, '#gen-from', 40, 20, 'a.png');
  await count(page, 'control', 2);
  await give(page, 'paste', 50, 20, 'b.png');
  await count(page, 'control', 3);
  assert.deepEqual(await inPlace(), ['a.png', 'b.png', 'c.png']);
  await page.selectOption('#gen-cn-module-2', 'depth');
  await page.selectOption('#gen-cn-type-2', 'depth');
  await page.fill('#gen-cn-weight-2', '0.5');
  await page.fill('#gen-cn-end-2', '0.6');
  await page.fill('#gen-cn-low-3', '0.3');
  await page.selectOption('#gen-from-size', '2');
  // A number of one card that is wrong is said with its picture; mended in another box of the card, the mark and the line go.
  const marks = () => page.evaluate(() => [...document.querySelectorAll('#gen-from [aria-invalid]')].map((x) => x.id));
  await page.fill('#gen-cn-weight-3', '7');
  await page.focus('#gen-from-prompt');
  assert.deepEqual([await status(page), await marks()], ['Picture 3\'s Weight takes a number from 0 to 2', ['gen-cn-weight-3']]);
  await page.fill('#gen-cn-weight-3', '1');
  await page.focus('#gen-from-prompt');
  await page.fill('#gen-cn-start-2', '0.8');
  await page.click('#gen-from-run');
  assert.deepEqual([await status(page), await marks()], ['Picture 2\'s Start must be before its End', ['gen-cn-start-2']]);
  await page.fill('#gen-cn-end-2', '0.9');
  assert.deepEqual([await status(page), await marks()], ['', []]);
  await page.fill('#gen-cn-start-2', '0');
  await page.fill('#gen-cn-end-2', '0.6');
  // What is wrong in the third is said and marked there; without its tick it is no hindrance.
  await page.fill('#gen-cn-weight-3', '');
  await page.click('#gen-from-run');
  assert.equal(await status(page), 'Picture 3\'s Weight must be a number');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-cn-weight-3');
  await page.uncheck('#gen-cn-on-3');
  await page.click('#gen-from-run');
  await made(page, 1);
  let sent = graph();
  assert.deepEqual([sent.kajiba_cn_1_apply.inputs.strength, sent.kajiba_cn_2_apply.inputs.strength, sent.kajiba_cn_2_apply.inputs.end_percent, sent.kajiba_cn_3_apply], [1, 0.5, 0.6, undefined]);
  assert.deepEqual([node(sent, 'KSampler').inputs.positive, sent.kajiba_cn_2_apply.inputs.positive], [['kajiba_cn_2_apply', 0], ['kajiba_cn_1_apply', 0]]);
  // One taken out leaves its place and its settings; the others stay where they are, and so does the size of the third. Their
  // pictures are not read again.
  await page.click('#gen-from-open');
  await page.evaluate(() => { window.__third = document.querySelector('#gen-from-control .from-card:nth-child(3) img'); });
  await page.click(card(2) + ' .from-out');
  assert.equal(await page.evaluate(() => window.__third.isConnected), true);
  assert.equal(await status(page), 'Picture 2 is taken out');
  assert.deepEqual(await inPlace(), ['a.png', '', 'c.png']);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('.from-card') && document.activeElement.textContent), 'Pick a picture', 'the focus stays on the card');
  assert.deepEqual([await page.inputValue('#gen-cn-weight-2'), await page.isDisabled('#gen-cn-weight-2'), await page.inputValue('#gen-from-size')], ['0.5', true, '2']);
  await page.check('#gen-cn-on-3');
  await page.fill('#gen-cn-weight-3', '0.7');
  await page.click('#gen-from-run');
  await made(page, 2);
  sent = graph();
  assert.deepEqual([sent.kajiba_cn_2_apply.inputs.strength, sent.kajiba_cn_2_canny.inputs.low_threshold, sent.kajiba_cn_3_apply], [0.7, 0.3, undefined], 'the two that go');
  // A picture taken out takes the mark of a wrong number with it; the number is there, and marked, with the next picture.
  await page.click('#gen-from-open');
  await page.fill('#gen-cn-weight-3', '7');
  await page.focus('#gen-from-prompt');
  assert.deepEqual(await marks(), ['gen-cn-weight-3']);
  await page.click(card(3) + ' .from-out');
  assert.deepEqual(await marks(), []);
  await give(page, card(3), 30, 20, 'c.png');
  await count(page, 'control', 2);
  assert.deepEqual(await marks(), ['gen-cn-weight-3']);
  await page.fill('#gen-cn-weight-3', '0.7');
  // None ticked: that is why nothing is made.
  await page.uncheck('#gen-cn-on-1');
  await page.uncheck('#gen-cn-on-3');
  assert.equal(await page.getAttribute('#gen-from-run', 'title'), 'Tick a picture first: those without a tick are left out');
  // A new picture on a card without a tick is ticked.
  await give(page, card(1), 60, 20, 'd.png');
  await page.waitForFunction(() => document.getElementById('gen-cn-on-1').checked);
  await page.click('#gen-from-close');

  // PNG Info: a picture's settings come back to the cards they were on, and the cards it was made without are left out.
  const saved = fs.readdirSync(output, { recursive: true }).map(String).filter((f) => f.endsWith('.png')).sort();
  await page.click('#mode-edit');
  const take = async (file) => {
    await answerDialogs(app, { paths: [path.join(output, file)] });
    await page.click('#btn-png-info');
    await page.waitForFunction(() => document.getElementById('gen-png').open);
    const rows = await page.$$eval('#gen-png-rows tr', (trs) => trs.map((tr) => [tr.querySelector('b').textContent, tr.children[2].textContent]));
    await page.click('#gen-png-use');
    await page.waitForFunction(() => !document.getElementById('gen-png').open);
    assert.match(await page.textContent('#status'), /ControlNet's are in From pictures: its pictures are not in the file\.$/);
    await page.click('#gen-from-open');
    return rows.filter(([part]) => /^ControlNet/.test(part));
  };
  const asPicture = (n) => 'From pictures, ControlNet, Picture ' + n + ', without the picture';
  // Made with 1 and 3, the second place being empty: 3 comes back to 3.
  assert.deepEqual(await take(saved[1]), [['ControlNet 0', asPicture(1)], ['ControlNet 2', asPicture(3)]]);
  assert.deepEqual([await page.inputValue('#gen-cn-weight-2'), await page.inputValue('#gen-cn-weight-3'), await page.inputValue('#gen-cn-low-3'), await page.isChecked('#gen-cn-on-3')], ['0.5', '0.7', '0.3', true]);
  await page.fill('#gen-cn-weight-1', '1.9');
  // The box has gone on to something else: what the file was made with comes back, so that Generate makes it again.
  await page.fill('#gen-from-prompt', 'a dog');
  await page.click('#gen-from-more');
  const seed = await page.inputValue('#gen-from-seed');
  assert.match(seed, /^\d+$/, 'the file\'s seed');
  await page.fill('#gen-from-seed', '-1');
  await page.fill('#gen-from-steps', '3');
  await page.click('#gen-from-close');
  await page.click('#mode-edit');
  // Made with 1 and 2.
  assert.deepEqual(await take(saved[0]), [['ControlNet 0', asPicture(1)], ['ControlNet 1', asPicture(2)]]);
  assert.equal(await page.getAttribute('#gen-from-tab-control', 'aria-selected'), 'true');
  assert.equal(await page.textContent('#gen-from-workflow'), 'Illustrious: text to image');
  assert.deepEqual([await page.inputValue('#gen-cn-weight-1'), await page.inputValue('#gen-cn-module-2'), await page.inputValue('#gen-cn-type-2'), await page.inputValue('#gen-cn-weight-2'), await page.inputValue('#gen-cn-end-2')], ['1', 'depth', 'depth', '0.5', '0.6']);
  assert.deepEqual([await page.isChecked('#gen-cn-on-1'), await page.isChecked('#gen-cn-on-3')], [true, false], 'the third was not in it');
  assert.deepEqual(await inPlace(), ['d.png', '', 'c.png'], 'the pictures stay');
  assert.equal(await status(page), 'PNG Info set ControlNet, but its pictures are not in the file: add Picture 2');
  await give(page, card(2), 30, 20, 'e.png');
  await count(page, 'control', 3);
  await page.click('#gen-from-run');
  await made(page, 3);
  const text = (file) => require(path.join(ROOT, 'main', 'png.js')).texts(fs.readFileSync(path.join(output, file))).parameters.replace(/, Template: .*/, '');
  const now = fs.readdirSync(output, { recursive: true }).map(String).filter((f) => f.endsWith('.png') && !saved.includes(f));
  assert.equal(now.length, 1);
  assert.equal(text(now[0]), text(saved[0]), 'the same prompt, seed, steps and units');
  assert.deepEqual(errors, []);
});

test('the box is as large in every state, with nothing that scrolls or runs out of it, and its buttons stay where they are', { skip }, async (t) => {
  const { page, errors } = await open(t);
  await page.click('#gen-from-open');
  const look = () => page.evaluate(() => {
    const box = document.getElementById('gen-from'), r = box.getBoundingClientRect();
    const out = [...box.querySelectorAll('button, input, select, textarea, .from-name, #gen-from-along')].filter((e) => {
      const b = e.getBoundingClientRect();
      return b.width && (b.right > r.right - 1 || b.bottom > r.bottom - 1 || b.left < r.left + 1);
    });
    const run = document.getElementById('gen-from-run').getBoundingClientRect(), more = document.getElementById('gen-from-more').getBoundingClientRect();
    return { box: [r.x, r.y, r.width, r.height].map(Math.round), scrolls: [box.scrollHeight > box.clientHeight + 1, box.scrollWidth > box.clientWidth + 1], out: out.map((e) => e.id || e.className), places: [run.x, run.y, more.x, more.y].map(Math.round) };
  });
  const first = await look(), same = async (what) => assert.deepEqual(await look(), first, what);
  assert.deepEqual([first.scrolls, first.out], [[false, false], []]);
  await page.click('#gen-from-more');
  await same('References, More');
  for (let i = 1; i <= 4; i++) {
    await give(page, '#gen-from', 300 * i, 900, 'x'.repeat(80) + i + '.png');
    await count(page, 'references', i);
  }
  await same('References, full, More');
  await page.click('#gen-from-more');
  await same('References, full');
  await page.click('#gen-from-tab-control');
  await same('ControlNet');
  for (let i = 1; i <= 3; i++) {
    await give(page, '#gen-from', 2000, 300 * i, 'x'.repeat(80) + i + '.png');
    await count(page, 'control', i);
    await same('ControlNet with ' + i);
  }
  await page.selectOption('#gen-cn-module-2', 'depth');
  await page.uncheck('#gen-cn-on-3');
  await same('ControlNet, one without Canny and one without its tick');
  await page.click('#gen-from-more');
  await same('ControlNet with pictures, More');
  await page.evaluate(() => { document.getElementById('gen-from-status').textContent = 'A long line of what is wrong '.repeat(20); });
  await same('with something said');
  assert.deepEqual(errors, []);
});

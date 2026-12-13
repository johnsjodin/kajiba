'use strict';
// Edit's Refine and inpaint in the real app (src/refine.js), with a stand-in ComfyUI (tests/helpers/fake-comfy.js) on a port of its
// own: Refine of the whole picture with Create's workflow, a box out of bounds, the result a layer at once as one undo step, the next run
// from the original again until Keep or a change to the picture (John, 2026-12-13); and Inpaint from a Mask layer, the masked part made at the workflow's size and put back cut to the mask, under the Mask layer.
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

// Bloom with ComfyUI ready and Krea 2 chosen in Create, then Edit with a 128 × 96 picture in grey.
async function open(t, args = '') {
  const { launch } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-refine-')), projects = path.join(dir, 'projects');
  const forge = path.join(dir, 'forge'), log = path.join(dir, 'asked.log');
  fs.mkdirSync(forge, { recursive: true });
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' }));
  const port = await freePort();
  const { app, page, errors } = await launch({ settings: { projectsRoot: projects, outputRoot: path.join(projects, 'output') }, comfy: { script: FAKE, port, args: ('--log ' + log + ' ' + args).trim() }, forge });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.click('#mode-gen');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  await page.fill('#gen-seed', '7');
  await page.click('#mode-edit');
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 96;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 128, 96);
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), 'grey.png');
  });
  await page.waitForFunction(() => !document.getElementById('ref-run').disabled);
  await page.click('#grp-refine summary');
  const asked = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n') : [];
  return { app, page, errors, projects, asked };
}

const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);
const layers = (page) => page.evaluate(() => window.ImageEditor.state.doc.layers.map((l) => l.name));
// A pixel of the layer called `name`: [r, g, b, a].
const pixel = (page, name, x, y) => page.evaluate(([n, px, py]) => {
  const ed = window.ImageEditor, layer = ed.state.doc.layers.find((l) => l.name === n);
  return [...ed.state.pix.get(layer.id).getContext('2d').getImageData(px, py, 1, 1).data];
}, [name, x, y]);
const done = (page, count) => page.waitForFunction((n) => {
  const run = document.getElementById('ref-run');
  return (run.textContent === 'Refine again' || run.textContent === 'Inpaint again') && document.querySelectorAll('.ref-thumb').length === n
    && !document.getElementById('ref-keep').disabled;
}, count, { timeout: 15000 });
const status = (page, pattern) => page.waitForFunction((p) => new RegExp(p).test(document.getElementById('status').textContent), pattern);
const blur = (page) => page.evaluate(() => document.activeElement.blur());
const steps = (page) => page.evaluate(() => window.ImageEditor.state.history.index);
// Which thumbnail's picture is in the layer, by its place in the row, or -1.
const current = (page) => page.evaluate(() => [...document.querySelectorAll('.ref-thumb')].findIndex((b) => b.getAttribute('aria-current') === 'true'));
// A black dot painted on the active layer, as one step, where the stand-in's colour is.
const paint = async (page) => {
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('b');
  const before = await steps(page);
  await clickAt(page, 64, 48);
  await page.waitForFunction((n) => window.ImageEditor.state.history.index === n + 1, before);
};

test('Refine makes all of the picture again with Create\'s workflow, and the result is a layer at once, as one undo step', { skip }, async (t) => {
  const { page, errors, projects, asked } = await open(t);
  assert.equal(await page.isVisible('#grp-refine'), true);
  assert.equal(await text(page, 'ref-what'), 'Picture');
  assert.equal(await text(page, 'ref-run'), 'Refine');
  assert.equal(await page.isDisabled('#ref-area'), true, 'inpaint\'s boxes greyed without a mask');
  assert.match(await page.getAttribute('#grp-refine summary', 'title'), /as in Create: Krea 2 Turbo: text to image$/);
  assert.match(await page.getAttribute('#ref-run', 'title'), /as in Create: Krea 2 Turbo: text to image$/);

  // A box out of bounds: said, marked, nothing sent.
  await page.fill('#ref-strength', '2');
  await page.click('#ref-run');
  assert.match(await text(page, 'status'), /Strength/);
  assert.equal(await page.getAttribute('#ref-strength', 'aria-invalid'), 'true');
  assert.equal(asked().some((l) => l.startsWith('GRAPH ')), false, 'nothing was sent');
  await page.fill('#ref-strength', '0.4');
  assert.equal(await page.getAttribute('#ref-strength', 'aria-invalid'), null, 'typing takes the mark away');

  await page.fill('#ref-prompt', 'a grey wall');
  await page.keyboard.press('Control+Enter');
  await done(page, 1);
  assert.equal(await page.isVisible('#ref-results'), true);
  assert.deepEqual(await layers(page), ['grey', 'Refined'], 'a layer with no more to press');
  assert.equal(await page.evaluate(() => { const { doc } = window.ImageEditor.state; return doc.layers.find((l) => l.id === doc.active).name; }), 'Refined', 'the active one, to paint on');

  // The graph: the picture uploaded to temp at its own size (sides in steps of 16), the strength as KSampler's denoise, the prompt.
  const lines = asked();
  assert.ok(lines.some((l) => /^UPLOAD \S+_image\.png temp 128x96$/.test(l)), lines.filter((l) => l.startsWith('UPLOAD')).join('\n'));
  const graph = JSON.parse(lines.find((l) => l.startsWith('GRAPH ')).slice(6).split(' EXTRA ')[0]);
  const sampler = Object.values(graph).find((n) => n.class_type === 'KSampler');
  assert.equal(sampler.inputs.denoise, 0.4);
  assert.equal(sampler.inputs.seed, 7);
  assert.ok(Object.values(graph).some((n) => n.class_type === 'CLIPTextEncode' && n.inputs.text === 'a grey wall'));
  assert.deepEqual(sampler.inputs.latent_image, ['kajiba_batch', 0], 'it starts from the picture');
  const day = fs.readdirSync(path.join(projects, 'output'))[0];
  assert.equal(fs.readdirSync(path.join(projects, 'output', day)).length, 1, 'saved as Create saves');

  const made = await pixel(page, 'Refined', 64, 48);
  assert.equal(made[3], 255);
  assert.notDeepEqual(made.slice(0, 3), [128, 128, 128], 'the stand-in\'s colour, not the picture\'s');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 1);
  assert.equal(await page.isDisabled('#ref-keep'), true, 'no result in a layer');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.ref-thumb').length), 1, 'the picture stays in the row');
  assert.deepEqual(errors, []);
});

// John, 2026-12-13: "Originalet". What went to ComfyUI is read from what the page sent: the picture of the job.
test('the next run starts from the original and takes the same layer, until Keep, or a stroke, says that the result stays', { skip }, async (t) => {
  const { page, errors } = await open(t);
  // What Refine took as its picture, the middle pixel: grey is the original, anything else has a result in it.
  await page.evaluate(() => {
    const real = window.ImageEditor.refine.picture;
    window.__went = [];
    window.ImageEditor.refine.picture = (...args) => {
      const c = real(...args);
      window.__went.push([...c.getContext('2d').getImageData(64, 48, 1, 1).data].join(' '));
      return c;
    };
  });
  const went = () => page.evaluate(() => window.__went);
  const GREY = '128 128 128 255';
  const start = await steps(page);

  // Three results, one layer, one step; a thumbnail swaps what is in it, in the same step.
  await page.fill('#ref-count', '3');
  await page.click('#ref-run');
  await done(page, 3);
  await status(page, '^Refined: 3 results, the last one in the layer Refined\\. The next run starts from the original again');
  assert.deepEqual(await layers(page), ['grey', 'Refined']);
  assert.equal(await steps(page), start + 1);
  assert.equal(await current(page), 2);
  const third = await pixel(page, 'Refined', 64, 48);
  await page.click('.ref-thumb:nth-child(1)');
  await page.waitForFunction(() => document.querySelector('.ref-thumb').getAttribute('aria-current') === 'true');
  assert.deepEqual(await layers(page), ['grey', 'Refined']);
  assert.equal(await steps(page), start + 1);
  const first = await pixel(page, 'Refined', 64, 48);
  assert.notDeepEqual(first, third, 'another picture in the layer');

  // Again: from the original, in the same layer and the same step.
  await page.fill('#ref-count', '1');
  assert.match(await page.getAttribute('#ref-run', 'title'), /starts from the original again/);
  await page.click('#ref-run');
  await done(page, 4);
  assert.deepEqual(await went(), [GREY, GREY]);
  assert.deepEqual(await layers(page), ['grey', 'Refined']);
  assert.equal(await steps(page), start + 1);

  // Undone, the click on a thumbnail puts it back, and Undo and Redo go over it as one step.
  await blur(page);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 1);
  assert.equal(await current(page), -1);
  await page.click('.ref-thumb:nth-child(3)');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  assert.deepEqual(await pixel(page, 'Refined', 64, 48), third);
  await blur(page);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2 && !document.getElementById('ref-keep').disabled);

  // Its layer hidden to compare is no change; shown again by the next run, and the layer is still one step.
  const SHOW = '#layer-list input[aria-label="Show Refined"]';
  await page.click(SHOW);
  assert.equal(await page.isDisabled('#ref-keep'), false);
  await page.click('#ref-run');
  await done(page, 5);
  assert.equal((await went()).at(-1), GREY);
  assert.equal(await page.isChecked(SHOW), true);
  assert.equal(await steps(page), start + 1);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 1);
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2 && document.getElementById('ref-run').textContent === 'Refine again');

  // A stroke: the result stays, and the next run builds on it, in a layer of its own over it. Undone, it is an attempt again.
  await page.click('#layer-list button[title="Refined"]'); // redone, the layer under it is the active one
  await paint(page);
  assert.equal(await page.isDisabled('#ref-keep'), true);
  assert.equal(await text(page, 'ref-run'), 'Refine', 'not again: it builds on the result');
  assert.equal(await current(page), -1);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => !document.getElementById('ref-keep').disabled);
  await paint(page);
  await page.click('#ref-run');
  await done(page, 6);
  assert.notEqual((await went()).at(-1), GREY);
  assert.deepEqual(await layers(page), ['grey', 'Refined', 'Refined']);

  // Keep (Enter): the same without a change, and an older thumbnail then comes in a layer over it, not under.
  // After the mouse's click on Refine, Enter is Keep and not one more run.
  await page.keyboard.press('Enter');
  await status(page, '^Kept the layer Refined: the next run starts from what shows');
  assert.equal(await text(page, 'ref-run'), 'Refine');
  assert.equal(await page.isDisabled('#ref-keep'), true);
  assert.deepEqual(await layers(page), ['grey', 'Refined', 'Refined'], 'nothing is changed');
  await page.click('.ref-thumb:nth-child(1)');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 4);
  const top = await page.evaluate(() => { const { doc, pix } = window.ImageEditor.state; return [...pix.get(doc.layers[3].id).getContext('2d').getImageData(64, 48, 1, 1).data]; });
  assert.deepEqual(top, first);

  // Kept while it is hidden: it is shown, so that the next run starts from it as the line says.
  await page.click('#layer-list li:first-child input');
  await page.click('#ref-keep');
  await status(page, '^Kept the layer Refined');
  assert.equal(await page.isChecked('#layer-list li:first-child input'), true);
  assert.deepEqual(errors, []);
});

// The result never lands on something done meanwhile.
test('a result made while the picture was changed stays in the row, and one that comes while a change is only shown waits for it', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 400');
  const running = () => page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Cancel');
  await page.click('#ref-run');
  await running();
  await paint(page);
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 1 && document.getElementById('ref-run').textContent === 'Refine', null, { timeout: 15000 });
  await status(page, '^Refined: 1 result under the picture\\. The picture has changed since the run began: click');
  assert.deepEqual(await layers(page), ['grey'], 'not over the stroke');
  await page.click('.ref-thumb');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  await blur(page);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 1);

  // A light change only shown as it comes: dropped, the result gets its layer.
  await page.click('#ref-run');
  await running();
  const group = await page.evaluate(() => { const d = document.getElementById('adj-brightness').closest('details'); d.open = true; return d.id; });
  assert.ok(group);
  await page.evaluate(() => { const s = document.getElementById('adj-brightness'); s.value = '40'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 2 && document.getElementById('ref-run').textContent === 'Refine', null, { timeout: 15000 });
  await status(page, 'which waits until what is under way in Edit is done');
  assert.deepEqual(await layers(page), ['grey']);
  await blur(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  assert.deepEqual(await layers(page), ['grey', 'Refined']);
  await status(page, '^The result that waited is the layer Refined');

  // Kept while the next one is made: it stays in the row, and the line says why.
  await page.click('#ref-run');
  await running();
  await page.click('#ref-keep');
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 3 && document.getElementById('ref-run').textContent === 'Refine', null, { timeout: 15000 });
  await status(page, 'You kept the one before');
  assert.deepEqual(await layers(page), ['grey', 'Refined']);
  assert.deepEqual(errors, []);
});

// UX review 2026-12-09-2: the row under the picture came with the first result and changed the zoom just as it was to be compared.
// UX review 2026-12-13-5: L2, L3, L4 and L8.
test('a thumbnail chosen while a run goes on stays, each has a name of its own, and Redo makes the result\'s layer the active one', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 60');
  await page.click('#ref-run');
  await done(page, 1);
  const active = () => page.evaluate(() => { const { doc } = window.ImageEditor.state; return doc.layers.find((l) => l.id === doc.active).name; });
  assert.equal(await active(), 'Refined');
  await blur(page);
  await page.keyboard.press('Control+z');
  assert.deepEqual([await layers(page), await active()], [['grey'], 'grey']);
  await page.keyboard.press('Control+y');
  assert.deepEqual([await layers(page), await active()], [['grey', 'Refined'], 'Refined']);

  await page.fill('#ref-count', '3');
  await page.click('#ref-run');
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 2);
  await page.click('.ref-thumb:first-child');
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 4 && document.getElementById('ref-run').textContent === 'Refine again');
  await status(page, 'The one you chose stays in the layer');
  assert.equal(await current(page), 0);
  const names = await page.$$eval('.ref-thumb img', (imgs) => imgs.map((i) => i.alt));
  assert.deepEqual(names.map((n) => n.split(':')[0]), ['Result 1', 'Result 2', 'Result 3', 'Result 4']);
  assert.equal(await page.$$eval('.ref-thumb.from-another', (b) => b.length), 0, 'all from the same original');

  // Kept, so the next is made from another picture: a line before it. The next run takes its last result again.
  await page.click('#ref-keep');
  await page.fill('#ref-count', '1');
  await page.click('#ref-run');
  await done(page, 5);
  assert.deepEqual(await page.$$eval('.ref-thumb', (bs) => bs.map((b) => b.classList.contains('from-another'))), [false, false, false, false, true]);
  assert.equal(await current(page), 4);
  assert.deepEqual(errors, []);
});

test('the picture has the zoom it was run at when the first result comes', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 60');
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 832;
    c.height = 1216;
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), 'tall.png');
  });
  const zoom = () => page.evaluate(() => window.ImageEditor.state.view.zoom);
  const first = await zoom();
  assert.equal(await page.isVisible('#ref-results'), false, 'no row before anything is made');
  await page.click('#ref-run');
  await page.waitForFunction((z) => window.ImageEditor.state.view.zoom < z, first);
  assert.equal(await page.isVisible('#ref-results'), true, 'the row from the start of the run');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.ref-thumb').length), 0);
  const running = await zoom();
  // Cancelled with nothing made: the row stays, so that the zoom does not change once more (L9).
  await page.click('#ref-run');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Refine');
  assert.deepEqual([await zoom(), await page.evaluate(() => document.querySelectorAll('.ref-thumb').length), await page.isVisible('#ref-results')], [running, 0, true]);
  await page.click('#ref-run');
  await done(page, 1);
  assert.equal(await zoom(), running);
  assert.deepEqual(errors, []);
});

// UX review 2026-12-09-2: H1, M1, M3, M4, M5 and the keys of a shown result.
// John 2026-12-10: From read "What s". Each box in the group shows its longest choice whole, and a number box its value.
test('every box in the group shows the whole of its longest choice', { skip }, async (t) => {
  const { page } = await open(t);
  await page.locator('#ref-more summary').click();
  // Its longest heading: a selection makes it Inpaint.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+a');
  await page.waitForFunction(() => document.getElementById('ref-what').textContent === 'Selection');
  const cut = await page.evaluate(() => {
    const ruler = document.createElement('span');
    ruler.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    document.body.append(ruler);
    const out = [];
    for (const box of document.querySelectorAll('#grp-refine select, #grp-refine input[inputmode="decimal"]')) {
      const s = getComputedStyle(box);
      ruler.style.font = s.font;
      // Model's files are as long as their names (its hover text has the whole): there, the first choice is measured.
      const texts = box.id === 'ref-model' ? [box.options[0].textContent] : box.tagName === 'SELECT' ? [...box.options].map((o) => o.textContent) : ['0.75'];
      const need = Math.max(...texts.map((x) => { ruler.textContent = x; return ruler.getBoundingClientRect().width; }));
      // A select's arrow sits in its right padding, or beside it (20 px) when it has none.
      const room = box.clientWidth - parseFloat(s.paddingLeft) - Math.max(parseFloat(s.paddingRight), box.tagName === 'SELECT' ? 20 : 0);
      if (room < need) out.push(box.id + ' ' + Math.round(room) + ' < ' + Math.ceil(need));
    }
    ruler.remove();
    // No row runs over its edge, and the heading, with what the button does at its end, is one line.
    for (const row of document.querySelectorAll('#grp-refine .row')) {
      if (row.scrollWidth > row.clientWidth) out.push('a row runs over by ' + (row.scrollWidth - row.clientWidth) + ' px: ' + row.textContent.trim().slice(0, 30));
    }
    const heading = document.querySelector('#grp-refine > summary');
    if (heading.getBoundingClientRect().height > 34) out.push('the heading is ' + Math.round(heading.getBoundingClientRect().height) + ' px high');
    return out;
  });
  assert.deepEqual(cut, []);
});

// John 2026-12-10: "Edit behöver sin egen modell-lista ... om man byter Edit-modellen så byts inte Create-modellen."
test('Edit\'s own Model runs with its workflow as Create last had it, changes nothing in Create, and Same as Create follows Create', { skip }, async (t) => {
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-models-'));
  t.after(() => fs.rmSync(models, { recursive: true, force: true }));
  for (const [file, base] of [['Krea2_Turbo_convrot_int8mixed', 'Krea 2 Turbo'], ['waiIllustriousSDXL_v170', 'Illustrious']]) {
    fs.writeFileSync(path.join(models, file + '.safetensors'), 'x');
    fs.writeFileSync(path.join(models, file + '.json'), JSON.stringify({ civitai_lookup: { base_model: base } }));
  }
  const { page, errors, asked } = await open(t, '--models ' + models);
  const ILL = 'Illustrious: text to image', KREA = 'Krea 2 Turbo: text to image';
  // Illustrious last used in Create with 13 steps, then Create back on Krea 2.
  await page.click('#mode-gen');
  await page.selectOption('#gen-workflow', ILL);
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  await page.fill('#gen-steps', '13');
  await page.selectOption('#gen-workflow', KREA);
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  const kreaModel = await page.inputValue('select[data-key="model"]');
  await page.click('#mode-edit');

  // The box: Same as Create first, then each workflow's family's models under it.
  await page.waitForFunction(() => document.querySelector('#ref-model optgroup'));
  const listed = await page.$eval('#ref-model', (s) => [...s.children].map((c) => (c.tagName === 'OPTGROUP' ? c.label + ': ' + [...c.children].map((o) => o.textContent).join(', ') : c.textContent)));
  assert.equal(listed[0], 'Same as Create');
  assert.ok(listed.includes(KREA + ': Krea2_Turbo_convrot_int8mixed'), listed.join('\n'));
  assert.ok(listed.includes(ILL + ': waiIllustriousSDXL_v170'), listed.join('\n'));
  const value = await page.$eval('#ref-model', (s, label) => s.querySelector(`optgroup[label="${label}"] option`).value, ILL);
  await page.selectOption('#ref-model', value);
  assert.match(await page.getAttribute('#ref-run', 'title'), /Model waiIllustriousSDXL_v170, with the LoRAs, negative and sampling of Illustrious: text to image/);

  await page.fill('#ref-prompt', 'a grey wall');
  await page.click('#ref-run');
  await done(page, 1);
  const graphs = () => asked().filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]));
  const of = (graph, type) => Object.values(graph).find((n) => n.class_type === type);
  const first = graphs()[0];
  assert.equal(of(first, 'CheckpointLoaderSimple').inputs.ckpt_name, 'waiIllustriousSDXL_v170.safetensors');
  assert.equal(of(first, 'KSampler').inputs.steps, 13, 'the steps Create last had for Illustrious');
  assert.equal(of(first, 'KSampler').inputs.denoise, 0.75);

  // Create is as it was.
  assert.equal(await page.inputValue('#gen-workflow'), KREA);
  assert.equal(await page.inputValue('select[data-key="model"]'), kreaModel);

  // Kept when the app opens again: read back from the page's storage.
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('bloom-refine')).model), value);

  // Same as Create: Create's workflow and model again.
  await page.selectOption('#ref-model', '');
  assert.match(await page.getAttribute('#ref-run', 'title'), /as in Create: Krea 2 Turbo: text to image$/);
  await page.click('#ref-run');
  await done(page, 2);
  const second = graphs()[1];
  assert.equal(of(second, 'UNETLoader').inputs.unet_name, kreaModel);
  assert.equal(of(second, 'CheckpointLoaderSimple'), undefined);
  assert.deepEqual(errors, []);
});

test('the prompt keeps its keys from Edit; a result never goes onto another picture; Escape leaves it alone', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 150');

  // H1: typing a prompt with spaces, b, e, v, h and Backspace reaches only the box.
  const before = await steps(page);
  await page.click('#ref-prompt');
  await page.keyboard.type('a big hand ev');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('a relaxed hand');
  assert.equal(await page.inputValue('#ref-prompt'), 'a relaxed hand');
  assert.equal(await steps(page), before, 'no step in the picture');
  assert.equal(await page.evaluate(() => !!window.ImageEditor.state.sel), false, 'Ctrl+A chose the text, not the picture');

  // M3: Inpaint's boxes are there, greyed, without a mask.
  assert.equal(await page.isVisible('#ref-start'), true);
  assert.equal(await page.isDisabled('#ref-start'), true);

  // M4: the button keeps its width while it runs.
  const width = () => page.evaluate(() => document.getElementById('ref-run').getBoundingClientRect().width);
  const idle = await width();
  await page.click('#ref-run');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Cancel');
  assert.equal(await width(), idle);
  await done(page, 1);
  await status(page, '^Refined: 1 result, in the layer Refined');

  // Escape is the selection's, not the result's: the layer stays.
  await blur(page);
  await page.keyboard.press('Escape');
  assert.deepEqual(await layers(page), ['grey', 'Refined']);
  assert.equal(await page.isDisabled('#ref-keep'), false);

  // M1: a result made from one picture is not shown on the next of the same size.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 96;
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), 'second.png');
  });
  await page.click('.ref-thumb');
  await status(page, 'made from another picture');
  assert.equal(await page.isDisabled('#ref-keep'), true);
  assert.deepEqual(await layers(page), ['second']);
  assert.deepEqual(errors, []);
});

// Image > Upscale (src/upscale.js, etapp 3c).
test('Upscale makes every layer the menu\'s size through ComfyUI\'s upscale model, keeps each layer\'s shape, as one undo step', { skip }, async (t) => {
  const { page, errors, asked } = await open(t);
  // A second layer: a 32 × 32 red square in the middle, nothing round it; and a Mask layer, which is scaled and not sent.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 96;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#c03020';
    ctx.fillRect(48, 32, 32, 32);
    await window.ImageEditor.addUrl(c.toDataURL('image/png'), 'square.png');
  });
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  await page.click('#grp-mask summary');
  await page.click('#btn-mask-new');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 3);
  const names = await layers(page);

  // The model is chosen in Settings (docs/settings.md), which asks ComfyUI for the list when it opens.
  await page.keyboard.press('Control+Comma');
  await page.waitForFunction(() => document.getElementById('kajiba-settings').open && document.getElementById('upscale-model').options.length === 2);
  assert.deepEqual(await page.$$eval('#upscale-model option', (os) => os.map((o) => o.textContent)), ['4x_NMKD-Superscale-SP_178000_G', 'OmniSR_X2_DIV2K']);
  await page.selectOption('#upscale-model', 'OmniSR_X2_DIV2K.safetensors');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
  await page.click('#menu-image summary');
  await page.waitForFunction(() => document.getElementById('upscale-model').options.length === 2);
  assert.equal(await page.isDisabled('#btn-upscale'), true, 'greyed while the boxes hold the picture\'s size');
  assert.match(await page.getAttribute('#btn-upscale', 'title'), /Width and Height are the image's size/);
  // Smaller is Scale's (UX review 2026-12-10, L5); the hover texts end with the model's whole name, as the box cuts it (L4).
  await page.fill('#scale-w', '64');
  await page.waitForFunction(() => document.getElementById('scale-h').value === '48');
  assert.equal(await page.isDisabled('#btn-upscale'), true);
  assert.match(await page.getAttribute('#btn-upscale', 'title'), /Smaller than the image: use Scale$/);
  assert.match(await page.getAttribute('#upscale-model', 'title'), /: OmniSR_X2_DIV2K$/);
  await page.fill('#scale-w', '256');
  await page.waitForFunction(() => document.getElementById('scale-h').value === '192' && !document.getElementById('btn-upscale').disabled);
  await page.click('#btn-upscale');
  await page.waitForFunction(() => /Upscaled to/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  assert.equal(await text(page, 'status'), 'Upscaled to 256 × 192 with OmniSR_X2_DIV2K');
  assert.equal(await text(page, 'btn-upscale'), 'Upscale');

  // Two pictures went, the layers with paint, at their own size, each to the size asked for with the model chosen.
  const uploads = asked().filter((l) => / temp \d+x\d+$/.test(l) && /_image\.png/.test(l));
  assert.deepEqual(uploads.map((l) => l.split(' ').pop()), ['128x96', '128x96']);
  const graphs = asked().filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(/GRAPH (.*) EXTRA/.exec(l)[1]));
  assert.deepEqual(graphs.map((g) => [g.kajiba_hr_model.inputs.model_name, g.kajiba_scale.inputs.width, g.kajiba_scale.inputs.height]),
    [['OmniSR_X2_DIV2K.safetensors', 256, 192], ['OmniSR_X2_DIV2K.safetensors', 256, 192]]);

  assert.deepEqual(await page.evaluate(() => [window.ImageEditor.state.doc.width, window.ImageEditor.state.doc.height]), [256, 192]);
  assert.deepEqual(await layers(page), names, 'the same layers');
  assert.equal((await pixel(page, names[1], 10, 10))[3], 0, 'round the square is still empty');
  assert.equal((await pixel(page, names[1], 128, 96))[3], 255, 'the square is still there, twice as large');
  assert.equal((await pixel(page, names[0], 10, 10))[3], 255);

  // One undo step back to 128 × 96.
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.width === 128);
  assert.equal(await page.evaluate(() => window.ImageEditor.state.doc.height), 96);
  assert.deepEqual(await layers(page), names);
  assert.deepEqual(errors, []);
});

// Code review 2026-12-10-code-hires, 1: Upscale makes the image from copies taken when it started, so a change made meanwhile would
// be lost. Nothing is done then, and the change stays.
test('a change to the image while Upscale runs: nothing is done, and the change is kept', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 300');
  await page.click('#menu-image summary');
  await page.waitForFunction(() => document.getElementById('upscale-model').options.length === 2);
  await page.fill('#scale-w', '256');
  await page.waitForFunction(() => !document.getElementById('btn-upscale').disabled);
  assert.match(await page.getAttribute('#btn-upscale', 'title'), /\. Model: 4x_NMKD-Superscale-SP_178000_G$/);
  const width = () => page.evaluate(() => document.getElementById('btn-upscale').getBoundingClientRect().width);
  const before = await width();
  await page.click('#btn-upscale');
  await page.waitForFunction(() => document.getElementById('btn-upscale').textContent === 'Cancel');
  // UX review 2026-12-10: Cancel as wide as Upscale (M1), the steps in the status line (L6), Refine greyed with the reason (L2).
  assert.equal(await width(), before);
  await page.waitForFunction(() => /^Upscaling the image to 256 × 192, step \d+ of \d+$/.test(document.getElementById('status').textContent));
  assert.equal(await page.isDisabled('#ref-run'), true);
  assert.match(await page.getAttribute('#ref-run', 'title'), /^Upscale is running: wait for it, or cancel it in the Image menu$/);
  await page.click('#btn-layer-add');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  await page.waitForFunction(() => document.getElementById('btn-upscale').textContent === 'Upscale', null, { timeout: 15000 });
  assert.match(await text(page, 'status'), /The image changed while it was upscaled: nothing was done. Upscale again$/);
  assert.deepEqual(await page.evaluate(() => [window.ImageEditor.state.doc.width, window.ImageEditor.state.doc.layers.length]), [128, 2]);
  assert.equal(await page.isDisabled('#ref-run'), false, 'Refine can run again');

  // Escape stops it, from the Image menu where Cancel is (L1), and drops nothing on the way.
  await page.click('#menu-image summary');
  await page.click('#btn-upscale');
  await page.waitForFunction(() => document.getElementById('btn-upscale').textContent === 'Cancel');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('btn-upscale').textContent === 'Upscale', null, { timeout: 15000 });
  assert.equal(await text(page, 'status'), 'Upscale cancelled: the image is as it was');
  assert.equal(await page.evaluate(() => document.getElementById('menu-image').open), true, 'the menu stays: Escape stopped the run');
  assert.deepEqual(await page.evaluate(() => [window.ImageEditor.state.doc.width, window.ImageEditor.state.doc.layers.length]), [128, 2]);
  assert.deepEqual(errors, []);
});

// Etapp 4a: Forge's background removal. The stand-in's mask is white on the left half (the figure) and black on the right.
test('Background with a model shows the model\'s mask on the active layer; Apply keeps it as one step, and a change meanwhile drops it', { skip }, async (t) => {
  const { page, errors, asked } = await open(t, '--step 200');
  const active = () => page.evaluate(() => window.ImageEditor.state.doc.layers.find((l) => l.id === window.ImageEditor.state.doc.active).name);
  const name = await active();
  // After two frames: a shown change is drawn on the next one.
  const alpha = async (x) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return (await pixel(page, name, x, 48))[3];
  };
  await page.click('#grp-background summary');
  // The group opens on the Colour tab; the model is under Model.
  assert.equal(await page.getAttribute('#mat-tab-colour', 'aria-selected'), 'true');
  assert.equal(await page.isVisible('#btn-mat-model'), false);
  await page.click('#mat-tab-model');
  assert.equal(await page.isVisible('#btn-mat-edge'), false);
  await page.waitForFunction(() => document.getElementById('mat-model').options.length === 1 && !document.getElementById('btn-mat-model').disabled);
  assert.equal(await page.inputValue('#mat-model'), 'birefnet.safetensors');
  assert.match(await page.getAttribute('#btn-mat-model', 'title'), /\. Model: birefnet$/);
  assert.equal(await page.isDisabled('#btn-mat-apply'), true);

  await page.click('#btn-mat-model');
  await page.waitForFunction(() => document.getElementById('btn-mat-model').textContent === 'Cancel');
  await page.waitForFunction(() => /^Finding the background with birefnet, step \d+ of \d+$/.test(document.getElementById('status').textContent));
  await page.waitForFunction(() => document.getElementById('btn-mat-model').textContent === 'With a model', null, { timeout: 15000 });
  assert.equal(await text(page, 'status'), 'The background birefnet found is removed on ' + name + '. Enter or Apply keeps it, Escape or Reset drops it');
  assert.ok(asked().some((l) => /"class_type":"RemoveBackground"/.test(l)), 'the graph had RemoveBackground');
  assert.deepEqual([await alpha(10), await alpha(120)], [255, 0], 'the figure kept, the background see-through');
  assert.equal(await text(page, 'mat-info'), 'Removes what birefnet found to be background.');
  // Compare shows the layer as it was; Reset puts it back; Redo brings the mask back; Apply keeps it as one undo step.
  await page.click('#btn-mat-compare');
  assert.equal(await alpha(120), 255);
  await page.click('#btn-mat-compare');
  await page.click('#btn-mat-reset');
  assert.equal(await alpha(120), 255);
  await page.evaluate(() => window.ImageEditor.redo());
  assert.equal(await alpha(120), 0, 'Redo brought the mask back');
  await page.click('#btn-mat-apply');
  assert.match(await text(page, 'status'), /^Removed the background with a model on /);
  assert.equal(await alpha(120), 0);
  await page.evaluate(() => window.ImageEditor.undo());
  assert.equal(await alpha(120), 255, 'one undo step');

  // A change to the image while the model works: nothing is shown, and the line says so. Escape stops a run.
  await page.click('#btn-mat-model');
  await page.waitForFunction(() => document.getElementById('btn-mat-model').textContent === 'Cancel');
  await page.click('#btn-layer-add');
  await page.waitForFunction(() => document.getElementById('btn-mat-model').textContent === 'With a model', null, { timeout: 15000 });
  assert.match(await text(page, 'status'), /The image changed while the model looked at it: nothing was done. Press With a model again$/);
  assert.equal(await alpha(120), 255);
  await page.click('#btn-mat-model');
  await page.waitForFunction(() => document.getElementById('btn-mat-model').textContent === 'Cancel');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('btn-mat-model').textContent === 'With a model', null, { timeout: 15000 });
  assert.equal(await text(page, 'status'), 'Background with a model cancelled: the layer is as it was');
  assert.deepEqual(errors, []);
});

// Etapp 3d: Forge's SD upscale. Create at 128 × 128, so that a 256 × 192 picture is 3 × 2 tiles with 64 over (R.tiles).
test('Refine in tiles refines the upscaled picture tile by tile with one seed, as a new layer in the same undo step', { skip }, async (t) => {
  const { page, errors, asked, projects } = await open(t);
  await page.click('#mode-gen');
  await page.fill('#gen-w', '128');
  await page.fill('#gen-h', '128');
  await page.click('#mode-edit');
  await page.fill('#ref-strength', '0.3');
  await page.fill('#ref-prompt', 'sharp fur');
  const names = await layers(page);

  await page.click('#menu-image summary');
  await page.waitForFunction(() => document.getElementById('upscale-model').options.length === 2);
  assert.equal(await page.isDisabled('#upscale-overlap'), true, 'greyed without the tick');
  // Overlap's label in line with the tick's text, under it; Upscale alone on the last row, at the right (John, 2026-12-10, UX L3).
  const place = await page.evaluate(() => {
    // From the first letter of the tick's text, not the space before it.
    const tick = document.getElementById('upscale-tiles'), node = tick.nextSibling, words = document.createRange();
    words.setStart(node, node.data.search(/\S/));
    words.setEnd(node, node.data.length);
    const text = words.getBoundingClientRect();
    const overlap = document.getElementById('upscale-overlap').closest('label').getBoundingClientRect();
    const button = document.getElementById('btn-upscale'), row = button.parentElement, panel = button.closest('.menu-panel');
    const inner = panel.getBoundingClientRect().right - parseFloat(getComputedStyle(panel).paddingRight);
    return { indent: Math.abs(overlap.left - text.left), signed: overlap.left - text.left, alone: row.children.length, gap: Math.abs(button.getBoundingClientRect().right - inner), last: row === panel.lastElementChild };
  });
  assert.ok(place.indent <= 1.5, 'Overlap in line with the tick\'s text: ' + place.signed);
  assert.deepEqual([place.alone, place.last], [1, true]);
  assert.ok(place.gap <= 1, 'Upscale at the right: ' + place.gap);
  await page.check('#upscale-tiles');
  assert.equal(await page.isEnabled('#upscale-overlap'), true);
  assert.equal(await page.inputValue('#upscale-overlap'), '64');
  // An overlap out of bounds: said, marked, nothing sent.
  await page.fill('#scale-w', '256');
  await page.waitForFunction(() => document.getElementById('scale-h').value === '192');
  await page.fill('#upscale-overlap', '9999');
  await page.click('#btn-upscale');
  assert.match(await text(page, 'status'), /Overlap must be from 0 to 512/);
  assert.equal(await page.getAttribute('#upscale-overlap', 'aria-invalid'), 'true');
  assert.equal(asked().some((l) => l.startsWith('GRAPH ')), false, 'nothing was sent');
  await page.fill('#upscale-overlap', '64');

  await page.click('#btn-upscale');
  await page.waitForFunction(() => /Upscaled to/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  assert.equal(await text(page, 'status'), 'Upscaled to 256 × 192 with 4x_NMKD-Superscale-SP_178000_G, refined in 6 tiles as a new layer, Refined');

  const graphs = asked().filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(/GRAPH (.*) EXTRA/.exec(l)[1]));
  assert.equal(graphs.length, 7, 'the layer through the model, then six tiles');
  assert.ok(graphs[0].kajiba_hr_model);
  const tiles = graphs.slice(1);
  const seeds = tiles.map((g) => Object.values(g).find((n) => n.class_type === 'KSampler' || n.class_type === 'RandomNoise'))
    .map((n) => n.inputs.seed ?? n.inputs.noise_seed);
  assert.deepEqual(seeds, [7, 7, 7, 7, 7, 7], 'one seed, Create\'s, for every tile');
  assert.ok(tiles.every((g) => JSON.stringify(g).includes('sharp fur')), 'Refine\'s prompt');
  assert.ok(tiles.every((g) => Object.values(g).some((n) => n.inputs && n.inputs.denoise === 0.3)), 'Refine\'s Strength');
  // By the picture each graph loads: tiles of one grey are the same picture, sent once (main/runner.js uploaded).
  const sizes = new Map(asked().filter((l) => /_image\.png temp/.test(l)).map((l) => [l.split(' ')[1] + ' [temp]', l.split(' ').pop()]));
  assert.deepEqual(graphs.map((g) => sizes.get(g.kajiba_image.inputs.image)), ['128x96', '128x128', '128x128', '128x128', '128x128', '128x128', '128x128'], 'each tile at the workflow\'s size');

  // The upscaled layer, and over it Refined, the picture's size and shape.
  assert.deepEqual(await page.evaluate(() => [window.ImageEditor.state.doc.width, window.ImageEditor.state.doc.height]), [256, 192]);
  assert.deepEqual(await layers(page), [...names, 'Refined']);
  for (const [x, y] of [[0, 0], [255, 191], [128, 96], [100, 70]]) assert.equal((await pixel(page, 'Refined', x, y))[3], 255, x + ',' + y + ' covered');
  assert.equal(fs.existsSync(path.join(projects, 'output')), false, 'the layers and tiles are parts of the image, not saved in output');

  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.width === 128);
  assert.deepEqual(await layers(page), names, 'one step takes back the upscale and the layer');
  assert.deepEqual(errors, []);
});

// A click on the picture at (x, y) in its pixels, with `modifiers` held.
async function clickAt(page, x, y, modifiers = []) {
  const at = await page.evaluate(([px, py]) => {
    const v = window.ImageEditor.state.view, box = document.getElementById('view').getBoundingClientRect();
    return { x: box.left + v.x + (px + 0.5) * v.zoom, y: box.top + v.y + (py + 0.5) * v.zoom };
  }, [x, y]);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(at.x, at.y);
  for (const m of modifiers) await page.keyboard.up(m);
}
const spots = (page) => page.evaluate(() => window.BloomSpots.list());
// Until every spot has its answer from SAM 3.
const found = (page) => page.waitForFunction(() => window.BloomSpots.list().every((s) => s.state !== 'finding'));
// SAM 3's graphs asked so far (main/derive.js spot).
const samAsked = (asked) => asked().filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]))
  .filter((g) => g.kajiba_detect && !g.kajiba_words);

test('Spots: a click finds the thing with SAM 3 and opens a line at the pointer; Shift and Alt change it, Escape and Delete take it away', { skip }, async (t) => {
  const { page, errors, asked } = await open(t);
  // The picture is 128 × 96; the fake's SAM 3 gives the box 16-48 × 12-36 for a click in the left half, 64-112 × 48-72 in the right.
  await page.keyboard.press('k');
  assert.equal(await page.evaluate(() => window.ImageEditor.state.tool), 'spot');
  await clickAt(page, 20, 20);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  assert.equal(await text(page, 'spot-name'), 'Spot 1');
  await found(page);
  let list = await spots(page);
  assert.deepEqual([list.length, list[0].state, list[0].bounds], [1, 'found', { x: 16, y: 12, width: 32, height: 24, area: 768 }]);
  assert.deepEqual(samAsked(asked).map((g) => [g.kajiba_detect.inputs.positive_coords, g.kajiba_detect.inputs.negative_coords]), [['[{"x":20,"y":20}]', '[]']]);
  // The line is typed while the mask comes; Enter keeps it and closes it.
  await page.keyboard.type('a red cup');
  await page.keyboard.press('Enter');
  assert.equal(await page.isHidden('#spot-box'), true);
  assert.equal((await spots(page))[0].line, 'a red cup');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Inpaint 1 spot');
  assert.equal(await text(page, 'ref-what'), 'Spots');
  // The button is as wide whatever it says, up to 16 spots, and Count does not move (UX review 2026-12-11, M1).
  const widths = await page.evaluate(async () => {
    const g = document.getElementById('grp-refine'), b = document.getElementById('ref-run'), was = [g.open, b.textContent];
    g.open = true;
    const out = [];
    for (const word of ['Refine', 'Inpaint', 'Inpaint 1 spot', 'Inpaint 16 spots', 'Cancel']) {
      b.textContent = word;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      out.push([Math.round(b.getBoundingClientRect().width * 10), b.scrollWidth <= b.clientWidth, Math.round(b.nextElementSibling.getBoundingClientRect().x * 10)]);
    }
    [g.open, b.textContent] = was;
    return out;
  });
  assert.deepEqual(widths, Array(5).fill(widths[0]), JSON.stringify(widths));
  assert.equal(widths[0][1], true, 'the longest word fits');
  assert.equal(await page.isDisabled('#ref-area'), true, 'a spot is always made as a part');
  assert.equal(await page.isEnabled('#ref-pad'), true);

  // Shift+click adds a click on the thing, Alt+click one off it: the same spot, found again with all of them.
  await clickAt(page, 40, 30, ['Shift']);
  await clickAt(page, 18, 14, ['Alt']);
  await found(page);
  list = await spots(page);
  assert.deepEqual([list.length, list[0].plus, list[0].minus], [1, [{ x: 20, y: 20 }, { x: 40, y: 30 }], [{ x: 18, y: 14 }]]);
  assert.deepEqual(samAsked(asked).pop().kajiba_detect.inputs.negative_coords, '[{"x":18,"y":14}]');
  assert.equal(await page.isHidden('#spot-box'), true, 'Shift and Alt open no line');
  const pictures = () => asked().filter((l) => l.startsWith('UPLOAD ')).length;
  assert.equal(pictures(), 1, 'three clicks on the same picture send it once');

  // A new spot: Escape takes it away.
  await clickAt(page, 100, 70);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  assert.equal(await text(page, 'spot-name'), 'Spot 2');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.BloomSpots.count() === 1);
  // Again, kept empty: it takes Refine's Prompt. Its badge is in the right half.
  await clickAt(page, 100, 70);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  await page.keyboard.press('Enter');
  await found(page);
  assert.deepEqual((await spots(page)).map((s) => [s.n, s.line, s.bounds && s.bounds.x]), [[1, 'a red cup', 16], [2, '', 64]]);
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Inpaint 2 spots');

  // A click on a badge opens its line again; Escape there gives the line back as it was and keeps the spot.
  await clickAt(page, 32, 24);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  assert.equal(await page.inputValue('#spot-line'), 'a red cup');
  await page.keyboard.type(' broken');
  await page.keyboard.press('Escape');
  assert.equal((await spots(page))[0].line, 'a red cup');
  assert.equal(await page.evaluate(() => window.BloomSpots.chosen()), 0);
  // Delete takes the chosen spot away.
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => window.BloomSpots.count() === 1);
  assert.deepEqual((await spots(page)).map((s) => s.bounds.x), [64]);

  // A click where SAM 3 finds nothing: the spot stays, red, and the button says why.
  await clickAt(page, 30, 2);
  await page.keyboard.press('Enter');
  await found(page);
  assert.equal((await spots(page))[1].state, 'none');
  await page.waitForFunction(() => document.getElementById('ref-run').disabled);
  assert.match(await page.getAttribute('#ref-run', 'title'), /SAM 3 found nothing at spot 2/);
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => !document.getElementById('ref-run').disabled);

  // A selection takes the spots' place.
  await page.keyboard.press('Control+a');
  await page.waitForFunction(() => window.BloomSpots.count() === 0);
  assert.match(await text(page, 'status'), /a selection takes their place/);
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Inpaint');
  // And a spot takes the selection away.
  await clickAt(page, 20, 20);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.ImageEditor.state.sel), null);
  await found(page);
  // In a line being written, Ctrl+A and Delete delete the text, not the spot.
  await clickAt(page, 90, 60);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  await page.keyboard.type('x');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  assert.deepEqual([await page.evaluate(() => window.BloomSpots.count()), await page.inputValue('#spot-line')], [2, '']);
  await page.keyboard.press('Escape'); // a new spot: taken away
  await page.waitForFunction(() => window.BloomSpots.count() === 1);
  await found(page);
  // The help's way: click the badge (its line opens, all selected) and press Delete (UX review 2026-12-11, M3).
  await clickAt(page, 32, 24);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => window.BloomSpots.count() === 0);
  assert.equal(await page.isHidden('#spot-box'), true);
  assert.deepEqual(errors, []);
});

test('Spots: each is made again with its own line as a part, one after another; the result is a layer, and the spots stay until it is kept', { skip }, async (t) => {
  const { page, errors, asked } = await open(t);
  await page.fill('#ref-prompt', 'a quiet cafe');
  await page.keyboard.press('Escape'); // the focus off the box, so that K is the tool
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('k');
  await clickAt(page, 20, 20);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  await page.keyboard.type('a red cup');
  await page.keyboard.press('Enter');
  await clickAt(page, 100, 70);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'spot-line');
  await page.keyboard.press('Enter');
  await found(page);
  await page.waitForFunction(() => !document.getElementById('ref-run').disabled && document.getElementById('ref-run').textContent === 'Inpaint 2 spots');
  const before = asked().filter((l) => l.startsWith('GRAPH ')).length;
  await page.click('#ref-run');
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 1 && document.getElementById('ref-run').textContent === 'Inpaint 2 spots again');
  assert.deepEqual(await page.evaluate(() => { const b = document.getElementById('ref-run'); return [b.scrollWidth - b.clientWidth, b.getBoundingClientRect().height < 48]; }), [0, true], 'the longest name is one line in the button');
  await status(page, '^Spots: 1 result, in the layer Spots');
  // Two inpaints, in the badges' order, each with its line or Refine's Prompt, each at the workflow's size round its part.
  const graphs = asked().filter((l) => l.startsWith('GRAPH ')).slice(before).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]));
  assert.equal(graphs.length, 2);
  const prompts = graphs.map((g) => Object.values(g).filter((n) => n.class_type === 'CLIPTextEncode').map((n) => n.inputs.text));
  assert.ok(prompts[0].includes('a red cup'), JSON.stringify(prompts[0]));
  assert.ok(prompts[1].includes('a quiet cafe'), JSON.stringify(prompts[1]));
  assert.ok(graphs.every((g) => Object.values(g).some((n) => n.class_type === 'SetLatentNoiseMask')));
  assert.equal(await page.isHidden('#ref-saved'), true, 'not saved in output');
  // The layer Spots, where the spots were; they are still there, so that the next run tries them again on the original.
  assert.deepEqual(await layers(page), ['grey', 'Spots']);
  assert.equal(await page.evaluate(() => window.BloomSpots.count()), 2);
  await page.click('#ref-run');
  await page.waitForFunction(() => document.querySelectorAll('.ref-thumb').length === 2 && !document.getElementById('ref-keep').disabled
    && document.getElementById('ref-run').textContent === 'Inpaint 2 spots again');
  assert.deepEqual(await layers(page), ['grey', 'Spots']);
  assert.equal((await pixel(page, 'Spots', 30, 24))[3], 255, 'in the first spot');
  assert.equal((await pixel(page, 'Spots', 90, 60))[3], 255, 'in the second');
  assert.equal((await pixel(page, 'Spots', 5, 90))[3], 0, 'outside both');
  await page.click('#ref-keep');
  assert.equal(await page.evaluate(() => window.BloomSpots.count()), 0);
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Refine');
  assert.deepEqual(errors, []);
});

test('Inpaint redoes what is painted on the Mask layer, at the workflow\'s size, and puts it under the Mask layer cut to it', { skip }, async (t) => {
  const { app, page, errors, asked } = await open(t);
  const { sizePage } = require('../../../tests/helpers/app.js');
  await page.click('#grp-mask summary');
  await page.click('#btn-mask-new');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Inpaint');
  assert.equal(await text(page, 'ref-what'), 'Mask');
  assert.match(await page.getAttribute('#ref-what', 'title'), /Hide that layer to refine all of the picture/);
  assert.equal(await page.isEnabled('#ref-area'), true, 'inpaint\'s boxes open with a mask');

  // Two open groups fit without scrolling (editors/bloom/CLAUDE.md), also Refine at its tallest: Inpaint's boxes and More open, in
  // John's window (uicheck 2026-12-09: Refine and Background were 102 px too tall).
  await sizePage(app, page);
  await page.click('#ref-more summary');
  const others = await page.$$eval('#tools > details.fold', (ds) => ds.map((d) => d.id).filter((id) => id !== 'grp-refine'));
  const scrolling = [];
  for (const id of others) {
    const over = await page.evaluate((g) => {
      for (const d of document.querySelectorAll('#tools > details.fold')) d.open = d.id === g || d.id === 'grp-refine';
      const tools = document.getElementById('tools');
      return [tools.scrollHeight - tools.clientHeight, tools.scrollWidth - tools.clientWidth];
    }, id);
    if (over[0] > 0 || over[1] > 0) scrolling.push(id + ' ' + over.join(' × '));
  }
  assert.deepEqual(scrolling, [], 'Refine open with these scrolls the panel');
  await page.evaluate(() => { for (const d of document.querySelectorAll('#tools > details.fold')) d.open = d.id === 'grp-refine'; });
  await page.click('#ref-more summary');

  // Nothing painted yet: said, nothing sent.
  await page.click('#ref-run');
  assert.match(await text(page, 'status'), /Nothing is painted on Mask/);
  assert.equal(asked().some((l) => l.startsWith('GRAPH ')), false);

  // A 32 × 16 block painted on the mask; Masked part with 8 pixels round it is 48 × 32, made at Krea's 1024 × 1024 pixels.
  await page.evaluate(() => {
    const ed = window.ImageEditor, ctx = ed.state.pix.get(ed.state.doc.active).getContext('2d');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(40, 40, 32, 16);
  });
  await page.selectOption('#ref-area', 'part');
  await page.click('#ref-more summary');
  await page.fill('#ref-pad', '8');
  await page.selectOption('#ref-start', 'original');
  await page.click('#ref-run');
  await done(page, 1);
  const lines = asked();
  const ups = lines.filter((l) => l.startsWith('UPLOAD'));
  assert.equal(ups.length, 2, ups.join('\n'));
  assert.match(ups.find((l) => /_image\.png/.test(l)), / temp 1248x832$/);
  assert.match(ups.find((l) => /_mask\.png/.test(l)), / temp 1248x832$/);
  const graph = JSON.parse(lines.find((l) => l.startsWith('GRAPH ')).slice(6).split(' EXTRA ')[0]);
  assert.ok(Object.values(graph).some((n) => n.class_type === 'SetLatentNoiseMask'));
  assert.ok(Object.values(graph).some((n) => n.class_type === 'DifferentialDiffusion'), 'Soft inpainting is on from the start');

  assert.deepEqual(await layers(page), ['grey', 'Inpainted', 'Mask'], 'under the Mask layer, which stays on top');
  assert.equal((await pixel(page, 'Inpainted', 50, 45))[3], 255, 'inside the mask');
  assert.equal((await pixel(page, 'Inpainted', 36, 45))[3], 0, 'in the padding: not kept');
  assert.equal((await pixel(page, 'Inpainted', 10, 10))[3], 0, 'outside');

  // The Mask layer is hidden in the same step, so that the paint does not cover the result; the next run is an Inpaint with the same
  // paint all the same, from the original, in the same layer.
  assert.equal(await page.isChecked('#layer-list input[aria-label="Show Mask"]'), false);
  assert.equal(await text(page, 'ref-run'), 'Inpaint again');
  assert.equal(await text(page, 'ref-what'), 'Mask');
  await page.click('#ref-run');
  await done(page, 2);
  assert.equal(asked().filter((l) => l.startsWith('GRAPH ')).length, 2);
  assert.equal(asked().filter((l) => l.startsWith('UPLOAD')).length, 2, 'the same picture and mask: one ComfyUI has is not uploaded again');
  assert.deepEqual(await layers(page), ['grey', 'Inpainted', 'Mask']);
  // Kept, the next run is a Refine; the paint is kept too.
  await page.click('#ref-keep');
  await status(page, 'The Mask layer is hidden; tick it to inpaint with it again');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Refine');
  assert.equal(await text(page, 'ref-what'), 'Picture');
  // Ticking it brings Inpaint back, with the same paint.
  await page.click('#layer-list input[aria-label="Show Mask"]');
  await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Inpaint');
  // One undo takes both back: no Inpainted layer, and the Mask layer shown.
  await blur(page);
  await page.keyboard.press('Control+z'); // the Show layer step
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.layers.length === 2);
  assert.equal(await page.isChecked('#layer-list input[aria-label="Show Mask"]'), true);
  assert.deepEqual(errors, []);
});

// Outpainting (etapp 5d): Canvas > Nothing, selected for Inpaint selects the new canvas and makes Refine and inpaint ready for it.
test('Undo after outpainting gives Refine\'s boxes and the Soft edge back, but not one changed since', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const boxes = () => page.evaluate(() => ['ref-start', 'ref-area', 'ref-strength', 'sel-feather'].map((id) => document.getElementById(id).value));
  const outpaint = async () => {
    await page.click('#menu-canvas summary');
    await page.fill('#add-right', '64');
    await page.selectOption('#add-fill', 'outpaint');
    await page.click('#btn-extend');
    await page.waitForFunction(() => document.getElementById('ref-run').textContent === 'Inpaint');
  };
  const undo = async () => {
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => window.ImageEditor.state.doc.width === 128);
  };
  await page.fill('#ref-strength', '0.45');
  const was = await boxes();
  await outpaint();
  assert.deepEqual(await boxes(), ['fill', 'whole', '1', '16']);
  await undo();
  assert.deepEqual(await boxes(), was);
  // Redo makes it ready again: the boxes and the new canvas selected, with the focus left alone (UX review 2026-12-13, M3).
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => window.ImageEditor.state.doc.width === 192 && document.getElementById('ref-run').textContent === 'Inpaint');
  assert.deepEqual(await boxes(), ['fill', 'whole', '1', '16']);
  assert.deepEqual(await page.evaluate(() => [window.ImageEditor.state.sel.feather, document.activeElement.tagName]), [16, 'BODY']);
  await undo();
  assert.deepEqual(await boxes(), was, 'and Undo gives them back again');
  // Ctrl+Z in the prompt, which has the focus, is the picture's once the prompt has nothing to take back (L8): first the words, then
  // the canvas. Ctrl+Y brings it back the same way.
  await outpaint();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ref-prompt');
  await page.keyboard.type('wall');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await page.inputValue('#ref-prompt'), await page.evaluate(() => window.ImageEditor.state.doc.width)], ['', 192]);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => window.ImageEditor.state.doc.width === 128);
  // Strength was typed in before: the browser's own Ctrl+Z took that back from here, and moved the focus to it.
  assert.deepEqual([await boxes(), was[2]], [was, '0.45']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ref-prompt', 'the focus stays');
  // With words in it, and another box typed in since: the browser's next step is that box's, and the picture is left alone too
  // (UX review 2026-12-13-6, M4).
  await page.click('#btn-layer-add');
  const layers = () => page.evaluate(() => window.ImageEditor.state.doc.layers.length);
  const had = await layers();
  await page.click('#ref-prompt');
  await page.keyboard.type('a cat');
  await page.click('#ref-strength');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('0.45');
  await page.click('#ref-prompt');
  await page.keyboard.press('Control+z');
  assert.deepEqual([await page.inputValue('#ref-prompt'), await page.inputValue('#ref-strength'), await layers()], ['a cat', '0.45', had]);
  await page.fill('#ref-prompt', '');
  // The layer's Name box says the layer that is active after it (L7).
  await page.click('#layer-name');
  const name = await page.inputValue('#layer-name');
  await page.keyboard.press('Control+z');
  await page.waitForFunction((n) => window.ImageEditor.state.doc.layers.length === n - 1, had);
  const now = await page.evaluate(() => { const { doc } = window.ImageEditor.state; return doc.layers.find((l) => l.id === doc.active).name; });
  assert.notEqual(now, name);
  assert.equal(await page.inputValue('#layer-name'), now);
  // Refine opened by outpainting makes room for itself: no scrolling, and Selection, which the Soft edge is in, is still open.
  await page.evaluate(() => { for (const g of document.querySelectorAll('#tools > details')) g.open = true; });
  await outpaint();
  assert.deepEqual(await page.evaluate(() => {
    const panel = document.getElementById('tools');
    return [panel.scrollHeight <= panel.clientHeight, document.getElementById('grp-refine').open, document.getElementById('grp-selection').open];
  }), [true, true, true]);
  await page.fill('#ref-strength', '0.9');
  await undo();
  assert.deepEqual(await boxes(), [was[0], was[1], '0.9', was[3]], 'the one changed by hand stays');
  assert.deepEqual(errors, []);
});

test('outpainting: the new canvas is selected a little into the picture, Inpaint makes it, and the result fills only it', { skip }, async (t) => {
  const { page, errors, asked } = await open(t);
  await page.click('#menu-canvas summary');
  await page.fill('#add-right', '64');
  await page.selectOption('#add-fill', 'outpaint');
  await page.click('#btn-extend');
  await page.waitForFunction(() => window.ImageEditor.state.doc.width === 192 && document.getElementById('ref-run').textContent === 'Inpaint');
  const ready = await page.evaluate(() => ({
    rings: window.ImageEditor.state.sel.rings.length, feather: window.ImageEditor.state.sel.feather, box: document.getElementById('sel-feather').value,
    start: document.getElementById('ref-start').value, area: document.getElementById('ref-area').value, strength: document.getElementById('ref-strength').value,
    focus: document.activeElement.id, status: document.getElementById('status').textContent,
  }));
  assert.deepEqual(ready, {
    rings: 2, feather: 16, box: '16', start: 'fill', area: 'whole', strength: '1', focus: 'ref-prompt',
    status: 'Canvas extended to 192 × 96, the new part selected with Soft edge 16, and Refine on Fill, Whole image, Strength 1: write what is there, and Inpaint',
  });
  await page.keyboard.type('a grey wall');
  await page.click('#ref-run');
  await done(page, 1);
  assert.ok(asked().some((l) => /^UPLOAD \S+_image\.png temp 192x96$/.test(l)), 'the whole picture is made');
  assert.deepEqual(await layers(page), ['grey', 'Inpainted']);
  assert.equal((await pixel(page, 'Inpainted', 180, 50))[3], 255, 'the new canvas is filled');
  assert.equal((await pixel(page, 'Inpainted', 40, 40))[3], 0, 'the picture, away from the edge, is left as it was');
  assert.deepEqual(errors, []);
});

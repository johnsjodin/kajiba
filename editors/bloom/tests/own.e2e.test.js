'use strict';
// A loaded workflow's own controls in the real app (src/own.js, Load workflow's More controls in src/generate.js), with a stand-in
// ComfyUI that has a node pack (tests/helpers/pack-workflow.js): ticked in Load workflow, shown in a column of their own, sent with
// the run, given back by PNG Info, and a full column that fits John's window. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const Png = require('../../../main/png.js');
const Pack = require('../../../tests/helpers/pack-workflow.js');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const FAKE = path.join(__dirname, '..', '..', '..', 'tests', 'helpers', 'fake-comfy.js');
const NAME = 'swap';

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
// The pack's workflow with the stand-in's own files.
function graph() {
  const g = JSON.parse(JSON.stringify(Pack.API));
  g[1].inputs.unet_name = 'JANK2_v1.0_INT8_CONVROT.safetensors';
  Object.assign(g[3].inputs, { clip_name: 'qwen3vl_4b_fp8_scaled.safetensors', type: 'krea2' });
  g[7].inputs.vae_name = 'qwen_image_vae.safetensors';
  return g;
}

async function open(t) {
  const { launch, answerDialogs, sizePage } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-own-')), log = path.join(dir, 'asked.log'), forge = path.join(dir, 'forge'), projects = path.join(dir, 'projects');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' }));
  const { app, page, errors, userData } = await launch({ settings: { projectsRoot: projects, outputRoot: path.join(projects, 'output') }, comfy: { script: FAKE, port: await freePort(), args: '--log ' + log }, forge });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ready = async () => {
    await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
    await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  };
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await sizePage(app, page, 1707, 889);
  await page.click('#mode-gen');
  await ready();
  const graphs = () => [...fs.readFileSync(log, 'utf8').matchAll(/GRAPH (.*) EXTRA/g)].map((m) => JSON.parse(m[1]));
  return { app, page, errors, userData, dir, log, graphs, ready, answer: (file) => answerDialogs(app, { paths: [file] }) };
}
const text = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);
const rows = (page) => page.$$eval('#gen-own .own-caption .own-label, #gen-own .own-row .own-label', (els) => els.map((e) => e.textContent));

test('More controls are ticked in Load workflow, stand in a column of their own, go with the run and come back with PNG Info', { skip }, async (t) => {
  const { page, errors, dir, log, graphs, ready, answer, userData } = await open(t);
  assert.equal(await page.isHidden('#gen-own'), true, 'a workflow of Kajiba\'s has none');
  const file = path.join(dir, NAME + '.json');
  fs.writeFileSync(file, JSON.stringify(graph()));
  await answer(file);
  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.deepEqual(await page.$$eval('#gen-load-foreign-list li', (els) => els.map((e) => e.textContent)).then((l) => [l.length, l[0]]), [1, 'From the node pack test-pack: 6 kinds of node']);
  assert.equal(await text(page, 'gen-load-missing'), 'LoRAs not on this computer are turned off until they are: not-here');
  const ticks = () => page.$$eval('#gen-load-own label', (els) => els.map((e) => [e.querySelector('.own-label').textContent, e.querySelector('.own-what').textContent, e.querySelector('input').checked]));
  const listed = await ticks();
  assert.deepEqual(listed.filter((r) => r[2]).map((r) => r.slice(0, 2)), [['Your picture', 'picture'], ['Swap the body', 'on']]);
  assert.equal(await text(page, 'gen-load-count'), 'More controls: 2 of ' + listed.length);
  const box = await page.$eval('#gen-load', (d) => { const r = d.getBoundingClientRect(); return [r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, d.scrollHeight > d.clientHeight || d.scrollWidth > d.clientWidth]; });
  assert.deepEqual(box, [true, false], 'the box fits the window');
  const tick = (label) => page.click('#gen-load-own label:has(.own-label:text-is("' + label + '")) input');
  for (const label of ['Feather', 'Fill']) await tick(label);
  assert.equal(await text(page, 'gen-load-count'), 'More controls: 4 of ' + listed.length);
  await page.click('#gen-load-trust');
  await page.click('#gen-load-save');
  await page.waitForFunction(() => !document.getElementById('gen-load').open);

  // The column, with Create's groups that this workflow cannot use away.
  assert.equal(await page.inputValue('#gen-workflow'), NAME);
  assert.deepEqual([await page.isVisible('#gen-own'), await text(page, 'gen-own-name')], [true, NAME]);
  assert.deepEqual((await rows(page)).sort(), ['Feather', 'Fill', 'Swap the body', 'Your picture']);
  assert.deepEqual([await page.isHidden('#gen-size'), await page.isHidden('#gen-second')], [true, true]);
  await page.waitForFunction(() => document.querySelector('#gen-own select').options.length === 2);
  await page.waitForFunction(() => /Goes without the workflow's LoRA not-here/.test(document.getElementById('gen-files-missing').textContent));

  // Without its picture a run says so, and the box has the focus.
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Choose a picture for Your picture');
  assert.equal(await page.evaluate(() => document.activeElement.className.includes('own-tile') && document.activeElement.getAttribute('aria-invalid')), 'true');
  // With the switch that uses it off the run needs no picture, and the mark goes (UX review 2026-12-12, L1).
  const marks = () => page.$$eval('#gen-own [aria-invalid]', (l) => l.length);
  await page.evaluate(() => window.BloomOwn.unmark());
  assert.equal(await marks(), 0);
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelector('#gen-own [aria-invalid]'));
  // Picked, taken out, pasted, dropped.
  const picture = path.join(dir, 'me.png');
  fs.writeFileSync(picture, Png.blank(48));
  await answer(picture);
  const has = (there) => page.waitForFunction((on) => !!document.querySelector('#gen-own .own-tile img') === on, there);
  await page.click('#gen-own .own-tile');
  await has(true);
  await page.click('#gen-own .own-out');
  await has(false);
  const give = (type) => page.evaluate(async (how) => {
    const c = document.createElement('canvas');
    c.width = 40; c.height = 30;
    c.getContext('2d').fillRect(0, 0, 40, 30);
    const dt = new DataTransfer();
    dt.items.add(new File([await new Promise((r) => c.toBlob(r))], how + '.png', { type: 'image/png' }));
    if (how === 'paste') window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    else document.querySelector('#gen-own .own-picture').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, type);
  await give('paste');
  await has(true);
  await give('drop');
  await page.waitForFunction(() => document.querySelector('#gen-own .own-tile').title.includes('drop.png, 40 × 30'));
  // Over a place that takes the drop itself the frame round the picture's area is out, so it does not stay lit after it (M3).
  const lit = await page.evaluate(() => ['#view-wrap', '#gen-own .own-tile', '#gen-prompt', '#gen-from-open'].map((s) => {
    document.querySelector(s).dispatchEvent(new DragEvent('dragover', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true }));
    return document.getElementById('view-wrap').classList.contains('dragover');
  }));
  assert.deepEqual(lit, [true, false, true, false]);
  await page.evaluate(() => { for (const e of document.querySelectorAll('.dragover')) e.classList.remove('dragover'); });

  // A wrong number is said and marked; then the run has every value in its node.
  const row = (label) => '#gen-own label:has(.own-label:text-is("' + label + '")) ';
  await page.fill(row('Feather') + 'input', '900');
  await page.click('#gen-run');
  assert.equal(await text(page, 'status'), 'Feather must be from 0 to 512');
  assert.equal(await page.getAttribute(row('Feather') + 'input', 'aria-invalid'), 'true');
  await page.fill(row('Feather') + 'input', '8');
  await page.selectOption(row('Fill') + 'select', 'black');
  await page.click(row('Swap the body') + 'input');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('#gen-thumbs .gen-thumb').length === 1, null, { timeout: 15000 });
  const sent = graphs().at(-1);
  assert.deepEqual([sent[2].inputs.feather, sent[2].inputs.fill, sent[5].inputs.value], [8, 'black', false]);
  assert.match(sent[2].inputs.image, /_own1\.png \[temp\]$/);
  assert.match(fs.readFileSync(log, 'utf8'), /_own1\.png temp 40x30/);

  // Kept with the workflow for the next time, the picture not; another workflow has no column.
  const values = () => page.evaluate(() => window.BloomOwn.read());
  const kept = await values();
  await page.reload();
  await ready();
  assert.deepEqual(await values(), kept);
  await has(false);
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  assert.deepEqual([await page.isHidden('#gen-own'), await page.isVisible('#gen-size'), await page.isVisible('#gen-second')], [true, true, true]);
  await page.selectOption('#gen-workflow', NAME);
  await page.fill(row('Feather') + 'input', '99');

  // PNG Info on the picture gives them back.
  const made = fs.readdirSync(path.join(dir, 'projects', 'output'), { recursive: true }).map((f) => path.join(dir, 'projects', 'output', f)).find((f) => f.endsWith('.png'));
  await answer(made);
  await page.click('#mode-edit');
  await page.click('#btn-png-info');
  await page.waitForFunction(() => document.getElementById('gen-png').open);
  assert.match(await page.textContent('#gen-png'), /Feather 8/);
  await page.click('#gen-png-use');
  await page.waitForFunction(() => !document.getElementById('gen-png').open);
  assert.deepEqual(await values(), kept);

  // The same file again: its choices are in the box, one more is ticked, and Replace puts it in the old one's place (M1). Without its
  // picture's box the workflow could not run, and the line says so (M4).
  await page.click('#mode-gen');
  await answer(file);
  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.equal(await text(page, 'gen-load-status'), 'Loaded before as swap: the box has the choices it was saved with');
  assert.deepEqual((await ticks()).filter((r) => r[2]).map((r) => r[0]).sort(), ['Feather', 'Fill', 'Swap the body', 'Your picture']);
  assert.deepEqual([await page.isVisible('#gen-load-replace'), await page.isDisabled('#gen-load-replace'), await page.isDisabled('#gen-load-save')], [true, true, true]);
  await tick('Your picture');
  assert.equal(await text(page, 'gen-load-status'), 'The workflow cannot run without Your picture: the picture it names is not on this computer');
  await tick('Your picture');
  assert.equal(await text(page, 'gen-load-status'), '');
  await tick('Type');
  await page.click('#gen-load-trust');
  await page.focus('#gen-load-name');
  await page.keyboard.press('Enter');
  assert.equal(await text(page, 'gen-load-status'), 'You have a workflow called swap: press Replace, or type another name');
  await page.fill('#gen-load-name', 'another');
  assert.deepEqual([await page.isHidden('#gen-load-replace'), await page.isDisabled('#gen-load-save')], [true, false]);
  await page.fill('#gen-load-name', NAME);
  await page.click('#gen-load-replace');
  await page.waitForFunction(() => !document.getElementById('gen-load').open);
  assert.deepEqual((await rows(page)).sort(), ['Feather', 'Fill', 'Swap the body', 'Type', 'Your picture']);
  assert.equal((await values())['2.feather'], '8', 'what was in the boxes stays');
  assert.deepEqual([fs.readdirSync(path.join(userData, 'workflows')).length, fs.readdirSync(path.join(userData, 'recycled')).length], [1, 1]);

  // In Edit the column is not there.
  await page.click('#mode-edit');
  assert.equal(await page.isHidden('#gen-own'), true);
  assert.deepEqual(errors.filter((e) => !/Choose a picture for/.test(e)), []);
});

test('a column as full as Load workflow lets it be fits John\'s window, with long names; one more is refused', { skip }, async (t) => {
  const { app, page, errors, userData, dir, ready, answer } = await open(t);
  const F = require('../src/own-form.js');
  const LONG = 'A_name_of_eighty_characters_with_no_space_in_it_that_nothing_may_be_pushed_out_by'.slice(0, 80);
  // Four pictures, a text of several lines, and rows of each kind up to the top.
  const g = graph(), own = [], add = (node, input, type) => own.push({ at: [{ node, input }], type, label: (own.length + LONG).slice(0, 80) });
  for (let i = 0; i < 4; i++) { g['p' + i] = JSON.parse(JSON.stringify(g[2])); add('p' + i, 'image', 'picture'); }
  g.note = { class_type: 'Pack Note', inputs: { text: 'x' } };
  add('note', 'text', 'text');
  const kinds = [['feather', 'int', 'Pack Crop'], ['fill', 'choice', 'Pack Crop']];
  for (let i = 0; ; i++) {
    const [input, type] = kinds[i % 2], node = 'r' + i;
    if (!F.fits(own.map((c) => ({ ...c, multiline: c.type === 'text' })).concat({ type }))) break;
    g[node] = JSON.parse(JSON.stringify(g[2]));
    add(node, input, type);
  }
  const Guess = require('../../../main/guess.js');
  const made = Guess.finish(Guess.guess(g, NAME, { info: Pack.INFO }), { own: [] });
  fs.mkdirSync(path.join(userData, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'workflows', 'full.json'), JSON.stringify({ ...made, name: LONG, own }));
  await page.reload();
  await ready();
  await page.selectOption('#gen-workflow', LONG);
  await page.waitForFunction((n) => document.querySelectorAll('#gen-own .own-row, #gen-own .own-picture').length === n, own.length);
  const fit = await page.evaluate(() => {
    const p = document.getElementById('gen-own'), g2 = document.getElementById('gen-panel');
    return { over: [p.scrollHeight - p.clientHeight, p.scrollWidth - p.clientWidth, g2.scrollHeight - g2.clientHeight], page: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight], stage: document.getElementById('view-wrap').clientWidth };
  });
  assert.deepEqual([fit.over, fit.page], [[0, 0, 0], [0, 0]]);
  // Beside the settings, the picture after it (the mockup John chose), and its heading cut with dots inside the column.
  const place = await page.evaluate(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect(), name = document.getElementById('gen-own-name');
    return [Math.round(box('gen-own').left - box('gen-settings').right), box('stage').left >= box('gen-own').right, box('gen-own-name').right < box('gen-own').right, name.scrollWidth > name.clientWidth, getComputedStyle(name).textOverflow];
  });
  assert.deepEqual(place.slice(1), [true, true, true, 'ellipsis']);
  assert.ok(place[0] >= 0 && place[0] <= 2, 'right after the settings: ' + place[0]);
  assert.ok(fit.stage >= 640, 'the picture keeps its room: ' + fit.stage);
  // Create's prompt and the line with Generate fit in what is left (src/prompt-line.js), folded out and in.
  const line = () => page.evaluate(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect(), stage = box('stage');
    const inside = ['gen-prompt-fold', 'gen-count', 'gen-batch', 'gen-run', 'gen-prompt-pin', 'gen-prompt', 'gen-negative'].filter((id) => box(id).width).every((id) => box(id).left >= stage.left && box(id).right <= stage.right);
    return { inside, over: document.getElementById('gen-line').scrollWidth - document.getElementById('gen-line').clientWidth, prompt: box('gen-prompt').width, said: box('gen-prompt-fold').width };
  });
  const unfolded = await line();
  assert.ok(unfolded.inside && unfolded.over === 0 && unfolded.prompt >= 380, JSON.stringify(unfolded));
  await page.evaluate(() => { document.getElementById('gen-prompt').value = 'a long prompt of many words '.repeat(20); });
  await page.click('#gen-prompt-fold');
  const folded = await line();
  assert.ok(folded.inside && folded.over === 0 && folded.said >= 200, JSON.stringify(folded));

  // The same in Load workflow: too many to tick, and the line says so.
  const many = graph();
  for (let i = 0; i < 40; i++) many['v' + i] = { class_type: 'Pack Crop', inputs: { image: ['2', 0], feather: i, fill: 'grey' }, _meta: { title: 'Row ' + i } };
  many.join = { class_type: 'Pack Join', inputs: Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['image' + i, ['v' + i, 0]])) };
  many[9].inputs.pixels = ['join', 0];
  const file = path.join(dir, 'many.json');
  fs.writeFileSync(file, JSON.stringify(many));
  await answer(file);
  await page.click('#gen-workflow-load');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  const refused = await page.evaluate(() => {
    for (const i of document.querySelectorAll('#gen-load-own input')) {
      if (i.checked) continue;
      i.click();
      if (!i.checked) return document.getElementById('gen-load-status').textContent;
    }
    return 'all ticked';
  });
  assert.equal(refused, 'Create has no room for more of the workflow\'s controls: untick another first');
  assert.ok(app);
  assert.deepEqual(errors, []);
});

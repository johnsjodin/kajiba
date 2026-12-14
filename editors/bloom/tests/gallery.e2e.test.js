'use strict';
// Create's gallery (src/gallery.js) in the real app, with a stand-in ComfyUI (tests/helpers/fake-comfy.js, its models and LoRAs in
// folders made here) and a stand-in Civitai (tests/helpers/fake-civitai.js): the three tabs, the Family filter, a card's click in
// each, the LoRA list's Pictures for a row, and Find on Civitai. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { tinyPng } = require('../../../tests/helpers/tiny-png.js');
const FakeCivitai = require('../../../tests/helpers/fake-civitai.js');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const FAKE = path.join(__dirname, '..', '..', '..', 'tests', 'helpers', 'fake-comfy.js');
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// The stand-in's files: JANK2 a Krea 2 model with a preview, waiIllustrious an Illustrious checkpoint, Krea2_Turbo's file not there;
// Detailer a Krea 2 LoRA (weight 0.7, two trigger words, the oldest), WarmLight one with no info yet.
function folders(root, words = 'detailtrig, sharp') {
  const models = path.join(root, 'models'), loras = path.join(root, 'loras');
  fs.mkdirSync(models);
  fs.mkdirSync(loras);
  const put = (dir, name, data) => fs.writeFileSync(path.join(dir, name), data);
  put(models, 'JANK2_v1.0_INT8_CONVROT.safetensors', 'x');
  put(models, 'JANK2_v1.0_INT8_CONVROT.json', JSON.stringify({ civitai_lookup: { status: 'found', base_model: 'Krea 2', model_name: 'JANK 2', model_id: 7 } }));
  put(models, 'JANK2_v1.0_INT8_CONVROT.preview.png', tinyPng());
  put(models, 'waiIllustriousSDXL_v170.safetensors', 'x');
  put(models, 'waiIllustriousSDXL_v170.json', JSON.stringify({ civitai_lookup: { status: 'found', base_model: 'Illustrious', model_name: 'WAI' } }));
  put(loras, 'Detailer-KREA2.safetensors', 'x');
  put(loras, 'Detailer-KREA2.json', JSON.stringify({ 'sd version': 'krea', 'activation text': words, 'preferred weight': 0.7, civitai_lookup: { model_name: 'Detailer', base_model: 'Krea 2', model_id: 5 } }));
  put(loras, 'Detailer-KREA2.preview.png', tinyPng());
  put(loras, 'WarmLightSlider-KREA2_v1.safetensors', 'warm light bytes');
  fs.utimesSync(path.join(loras, 'Detailer-KREA2.safetensors'), new Date(2026, 0, 1), new Date(2026, 0, 1));
  return { models, loras };
}

async function open(t, root, civitai, motrix) {
  const { launch } = require('../../../tests/helpers/app.js');
  const { models, loras } = folders(root, t.words);
  // WarmLight's own words, for the test that needs a second LoRA with some (it has no info file in the others).
  if (t.warmWords) fs.writeFileSync(path.join(loras, 'WarmLightSlider-KREA2_v1.json'), JSON.stringify({ 'sd version': 'krea', 'activation text': t.warmWords }));
  const forge = path.join(root, 'forge');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' }));
  const port = await freePort();
  const { app, page, errors, userData } = await launch({
    settings: { projectsRoot: path.join(root, 'projects') }, forge, civitai, motrix,
    comfy: { script: FAKE, port, args: '--loras ' + loras + ' --models ' + models + (typeof t.asked === 'string' ? ' --log ' + t.asked : '') },
  });
  t.after(() => app.close());
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.click('#mode-gen');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('gen-file-model') && document.getElementById('gen-file-model').options.length > 1);
  return { app, page, errors, models, loras, userData };
}

const cards = (page) => page.$$eval('.gen-pic', (els) => els.map((e) => [e.dataset.name, e.classList.contains('other'), e.getAttribute('aria-selected')]));
const status = (page) => page.textContent('#gen-pics-status');
// What fn reads in the page once it has been drawn for what was done last (two frames).
const now = async (page, fn) => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.evaluate(fn);
};
// The pointer rests on a card until the detail shows it (it follows a card rested on, not one passed: UX review 2026-12-11-6, H1).
const point = async (page, name) => {
  await page.hover('.gen-pic[data-name="' + name + '"]');
  await page.waitForFunction((n) => !document.getElementById('gen-pics-detail').hidden && document.getElementById('gen-pics-file').textContent === n, name);
};
const tab = async (page, name) => {
  await page.click('#gen-pics-tab-' + name);
  await page.waitForFunction((n) => document.getElementById('gen-pics-tab-' + n).getAttribute('aria-selected') === 'true', name);
};

test('the gallery: Checkpoints, LoRAs and Workflows as cards, filtered by family, and a click chooses as in Forge', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { page, errors } = await open(t, root, 'off');
  assert.equal(await page.inputValue('#gen-workflow'), 'Krea 2 Turbo: text to image');

  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open && document.querySelectorAll('.gen-pic').length > 0);
  assert.equal(await page.textContent('#gen-pics-title'), 'Gallery');
  assert.equal(await page.getAttribute('#gen-pics-tab-models', 'aria-selected'), 'true', 'Checkpoints first');
  assert.equal(await page.inputValue('#gen-pics-family'), 'krea2', 'the workflow\'s family at first');
  // Krea 2's models, and the one with no info file (its family not known: never hidden); the Illustrious checkpoint is not.
  assert.deepEqual((await cards(page)).map((c) => c[0]), ['JANK2_v1.0_INT8_CONVROT.safetensors', 'Krea2_Turbo_convrot_int8mixed.safetensors']);
  assert.equal(await page.textContent('#gen-pics-count'), '2 of 3');
  await page.waitForFunction(() => (document.querySelector('.gen-pic[data-name^="JANK2"] img') || {}).src?.startsWith('data:image/png'));

  // A model of the workflow's family: chosen in Model.
  await page.click('.gen-pic[data-name^="JANK2"]');
  await page.waitForFunction(() => document.getElementById('gen-file-model').value === 'JANK2_v1.0_INT8_CONVROT.safetensors');
  assert.equal(await status(page), 'Chose JANK2_v1.0_INT8_CONVROT in Model');
  assert.equal(await page.getAttribute('.gen-pic[data-name^="JANK2"]', 'aria-selected'), 'true');
  assert.equal(await page.textContent('#gen-pics-name'), 'JANK 2');
  assert.equal(await page.isEnabled('#gen-pics-civitai'), true);

  // All families: the Illustrious one last, dimmed; its click chooses the Illustrious workflow, then the model in it.
  await page.selectOption('#gen-pics-family', 'all');
  const order = (await cards(page)).map((c) => c[0]);
  assert.equal(order.at(-1), 'waiIllustriousSDXL_v170.safetensors');
  assert.equal((await cards(page)).at(-1)[1], true);
  await page.click('.gen-pic[data-name^="waiIllustrious"]');
  await page.waitForFunction(() => document.getElementById('gen-workflow').value === 'Illustrious: text to image' && document.getElementById('gen-file-model').value === 'waiIllustriousSDXL_v170.safetensors');
  assert.equal(await status(page), 'Chose waiIllustriousSDXL_v170 in Model, with the workflow Illustrious: text to image');
  assert.deepEqual((await cards(page)).map((c) => c[0]), order, 'the cards stay where they were: the clicked one does not move under the pointer');
  assert.match(await page.textContent('#gen-pics-more'), /^Workflows that take it: Illustrious: text to image, SDXL: text to image$/);

  // Workflows: a click chooses it; the sort has nothing to sort by, and Find on Civitai keeps its place, unseen, so the row stays.
  const row = () => page.$eval('#gen-pics-family', (e) => Math.round(e.getBoundingClientRect().left));
  const left = await row();
  await tab(page, 'workflows');
  assert.equal(await page.isDisabled('#gen-pics-sort'), true);
  assert.equal(await page.$eval('#gen-pics-find', (b) => getComputedStyle(b).visibility), 'hidden');
  assert.equal(await row(), left, 'Family stays where it was');
  await page.click('.gen-pic[data-name="Krea 2 Turbo: text to image"]');
  await page.waitForFunction(() => document.getElementById('gen-workflow').value === 'Krea 2 Turbo: text to image');
  assert.equal(await status(page), 'Chose Krea 2 Turbo: text to image');
  assert.equal(await page.getAttribute('.gen-pic[data-name="Krea 2 Turbo: text to image"]', 'aria-selected'), 'true');

  // LoRAs: a click adds a row with its preferred weight, a second click takes it out; the words go in the prompt.
  await tab(page, 'loras');
  await page.selectOption('#gen-pics-family', 'krea2');
  await page.selectOption('#gen-pics-sort', 'newest');
  assert.deepEqual((await cards(page)).map((c) => c[0]), ['WarmLightSlider-KREA2_v1.safetensors', 'Detailer-KREA2.safetensors']);
  await page.click('.gen-pic[data-name="Detailer-KREA2.safetensors"]');
  assert.equal(await status(page), 'Added Detailer-KREA2 as a row');
  assert.equal(await page.textContent('#gen-loras li .gen-lora-name'), 'Detailer-KREA2');
  assert.equal(await page.inputValue('#gen-loras li input[inputmode="decimal"]'), '0.7');
  assert.deepEqual(await page.$$eval('#gen-pics-words button', (els) => els.map((e) => e.textContent)), ['detailtrig', 'sharp']);
  assert.equal(await page.getAttribute('#gen-pics-civitai', 'title'), 'Open https://civitai.com/models/5 in your browser');
  assert.deepEqual(await page.$eval('.gen-pic[data-name="WarmLightSlider-KREA2_v1.safetensors"]', (c) => [!!c.querySelector('img'), !!c.querySelector('.gen-pic-none .ic-image')]), [false, true], 'no preview: an icon in the frame, never an empty picture');
  // In the rows: the button gives its row the words chosen (the words themselves: the next test).
  assert.equal(await page.textContent('#gen-pics-words-add'), 'Use all words in its row');
  await page.selectOption('#gen-pics-sort', 'used');
  assert.equal(await page.$eval('.gen-pic', (e) => e.dataset.name), 'Detailer-KREA2.safetensors', 'Most used: the one picked first');
  await page.click('.gen-pic[data-name="Detailer-KREA2.safetensors"]');
  assert.equal(await status(page), 'Took Detailer-KREA2 out of the rows');
  assert.equal(await page.$$eval('#gen-loras li', (els) => els.length), 0);
  // Most used: a pick counts, but the cards stay where they are until what is shown changes (UX review 2026-12-11-5, M2).
  const used = (await cards(page)).map((c) => c[0]);
  for (let i = 0; i < 4; i++) await page.click('.gen-pic[data-name="WarmLightSlider-KREA2_v1.safetensors"]'); // in, out, in, out
  assert.deepEqual((await cards(page)).map((c) => c[0]), used);
  assert.equal(await page.$$eval('#gen-loras li', (els) => els.length), 0);
  await page.selectOption('#gen-pics-sort', 'used');
  assert.equal(await page.$eval('.gen-pic', (e) => e.dataset.name), 'WarmLightSlider-KREA2_v1.safetensors', 'sorted again when asked');
  // Most used is LoRAs' own: on Checkpoints the list says Name, and back on LoRAs it is Most used again (code review 2026-12-11).
  await tab(page, 'models');
  assert.equal(await page.inputValue('#gen-pics-sort'), 'name');
  await tab(page, 'loras');
  assert.equal(await page.inputValue('#gen-pics-sort'), 'used');

  // The keyboard: the cards are one tab stop, the arrows move, Enter takes a card and the focus stays on it (H1, M4).
  assert.deepEqual(await page.$$eval('.gen-pic', (els) => els.map((e) => e.tabIndex)), [0, -1]);
  await page.focus('.gen-pic[data-name="WarmLightSlider-KREA2_v1.safetensors"]');
  await page.keyboard.press('ArrowRight');
  const focused = () => page.evaluate(() => document.activeElement.dataset.name || document.activeElement.id || document.activeElement.tagName);
  assert.equal(await focused(), 'Detailer-KREA2.safetensors');
  await page.keyboard.press('Enter');
  assert.equal(await status(page), 'Added Detailer-KREA2 as a row');
  assert.equal(await focused(), 'Detailer-KREA2.safetensors', 'the focus stays on the card');
  await page.keyboard.press('Enter');
  assert.equal(await status(page), 'Took Detailer-KREA2 out of the rows');
  await page.keyboard.press('Home');
  assert.equal(await focused(), 'WarmLightSlider-KREA2_v1.safetensors');
  assert.deepEqual(await page.$$eval('.gen-pic', (els) => els.map((e) => e.tabIndex)), [0, -1], 'the one with the focus is the tab stop');
  await page.focus('#gen-pics-tab-loras');
  await page.keyboard.press('End');
  assert.equal(await focused(), 'gen-pics-tab-workflows');
  await page.keyboard.press('Home');
  assert.equal(await focused(), 'gen-pics-tab-models');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gen-pics').open);

  // The LoRA list's Pictures, for the row: a click puts it in that row, and the box closes.
  await page.click('#gen-lora-add');
  await page.click('#gen-lora-pictures');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  assert.equal(await page.isHidden('#gen-lora-menu'), true, 'the list gives way to the box');
  assert.equal(await page.getAttribute('#gen-pics-tab-loras', 'aria-selected'), 'true');
  assert.equal(await page.textContent('#gen-pics-title'), 'Gallery: a LoRA for the row');
  await page.click('.gen-pic[data-name="WarmLightSlider-KREA2_v1.safetensors"]');
  await page.waitForFunction(() => !document.getElementById('gen-pics').open);
  assert.deepEqual(await page.$$eval('#gen-loras li .gen-lora-name', (els) => els.map((e) => e.textContent)), ['WarmLightSlider-KREA2_v1']);
  assert.deepEqual(errors, []);
});

test('Find on Civitai looks the LoRAs shown up, writes what it found beside them, and says how it went', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-find-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sha = crypto.createHash('sha256').update('warm light bytes').digest('hex');
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'civitai', 'Eve_illustrious.by-hash.json'), 'utf8'));
  // WarmLight is Eve, an Illustrious LoRA, on Civitai; its picture on the stand-in.
  const civitai = await FakeCivitai.start({ versions: { [sha]: version } });
  version.images = [{ type: 'image', nsfwLevel: 1, url: civitai.origin + '/images/x/original=true/1.jpeg' }];
  t.after(civitai.close);
  const { page, errors, loras } = await open(t, root, civitai.base);
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'loras');
  await page.selectOption('#gen-pics-family', 'all');
  await page.selectOption('#gen-pics-sort', 'name');
  assert.deepEqual(await cards(page), [['Detailer-KREA2.safetensors', false, 'false'], ['WarmLightSlider-KREA2_v1.safetensors', false, 'false']]);
  assert.equal(await page.isEnabled('#gen-pics-find'), true);
  assert.match(await page.getAttribute('#gen-pics-find', 'title'), /look the 2 shown that were never looked up/);
  assert.equal(await page.textContent('#gen-pics-more'), '', 'Detailer has its page');
  await point(page, 'WarmLightSlider-KREA2_v1.safetensors');
  assert.equal(await page.textContent('#gen-pics-more'), 'Not looked up on Civitai yet');
  await page.click('#gen-pics-find');
  await page.waitForFunction(() => /found on Civitai/.test(document.getElementById('gen-pics-status').textContent), null, { timeout: 15000 });
  assert.equal(await status(page), '1 found on Civitai, 1 not on Civitai');
  const warm = JSON.parse(fs.readFileSync(path.join(loras, 'WarmLightSlider-KREA2_v1.json'), 'utf8'));
  assert.equal(warm.civitai_lookup.status, 'found');
  assert.equal(warm.civitai_lookup.sha256, sha);
  assert.equal(warm['sd version'], 'xl');
  const detailer = JSON.parse(fs.readFileSync(path.join(loras, 'Detailer-KREA2.json'), 'utf8'));
  assert.equal(detailer.civitai_lookup.status, 'not_found');
  assert.equal(detailer['activation text'], 'detailtrig, sharp', 'what was there stays');
  // The cards show what was found: WarmLight, of another family, among the dimmed with its preview; nothing is left to look up.
  await page.waitForFunction(() => document.querySelector('.gen-pic[data-name^="WarmLight"]').classList.contains('other'));
  assert.deepEqual((await cards(page)).map((c) => c.slice(0, 2)), [['Detailer-KREA2.safetensors', false], ['WarmLightSlider-KREA2_v1.safetensors', true]]);
  assert.ok(fs.existsSync(path.join(loras, 'WarmLightSlider-KREA2_v1.preview.png')));
  await page.waitForFunction(() => (document.querySelector('.gen-pic[data-name^="WarmLight"] img').src || '').startsWith('data:image/png'));
  assert.equal(await page.isDisabled('#gen-pics-find'), true);
  assert.equal(await page.getAttribute('#gen-pics-find', 'title'), 'Find on Civitai: every file shown has been looked up');
  assert.deepEqual(civitai.asked.filter((p) => p.includes('by-hash')).length, 2);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

// Stage 8b (John, 2026-12-11): Source On Civitai searches there with the same box; a card shows a safe picture when the version has
// one ("SFW-bilder först och NSFW om det inte fanns"), and its button downloads it, through Motrix when it runs; then it is under On
// this computer. A stand-in Civitai and a stand-in Motrix: never the real ones.
test('On Civitai: the search, a safe picture first, a download through Motrix, and the file under On this computer', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-civitai-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const FakeMotrix = require('../../../tests/helpers/fake-motrix.js');
  const bytes = crypto.randomBytes(64 * 1024), sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const o = { files: { 21: bytes }, byId: {}, models: {} };
  const civitai = await FakeCivitai.start(o);
  t.after(civitai.close);
  const at = civitai.origin;
  const image = (name, level) => ({ type: 'image', url: at + '/images/x/original=true/' + name + '.png', nsfwLevel: level });
  const cat2 = {
    id: 21, modelId: 9, name: 'v2', baseModel: 'Krea 2', trainedWords: ['cat ears'], downloadUrl: at + '/api/download/models/21',
    files: [{ name: 'CatEars-KREA2.safetensors', type: 'Model', primary: true, sizeKB: 64, hashes: { SHA256: sha }, downloadUrl: at + '/api/download/models/21' }],
    images: [image('mature', 8), image('safe', 1)],
  };
  const cat1 = { ...cat2, id: 20, name: 'v1', baseModel: 'Illustrious', files: [{ ...cat2.files[0], name: 'CatEars-IL.safetensors' }], images: [image('only-mature', 16)] };
  const pickle = { id: 30, name: 'v1', baseModel: 'Krea 2', files: [{ name: 'old.ckpt', type: 'Model', sizeKB: 1, hashes: {} }], images: [] };
  o.byId[21] = cat2;
  o.models[9] = { id: 9, name: 'Cat Ears', description: '<p>Ears.</p>', modelVersions: [cat2, cat1] };
  o.search = () => ({
    items: [
      { id: 9, name: 'Cat Ears', type: 'LORA', creator: { username: 'neko' }, stats: { downloadCount: 1234 }, modelVersions: [cat2, cat1] },
      { id: 10, name: 'Pickle', type: 'LORA', modelVersions: [pickle] },
    ],
    metadata: {},
  });
  const motrix = await FakeMotrix.start();
  t.after(motrix.close);
  const { page, errors, loras } = await open(t, root, civitai.base, motrix.address);
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'loras');
  await page.selectOption('#gen-pics-source', 'civitai');
  await page.waitForFunction(() => document.querySelectorAll('.gen-pic-cell').length === 2);
  assert.equal(await page.isDisabled('#gen-pics-tab-workflows'), false, 'workflows are on Civitai too (stage 8c)');
  // Every model, mature ones too, of the LoRA types, narrowed to the workflow's family by Civitai's own name for it.
  const asked = civitai.searches[civitai.searches.length - 1];
  assert.deepEqual([asked.getAll('types'), asked.get('nsfw'), asked.getAll('baseModels'), asked.get('sort')], [['LORA', 'LoCon', 'DoRA'], 'true', ['Krea 2'], 'Most Downloaded']);
  // The card shows the safe picture of the version for Krea 2, never the mature one beside it.
  await page.waitForFunction(() => (document.querySelector('.gen-pic[data-name="Cat Ears"] img') || {}).src);
  assert.ok(civitai.asked.includes('/images/x/width=450/safe.png'));
  assert.ok(!civitai.asked.some((p) => p.includes('mature')));
  // A version with only a mature picture shows that one.
  await page.selectOption('#gen-pics-version', '20');
  await page.waitForFunction(() => /only-mature/.test(document.querySelector('.gen-pic[data-name="Cat Ears"]').dataset.picture));
  await page.selectOption('#gen-pics-version', '21');
  assert.equal(await page.textContent('#gen-pics-more'), 'By neko. 1,234 downloads');
  assert.deepEqual(await page.$$eval('#gen-pics-words .gen-pics-word', (els) => els.map((e) => e.textContent)), ['cat ears']);
  // Pickle's file is no .safetensors: it cannot be downloaded.
  assert.equal(await page.isDisabled('.gen-pic-cell:has(.gen-pic[data-name="Pickle"]) .gen-pic-get'), true);
  // The search box searches Civitai after a pause in typing.
  const before = civitai.searches.length;
  await page.focus('#gen-pics-search');
  await page.keyboard.type('cat', { delay: 80 });
  while (civitai.searches.length === before) await new Promise((r) => setTimeout(r, 50));
  // An absence: a second search would come one pause (600 ms) after a letter, and the last letter is behind us; 1.5 s is room.
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(civitai.searches.length, before + 1, 'one search for the word, not one a letter');
  assert.equal(civitai.searches[before].get('query'), 'cat');
  // The card's button downloads it through Motrix, and it comes into ComfyUI's LoRA folder with its info.
  await page.click('.gen-pic-cell:has(.gen-pic[data-name="Cat Ears"]) .gen-pic-get');
  await page.waitForFunction(() => /^Downloaded Cat Ears v2/.test(document.getElementById('gen-pics-status').textContent), null, { timeout: 15000 });
  // One line on the status line; the folder in its hover text.
  assert.equal(await status(page), 'Downloaded Cat Ears v2: it is under On this computer now');
  assert.equal(await page.getAttribute('#gen-pics-status', 'title'), 'Downloaded Cat Ears v2: it is under On this computer now. In ' + loras);
  assert.ok(fs.readFileSync(path.join(loras, 'CatEars-KREA2.safetensors')).equals(bytes));
  assert.equal(JSON.parse(fs.readFileSync(path.join(loras, 'CatEars-KREA2.json'), 'utf8'))['activation text'], 'cat ears');
  assert.ok(motrix.calls.some((c) => c.method === 'aria2.addUri'));
  await page.waitForFunction(() => document.querySelector('.gen-pic-cell:has(.gen-pic[data-name="Cat Ears"]) .gen-pic-get').textContent === 'On this computer');
  // Its corner shows a tick, not an arrow that cannot be pressed.
  assert.deepEqual(await page.$eval('.gen-pic-cell:has(.gen-pic[data-name="Cat Ears"]) .gen-pic-get', (b) => [b.classList.contains('ic-check'), b.classList.contains('ic-arrow-line-down')]), [true, false]);
  // On this computer has it now, with its preview.
  await page.selectOption('#gen-pics-source', 'local');
  await page.selectOption('#gen-pics-family', 'all');
  await page.fill('#gen-pics-search', '');
  await page.waitForFunction(() => !!document.querySelector('.gen-pic[data-name="CatEars-KREA2.safetensors"] img'));
  await page.click('.gen-pic[data-name="CatEars-KREA2.safetensors"]');
  await page.waitForFunction(() => /^Added CatEars-KREA2 as a row/.test(document.getElementById('gen-pics-status').textContent));
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

// Stage 8c: a workflow on Civitai is loaded, not downloaded. Its file (a zip of two here, a .json for the other card) is read in
// memory and opened in Load workflow over the gallery; Save keeps the one shown, and nothing goes into a model folder.
test('On Civitai, Workflows: Load opens the file\'s workflows in Load workflow, one at a time, and Save chooses one', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-flows-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { makeZip } = require('../../../tests/helpers/make-zip.js');
  const krea = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8')).graph;
  const gone = JSON.parse(JSON.stringify(krea));
  Object.values(gone).find((n) => n.class_type === 'CLIPLoader').inputs.clip_name = 'gone_encoder.safetensors';
  // The first gives no picture (a video workflow's way): the box opens on the first that reads, and says why when it is picked.
  const video = Object.fromEntries(Object.entries(krea).filter(([, n]) => !['SaveImage', 'PreviewImage'].includes(n.class_type)));
  assert.equal(Object.keys(video).length, Object.keys(krea).length - 1);
  // The most a workflow from Civitai commonly has to say (UX review 2026-12-11-9, H1): files and nodes ComfyUI has not got.
  const worst = JSON.parse(JSON.stringify(gone));
  for (const n of Object.values(worst)) {
    if (n.class_type === 'UNETLoader') n.inputs.unet_name = 'gone_model_with_a_rather_long_name_v2.safetensors';
    if (n.class_type === 'VAELoader') n.inputs.vae_name = 'gone_vae_with_a_rather_long_name.safetensors';
  }
  for (let i = 0; i < 6; i++) worst['90' + i] = { class_type: 'SomePackNodeWithALongName' + i, inputs: {} };
  const zip = makeZip([{ name: 'pack/readme.txt', bytes: 'hi' }, { name: 'pack/Video only.json', bytes: JSON.stringify(video) },
    { name: 'pack/Krea plain.json', bytes: JSON.stringify(krea) }, { name: 'pack/Krea gone.json', bytes: JSON.stringify(gone) },
    { name: 'pack/Krea worst.json', bytes: JSON.stringify(worst) }]);
  const json = Buffer.from(JSON.stringify(krea));
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const o = { files: { 51: zip, 61: json }, byId: {} };
  const civitai = await FakeCivitai.start(o);
  t.after(civitai.close);
  const at = civitai.origin;
  const flow = (id, model, name, bytes) => ({
    id, modelId: model, name: 'v1', baseModel: 'Krea 2', downloadUrl: at + '/api/download/models/' + id, images: [],
    files: [{ name, type: name.endsWith('.zip') ? 'Archive' : 'Config', primary: true, sizeKB: bytes.length / 1024, hashes: { SHA256: sha(bytes) }, downloadUrl: at + '/api/download/models/' + id }],
  });
  o.byId[51] = flow(51, 50, 'krea-pack.zip', zip);
  o.byId[61] = flow(61, 60, 'Seed Hunter.json', json);
  o.search = () => ({ items: [{ id: 50, name: 'Krea pack', type: 'Workflows', modelVersions: [o.byId[51]] }, { id: 60, name: 'Seed Hunter', type: 'Workflows', modelVersions: [o.byId[61]] }], metadata: {} });
  const { app, page, errors, models, loras, userData } = await open(t, root, civitai.base);
  // How often the main process reads a workflow file (Convert.read): a file in ComfyUI's own form is a page of ComfyUI's each time.
  await app.evaluate((_, file) => {
    const Convert = process.mainModule.require(file);
    const read = Convert.read;
    globalThis.__reads = 0;
    Convert.read = (...a) => { globalThis.__reads++; return read(...a); };
  }, path.join(__dirname, '..', '..', '..', 'main', 'convert.js'));
  const reads = () => app.evaluate(() => globalThis.__reads);
  const inFolders = () => fs.readdirSync(models).concat(fs.readdirSync(loras)).sort();
  const before = inFolders();

  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'workflows');
  await page.selectOption('#gen-pics-source', 'civitai');
  await page.waitForFunction(() => document.querySelectorAll('.gen-pic-cell').length === 2);
  assert.deepEqual(civitai.searches[civitai.searches.length - 1].getAll('types'), ['Workflows']);
  assert.equal(await page.textContent('.gen-pic-cell:has(.gen-pic[data-name="Krea pack"]) .gen-pic-get'), 'Load');
  assert.equal(await page.textContent('#gen-pics-goes'), 'Opens in Load workflow, not in a folder');
  // On one line (UX review 2026-12-11-9, L1).
  assert.equal(await page.$eval('#gen-pics-goes', (e) => e.scrollWidth <= e.clientWidth), true);

  // The gallery closed while the file is on its way: nothing opens over Create. A second Load meanwhile says the first is read (L4).
  o.delay = 800;
  await page.click('.gen-pic-cell:has(.gen-pic[data-name="Seed Hunter"]) .gen-pic-get');
  await page.waitForFunction(() => document.querySelector('.gen-pic-cell:has(.gen-pic[data-name="Seed Hunter"]) .gen-pic-get').textContent === 'Loading');
  await page.click('.gen-pic-cell:has(.gen-pic[data-name="Krea pack"]) .gen-pic-get');
  assert.equal(await page.textContent('#gen-pics-status'), 'Reading Seed Hunter first');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gen-pics').open);
  while (!civitai.asked.includes('/files/61')) await new Promise((r) => setTimeout(r, 50));
  // An absence: the page has the answer some milliseconds after the stand-in sent it; a second is room for it to open the box.
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await page.evaluate(() => document.getElementById('gen-load').open), false);
  o.delay = 0;
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.querySelectorAll('.gen-pic-cell').length === 2);

  // A .json is one workflow, named as the card; Escape closes Load workflow and leaves the gallery open.
  await page.click('.gen-pic-cell:has(.gen-pic[data-name="Seed Hunter"]) .gen-pic-get');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.equal(await page.inputValue('#gen-load-name'), 'Seed Hunter');
  assert.equal(await page.isHidden('#gen-load-pick-box'), true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gen-load').open);
  assert.equal(await page.evaluate(() => document.getElementById('gen-pics').open), true);

  // A zip of two: Workflow lists them by their names in it, and each is its own draft, with what ComfyUI lacks.
  await page.click('.gen-pic-cell:has(.gen-pic[data-name="Krea pack"]) .gen-pic-get');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  assert.equal(await page.isVisible('#gen-load-pick-box'), true);
  assert.deepEqual(await page.$$eval('#gen-load-pick option', (os) => os.map((x) => x.textContent)), ['Video only', 'Krea plain', 'Krea gone', 'Krea worst']);
  assert.equal(await page.inputValue('#gen-load-pick'), '1');
  assert.equal(await page.inputValue('#gen-load-name'), 'Krea plain');
  assert.equal(await page.isHidden('#gen-load-missing'), true);
  const readBefore = (await reads()) - 2; // the box opened on the second: Video only, then Krea plain
  // Where the title and Workflow stand, which another pick does not move (UX review 2026-12-11-9, M2).
  const tops = () => page.evaluate(() => ['gen-load-title', 'gen-load-pick'].map((id) => document.getElementById(id).getBoundingClientRect().top));
  const still = await tops();
  // The box keeps Save and Cancel in the window (H1); the list of fields rolls inside it.
  const fits = () => page.evaluate(() => {
    const b = document.getElementById('gen-load'), save = document.getElementById('gen-load-save').getBoundingClientRect();
    return b.scrollHeight <= b.clientHeight && save.bottom <= innerHeight;
  });
  assert.equal(await fits(), true);
  await page.selectOption('#gen-load-pick', '0');
  await page.waitForFunction(() => !document.getElementById('gen-load-status').textContent.startsWith('Reading'));
  assert.equal(await page.textContent('#gen-load-status'), 'The workflow gives no picture: it has no Save Image or Preview Image node');
  assert.equal(await page.$eval('#gen-load-status', (e) => e.classList.contains('error')), true, 'said in red (L8)');
  assert.deepEqual([await page.inputValue('#gen-load-pick'), await page.inputValue('#gen-load-name')], ['1', 'Krea plain'], 'the one shown stays');
  // With the keyboard: the select keeps the focus, so the next arrow picks the next (M3).
  await page.focus('#gen-load-pick');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.getElementById('gen-load-name').value === 'Krea gone');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-load-pick');
  assert.equal(await page.textContent('#gen-load-missing'), 'ComfyUI has not got gone_encoder.safetensors (CLIPLoader). Bloom saves the workflow all the same; it runs once they are there');
  assert.deepEqual(await tops(), still);
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.getElementById('gen-load-name').value === 'Krea worst');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-load-pick');
  assert.deepEqual(await tops(), still);
  assert.equal(await fits(), true);
  // A name typed is kept when another is picked (L7).
  await page.fill('#gen-load-name', 'From Civitai: Krea');
  await page.selectOption('#gen-load-pick', '2');
  await page.waitForFunction(() => document.getElementById('gen-load-missing').textContent.includes('gone_encoder') && !document.getElementById('gen-load-missing').textContent.includes('gone_vae'));
  assert.equal(await page.inputValue('#gen-load-name'), 'From Civitai: Krea');
  // Six picks of four workflows, one that does not read among them: each was read once (optimizer 2026-12-11-flows, 1).
  assert.equal((await reads()) - readBefore, 4);
  // An answer that comes after the box closed does not open it again (M1): the pick asked for, the box closed in the same task.
  await page.evaluate(() => {
    const pick = document.getElementById('gen-load-pick');
    pick.value = '1';
    pick.dispatchEvent(new Event('change'));
    document.getElementById('gen-load').close();
  });
  // An absence: the answer is a round to the main process, a few milliseconds; a second is room for it to open the box.
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await page.evaluate(() => document.getElementById('gen-load').open), false);
  // Load again: the box opens on the file's first that reads.
  await page.click('.gen-pic-cell:has(.gen-pic[data-name="Krea pack"]) .gen-pic-get');
  await page.waitForFunction(() => document.getElementById('gen-load').open);
  await page.selectOption('#gen-load-pick', '2');
  await page.waitForFunction(() => document.getElementById('gen-load-name').value === 'Krea gone');
  await page.fill('#gen-load-name', 'From Civitai: Krea');
  await page.click('#gen-load-save');
  // Saved: the gallery closes, Create has it chosen, and its source is the version's page and its name in the zip.
  await page.waitForFunction(() => !document.getElementById('gen-load').open && !document.getElementById('gen-pics').open);
  assert.equal(await page.inputValue('#gen-workflow'), 'From Civitai: Krea');
  assert.match(await page.textContent('#status'), /^Saved From Civitai: Krea/);
  assert.deepEqual(fs.readdirSync(path.join(userData, 'workflows')), ['From Civitai- Krea.json']);
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'workflows', 'From Civitai- Krea.json'), 'utf8'));
  assert.equal(saved.source.loaded, 'https://civitai.com/models/50?modelVersionId=51 (Krea gone)');
  assert.deepEqual(inFolders(), before, 'nothing went into a model folder');
  assert.deepEqual(errors, []);
});

// The detail is a column that never scrolls or runs over (UX review 2026-12-11-8, H1: 40 trigger words and long names pushed Version,
// Civitai and Download out of it); a search left half typed for On this computer is not drawn there (M3); and a next page that fails
// is not asked again at once (code review 2026-12-11-civitai, 1: the last card stayed in sight, and it was asked again and again).
test('On Civitai: long text keeps the detail\'s controls in it, a half-typed search stays On Civitai, a failed next page waits', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-civitai-long-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const long = 'X'.repeat(80);
  const version = (id) => ({
    id, name: 'v' + id, baseModel: 'Krea 2', trainedWords: Array.from({ length: 40 }, (_, i) => 'trigger word number ' + i),
    files: [{ name: long + id + '.safetensors', type: 'Model', primary: true, sizeKB: 150000, hashes: { SHA256: 'a'.repeat(64) } }], images: [],
  });
  const hits = (from) => Array.from({ length: 30 }, (_, i) => ({
    id: from + i, name: i ? 'Model ' + (from + i) : long, type: 'LORA', creator: { username: long }, stats: { downloadCount: 123456 },
    modelVersions: [version(from + i)],
  }));
  const civitai = await FakeCivitai.start({ search: (q) => (q.get('cursor') ? null : { items: hits(100), metadata: { nextCursor: 'c2' } }) });
  t.after(civitai.close);
  const { page, errors } = await open(t, root, civitai.base);
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'loras');
  await page.selectOption('#gen-pics-source', 'civitai');
  await page.waitForFunction(() => document.querySelectorAll('.gen-pic-cell').length === 30);
  // The first card is the one with the long name, 40 words and a long file name: Version, Civitai and Download stand in the column,
  // and the column does not run over; the words scroll in their own box.
  const placed = await now(page, () => {
    const box = document.getElementById('gen-pics-detail').getBoundingClientRect();
    const inside = (id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return r.height > 0 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
    };
    const d = document.getElementById('gen-pics-detail'), words = document.getElementById('gen-pics-words');
    return {
      name: document.getElementById('gen-pics-name').title.length, controls: ['gen-pics-version', 'gen-pics-civitai', 'gen-pics-download'].map(inside),
      over: d.scrollHeight - d.clientHeight, words: words.querySelectorAll('.gen-pics-word').length, scrolls: words.scrollHeight > words.clientHeight,
    };
  });
  assert.deepEqual(placed, { name: 80, controls: [true, true, true], over: 0, words: 40, scrolls: true });
  // Download, Stop and On this computer are as wide, so Civitai beside it stays put.
  const width = (label) => page.evaluate((text) => {
    const b = document.getElementById('gen-pics-download'), was = b.textContent;
    b.textContent = text;
    const w = b.getBoundingClientRect().width;
    b.textContent = was;
    return w;
  }, label);
  const widths = [await width('Download'), await width('Stop'), await width('On this computer')];
  assert.ok(widths.every((w) => w === widths[0]), widths.join(', '));
  // The last card in sight asks for the next page; it fails, and it is not asked again at once (it is, after 15 s).
  await page.$eval('#gen-pics-grid', (g) => { g.scrollTop = g.scrollHeight; });
  const more = () => civitai.searches.filter((q) => q.get('cursor')).length;
  while (!more()) await new Promise((r) => setTimeout(r, 50));
  await page.waitForFunction(() => document.getElementById('gen-pics-status').classList.contains('error'));
  // An absence: the observer fired again at once before; 2 s is room for many such rounds.
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(more(), 1);
  assert.equal(await page.locator('.gen-pic-cell').count(), 30);
  // A search typed and left for On this computer before the pause ends: the grid is this computer's, with its Sort.
  await page.fill('#gen-pics-search', 'fil');
  await page.selectOption('#gen-pics-source', 'local');
  // An absence: the pause is 600 ms after the typing; 1.5 s is room for it and an answer.
  await new Promise((r) => setTimeout(r, 1500));
  const after = await now(page, () => ({
    civitai: document.querySelectorAll('.gen-pic-cell').length, sorts: [...document.getElementById('gen-pics-sort').options].map((o) => o.value),
    find: getComputedStyle(document.getElementById('gen-pics-find')).visibility, version: document.getElementById('gen-pics-version-row').hidden,
  }));
  assert.deepEqual(after, { civitai: 0, sorts: ['name', 'newest', 'used'], find: 'visible', version: true });
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

// John, 2026-12-11: a character LoRA has a word for each outfit; the words chosen go in with the LoRA, the others do not. The help's
// example, click by click: Detailer is the character here.
test('trigger words chosen in the gallery: the row adds only those when generating, and its row takes others later', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-words-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.words = 'eve, red dress, armour, swimsuit';
  t.warmWords = 'sharp';
  t.asked = path.join(root, 'asked.log'); // not t.log: that is the test context's own
  const { page, errors } = await open(t, root, 'off');
  await page.fill('#gen-prompt', 'a woman');
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'loras');
  await point(page, 'Detailer-KREA2.safetensors');
  const chips = () => page.$$eval('#gen-pics-words button', (els) => els.map((e) => e.textContent + (e.getAttribute('aria-pressed') === 'true' ? ' *' : '')));
  assert.deepEqual(await chips(), ['eve', 'red dress', 'armour', 'swimsuit']);
  assert.equal(await page.textContent('#gen-pics-words-add'), 'Add with all words');
  // As a hand goes from the card to its first word: in steps, over the card beside it. The detail stays Detailer's.
  const centre = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  const [fromX, fromY] = await centre('.gen-pic[data-name="Detailer-KREA2.safetensors"]'), [toX, toY] = await centre('#gen-pics-words button');
  await page.evaluate(() => { window.__passed = 0; document.querySelector('.gen-pic[data-name^="WarmLight"]').addEventListener('mouseenter', () => window.__passed++); });
  await page.mouse.move(fromX, fromY);
  await page.mouse.move(toX, toY, { steps: 25 });
  assert.ok(await page.evaluate(() => window.__passed) > 0, 'the way passes WarmLight\'s card');
  await new Promise((r) => setTimeout(r, 400)); // longer than the rest a card needs
  assert.equal(await page.textContent('#gen-pics-file'), 'Detailer-KREA2.safetensors');
  await page.click('#gen-pics-words button:has-text("eve")');
  await page.click('#gen-pics-words button:has-text("armour")');
  assert.deepEqual(await chips(), ['eve *', 'red dress', 'armour *', 'swimsuit']);
  assert.equal(await page.textContent('#gen-pics-words-add'), 'Add with 2 words');
  // The detail stays as it was: the focus on the word, the picture not asked again.
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'armour');
  await page.click('#gen-pics-words-add');
  assert.equal(await status(page), 'Added Detailer-KREA2 as a row, with 2 of its words');
  assert.equal(await page.textContent('#gen-pics-words-add'), 'Use 2 words in its row');
  assert.equal(await page.getAttribute('.gen-pic[data-name="Detailer-KREA2.safetensors"]', 'aria-selected'), 'true');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gen-pics').open);
  assert.equal(await page.textContent('#gen-loras li .gen-lora-words'), '2 words');
  // The mark is in the name's line (L2): nothing overflows, it is one line, the name keeps its room; the slider is measured against a
  // row without a mark at the end.
  const line = await page.$eval('#gen-loras li .gen-lora-top', (w) => {
    const mark = w.querySelector('.gen-lora-words').getBoundingClientRect(), r = w.getBoundingClientRect();
    return { over: w.scrollWidth - w.clientWidth, inside: mark.right <= r.right + 0.5, oneLine: mark.height < 20, name: w.querySelector('.gen-lora-name').getBoundingClientRect().width > 150 };
  });
  assert.deepEqual(line, { over: 0, inside: true, oneLine: true, name: true });
  const slider = () => page.$eval('#gen-loras li .gen-lora-weight input[type="range"]', (s) => s.getBoundingClientRect().width);
  const sliderWithMark = await slider();
  assert.equal(await page.getAttribute('#gen-loras li .gen-lora-name', 'aria-describedby'), await page.getAttribute('#gen-loras li .gen-lora-words', 'id'));
  assert.equal(await page.getAttribute('#gen-loras li .gen-lora-words', 'title'), 'Trigger words this row adds when generating, chosen in the gallery: eve, armour');
  assert.match(await page.getAttribute('#gen-loras li .gen-lora-name', 'title'), /Trigger words, added when generating: eve, armour\./);
  assert.equal(await page.inputValue('#gen-prompt'), 'a woman', 'the prompt itself is not changed');

  // The run: eve and armour at the end of the prompt, not the other outfits.
  await page.fill('#gen-seed', '5');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 1, null, { timeout: 15000 });
  const texts = () => fs.readFileSync(t.asked, 'utf8').split('\n').filter((l) => l.startsWith('GRAPH ')).map((l) => Object.values(JSON.parse(l.slice(6).split(' EXTRA ')[0])).filter((n) => n.class_type === 'CLIPTextEncode').map((n) => n.inputs.text));
  assert.deepEqual(texts().at(-1), ['a woman, eve, armour', '']);

  // Later: swimsuit in armour's place, given to the row; the gallery shows the row's choice when the LoRA is shown again.
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await point(page, 'Detailer-KREA2.safetensors');
  assert.deepEqual(await chips(), ['eve *', 'red dress', 'armour *', 'swimsuit']);
  await page.click('#gen-pics-words button:has-text("armour")');
  await page.click('#gen-pics-words button:has-text("swimsuit")');
  await page.click('#gen-pics-words-add');
  assert.equal(await status(page), 'The row with Detailer-KREA2 adds 2 of its words');
  // A word clicked but not given to the row: it stays while the box is open, also when the pointer passes another card, and the row
  // keeps its own choice.
  await page.click('#gen-pics-words button:has-text("red dress")');
  await point(page, 'WarmLightSlider-KREA2_v1.safetensors');
  await page.click('#gen-pics-words button:has-text("sharp")'); // chosen for a LoRA not in the rows, and not given
  await point(page, 'Detailer-KREA2.safetensors');
  assert.deepEqual(await chips(), ['eve *', 'red dress *', 'armour', 'swimsuit *'], 'while the box is open, what was clicked stays');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gen-pics').open);
  assert.equal(await page.getAttribute('#gen-loras li .gen-lora-words', 'title'), 'Trigger words this row adds when generating, chosen in the gallery: eve, swimsuit');
  await page.click('#gen-run');
  await page.waitForFunction(() => document.querySelectorAll('.gen-thumb').length === 2, null, { timeout: 15000 });
  assert.deepEqual(texts().at(-1), ['a woman, eve, swimsuit', '']);

  // All words again: none chosen, and the row's mark goes.
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  // One rule for every LoRA (L5): what was not given to a row is gone when the box closed.
  await point(page, 'WarmLightSlider-KREA2_v1.safetensors');
  assert.equal(await page.$$eval('#gen-pics-words button[aria-pressed="true"]', (els) => els.length), 0, 'WarmLight\'s word not kept');
  await point(page, 'Detailer-KREA2.safetensors');
  assert.deepEqual(await chips(), ['eve *', 'red dress', 'armour', 'swimsuit *'], 'opened again: the row\'s choice');
  await page.click('#gen-pics-words button:has-text("eve")');
  await page.click('#gen-pics-words button:has-text("swimsuit")');
  assert.equal(await page.textContent('#gen-pics-words-add'), 'Use all words in its row');
  await page.click('#gen-pics-words-add');
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#gen-loras li .gen-lora-words'), true);
  assert.equal(await slider(), sliderWithMark, 'the mark takes nothing from the slider');

  // Opened from a new row's Pictures (L3): the button puts the LoRA in that row, or says it is in another.
  await page.click('#gen-lora-add');
  await page.click('#gen-lora-pictures');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await point(page, 'Detailer-KREA2.safetensors');
  assert.deepEqual([await page.textContent('#gen-pics-words-add'), await page.isDisabled('#gen-pics-words-add')], ['In another row', true]);
  await point(page, 'WarmLightSlider-KREA2_v1.safetensors');
  assert.equal(await page.textContent('#gen-pics-words-add'), 'Put in the row with all words');
  await page.click('#gen-pics-words-add');
  await page.waitForFunction(() => !document.getElementById('gen-pics').open);
  assert.deepEqual(await page.$$eval('#gen-loras li .gen-lora-name', (els) => els.map((e) => e.textContent)), ['Detailer-KREA2', 'WarmLightSlider-KREA2_v1']);
  assert.deepEqual(errors, []);
});

test('Find on Civitai stops when Civitai asks to wait, asks no more, and says so as an error', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-rate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const civitai = await FakeCivitai.start({ status: 429, wait: 30 });
  t.after(civitai.close);
  const { page, errors } = await open(t, root, civitai.base);
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'loras');
  await page.selectOption('#gen-pics-family', 'all');
  // Stop is as wide as Find on Civitai: a second click lands on it (UX review 2026-12-11-5, M1). The button is Stop right after the
  // click, and the stand-in answers fast, so it is read in the same task.
  const [before, after, text] = await page.evaluate(() => {
    const b = document.getElementById('gen-pics-find'), w = () => Math.round(b.getBoundingClientRect().width);
    const was = w();
    b.click();
    return [was, w(), b.textContent];
  });
  assert.deepEqual([after, text], [before, 'Stop']);
  await page.waitForFunction(() => /Stopped/.test(document.getElementById('gen-pics-status').textContent), null, { timeout: 15000 });
  assert.equal(await status(page), '1 failed. Stopped: Civitai asks to wait 30 s');
  assert.equal(await page.$eval('#gen-pics-status', (s) => s.classList.contains('error')), true);
  assert.equal(civitai.asked.filter((p) => p.includes('by-hash')).length, 1, 'the second file is never asked for');
  assert.equal(await page.textContent('#gen-pics-find'), 'Find on Civitai');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

test('the detail beside the grid does not scroll with many trigger words, and another family is dimmed by colour', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-gallery-fit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.words = 'short, ' + 'w'.repeat(80) + ', ' + Array.from({ length: 30 }, (_, i) => 'word' + i).join(', ');
  const { page, errors } = await open(t, root, 'off');
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await tab(page, 'loras');
  await page.hover('.gen-pic[data-name="Detailer-KREA2.safetensors"]');
  await page.waitForFunction(() => document.querySelectorAll('#gen-pics-words button').length > 30);
  const fit = await page.evaluate(() => {
    const d = document.getElementById('gen-pics-detail').getBoundingClientRect();
    const inside = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.left >= d.left - 1 && r.right <= d.right + 1 && r.top >= d.top - 1 && r.bottom <= d.bottom + 1; };
    const el = document.getElementById('gen-pics-detail');
    return { wide: el.scrollWidth - el.clientWidth, high: el.scrollHeight - el.clientHeight, civitai: inside('gen-pics-civitai'), add: inside('gen-pics-words-add') };
  });
  assert.deepEqual(fit, { wide: 0, high: 0, civitai: true, add: true });
  // WarmLight made an Illustrious LoRA: another family, dimmed by colour, never by opacity on its text (it was 3.50:1).
  fs.writeFileSync(path.join(root, 'loras', 'WarmLightSlider-KREA2_v1.json'), JSON.stringify({ civitai_lookup: { base_model: 'Illustrious' } }));
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.BloomGenerate.reloadLoras());
  await page.click('#gen-gallery');
  await page.waitForFunction(() => document.getElementById('gen-pics').open);
  await page.selectOption('#gen-pics-family', 'all');
  await page.waitForSelector('.gen-pic.other');
  const dim = await page.$eval('.gen-pic.other .gen-pic-name', (el) => {
    let o = 1;
    for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  });
  assert.equal(dim, 1);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

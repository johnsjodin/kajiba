'use strict';
// Civitai's API key in File > Settings, Bloom (src/gallery.js, main/civitai-key.js; docs/first-run.md, 6), in the real app: Forge's
// LoRA Info key until one is typed, the typed one kept encrypted and never shown, Forget bringing Forge's back. Which key a download
// sends, and where, is tests/civitai-download.test.js's. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('../../../tests/helpers/app.js');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const placeholder = (page) => page.getAttribute('#civitai-key', 'placeholder');

test('Civitai API key: Forge\'s until one is typed, the typed one kept encrypted and never shown, Forget brings Forge\'s back', { skip }, async (t) => {
  const forge = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-forge-'));
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ lora_info_api_key: 'forgekey123' }));
  const { page, errors, close, userData } = await launch({ forge });
  t.after(async () => { await close(); fs.rmSync(forge, { recursive: true, force: true }); });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.keyboard.press('Control+,');
  await page.waitForSelector('#civitai-key', { state: 'visible' });
  await page.waitForFunction(() => document.getElementById('civitai-key').placeholder !== '');
  assert.equal(await placeholder(page), 'Forge\'s, from LoRA Info: type one to use your own');
  assert.equal(await page.isDisabled('#civitai-key-forget'), true, 'nothing of Kajiba\'s own to forget');

  // Escape drops what is half typed; nothing is kept.
  await page.fill('#civitai-key', 'half');
  await page.press('#civitai-key', 'Escape');
  const stored = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).civitaiKey;
  assert.equal(fs.existsSync(path.join(userData, 'settings.json')) ? stored() : undefined, undefined);

  // Not a key: said in the window's line and marked.
  await page.keyboard.press('Control+,');
  await page.waitForSelector('#civitai-key', { state: 'visible' });
  await page.fill('#civitai-key', 'two words');
  await page.press('#civitai-key', 'Enter');
  await page.waitForFunction(() => document.querySelector('.kajiba-settings .kajiba-dialog-status').textContent.startsWith('That is not an API key'));

  // A key: kept, the box empty, and settings.json without the key's text.
  await page.fill('#civitai-key', 'my0wnkey456');
  await page.press('#civitai-key', 'Enter');
  await page.waitForFunction(() => document.getElementById('civitai-key').placeholder.startsWith('Kept'));
  assert.equal(await page.inputValue('#civitai-key'), '');
  assert.match(stored(), /^(dpapi|plain):/);
  if (stored().startsWith('dpapi:')) assert.equal(stored().includes('my0wnkey456'), false, 'encrypted for this Windows user');
  assert.equal(await page.isDisabled('#civitai-key-forget'), false);
  assert.equal(await page.evaluate(() => document.body.innerHTML.includes('my0wnkey456')), false, 'never on the page');

  // Forget: Forge's again, and the focus back in the box.
  await page.click('#civitai-key-forget');
  await page.waitForFunction(() => document.getElementById('civitai-key').placeholder.startsWith('Forge'));
  assert.equal(stored(), undefined);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'civitai-key');
  assert.deepEqual(errors, []);
});

test('Civitai API key with no Forge: the box says none is needed to search', { skip }, async (t) => {
  const { page, close } = await launch();
  t.after(close);
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.keyboard.press('Control+Comma'); // asked when the window opens, where the box is
  await page.waitForFunction(() => document.getElementById('civitai-key').placeholder !== '');
  assert.equal(await placeholder(page), 'None: searching needs none, some downloads do');
});

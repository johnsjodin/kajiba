'use strict';
// The packed app (npm run package), when there is one: Kajiba.exe starts, knows
// it is packed, shows the start page and finds the FFmpeg that ships with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');

const EXE = path.join(__dirname, '..', 'out', 'Kajiba', 'Kajiba.exe');

test('the packed Kajiba.exe', { skip: !fs.existsSync(EXE) && 'not packed (npm run package)' }, async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-packed-'));
  // No FFmpeg on the PATH: it must use its own. KAJIBA_QUIET: out of sight, as every test app.
  const env = { ...process.env, KAJIBA_USER_DATA: userData, KAJIBA_QUIET: '1', PATH: '' };
  delete env.KAJIBA_FFMPEG;
  const app = await electron.launch({ executablePath: EXE, env });
  t.after(async () => { await app.close(); fs.rmSync(userData, { recursive: true, force: true }); });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  assert.equal(await app.evaluate(({ app: a }) => a.isPackaged), true);
  assert.equal(await page.title(), 'Kajiba');
  assert.equal(await page.evaluate(() => window.kajiba.media.available()), true, 'its own FFmpeg in resources/ffmpeg');
  await page.click('#open-cut');
  await page.waitForURL('**/editors/cut/index.html');
  assert.equal(await page.title(), 'Cut');
  const status = await page.evaluate(async () => (await fetch('kajiba://app/editors/cut/tests/help.test.js')).status);
  assert.equal(status, 404, 'no tests in the package, and none served');
});

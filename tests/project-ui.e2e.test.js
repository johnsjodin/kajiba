'use strict';
// shared/project-ui.js in the real app: the box that picks or makes a project,
// and the project kept in the page's address. Tried on the start page with the
// scripts loaded by the test, so it does not depend on any one editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs } = require('./helpers/app.js');

const load = (page) => page.evaluate(async () => {
  for (const src of ['../shared/session.js', '../shared/project-ui.js']) {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = fail;
      document.head.append(s);
    });
  }
});

test('the project box: first the folder, then pick or make a project', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-pui-'));
  const projects = path.join(work, 'projects');
  const { app, page, errors, close } = await launch();
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await load(page);

  await t.test('with no projects folder it asks for one, and then for the project', async () => {
    const chosen = page.evaluate(() => window.KajibaProject.choose({ title: 'Save to which project?' }));
    await page.waitForSelector('dialog.kajiba-dialog .kajiba-first-run');
    await answerDialogs(app, { paths: [projects] });
    await page.click('dialog.kajiba-dialog .kajiba-first-run button:nth-of-type(2)');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.fill('dialog.kajiba-dialog form input', 'Ada skrattar');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    assert.equal(await chosen, 'Ada skrattar');
    assert.ok(fs.statSync(path.join(projects, 'Ada skrattar')).isDirectory());
    assert.equal(await page.locator('dialog').count(), 0, 'the box is gone');
  });

  await t.test('a project in the list is picked with a click; Escape gives null', async () => {
    const picked = page.evaluate(() => window.KajibaProject.choose({ allowNew: false }));
    await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button');
    assert.equal(await page.locator('dialog.kajiba-dialog form').isHidden(), true, 'no new project when opening');
    await page.click('dialog.kajiba-dialog .kajiba-project-list button');
    assert.equal(await picked, 'Ada skrattar');
    const cancelled = page.evaluate(() => window.KajibaProject.choose({}));
    await page.waitForSelector('dialog.kajiba-dialog');
    await page.keyboard.press('Escape');
    assert.equal(await cancelled, null);
  });

  await t.test('a name in use is refused in the box, which stays open', async () => {
    const chosen = page.evaluate(() => window.KajibaProject.choose({}));
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.fill('dialog.kajiba-dialog form input', 'Ada skrattar');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await page.waitForFunction(() => /already a project/.test(document.querySelector('.kajiba-dialog-status').textContent));
    await page.click('dialog.kajiba-dialog .kajiba-dialog-buttons button');
    assert.equal(await chosen, null);
  });

  await t.test('the project lives in the address', async () => {
    assert.equal(await page.evaluate(() => window.KajibaProject.current()), null);
    await page.evaluate(() => window.KajibaProject.setCurrent('Ada skrattar'));
    assert.match(page.url(), /\?project=Ada(\+|%20)skrattar$/);
    assert.equal(await page.evaluate(() => window.KajibaProject.current()), 'Ada skrattar');
    await page.evaluate(() => window.KajibaProject.setCurrent(null));
    assert.equal(await page.evaluate(() => window.KajibaProject.current()), null);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

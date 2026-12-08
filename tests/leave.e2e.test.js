'use strict';
// Kajiba's own "Save changes before leaving?" box (shared/leave.js) in the real app: Save in a
// project saves and leaves, and closing the window asks in the page. An app of its own, since the
// last test closes its only window.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch } = require('./helpers/app.js');

test('leaving an editor with unsaved work', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-leave-'));
  const projects = path.join(work, 'projects');
  fs.mkdirSync(path.join(projects, 'Leave test'), { recursive: true });
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });

  const bloom = async (address) => {
    await page.goto(address);
    await page.waitForFunction(() => window.ImageEditor);
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 40;
      c.height = 30;
      c.getContext('2d').fillRect(0, 0, 20, 20);
      await window.ImageEditor.openUrl(c.toDataURL());
      document.getElementById('btn-layer-add').click();
    });
    assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), true);
  };
  const bloomWindow = () => app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => /editors\/bloom/.test(w.webContents.getURL()));
    return win ? win.id : null;
  });

  await t.test('Save in a project saves the project, then leaves', async () => {
    await bloom('kajiba://app/editors/bloom/index.html?project=' + encodeURIComponent('Leave test'));
    const asked = await app.evaluate(() => globalThis.__asked || 0);
    await page.click('#btn-home');
    await page.waitForSelector('#leave-box[open]');
    await page.click('#btn-leave-save');
    await page.waitForURL('**/launcher/index.html');
    const saved = path.join(projects, 'Leave test', 'image', 'project.json');
    assert.ok(fs.existsSync(saved), 'project.json is written');
    assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).layers.length, 2);
    assert.equal(await app.evaluate(() => globalThis.__asked || 0), asked, 'Windows\' box was never shown');
  });

  await t.test('closing the window asks in Kajiba\'s box; Cancel keeps it, Don\'t save closes it', async () => {
    await bloom('kajiba://app/editors/bloom/index.html');
    const asked = await app.evaluate(() => globalThis.__asked || 0);
    const id = await bloomWindow();
    const closeIt = () => app.evaluate(({ BrowserWindow }, winId) => BrowserWindow.fromId(winId).close(), id);
    await closeIt();
    await page.waitForSelector('#leave-box[open]');
    await page.click('#btn-leave-cancel');
    assert.equal(await page.isVisible('#leave-box'), false);
    assert.equal(await bloomWindow(), id, 'Cancel keeps the window');
    // The page has to be asked again on the next close, and the error check needs the page, so it runs here.
    assert.deepEqual(errors, []);
    await closeIt();
    await page.waitForSelector('#leave-box[open]');
    // A hidden window keeps the app on after its last one closes, so that what it counted can be read (CI, 2026-12-08: it had
    // quit first, and the count could not be read).
    await app.evaluate(({ BrowserWindow }) => { globalThis.__keep = new BrowserWindow({ show: false }); });
    const closed = page.waitForEvent('close');
    await page.click('#btn-leave-discard');
    await closed;
    assert.equal(await app.evaluate(() => globalThis.__asked || 0), asked, 'Windows\' box was never shown');
  });
});

'use strict';
// The menu bar in the real app (shared/menubar.js), in all three editors: Alt
// and a letter, the arrows, Escape, a command that closes its menu, Alt+H, and
// Bloom's Alt+wheel, which a menu bar must not take.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('./helpers/app.js');

const open = (page) => page.evaluate(() => [...document.querySelectorAll('#menus details.menu')].filter((d) => d.open).map((d) => d.id));
const focused = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);

test('the menu bar: Alt and a letter, arrows, Escape, commands', async (t) => {
  const { app, page, errors, close } = await launch();
  t.after(close);

  for (const [editor, firstFile, next] of [
    ['cut', 'btn-open', 'btn-help'],
    ['bloom', 'btn-file-open', 'menu-image'],
    ['wave', 'btn-open', 'menu-generate'],
  ]) {
    await t.test(editor, async () => {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForSelector('#menus');
      await page.locator('body').click({ position: { x: 5, y: 300 } });
      assert.deepEqual(await open(page), []);

      // Alt held underlines the letters; Alt alone opens nothing.
      await page.keyboard.down('Alt');
      assert.equal(await page.evaluate(() => document.body.classList.contains('kajiba-alt')), true, 'underlined while Alt is down');
      await page.keyboard.up('Alt');
      assert.equal(await page.evaluate(() => document.body.classList.contains('kajiba-alt')), false);
      assert.deepEqual(await open(page), [], 'Alt alone opens nothing');

      await page.keyboard.press('Alt+f');
      assert.deepEqual(await open(page), ['menu-file']);
      assert.equal(await focused(page), firstFile, 'the focus on the first command');
      await page.keyboard.press('ArrowDown');
      assert.notEqual(await focused(page), firstFile, 'Down goes to the next command');
      await page.keyboard.press('ArrowUp');
      assert.equal(await focused(page), firstFile);
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await open(page), ['menu-edit'], 'Right opens the next menu');
      // Its first command that can be used, or its heading when none can (nothing to undo yet).
      assert.equal(await page.evaluate(() => document.activeElement.closest('#menu-edit') !== null), true, 'the focus in Edit');
      await page.keyboard.press('Escape');
      assert.deepEqual(await open(page), [], 'Escape closes it');
      assert.equal(await page.evaluate(() => document.activeElement.closest('#menu-edit') !== null), true, 'the focus back on its heading');

      await page.keyboard.press('Alt+e');
      assert.deepEqual(await open(page), ['menu-edit']);
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate((id) => document.activeElement.closest('#' + id) !== null || document.activeElement.id === id, next), true, 'Right reaches ' + next);

      // From one open menu to another with the mouse: the pointer passes over
      // the heading (which opens it) and clicks it, and it stays open (UX review M2).
      await page.keyboard.press('Escape');
      await page.click('#menu-file > summary');
      await page.hover('#menu-edit > summary');
      await page.click('#menu-edit > summary');
      assert.deepEqual(await open(page), ['menu-edit'], 'Edit open after moving to it and clicking');
      assert.equal(await page.getAttribute('#menu-edit > summary', 'aria-label'), 'Edit', 'named by its word');

      // A command closes its menu.
      await page.keyboard.press('Escape');
      await page.click('#menu-file > summary');
      assert.deepEqual(await open(page), ['menu-file']);
      await page.click('#btn-open-project, #btn-project-open');
      await page.waitForSelector('dialog.kajiba-dialog');
      assert.deepEqual(await open(page), [], 'the menu closed when its command was clicked');
      await page.keyboard.press('Escape');
    });
  }

  await t.test('Alt+H opens the help', async () => {
    await page.goto('kajiba://app/editors/cut/index.html');
    await page.waitForSelector('#menus');
    const opened = app.waitForEvent('window');
    await page.keyboard.press('Alt+h');
    const help = await opened;
    await help.waitForLoadState('domcontentloaded');
    assert.equal(await help.title(), 'Cut: Help');
    await help.close();
  });

  await t.test('Bloom: Alt+wheel still changes the brush, and opens no menu', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.waitForFunction(() => window.ImageEditor);
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      await window.ImageEditor.openUrl(c.toDataURL());
    });
    const before = Number(await page.inputValue('#brush-size'));
    const box = await page.locator('#view').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down('Alt');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Alt');
    await page.waitForTimeout(100);
    assert.ok(Number(await page.inputValue('#brush-size')) > before, 'the brush grew');
    assert.deepEqual(await open(page), [], 'no menu opened');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#menus')), false, 'the focus did not go to the menu bar');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

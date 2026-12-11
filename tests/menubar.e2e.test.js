'use strict';
// The menu bar in the real app (shared/menubar.js), in all three editors: Alt
// and a letter, the arrows, Escape, a command that closes its menu, Alt+H, and
// Bloom's Alt+wheel, which a menu bar must not take.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sizePage, launch } = require('./helpers/app.js');

const open = (page) => page.evaluate(() => [...document.querySelectorAll('#menus details.menu')].filter((d) => d.open).map((d) => d.id));
const focused = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);

test('the menu bar: Alt and a letter, arrows, Escape, commands', async (t) => {
  const { app, page, errors, close } = await launch();
  t.after(close);

  // Where Escape leaves the focus: on the menu's heading, or (Wave, which takes "menuleave") where it was before the menu.
  for (const [editor, firstFile, next, escapeTo] of [
    ['cut', 'btn-open', 'menu-help', 'heading'],
    ['bloom', 'btn-file-open', 'menu-image', 'heading'],
    ['wave', 'btn-open', 'menu-generate', 'before'],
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
      // Waited for, not read at once: on GitHub's machine Wave's focus came after the read (run 48755578761).
      assert.equal(await page.waitForFunction(() => document.activeElement.closest('#menu-edit') !== null, null, { timeout: 5000 }).then(() => true, () => false), true, 'the focus in Edit');
      await page.keyboard.press('Escape');
      assert.deepEqual(await open(page), [], 'Escape closes it');
      if (escapeTo === 'heading') assert.equal(await page.evaluate(() => document.activeElement.closest('#menu-edit') !== null), true, 'the focus back on its heading');
      else assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'the focus back where it was: the page');

      // What happened to the focus from here, for when Right is red: twice on GitHub's runner, 2026-12-08, with Edit open and
      // the focus on the page, and never here.
      await page.evaluate(() => {
        const name = (el) => (!el ? 'none' : el === document.body ? 'BODY' : el.id || el.tagName + (el.parentElement && el.parentElement.id ? ' in ' + el.parentElement.id : ''));
        window.__trail = [];
        for (const type of ['focusin', 'focusout', 'toggle', 'keydown', 'keyup']) {
          document.addEventListener(type, (ev) => window.__trail.push([type, ev.key || ev.newState || '', name(ev.target), 'relatedTarget' in ev ? name(ev.relatedTarget) : ''].join(' ')), true);
        }
      });
      await page.keyboard.press('Alt+e');
      assert.deepEqual(await open(page), ['menu-edit']);
      await page.keyboard.press('ArrowRight');
      const reached = await page.evaluate((id) => document.activeElement.closest('#' + id) !== null || document.activeElement.id === id, next);
      const trail = await page.evaluate(() => [...window.__trail, 'has focus ' + document.hasFocus()]);
      assert.equal(reached, true, 'Right reaches ' + next + ': ' + JSON.stringify({ focus: await focused(page), open: await open(page), trail }));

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
      await page.waitForSelector('dialog.kajiba-dialog[open]'); // Bloom's Generate has boxes of its own, shut
      assert.deepEqual(await open(page), [], 'the menu closed when its command was clicked');
      await page.keyboard.press('Escape');
    });
  }

  await t.test('Alt+H opens the Help menu, and its first command the help', async () => {
    await page.goto('kajiba://app/editors/cut/index.html');
    await page.waitForSelector('#menus');
    await page.keyboard.press('Alt+h');
    assert.deepEqual(await open(page), ['menu-help']);
    assert.equal(await focused(page), 'btn-help', 'the focus on Help');
    const opened = app.waitForEvent('window');
    await page.keyboard.press('Enter');
    const help = await opened;
    assert.deepEqual(await open(page), [], 'the menu closed');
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

  // John, 2026-11-23: a menu's list opens right under the menu bar, not in the work area.
  await t.test('every menu opens right under its heading, inside the window, on top', async () => {
    await sizePage(app, page);
    for (const what of ['cut', 'bloom', 'wave', 'wave F3']) { // Compose has menus of its own
      const [editor, mode] = what.split(' ');
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForSelector('#menus');
      if (mode) {
        await page.keyboard.press(mode);
        await page.waitForSelector('#menu-song');
      }
      const menus = await page.evaluate(() => [...document.querySelectorAll('#menus details.menu:not([hidden])')].map((d) => {
        document.querySelectorAll('#menus details.menu').forEach((x) => { x.open = x === d; });
        const heading = d.querySelector('summary').getBoundingClientRect();
        const panel = d.querySelector('.menu-panel');
        const box = panel.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 20);
        d.open = false;
        return { id: d.id, gap: box.top - heading.bottom, left: box.left - heading.left,
          inside: box.right <= innerWidth && box.bottom <= innerHeight, onTop: panel.contains(hit) };
      }));
      assert.ok(menus.length >= 2, editor + ' has its menus');
      for (const m of menus) {
        assert.ok(m.gap >= 0 && m.gap <= 8, `${editor} ${m.id}: ${m.gap} px under its heading`);
        assert.equal(m.left, 0, `${editor} ${m.id}: lined up with its heading`);
        assert.ok(m.inside, `${editor} ${m.id}: inside the window`);
        assert.ok(m.onTop, `${editor} ${m.id}: nothing covers it`);
      }
    }
  });

  // John, 2026-11-23: switching menus and then closing took two clicks, and a
  // click outside should close a menu.
  await t.test('one click closes a menu that pointing opened; a click outside closes one', async () => {
    for (const editor of ['cut', 'bloom', 'wave']) {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForSelector('#menus');
      await page.click('#menu-file > summary');
      await page.hover('#menu-edit > summary');
      assert.deepEqual(await open(page), ['menu-edit'], editor + ': pointing opened Edit');
      await page.waitForTimeout(700); // longer than one movement
      await page.click('#menu-edit > summary');
      assert.deepEqual(await open(page), [], editor + ': one click closed it');

      await page.click('#menu-file > summary');
      await page.mouse.click(850, 500); // the work area
      assert.deepEqual(await open(page), [], editor + ': a click outside closed it');
    }
  });

  await t.test('Bloom: the Crop menu stays for a click on the picture; another menu closes, and the click paints nothing', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.waitForFunction(() => window.ImageEditor);
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      await window.ImageEditor.openUrl(c.toDataURL());
    });
    const box = await page.locator('#view').boundingBox();
    const middle = [box.x + box.width / 2, box.y + box.height / 2];
    await page.click('#menu-crop > summary');
    await page.mouse.click(...middle);
    assert.deepEqual(await open(page), ['menu-crop'], 'Crop stays open');

    // With the brush, a click on the picture is a dab, one more undo step.
    await page.keyboard.press('Escape');
    await page.keyboard.press('b');
    const steps = () => page.textContent('#ro-undo');
    const before = await steps();
    await page.mouse.click(...middle);
    await page.waitForFunction((b) => document.getElementById('ro-undo').textContent !== b, before);
    const painted = await steps();
    assert.notEqual(painted, before, 'a click with the brush paints (the measure works)');

    await page.click('#menu-file > summary');
    await page.mouse.click(...middle);
    assert.deepEqual(await open(page), [], 'File closed');
    await page.waitForTimeout(200);
    assert.equal(await steps(), painted, 'the click that closed it painted nothing');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

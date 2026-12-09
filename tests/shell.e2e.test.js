'use strict';
// The real app under Playwright: the start page, the way into each editor and
// back, the help windows, what the window refuses, and the question before
// unsaved work is left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, answerLeave, sizePage } = require('./helpers/app.js');

const EDITORS = [['cut', 'Cut'], ['bloom', 'Bloom'], ['wave', 'Wave']];

test('Kajiba: the start page, the editors and back, help, guards', async (t) => {
  const { app, page, errors, close } = await launch();
  t.after(close);

  await t.test('the start page shows the three editors', async () => {
    assert.equal(await page.title(), 'Kajiba');
    assert.deepEqual(await page.locator('.editor .name').allTextContents(), ['Cut', 'Bloom', 'Wave']);
    for (const title of await page.locator('.editor').evaluateAll((els) => els.map((el) => el.title))) assert.ok(title.length > 20);
    assert.equal(await page.evaluate(() => location.href), 'kajiba://app/launcher/index.html');
  });

  await t.test('each editor opens, and the Kajiba link leads back', async () => {
    for (const [id, name] of EDITORS) {
      await page.click('#open-' + id);
      await page.waitForURL('**/editors/' + id + '/index.html');
      assert.equal(await page.title(), name);
      assert.equal(await page.locator('header h1').textContent(), name);
      await page.click('#btn-home');
      await page.waitForURL('**/launcher/index.html');
    }
  });

  await t.test('1, 2 and 3 on the start page open the editors', async () => {
    for (const [i, [id]] of EDITORS.entries()) {
      await page.keyboard.press(String(i + 1));
      await page.waitForURL('**/editors/' + id + '/index.html');
      await page.goBack();
      await page.waitForURL('**/launcher/index.html');
    }
  });

  await t.test('F1 opens the help in a window of its own', async () => {
    await page.click('#open-cut');
    await page.waitForURL('**/editors/cut/index.html');
    const opened = app.waitForEvent('window');
    await page.keyboard.press('F1');
    const help = await opened;
    await help.waitForLoadState('domcontentloaded');
    assert.equal(await help.title(), 'Cut: Help');
    await help.close();
  });

  // UX review 2026-12-06-5, M3: Chromium keeps one zoom for each origin, and the help on the app's was drawn as much smaller as the
  // main window's page (main/fit.js), though its window is as large. It has an origin of its own, and its window fits the screen (L4).
  await t.test('a help window is drawn at its own zoom, whatever the main window\'s, and fits the screen', async () => {
    const drawn = await sizePage(app, page, 1280, 650);
    assert.ok(drawn.zoom < 1, 'the page is drawn smaller: ' + drawn.zoom);
    const opened = app.waitForEvent('window');
    await page.keyboard.press('F1');
    const help = await opened;
    await help.waitForLoadState('load');
    const helpWindow = () => app.evaluate(({ BrowserWindow, screen }, href) => {
      const win = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL() === href);
      return { inside: win.getContentBounds(), outside: win.getBounds(), zoom: win.webContents.getZoomFactor(), area: screen.getDisplayMatching(win.getBounds()).workArea };
    }, help.url());
    const cssWidth = () => help.evaluate(() => window.innerWidth);
    const first = await helpWindow();
    assert.equal(first.zoom, 1);
    assert.ok(Math.abs(await cssWidth() - first.inside.width) <= 1, (await cssWidth()) + ' css px in ' + first.inside.width);
    assert.ok(first.outside.width <= first.area.width * 0.9 && first.outside.height <= first.area.height * 0.9, JSON.stringify(first));
    assert.equal(await help.evaluate(() => location.origin), 'kajiba://help');
    assert.equal(await help.evaluate(() => typeof window.kajiba), 'undefined', 'no bridge to the main process');
    // The main window keeps its zoom, and a change of it is not the help's.
    assert.equal(await page.evaluate(() => window.innerWidth), drawn.width);
    await sizePage(app, page, 1366, 698);
    assert.equal((await helpWindow()).zoom, 1);
    assert.ok(Math.abs(await cssWidth() - first.inside.width) <= 1);
    await help.close();
    await sizePage(app, page);
  });

  // UX review 2026-12-06-5, L3: Cut's tree of files made the page scroll sideways in a narrow help window, in two columns and in
  // one (below 760 px, where 1fr made the column as wide as the tree). Help may scroll down.
  await t.test('a help page in a narrow window scrolls only downwards', async () => {
    for (const [id] of EDITORS) {
      await page.goto('kajiba://app/editors/' + id + '/index.html');
      const opened = app.waitForEvent('window');
      await page.keyboard.press('F1');
      const help = await opened;
      try {
        await help.waitForLoadState('load');
        for (const width of [800, 600]) {
          await app.evaluate(({ BrowserWindow }, [href, w]) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL() === href).setSize(w, 500), [help.url(), width]);
          await help.waitForFunction((w) => window.innerWidth <= w, width);
          assert.deepEqual(await help.evaluate(() => {
            const root = document.documentElement;
            return [root.scrollWidth <= root.clientWidth, [...document.querySelectorAll('pre')].every((pre) => getComputedStyle(pre).overflowX === 'auto')];
          }), [true, true], id + ' ' + width);
        }
      } finally {
        await help.close();
      }
    }
    await page.goto('kajiba://app/editors/cut/index.html');
  });

  // Before, the link did nothing: a help window does not go on to another page.
  await t.test('a link in one help page to another editor\'s opens that one\'s help window, and leaves the first', async () => {
    const opened = app.waitForEvent('window');
    await page.keyboard.press('F1');
    const cut = await opened;
    try {
      await cut.waitForLoadState('load');
      const next = app.waitForEvent('window');
      await cut.evaluate(() => setTimeout(() => document.querySelector('a[href="../wave/help.html"]').click()));
      const wave = await next;
      await wave.waitForLoadState('load');
      // Read from the windows: Playwright loses the first page's title after the navigation the app stopped.
      const shown = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((one) => [one.webContents.getURL(), one.getTitle()]).sort());
      await wave.close();
      assert.deepEqual(shown, [['kajiba://app/editors/cut/index.html', 'Cut'], ['kajiba://help/editors/cut/help.html', 'Cut: Help'], ['kajiba://help/editors/wave/help.html', 'Wave: Help']]);
    } finally {
      await cut.close();
    }
  });

  await t.test('each editor has one help window: F1 and Help again open no other, and Close help closes it', async () => {
    // UX review 2026-11-22: F1, F1, Help gave three windows, and the help's link back made a second editor.
    const windows = () => app.windows().filter((w) => !w.isClosed()).length;
    for (const [id, name] of EDITORS) {
      await page.goto('kajiba://app/editors/' + id + '/index.html');
      const before = windows();
      const opened = app.waitForEvent('window');
      await page.keyboard.press('F1');
      const help = await opened;
      await help.waitForLoadState('domcontentloaded');
      assert.equal(await help.title(), name + ': Help');
      await page.keyboard.press('F1');
      await page.evaluate(() => document.getElementById('btn-help').click());
      await page.waitForTimeout(300);
      assert.equal(windows(), before + 1, name + ': one help window');
      // The help window cannot be made into an editor, not even by going there.
      await help.evaluate(() => setTimeout(() => { location.href = 'index.html'; }));
      await help.waitForTimeout(300);
      assert.deepEqual(await help.evaluate(() => [location.href, document.title, !!document.getElementById('help-close')]),
        ['kajiba://help/editors/' + id + '/help.html', name + ': Help', true], name + ': still the help');
      assert.equal(await help.textContent('#help-close'), 'Close help');
      const closed = help.waitForEvent('close');
      await help.evaluate(() => setTimeout(() => document.getElementById('help-close').click()));
      await closed;
      assert.equal(windows(), before);
    }
    await page.goto('kajiba://app/editors/cut/index.html'); // where the next test starts
  });

  await t.test('leaving unsaved work asks first', async () => {
    await page.click('#btn-home');
    await page.waitForURL('**/launcher/index.html');
    await page.click('#open-bloom');
    await page.waitForURL('**/editors/bloom/index.html');
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 40;
      c.height = 30;
      c.getContext('2d').fillRect(0, 0, 20, 20);
      await window.ImageEditor.openUrl(c.toDataURL());
    });
    await page.click('#btn-layer-add');
    assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), true);
    // Kajiba's own box, not Windows' (shared/leave.js; John, 2026-11-23): Save is the default,
    // Cancel (and Escape) keeps the page, Don't save leaves.
    const asked = await app.evaluate(() => globalThis.__asked || 0);
    await page.click('#btn-home');
    await page.waitForSelector('#leave-box[open]');
    const box = await page.evaluate(() => ({
      title: document.querySelector('#leave-box h2').textContent,
      text: document.querySelector('#leave-box p').textContent,
      buttons: [...document.querySelectorAll('#leave-box button')].map((b) => b.textContent),
      focus: document.activeElement.id,
    }));
    assert.deepEqual(box, {
      title: 'Save changes before leaving?', text: "Your changes will be lost if you don't save them.",
      buttons: ['Save', "Don't save", 'Cancel'], focus: 'btn-leave-save',
    });
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#leave-box'), false);
    assert.match(page.url(), /editors\/bloom\/index\.html$/, 'Escape keeps the page');
    await page.click('#btn-home');
    await page.waitForSelector('#leave-box[open]');
    await page.click('#btn-leave-discard');
    await page.waitForURL('**/launcher/index.html');
    assert.equal(await app.evaluate(() => globalThis.__asked || 0), asked, 'Windows\' box was never shown');
  });

  // Last: Playwright goes on waiting for the page change the app refuses here.
  await t.test('the window stays inside the app', async () => {
    await app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openExternal = async (url) => { globalThis.__opened.push(url); }; });
    await page.evaluate(() => { location.href = 'https://example.com/'; });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => location.href), 'kajiba://app/launcher/index.html');
    assert.deepEqual(await app.evaluate(() => globalThis.__opened), ['https://example.com/']);
    // A window of another session (as convert.js's, which shows ComfyUI's page) sends nothing to the browser (codecheck 2026-12-09).
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = new BrowserWindow({ show: false, webPreferences: { partition: 'kajiba-test-other', sandbox: true } });
      await win.loadURL('data:text/html,<p>other</p>');
      await win.webContents.executeJavaScript("location.href = 'https://example.org/'; window.open('https://example.net/'); 1");
      await new Promise((r) => setTimeout(r, 300));
      win.destroy();
    });
    assert.deepEqual(await app.evaluate(() => globalThis.__opened), ['https://example.com/'], 'nothing opened from the other session');
    const status = await page.evaluate(async () => (await fetch('kajiba://app/main/main.js')).status);
    assert.equal(status, 404);
    // The refused fetch above is reported by the page as an error; it is the one this test asked for.
    const asked = errors.findIndex((e) => /status of 404/.test(e));
    if (asked >= 0) errors.splice(asked, 1);
    assert.equal(await page.evaluate(() => typeof require + ' ' + typeof process), 'undefined undefined');
    // The pages run no inline script, no eval and nothing from the net.
    const csp = await page.evaluate(async () => (await fetch('kajiba://app/launcher/index.html')).headers.get('content-security-policy'));
    assert.match(csp, /script-src 'self'/);
    // (Playwright's evaluate runs outside the page's policy, so it tries an inline script the page itself adds.)
    const ran = await page.evaluate(async () => {
      const s = document.createElement('script');
      s.textContent = 'window.__inlineRan = true';
      document.head.append(s);
      await new Promise((r) => setTimeout(r, 50));
      return window.__inlineRan === true;
    });
    assert.equal(ran, false, 'an inline script does not run');
    // The browser grants a page the clipboard and nothing else.
    const states = await page.evaluate(async () => Promise.all(['camera', 'microphone', 'geolocation', 'notifications']
      .map((name) => navigator.permissions.query({ name }).then((p) => p.state, () => 'refused'))));
    assert.ok(states.every((state) => state !== 'granted'), String(states));
    // eval refused is reported by the page as a CSP error; that is the one this test asked for.
    for (let i = errors.length - 1; i >= 0; i--) if (/unsafe-eval|Content Security Policy/.test(errors[i])) errors.splice(i, 1);
  });

  // A test app's window is off the screen (KAJIBA_QUIET), and its size sets the page's zoom (main/fit.js): a page that could
  // move it would bring it onto John's screen. Asked to move a little, off the screen still, it came to 0, 0 there (2026-12-06), so
  // the test's own listener, after the app's, always stops the move and only reads whether the app had stopped it already.
  await t.test('a page cannot move or size its own window', async () => {
    await app.evaluate(({ BrowserWindow }) => {
      globalThis.__moves = [];
      BrowserWindow.getAllWindows()[0].webContents.on('content-bounds-updated', (ev) => { globalThis.__moves.push(ev.defaultPrevented); ev.preventDefault(); });
    });
    const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    const before = await bounds();
    await page.evaluate(({ x, y, width, height }) => { window.moveTo(x + 37, y + 11); window.resizeTo(width - 101, height - 53); }, before);
    await page.waitForTimeout(300);
    const moves = await app.evaluate(() => globalThis.__moves);
    assert.ok(moves.length > 0, 'the page asked');
    assert.ok(moves.every(Boolean), 'and the app said no each time: ' + moves);
    assert.deepEqual(await bounds(), before);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

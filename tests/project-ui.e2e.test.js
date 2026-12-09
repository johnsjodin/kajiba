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
    assert.match(await page.evaluate(() => document.activeElement.textContent), /^Use /, 'the focus is on the default answer');
    await answerDialogs(app, { paths: [projects] });
    await page.click('dialog.kajiba-dialog .kajiba-first-run button:nth-of-type(2)');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.fill('dialog.kajiba-dialog form input', 'Ada skrattar');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    assert.equal(await chosen, 'Ada skrattar');
    assert.ok(fs.statSync(path.join(projects, 'Ada skrattar')).isDirectory());
    assert.equal(await page.locator('dialog.kajiba-dialog').count(), 0, 'the box is gone'); // the start page has a dialog of its own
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

  await t.test('the box is named by its heading, its field and list have labels, and the open project is marked', async () => {
    await page.evaluate(() => window.KajibaProject.setCurrent('Ada skrattar'));
    const chosen = page.evaluate(() => window.KajibaProject.choose({ title: 'Save to which project?' }));
    await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button');
    const seen = await page.evaluate(() => {
      const box = document.getElementById('kajiba-projects-label').closest('dialog'); // the project box, not another on the page
      const list = box.querySelector('.kajiba-project-list');
      const input = box.querySelector('form input');
      return {
        name: document.getElementById(box.getAttribute('aria-labelledby')).textContent,
        list: document.getElementById(list.getAttribute('aria-labelledby')).textContent,
        field: input.labels[0].textContent,
        first: [list.querySelector('button').textContent, list.querySelector('button').getAttribute('aria-current')],
      };
    });
    assert.deepEqual(seen, { name: 'Save to which project?', list: 'Projects', field: 'New project', first: ['Ada skrattar', 'true'] });
    await page.keyboard.press('Escape');
    assert.equal(await chosen, null);
    await page.evaluate(() => window.KajibaProject.setCurrent(null));
  });

  // UX review 2026-11-23, M5: a name of 80 letters made the list scroll sideways and hid "(open now)".
  await t.test('a long project name is cut short in the list, which does not scroll, and the open mark stays in view', async () => {
    // In an editor: the box's looks are shared/kajiba.css's, which the start page does not load.
    const long = 'wan2_1-i2v-480p_' + 'a'.repeat(30) + '-portrait_smile_' + 'b'.repeat(20) + '_00042';
    fs.mkdirSync(path.join(projects, long));
    try {
      await page.goto('kajiba://app/editors/cut/index.html?project=' + encodeURIComponent(long));
      await page.waitForFunction(() => window.KajibaProject);
      const chosen = page.evaluate(() => window.KajibaProject.choose({}));
      await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button[aria-current="true"]');
      const seen = await page.evaluate(() => {
        const list = document.querySelector('dialog.kajiba-dialog .kajiba-project-list');
        const open = list.querySelector('button[aria-current="true"]');
        const name = open.querySelector('.kajiba-project-name');
        return {
          listScrolls: list.scrollWidth > list.clientWidth,
          buttonOverflows: open.scrollWidth > open.clientWidth,
          nameCut: name.scrollWidth > name.clientWidth,
          mark: getComputedStyle(open, '::after').content,
          title: open.title.endsWith(name.textContent),
        };
      });
      assert.deepEqual(seen, { listScrolls: false, buttonOverflows: false, nameCut: true, mark: '"(open now)"', title: true });
      await page.keyboard.press('Escape');
      assert.equal(await chosen, null);
    } finally {
      fs.rmdirSync(path.join(projects, long));
      await page.goto('kajiba://app/launcher/index.html');
      await load(page);
    }
  });

  await t.test('the focus goes back where it was when a box closes, also to a button held disabled meanwhile', async () => {
    await page.evaluate(() => {
      const b = document.createElement('button');
      b.id = 'opener';
      b.textContent = 'Opener';
      document.body.append(b);
      b.focus();
      window.picked = window.KajibaProject.choose({});
    });
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.picked), null);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'opener', 'after Escape');
    // The editor disables its button while the box is open and the save runs; the focus waits for it.
    await page.evaluate(() => {
      document.getElementById('opener').focus();
      window.answered = window.KajibaProject.askReplace({ title: 'Replace?', text: 'Sure?' });
      document.getElementById('opener').disabled = true;
    });
    await page.waitForSelector('#replace-box');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.answered), false);
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'not yet: the button is disabled');
    await page.evaluate(() => { document.getElementById('opener').disabled = false; });
    await page.waitForFunction(() => document.activeElement.id === 'opener');
    await page.evaluate(() => document.getElementById('opener').remove());
  });

  await t.test('in the replace box, Cancel has the focus and Replace does not stand out', async () => {
    const answered = page.evaluate(() => window.KajibaProject.askReplace({ title: 'Replace the Cut sequence in Ada?', text: 'It goes.' }));
    await page.waitForSelector('#replace-box');
    const seen = await page.evaluate(() => {
      const box = document.getElementById('replace-box');
      return [document.activeElement.id, document.getElementById('btn-replace-yes').className, document.getElementById(box.getAttribute('aria-labelledby')).textContent];
    });
    assert.deepEqual(seen, ['btn-replace-no', '', 'Replace the Cut sequence in Ada?']);
    await page.keyboard.press('Enter');
    assert.equal(await answered, false, 'Enter on Cancel replaces nothing');
  });

  await t.test('the project lives in the address', async () => {
    assert.equal(await page.evaluate(() => window.KajibaProject.current()), null);
    await page.evaluate(() => window.KajibaProject.setCurrent('Ada skrattar'));
    assert.match(page.url(), /\?project=Ada(\+|%20)skrattar$/);
    assert.equal(await page.evaluate(() => window.KajibaProject.current()), 'Ada skrattar');
    await page.evaluate(() => window.KajibaProject.setCurrent(null));
    assert.equal(await page.evaluate(() => window.KajibaProject.current()), null);
  });

  // The same form in all three, whatever their own styles say; the colours are each editor's
  // theme (John, 2026-11-23: Bloom Forge, Cut Plum, Wave Patina).
  await t.test('the box has the same form in all three editors, in each editor\'s colours', async () => {
    const looks = [];
    for (const editor of ['cut', 'bloom', 'wave']) {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForFunction(() => window.KajibaProject);
      await page.evaluate(() => { window.KajibaProject.choose({}); });
      await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
      looks.push(await page.evaluate(() => {
        // The theme's colours, as the browser writes them, to compare with what the box shows.
        const colour = (name) => { const el = document.createElement('i'); el.style.color = `var(${name})`; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c; };
        const theme = { panel2: colour('--panel-2'), field: colour('--field'), edge: colour('--control-border') };
        const form = (el) => { const s = getComputedStyle(el); return [s.borderTopWidth, s.borderRadius, s.height, s.fontSize, s.fontFamily].join(' | '); };
        // The project box, by its list: an editor has other boxes before it (the error log, Bloom's Load workflow and PNG Info).
        const box = document.getElementById('kajiba-projects-label').closest('dialog');
        const els = { input: box.querySelector('form input'), button: box.querySelector('form button'), cancel: box.querySelector('.kajiba-dialog-buttons button') };
        const s = (el) => getComputedStyle(el);
        return {
          form: Object.fromEntries(Object.entries(els).map(([k, el]) => [k, form(el)])),
          // Flat (John, 2026-11-23): the buttons a plain area, the field darker with a line under it.
          themed: s(els.button).backgroundColor === theme.panel2 && s(els.cancel).backgroundColor === theme.panel2
            && s(els.input).backgroundColor === theme.field && s(els.input).borderBottomColor === theme.edge,
        };
      }));
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(looks[1].form, looks[0].form, 'Bloom as Cut');
    assert.deepEqual(looks[2].form, looks[0].form, 'Wave as Cut');
    assert.deepEqual(looks.map((l) => l.themed), [true, true, true], '--panel-2, --field and --control-border of each editor\'s theme');
    assert.match(looks[0].form.button, /^0px \| 0px \| 30px \| 14px \| Inter/, 'flat, --control-h, the size, --font');
    assert.equal(looks[0].form.button, looks[0].form.cancel);
    await page.goto('kajiba://app/launcher/index.html');
  });

  await t.test('the project in each editor\'s header: the same label, the whole name in its hover text, and the file name stays put', async () => {
    const long = 'A project with a name of eighty characters, which is far more than the header has';
    const seen = [];
    for (const editor of ['cut', 'bloom', 'wave']) {
      const at = async (project) => {
        await page.goto('kajiba://app/editors/' + editor + '/index.html' + (project ? '?project=' + encodeURIComponent(project) : ''));
        await page.waitForFunction(() => document.getElementById('project-name').textContent !== '');
        await page.waitForTimeout(200);
        return page.evaluate(() => {
          const p = document.getElementById('project-name');
          return { text: p.textContent, title: p.title, width: Math.round(p.getBoundingClientRect().width), file: Math.round(document.getElementById('file-name').getBoundingClientRect().left) };
        });
      };
      const none = await at(null);
      const named = await at(long);
      seen.push([editor, none.width, named.width]);
      assert.equal(none.text, 'No project', editor);
      assert.equal(named.text, long, editor);
      assert.equal(named.title, 'The project that Save project and Export write into: ' + long, editor);
      assert.equal(named.file, none.file, editor + ': the file name does not move');
    }
    assert.ok(seen.every(([, a, b]) => a === seen[0][1] && b === seen[0][1]), 'one fixed width in all three: ' + JSON.stringify(seen));
    await page.goto('kajiba://app/launcher/index.html');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

'use strict';
// The start page's projects in the real app: the folder (Kajiba's own, or one chosen),
// a new project, the list, and the way into an editor with the project.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs } = require('./helpers/app.js');

test('the start page: projects folder, new project, list, into an editor', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-launch-'));
  const projects = path.join(work, 'my projects');
  const { app, page, errors, close, home } = await launch();
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  const visible = (id) => page.locator('#' + id).isVisible();

  // John, 2026-11-23: no logo; KAJiBA large in Science Gothic Black, "creative tools" in its Thin under it.
  await t.test('the name stands large in Science Gothic, "creative tools" thin under it, and a screen reader reads Kajiba', async () => {
    const name = await page.evaluate(async () => {
      await document.fonts.ready;
      const h1 = document.querySelector('h1');
      const tag = document.querySelector('.tag');
      const style = (el) => getComputedStyle(el);
      const top = h1.getBoundingClientRect();
      return {
        text: h1.textContent, label: h1.getAttribute('aria-label'), tag: tag.textContent,
        font: style(h1).fontFamily.split(',')[0], weights: [style(h1).fontWeight, style(tag).fontWeight],
        sizes: [style(h1).fontSize, style(tag).fontSize],
        loaded: document.fonts.check('900 120px "Science Gothic"') && [...document.fonts].some((f) => f.family.includes('Science Gothic') && f.status === 'loaded'),
        under: tag.getBoundingClientRect().top >= top.bottom - 1,
        logo: !!document.querySelector('header img'),
      };
    });
    assert.deepEqual(name, {
      text: 'KAJiBA', label: 'Kajiba', tag: 'creative tools', font: '"Science Gothic"', weights: ['900', '100'],
      sizes: ['120px', '36px'], loaded: true, under: true, logo: false,
    });
  });

  // John, 2026-11-23 ("Pale to colour"): the name takes the colour of the card under the pointer.
  await t.test('the name fades to the colour of the editor one points at or tabs to, and back to white', async () => {
    const ends = () => page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('h1'));
      return [s.getPropertyValue('--name-top'), s.getPropertyValue('--name-bottom')];
    });
    const accentOf = (id) => page.evaluate((card) => getComputedStyle(document.getElementById(card)).getPropertyValue('--accent').trim(), id);
    const rgb = (hex) => 'rgb(' + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';
    const white = await ends();
    assert.equal(white[0], white[1], 'one colour while no card is pointed at');
    for (const id of ['open-cut', 'open-bloom', 'open-wave']) {
      await page.hover('#' + id);
      const accent = rgb(await accentOf(id));
      await page.waitForFunction((want) => getComputedStyle(document.querySelector('h1')).getPropertyValue('--name-bottom') === want, accent);
      const [top, bottom] = await ends();
      assert.equal(bottom, accent, id + ': the colour at the bottom');
      assert.notEqual(top, bottom, id + ': lighter at the top');
    }
    await page.mouse.move(5, 5);
    await page.waitForFunction((want) => getComputedStyle(document.querySelector('h1')).getPropertyValue('--name-bottom') === want, white[1]);
    await page.focus('#open-wave');
    await page.waitForFunction(() => document.querySelector('h1').dataset.editor === 'wave');
    await page.evaluate(() => document.activeElement.blur());
    assert.equal(await page.evaluate(() => 'editor' in document.querySelector('h1').dataset), false);
  });

  // docs/first-run.md: nothing is asked; the projects go in projects in Kajiba's home until another folder is chosen, which is kept
  // at once.
  await t.test('the first time, the projects go in Kajiba\'s own folder, and Change folder picks another', async () => {
    assert.equal(await visible('new-project'), true);
    assert.equal(await page.locator('#projects-root').textContent(), path.join(home, 'projects'));
    assert.equal(await visible('project-list'), false, 'an empty list draws no stray line');
    await answerDialogs(app, { paths: [projects] });
    await page.click('#btn-change-root');
    await page.waitForFunction((p) => document.getElementById('projects-root').textContent === p, projects);
    assert.match(await page.locator('#projects-note').textContent(), /No projects yet/);
    const settings = JSON.parse(fs.readFileSync(path.join(await app.evaluate(({ app: a }) => a.getPath('userData')), 'settings.json'), 'utf8'));
    assert.equal(settings.projectsRoot, projects, 'kept at once');
  });

  await t.test('a new project shows in the list, and a name in use is refused', async () => {
    await page.fill('#project-name', 'Ada skrattar');
    await page.press('#project-name', 'Enter');
    await page.waitForSelector('.project');
    assert.deepEqual(await page.locator('.project-name').allTextContents(), ['Ada skrattar']);
    assert.ok(fs.statSync(path.join(projects, 'Ada skrattar')).isDirectory());
    await page.fill('#project-name', 'Ada skrattar');
    await page.click('#btn-create');
    await page.waitForFunction(() => document.getElementById('projects-note').classList.contains('error'));
    assert.match(await page.locator('#projects-note').textContent(), /already a project called Ada skrattar/);
    await page.fill('#project-name', 'bad/name');
    await page.click('#btn-create');
    await page.waitForFunction(() => /cannot be a folder name/.test(document.getElementById('projects-note').textContent));
  });

  await t.test('typing 1 in the name box types, and does not open Cut', async () => {
    await page.fill('#project-name', '');
    await page.type('#project-name', '123');
    assert.equal(await page.inputValue('#project-name'), '123');
    assert.match(page.url(), /launcher\/index\.html$/);
  });

  await t.test('a project opens in an editor with its name in the address', async () => {
    const chips = page.locator('.project .chip');
    assert.deepEqual(await chips.allTextContents(), ['Cut', 'Bloom', 'Wave']);
    await chips.nth(1).click();
    // Bloom writes the project back into the address once it has looked for its work (shared/project-ui.js), with a + for the
    // space: on GitHub's runner that had happened before the test looked (2026-12-08). The name counts, not how it is spelled.
    await page.waitForURL((url) => url.pathname.endsWith('/editors/bloom/index.html') && url.searchParams.get('project') === 'Ada skrattar');
    await page.goBack();
    await page.waitForSelector('.project');
  });

  // John, 2026-11-23: the page shows the five newest, a dialog all of them, with a search.
  await t.test('with many projects the page shows the five newest, the dialog all of them, and nothing on the page scrolls', async () => {
    for (let i = 1; i <= 24; i++) fs.mkdirSync(path.join(projects, 'Project ' + i + ' ' + 'x'.repeat(i === 7 ? 70 : 0)));
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('btn-all-projects').hidden);
    assert.equal(await page.locator('#project-list .project').count(), 5);
    assert.equal(await page.textContent('#btn-all-projects'), 'All projects (25)');
    // The test window's page is as large as the one in John's maximized window, 1707 × 889 (main/fit.js).
    const doc = await page.evaluate(() => [document.scrollingElement.scrollHeight, document.scrollingElement.clientHeight]);
    assert.ok(doc[0] <= doc[1], 'the page does not scroll: ' + doc.join(' in '));

    await page.click('#btn-all-projects');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'find-project', 'the search has the focus');
    assert.equal(await page.locator('#all-project-list .project').count(), 25);
    const list = await page.evaluate(() => { const l = document.getElementById('all-project-list'); return [l.scrollHeight, l.clientHeight]; });
    assert.ok(list[0] > list[1], 'the dialog\'s list scrolls: ' + list.join(' in '));
    await page.keyboard.type('project 1');
    const shown = await page.$$eval('#all-project-list .project:not([hidden]) .project-name', (els) => els.map((e) => e.textContent.trim()));
    assert.equal(shown.length, 11, 'Project 1 and 10 to 19: ' + shown.join(', '));
    await page.keyboard.press('2');
    assert.equal(await page.url().endsWith('launcher/index.html'), true, 'a digit typed in the search opens no editor');
    // A search that finds nothing says so (UX review 2026-11-23, L7).
    await page.fill('#find-project', 'zzz');
    assert.equal(await page.textContent('#find-none'), 'No project has "zzz" in its name.');
    await page.fill('#find-project', '');
    assert.equal(await page.isHidden('#find-none'), true, 'and nothing when it finds');
    // A click in the dialog's own empty space keeps it open (code review 2026-11-23).
    const box = await page.locator('#all-projects').boundingBox();
    await page.mouse.click(box.x + 4, box.y + box.height - 4);
    assert.equal(await page.evaluate(() => document.getElementById('all-projects').open), true, 'a click inside, in the margin, keeps it open');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.getElementById('all-projects').open), false, 'Escape closes it');

    await page.click('#btn-all-projects');
    await page.mouse.click(10, 10); // the backdrop
    assert.equal(await page.evaluate(() => document.getElementById('all-projects').open), false, 'a click outside closes it');
  });

  await t.test('the folder is remembered on the next start', async () => {
    const settings = JSON.parse(fs.readFileSync(path.join(await app.evaluate(({ app: a }) => a.getPath('userData')), 'settings.json'), 'utf8'));
    assert.equal(settings.projectsRoot, projects);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

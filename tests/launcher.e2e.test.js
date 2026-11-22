'use strict';
// The start page's projects in the real app: the folder chosen the first time,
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
  const { app, page, errors, close } = await launch();
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  const visible = (id) => page.locator('#' + id).isVisible();

  await t.test('the first time, it asks where the projects go', async () => {
    assert.equal(await visible('first-run'), true);
    assert.equal(await visible('new-project'), false);
    assert.match(await page.locator('#default-root').textContent(), /projects$/);
    await answerDialogs(app, { paths: [projects] });
    await page.click('#btn-pick-root');
    await page.waitForSelector('#new-project:not([hidden])');
    assert.equal(await page.locator('#projects-root').textContent(), projects);
    assert.ok(fs.existsSync(projects), 'the folder is made');
    assert.match(await page.locator('#projects-note').textContent(), /No projects yet/);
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
    await page.waitForURL('**/editors/bloom/index.html?project=Ada%20skrattar');
    await page.goBack();
    await page.waitForSelector('.project');
  });

  await t.test('the folder is remembered on the next start', async () => {
    const settings = JSON.parse(fs.readFileSync(path.join(await app.evaluate(({ app: a }) => a.getPath('userData')), 'settings.json'), 'utf8'));
    assert.equal(settings.projectsRoot, projects);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

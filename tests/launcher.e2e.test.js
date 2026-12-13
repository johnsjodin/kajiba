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

// docs/first-run.md: until ComfyUI's folder is chosen, the start page offers the one Kajiba finds, and says what it has once chosen.
const FAKE = path.join(__dirname, 'helpers', 'fake-comfy.js');
const freePort = () => new Promise((resolve) => {
  const s = require('net').createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
// A ComfyUI portable package as far as Kajiba looks: its Python and its main.py (empty; the stand-in ComfyUI runs instead).
function portable(dir) {
  for (const file of [['python_embeded', 'python.exe'], ['ComfyUI', 'main.py']]) {
    fs.mkdirSync(path.join(dir, file[0]), { recursive: true });
    fs.writeFileSync(path.join(dir, ...file), '');
  }
  return dir;
}
const shown = (page) => page.evaluate(() => ['btn-comfy-use', 'btn-comfy-choose', 'comfy-download'].map((id) => !document.getElementById(id).hidden));
// Each shown control of the row is what a click in its middle reaches (the name's letters under it reach above their box).
const onTop = (page) => page.evaluate(() => [...document.querySelectorAll('#comfy-row button:not([hidden]), #comfy-row a:not([hidden])')].map((el) => {
  const r = el.getBoundingClientRect();
  return [el.id, [0.2, 0.5, 0.8].every((y) => el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height * y)))];
}));
// Where the row, its Choose button and the name under it are, and whether the sentence is read in full (UX review 2026-12-11 (10), M1,
// M2): its two lines hold it, the folder in it cut at its start.
const placed = (page) => page.evaluate(() => {
  const at = (id) => { const r = document.querySelector(id).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); };
  const p = document.getElementById('comfy-said');
  return { row: at('#comfy-row'), choose: at('#btn-comfy-choose'), name: at('h1'), whole: p.scrollHeight <= p.clientHeight + 1 };
});
const counted = (page) => page.waitForFunction(() => /has \d/.test(document.getElementById('comfy-said').textContent), null, { timeout: 15000 });

test('first start: the start page offers the ComfyUI it finds, Use it keeps it and says what it has, and then asks no more', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-comfy-row-'));
  const found = portable(path.join(work, 'a folder with a long name, as some of them are', 'ComfyUI_windows_portable'));
  const port = await freePort();
  const { page, errors, close, userData } = await launch({ comfy: { script: FAKE, port }, comfyLook: [path.join(work, 'none'), found] });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await page.waitForSelector('#comfy-row:not([hidden])');
  assert.equal(await page.textContent('#comfy-said'), 'Bloom\'s Create needs ComfyUI: found it in ' + found + '.');
  assert.deepEqual(await shown(page), [true, true, false]);
  assert.deepEqual(await onTop(page), [['btn-comfy-use', true], ['btn-comfy-choose', true]]);
  const before = await placed(page);
  assert.equal(before.whole, true);
  assert.equal(await page.getAttribute('#comfy-said', 'title'), await page.textContent('#comfy-said'));
  await page.focus('#btn-comfy-use');
  await page.keyboard.press('Enter');
  await counted(page);
  const after = await placed(page);
  assert.deepEqual([after.row, after.name, after.whole], [before.row, before.name, true], 'nothing moved');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'comfy-said', 'the focus stays in the row');
  assert.equal(await page.textContent('#comfy-said'), 'ComfyUI in ' + found + ' has 2 LoRAs, 2 checkpoints and 2 diffusion models. Bloom\'s Create uses it.');
  assert.deepEqual(await shown(page), [false, false, false]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).comfyRoot, found);
  // Chosen: the start page asks no more.
  await page.reload();
  await page.waitForSelector('#comfy-row[data-looked]', { state: 'attached' });
  assert.equal(await page.isHidden('#comfy-row'), true);
  assert.deepEqual(errors, []);
});

test('work that was not saved: the newest copy first, Next for the others, a double click throws away one, and the page still fits', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-recover-row-')), userData = path.join(work, 'user'), projects = path.join(work, 'projects');
  for (let i = 0; i < 6; i++) fs.mkdirSync(path.join(projects, 'Project ' + i), { recursive: true });
  const long = 'a'.repeat(80), hour = 3600000;
  const copy = (editor, folder, label, age, text) => {
    const dir = path.join(userData, 'recovery', editor + '-x' + age + '-1', folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'project.json'), text || JSON.stringify({ saved: Date.now() - age * hour, pid: 1, label, project: label === long ? long : null, data: '{}' }));
  };
  copy('wave', 'audio', 'laugh.wav', 900);
  copy('cut', 'video', long, 800);
  copy('bloom', 'image', '', 0, '{"saved":'); // cannot be read
  const { page, errors, close } = await launch({ userData, settings: { projectsRoot: projects }, comfyLook: [path.join(work, 'none')] });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await page.waitForSelector('#recover-row:not([hidden])');
  await page.waitForSelector('#comfy-row:not([hidden])');
  await page.waitForSelector('#project-list .project');
  const said = () => page.textContent('#recover-said');
  const shows = (editor) => page.waitForFunction((e) => document.getElementById('recover-row').dataset.editor === e, editor);
  assert.equal(await said(), 'Bloom closed with unsaved work (1 of 3), but the copy of it cannot be read.');
  assert.deepEqual([await page.isDisabled('#btn-recover-open'), await page.isDisabled('#btn-recover-away')], [true, false]);
  await page.click('#btn-recover-next');
  await shows('cut');
  assert.match(await said(), /^Cut closed with unsaved work \(2 of 3\)\. Copy from \d+ [A-Z][a-z]{2} \d{4}, \d\d:\d\d: a{80}, in the project a{80}\.$/);
  assert.equal(await page.getAttribute('#recover-said', 'title'), await said());
  assert.equal(await page.isDisabled('#btn-recover-open'), false);
  const fits = () => page.evaluate(() => [document.documentElement.scrollHeight <= innerHeight, document.documentElement.scrollWidth <= innerWidth]);
  assert.deepEqual(await fits(), [true, true]);
  for (const id of ['btn-recover-next', 'btn-recover-away', 'btn-recover-open']) {
    assert.equal(await page.evaluate((one) => { const b = document.getElementById(one).getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.bottom - 3).id; }, id), id, id + ' can be clicked');
  }
  const placed = () => page.evaluate(() => ['btn-recover-away', 'comfy-row'].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [b.x, b.y]; }));
  const before = await placed();
  await page.click('#btn-recover-next');
  await shows('wave');
  await page.click('#btn-recover-next'); // and round
  await shows('bloom');
  // A double click throws away one, not the next unread.
  await page.dblclick('#btn-recover-away', { delay: 30 });
  await shows('cut');
  assert.match(await said(), /\(1 of 2\)/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'recover-said');
  await page.focus('#btn-recover-away');
  await page.keyboard.press('Enter');
  await shows('wave');
  assert.match(await said(), /^Wave closed with unsaved work\. Copy from [^:]+:\d\d: laugh\.wav\.$/);
  assert.equal(await page.isHidden('#btn-recover-next'), true);
  assert.deepEqual(await placed(), before, 'nothing moves');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none', 'the keyboard\'s focus is seen');
  // The last one: the row stays, so that nothing comes up under the pointer.
  await page.click('#btn-recover-away');
  await page.waitForFunction(() => /^Thrown away/.test(document.getElementById('recover-said').textContent));
  assert.deepEqual([await page.isHidden('#btn-recover-away'), await page.isHidden('#btn-recover-open')], [true, true]);
  assert.deepEqual((await placed())[1], before[1]);
  assert.equal(fs.readdirSync(path.join(userData, 'recycled')).length, 3);
  assert.deepEqual(errors, []);
});

test('first start with no ComfyUI found: Choose folder, a wrong one said, a right one kept, and the way to download it', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-comfy-none-'));
  const port = await freePort();
  const { app, page, errors, close } = await launch({ comfy: { script: FAKE, port }, comfyLook: [path.join(work, 'none')] });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });
  await page.waitForSelector('#comfy-row:not([hidden])');
  assert.equal(await page.textContent('#comfy-said'), 'Bloom\'s Create needs ComfyUI, and Kajiba found none on this computer. Choose the folder it is in, or download it.');
  assert.deepEqual(await shown(page), [false, true, true]);
  assert.deepEqual(await onTop(page), [['comfy-download', true], ['btn-comfy-choose', true]]);
  assert.deepEqual([await page.textContent('#btn-comfy-choose'), await page.getAttribute('#comfy-download', 'href')], ['Choose folder', 'https://www.comfy.org/download']);
  const before = await placed(page);
  assert.equal(before.whole, true);
  // A button is clicked and nothing moves, whatever the row then says and offers.
  const still = async (what) => assert.deepEqual(await placed(page), before, what);
  const wrong = path.join(work, 'pictures');
  fs.mkdirSync(wrong);
  await answerDialogs(app, { paths: [wrong] });
  await page.click('#btn-comfy-choose');
  await page.waitForSelector('#comfy-said.error');
  assert.match(await page.textContent('#comfy-said'), /^ComfyUI was not found in .*pictures/);
  await still('a wrong folder');
  // A folder on another computer: the question is read in full, and Cancel is where Choose was. The main process's answer is given
  // here (its words from Settings.askFirst), since no test asks a network.
  const share = '\\\\nas\\' + 'models and more '.repeat(5) + '\\ComfyUI_windows_portable';
  const ask = require('../main/settings.js').askFirst('comfyRoot', share);
  await app.evaluate(({ ipcMain }, got) => {
    const own = ipcMain._invokeHandlers.get('settings:chooseFolder');
    ipcMain._invokeHandlers.set('settings:chooseFolder', () => {
      ipcMain._invokeHandlers.set('settings:chooseFolder', own);
      return { ask: got.ask, dir: got.share, folders: {} };
    });
  }, { ask, share });
  await page.click('#btn-comfy-choose');
  assert.deepEqual([await page.textContent('#comfy-said'), await shown(page), await page.textContent('#btn-comfy-choose')], [ask, [true, true, false], 'Cancel']);
  await still('the question');
  await page.click('#btn-comfy-choose');
  assert.deepEqual(await shown(page), [false, true, true]);
  await still('cancelled');
  const right = portable(path.join(work, 'ComfyUI_windows_portable'));
  await answerDialogs(app, { paths: [right] });
  await page.click('#btn-comfy-choose');
  await counted(page);
  assert.equal(await page.textContent('#comfy-said'), 'ComfyUI in ' + right + ' has 2 LoRAs, 2 checkpoints and 2 diffusion models. Bloom\'s Create uses it.');
  assert.deepEqual(errors, []);
});

test('a test app with no folders to look in asks nothing about ComfyUI', async (t) => {
  const { page, close } = await launch();
  t.after(close);
  await page.waitForSelector('#comfy-row[data-looked]', { state: 'attached' });
  assert.equal(await page.isHidden('#comfy-row'), true);
});

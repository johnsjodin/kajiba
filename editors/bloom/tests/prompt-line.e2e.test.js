'use strict';
// Create's prompt section and the line under the picture (src/prompt-line.js; John, 2026-12-14, the mockup's way B), in the real app
// with a ComfyUI made up (tests/helpers/fake-comfy.js): it folds in when a run starts, Generate stands still, Keep open, the keys, its
// height, the styles' rows and their menu. Skipped without Playwright, or with KAJIBA_SKIP_E2E=1.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

let playwright = null;
try { playwright = require('playwright-core'); } catch { /* skipped */ }
const skip = !playwright ? 'playwright-core is not installed' : process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E' : false;
const FAKE = path.join(__dirname, '..', '..', '..', 'tests', 'helpers', 'fake-comfy.js');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

const STYLES = Array.from({ length: 24 }, (_, i) => 'Mood number ' + (i + 1));

// starting: the page as soon as ComfyUI starts, not when it is ready.
async function open(t, args, starting) {
  const { launch, sizePage } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-line-')), forge = path.join(dir, 'forge');
  fs.mkdirSync(forge);
  fs.writeFileSync(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'krea' }));
  fs.writeFileSync(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\n' + STYLES.map((n) => n + ',"{prompt}, ' + n + '",\r\n').join(''));
  const { app, page, errors } = await launch({
    settings: { projectsRoot: path.join(dir, 'projects'), outputRoot: path.join(dir, 'output') }, comfy: { script: FAKE, port: await freePort(), args }, forge,
  });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await sizePage(app, page);
  await page.click('#mode-gen');
  if (starting) {
    await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'Starting ComfyUI' && document.getElementById('gen-workflow').value);
    return { app, page, errors };
  }
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('gen-sampler').options.length > 1);
  return { app, page, errors };
}

// The page read after the next two frames: what a ResizeObserver does is done by then.
const look = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
  const box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), high: Math.round(r.height) }; };
  const at = document.activeElement;
  done({
    out: !document.getElementById('gen-prompt-box').hidden, said: document.getElementById('gen-prompt-said').textContent, styles: document.getElementById('gen-prompt-styles').textContent,
    expanded: document.getElementById('gen-prompt-fold').getAttribute('aria-expanded'), at: at.id || at.tagName,
    picture: box('view-wrap'), section: box('gen-prompt-box'), line: box('gen-line'), run: box('gen-run'), results: box('gen-results'), prompt: box('gen-prompt'),
    wide: document.documentElement.scrollWidth - innerWidth, tall: document.documentElement.scrollHeight - innerHeight,
  });
}))));
const done = (page, n) => page.waitForFunction((count) => document.getElementById('gen-run').textContent === 'Generate' && document.querySelectorAll('.gen-thumb').length === count, n, { timeout: 15000 });
const tick = async (page, names) => {
  await page.click('#gen-style-add');
  await page.waitForFunction((n) => document.querySelectorAll('.gen-style-row').length === n, STYLES.length);
  for (const n of names) await page.click('.gen-style-row:has(.gen-style-label:text-is("' + n + '")) input');
};

test('a run that starts folds the prompt in and the line shows it; Generate never moves; a click on the line and P fold it out', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 150');
  const first = await look(page);
  assert.equal(first.out, true, 'out the first time');
  assert.equal(first.said, 'Fold the prompt in');
  // Over the foot of the picture, as wide as its place, the line right under both and the results under that.
  assert.deepEqual([first.section.bottom, first.section.left, first.section.right], [first.picture.bottom, first.picture.left, first.picture.right]);
  assert.deepEqual([first.line.top, first.results.top], [first.picture.bottom, first.line.bottom]);
  assert.deepEqual([first.wide, first.tall], [0, 0]);

  await page.fill('#gen-prompt', 'a lighthouse\nat dusk');
  await tick(page, STYLES.slice(0, 2));
  await page.keyboard.press('Escape');
  assert.equal((await look(page)).out, true, 'Escape closed the menu, not the section');
  await page.focus('#gen-prompt');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => /^Step/.test(document.getElementById('gen-progress').textContent));
  const during = await look(page);
  assert.deepEqual([during.out, during.expanded, during.said, during.styles], [false, 'false', 'a lighthouse at dusk', '2 styles']);
  assert.match(await page.getAttribute('#gen-prompt-fold', 'title'), /\(P\)\. The prompt: a lighthouse at dusk$/);
  assert.deepEqual([during.run, during.picture], [first.run, first.picture], 'Cancel where Generate stood, the picture as it was');
  assert.equal(during.at, 'gen-prompt-fold', 'the focus goes to the line, not to the page');
  assert.equal(await page.getAttribute('#gen-prompt-fold', 'aria-label'), 'Prompt: a lighthouse at dusk, 2 styles');
  await done(page, 1);
  // The results stand under the line's edges.
  const [left, right, thumb, send] = await page.evaluate(() => ['#gen-prompt-fold', '#gen-run', '.gen-thumb', '#gen-send'].map((s, i) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return Math.round(i % 2 ? r.right : r.left);
  }));
  assert.deepEqual([thumb, send], [left, right]);

  // The line folds it out with the cursor in the prompt; P in the prompt is a letter; the line folds it in.
  await page.click('#gen-prompt-fold');
  let now = await look(page);
  assert.deepEqual([now.out, now.at, now.run], [true, 'gen-prompt', first.run]);
  await page.keyboard.press('p');
  assert.equal((await look(page)).out, true);
  assert.match(await page.inputValue('#gen-prompt'), /p/);
  await page.keyboard.press('Escape');
  now = await look(page);
  assert.deepEqual([now.out, now.at], [false, 'gen-prompt-fold'], 'Escape folds it in from the prompt');
  await page.keyboard.press('p');
  now = await look(page);
  assert.deepEqual([now.out, now.at], [true, 'gen-prompt']);
  assert.doesNotMatch(await page.inputValue('#gen-prompt'), /pp/, 'the P that folded it out is not written in it');
  // A press with the focus on nothing folds it in; in another box P and Escape are the box's.
  await page.focus('#gen-seed');
  await page.keyboard.press('Escape');
  assert.equal((await look(page)).out, true, 'Escape in another box');
  // From a thumbnail, which is no box, Escape folds it in as P does (UX review 2026-12-14, L1).
  await page.focus('.gen-thumb');
  await page.keyboard.press('Escape');
  assert.equal((await look(page)).out, false, 'Escape on a thumbnail');
  await page.keyboard.press('p');
  assert.equal((await look(page)).out, true);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('p');
  assert.equal((await look(page)).out, false);

  // An error is said with the section as it was, and nothing folds in for a run that did not start.
  await page.keyboard.press('p');
  await page.fill('#gen-steps', '0');
  await page.click('#gen-run');
  assert.equal(await page.textContent('#status'), 'Steps must be from 1 to 1000');
  assert.equal((await look(page)).out, true);

  // Edit has neither; Create again as it was left, also after a reload.
  await page.click('#mode-edit');
  assert.deepEqual([await page.isHidden('#gen-line'), await page.isHidden('#gen-prompt-box')], [true, true]);
  await page.keyboard.press('p');
  await page.click('#mode-gen');
  assert.equal((await look(page)).out, true);
  await page.click('#gen-prompt-fold');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value && document.querySelectorAll('#gen-styles .chip').length === 2);
  now = await look(page);
  assert.deepEqual([now.out, now.styles], [false, '2 styles']);
  assert.match(now.said, /^a lighthouse at dusk/);
  assert.deepEqual(errors, []);
});

test('Escape first stops the run, then folds the prompt in; Ctrl+Enter held a moment too long does not fold it out again', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 300');
  await page.fill('#gen-prompt', 'a fox');
  await page.keyboard.down('Control');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Control');
  await page.keyboard.down('Enter'); // a repeat, on the line that has the focus now
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  assert.equal((await look(page)).out, false);
  await page.waitForFunction(() => /^Step/.test(document.getElementById('gen-progress').textContent));
  await page.click('#gen-prompt-fold');
  // The meter stands above the section.
  const meter = await page.$eval('#gen-progress-box', (b) => Math.round(b.getBoundingClientRect().bottom));
  assert.equal(meter, (await look(page)).section.top);
  // Held, it only stops the run (UX review 2026-12-14, L3).
  await page.keyboard.down('Escape');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  assert.equal((await look(page)).out, true, 'the first Escape stopped the run');
  await page.keyboard.press('Escape');
  assert.equal((await look(page)).out, false);
  assert.deepEqual(errors, []);
});

// UX review 2026-12-14, M1: it folded in in the middle of a word when ComfyUI was ready, and the letters after it were lost.
test('Generate pressed while ComfyUI starts folds the prompt in at once; folded out and written in meanwhile, it stays when the run starts', { skip }, async (t) => {
  const { page, errors } = await open(t, '--delay 4000 --step 150', true);
  await page.fill('#gen-prompt', 'a fox');
  await page.focus('#gen-prompt');
  await page.keyboard.press('Control+Enter');
  assert.equal(await page.textContent('#gen-progress'), 'Waits for ComfyUI to start');
  assert.equal((await look(page)).out, false);
  await page.keyboard.press('p');
  await page.keyboard.press('Control+End');
  let typed = '';
  while (!/^Step/.test(await page.textContent('#gen-progress')) && typed.length < 2000) {
    await page.keyboard.type(' pup');
    typed += ' pup';
  }
  await page.keyboard.type(' end');
  const now = await look(page);
  assert.deepEqual([now.out, now.at], [true, 'gen-prompt']);
  assert.equal(await page.inputValue('#gen-prompt'), 'a fox' + typed + ' end');
  await done(page, 1);
  assert.deepEqual(errors, []);
});

test('A run started from the Styles menu takes the menu away too; Escape in Edit styles closes only that; a style taken away leaves the focus beside it', { skip }, async (t) => {
  const { page, errors } = await open(t, '--step 600');
  await page.fill('#gen-prompt', 'a fox');
  await tick(page, STYLES.slice(0, 3));
  assert.match(await page.$eval('#gen-styles .chip', (c) => c.title), /^Mood number 1: /);
  await page.keyboard.press('Escape');
  await page.focus('#gen-styles .chip:nth-of-type(2) button');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.parentElement.textContent), 'Mood number 3Remove');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.equal((await look(page)).at, 'gen-style-add');

  // Edit styles and its Escape, with no run and with one.
  const editAndLeave = async () => {
    await page.click('#gen-style-add');
    await page.click('#gen-style-edit');
    await page.waitForFunction(() => document.getElementById('gen-es').open);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('gen-es').open);
  };
  await editAndLeave();
  assert.equal((await look(page)).out, true);

  await tick(page, STYLES.slice(0, 1));
  await page.keyboard.press('Control+Enter');
  const now = await look(page);
  assert.deepEqual([now.out, now.at, await page.isHidden('#gen-style-menu')], [false, 'gen-prompt-fold', true]);
  await page.waitForFunction(() => /^Step/.test(document.getElementById('gen-progress').textContent));
  await page.keyboard.press('p');
  await editAndLeave();
  assert.equal((await look(page)).out, true);
  assert.equal(await page.evaluate(() => [document.getElementById('gen-run').textContent, document.getElementById('gen-run').disabled].join()), 'Cancel,false', 'the run goes on');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('gen-run').textContent === 'Generate');
  assert.deepEqual(errors, []);
});

test('Keep open: the picture stands above the prompt, smaller; a run and Escape leave it open', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const before = await look(page);
  await page.fill('#gen-prompt', 'a fox');
  await page.click('#gen-prompt-pin');
  assert.equal(await page.getAttribute('#gen-prompt-pin', 'aria-pressed'), 'true');
  const kept = await look(page);
  assert.deepEqual([kept.section, kept.run], [before.section, before.run], 'nothing under the pointer moved');
  assert.equal(kept.picture.bottom, kept.section.top);
  await page.click('#gen-run');
  await done(page, 1);
  assert.equal((await look(page)).out, true);
  const whole = await page.evaluate(() => { const v = document.getElementById('gen-view').getBoundingClientRect(), w = document.getElementById('view-wrap').getBoundingClientRect(); return v.top >= w.top - 1 && v.bottom <= w.bottom + 1; });
  assert.equal(whole, true, 'the whole picture shows');
  await page.focus('#gen-prompt');
  await page.keyboard.press('Escape');
  assert.equal((await look(page)).out, true);
  await page.click('#gen-prompt-fold');
  assert.deepEqual((await look(page)).picture, before.picture);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value);
  await page.click('#gen-prompt-fold');
  assert.equal((await look(page)).picture.bottom, kept.section.top, 'kept for the next time');
  assert.deepEqual(errors, []);
});

// John, 2026-12-11: "prompt-rutan kan dras ut av användaren om den behöver mer plats"; uicheck 2026-12-09, L6: the keys too.
test('The edge over the prompt is dragged, or moved with the keys, to make it taller; the picture always keeps some room', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const handle = () => page.$eval('#gen-prompt-split', (s) => ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((a) => Number(s.getAttribute(a))));
  const first = await look(page);
  const [now, least, most] = await handle();
  assert.equal(now, first.section.high);
  assert.ok(least < now && now < most, JSON.stringify([least, now, most]));
  await page.mouse.move(first.section.left + 400, first.section.top + 4);
  await page.mouse.down();
  await page.mouse.move(first.section.left + 400, first.section.top - 96, { steps: 4 });
  await page.mouse.up();
  let is = await look(page);
  assert.deepEqual([is.section.high, is.prompt.high, is.section.bottom, is.run], [first.section.high + 100, first.prompt.high + 100, first.section.bottom, first.run]);
  await page.focus('#gen-prompt-split');
  await page.keyboard.press('ArrowDown');
  assert.equal((await look(page)).section.high, first.section.high + 92);
  await page.keyboard.press('Shift+ArrowUp');
  assert.equal((await look(page)).section.high, first.section.high + 132);
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+ArrowUp');
  is = await look(page);
  assert.equal(is.section.high, most);
  assert.ok(is.section.top - is.picture.top >= 150, 'some of the picture shows: ' + JSON.stringify(is));
  // What the empty stage says is not under it (UX review 2026-12-14, L2).
  const said = await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('gen-hint')); const b = r.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; });
  assert.ok(said[1] > said[0] && said[0] >= is.picture.top && said[1] <= is.section.top, JSON.stringify([said, is.section]));
  await page.keyboard.press('Home');
  assert.equal((await look(page)).section.high, least);
  // The lowest with the styles on their three rows still has two lines of prompt.
  await tick(page, STYLES);
  await page.keyboard.press('Escape');
  is = await look(page);
  assert.ok(is.prompt.high >= 2 * 23 + 16, 'the prompt has two lines: ' + is.prompt.high);
  assert.ok(is.prompt.bottom <= is.section.bottom);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-workflow').value);
  assert.equal((await look(page)).section.high, least, 'kept for the next time');
  assert.deepEqual(errors, []);
});

test('The Styles menu opens over its button, inside the window and with all its parts, also with the prompt at its tallest', { skip }, async (t) => {
  const { page, errors } = await open(t);
  const menu = () => page.evaluate(() => {
    const m = document.getElementById('gen-style-menu').getBoundingClientRect(), add = document.getElementById('gen-style-add').getBoundingClientRect();
    const last = document.getElementById('gen-style-edit').getBoundingClientRect(), list = document.querySelector('.gen-style-list');
    return { inside: m.top >= 44 && m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight, over: m.bottom <= add.top, foot: last.bottom <= m.bottom, wide: list.scrollWidth - list.clientWidth, list: list.clientHeight };
  });
  await tick(page, []);
  let is = await menu();
  assert.deepEqual([is.inside, is.over, is.foot, is.wide], [true, true, true, 0], JSON.stringify(is));
  await page.keyboard.press('Escape');
  await page.focus('#gen-prompt-split');
  await page.keyboard.press('End');
  await tick(page, []);
  is = await menu();
  assert.deepEqual([is.inside, is.foot, is.wide], [true, true, 0], JSON.stringify(is));
  assert.ok(is.list >= 100, 'room for the list: ' + is.list);
  assert.deepEqual(errors, []);
});

// What Create's panel promised while the prompt was in it (UX review 2026-12-11-5, L10): nothing cut, nothing to scroll.
test('the panel on the right holds the longest note of missing files and any number of LoRAs: their list scrolls, the panel does not', { skip }, async (t) => {
  const { page, errors } = await open(t);
  await page.evaluate(() => { for (let i = 0; i < 14; i++) window.BloomGenerate.takeLora(null, { name: 'lora' + i + '.safetensors', stem: 'lora' + i, weight: 1 }); });
  const panel = () => page.evaluate(() => {
    const p = document.getElementById('gen-panel'), list = document.getElementById('gen-loras'), box = p.getBoundingClientRect();
    return { over: [p.scrollHeight - p.clientHeight, p.scrollWidth - p.clientWidth, list.scrollWidth - list.clientWidth], rows: list.scrollHeight > list.clientHeight, list: list.clientHeight, inside: list.getBoundingClientRect().bottom <= box.bottom + 0.5,
      add: Math.round(document.getElementById('gen-lora-add').getBoundingClientRect().right - document.querySelector('#gen-files select').getBoundingClientRect().right) };
  });
  for (const name of await page.$$eval('#gen-workflow option', (os) => os.map((o) => o.value))) {
    await page.selectOption('#gen-workflow', name);
    await look(page);
    const is = await panel();
    assert.deepEqual([is.over, is.inside, is.add], [[0, 0, 0], true, 0], name + ': ' + JSON.stringify(is));
    assert.ok(is.list >= 150, name + ': room for two LoRAs at least, ' + is.list);
  }
  await page.selectOption('#gen-workflow', 'Krea 2 Turbo: text to image');
  assert.equal((await panel()).rows, true);
  assert.deepEqual(errors, []);
});

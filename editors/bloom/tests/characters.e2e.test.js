'use strict';
// Characters in the real app (src/characters.js), with the little doll as its library (tests/helpers/characters.js): put together, seen, undone,
// saved, opened, and exported to the disk, where each file is held to what the rules give. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeLibrary } = require('../../../tests/helpers/characters.js');
const { build } = require('../../../tools/characters.js');
const Doll = require('./char-doll.js');
const Form = require('../src/char-form.js');
const Stack = require('../src/char-stack.js');
const Export = require('../src/char-export.js');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const E2E = { skip, timeout: 120000 };

async function open(t, { library = true, settings } = {}) {
  const { launch, answerDialogs, sizePage } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-chars-')), projects = path.join(dir, 'projects');
  const { app, page, errors, home } = await launch({ settings: { projectsRoot: projects, ...settings } });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const folder = path.join(home, 'characters');
  if (library) writeLibrary(folder);
  // Everything that is worn is read and drawn, and the step is the first: the movement is stopped.
  const settled = () => page.waitForFunction(() => window.BloomCharacters && window.BloomCharacters.settled());
  const show = async (query = '') => {
    await page.goto('kajiba://app/editors/bloom/index.html' + query);
    await sizePage(app, page);
    if (!(await page.evaluate(() => document.body.dataset.mode === 'characters'))) await page.click('#mode-char');
    await settled();
  };
  await show();
  const still = async () => { await page.click('#ch-times li:first-child .ch-step'); await settled(); };
  const seen = async (id = 'ch-large') => { await settled(); return page.evaluate((i) => document.getElementById(i).toDataURL(), id); };
  const place = async (name) => { await page.click(`#ch-places li[data-place="${name}"] .ch-pick`); await settled(); };
  const card = async (part) => { await page.click(`#ch-cards [data-key="${part || ' '}"]`); await settled(); };
  const wear = async (name, part) => { await place(name); await card(part); };
  const menu = async (which, id) => { await page.click(`#menu-${which} > summary`); await page.click('#' + id); };
  return { app, page, errors, dir, home, folder, projects, show, settled, still, seen, place, card, wear, menu, answer: (paths) => answerDialogs(app, { paths }) };
}
const text = (page, selector) => page.evaluate((s) => document.querySelector(s).textContent, selector);
const said = (page, pattern) => page.waitForFunction((p) => new RegExp(p).test(document.getElementById('status').textContent), pattern);
const character = (page) => page.evaluate(() => window.BloomCharacters.character());

test('a character is put together, each part shows, and every change can be undone', E2E, async (t) => {
  const { page, errors, settled, still, seen, place, card, wear } = await open(t);
  assert.deepEqual(await page.$$eval('#ch-body option', (l) => l.map((o) => o.textContent)), ['Doll, 18 pixels']);
  assert.deepEqual(await page.$$eval('#ch-places .ch-names small', (l) => l.map((e) => e.textContent)), Form.PLACES.map((p) => p.name));
  await page.click('#ch-animations [data-key="stand"]');
  await still();
  const bare = await seen();

  // Each part is a change to the figure, and the row names it. The staff, put where the hand is, was not drawn at first (2026-12-12).
  for (const [slot, part, name] of [['clothes', 'robe', 'Robe'], ['right', 'staff', 'Staff'], ['head', 'hat', 'Hat'], ['back', 'cape', 'Cape'], ['beard', 'beard', 'Beard']]) {
    const before = await seen();
    await wear(slot, part);
    assert.notEqual(await seen(), before, name + ' shows');
    assert.equal(await text(page, `[data-place="${slot}"] .ch-worn`), name);
    await card(null);
    assert.equal(await seen(), before, name + ' is off');
  }
  assert.equal(await seen(), bare);
  assert.equal(await text(page, '#char-name'), 'New character', 'as it was: nothing to save');

  await wear('clothes', 'robe');
  assert.equal(await text(page, '#char-name'), 'New character, not saved');
  const robed = await seen();
  // Hidden without being taken off.
  const eye = '[data-place="clothes"] .ch-eye';
  await page.click(eye);
  assert.equal(await seen(), bare);
  assert.equal(await text(page, eye), 'Show');
  await page.click(eye);
  assert.equal(await seen(), robed);

  // A colour, as it was drawn again, and one of one's own: looked at while it is chosen, one step when it is.
  const colour = (key) => page.click(`#ch-colours [data-key="${key}"]`);
  await colour('clothes0Crimson');
  const red = await seen();
  assert.notEqual(red, robed);
  await colour('clothes0drawn');
  assert.equal(await seen(), robed);
  const own = (type) => page.evaluate((kind) => {
    const box = document.querySelector('#ch-colours .ch-own');
    if (kind === 'input') box.value = '#4080c0';
    box.dispatchEvent(new Event(kind));
  }, type);
  const before = await character(page);
  await own('input');
  assert.notEqual(await seen(), robed, 'the figure follows the colour');
  assert.deepEqual(await character(page), before, 'nothing is chosen yet');
  await own('change');
  assert.deepEqual((await character(page)).wear.clothes.colours, [Form.rampOf('4080c0')]);

  // Back through it all, and forward again.
  for (const want of [robed, red, robed]) {
    await page.keyboard.press('Control+z');
    assert.equal(await seen(), want);
  }
  assert.equal(await text(page, '#status'), 'Undo: Colour of Robe');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z'); // shown, hidden, put on
  assert.equal(await seen(), bare);
  await page.keyboard.press('Control+y');
  assert.equal(await seen(), robed);

  // Random is another character; Take all off leaves the body with its eyes.
  await page.click('#ch-bare');
  assert.equal(await seen(), bare);
  assert.deepEqual(Object.keys((await character(page)).wear), ['eyes']);

  // A part that is not drawn for the animation is said, and is marked in the list.
  await wear('legs', 'trousers');
  assert.equal(await text(page, '#ch-say'), 'Not drawn for Stand yet: Trousers');
  assert.equal(await text(page, '#ch-cards [data-key="trousers"] mark'), 'No Stand');
  await page.click('#ch-animations [data-key="walk"]');
  await still();
  assert.equal(await text(page, '#ch-say'), '', 'all of it shows');

  // The steps' times, in the box and with its arrows.
  assert.equal(await text(page, '#ch-lap'), '200 ms a lap');
  await page.fill('#ch-times li:first-child input', '250');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('ch-lap').textContent === '350 ms a lap');
  await page.fill('#ch-times li:first-child input', '1');
  await page.keyboard.press('Tab');
  assert.equal(await page.inputValue('#ch-times li:first-child input'), '10', 'the least there is');

  // Find, and a place with nothing in it.
  await place('head');
  await page.fill('#ch-find', 'helm');
  assert.deepEqual(await page.$$eval('#ch-cards .ch-card', (l) => l.map((e) => e.dataset.key)), ['helmet']);
  await page.fill('#ch-find', 'zzz');
  assert.equal(await text(page, '#ch-cards'), 'Nothing called “zzz”');
  await place('feet');
  assert.equal(await page.inputValue('#ch-find'), '');
  assert.equal(await text(page, '#ch-cards .ch-none'), 'No parts for Feet yet');
  // The arrows go from card to card and from colour to colour, and Tab past them all.
  await place('head');
  await page.focus('#ch-cards [data-key=" "]');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await settled();
  assert.deepEqual([(await character(page)).wear.head.part, await page.evaluate(() => document.activeElement.dataset.key)], ['hat', 'hat']);
  assert.equal(await page.$$eval('#ch-cards [tabindex="0"]', (l) => l.length), 1);
  assert.deepEqual(errors, []);
});

test('it moves while it is let to, in the time of its steps, and stands still when it is stopped or another mode shows', E2E, async (t) => {
  const { page, errors } = await open(t);
  const now = () => page.$$eval('#ch-times li', (l) => l.findIndex((e) => e.classList.contains('now')));
  const moves = async () => { const first = await now(); return page.waitForFunction((was) => [...document.querySelectorAll('#ch-times li')].findIndex((e) => e.classList.contains('now')) !== was, first, { timeout: 10000 }); };
  assert.equal(await text(page, '#ch-play'), 'Pause');
  await moves();
  await page.click('#ch-play');
  const at = await now();
  await page.waitForTimeout(500); // five steps' time
  assert.equal(await now(), at);
  await page.click('#ch-play');
  await moves();
  await page.click('#mode-edit');
  const left = await now();
  await page.waitForTimeout(500);
  assert.equal(await now(), left, 'nothing is drawn where it is not seen');
  assert.deepEqual(errors, []);
});

test('the menus and the keys are the mode\'s own, and Edit\'s picture is left alone', E2E, async (t) => {
  const { page, errors, wear, menu, settled } = await open(t);
  const items = () => page.$$eval('#menu-file .menu-item, #menu-edit .menu-item', (l) => l.filter((b) => !b.hidden).map((b) => b.id));
  const both = ['btn-project-open', 'btn-close-project', 'btn-settings'];
  assert.deepEqual((await items()).sort(), [...both, 'btn-char-new', 'btn-char-open', 'btn-char-save', 'btn-char-save-as', 'btn-char-export', 'btn-char-undo', 'btn-char-redo'].sort());
  const bars = () => page.$$eval('#menus > details', (l) => l.filter((d) => d.checkVisibility()).map((d) => d.id));
  assert.deepEqual(await bars(), ['menu-file', 'menu-edit', 'menu-help']);
  // Ctrl+N and undo, and Edit's own undo is not reached.
  await wear('clothes', 'robe');
  await page.keyboard.press('Control+n');
  assert.deepEqual(Object.keys((await character(page)).wear), ['eyes']);
  await menu('edit', 'btn-char-undo');
  assert.equal(await page.evaluate(() => document.body.dataset.mode), 'characters', 'a command of Characters stays there');
  assert.deepEqual(Object.keys((await character(page)).wear).sort(), ['clothes', 'eyes']);
  // Edit has its own, and its status line.
  await page.click('#mode-edit');
  assert.ok((await items()).includes('btn-file-open') && !(await items()).some((id) => id.startsWith('btn-char')));
  assert.ok((await bars()).includes('menu-image'));
  await page.keyboard.press('Control+n');
  assert.deepEqual(Object.keys((await character(page)).wear).sort(), ['clothes', 'eyes'], 'the keys are Characters\' only there');
  await page.click('#mode-char');
  await settled();
  assert.match(await text(page, '#status'), /^Undo: New character/);
  assert.deepEqual(errors, []);
});

test('saved in the Characters folder or in the project, opened again, and never written over without a question', E2E, async (t) => {
  const { page, errors, folder, projects, show, wear, menu, seen, still, settled } = await open(t);
  const names = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []), saved = path.join(folder, 'saved');
  const closed = (id) => page.waitForFunction((i) => !document.getElementById(i).open, id);
  await still();
  await wear('clothes', 'robe');
  await page.keyboard.press('Control+s');
  assert.equal(await text(page, '#ch-save-status'), 'Goes in the Characters folder');
  await page.fill('#ch-save-name', '  ');
  await page.click('#ch-save-go');
  assert.equal(await text(page, '#ch-save-status'), 'Give it a name');
  await page.fill('#ch-save-name', 'a/b');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('ch-save-status').classList.contains('error') && /Could not save/.test(document.getElementById('ch-save-status').textContent));
  assert.equal(await page.evaluate(() => document.getElementById('ch-save').open), true, 'the name can be mended');
  await page.fill('#ch-save-name', 'Mira');
  await page.keyboard.press('Enter');
  await closed('ch-save');
  await said(page, '^Saved Mira');
  assert.equal(await text(page, '#char-name'), 'Mira');
  assert.deepEqual(names(saved).length, 1);

  // Saved again where it was: no question.
  await wear('head', 'hat');
  assert.equal(await text(page, '#char-name'), 'Mira, not saved');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => document.getElementById('char-name').textContent === 'Mira');
  const file = path.join(saved, names(saved)[0]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).wear).sort(), ['clothes', 'eyes', 'head']);

  // Another of that name: asked first. Cancel writes nothing.
  await menu('file', 'btn-char-new');
  for (const [answer, left] of [['#btn-replace-no', 3], ['#btn-replace-yes', 1]]) {
    if (!(await page.evaluate(() => document.getElementById('ch-save').open))) await menu('file', 'btn-char-save-as');
    await page.fill('#ch-save-name', 'Mira');
    await page.click('#ch-save-go');
    await page.waitForSelector('#replace-box');
    await page.click(answer);
    await page.waitForFunction(() => !document.getElementById('replace-box'));
    if (answer === '#btn-replace-yes') await closed('ch-save');
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).wear).length, left);
  }

  // Open: a picture of each, the one saved last first, and what cannot be read is said.
  await wear('clothes', 'robe');
  await menu('file', 'btn-char-save-as');
  await page.fill('#ch-save-name', 'Nils');
  await page.keyboard.press('Enter');
  await closed('ch-save');
  const nils = await seen();
  fs.writeFileSync(path.join(saved, 'bad.json'), '{');
  await page.keyboard.press('Control+n');
  await page.keyboard.press('Control+o');
  await page.waitForFunction(() => document.getElementById('ch-open').open);
  assert.deepEqual(await page.$$eval('#ch-open-list .ch-card > span', (l) => l.map((e) => e.textContent)), ['Nils', 'Mira']);
  assert.match(await text(page, '#ch-open-status'), /bad/);
  await page.click('#ch-open-list .ch-card:nth-child(1)');
  assert.equal(await seen(), nils);
  assert.equal(await text(page, '#char-name'), 'Nils');
  await page.keyboard.press('Control+z');
  assert.equal(await text(page, '#char-name'), 'New character', 'Open is a step, and the name goes with it');
  await page.keyboard.press('Control+y');

  // It is as it was left when Bloom is opened again, and is still the one that was saved.
  await wear('beard', 'beard');
  await show();
  await settled();
  assert.deepEqual([await text(page, '#char-name'), Object.keys((await character(page)).wear).length], ['Nils, not saved', 3]);

  // In a project it is saved there, so it asks for a name; nothing new is in the folder.
  const count = names(saved).length;
  await page.evaluate(() => window.kajiba.projects.create('Game'));
  await show('?project=Game');
  await page.keyboard.press('Control+s');
  assert.equal(await text(page, '#ch-save-status'), 'Goes in the project Game');
  await page.keyboard.press('Enter');
  await closed('ch-save');
  const inProject = fs.readdirSync(path.join(projects, 'Game'), { recursive: true }).filter((f) => /Nils/.test(f));
  assert.deepEqual([inProject.length, names(saved).length], [1, count]);
  await page.keyboard.press('Control+o');
  await page.waitForFunction(() => document.getElementById('ch-open').open);
  assert.deepEqual(await page.$$eval('#ch-open-list .ch-card > span', (l) => l.map((e) => e.textContent)), ['Nils']);
  assert.deepEqual(errors, []);
});

// What the rules make of the doll wearing `parts`, read from its drawings and not from the app.
function expected(parts, ids, size) {
  const made = build(Doll.source(), Doll.read), one = (id) => made.find((m) => path.basename(m.folder) === id);
  const library = { bodies: [one('doll').json], parts: made.filter((m) => m.json.kajiba === 'part').map((m) => m.json) };
  const pictures = (now) => (part) => Object.entries(one(part ? part.id : 'doll').sheets).reduce((all, [file, sheet]) => {
    const [animation, kind] = file.replace('.png', '').split('.');
    return animation === 'held' ? { held: sheet } : animation === now ? { ...all, [kind || 'sheet']: sheet } : all;
  }, {});
  const who = parts.reduce((c, [slot, part]) => Form.wear(c, slot, part), Form.fresh(library, 'doll'));
  return Export.lay(ids.map((id) => { const f = Form.dress(library, who, id, pictures(id)); return { id, ms: library.bodies[0].animations[id].ms, sheet: Stack.stack(f.body, f.worn) }; }), size).sheet;
}
// A PNG file's pixels, read by the page.
const pixels = (page, file) => page.evaluate(async (data) => {
  const picture = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height }), g = canvas.getContext('2d');
  g.drawImage(picture, 0, 0);
  return { width: picture.width, height: picture.height, data: [...g.getImageData(0, 0, picture.width, picture.height).data] };
}, fs.readFileSync(file).toString('base64'));
const same = (a, b, what) => { assert.deepEqual([a.width, a.height], [b.width, b.height], what); assert.ok(a.data.every((v, i) => v === b.data[i]), what + ': the pixels'); };

test('exported for a game: each kind of file, pixel for pixel what the rules give, in a folder of its own', E2E, async (t) => {
  const { page, errors, dir, projects, show, wear, menu, answer } = await open(t);
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  await answer([out]);
  await wear('clothes', 'robe');
  await wear('right', 'staff');
  const box = async () => { await menu('file', 'btn-char-export'); await page.waitForFunction(() => document.getElementById('ch-export').open); };
  const go = async () => { await page.click('#ch-export-go'); await page.waitForFunction(() => !document.getElementById('ch-export').open); };
  const files = (folder) => fs.readdirSync(folder).sort();

  await box();
  assert.equal(await page.inputValue('#ch-export-cell'), '32');
  assert.equal(await text(page, '#ch-export-size'), '64 × 256 pixels');
  await go();
  assert.match(await text(page, '#status'), /^Exported 2 files to /);
  const first = path.join(out, files(out)[0]);
  assert.deepEqual(files(first), ['New character.json', 'New character.png']);
  same(await pixels(page, path.join(first, 'New character.png')), expected([['clothes', 'robe'], ['right', 'staff']], ['stand', 'walk'], 32), 'the sheet');
  const json = JSON.parse(fs.readFileSync(path.join(first, 'New character.json'), 'utf8'));
  assert.equal(json.meta.image, 'New character.png');

  // Redot, only the walk, with a time of its own.
  await page.click('#ch-animations [data-key="walk"]');
  await page.fill('#ch-times li:first-child input', '150');
  await page.keyboard.press('Enter');
  await box();
  await page.selectOption('#ch-export-for', 'redot');
  await page.click('#ch-export-animations label:first-child input');
  assert.equal(await text(page, '#ch-export-size'), '64 × 128 pixels');
  await go();
  assert.equal(files(out).length, 2, 'a folder for each time');
  const redot = path.join(out, files(out)[1]);
  assert.deepEqual(files(redot), ['New character.png', 'New character.tres']);
  const tres = fs.readFileSync(path.join(redot, 'New character.tres'), 'utf8');
  assert.deepEqual([/"duration": 1\.5/.test(tres), /walk_down/.test(tres), /stand/.test(tres)], [true, true, false]);

  // RPG Maker: both animations or none, three pictures wide.
  await box();
  await page.click('#ch-export-animations label:first-child input');
  const ticks = () => page.$$eval('#ch-export-animations input', (l) => l.map((b) => [b.checked, b.disabled]));
  await page.selectOption('#ch-export-for', 'rpg');
  assert.deepEqual(await ticks(), [[true, true], [true, true]]);
  await page.selectOption('#ch-export-for', 'png');
  assert.deepEqual(await ticks(), [[false, false], [true, false]], 'what was ticked before is again');
  await page.selectOption('#ch-export-for', 'rpg');
  await page.selectOption('#ch-export-cell', '48');
  assert.equal(await text(page, '#ch-export-size'), '144 × 192 pixels');
  await go();
  assert.deepEqual(files(path.join(out, files(out)[2])), ['$New character.png']);

  // A sheet for each part, into the project when there is one.
  await page.evaluate(() => window.kajiba.projects.create('Game'));
  await show('?project=Game');
  await box();
  await page.selectOption('#ch-export-sheet', 'parts');
  assert.equal(await text(page, '#ch-export-size'), '4 sheets of 64 × 256 pixels');
  await go();
  const there = fs.readdirSync(path.join(projects, 'Game'), { recursive: true }).filter((f) => /\.png$/.test(f)).map((f) => path.basename(f)).sort();
  assert.deepEqual(there, ['body', 'clothes', 'eyes', 'right'].map((id) => `New character ${id}.png`));

  // A part that is not drawn for Stand: the box says so, and RPG Maker, which needs it, is stopped.
  await wear('legs', 'trousers');
  await box();
  assert.equal(await text(page, '#ch-export-animations label:first-child'), 'Stand: not drawn for Trousers yet');
  assert.deepEqual(await page.$$eval('#ch-export-animations input', (l) => l.map((b) => [b.checked, b.disabled])), [[false, true], [true, false]]);
  await page.selectOption('#ch-export-for', 'rpg');
  assert.deepEqual([await text(page, '#ch-export-size'), await page.isDisabled('#ch-export-go')], ['RPG Maker needs Stand and Walk', true]);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

test('without a library it says where one goes, and reads it when the folder is chosen in Settings', E2E, async (t) => {
  const { page, errors, dir, folder, answer } = await open(t, { library: false });
  assert.ok((await text(page, '#ch-empty-text')).includes(folder));
  assert.deepEqual(await page.$$eval('#btn-char-save, #btn-char-export, #btn-char-new, #ch-random', (l) => l.map((b) => b.disabled)), [true, true, true, true]);
  for (const key of ['Control+s', 'Control+n', 'Control+Shift+e']) await page.keyboard.press(key);
  assert.equal(await page.evaluate(() => !!document.querySelector('dialog[open]')), false, 'there is nothing to save or export');
  const other = path.join(dir, 'other');
  writeLibrary(other);
  await answer([other]);
  await page.click('#ch-empty-settings');
  await page.waitForFunction(() => document.activeElement.dataset.folder === 'charactersRoot');
  await page.keyboard.press('Enter');
  await page.waitForFunction((want) => document.getElementById('kajiba-settings').textContent.includes(want), other);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('ch-empty').hidden && window.BloomCharacters.settled());
  assert.equal((await character(page)).body, 'doll');
  assert.deepEqual(Object.keys((await character(page)).wear), ['eyes']);
  assert.deepEqual(errors, []);
});

test('a time box and the history: undo takes back what is half typed, then the step; a click beside it counts', E2E, async (t) => {
  const { page, errors, settled, wear } = await open(t);
  await wear('clothes', 'robe');
  const box = '#ch-times li:first-child input', now = async () => [await page.inputValue(box), ((await character(page)).times.walk || [])[0]];
  await page.click('#ch-animations [data-key="walk"]');
  await settled();
  const type = async (digits) => { await page.click(box); await page.keyboard.press('Control+a'); await page.keyboard.type(digits); };
  await type('250');
  await page.keyboard.press('Enter');
  assert.deepEqual(await now(), ['250', 250]);
  await page.keyboard.type('1');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await now(), ['250', 250], 'only what was half typed');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await now(), ['100', undefined]);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await now(), ['250', 250]);
  // Five presses of the arrow are one step.
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
  assert.deepEqual(await now(), ['300', 300]);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await now(), ['250', 250]);
  // Half typed, then a click: the number counts and so does the click, on a colour and on an animation.
  await type('400');
  await page.click('#ch-colours [data-key="clothes0Crimson"]');
  assert.deepEqual([await now(), !!(await character(page)).wear.clothes.colours[0]], [['400', 400], true]);
  await type('500');
  await page.click('#ch-animations [data-key="stand"]');
  await settled();
  assert.deepEqual([(await character(page)).times.walk[0], await page.getAttribute('#ch-animations [data-key="stand"]', 'aria-pressed')], [500, 'true']);
  assert.deepEqual(errors, []);
});

test('the focus is where it was when a box closes, and the one that opens has it on the first character', E2E, async (t) => {
  const { page, errors, wear, folder, menu } = await open(t);
  const focus = () => page.evaluate(() => { const e = document.activeElement; return e.id || e.dataset.key || (e.closest('[id]') || e).id; });
  await wear('clothes', 'robe');
  for (const id of ['btn-char-save-as', 'btn-char-export', 'btn-char-open']) {
    await page.focus('#ch-find');
    await page.click('#menu-file > summary');
    await page.click('#' + id);
    await page.waitForFunction(() => document.querySelector('dialog[open]'));
    await page.keyboard.press('Escape');
    assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY', id);
  }
  for (const [at, want] of [['#ch-colours [data-key="clothes0Crimson"]', 'clothes0Crimson'], ['#ch-times li:first-child input', 'ch-times']]) {
    await page.focus(at);
    await page.keyboard.press('Control+Shift+s');
    await page.waitForFunction(() => document.getElementById('ch-save').open);
    await page.keyboard.press('Escape');
    assert.equal(await focus(), want);
  }
  // So many that the list scrolls.
  fs.mkdirSync(path.join(folder, 'saved'));
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(folder, 'saved', 'C' + i + '.json'), JSON.stringify({ ...(await character(page)), name: 'C' + i }));
  await menu('file', 'btn-char-open');
  await page.waitForFunction(() => document.getElementById('ch-open').open && document.activeElement.className === 'ch-card');
  assert.deepEqual(errors, []);
});

test('another Characters folder: a character of the same name in it is asked about before it is written over', E2E, async (t) => {
  const { page, errors, dir, wear, settled, answer } = await open(t);
  const other = path.join(dir, 'other'), saved = path.join(other, 'saved', 'Mira.json');
  await wear('clothes', 'robe');
  await page.keyboard.press('Control+s');
  await page.fill('#ch-save-name', 'Mira');
  await page.keyboard.press('Enter');
  await said(page, '^Saved Mira');
  writeLibrary(other);
  fs.mkdirSync(path.dirname(saved));
  const theirs = JSON.stringify({ ...Form.fresh({ parts: [] }, 'doll'), name: 'Mira' });
  fs.writeFileSync(saved, theirs);
  await answer([other]);
  await page.evaluate(() => window.KajibaSettings.revealFolder('charactersRoot'));
  await page.waitForFunction(() => document.activeElement.dataset.folder === 'charactersRoot');
  await page.keyboard.press('Enter');
  await page.waitForFunction((want) => document.getElementById('kajiba-settings').textContent.includes(want), other);
  await page.keyboard.press('Escape');
  await settled();
  await wear('head', 'hat');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => document.getElementById('ch-save').open);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#replace-box');
  await page.click('#btn-replace-no');
  assert.equal(fs.readFileSync(saved, 'utf8'), theirs);
  assert.deepEqual(errors, []);
});

test('a part that cannot be read, or is gone, is said under the figure and in the Export box, and nothing is exported without it', E2E, async (t) => {
  const { page, errors, folder, wear, menu, show, settled } = await open(t);
  fs.writeFileSync(path.join(folder, 'parts', 'doll', 'hat', 'walk.png'), 'no picture');
  await wear('head', 'hat');
  await page.click('#ch-animations [data-key="walk"]');
  await settled();
  assert.equal(await text(page, '#ch-say'), 'Its pictures cannot be read: Hat');
  assert.equal(await page.$eval('[data-place="head"] .ch-worn', (e) => e.classList.contains('ch-warn')), true);
  const why = async () => { await menu('file', 'btn-char-export'); await page.waitForFunction(() => document.getElementById('ch-export').open); await settled(); const got = [await text(page, '#ch-export-size'), await page.isDisabled('#ch-export-go')]; await page.keyboard.press('Escape'); return got; };
  assert.deepEqual(await why(), ['Its pictures cannot be read: Hat. Take it off or hide it to export', true]);
  await page.click('[data-place="head"] .ch-eye');
  await settled();
  assert.equal(await text(page, '#ch-say'), '');
  assert.equal((await why())[1], false, 'hidden, it is not missed');
  await page.click('[data-place="head"] .ch-eye');
  fs.rmSync(path.join(folder, 'parts', 'doll', 'hat'), { recursive: true });
  await show();
  assert.equal(await text(page, '#ch-say'), 'Not in the library: hat');
  assert.deepEqual(await why(), ['Not in the library: hat. Take it off or hide it to export', true]);
  // The body itself: nothing of the figure before it stays.
  await wear('head', null);
  fs.writeFileSync(path.join(folder, 'bodies', 'doll', 'walk.png'), 'no picture');
  await show();
  assert.equal(await text(page, '#ch-say'), 'Its pictures cannot be read: Doll');
  assert.match((await why())[0], /cannot be read: Doll/);
  assert.deepEqual(errors, []);
});

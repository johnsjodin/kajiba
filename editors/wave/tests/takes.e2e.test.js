'use strict';
// The takes of a sampler's sound and of a drum's (round robin, Kajiba's docs/wave-takes.md) in Sound, in the real app: the row before
// Sound with the arrows, "Take 2 of 3", Add take and Delete take, and what of a sound is the chosen take's. The rules are tested in
// take-choice.test.js and takes.test.js, and how they play in engine/takes.test.js. The example in help.html is tried here too.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');

test('takes in Sound', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await sizePage(app, page);
  const { now, settled, open, pick, grab, ...on } = soundPage(page);
  // A new sound in the project, once the lists have been drawn with it.
  const sound = async (name) => { const id = await on.sound(name); await now(); return id; };

  // What the take row says and which of its buttons are off; the chosen part as [its sound, its takes' sounds], by name.
  const drawn = async (fn, given) => { await now(); return page.evaluate(fn, given); };
  const row = (kind) => drawn((k) => ({
    said: document.getElementById(k + '-take').textContent,
    off: ['back', 'next', 'add', 'remove'].filter((one) => document.getElementById(k + '-take-' + one).disabled),
    sound: document.getElementById(k + '-sound').selectedOptions[0].text,
  }), kind);
  const part = (kind) => page.evaluate((k) => {
    const { WaveApp: App, WaveParts } = window, at = App.chosen(), one = WaveParts.partAt(App.track(), k === 'pad' ? at : { ...at, pad: null });
    const name = (id) => (App.soundById(id) || { name: '?' }).name;
    return { own: name(one.sound), takes: (one.takes || []).map((take) => name(take.sound)), part: one };
  }, kind);
  const tooLarge = () => drawn(() => [...document.querySelectorAll('#instrument, #cards, .card, .card-body, .card-body > *, .setting, .takes')]
    .filter((el) => el.checkVisibility() && !el.matches('.zones, .wave-box, .layers') && (el.scrollWidth > el.clientWidth + 1) && getComputedStyle(el).display !== 'inline')
    .map((el) => `${el.id || el.className}: ${el.scrollWidth} in ${el.clientWidth}`));

  await t.test('a sampler\'s sound has one take: the row says so, and only Add take is on', async () => {
    await open('sampler');
    const first = await sound('First violin.wav');
    await page.selectOption('#zone-sound', String(first));
    assert.deepEqual(await row('zone'), { said: '1 take', off: ['back', 'next', 'remove'], sound: 'First violin.wav' });
    assert.equal(await page.getAttribute('#zone-edit', 'class'), 'ic-only ic-scissors', 'Edit sound is an icon on the sampler\'s row');
    assert.match(await page.getAttribute('#zone-take', 'title'), /^It has one take: its own sound/);
    // The row does not move as the numbers grow, up to the most a sound can have.
    const width = (text) => page.evaluate((said) => {
      const el = document.getElementById('zone-take'), was = el.textContent;
      el.textContent = said;
      const { width: wide } = el.getBoundingClientRect();
      el.textContent = was;
      return wide;
    }, text);
    assert.equal(await width('Take 17 of 17'), await width('1 take'));
    assert.deepEqual(await tooLarge(), []);
  });

  await t.test('Add take adds another recording last and shows it; the zone\'s button says how many', async () => {
    const second = await sound('Second violin.wav'), third = await sound('Third violin with a very long name to see that the row still fits.wav');
    await pick('#zone-take-add', String(second));
    let s = await now();
    assert.equal(s.status, 'Added take 2: Second violin.wav. Each note plays one of the 2 takes at random, never the one before');
    assert.deepEqual(await row('zone'), { said: 'Take 2 of 2', off: [], sound: 'Second violin.wav' });
    await pick('#zone-take-add', String(third));
    s = await now();
    assert.equal(s.at.take, 2);
    assert.deepEqual((await part('zone')).takes, ['Second violin.wav', 'Third violin with a very long name to see that the row still fits.wav']);
    assert.equal(await page.textContent('#instrument .zone small'), 'C-1 to G9, 3 takes');
    assert.deepEqual(await tooLarge(), [], 'the row fits in the card with a long name');
  });

  await t.test('the arrows go to the take before and after, round', async () => {
    await page.click('#zone-take-back');
    assert.deepEqual(await row('zone'), { said: 'Take 2 of 3', off: [], sound: 'Second violin.wav' });
    assert.equal(await page.getAttribute('#zone-take-back', 'title'), 'The take before (Take 1)');
    await page.click('#zone-take-next');
    await page.click('#zone-take-next');
    assert.deepEqual(await row('zone'), { said: 'Take 1 of 3', off: [], sound: 'First violin.wav' });
    await page.click('#zone-take-back');
    assert.equal((await row('zone')).said, 'Take 3 of 3');
  });

  await t.test('Loop, Level and Tune are the chosen take\'s, and Reverse is the sound\'s', async () => {
    await page.click('#zone-take-back');
    assert.equal((await now()).at.take, 1);
    await page.check('#set-zone-loop-on');
    await page.check('#set-zone-reverse');
    await page.focus('#set-zone-level');
    await page.keyboard.press('ArrowDown');
    await page.focus('#zone-fade');
    await page.keyboard.press('ArrowRight');
    await settled();
    const { part: zone } = await part('zone');
    assert.deepEqual([zone.loop.on, zone.takes[0].loop.on, zone.takes[1].loop.on], [false, true, false]);
    assert.ok(zone.takes[0].loop.fade > 0, 'Crossfade went up in take 2');
    assert.deepEqual([zone.loop.fade, zone.takes[1].loop.fade], [0, 0]);
    assert.deepEqual([zone.level, zone.takes[1].level], [1, 1]);
    assert.ok(zone.takes[0].level < 1, 'Level went down in take 2');
    assert.equal(zone.reverse, true);
    await page.click('#zone-take-back');
    assert.deepEqual([(await row('zone')).said, (await part('zone')).part.loop.on], ['Take 1 of 3', false]);
    assert.deepEqual([await page.isChecked('#set-zone-loop-on'), await page.isChecked('#set-zone-reverse')], [false, true]);
  });

  await t.test('Sound and the lines are the chosen take\'s', async () => {
    const other = await sound('Viola.wav');
    await page.click('#zone-take-next');
    await page.selectOption('#zone-sound', String(other));
    assert.equal((await now()).status, 'Take 2 plays Viola.wav now');
    assert.deepEqual(await part('zone').then(({ own, takes }) => [own, takes]), ['First violin.wav', ['Viola.wav', 'Third violin with a very long name to see that the row still fits.wav']]);
    await grab('#zone-start', 60, 0);
    const { part: zone } = await part('zone');
    assert.ok(zone.takes[0].start > 0, 'the take\'s start moved');
    assert.equal(zone.start, 0, 'the sound\'s own did not');
  });

  await t.test('Delete take takes the shown one away; the first one\'s place goes to the next, and Undo brings it back', async () => {
    await page.click('#zone-take-back');
    assert.equal((await row('zone')).said, 'Take 1 of 3');
    await page.click('#zone-take-remove');
    const s = await now();
    assert.equal(s.status, 'Deleted take 1 (First violin.wav). The other 2 takes stay');
    assert.deepEqual(await row('zone'), { said: 'Take 1 of 2', off: [], sound: 'Viola.wav' });
    await page.keyboard.press('Control+z');
    assert.deepEqual(await row('zone'), { said: 'Take 1 of 3', off: [], sound: 'First violin.wav' });
    // Down to one: the row says so again, and the keyboard goes to Sound when Delete take turns itself off.
    await page.click('#zone-take-next');
    await page.click('#zone-take-remove');
    assert.equal((await row('zone')).said, 'Take 2 of 2');
    await settled(); // (the app lets go of the keyboard after a click)
    await page.focus('#zone-take-remove');
    await page.keyboard.press('Enter');
    assert.deepEqual(await row('zone'), { said: '1 take', off: ['back', 'next', 'remove'], sound: 'First violin.wav' });
    assert.equal((await now()).focus, 'zone-sound');
    assert.equal((await now()).status, 'Deleted take 2 (Third violin with a very long name to see that the row still fits.wav). It plays First violin.wav in every note now');
    assert.equal(await page.textContent('#instrument .zone small'), 'C-1 to G9');
  });

  await t.test('another sound of the sampler shows its own take', async () => {
    await page.keyboard.press('Control+z');
    await page.click('#zone-take-next');
    assert.equal((await now()).at.take, 1);
    await pick('#zone-add', String(await sound('Cello.wav')));
    assert.deepEqual(await row('zone'), { said: '1 take', off: ['back', 'next', 'remove'], sound: 'Cello.wav' });
    await page.click('#instrument .zone >> nth=0');
    assert.equal((await row('zone')).said, 'Take 1 of 2');
  });

  await t.test('Add take\'s list closes in another mode, where it would add to what is not seen', async () => {
    await page.click('#zone-take-add');
    assert.equal(await page.isVisible('#pick-menu'), true);
    await page.keyboard.press('F3');
    await now();
    assert.deepEqual([await page.isHidden('#pick-menu'), await page.getAttribute('#zone-take-add', 'aria-expanded')], [true, 'false'], 'UX review 2026-12-08, M5');
    await page.keyboard.press('F4');
    await now();
  });

  await t.test('Add take is off at the most takes a sound can have, and says why', async () => {
    await page.evaluate(() => {
      const at = window.WaveApp.chosen(), { MOST_TAKES } = window.WaveParts;
      window.WaveApp.changeSong('test', (s) => window.WaveParts.changeZone(s, at, (zone) => ({ takes: Array.from({ length: MOST_TAKES - 1 }, () => zone.takes[0]) })));
    });
    assert.deepEqual(await row('zone'), { said: 'Take 1 of 17', off: ['add'], sound: 'First violin.wav' });
    assert.equal(await page.getAttribute('#zone-take-add', 'title'), 'Add take: a sound can have 17 takes, and this one has them all', 'UX review 2026-12-08, L6');
    await page.keyboard.press('Control+z');
    assert.deepEqual((await row('zone')).off, []);
  });

  await t.test('a long name is cut in its middle in Sound and in Add take\'s list, where takes of the same thing differ (UX review 2026-12-08, L8)', async () => {
    const long = 'Snare_top-mic_close_room_far_', rr1 = await sound(long + 'rr1.wav'), rr2 = await sound(long + 'rr2.wav');
    await page.selectOption('#zone-sound', String(rr1));
    await page.locator('#zone-sound').blur();
    // Sound shows "Snare_top-...…_rr1.wav" beside its arrow (how much fits is seen in a picture: KAJIBA_SHOT); its hover text and
    // what it is have the whole name.
    const seen = () => drawn(() => {
      const list = document.getElementById('zone-sound'), [one] = list.selectedOptions;
      return { label: one.label, text: one.text, labelled: [...list.options].filter((o) => o.hasAttribute('label')).length, title: list.title.startsWith(one.text + '. ') };
    });
    const shown = await seen();
    if (process.env.KAJIBA_SHOT) await page.screenshot({ path: process.env.KAJIBA_SHOT, clip: await page.locator('#zone-sound').evaluate((el) => { const b = el.parentElement.getBoundingClientRect(); return { x: b.x, y: b.y - 4, width: b.width, height: b.height + 8 }; }) });
    assert.match(shown.label, /^Snar.*…_rr1\.wav$/);
    assert.deepEqual({ ...shown, label: undefined }, { label: undefined, text: long + 'rr1.wav', labelled: 1, title: true });
    // Open, the list has the whole names; left, the chosen one is cut again.
    await page.focus('#zone-sound');
    await page.dispatchEvent('#zone-sound', 'pointerdown');
    assert.equal((await seen()).labelled, 0);
    // (Drawn again while it is open, it still has them.)
    await page.evaluate(() => window.WaveApp.showCompose()); // (all of Sound, with the next picture)
    assert.equal((await seen()).labelled, 0);
    await page.locator('#zone-sound').blur();
    assert.equal((await seen()).labelled, 1);
    await page.focus('#zone-sound');
    await page.dispatchEvent('#zone-sound', 'keydown', { key: 'ArrowDown', altKey: true }); // (Alt+Down opens it on Windows)
    assert.equal((await seen()).labelled, 0);
    await page.locator('#zone-sound').blur();
    // Shown again after another mode, where it had no width, it is cut as before.
    await page.keyboard.press('F3');
    await now();
    await page.keyboard.press('F4');
    assert.equal((await seen()).label, shown.label);
    // Drawn again with nothing changed, no label is written.
    await page.evaluate(() => {
      window.labelsWritten = 0;
      new MutationObserver((records) => { window.labelsWritten += records.length; }).observe(document.getElementById('zone-sound'), { subtree: true, attributeFilter: ['label'] });
      window.WaveApp.showCompose();
    });
    await now();
    assert.equal(await page.evaluate(() => window.labelsWritten), 0);
    // In Add take's list the end of each name is seen, inside its row, and the row is the whole name to read and to type.
    await page.click('#zone-take-add');
    const ends = await page.$$eval('#pick-menu [role="menuitem"]', (all) => all.filter((item) => item.textContent.startsWith('Snare_top')).map((item) => {
      const box = item.getBoundingClientRect(), end = item.querySelector('.cut > :last-child').getBoundingClientRect();
      return [end.right <= box.right && end.width > 0 && item.querySelector('.cut > :last-child').textContent, item.title === item.textContent];
    }));
    assert.deepEqual(ends, [['_rr1.wav', true], ['_rr2.wav', true]]);
    assert.ok(await page.getByRole('menuitem', { name: long + 'rr2.wav', exact: true }).isVisible(), 'its name is the whole name');
    await page.keyboard.press('Escape');
    assert.ok(rr2);
  });

  // The example in help.html, click by click: Snare, its Source Sound, and the first recording (UX review 2026-12-08, L1: the help
  // left out Sound).
  await t.test('a drum\'s takes: three recordings of a snare, and the lines of the second', async () => {
    await open('drums');
    const ids = [await sound('Snare 1.wav'), await sound('Snare 2.wav'), await sound('Snare 3.wav')];
    await page.click('#pad-list .pick >> nth=1');
    await page.click('#set-pad-source >> text=Sound');
    await page.selectOption('#pad-sound', String(ids[0]));
    assert.deepEqual(await row('pad'), { said: '1 take', off: ['back', 'next', 'remove'], sound: 'Snare 1.wav' });
    assert.equal(await page.getAttribute('#pad-edit', 'class'), 'ic-text ic-scissors', 'a drum\'s card has room for the words');
    await pick('#pad-take-add', String(ids[1]));
    assert.deepEqual(await row('pad'), { said: 'Take 2 of 2', off: [], sound: 'Snare 2.wav' });
    assert.equal((await now()).status, 'Added take 2: Snare 2.wav. Each hit plays one of the 2 takes at random, never the one before');
    assert.match(await page.getAttribute('#pad-take', 'title'), /Sound and the lines below are this take's$/, 'a drum\'s take has no Loop, Level or Tune');
    await pick('#pad-take-add', String(ids[2]));
    assert.equal((await row('pad')).said, 'Take 3 of 3');
    assert.match(await page.getAttribute('#pad-list li.chosen .pick', 'title'), /^Snare: Snare 1\.wav \(3 takes\)\. /, 'the drum list says it too (UX review 2026-12-08, L4)');
    await page.click('#pad-take-back');
    assert.deepEqual(await row('pad'), { said: 'Take 2 of 3', off: [], sound: 'Snare 2.wav' });
    await grab('#pad-start', 60, 0);
    const { part: clip } = await part('pad');
    assert.deepEqual([clip.start, clip.takes[0].start > 0, clip.takes[1].start], [0, true, 0]);
    assert.deepEqual(await tooLarge(), []);
  });

  await t.test('an edit that moved the lines of take 2 is said of take 2, shown when the drum is chosen, and looked at there (UX review 2026-12-08, L2)', async () => {
    // As the review did it: Edit sound on take 2, and its start cut away in Edit.
    const { part: before } = await part('pad');
    await page.click('#pad-edit');
    await page.waitForFunction(() => window.AudioEditor.state.mode === 'edit');
    await page.evaluate((end) => { window.before = window.AudioEditor.state.doc; window.AudioEditor.select(0, end); }, before.takes[0].start + 1000);
    await page.click('#btn-delete');
    await page.waitForFunction(() => window.AudioEditor.state.doc !== window.before && !window.AudioEditor.state.busy);
    await page.keyboard.press('F4');
    // What the drum list's and the layer button's hover texts say was moved.
    const card = () => drawn(() => {
      const note = document.getElementById('pad-seen').closest('.moved'), copy = document.getElementById('pad-copy').closest('.setting');
      const said = (el) => (el.title.match(/An edit moved ([^:]+): look at them/) || [])[1] || false;
      const layer = [...document.querySelectorAll('.layers .layer.chosen')].find((el) => el.checkVisibility());
      return { take: document.getElementById('pad-take').textContent, note: note.checkVisibility() && note.textContent.replace('Looks right', '').trim(), copy: copy.checkVisibility(), list: said(document.querySelector('#pad-list li.chosen .pick')), layer: said(layer) };
    });
    const marked = { take: 'Take 2 of 3', note: 'An edit moved the lines of take 2.', copy: false, list: 'the lines of take 2', layer: 'the lines of take 2' };
    const seen = { note: false, copy: true, list: false, layer: false };
    assert.deepEqual(await card(), marked);
    // Take 1's lines were not moved: no note there.
    await page.click('#pad-take-back');
    assert.deepEqual(await card(), { ...marked, take: 'Take 1 of 3', note: false, copy: true });
    // Another drum and back: the take to look at is shown.
    await page.click('#pad-list .pick >> nth=0');
    await page.click('#pad-list .pick >> nth=1');
    assert.deepEqual(await card(), marked);
    // A line of it dragged is looked at too, and undo marks it again.
    await grab('#pad-start', 20, 0);
    assert.deepEqual(await card(), { ...marked, ...seen });
    await page.keyboard.press('Control+z');
    assert.deepEqual(await card(), marked);
    // Take 3's lines moved too: the texts say both, and Looks right on take 2 goes on to take 3 and says so.
    await page.evaluate(() => {
      const { WaveApp: App, WaveParts } = window;
      App.changeSong('x', (s) => WaveParts.changePadLayer(s, App.chosen(), ({ clip }) => ({ clip: { ...clip, takes: clip.takes.map((one, i) => (i === 1 ? { ...one, moved: true } : one)) } })));
    });
    const both = 'the lines of takes 2 and 3';
    assert.deepEqual(await card(), { ...marked, note: `An edit moved ${both}.`, list: both, layer: both });
    await page.click('#pad-seen');
    const third = 'the lines of take 3';
    assert.deepEqual(await card(), { ...marked, take: 'Take 3 of 3', note: `An edit moved ${third}.`, list: third, layer: third });
    assert.equal(await page.textContent('#status'), 'An edit moved the lines of take 3 too: listen, and look at them');
    // Looks right is for it; then nothing is marked.
    await page.click('#pad-seen');
    assert.deepEqual(await card(), { ...marked, take: 'Take 3 of 3', ...seen });
    assert.deepEqual(await page.evaluate(() => window.WaveParts.movedAt(window.WaveApp.track(), window.WaveApp.chosen())), []);
  });

  await t.test('a drum with takes does not offer No sound, and says why; with one take it does (John, 2026-12-08)', async () => {
    const none = () => drawn(() => {
      const list = document.getElementById('pad-sound'), one = list.querySelector('option[value="0"]');
      return { take: document.getElementById('pad-take').textContent, offered: !one.hidden && !one.disabled, why: /No sound is for a drum with one take/.test(list.title), chosen: list.selectedOptions[0].text };
    });
    const before = await none();
    assert.deepEqual({ ...before, chosen: '' }, { take: 'Take 3 of 3', offered: false, why: true, chosen: '' });
    // A take that has no sound (as a file can have it) is still shown as having none.
    await page.evaluate(() => {
      const { WaveApp: App, WaveParts } = window, n = App.chosen().take - 1;
      App.changeSong('x', (s) => WaveParts.changePadLayer(s, App.chosen(), ({ clip }) => ({ clip: { ...clip, takes: clip.takes.map((one, i) => (i === n ? { ...one, sound: 0 } : one)) } })));
    });
    assert.deepEqual(await none(), { ...before, chosen: 'No sound' });
    await page.keyboard.press('Control+z');
    assert.deepEqual(await none(), before);
    await page.click('#pad-take-remove');
    await page.click('#pad-take-remove');
    assert.deepEqual({ ...(await none()), chosen: '' }, { take: '1 take', offered: true, why: false, chosen: '' });
  });

  await t.test('a sampler\'s sound button says which of its takes an edit moved the lines in', async () => {
    await open('sampler');
    const first = await sound('Low cello.wav'), second = await sound('High cello.wav');
    await page.selectOption('#zone-sound', String(first));
    await pick('#zone-take-add', String(second));
    await page.evaluate(() => {
      const { WaveApp: App, WaveParts } = window;
      App.changeSong('x', (s) => WaveParts.changeZone(s, App.chosen(), (zone) => ({ takes: zone.takes.map((one) => ({ ...one, moved: true })) })));
    });
    const titles = () => drawn(() => ['.zones .zone.chosen', '.layers .layer.chosen'].map((selector) => [...document.querySelectorAll(selector)].find((el) => el.checkVisibility()).title));
    const [zone, layer] = await titles();
    assert.match(zone, /^Low cello\.wav, over .*, 2 takes\. An edit moved the lines of take 2: look at them$/);
    assert.match(layer, /An edit moved the lines of a sound in it: look at them$/);
    // Its note stays in the card on one line, whole when it says two takes, cut when it says many; what to do is its hover text
    // (UX review 2026-12-08, L7: two lines went 9 px below the card).
    await page.click('#zone-take-next');
    await page.evaluate(() => { const { WaveApp: App, WaveParts } = window; App.changeSong('x', (s) => WaveParts.changeZone(s, { ...App.chosen(), take: 0 }, () => ({ moved: true }))); });
    const note = () => drawn(() => {
      const one = document.getElementById('zone-seen').closest('.moved'), [, said] = one.children, card = one.closest('.card'), lines = document.createRange();
      lines.selectNodeContents(said);
      // (Lines are counted where it is whole; cut, a range has a box for the ellipsis too, so its height is compared.)
      return { said: said.textContent, title: said.title, lines: lines.getClientRects().length, high: said.getBoundingClientRect().height, cut: said.scrollWidth > said.clientWidth, inside: one.getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom };
    });
    const two = 'An edit moved the lines of takes 1 and 2.';
    const whole = await note();
    assert.deepEqual({ ...whole, high: 0 }, { said: two, title: two + ' Listen, and look at them. Looks right when they are right', lines: 1, high: 0, cut: false, inside: true });
    assert.equal(await page.getAttribute('#zone-seen', 'class'), 'ic-only ic-check');
    assert.match(await page.getAttribute('#zone-seen', 'title'), /^Looks right: /);
    await page.evaluate((more) => { const { WaveApp: App, WaveParts } = window; App.changeSong('x', (s) => WaveParts.changeZone(s, App.chosen(), (zone) => ({ takes: [...zone.takes, ...more.map((sound) => ({ ...zone.takes[0], sound }))] }))); }, Array(10).fill(first));
    const many = await note();
    assert.deepEqual({ high: many.high, cut: many.cut, inside: many.inside }, { high: whole.high, cut: true, inside: true });
    assert.equal(many.said, 'An edit moved the lines of takes 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 12.');
  });

  assert.deepEqual(errors, []);
});

'use strict';
// Each button that is filled with the accent shows when it has the keyboard, in every mode and box: a line of the accent on
// it is not seen. It is measured in pixels, since the rule for it has been there without being seen three times (2026-11-29).
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');
const ringOf = require('./ring.js');

test('one sees where the keyboard is on every button that is filled', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  page.setDefaultTimeout(5000);
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.evaluate(() => window.AudioEditor.ready);
  await sizePage(app, page);
  const { now, sound, open } = soundPage(page);
  const places = {
    'Sound, Chop': async () => {
      await open('drums');
      await sound('a.wav');
      await page.click('#btn-chop');
    },
    'Sound, a synth': () => open('synth'),
    'Compose, the Merge box': async () => {
      await page.keyboard.press('F3');
      await page.evaluate(() => { const { WaveApp: App } = window; App.changeSong('test', (s) => window.WaveSong.setNotes(s, 2, s.tracks[0].id, [{ start: 0, length: 100, key: 60, strength: 1 }])); });
      await page.click('#btn-merge');
    },
    Mix: () => page.keyboard.press('F5'),
    Edit: () => page.keyboard.press('F2'),
  };
  const seen = new Set();
  for (const [name, go] of Object.entries(places)) {
    await t.test(name, async () => {
      await go();
      await now();
      const all = page.locator('body > :not(header) >> :is(button.primary, button[aria-pressed="true"]) >> visible=true');
      for (let i = 0; i < await all.count(); i++) {
        const el = all.nth(i), id = await el.evaluate((one) => one.id || one.textContent);
        if (await el.isDisabled()) continue;
        seen.add(id);
        const pixels = await ringOf(page, el);
        assert.ok(pixels > 100, id + ': ' + pixels);
        await now();
        if (name.endsWith('box') && !await page.isVisible('#merge-box')) await page.click('#btn-merge');
      }
    });
  }
  // A tick box showed its ring only when the keyboard had brought it there (UX review 2026-12-06, M1: 0 pixels, and Space
  // took away the count-in one did not see one stood in). `focusFirst` in Kajiba's menubar.js, for all three.
  await t.test('a menu opened with Alt and its letter after a mouse click shows where the keyboard is', async () => {
    await page.keyboard.press('F3');
    await page.click('#song-tempo'); // the mouse was used last
    await page.keyboard.press('Alt+D');
    await page.waitForFunction(() => document.activeElement.id === 'count-in');
    const pixels = await ringOf.asIs(page, page.locator('#count-in'));
    assert.ok(pixels > 100, 'count-in: ' + pixels);
    await page.keyboard.press('Escape');
  });

  await t.test('the ones that matter most were among them, and no page reported an error', () => {
    for (const id of ['btn-write-beat', 'btn-chop', 'btn-merge-tracks', 'btn-render']) assert.ok(seen.has(id), id + ' of ' + [...seen]);
    assert.deepEqual(errors, []);
  });
});

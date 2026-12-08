'use strict';
// Fit to loop in the real app (src/loopfit.js; Kajiba's docs/wave-loop.md), click by click as the help's example does it: an LFO in
// its own time in a new song, Render with Loop says it can click at the seam, Fit to loop sets its pace, and Undo puts it back.
// Loop from here says it too. (Test apps are silent: main/main.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, sizePage } = require('../../../tests/helpers/app.js');
const soundPage = require('./sound-page.js');

test('Fit to loop in the real app', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.waitForFunction(() => window.AudioEditor);
  await sizePage(app, page);
  const { now, settled, track, open } = soundPage(page);
  const { click } = require('./compose-page.js')(page);
  const lfo = async () => (await track()).instrument.lfo;
  const type = async (knob, value) => {
    await page.click(knob + ' > span');
    await page.fill('#typed-value', value);
    await page.keyboard.press('Enter');
    await settled();
  };
  const status = () => page.textContent('#status');

  await t.test('the help\'s example: an LFO at 0.7 Hz in a new song goes round 5.6 times, and Fit to loop makes it 0.75 Hz', async () => {
    await open('synth'); // a new song: one pattern of four bars at 120 beats a minute, 8 s
    await page.keyboard.press('F3');
    await now();
    await click(60, 0); // a note, at the start
    await settled();
    assert.equal((await page.evaluate(() => window.WaveApp.pattern().notes[window.WaveApp.at().track] || [])).length, 1);
    await page.keyboard.press('F4');
    await now();
    await type('#set-track-instrument-lfo-depth', '50');
    await type('#set-track-instrument-lfo-rate', '0.7');
    assert.deepEqual([(await lfo()).depth > 0, (await lfo()).rate], [true, 0.7]);
    await page.keyboard.press('F5');
    await now();
    assert.equal(await page.isHidden('#btn-fit-loop'), true, 'not with Let it ring out');
    await page.click('#render-loop');
    await settled();
    const name = (await track()).name;
    assert.match(await page.textContent('#render-note'), new RegExp('^Can click at the loop\'s seam: LFO on ' + name + '\\.'));
    assert.match(await page.getAttribute('#render-note', 'title'), /\(8 s\).*\(0\.7 Hz, 5\.6 turns\)/);
    assert.equal(await page.isVisible('#btn-fit-loop'), true);
    // Beside Render, inside the panel, which does not scroll (Kajiba's CLAUDE.md: no panel is scrolled in John's window).
    const room = await page.evaluate(() => {
      const panel = document.getElementById('render-panel'), out = panel.getBoundingClientRect();
      const fit = document.getElementById('btn-fit-loop').getBoundingClientRect(), go = document.getElementById('btn-render').getBoundingClientRect();
      return { scrolls: panel.scrollHeight > panel.clientHeight || panel.scrollWidth > panel.clientWidth, inside: fit.right <= out.right && fit.bottom <= out.bottom, beside: Math.abs(fit.top - go.top) < 1 && fit.left > go.right };
    });
    assert.deepEqual(room, { scrolls: false, inside: true, beside: true });
    await page.screenshot({ path: process.env.KAJIBA_SHOT || require('os').tmpdir() + '/kajiba-fit-loop.png', clip: await page.locator('#render-panel').boundingBox() });
    await page.click('#btn-fit-loop');
    await settled();
    assert.equal((await lfo()).rate, 0.75);
    assert.equal(await status(), 'Fit to loop: LFO on ' + name + ' 0.7 -> 0.75 Hz. Undo puts them back (Ctrl+Z)');
    assert.equal(await page.isHidden('#btn-fit-loop'), true, 'then it fits');
    assert.doesNotMatch(await page.textContent('#render-note'), /Can click/);
    await page.keyboard.press('Control+Z');
    await settled();
    assert.equal((await lfo()).rate, 0.7, 'Undo puts it back');
    assert.equal(await page.isVisible('#btn-fit-loop'), true);
    // With the keyboard, Render has it after the button hides itself (UX review 2026-12-08, L5).
    await page.focus('#btn-fit-loop');
    await page.keyboard.press('Enter');
    await settled();
    assert.deepEqual([(await lfo()).rate, await page.evaluate(() => document.activeElement.id)], [0.75, 'btn-render']);
    await page.keyboard.press('Control+Z');
    await settled();
  });

  await t.test('many that swing, with long names, and a muted track: the note says what is not heard, and no line is cut', async () => {
    const base = await track();
    await page.evaluate((one) => window.WaveApp.changeSong('Tracks', (s) => {
      const more = Array.from({ length: 6 }, (_, i) => ({ ...one, id: 100 + i, name: (i < 2 ? 'A track with a name long enough to wrap the note of Render ' : 'Pad ') + i, mix: { ...one.mix, mute: i === 5 } }));
      return { ...s, tracks: [...s.tracks, ...more] };
    }), base);
    await settled();
    const note = await page.evaluate(() => {
      const el = document.getElementById('render-note');
      return { text: el.textContent, clamp: getComputedStyle(el).webkitLineClamp };
    });
    assert.match(note.text, /^Not heard \(mute and solo\): Pad 5\. Can click at the loop's seam: 6 settings\./, 'the muted one does not swing');
    assert.equal(note.clamp, '3');
    await page.keyboard.press('Control+Z');
    await settled();
  });

  await t.test('Loop from here says it as well', async () => {
    await page.keyboard.press('F3');
    await now();
    await page.click('#order-list li:nth-child(1)');
    await page.click('#btn-order-loop');
    await settled();
    assert.match(await status(), /does not go round a whole number of times in the loop and can click where it goes round\. Fit to loop is in Mix, under Render with Loop$/);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

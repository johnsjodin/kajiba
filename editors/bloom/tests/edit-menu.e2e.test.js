'use strict';
// Edit > Invert and Fill in the real app, with a selection: inside it the
// layer changes, outside it nothing does (the fake canvas of app tests does
// not blend, so this is tried here). KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;

test('Bloom: Invert and Fill inside a selection', { skip }, async (t) => {
  const { launch, answerLeave } = require('../../../tests/helpers/app.js');
  const { app, page, errors } = await launch();
  t.after(async () => {
    await answerLeave(app, 0);
    await app.close();
  });
  await page.goto('kajiba://app/editors/bloom/index.html');
  await page.waitForFunction(() => window.ImageEditor);
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 200;
    c.height = 100;
    const g = c.getContext('2d');
    g.fillStyle = '#1428c8';
    g.fillRect(0, 0, 200, 100);
    await window.ImageEditor.openUrl(c.toDataURL());
  });
  const pixel = (x, y) => page.evaluate(([px, py]) => {
    const s = window.ImageEditor.state;
    return Array.from(s.pix.get(s.doc.active).getContext('2d').getImageData(px, py, 1, 1).data);
  }, [x, y]);
  // A selection of the left half, made with the Select tool on the picture.
  const at = (x, y) => page.evaluate(([px, py]) => {
    const r = document.getElementById('view').getBoundingClientRect();
    const v = window.ImageEditor.state.view;
    return { x: r.left + v.x + px * v.zoom, y: r.top + v.y + py * v.zoom };
  }, [x, y]);
  await page.click('#tool-group-select'); // the selection group's button, Select until another is picked
  const a = await at(0, 0);
  const b = await at(100, 100);
  await page.mouse.move(a.x - 5, a.y - 5);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y + 5, { steps: 6 });
  await page.mouse.up();
  assert.ok(await page.evaluate(() => !!window.ImageEditor.state.sel), 'a selection');

  await t.test('Invert, from the Edit menu', async () => {
    await page.click('#menu-edit > summary');
    await page.click('#btn-invert');
    assert.deepEqual(await pixel(30, 50), [235, 215, 55, 255], 'inside: inverted');
    assert.deepEqual(await pixel(170, 50), [20, 40, 200, 255], 'outside: as it was');
    assert.match(await page.textContent('#status'), /^Inverted inside the selection on /);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await pixel(30, 50), [20, 40, 200, 255], 'undone');
  });

  await t.test('Fill with the brush colour, by Shift+Backspace', async () => {
    await page.fill('#color-hex', '#ffffff');
    await page.press('#color-hex', 'Enter');
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Shift+Backspace');
    assert.deepEqual(await pixel(30, 50), [255, 255, 255, 255], 'inside: filled');
    assert.deepEqual(await pixel(170, 50), [20, 40, 200, 255], 'outside: as it was');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

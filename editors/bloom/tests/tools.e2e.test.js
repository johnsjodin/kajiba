'use strict';
// The tool groups and the Wand in the real app: the arrow drops a group down,
// a pick closes it and becomes the group's button, a click elsewhere closes it;
// the Wand selects an area with a hole, Shift+click adds the hole, and Delete
// rubs out exactly that. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;

test('Bloom: tool groups and the Wand', { skip }, async (t) => {
  const { launch, answerLeave } = require('../../../tests/helpers/app.js');
  const { app, page, errors } = await launch();
  t.after(async () => {
    await answerLeave(app, 0);
    await app.close();
  });
  await page.goto('kajiba://app/editors/bloom/index.html');
  await page.waitForFunction(() => window.ImageEditor);
  // A white frame round a black square with a white hole in it, 120 x 120.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 120;
    c.height = 120;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 120, 120);
    g.fillStyle = '#000000';
    g.fillRect(30, 30, 60, 60);
    g.fillStyle = '#ffffff';
    g.fillRect(50, 50, 20, 20);
    await window.ImageEditor.openUrl(c.toDataURL());
  });
  const at = (x, y) => page.evaluate(([px, py]) => {
    const r = document.getElementById('view').getBoundingClientRect();
    const v = window.ImageEditor.state.view;
    return { x: r.left + v.x + (px + 0.5) * v.zoom, y: r.top + v.y + (py + 0.5) * v.zoom };
  }, [x, y]);
  const alpha = (x, y) => page.evaluate(([px, py]) => {
    const s = window.ImageEditor.state;
    return s.pix.get(s.doc.active).getContext('2d').getImageData(px, py, 1, 1).data[3];
  }, [x, y]);
  const open = () => page.evaluate(() => ['more-paint', 'more-select'].filter((id) => document.getElementById(id).open));

  await t.test('the arrow drops the group down; a pick closes it and names the button; a click elsewhere closes it', async () => {
    await page.click('#more-select > summary');
    assert.deepEqual(await open(), ['more-select']);
    await page.click('#tool-lasso');
    assert.deepEqual(await open(), []);
    assert.equal(await page.textContent('#tool-group-select'), 'Lasso');
    assert.equal(await page.evaluate(() => window.ImageEditor.state.tool), 'lasso');
    await page.click('#more-paint > summary');
    await page.click('#status');
    assert.deepEqual(await open(), [], 'closed by a click elsewhere');
  });

  await t.test('the Wand: the black square with its hole; Shift+click adds the hole; Delete rubs out what is selected', async () => {
    await page.click('#more-select > summary');
    await page.click('#tool-wand');
    assert.equal(await page.isVisible('#fill-tolerance'), true, 'the Wand\'s settings show');
    assert.equal(await page.isVisible('#brush-size'), false);
    let p = await at(40, 40);
    await page.mouse.click(p.x, p.y);
    assert.match(await page.textContent('#status'), /^Selected 60 × 60\. /);
    p = await at(60, 60);
    await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y);
    await page.keyboard.up('Shift');
    assert.match(await page.textContent('#status'), /^Added to the selection/);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Delete');
    assert.deepEqual([await alpha(40, 40), await alpha(60, 60), await alpha(10, 10)], [0, 0, 255], 'the square and its hole rubbed out, the frame kept');
  });

  await t.test('the UX review\'s findings stay fixed (2026-11-22, M1 to M8, L6)', async () => {
    const state = () => page.evaluate(() => ({ sel: !!window.ImageEditor.state.sel, steps: window.ImageEditor.state.history.index }));
    // M1: Escape in an open drop-down closes it and keeps the selection.
    let p = await at(40, 40);
    await page.keyboard.press('w');
    await page.mouse.click(p.x, p.y);
    assert.equal((await state()).sel, true);
    await page.click('#arrow-select');
    await page.keyboard.press('Escape');
    assert.deepEqual([await open(), (await state()).sel], [[], true], 'closed, the selection kept');
    // M1: a click on the picture that closes a drop-down does nothing else.
    await page.keyboard.press('g');
    await page.click('#arrow-select');
    const before = (await state()).steps;
    await page.mouse.click(p.x, p.y);
    assert.deepEqual([await open(), (await state()).steps], [[], before], 'closed, nothing filled');
    // M4: the Bucket outside the selection fills nothing, adds no step, and its pointer is not-allowed.
    p = await at(5, 5);
    await page.mouse.move(p.x, p.y);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('view')).cursor), 'not-allowed');
    await page.mouse.click(p.x, p.y);
    assert.match(await page.textContent('#status'), /^Nothing filled: the click was outside what is selected/);
    assert.equal((await state()).steps, before);
    // M3: a header menu and a drop-down are never open together. A menu opens right
    // under its heading (John, 2026-11-23), so File's panel lies over the Paint arrow,
    // as an open menu covers what is under it; Many files' panel lies clear of it.
    await page.click('#menu-batch > summary');
    await page.click('#arrow-paint');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('menu-batch').open, document.getElementById('more-paint').open]), [false, true]);
    // M6: a tool picked in a drop-down hands the focus to its group's button.
    await page.click('#tool-brush');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'tool-group-paint');
    // M5: the Colour stays put when the settings switch to the Wand's.
    const colourX = () => page.evaluate(() => Math.round(document.getElementById('color').getBoundingClientRect().left));
    const brushX = await colourX();
    await page.keyboard.press('w');
    assert.equal(await colourX(), brushX);
    // M7: the arrows are a 24 px target. M8: the headings are named by their word.
    assert.ok((await page.locator('#arrow-select').boundingBox()).width >= 24);
    assert.equal(await page.getAttribute('#menu-file > summary', 'aria-label'), 'File');
    // L6: Tolerance 100 takes everything.
    await page.fill('#fill-tolerance', '100');
    await page.press('#fill-tolerance', 'Enter');
    p = await at(10, 10);
    await page.mouse.click(p.x, p.y);
    assert.match(await page.textContent('#status'), /^Selected 120 × 120\./);
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

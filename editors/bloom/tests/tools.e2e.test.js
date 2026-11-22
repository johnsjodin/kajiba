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
    assert.match(await page.textContent('#status'), /^Selected: 60 × 60 in all/);
    p = await at(60, 60);
    await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y);
    await page.keyboard.up('Shift');
    assert.match(await page.textContent('#status'), /^Added to the selection/);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Delete');
    assert.deepEqual([await alpha(40, 40), await alpha(60, 60), await alpha(10, 10)], [0, 0, 255], 'the square and its hole rubbed out, the frame kept');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

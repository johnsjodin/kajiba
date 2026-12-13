'use strict';
// The brush cursor in the real app: the Brush and the Eraser hide the system
// cursor and draw a ring with a cross in its middle, both round one point
// (Windows' crosshair sat a pixel down and to the right of the ring at 150 %,
// John 2026-11-22), and where a stroke would change nothing (outside the
// selection) the pointer is not-allowed and no ring is drawn.
// KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;

test('Bloom: the brush cursor, and not-allowed outside the selection', { skip }, async (t) => {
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
    c.width = 300;
    c.height = 300;
    c.getContext('2d').fillStyle = '#404040';
    c.getContext('2d').fillRect(0, 0, 300, 300);
    await window.ImageEditor.openUrl(c.toDataURL());
  });
  await page.fill('#brush-size', '40');
  await page.press('#brush-size', 'Enter');
  const box = await page.locator('#view').boundingBox();
  const mid = { x: box.x + box.width / 2 + 0.4, y: box.y + box.height / 2 + 0.3 };
  const cursorAt = async (x, y) => {
    await page.mouse.move(x, y);
    // Drawn with the next picture, however late that comes (red now and then with slow frames, 2026-12-13).
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    return page.evaluate(() => ({ className: document.getElementById('view').className, cursor: getComputedStyle(document.getElementById('view')).cursor }));
  };
  // The cursor's white pixels along the pointer's row and column, in screen pixels: lighter than halfway from the
  // picture (64) to white. Where the ring crosses the row it is 255 with a graphics card and 193 without one
  // (GitHub's runner, and --disable-gpu, 2026-12-08), in the same place.
  const drawn = (x, y) => page.evaluate(([px, py]) => {
    const v = document.getElementById('view');
    const r = v.getBoundingClientRect();
    const dpr = window.devicePixelRatio;
    const cx = Math.floor((px - r.left) * dpr);
    const cy = Math.floor((py - r.top) * dpr);
    const g = v.getContext('2d');
    const white = (d, i) => d[i] > 160 && d[i + 1] > 160 && d[i + 2] > 160;
    const hits = (d, n) => { const out = []; for (let i = 0; i < n; i++) if (white(d, i * 4)) out.push(i); return out; };
    return { cx, cy, row: hits(g.getImageData(0, cy, v.width, 1).data, v.width), col: hits(g.getImageData(cx, 0, 1, v.height).data, v.height) };
  }, [x, y]);

  await t.test('the Eraser hides the system cursor and draws a ring and a cross round the pointer', async () => {
    await page.click('#tool-eraser');
    const c = await cursorAt(mid.x, mid.y);
    assert.match(c.className, /\bpaint\b/);
    assert.equal(c.cursor, 'none');
    const d = await drawn(mid.x, mid.y);
    assert.ok(d.row.includes(d.cx) && d.col.includes(d.cy), 'the cross goes through the pointer\'s pixel');
    // The ring: the outermost white pixels on the row and the column, as far on either side of the cross.
    const left = d.cx - d.row[0];
    const right = d.row[d.row.length - 1] - d.cx;
    const up = d.cy - d.col[0];
    const down = d.col[d.col.length - 1] - d.cy;
    assert.ok(left > 20 && Math.abs(left - right) <= 1 && Math.abs(up - down) <= 1, 'the cross in the middle of the ring: ' + [left, right, up, down].join(', '));
  });

  await t.test('outside a selection the pointer is not-allowed and no ring is drawn; inside it paints', async () => {
    await page.click('#tool-group-select'); // the selection group's button, Select until another is picked
    await page.mouse.move(mid.x - 40, mid.y - 40);
    await page.mouse.down();
    await page.mouse.move(mid.x + 40, mid.y + 40, { steps: 5 });
    await page.mouse.up();
    assert.ok(await page.evaluate(() => !!window.ImageEditor.state.sel), 'a selection');
    await page.click('#tool-eraser');
    const inside = await cursorAt(mid.x, mid.y);
    assert.equal(inside.cursor, 'none');
    const outside = await cursorAt(mid.x + 120, mid.y);
    assert.match(outside.className, /\bforbidden\b/);
    assert.equal(outside.cursor, 'not-allowed');
    const d = await drawn(mid.x + 120, mid.y);
    assert.equal(d.row.filter((x) => Math.abs(x - d.cx) < 60).length, 0, 'no ring');
    // Ctrl+D drops the selection: the ring is back.
    await page.keyboard.press('Control+d');
    assert.equal((await cursorAt(mid.x + 121, mid.y)).cursor, 'none');
  });

  await t.test('another tool keeps the system crosshair', async () => {
    await page.click('#tool-group-select'); // the selection group's button, Select until another is picked
    const c = await cursorAt(mid.x, mid.y);
    assert.equal(c.cursor, 'crosshair');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

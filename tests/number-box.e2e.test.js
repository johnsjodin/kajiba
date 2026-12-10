'use strict';
// The number boxes in the real app (shared/number-box.js): a point whatever
// Windows' decimal sign, no letters, a comma typed or pasted becomes a point,
// and the arrows step as in a number box. In all three editors.
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('./helpers/app.js');

// [editor, a visible box, its value as the page starts]
const BOXES = [['cut', 'fps', '16'], ['bloom', 'brush-size', '24'], ['wave', 'silence-seconds', '0.5'], ['wave', 'trim-db', '-50']];

test('number boxes: a point, no letters, the arrows step', async (t) => {
  const { page, errors, close } = await launch();
  t.after(close);
  const value = (id) => page.inputValue('#' + id);
  const fresh = async (id, text) => {
    await page.fill('#' + id, '');
    await page.focus('#' + id);
    if (text) await page.keyboard.type(text);
  };

  for (const [editor, id, start] of BOXES) {
    await t.test(editor + ' #' + id, async () => {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForSelector('#' + id);
      if (editor === 'bloom') {
        // Bloom's boxes are disabled until there is a picture.
        await page.evaluate(async () => {
          const c = document.createElement('canvas');
          c.width = 8;
          c.height = 8;
          await window.ImageEditor.openUrl(c.toDataURL());
        });
        await page.waitForSelector('#' + id + ':enabled');
      }
      assert.equal(await page.getAttribute('#' + id, 'type'), 'text');
      assert.equal(await value(id), start, 'shown as it is written, with a point');
      await fresh(id, '1a2b');
      assert.equal(await value(id), '12', 'letters are refused');
      await fresh(id, '1,5');
      assert.equal(await value(id), '1.5', 'a comma becomes a point');
      await fresh(id, '1.2.3');
      assert.equal(await value(id), '1.23', 'one point only');
      await fresh(id, '');
      await page.evaluate((box) => {
        const el = document.getElementById(box);
        const data = new DataTransfer();
        data.setData('text/plain', ' 3,75 ');
        el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', dataTransfer: data, bubbles: true, cancelable: true }));
      }, id);
      assert.equal(await value(id), '3.75', 'a pasted number with a comma and spaces');
      await fresh(id, '-');
      const min = Number(await page.getAttribute('#' + id, 'min'));
      assert.equal(await value(id), min < 0 ? '-' : '', 'a minus only where the min is below zero');
    });
  }

  await t.test('the arrows step by the box\'s step, within its min and max', async () => {
    await page.goto('kajiba://app/editors/wave/index.html');
    await page.waitForSelector('#silence-seconds');
    await page.fill('#silence-seconds', '0.5');
    await page.focus('#silence-seconds');
    await page.keyboard.press('ArrowUp');
    assert.equal(await value('silence-seconds'), '0.6');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    assert.equal(await value('silence-seconds'), '0.4');
    await page.fill('#trim-db', '-10');
    await page.focus('#trim-db');
    await page.keyboard.press('Shift+ArrowUp');
    assert.equal(await value('trim-db'), '-6', 'ten steps, stopped at the max');
  });

  // John 2026-12-10: every number box without a slider has arrows, up and down.
  await t.test('in Bloom every number box without a slider has arrows in its edge, which step it and take no focus', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 8;
      c.height = 8;
      await window.ImageEditor.openUrl(c.toDataURL());
    });
    await page.waitForSelector('#brush-size:enabled');
    const boxes = await page.evaluate(() => [...document.querySelectorAll('input[inputmode="decimal"]')].map((b) => {
      const slider = document.querySelector('input[type="range"][data-box="' + b.id + '"]') || b.parentElement.querySelector('input[type="range"]');
      const spin = b.parentElement.classList.contains('spin') ? b.parentElement : null;
      return { id: b.id, slider: !!slider, arrows: spin ? [...spin.querySelectorAll('button')].map((x) => x.dataset.step + ' ' + x.tabIndex) : [] };
    }));
    for (const b of boxes) assert.deepEqual(b.arrows, b.slider ? [] : ['1 -1', '-1 -1'], b.id);
    assert.ok(boxes.filter((b) => !b.slider).length >= 30, 'all of them, not a few');
    for (const id of ['gen-w', 'gen-h', 'gen-steps', 'gen-cfg']) assert.equal(boxes.find((b) => b.id === id).slider, true, id + ' has a slider');

    await page.fill('#brush-size', '24');
    await page.focus('#brush-size');
    await page.click('#brush-size + .spin-up');
    assert.equal(await value('brush-size'), '25');
    await page.click('#brush-size ~ .spin-down', { modifiers: ['Shift'] });
    assert.equal(await value('brush-size'), '15', 'ten steps with Shift');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'brush-size', 'the focus stays in the box');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

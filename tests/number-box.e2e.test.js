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
      // What is refused is said in the status line, which is one line with all of it in its hover text.
      await fresh(id, '1e');
      const status = await page.evaluate(() => { const s = document.getElementById('status'); return { text: s.textContent, title: s.title, error: s.classList.contains('error') }; });
      assert.match(status.text, /^[A-Z][^.]* takes a (whole )?number from -?[\d.]+( to -?[\d.]+)?, so "e" was left out$/);
      assert.deepEqual([status.title, status.error], [status.text, false]);
      assert.doesNotMatch(status.text, /^This box/, 'the box is named');
      // A space over a number that is marked takes nothing away.
      await fresh(id, '12');
      await page.evaluate((box) => document.getElementById(box).select(), id);
      await page.keyboard.type(' ');
      assert.equal(await value(id), '12');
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

  // John 2026-12-10: every number box without a slider has arrows, up and down ("Ja, alla tre": in Cut and Wave too).
  // [editor, its modes, at least so many boxes with arrows, boxes that have a slider, boxes that have arrows of their own beside them]
  const EDITORS = [
    ['cut', ['mode-create', 'mode-edit'], 13, [], []],
    ['wave', ['mode-compose', 'mode-sound', 'mode-mix', 'mode-edit'], 30, ['gain-db', 'len-percent', 'pitch-semitones'], ['new-note-rows']],
    ['bloom', ['mode-gen', 'mode-edit'], 30, ['gen-w', 'gen-h', 'gen-steps', 'gen-cfg'], []],
  ]; // each ends in Edit, which an editor remembers for the next test
  // What every shown arrow looks like: 16 px wide, in the box's edge, at most half its height, on no ground and with no border of its
  // own. A page's rule for its buttons wins over the shared one (2026-12-10: Wave's mode bar made Tempo's arrows 37 px tall wedges).
  const arrowsLook = () => [...document.querySelectorAll('.spin > button')].filter((a) => a.offsetParent && !a.parentElement.querySelector('input').disabled).flatMap((a) => {
    const r = a.getBoundingClientRect(), b = a.parentElement.querySelector('input').getBoundingClientRect(), s = getComputedStyle(a);
    const inside = r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5;
    return Math.abs(r.width - 16) <= 0.5 && r.height <= b.height / 2 && inside && s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.borderTopWidth === '0px'
      ? [] : [a.parentElement.querySelector('input').id + ' ' + a.className + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + (inside ? '' : ' outside') + ' ' + s.backgroundColor];
  });
  for (const [editor, modes, least, slid, armed] of EDITORS) {
    await t.test('in ' + editor + ' every number box without a slider has arrows in its edge, in every mode', async () => {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForSelector('#menus');
      if (editor === 'bloom') {
        await page.evaluate(async () => {
          const c = document.createElement('canvas');
          c.width = 8;
          c.height = 8;
          await window.ImageEditor.openUrl(c.toDataURL());
        });
        await page.waitForSelector('#brush-size:enabled');
      }
      const boxes = await page.evaluate(() => [...document.querySelectorAll('input[inputmode="decimal"]')].map((b) => {
        const slider = document.querySelector('input[type="range"][data-box="' + b.id + '"]') || b.parentElement.querySelector('input[type="range"]');
        const own = !!document.querySelector('button[data-step][data-box="' + b.id + '"]');
        const spin = b.parentElement.classList.contains('spin') ? b.parentElement : null;
        return { id: b.id, bare: !slider && !own, slider: !!slider, own, arrows: spin ? [...spin.querySelectorAll('button')].map((x) => x.dataset.step + ' ' + x.tabIndex) : [] };
      }));
      for (const b of boxes) assert.deepEqual(b.arrows, b.bare ? ['1 -1', '-1 -1'] : [], b.id);
      assert.ok(boxes.filter((b) => b.bare).length >= least, 'all of them, not a few');
      for (const id of slid) assert.equal(boxes.find((b) => b.id === id).slider, true, id + ' has a slider');
      for (const id of armed) assert.equal(boxes.find((b) => b.id === id).own, true, id + ' keeps its arrows beside it');
      for (const mode of modes.length ? modes : [null]) {
        if (mode) {
          await page.click('#' + mode);
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        }
        assert.deepEqual(await page.evaluate(arrowsLook), [], (mode || editor) + ': every shown arrow is in its box\'s edge');
      }
    });
  }

  // Chromium gives no `change` for a value set by code, also not when the box is left: a page that takes a box on `change` never
  // got a stepped number (Cut's Frame rate, 2026-12-10). A step gives one, as a number box did, and leaving the box no second.
  await t.test('a step is a change: once, with the arrows and with Up, also when the box was typed in first', async () => {
    await page.goto('kajiba://app/editors/cut/index.html');
    await page.waitForSelector('#fps');
    await page.evaluate(() => { window.changes = []; document.getElementById('fps').addEventListener('change', (ev) => window.changes.push(ev.target.value)); });
    const seen = () => page.evaluate(() => [document.getElementById('status').textContent, window.changes.join(' '), document.activeElement.id || document.activeElement.tagName]);
    await page.click('#fps ~ .spin-up');
    assert.deepEqual(await seen(), ['Frame rate 17 fps', '17', 'BODY'], 'the arrow: Cut has the number, and the keys stay where they were');
    await page.focus('#fps');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Tab');
    assert.deepEqual((await seen()).slice(0, 2), ['Frame rate 18 fps', '17 18'], 'Up, then leaving the box');
    await page.focus('#fps');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('20');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Tab');
    assert.deepEqual((await seen()).slice(0, 2), ['Frame rate 21 fps', '17 18 21'], 'typed, stepped and left: one change');
    await page.focus('#fps');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.type('0');
    await page.keyboard.press('Tab');
    // (Cut's own listener, before the one here, has put its highest in the box.)
    assert.deepEqual((await seen()).slice(0, 2), ['The frame rate goes from 1 to 120. Set to 120 fps.', '17 18 21 22 120'], 'stepped, then typed and left: what was typed is a change too');
  });

  await t.test('in Bloom an arrow steps its box and takes no focus', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 8;
      c.height = 8;
      await window.ImageEditor.openUrl(c.toDataURL());
    });
    await page.waitForSelector('#brush-size:enabled');
    await page.fill('#brush-size', '24');
    await page.focus('#brush-size');
    await page.click('#brush-size + .spin-up');
    assert.equal(await value('brush-size'), '25');
    await page.click('#brush-size ~ .spin-down', { modifiers: ['Shift'] });
    assert.equal(await value('brush-size'), '15', 'ten steps with Shift');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'brush-size', 'the focus stays in the box');
  });

  await t.test('a long message keeps the status line one line high', async () => {
    for (const editor of ['cut', 'bloom', 'wave']) {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForSelector('#status');
      const tall = await page.evaluate(() => {
        const s = document.getElementById('status'), h = () => s.getBoundingClientRect().height, before = h();
        s.textContent = 'a long answer from a server '.repeat(40);
        return [before, h(), document.documentElement.scrollWidth <= innerWidth];
      });
      assert.deepEqual(tall.slice(1), [tall[0], true], editor);
    }
  });

  await t.test('in Create a wrong number is marked as its box is left, with no word typed over, and not in the boxes Edit puts right itself', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.click('#mode-gen');
    await page.waitForFunction(() => document.getElementById('gen-workflow').value);
    const mark = (id) => page.getAttribute('#' + id, 'aria-invalid');
    await page.click('#gen-second > summary');
    await page.click('#gen-tab-detail');
    await page.check('#gen-ad-on');
    await fresh('gen-ad-confidence', '2');
    assert.equal(await mark('gen-ad-confidence'), null, 'not while it is typed in');
    await page.keyboard.press('Tab');
    assert.equal(await mark('gen-ad-confidence'), 'true');
    // The next pass has its own number in the same box; back on the first the mark is there again.
    await page.click('#gen-ad-passes button:nth-child(2)');
    assert.equal(await mark('gen-ad-confidence'), null, 'another pass');
    await page.click('#gen-ad-passes button:nth-child(1)');
    assert.equal(await mark('gen-ad-confidence'), 'true', 'the first again');
    await fresh('gen-ad-confidence', '0.5');
    assert.equal(await mark('gen-ad-confidence'), null, 'typing takes it away');
    await fresh('gen-ad-padding', '12.5');
    await page.keyboard.press('Tab');
    assert.equal(await mark('gen-ad-padding'), 'true', 'a whole number only');
    assert.equal(await page.textContent('#status'), 'Padding takes a whole number from 0 to 1024', 'and why is said');
    await page.click('.spin:has(#gen-ad-padding) .spin-up');
    assert.deepEqual([await value('gen-ad-padding'), await mark('gen-ad-padding')], ['20.5', 'true'], 'an arrow beside it leaves the mark when the number is still wrong');
    await page.focus('#gen-ad-padding');
    await page.keyboard.press('ArrowUp');
    await page.fill('#gen-ad-padding', '32');
    await page.keyboard.press('Tab');
    assert.equal(await mark('gen-ad-padding'), null);
    await page.click('#gen-ad-more');
    await fresh('gen-ad-size', '');
    await page.keyboard.press('Tab');
    assert.equal(await mark('gen-ad-size'), null, 'an empty box is not wrong');
    await page.uncheck('#gen-ad-on');
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

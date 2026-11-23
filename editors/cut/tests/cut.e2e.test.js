'use strict';
// Cut in the real app under Playwright: the shortcuts from src/keys.js on two
// real clips (Up and Down between clips, also across a fade; Delete; undo and
// redo; Enter in a number box), and the focus rules that keep keys for a box.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('../../../tests/helpers/app.js');

// The fixtures are not served to the app: their bytes go in through page.evaluate.
const fixture = (name) => Array.from(fs.readFileSync(path.join(__dirname, 'fixtures', name)));

test('Cut: the keyboard on two clips', async (t) => {
  const { app, page, errors } = await launch();
  t.after(() => app.close());

  await page.click('#open-cut');
  await page.waitForURL('**/editors/cut/index.html');

  const pos = () => page.evaluate(() => window.VideoEditor.state.pos);
  const clips = () => page.evaluate(() => window.VideoEditor.state.clips.map((c) => c.source.name + ' ' + c.first + '-' + c.last + (c.fade ? ' fade ' + c.fade : '')));
  // The sequence's length as the readout shows it ("1 / 19").
  const total = async () => Number((await page.textContent('#ro-frame')).split(' / ')[1]);
  const press = async (key, expected) => {
    await page.keyboard.press(key);
    assert.equal(await pos(), expected, key);
  };
  // Keys go to the page, not to a box that happens to have the focus.
  const unfocus = () => page.evaluate(() => document.activeElement && document.activeElement.blur());

  await t.test('two clips load without a file dialog', async () => {
    await page.evaluate(async (files) => {
      for (const [name, bytes] of files) {
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/mp4' }));
        await window.VideoEditor.addUrl(url, name);
      }
    }, [['a.mp4', fixture('testsrc-12f-16fps.mp4')], ['b.mp4', fixture('testsrc-7f-24fps.mp4')]]);
    assert.deepEqual(await clips(), ['a.mp4 0-11', 'b.mp4 0-6']);
    assert.equal(await total(), 19);
  });

  await t.test('Home and End go to the ends of the sequence', async () => {
    await unfocus();
    await press('End', 18);
    await press('Home', 0);
  });

  await t.test('Up and Down jump to the start and end of a clip, then the one beside it', async () => {
    await press('ArrowRight', 1);
    await press('Shift+ArrowRight', 11);
    await press('ArrowUp', 0);
    await press('ArrowUp', 0);
    await press('ArrowDown', 11);
    await press('ArrowDown', 18);
    await press('ArrowDown', 18);
    await press('ArrowUp', 12);
    await press('ArrowUp', 0);
    await press('Shift+ArrowLeft', 0);
  });

  await t.test('Enter in the fade box applies the fade, and Up and Down follow it', async () => {
    await page.evaluate(() => { document.querySelectorAll('details.group').forEach((d) => { d.open = d.querySelector('#fade-frames') !== null; }); });
    await press('End', 18);
    await page.fill('#fade-frames', '2');
    await page.press('#fade-frames', 'Enter');
    assert.deepEqual(await clips(), ['a.mp4 0-11', 'b.mp4 0-6 fade 2']);
    assert.equal(await total(), 17);
    // The second clip starts at 10 now, where its fade starts; the first ends at 11.
    await unfocus();
    await press('ArrowUp', 10);
    await press('ArrowUp', 0);
    await press('ArrowDown', 11);
    await press('ArrowDown', 16);
    await press('ArrowUp', 10);
  });

  await t.test('Delete removes the current clip; Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z undo and redo it', async () => {
    await press('ArrowDown', 16);
    await page.keyboard.press('Delete');
    assert.deepEqual(await clips(), ['a.mp4 0-11']);
    assert.match(await page.textContent('#status'), /^Removed b\.mp4\. Ctrl\+Z brings it back\.$/);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await clips(), ['a.mp4 0-11', 'b.mp4 0-6 fade 2']);
    await page.keyboard.press('Control+Shift+Z');
    assert.deepEqual(await clips(), ['a.mp4 0-11']);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+y');
    assert.deepEqual(await clips(), ['a.mp4 0-11']);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await clips(), ['a.mp4 0-11', 'b.mp4 0-6 fade 2']);
  });

  await t.test('in a number box the keys are the box\'s, and Enter applies the trim', async () => {
    await unfocus();
    await press('Home', 0);
    await page.focus('#trim-last');
    const before = await page.inputValue('#trim-last');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Home');
    assert.equal(await pos(), 0, 'the playhead stays');
    assert.equal((await clips()).length, 2, 'Delete in a box removes no clip');
    for (const id of ['loop', 'btn-duplicate']) {
      await page.focus('#' + id);
      await page.keyboard.press('Delete');
      assert.equal((await clips()).length, 2, 'Delete on ' + id + ' removes no clip');
    }
    assert.notEqual(await page.inputValue('#trim-last'), before, 'the arrow changed the number in the box');
    await page.fill('#trim-last', '5');
    await page.press('#trim-last', 'Enter');
    assert.deepEqual(await clips(), ['a.mp4 0-4', 'b.mp4 0-6 fade 2']);
  });

  await t.test('Enter in Frame rate applies it; Enter in the Hold box waits for the button, as the help says', async () => {
    await page.fill('#fps', '24');
    await page.press('#fps', 'Enter');
    assert.match(await page.textContent('#status'), /^Frame rate 24 fps$/);
    await page.evaluate(() => { document.querySelectorAll('details.group').forEach((d) => { d.open = d.querySelector('#hold-frames') !== null; }); });
    await page.fill('#hold-frames', '4');
    await page.press('#hold-frames', 'Enter');
    assert.deepEqual(await clips(), ['a.mp4 0-4', 'b.mp4 0-6 fade 2'], 'no hold yet');
    await page.click('#btn-hold');
    assert.equal((await clips()).length, 3, 'the button holds: the first clip is cut around the held frame');
  });

  await t.test('the help and the buttons say the same as the keys', async () => {
    assert.equal(await page.getAttribute('#btn-redo', 'title'), 'Redo (Ctrl+Y or Ctrl+Shift+Z)');
    assert.equal(await page.getAttribute('#btn-remove', 'title'), 'Remove the current clip from the sequence (Delete)');
    assert.match(await page.textContent('#help'), /Up and Down jump between clips/);
    // One line in John's window (as tools/shot.js sizes it), as before Up, Down
    // and Delete were added: a second line takes 17 px from the picture.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1707, 912);
    });
    await page.waitForFunction(() => innerWidth >= 1700);
    const lines = await page.evaluate(() => {
      const help = document.getElementById('help');
      const s = getComputedStyle(help);
      // The lines of text: the height inside the padding, over one line's height.
      const text = help.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      return Math.round(text / parseFloat(s.lineHeight));
    });
    assert.equal(lines, 1);
  });

  // UX review 2026-11-23, M3: the line under Format grew with the format and moved the box
  // that was just used. Every format, with a long clip name, leaves the Format box where it is.
  await t.test('choosing an export format moves nothing in the Export group', async () => {
    const long = 'wan2_1-i2v-480p_' + 'a'.repeat(30) + '-portrait_smile_' + 'b'.repeat(20) + '.mp4';
    await page.evaluate(async ([name, bytes]) => {
      await window.VideoEditor.addUrl(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/mp4' })), name);
    }, [long, fixture('testsrc-7f-24fps.mp4')]);
    const where = await page.evaluate(async () => {
      const select = document.getElementById('export-format');
      const seen = new Set();
      for (const option of select.options) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(r));
        seen.add(Math.round(select.getBoundingClientRect().top) + ' ' + Math.round(document.getElementById('export-title').getBoundingClientRect().top));
      }
      return [...seen];
    });
    assert.equal(where.length, 1, 'the Format box and the heading stood at ' + where.join(', '));
    await page.keyboard.press('Control+z'); // the added clip goes again
  });

  await t.test('no page reported an error', () => {
    assert.deepEqual(errors, []);
  });
});

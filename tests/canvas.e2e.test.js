'use strict';
// A canvas drawn at the screen's pixels is cleared or filled whole in its own pixels. A clear in CSS pixels leaves the part of
// a pixel past the last whole one as it was, and there a moving line left a faint trail: Compose's grid had it first, and on
// 2026-12-06 Edit's wave too, once a smaller window drew the pages smaller (main/fit.js) and the pixels became fractions. The
// test finds the places itself: every clear or fill that starts in a visible canvas's corner and covers nearly all of it must
// cover all of it, in every editor and Wave's modes, in the usual sizes that draw the page smaller.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { launch, sizePage } = require('./helpers/app.js');
const { writeLibrary } = require('./helpers/characters.js');
const { USUAL } = require('./helpers/sizes.js');

const SMALLER = USUAL.filter(([w, h]) => w < 1707 || h < 889);
const FIXTURES = path.join(__dirname, '..', 'editors', 'cut', 'tests', 'fixtures');

// Watches every clear and fill of a canvas on the page: those that start in its corner and cover at least nine tenths of it,
// where they cover it all (`whole`) and where they do not (`short`).
function watch() {
  if (window.__covered) return;
  const seen = window.__covered = { whole: [], short: [] };
  const P = CanvasRenderingContext2D.prototype;
  for (const name of ['clearRect', 'fillRect']) {
    const was = P[name];
    P[name] = function (x, y, w, h) {
      const c = this.canvas, m = this.getTransform();
      if (c.isConnected && m.b === 0 && m.c === 0) {
        const x0 = m.a * x + m.e, y0 = m.d * y + m.f, x1 = x0 + m.a * w, y1 = y0 + m.d * h, id = '#' + c.id;
        if (x0 <= 0 && y0 <= 0 && x1 >= c.width * 0.9 && y1 >= c.height * 0.9) {
          if (x1 >= c.width && y1 >= c.height) { if (!seen.whole.includes(id)) seen.whole.push(id); }
          else seen.short.push(id + ': ' + name + ' to ' + x1.toFixed(2) + ' x ' + y1.toFixed(2) + ' in ' + c.width + ' x ' + c.height);
        }
      }
      return was.call(this, x, y, w, h);
    };
  }
}

const EDITORS = {
  async bloom(page) {
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 480;
      c.getContext('2d').fillRect(0, 0, 640, 480);
      await window.ImageEditor.openUrl(c.toDataURL());
      for (const fold of document.querySelectorAll('details.fold')) fold.open = true;
    });
  },
  // Characters (src/characters.js), with its figure moving.
  async 'bloom characters'(page) {
    await page.click('#mode-char');
    await page.waitForFunction(() => window.BloomCharacters.settled());
    await page.click('#ch-places [data-place="clothes"] .ch-pick');
  },
  async cut(page) {
    for (const file of ['testsrc-12f-16fps.mp4', 'described-3f.mp4']) {
      const bytes = Array.from(fs.readFileSync(path.join(FIXTURES, file)));
      await page.evaluate(async ({ bytes, name }) => {
        await window.VideoEditor.addUrl(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/mp4' })), name);
      }, { bytes, name: file });
    }
  },
  async wave(page) {
    await page.evaluate(() => {
      const ch = new Float32Array(44100 * 2).map((_, i) => Math.sin(i / 20) * 0.5);
      window.AudioEditor.setDoc([ch, ch.slice()], 44100, 'tone.wav');
    });
  },
};
// What is drawn again after each size, when a window's size does not do it: Bloom's curve is drawn when its group opens.
const AGAIN = {
  async bloom(page) {
    const fold = page.locator('#grp-curve');
    await fold.evaluate((d) => { d.open = false; });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    await fold.evaluate((d) => { d.open = true; });
  },
};
const READY = { bloom: 'ImageEditor', cut: 'VideoEditor', wave: 'AudioEditor' };

// Every canvas that can be seen now, by its id: each of them must have been seen cleared or filled whole, so that a new one is
// held too, and the test cannot pass by seeing nothing.
const shown = () => [...document.querySelectorAll('canvas')].filter((c) => c.checkVisibility() && c.width && c.height).map((c) => '#' + c.id);

test('every canvas drawn at the screen\'s pixels is cleared or filled whole, in its own pixels, in a page drawn smaller', async (t) => {
  const { app, page, errors, home, close } = await launch();
  t.after(close);
  writeLibrary(path.join(home, 'characters'));
  for (const what of Object.keys(EDITORS)) {
    const [editor] = what.split(' ');
    await t.test(what, async (st) => {
      await page.goto('kajiba://app/editors/' + editor + '/index.html');
      await page.waitForFunction((name) => window[name], READY[editor]);
      await page.evaluate(watch);
      await EDITORS[what](page);
      const visible = new Set();
      for (const mode of editor === 'wave' ? ['edit', 'compose', 'sound'] : [null]) {
        if (mode) await page.evaluate((m) => window.AudioEditor.setMode(m), mode);
        for (const [w, h] of SMALLER) {
          const drawn = await sizePage(app, page, w, h);
          assert.ok(drawn.zoom < 1, w + ' x ' + h + ' is drawn smaller');
          if (AGAIN[what]) await AGAIN[what](page);
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          for (const id of await page.evaluate(shown)) visible.add(id);
        }
      }
      const seen = await page.evaluate(() => window.__covered);
      assert.deepEqual(seen.short, [], 'cleared or filled in CSS pixels, short of the whole canvas');
      st.diagnostic('canvases seen: ' + [...visible].join(', '));
      assert.ok(visible.size > 0, 'a canvas was seen');
      for (const id of visible) assert.ok(seen.whole.includes(id), id + ' was seen drawn whole: ' + seen.whole.join(', '));
    });
  }
  await sizePage(app, page);
  assert.deepEqual(errors, []);
});

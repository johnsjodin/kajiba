// Kajiba's icon: `node tools/icon.js` (in the repo's root).
// The K of the start page's name, in Science Gothic Black, in the three editors' colours from the
// top down: Cut's rose, Bloom's amber, Wave's verdigris (John, 2026-11-23: "Borde byta loggan till
// det K:et", then "De tre färgerna"). On a transparent background, since John's taskbar and desktop
// are dark. Drawn in the app's own page out of sight (where the font is loaded) at each size Windows
// asks for, and written as shared/icon.ico (the window and the shortcut) and shared/icon.png (256).
'use strict';
const fs = require('fs');
const path = require('path');
const { launch } = require('../tests/helpers/app.js');
const { ico } = require('./ico.js');

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SHARED = path.join(__dirname, '..', 'shared');

(async () => {
  const { page, close } = await launch();
  try {
    const pngs = await page.evaluate(async (sizes) => {
      await document.fonts.load('900 100px "Science Gothic"');
      // The editors' colours, read from the theme rather than written here a second time.
      const accent = (editor) => {
        const probe = document.createElement('span');
        probe.dataset.editor = editor;
        document.body.append(probe);
        const colour = getComputedStyle(probe).getPropertyValue('--accent').trim();
        probe.remove();
        return colour;
      };
      const colours = ['cut', 'bloom', 'wave'].map(accent);
      return sizes.map((size) => {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d');
        // The K as large as the square allows, centred on its ink, with no room round it. It is 1.3
        // times as wide as tall, so it is drawn at 85 % of its width to fill more of the height and
        // stand as large as the icons beside it on the taskbar; at 76 % it would be square but look
        // stretched (John, 2026-11-23: "85%, den tredje ... behåller fortfarande den bredare känslan").
        const SQUEEZE = 0.85;
        g.font = '900 100px "Science Gothic"';
        const m = g.measureText('K');
        const inkW = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * SQUEEZE;
        const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
        const k = size / Math.max(inkW, inkH);
        const w = inkW * k;
        const h = inkH * k;
        const top = (size - h) / 2;
        const fill = g.createLinearGradient(0, top, 0, top + h);
        colours.forEach((colour, i) => fill.addColorStop(i / (colours.length - 1), colour));
        g.font = `900 ${100 * k}px "Science Gothic"`;
        g.fillStyle = fill;
        g.translate((size - w) / 2, 0);
        g.scale(SQUEEZE, 1);
        g.fillText('K', m.actualBoundingBoxLeft * k, top + m.actualBoundingBoxAscent * k);
        // 256 as a PNG; the smaller sizes as their pixels (tools/ico.js makes bitmaps of them).
        return size === 256 ? c.toDataURL('image/png') : Array.from(g.getImageData(0, 0, size, size).data);
      });
    }, SIZES);
    const images = SIZES.map((size, i) => (size === 256
      ? { size, png: Buffer.from(pngs[i].split(',')[1], 'base64') }
      : { size, rgba: Uint8Array.from(pngs[i]) }));
    fs.writeFileSync(path.join(SHARED, 'icon.ico'), ico(images));
    fs.writeFileSync(path.join(SHARED, 'icon.png'), images[images.length - 1].png);
    console.log('Wrote shared/icon.ico (' + SIZES.join(', ') + ') and shared/icon.png');
  } finally {
    await close();
  }
})().catch((err) => { console.error(err); process.exit(1); });

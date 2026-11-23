// Kajiba's icon from its logo: `node tools/icon.js` (in the repo's root).
// The white logo (shared/logo.png) on a dark rounded square in the app's
// colours, so it shows on a light taskbar as on a dark one, drawn in the app's
// own page out of sight at each size Windows asks for, and written as
// shared/icon.ico (the window and the shortcut) and shared/icon.png (256).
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
      const logo = new Image();
      logo.src = '../shared/logo.png';
      await logo.decode();
      return sizes.map((size) => {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d');
        // The square: the app's panel colour, rounded a fifth, with a faint edge.
        const r = size * 0.2;
        g.beginPath();
        g.roundRect(0.5, 0.5, size - 1, size - 1, r);
        g.fillStyle = '#1d2027';
        g.fill();
        g.lineWidth = Math.max(1, size / 64);
        g.strokeStyle = '#353a46';
        g.stroke();
        // The logo inside, with an eighth of the square round it (less when small, where every pixel counts).
        const pad = size <= 24 ? size * 0.08 : size * 0.14;
        const room = size - 2 * pad;
        const k = Math.min(room / logo.naturalWidth, room / logo.naturalHeight);
        const w = logo.naturalWidth * k;
        const h = logo.naturalHeight * k;
        g.imageSmoothingQuality = 'high';
        g.drawImage(logo, (size - w) / 2, (size - h) / 2, w, h);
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

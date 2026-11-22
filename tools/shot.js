// Screenshots of the running app for a look while building:
//   node tools/shot.js <out-dir> [address ...]
// Each address is a path under kajiba://app/ (default: the start page). The
// window is the size of John's screen (1707 x 912 CSS pixels). The app starts
// with a settings folder of its own (never John's); KAJIBA_SHOT_PROJECTS sets
// its projects folder.
'use strict';
const path = require('path');
const { launch } = require('../tests/helpers/app.js');

(async () => {
  const [out, ...pages] = process.argv.slice(2);
  if (!out) throw new Error('usage: node tools/shot.js <out-dir> [address ...]');
  const projectsRoot = process.env.KAJIBA_SHOT_PROJECTS || null;
  const { app, page, close } = await launch({ settings: projectsRoot ? { projectsRoot } : undefined });
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1707, 912);
    });
    for (const [i, address] of (pages.length ? pages : ['launcher/index.html']).entries()) {
      await page.goto('kajiba://app/' + address);
      await page.waitForTimeout(500);
      const file = path.join(out, 'shot-' + i + '-' + address.replace(/[^a-z0-9]+/gi, '_') + '.png');
      await page.screenshot({ path: file });
      console.log(file);
    }
  } finally {
    await close();
  }
})().catch((err) => { console.error(err); process.exit(1); });

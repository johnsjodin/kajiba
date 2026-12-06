// Screenshots of the running app for a look while building:
//   node tools/shot.js <out-dir> [address ...]
// Each address is a path under kajiba://app/ (default: the start page). The
// page is as large as in John's maximized window (1707 x 889 CSS pixels, main/fit.js). The app starts
// with a settings folder of its own (never John's); KAJIBA_SHOT_PROJECTS sets
// its projects folder.
'use strict';
const path = require('path');
const { sizePage, launch } = require('../tests/helpers/app.js');

(async () => {
  const [out, ...pages] = process.argv.slice(2);
  if (!out) throw new Error('usage: node tools/shot.js <out-dir> [address ...]');
  const projectsRoot = process.env.KAJIBA_SHOT_PROJECTS || null;
  const { app, page, close } = await launch({ settings: projectsRoot ? { projectsRoot } : undefined });
  try {
    await sizePage(app, page);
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

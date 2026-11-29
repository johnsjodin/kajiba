'use strict';
// Opens Wave in a started app and gives its page the engine, which the page itself does not load yet.
const { CORE } = require('../../src/engine/files.js');

async function loadEngine(page) {
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  for (const file of ['files.js', ...CORE, 'host.js']) await page.addScriptTag({ url: `kajiba://app/editors/wave/src/engine/${file}` });
  await page.click('#wave', { position: { x: 5, y: 5 } }); // sound may only start after a click
}

module.exports = { loadEngine };

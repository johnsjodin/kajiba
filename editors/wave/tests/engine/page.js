'use strict';
// Opens Wave in a started app, ready to play: sound may only start after a click.

async function openWave(page) {
  await page.click('#open-wave');
  await page.waitForURL('**/editors/wave/index.html');
  await page.click('#wave', { position: { x: 5, y: 5 } });
}

module.exports = { openWave };

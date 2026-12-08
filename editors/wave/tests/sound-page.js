'use strict';
// What the app's tests of Sound do to the page, with a real mouse: one place for it all.
const composePage = require('./compose-page.js');

module.exports = function soundPage(page) {
  const { now, settled, fresh, pick } = composePage(page);
  const track = () => page.evaluate(() => window.WaveApp.track());
  const at = () => page.evaluate(() => window.WaveApp.at());
  const pads = () => page.evaluate(() => window.WaveSong.padsOf(window.WaveApp.track()));
  const undoSteps = async () => (await now()).undo;
  const sound = (name, seconds = 1) => page.evaluate(([called, n]) => window.AudioEditor.setDoc([Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 20))], 44100, called, { show: false }).id, [name, seconds * 44100]);
  // A new song with one more track of a kind, which is shown in Sound.
  const open = async (kind) => {
    await fresh();
    await page.evaluate(() => window.AudioEditor.setMode('compose'));
    if (kind !== 'synth') await page.click('#btn-add-' + kind);
    await page.keyboard.press('F4');
    await now();
  };
  const middle = async (selector) => { const box = await page.locator(selector).boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  // (What is clicked lets go of the keyboard right after the click: settled() waits for that.)
  const grab = async (selector, dx, dy, { drop = true } = {}) => {
    const { x, y } = await middle(selector);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2);
    await page.mouse.move(x + dx, y + dy);
    if (!drop) return;
    await page.mouse.up();
    await settled();
  };
  return { now, settled, fresh, pick, track, at, pads, undoSteps, sound, open, middle, grab };
};

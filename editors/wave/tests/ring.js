'use strict';
// How many pixels round an element are another colour when it has the keyboard, and how clear they are (contrast).
// (Playwright's `el`. It has the keyboard, and the keyboard was used last.)
module.exports = async function ringOf(page, el) {
  const box = await el.boundingBox(), clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
  const shot = async () => (await page.screenshot({ clip, scale: 'device' })).toString('base64');
  await page.evaluate(() => document.activeElement.blur());
  const before = await shot();
  await page.keyboard.press('Tab'); // the keyboard was used last, so the ring is shown
  await el.focus();
  const after = await shot();
  return page.evaluate(async (two) => {
    const [a, b] = await Promise.all(two.map(async (data) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
      c.drawImage(image, 0, 0);
      return c.getImageData(0, 0, image.width, image.height).data;
    }));
    const light = (d, i) => [0.2126, 0.7152, 0.0722].reduce((sum, part, k) => { const x = d[i + k] / 255; return sum + part * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); }, 0.05);
    let clear = 0;
    for (let i = 0; i < a.length; i += 4) { const [x, y] = [light(a, i), light(b, i)]; if (Math.max(x, y) / Math.min(x, y) >= 3) clear++; }
    return clear;
  }, [before, after]);
};

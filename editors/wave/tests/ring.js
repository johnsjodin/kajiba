'use strict';
// How many pixels round an element are another colour when it has the keyboard, and how clear they are (contrast).
// (Playwright's `el`. It has the keyboard, and the keyboard was used last.)
async function ringOf(page, el) {
  const shot = shooter(page, await el.boundingBox());
  await page.evaluate(() => document.activeElement.blur());
  const before = await shot();
  await page.keyboard.press('Tab'); // the keyboard was used last, so the ring is shown
  await el.focus();
  return clearIn(page, before, await shot());
}

// The same for the element that has the keyboard now, as it came there (by Alt and a letter after a mouse click, say):
// without the Tab above, which would show the ring whatever the page does.
ringOf.asIs = async function (page, el) {
  const shot = shooter(page, await el.boundingBox());
  const after = await shot();
  await page.evaluate(() => document.activeElement.blur());
  return clearIn(page, await shot(), after);
};

function shooter(page, box) {
  const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
  return async () => (await page.screenshot({ clip, scale: 'device' })).toString('base64');
}

function clearIn(page, before, after) {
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
}

module.exports = ringOf;

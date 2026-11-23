// An .ico file from PNG pictures of square sizes (Windows Vista and later read
// PNG inside an .ico): a 6-byte header, a 16-byte entry per picture, then the
// pictures. Pure, tested in tests/ico.test.js.
'use strict';

// `images` is a list of { size, png } (size 1 to 256, png a Buffer); returns the .ico as a Buffer.
function ico(images) {
  if (!images.length) throw new Error('An icon needs at least one picture');
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1: an icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    if (!(size >= 1 && size <= 256)) throw new Error('An icon picture is 1 to 256 pixels, not ' + size);
    const e = Buffer.alloc(16);
    e.writeUInt8(size === 256 ? 0 : size, 0); // width (0 means 256)
    e.writeUInt8(size === 256 ? 0 : size, 1); // height
    e.writeUInt8(0, 2); // colours in a palette: none
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits a pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

module.exports = { ico };

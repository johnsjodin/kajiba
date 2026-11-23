// An .ico file: a 6-byte header, a 16-byte entry per picture, then the
// pictures. A picture is either a 32-bit bitmap ({ size, rgba }) or a PNG
// ({ size, png }). Windows reads a PNG inside an .ico only at 256 x 256: at
// the smaller sizes it took the PNG for a bitmap, and the desktop shortcut
// showed a blank sheet (2026-11-23). So the small sizes are bitmaps and 256 is
// a PNG. Pure, tested in tests/ico.test.js.
'use strict';

// A 32-bit bitmap as an .ico holds it: a BITMAPINFOHEADER whose height counts
// the picture and its mask, the rows bottom first as blue, green, red, alpha,
// and then the mask (one bit a pixel, rows padded to 32 bits), all clear since
// the alpha says what shows.
function bitmap(size, rgba) {
  if (!rgba || rgba.length !== size * size * 4) throw new Error('A ' + size + ' x ' + size + ' pixels picture has ' + size * size * 4 + ' bytes of RGBA');
  const maskRow = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0);        // header size
  out.writeInt32LE(size, 4);       // width
  out.writeInt32LE(size * 2, 8);   // height: the picture and its mask
  out.writeUInt16LE(1, 12);        // planes
  out.writeUInt16LE(32, 14);       // bits a pixel
  out.writeUInt32LE(0, 16);        // no compression
  out.writeUInt32LE(size * size * 4 + maskRow * size, 20); // bytes of picture and mask
  let o = 40;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      out[o++] = rgba[i + 2];
      out[o++] = rgba[i + 1];
      out[o++] = rgba[i];
      out[o++] = rgba[i + 3];
    }
  }
  return out; // the mask is the zeros left at the end
}

// `images` is a list of { size, png } or { size, rgba } (size 1 to 256); returns the .ico as a Buffer.
function ico(images) {
  if (!images.length) throw new Error('An icon needs at least one picture');
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1: an icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  const data = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png, rgba } of images) {
    if (!(size >= 1 && size <= 256)) throw new Error('An icon picture is 1 to 256 pixels, not ' + size);
    const bytes = png || bitmap(size, rgba);
    const e = Buffer.alloc(16);
    e.writeUInt8(size === 256 ? 0 : size, 0); // width (0 means 256)
    e.writeUInt8(size === 256 ? 0 : size, 1); // height
    e.writeUInt8(0, 2); // colours in a palette: none
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits a pixel
    e.writeUInt32LE(bytes.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += bytes.length;
    entries.push(e);
    data.push(bytes);
  }
  return Buffer.concat([header, ...entries, ...data]);
}

module.exports = { ico, bitmap };

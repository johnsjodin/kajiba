// The little doll (editors/bloom/tests/char-doll.js) as a library of characters on the disk, for the tests that read one. Not a test.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { crc32 } = require('../../main/png.js');
const { build } = require('../../tools/characters.js');
const Doll = require('../../editors/bloom/tests/char-doll.js');

// A picture as a PNG file: RGBA, no filters.
function png({ data, width, height }) {
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const head = Buffer.alloc(13), rows = Buffer.alloc((width * 4 + 1) * height);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// Writes the doll and all its parts in `folder`.
function writeLibrary(folder) {
  for (const { folder: own, json, sheets } of build(Doll.source(), Doll.read)) {
    const to = path.join(folder, own);
    fs.mkdirSync(to, { recursive: true });
    fs.writeFileSync(path.join(to, json.kajiba + '.json'), JSON.stringify(json));
    for (const [file, sheet] of Object.entries(sheets)) fs.writeFileSync(path.join(to, file), png(sheet));
  }
}

module.exports = { png, writeLibrary };

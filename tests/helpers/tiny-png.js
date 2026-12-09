// A 1 x 1 PNG made here, with tEXt chunks as ComfyUI writes its own ({ prompt: '...' }), for the tests that read PNG texts.
'use strict';
const zlib = require('zlib');
const Png = require('../../main/png.js');

function tinyPng(texts = {}) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(Png.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    ...Object.entries(texts).map(([k, v]) => chunk('tEXt', Buffer.from(k + '\0' + v, 'latin1'))),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 255]))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = { tinyPng };

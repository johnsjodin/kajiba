// Text in a PNG file: written as Forge's "parameters" is (an iTXt chunk, UTF-8, so that any prompt fits), and read back from tEXt
// and iTXt chunks, which is where Forge, ComfyUI and Bloom keep how a picture was made. No Electron; tested in node (tests/png.test.js).
'use strict';
const zlib = require('zlib');

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const isPng = (bytes) => Buffer.isBuffer(bytes) && bytes.length > 8 && bytes.subarray(0, 8).equals(SIGNATURE);

// The file's chunks: [{ type, data, at }], or an error when it is not a whole PNG.
function chunks(bytes) {
  if (!isPng(bytes)) throw new Error('Not a PNG file');
  const out = [];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8);
    if (at + 12 + length > bytes.length) throw new Error('The PNG file is cut short');
    out.push({ type, data: bytes.subarray(at + 8, at + 8 + length), at });
    at += 12 + length;
    if (type === 'IEND') return out;
  }
  throw new Error('The PNG file is cut short');
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

// The PNG with `texts` ({ keyword: text }) written right after its header, each as UTF-8 iTXt. A chunk of the same keyword that
// was there goes, so that writing twice leaves one.
function withText(bytes, texts) {
  const all = chunks(bytes), keys = new Set(Object.keys(texts));
  for (const k of keys) if (!/^[\x20-\x7e]{1,79}$/.test(k)) throw new Error('Not a PNG keyword: ' + k);
  const parts = [SIGNATURE];
  for (const c of all) {
    if ((c.type === 'tEXt' || c.type === 'iTXt') && keys.has(keyword(c))) continue;
    parts.push(bytes.subarray(c.at, c.at + 12 + c.data.length));
    if (c.type === 'IHDR') {
      for (const [k, text] of Object.entries(texts)) {
        parts.push(chunk('iTXt', Buffer.concat([Buffer.from(k, 'latin1'), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(String(text), 'utf8')])));
      }
    }
  }
  return Buffer.concat(parts);
}

const keyword = (c) => c.data.toString('latin1', 0, Math.max(0, c.data.indexOf(0)));

// The file's texts: { keyword: text } from tEXt, iTXt (compressed or not) and zTXt chunks.
// A text chunk is read up to this, unpacked: a small compressed one could otherwise become hundreds of MB in the main process, where
// every window lives (codecheck 2026-12-09, security 3). ComfyUI's workflows in a picture are a few hundred KB.
const MAX_TEXT = 8 * 1024 * 1024;
const inflate = (body) => zlib.inflateSync(body, { maxOutputLength: MAX_TEXT });

// All of them together are read up to MAX_TEXTS, and with `keys` only those keywords are unpacked: many small zTXt chunks under other
// keywords became 240 MB of text from 245 KB (security review 2026-12-11-flows, 1).
const MAX_TEXTS = 16 * 1024 * 1024;

function texts(bytes, keys) {
  const out = {};
  let total = 0;
  for (const c of chunks(bytes)) {
    const end = c.data.indexOf(0);
    if (end < 1) continue;
    const k = c.data.toString('latin1', 0, end);
    if (keys && !keys.includes(k)) continue;
    if (total >= MAX_TEXTS) break;
    try {
      if (c.type === 'tEXt') out[k] = c.data.toString('latin1', end + 1);
      else if (c.type === 'zTXt') out[k] = inflate(c.data.subarray(end + 2)).toString('latin1');
      else if (c.type === 'iTXt') {
        const compressed = c.data[end + 1] === 1;
        let at = end + 3;
        at = c.data.indexOf(0, at) + 1; // language
        at = c.data.indexOf(0, at) + 1; // translated keyword
        const body = c.data.subarray(at);
        out[k] = (compressed ? inflate(body) : body).toString('utf8');
      }
      if (k in out) total += out[k].length;
      if (total > MAX_TEXTS) delete out[k];
    } catch {
      // a broken text chunk is left out; the picture is still a picture
    }
  }
  return out;
}

// A grey picture of `side` pixels square, for a place in a graph that must hold one and does not use it.
function blank(side = 64) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head[8] = 8; // bits a sample; colour type 0 (grey), and the rest 0
  const rows = Buffer.alloc((side + 1) * side, 128);
  for (let y = 0; y < side; y++) rows[y * (side + 1)] = 0; // each row's filter: none
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { blank, isPng, chunks, withText, texts, crc32, MAX_TEXT, MAX_TEXTS };

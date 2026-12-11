'use strict';
// PNG chunks and text (main/png.js): what Kajiba writes into a picture it saves, and reads out of a picture or a workflow.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const Png = require('../main/png.js');

// The smallest PNG: a signature, IHDR (1 x 1, 8-bit grey), an IDAT with one row, IEND.
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(Png.crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])), 8 + data.length);
  return out;
}
function tiny(...extra) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra,
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0]))), chunk('IEND', Buffer.alloc(0))]);
}
const key = (k) => Buffer.from(k + '\0', 'latin1');

test('a text written is read back, and the same keyword is replaced, not added', () => {
  const once = Png.withText(tiny(), { parameters: 'a fox', kajiba: '{"a":1}' });
  assert.ok(Png.isPng(once));
  const twice = Png.withText(once, { parameters: 'a cat' });
  assert.deepEqual(Png.texts(twice), { parameters: 'a cat', kajiba: '{"a":1}' });
});

test('tEXt, zTXt and iTXt (plain and compressed) are read', () => {
  const z = Buffer.concat([key('z'), Buffer.from([0]), zlib.deflateSync(Buffer.from('zipped'))]);
  const iPlain = Buffer.concat([key('i'), Buffer.from([0, 0]), Buffer.from('\0\0'), Buffer.from('plain ü', 'utf8')]);
  const iZip = Buffer.concat([key('j'), Buffer.from([1, 0]), Buffer.from('\0\0'), zlib.deflateSync(Buffer.from('zipped ü', 'utf8'))]);
  const got = Png.texts(tiny(chunk('tEXt', Buffer.concat([key('t'), Buffer.from('text', 'latin1')])), chunk('zTXt', z), chunk('iTXt', iPlain), chunk('iTXt', iZip)));
  assert.deepEqual(got, { t: 'text', z: 'zipped', i: 'plain ü', j: 'zipped ü' });
});

// codecheck 2026-12-09 (security 3): a small compressed chunk could become hundreds of MB in the main process.
test('a compressed text that unpacks past the limit is left out, as a broken chunk is', () => {
  const big = zlib.deflateSync(Buffer.alloc(Png.MAX_TEXT + 1, 97));
  assert.ok(big.length < 64 * 1024, 'a bomb is small');
  const z = Buffer.concat([key('z'), Buffer.from([0]), big]);
  const i = Buffer.concat([key('i'), Buffer.from([1, 0]), Buffer.from('\0\0'), big]);
  const ok = Buffer.concat([key('ok'), Buffer.from([0]), zlib.deflateSync(Buffer.from('fine'))]);
  assert.deepEqual(Png.texts(tiny(chunk('zTXt', z), chunk('iTXt', i), chunk('zTXt', ok))), { ok: 'fine' });
});

// Security review 2026-12-11-flows, 1: many chunks each under the limit became 240 MB of text from 245 KB.
test('only the keywords asked for are unpacked, and all the texts together stop at MAX_TEXTS', () => {
  const zipped = (k, n) => chunk('zTXt', Buffer.concat([key(k), Buffer.from([0]), zlib.deflateSync(Buffer.alloc(n, 97))]));
  const half = Png.MAX_TEXT - 1024; // each under one chunk's limit
  const many = tiny(...[1, 2, 3].map((n) => zipped('junk' + n, half)), zipped('prompt', 10));
  assert.deepEqual(Object.keys(Png.texts(many, ['prompt', 'workflow'])), ['prompt']);
  // Without keys: three of almost 8 MB pass 16 MB; the one that passes it is left out, and nothing after it is read.
  const all = Png.texts(many);
  assert.deepEqual(Object.keys(all), ['junk1', 'junk2']);
  assert.ok(Object.values(all).reduce((s, t) => s + t.length, 0) <= Png.MAX_TEXTS);
});

test('a picture that is cut short, or is no PNG, is said to be so', () => {
  const whole = Png.withText(tiny(), { parameters: 'a fox' });
  assert.throws(() => Png.texts(whole.subarray(0, whole.length - 20)), /The PNG file is cut short/);
  assert.throws(() => Png.texts(Buffer.from('GIF89a')), /Not a PNG file/);
});

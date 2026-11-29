'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ofText, ofSound } = require('../src/fingerprint.js');
const { floatToInt16 } = require('../src/wav.js');

test('a text has 16 digits of its own, the same ones each time', () => {
  const texts = ['', 'a', 'b', 'ab', 'ba', 'a'.repeat(1000), 'a'.repeat(1001), '{"tempo":120}', '{"tempo":121}', '\u0001Ā', 'Ā\u0001'];
  for (const text of texts) assert.match(ofText(text), /^[0-9a-f]{16}$/);
  assert.equal(new Set(texts.map(ofText)).size, texts.length);
  assert.equal(ofText('Wave'), ofText('Wa' + 've'));
  // None of many that are nearly the same have the same one, and each half of it tells most of them apart.
  const many = Array.from({ length: 20000 }, (_, i) => ofText('{"volume":' + i / 10 + ',"pan":0}'));
  assert.equal(new Set(many).size, many.length);
  for (const half of [0, 8]) assert.ok(new Set(many.map((text) => text.slice(half, half + 8))).size > 19900);
});

test('a sound has the same one after it has been saved in a file and opened again, and any other sound another', () => {
  const chs = [0, 1].map((side) => Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i / (9 + side)) * 0.7)), doc = { sr: 44100, chs };
  const opened = chs.map((ch) => Float32Array.from(floatToInt16(ch), (n) => (n < 0 ? n / 32768 : n / 32767)));
  assert.equal(ofSound({ sr: 44100, chs: opened }), ofSound(doc));
  assert.equal(ofSound(doc), ofSound({ sr: 44100, chs: chs.map((ch) => ch.slice()) }));
  const others = [{ sr: 48000, chs }, { sr: 44100, chs: [chs[0]] }, { sr: 44100, chs: [chs[1], chs[0]] }, { sr: 44100, chs: chs.map((ch) => ch.subarray(1)) }, { sr: 44100, chs: chs.map((ch) => ch.map((x, i) => (i === 77 ? x + 0.001 : x))) }];
  assert.equal(new Set([doc, ...others].map(ofSound)).size, 6);
});

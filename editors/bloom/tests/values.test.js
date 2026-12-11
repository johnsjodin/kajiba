'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Values = require('../src/values.js');
const Layers = require('../src/layers.js');
const Batch = require('../src/batch.js');

test('number clamps, and falls back when it is no number', () => {
  assert.equal(Values.number('12', 1, 100, 5), 12);
  assert.equal(Values.number('1e3', 1, 100, 5), 100);
  assert.equal(Values.number(-4, 1, 100, 5), 1);
  for (const bad of ['', '  ', 'abc', NaN, Infinity, -Infinity, undefined, {}, [1, 2], '12px']) {
    assert.equal(Values.number(bad, 1, 100, 5), 5, String(bad));
  }
  assert.equal(Values.number(null, 1, 100, 5), 1);
});

test('Export as and Quality kept from before are made usable: a known format, a whole quality from 1 to 100', () => {
  assert.deepEqual(Values.exportKept({ format: 'webp', quality: '80' }), { format: 'webp', quality: '80' });
  assert.deepEqual(Values.exportKept({ format: 'gif', quality: '150' }), { format: 'png', quality: '100' });
  assert.deepEqual(Values.exportKept({ format: '__proto__', quality: '0' }), { format: 'png', quality: '1' });
  assert.deepEqual(Values.exportKept(null), { format: 'png', quality: '95' });
  assert.equal(Values.exportQuality('12.5'), '13');
  assert.equal(Values.exportQuality('abc'), '95');
});

test('int rounds', () => {
  assert.equal(Values.int('12.6', 1, 100, 5), 13);
  assert.equal(Values.int('x', 1, 100, 5), 5);
});

test('parseHex reads three and six digits', () => {
  assert.equal(Values.parseHex('#FFaa00'), '#ffaa00');
  assert.equal(Values.parseHex('fa0'), '#ffaa00');
  assert.equal(Values.parseHex('  #123456 '), '#123456');
  for (const bad of ['', '#12', '#12345', '#1234567', 'red', 'rgb(1,2,3)', '#gggggg', null, undefined, 12, {}, '#fff;background:url(x)']) {
    assert.equal(Values.parseHex(bad), null, String(bad));
  }
});

test('rgbToHex clamps each part', () => {
  assert.equal(Values.rgbToHex(255, 170, 0), '#ffaa00');
  assert.equal(Values.rgbToHex(-5, 999, 'x'), '#00ff00');
  assert.equal(Values.rgbToHex(12.4, 12.6, NaN), '#0c0d00');
});

test('baseName drops the folder and the extension', () => {
  assert.equal(Values.baseName('00070-1640669783.png'), '00070-1640669783');
  assert.equal(Values.baseName('C:\\AI\\out\\face.final.jpeg'), 'face.final');
  assert.equal(Values.baseName('/home/x/pic.webp'), 'pic');
  assert.equal(Values.baseName('noext'), 'noext');
});

test('baseName makes hostile names safe', () => {
  assert.equal(Values.baseName('..\\..\\Windows\\system32\\evil.png'), 'evil');
  assert.equal(Values.baseName('../../etc/passwd'), 'passwd');
  assert.equal(Values.baseName('a<b>c:d"e|f?g*h.png'), 'abcdefgh');
  assert.equal(Values.baseName(String.fromCharCode(0, 0x202e) + 'gnp.exe'), 'gnp');
  for (const mark of [0x061c, 0x200e, 0x202a, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
    assert.equal(Values.baseName('a' + String.fromCharCode(mark) + 'b.png'), 'ab', mark.toString(16));
  }
  assert.equal(Values.baseName('...'), 'image');
  assert.equal(Values.baseName('.png'), 'image');
  assert.equal(Values.baseName(''), 'image');
  assert.equal(Values.baseName(null), 'image');
  assert.equal(Values.baseName(undefined), 'image');
  assert.equal(Values.baseName('CON.png'), 'image');
  assert.equal(Values.baseName('nul'), 'image');
  // Windows reserves the name before the first dot, whatever follows it.
  for (const reserved of ['con.foo.png', 'aux.1.png', 'NUL .x.png', 'com1.tar.gz', 'COM¹.png', 'lpt³.a.png']) {
    assert.equal(Values.baseName(reserved), 'image', reserved);
  }
  assert.equal(Values.baseName('console.png'), 'console');
  assert.equal(Values.baseName('my.con.png'), 'my.con');
  assert.equal(Values.baseName('  spaced   out  .png'), 'spaced out');
  assert.equal(Values.baseName('n'.repeat(500) + '.png').length, 80);
});

test('looksLikeImage goes by type, then by extension', () => {
  assert.equal(Values.looksLikeImage('a.png', 'image/png'), true);
  assert.equal(Values.looksLikeImage('a', 'IMAGE/JPEG'), true);
  assert.equal(Values.looksLikeImage('a.png', 'text/html'), false);
  assert.equal(Values.looksLikeImage('a.svg', 'image/svg+xml'), false);
  assert.equal(Values.looksLikeImage('a.JPG', ''), true);
  assert.equal(Values.looksLikeImage('a.png.exe', ''), false);
  assert.equal(Values.looksLikeImage('a.mp4', 'video/mp4'), false);
  assert.equal(Values.looksLikeImage(undefined, undefined), false);
});

test('saveFormat falls back to PNG', () => {
  assert.equal(Values.saveFormat('jpeg').mime, 'image/jpeg');
  assert.equal(Values.saveFormat('jpeg').ext, 'jpg');
  assert.equal(Values.saveFormat('webp').mime, 'image/webp');
  for (const bad of ['gif', '', null, undefined, 'constructor', '__proto__', 'toString']) {
    assert.equal(Values.saveFormat(bad).mime, 'image/png', String(bad));
  }
});

test('invisible: control characters, zero-width ones, direction marks and half a pair, by code point', () => {
  const yes = [0, 0x1f, 0x7f, 0x9f, 0x200b, 0x200f, 0x2028, 0x202e, 0x2066, 0x2069, 0x061c, 0xfeff, 0xd800, 0xdbff, 0xdc00, 0xdfff];
  const no = [0x20, 0x41, 0x7e, 0xa0, 0x200a, 0x2010, 0x2027, 0x202f, 0x2065, 0x206a, 0x061b, 0x061d, 0xfefe, 0xd7ff, 0xe000, 0x1f600];
  for (const c of yes) assert.equal(Values.invisible(c), true, c.toString(16));
  for (const c of no) assert.equal(Values.invisible(c), false, c.toString(16));
});

test('half a character pair is dropped from file names and layer names, a whole pair is kept', () => {
  assert.equal(Values.baseName('a\ud800b.png'), 'ab');
  assert.equal(Values.baseName('a\udfffb.png'), 'ab');
  assert.equal(Values.baseName('smile\ud83d\ude00.png'), 'smile\ud83d\ude00');
  assert.equal(Layers.cleanName('a\ud800b', 'x'), 'a b');
  assert.equal(Layers.cleanName('\udc00', 'x'), 'x');
  assert.equal(Layers.cleanName('smile \ud83d\ude00', 'x'), 'smile \ud83d\ude00');
  assert.equal(Batch.name('a\ud800b.png', '', 'png', new Set()), 'ab.png');
});

test('imageType: the type of a picture by the ending of its name, for bytes that come without one', () => {
  assert.equal(Values.imageType('C:\\Forge\\00042-1874.png'), 'image/png');
  assert.equal(Values.imageType('a.JPG'), 'image/jpeg');
  assert.equal(Values.imageType('a.jpeg'), 'image/jpeg');
  assert.equal(Values.imageType('a.webp'), 'image/webp');
  assert.equal(Values.imageType('a.gif'), 'image/gif');
  assert.equal(Values.imageType('a.bmp'), 'image/bmp');
  assert.equal(Values.imageType('a.avif'), 'image/avif');
  for (const no of ['a.mp4', 'a.png.txt', 'png', '', null, undefined, 'a.constructor', 'a.__proto__']) assert.equal(Values.imageType(no), '', String(no));
});

test('lastPart: the folder\'s own name from a path, Windows or not', () => {
  assert.equal(Values.lastPart('C:\\Users\\anna\\out'), 'out');
  assert.equal(Values.lastPart('C:\\Users\\anna\\out\\'), 'out');
  assert.equal(Values.lastPart('/home/anna/out'), 'out');
  assert.equal(Values.lastPart('out'), 'out');
  assert.equal(Values.lastPart(''), '');
  assert.equal(Values.lastPart(null), '');
});

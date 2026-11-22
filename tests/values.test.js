'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Values = require('../src/values.js');

test('number clamps, and falls back when it is no number', () => {
  assert.equal(Values.number('12', 1, 100, 5), 12);
  assert.equal(Values.number('1e3', 1, 100, 5), 100);
  assert.equal(Values.number(-4, 1, 100, 5), 1);
  for (const bad of ['', '  ', 'abc', NaN, Infinity, -Infinity, undefined, {}, [1, 2], '12px']) {
    assert.equal(Values.number(bad, 1, 100, 5), 5, String(bad));
  }
  assert.equal(Values.number(null, 1, 100, 5), 1);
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

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Naming = require('../src/naming.js');

test('base takes the extension off, and an empty name is "video"', () => {
  assert.equal(Naming.base('smile.mp4'), 'smile');
  assert.equal(Naming.base('wan.2.2.smile.mp4'), 'wan.2.2.smile');
  assert.equal(Naming.base('smile'), 'smile');
  assert.equal(Naming.base('.mp4'), 'video');
  assert.equal(Naming.base(''), 'video');
});

test('the exports, the project and a saved frame are named after the file', () => {
  assert.equal(Naming.edit('smile.mp4', 'mp4'), 'smile-edit.mp4');
  assert.equal(Naming.edit('smile.webm', 'gif'), 'smile-edit.gif');
  assert.equal(Naming.project('smile.mp4'), 'smile-project.json');
  assert.equal(Naming.savedFrame('smile.mp4', 0), 'smile-frame001.png');
  assert.equal(Naming.savedFrame('smile.mp4', 41), 'smile-frame042.png');
  assert.equal(Naming.savedFrame('smile.mp4', 1199), 'smile-frame1200.png');
});

test('PNG files are numbered from 1 with four digits, or more when the sequence needs them', () => {
  assert.equal(Naming.frameFile('smile.mp4', 0, 81), 'smile-0001.png');
  assert.equal(Naming.frameFile('smile.mp4', 80, 81), 'smile-0081.png');
  assert.equal(Naming.frameFile('smile.mp4', 9998, 9999), 'smile-9999.png');
  assert.equal(Naming.frameFile('smile.mp4', 0, 10000), 'smile-00001.png');
  assert.equal(Naming.frameFile('smile.mp4', 9999, 10000), 'smile-10000.png');
});

test('a sprite sheet carries its layout, frame count and frame rate', () => {
  const grid = { cols: 9, rows: 9, width: 4320, height: 4320 };
  assert.equal(Naming.sheet('smile.mp4', 'webp', grid, 81, 16), 'smile-sheet-9x9-81f-16fps.webp');
  assert.equal(Naming.sheet('smile.mp4', 'png', { cols: 4, rows: 3 }, 10, 23.98), 'smile-sheet-4x3-10f-23.98fps.png');
  assert.equal(Naming.sheet('smile.mp4', 'png', null, 81, 16), 'smile-sheet-81f-16fps.png');
});

test('shorten cuts a long name in the middle and keeps its ends', () => {
  assert.equal(Naming.shorten('smile-0001.png', 28), 'smile-0001.png');
  const long = 'a-very-long-clip-name-from-wan-0001.png';
  assert.equal(Naming.shorten(long, 28), 'a-very-long-...-wan-0001.png');
  assert.equal(Naming.shorten('x'.repeat(28), 28), 'x'.repeat(28), 'exactly as long as the room is not cut');
  assert.equal(Naming.shorten('abcdefghijklmnopqrstuvwxyz0123', 28), 'abcdefghijkl...rstuvwxyz0123');
  assert.equal(Naming.shorten('abcdefghijklmnopqrstuvwxyz0123', 10), 'abc...0123');
});

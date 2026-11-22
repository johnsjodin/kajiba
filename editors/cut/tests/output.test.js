'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Output = require('../src/output.js');

test('size scales the picture and keeps both sides even', () => {
  assert.deepEqual(Output.size(832, 480, '1'), { width: 832, height: 480 });
  assert.deepEqual(Output.size(832, 480, '0.5'), { width: 416, height: 240 });
  assert.deepEqual(Output.size(832, 480, '0.75'), { width: 624, height: 360 });
  assert.deepEqual(Output.size(480, 480, '0.25'), { width: 120, height: 120 });
  assert.deepEqual(Output.size(250, 166, '0.25'), { width: 62, height: 42 }, '62.5 rounds to 63, then down to even; 41.5 to 42');
  assert.deepEqual(Output.size(202, 202, '0.75'), { width: 152, height: 152 }, '151.5 rounds to 152');
  assert.deepEqual(Output.size(198, 198, '0.75'), { width: 148, height: 148 }, '148.5 rounds to 149, then down to 148');
});

test('size is at least 2 x 2, and a scale that is no number counts as 1', () => {
  assert.deepEqual(Output.size(0, 0, '1'), { width: 2, height: 2 });
  assert.deepEqual(Output.size(4, 6, '0.25'), { width: 2, height: 2 });
  assert.deepEqual(Output.size(640, 360, ''), { width: 640, height: 360 });
  assert.deepEqual(Output.size(640, 360, 'big'), { width: 640, height: 360 });
  assert.deepEqual(Output.size(640, 360, '0'), { width: 640, height: 360 });
});

test('bitrate is 0.8 bits a pixel a frame, and never under 2 Mbit/s', () => {
  assert.equal(Output.bitrate(1280, 720, 30), 22118400);
  assert.equal(Output.bitrate(832, 480, 16), 5111808);
  assert.equal(Output.bitrate(480, 480, 16), 2949120);
  assert.equal(Output.bitrate(240, 240, 16), 2000000);
  assert.equal(Output.bitrate(321, 241, 23.98), 2000000);
  assert.equal(Output.bitrate(1001, 1001, 23.98), 19222387);
});

test('timing gives each frame its start and length in microseconds', () => {
  assert.deepEqual(Output.timing(0, 16), { timestamp: 0, duration: 62500 });
  assert.deepEqual(Output.timing(3, 16), { timestamp: 187500, duration: 62500 });
  assert.deepEqual(Output.timing(1, 24), { timestamp: 41667, duration: 41667 });
  assert.deepEqual(Output.timing(2, 24), { timestamp: 83333, duration: 41667 });
});

test('sampleStep looks at about the budget of pixels, and at every pixel of a small sequence', () => {
  assert.equal(Output.sampleStep(81, 832, 480, 4000000), 8);
  assert.equal(Output.sampleStep(100, 400, 400, 4000000), 4);
  assert.equal(Output.sampleStep(10, 400, 400, 4000000), 1);
  assert.equal(Output.sampleStep(10, 300, 300, 4000000), 1);
  assert.equal(Output.sampleStep(1, 10, 10, 4000000), 1);
});

test('megabytes has one decimal under 10 MB and none from there', () => {
  assert.equal(Output.megabytes(0), '0.0 MB');
  assert.equal(Output.megabytes(1572864), '1.5 MB');
  assert.equal(Output.megabytes(10485759), '10.0 MB');
  assert.equal(Output.megabytes(10485760), '10 MB');
  assert.equal(Output.megabytes(52428800), '50 MB');
});

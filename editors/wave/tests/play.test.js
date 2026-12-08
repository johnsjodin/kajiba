'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Play = require('../src/play.js');

// A sound of 1000 samples at 100 Hz: ten seconds.
const N = 1000;
const SR = 100;

test('what is played never goes over full level, whatever is in the sound, and the sound itself is not changed', () => {
  const fine = Float32Array.from([0, 1, -1, 0.3]);
  assert.equal(Play.heard(fine), fine, 'mostly it is the sound itself');
  const bad = Float32Array.from([0.5, 5097, -540138, NaN, Infinity, -Infinity, 1.0001, -0.25]);
  assert.deepEqual([...Play.heard(bad)], [0.5, 1, -1, 0, 1, -1, 1, -0.25]);
  assert.deepEqual([bad[1], Number.isNaN(bad[3])], [5097, true]);
  assert.equal(Play.heard(new Float32Array(0)).length, 0);
});

test('with nothing selected Play goes from the cursor to the end', () => {
  assert.deepEqual(Play.plan(null, 500, N, SR, false), {
    from: 500, loop: false, ls: 0, le: 1000, offset: 5, duration: 5, loopStart: 0, loopEnd: 10,
  });
  assert.deepEqual(Play.plan(null, 0, N, SR, false), {
    from: 0, loop: false, ls: 0, le: 1000, offset: 0, duration: 10, loopStart: 0, loopEnd: 10,
  });
});

test('a cursor at the very end plays from the start', () => {
  assert.equal(Play.plan(null, 1000, N, SR, false).from, 0);
  assert.equal(Play.plan(null, 999, N, SR, false).from, 0, 'the last sample counts as the end');
  assert.equal(Play.plan(null, 998, N, SR, false).from, 998);
});

test('a selection is played from its start to its end, wherever the cursor is', () => {
  assert.deepEqual(Play.plan({ s: 200, e: 600 }, 400, N, SR, false), {
    from: 200, loop: false, ls: 200, le: 600, offset: 2, duration: 4, loopStart: 2, loopEnd: 6,
  });
});

test('a loop has no duration and goes round the selection, or the whole sound', () => {
  assert.deepEqual(Play.plan({ s: 200, e: 600 }, 0, N, SR, true), {
    from: 200, loop: true, ls: 200, le: 600, offset: 2, duration: null, loopStart: 2, loopEnd: 6,
  });
  assert.deepEqual(Play.plan(null, 500, N, SR, true), {
    from: 500, loop: true, ls: 0, le: 1000, offset: 5, duration: null, loopStart: 0, loopEnd: 10,
  });
});

test('a sound with loop points and nothing selected loops as the game plays it: from the cursor to the end, then round from the loop start', () => {
  const points = { start: 300 };
  assert.deepEqual(Play.plan(null, 100, N, SR, true, points), {
    from: 100, loop: true, ls: 300, le: 1000, offset: 1, duration: null, loopStart: 3, loopEnd: 10,
  }, 'a cursor before the loop start plays the start of the sound once');
  assert.equal(Play.plan(null, 600, N, SR, true, points).from, 600, 'a cursor inside the loop starts there');
  assert.equal(Play.plan(null, 999, N, SR, true, points).from, 0, 'a cursor at the end plays the sound from its start, as the game does');
  const p = Play.plan(null, 100, N, SR, true, points);
  assert.equal(Play.position(p, 9, SR, N), 300, 'at the end the playhead is back at the loop start, not at the start of the sound');
  assert.equal(Play.position(p, 10, SR, N), 400);
});

test('loop points change nothing when Loop is not ticked or a part is selected', () => {
  const points = { start: 300 };
  assert.deepEqual(Play.plan(null, 100, N, SR, false, points), Play.plan(null, 100, N, SR, false));
  assert.deepEqual(Play.plan({ s: 200, e: 600 }, 0, N, SR, true, points), Play.plan({ s: 200, e: 600 }, 0, N, SR, true));
  assert.deepEqual(Play.plan(null, 100, N, SR, true, null), Play.plan(null, 100, N, SR, true));
});

test('the playhead moves with the time and stops at the end of the sound', () => {
  const p = Play.plan({ s: 200, e: 600 }, 0, N, SR, false);
  assert.equal(Play.position(p, 0, SR, N), 200);
  assert.equal(Play.position(p, 1, SR, N), 300);
  assert.equal(Play.position(p, 20, SR, N), 1000);
});

test('in a loop the playhead goes back to the start of the loop at its end', () => {
  const p = Play.plan({ s: 200, e: 600 }, 0, N, SR, true);
  assert.equal(Play.position(p, 3.5, SR, N), 550);
  assert.equal(Play.position(p, 4, SR, N), 200, 'at the end it is at the start');
  assert.equal(Play.position(p, 5, SR, N), 300);
  assert.equal(Play.position(p, 9, SR, N), 300, 'and round again');
  // A loop of the whole sound started from the cursor goes back to sample 0, not to the cursor.
  assert.equal(Play.position(Play.plan(null, 500, N, SR, true), 6, SR, N), 100);
});

test('a sound that is not the open one plays its playhead from where it was put', () => {
  assert.equal(Play.position({ from: 300, loop: false }, 2, SR, N), 500);
});

test('Preview plays at most the first seconds of the part', () => {
  assert.deepEqual(Play.previewPart(100, 5000, SR, 15), { s: 100, e: 1600, cut: true });
  assert.deepEqual(Play.previewPart(100, 1000, SR, 15), { s: 100, e: 1000, cut: false });
  assert.deepEqual(Play.previewPart(0, 1500, SR, 15), { s: 0, e: 1500, cut: false }, 'exactly fifteen seconds is not cut');
});

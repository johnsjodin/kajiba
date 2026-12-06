'use strict';
// The song's key and scale (Kajiba's docs/wave-scale.md): which notes each scale has, and what the song's file keeps of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Scale = require('../src/scale.js');
const Song = require('../src/song.js');

const stored = (thing) => JSON.parse(JSON.stringify(thing));
const steps = (id) => Scale.scaleOf(id).steps;
// The steps of a scale begun on its `n`th note: what the old modes are of the major scale.
const from = (list, n) => list.map((_, i) => (list[(n + i) % list.length] - list[n] + 12) % 12);
const intervals = (list) => list.map((step, i) => (i + 1 < list.length ? list[i + 1] : 12) - step);

test('each scale has the notes music theory says, worked out from the major scale and not from the table', () => {
  assert.deepEqual(steps('chromatic'), Array.from({ length: 12 }, (_, i) => i));
  assert.deepEqual(intervals(steps('major')), [2, 2, 1, 2, 2, 2, 1]);
  const major = steps('major');
  assert.deepEqual(steps('dorian'), from(major, 1), 'major from its second note');
  assert.deepEqual(steps('mixolydian'), from(major, 4), 'from its fifth');
  assert.deepEqual(steps('minor'), from(major, 5), 'from its sixth');
  assert.deepEqual(steps('harmonic-minor'), [...steps('minor').slice(0, 6), 11], 'minor with its seventh raised');
  assert.deepEqual(steps('major-pentatonic'), major.filter((step) => step !== 5 && step !== 11), 'major without its fourth and seventh');
  assert.deepEqual(steps('minor-pentatonic'), from(steps('major-pentatonic'), 4), 'major pentatonic from its fifth note');
  assert.deepEqual(steps('blues'), [...steps('minor-pentatonic'), 6].sort((a, b) => a - b), 'minor pentatonic with the flat fifth');
  for (const { id, name, steps: list } of Scale.SCALES) {
    assert.equal(list[0], 0, id);
    assert.ok(list.every((step, i) => i === 0 || step > list[i - 1]) && list[list.length - 1] < 12, id);
    assert.ok(/^[A-Z][a-z ]+$/.test(name), name);
  }
  assert.equal(new Set(Scale.SCALES.map(({ id }) => id)).size, Scale.SCALES.length);
});

test('a note is in the scale in every octave, and the key\'s own note is marked', () => {
  const cMajor = { key: 0, scale: 'major' }, dMajor = { key: 2, scale: 'major' };
  assert.deepEqual([60, 61, 62, 64, 65, 66, 67, 69, 71, 72].map((note) => Scale.isIn(cMajor, note)), [true, false, true, true, true, false, true, true, true, true]);
  assert.deepEqual([65, 66, 73, 72, 0, 1, 127, 125].map((note) => Scale.isIn(dMajor, note)), [false, true, true, false, false, true, true, false], 'F, F#, C#, C, C, C#, G, F');
  assert.deepEqual([2, 50, 62, 74, 60].map((note) => Scale.isRoot(dMajor, note)), [true, true, true, true, false]);
  const chromatic = { key: 2, scale: 'chromatic' };
  assert.ok([0, 61, 127].every((note) => Scale.isIn(chromatic, note) && !Scale.isRoot(chromatic, note)), 'with Chromatic nothing is toned down or marked');
  // Which the grid asks before it draws the columns of a scale and the lines across them (grid.js).
  assert.deepEqual([Scale.hasScale(dMajor), Scale.hasScale(chromatic), Scale.hasScale({ key: 0, scale: 'blues' })], [true, false, true]);
  assert.deepEqual([Scale.NAMES.length, Scale.NAMES[0], Scale.NAMES[11]], [12, 'C', 'B']);
});

// UX review 2026-12-06-7, L2: the scale is not only a colour.
test('the scale is said in words: its name, its notes, what the pianos tone down, and a note outside it', () => {
  const dMajor = { key: 2, scale: 'major' }, chromatic = { key: 2, scale: 'chromatic' }, blues = { key: 9, scale: 'blues' };
  assert.deepEqual([Scale.said(dMajor), Scale.said(chromatic), Scale.said(blues), Scale.said({ key: 6, scale: 'minor-pentatonic' })], ['D major', '', 'A blues', 'F# minor pentatonic']);
  assert.deepEqual([Scale.notesOf(dMajor), Scale.notesOf(blues)], ['D, E, F#, G, A, B and C#', 'A, C, D, D#, E and G']);
  assert.deepEqual([Scale.toned(dMajor), Scale.toned(chromatic)], ['. Keys outside D major are toned down (Key and Scale in the Song menu, Alt+O)', '']);
  assert.deepEqual([63, 62, 73].map((note) => Scale.outside(dMajor, note)), [', outside D major', '', '']);
  assert.equal(Scale.outside(chromatic, 63), '', 'with Chromatic nothing is outside');
});

test('a song has C and Chromatic to begin with, its file keeps another, and what it cannot be is C and Chromatic', () => {
  const blank = Song.blank(1);
  assert.deepEqual([blank.key, blank.scale], [0, 'chromatic']);
  const set = { ...blank, key: 9, scale: 'minor-pentatonic' };
  const back = Song.read(stored(Song.fileOf(set)));
  assert.deepEqual([back.key, back.scale], [9, 'minor-pentatonic']);
  const plain = Song.read(stored(Song.fileOf(blank)));
  assert.deepEqual(back, { ...plain, key: 9, scale: 'minor-pentatonic' });
  assert.deepEqual([Song.isSame(back, { ...back }), Song.isSame(back, { ...back, key: 8 }), Song.isSame(back, { ...back, scale: 'major' })], [true, false, false], 'another key or scale is a change');
  assert.equal(Song.fileOf(set).version, Song.fileOf(blank).version, 'an older Wave still opens it, and only the scale is lost there');
  for (const [key, scale] of [[12, 'lydian'], [-1, 3], [2.5, null], ['3', 'Major'], [undefined, undefined]]) {
    const read = Song.read({ ...stored(Song.fileOf(set)), key, scale });
    assert.deepEqual([read.key, read.scale], [0, 'chromatic'], JSON.stringify([key, scale]));
  }
  const older = stored(Song.fileOf(blank));
  delete older.key;
  delete older.scale;
  assert.deepEqual((({ key, scale }) => [key, scale])(Song.read(older)), [0, 'chromatic'], 'a song from before');
});

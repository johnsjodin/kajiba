'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const { scoreOf, PPQ } = require('../src/engine/score.js');
const { render } = require('../src/engine/render.js');
const { peak } = require('./engine/listen.js');

const note = (start, key = 60, more = {}) => ({ start, length: 240, key, strength: 0.8, ...more });
const saved = (song) => JSON.parse(JSON.stringify(song));
// Freezes everything in a song, so that a change in place throws.
const frozen = (thing) => {
  if (thing && typeof thing === 'object' && !Object.isFrozen(thing)) { Object.freeze(thing); Object.values(thing).forEach(frozen); }
  return thing;
};
// Two synths, two patterns and some notes.
function example() {
  let song = frozen(Song.blank(7));
  song = frozen(Song.addTrack(song, 'synth').song);
  song = frozen(Song.addPattern(song, 2).song);
  song = frozen(Song.setNotes(song, 2, 1, [note(0), note(960, 72, { slide: 5, repeat: 3 })]));
  return frozen(Song.setNotes(song, 6, 5, [note(480, 40)]));
}

test('a new song can be saved, read back as it was, and played', () => {
  const song = Song.blank(7);
  assert.deepEqual(Song.read(saved(song)), song);
  assert.deepEqual([song.tracks.length, song.patterns.length, song.order, song.nextId, song.seed], [1, 1, [2], 5, 7]);
  assert.equal(Song.patternTicks(song, song.patterns[0]), 4 * 4 * PPQ);
  assert.equal(scoreOf(song).length, 16 * PPQ);
  const { left } = render(Song.setNotes(song, 2, 1, [note(0)]));
  assert.ok(peak(left) > 0.02 && peak(left) < 0.9);
});

test('a song with everything in it is read back as it was', () => {
  const song = example();
  assert.deepEqual(Song.read(saved(song)), song);
  const edited = Song.changeTrack(song, 5, (t) => ({ name: 'Bass', colour: 6, visible: false, mix: { ...t.mix, volume: -12, solo: true } }));
  assert.deepEqual(Song.read(saved(edited)), edited);
});

test('what has changed between two songs: the sound, what is played, and its shape', () => {
  const song = example();
  const of = (to) => { const { sound, played, shape } = Song.changes(song, to); return [sound, played, shape]; };
  assert.deepEqual(of(song), [false, false, false]);
  assert.deepEqual(Song.changes(null, song), { sound: true, played: true, shape: true });
  assert.deepEqual(of(Song.setNotes(song, 2, 1, [])), [false, true, false]);
  assert.deepEqual(of({ ...song, tempo: 99 }), [true, false, false]);
  assert.deepEqual(of({ ...song, swing: 0.5 }), [false, true, false]);
  assert.deepEqual(of({ ...song, beatsPerBar: 3 }), [true, true, true]);
  assert.deepEqual(of(Song.changeTrack(song, 1, () => ({ name: 'x' }))), [true, true, false]);
  assert.deepEqual(of(Song.changePattern(song, 2, () => ({ bars: 1 }))), [false, true, true]);
  assert.deepEqual(of(Song.changePattern(song, 2, () => ({ name: 'x' }))), [false, true, false]);
  assert.deepEqual(of(Song.setOrder(song, [2, 2])), [false, true, true]);
});

test('the tracks that are not heard, by mute and solo', () => {
  const song = example(), mix = (s, id, change) => Song.changeTrack(s, id, (t) => ({ mix: { ...t.mix, ...change } }));
  assert.deepEqual(Song.silent(song), []);
  assert.deepEqual(Song.silent(mix(song, 5, { mute: true })), ['Synth 2']);
  assert.deepEqual(Song.silent(mix(song, 5, { solo: true })), ['Synth']);
  assert.deepEqual(Song.silent(mix(mix(song, 5, { solo: true }), 5, { mute: true })), ['Synth', 'Synth 2']);
});

test('what is not a song, is from a newer Wave or has too much is refused with a sentence', () => {
  const song = saved(example());
  const refuse = (change, why) => { const s = structuredClone(song); change(s); assert.throws(() => Song.read(s), why); };
  for (const bad of [null, 5, [], {}, { format: 'x' }]) assert.throws(() => Song.read(bad), /not a Wave song/);
  for (const version of [2, 0, 1.5, 'x', undefined, null]) refuse((s) => { s.version = version; }, /newer version/);
  refuse((s) => { s.engine = 2; }, /newer version/);
  refuse((s) => { s.patterns[1].id = s.patterns[0].id; }, /numbers its patterns wrongly/);
  refuse((s) => { s.patterns[0].id = 1e9 + 1; }, /numbers its patterns wrongly/);
  refuse((s) => { s.patterns[0].id = 1; }, /numbers its patterns wrongly/); // a track has it
  refuse((s) => { s.patterns[0].notes[1] = Array(5001).fill(note(0)); }, /more than 5000 notes/);
  refuse((s) => { s.patterns = Array.from({ length: 201 }, (_, i) => ({ id: 100 + i })); }, /more than 200 patterns/);
  refuse((s) => { s.order = Array(1001).fill(2); }, /too long/);
  refuse((s) => { s.tracks[0].kind = 'kazoo'; }, /no such instrument/);
});

test('what is wrong or unknown in a song is left out or as usual, and ids are never used again', () => {
  const song = saved(example());
  song.extra = song.tracks[0].extra = song.patterns[0].extra = song.patterns[0].notes[1][0].extra = 1;
  song.tracks[0].name = '  ' + 'x'.repeat(200);
  song.tracks[1].name = 5;
  song.tracks[1].colour = 99;
  song.patterns[0].notes[1].push(null, note(-1), note(0, 'x'), note(0, -5), note(0, 60, { length: 0 }), note(1e9), note(NaN), note(0.4, 60.4, { length: 1e9, strength: 5, slide: 99, repeat: 1e9 }));
  song.patterns[0].notes[999] = [note(0)];
  song.patterns[0].bars = 1e9;
  song.order = [2, 999, 6, '2', 2];
  song.beatsPerBar = 'x';
  song.nextId = 3;
  const out = Song.read(song);
  assert.deepEqual([out.extra, out.tracks[0].extra, out.patterns[0].extra, out.patterns[0].notes[1][0].extra], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([out.tracks[0].name, out.tracks[1].name, out.tracks[1].colour], ['x'.repeat(80), 'Synth', 7]);
  assert.deepEqual(out.patterns[0].notes[1].slice(2), [{ start: 0, length: Song.LONGEST, key: 60, strength: 1, slide: 48, repeat: 64 }]);
  assert.deepEqual(Object.keys(out.patterns[0].notes), ['1']);
  assert.deepEqual([out.patterns[0].bars, out.order, out.beatsPerBar, out.nextId], [16, [2, 6, 2], 4, 7]);
  song.nextId = 50;
  assert.equal(Song.read(song).nextId, 50);
  const empty = Song.read({ ...saved(Song.blank(1)), patterns: [], order: [] });
  assert.deepEqual([empty.patterns.length, empty.order], [1, []]);
  assert.ok(empty.nextId > empty.patterns[0].id);
});

test('tracks: a new one has its own id, name and colour, and one that goes takes its notes with it', () => {
  let song = example();
  for (let i = 0; i < 7; i++) ({ song } = Song.addTrack(song, 'synth'));
  assert.equal(new Set(song.tracks.map((t) => t.name)).size, 9);
  assert.deepEqual(song.tracks.map((t) => t.name).slice(0, 3), ['Synth', 'Synth 2', 'Synth 3']);
  assert.deepEqual(song.tracks.map((t) => t.colour), [0, 1, 2, 3, 4, 5, 6, 7, 0]);
  const gone = Song.removeTrack(frozen(song), 1);
  assert.equal(gone.tracks.length, 8);
  assert.deepEqual(gone.patterns.map((p) => Object.keys(p.notes)), [[], ['5']]);
  assert.equal(gone.patterns[0] === song.patterns[0], false);
  assert.ok(Song.addTrack(gone, 'synth').id >= song.nextId, 'and its id is not used again');
  const one = Song.blank(1);
  assert.equal(Song.removeTrack(one, 1), one, 'the last one stays');
  assert.deepEqual(Song.moveTrack(example(), 5, 0).tracks.map((t) => t.id), [5, 1]);
  assert.deepEqual(Song.moveTrack(example(), 1, 99).tracks.map((t) => t.id), [5, 1]);
  assert.throws(() => Song.addTrack(one, 'kazoo'), /no such instrument/);
  while (song.tracks.length < 32) ({ song } = Song.addTrack(song, 'synth'));
  assert.throws(() => Song.addTrack(song, 'synth'), /can have 32 tracks/);
});

test('patterns: a new one, a copy that changes on its own, and one that goes leaves the order too', () => {
  let { song, id } = Song.addPattern(example(), 2, true);
  assert.deepEqual(song.patterns.map((p) => [p.id, p.name]), [[2, 'Pattern'], [id, 'Pattern 3'], [6, 'Pattern 2']]);
  assert.deepEqual(Song.notesOf(song, id, 1), Song.notesOf(song, 2, 1));
  song = Song.setNotes(frozen(song), id, 1, []);
  assert.equal(Song.notesOf(song, 2, 1).length, 2);
  assert.deepEqual(Song.patternOf(song, id).notes, {});
  song = Song.setOrder(song, [2, 6, id, 2]);
  const gone = Song.removePattern(frozen(song), 2);
  assert.deepEqual([gone.patterns.map((p) => p.id), gone.order], [[id, 6], [6, id]]);
  const one = Song.blank(1);
  assert.equal(Song.removePattern(one, 2), one, 'the last one stays');
  assert.equal(Song.addPattern(Song.changePattern(one, 2, () => ({ bars: 7 })), 2).song.patterns[1].bars, 7, 'a new one is as long as the one before');
  assert.throws(() => Song.setOrder(one, Array(1001).fill(2)), /1000 patterns long/);
  assert.throws(() => Song.setNotes(one, 2, 1, Array(5001).fill(note(0))), /5000 notes/);
});

test('a change leaves what it does not touch as the same object', () => {
  const song = example(), changed = Song.setNotes(song, 2, 1, [note(5)]);
  assert.equal(changed.tracks, song.tracks);
  assert.equal(changed.patterns[1], song.patterns[1]);
  assert.notEqual(changed.patterns[0], song.patterns[0]);
  assert.equal(Song.changeTrack(song, 5, () => ({ name: 'x' })).tracks[0], song.tracks[0]);
});

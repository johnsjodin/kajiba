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
  // A track is played as the score reads it (engine/score.js readOf): a knob turned while it plays is only heard.
  assert.deepEqual(of(Song.changeTrack(song, 1, () => ({ name: 'x' }))), [true, false, false]);
  assert.deepEqual(of(Song.changeTrack(song, 1, (t) => ({ mix: { ...t.mix, volume: -7 } }))), [true, false, false]);
  assert.deepEqual(of({ ...song, tracks: [...song.tracks].reverse() }), [true, true, false]);
  assert.deepEqual(of({ ...song, tracks: song.tracks.slice(1) }), [true, true, false]);
  assert.deepEqual(of(Song.changeTrack(song, 1, (t) => ({ effects: [...t.effects, { id: 99, type: 'eq', on: true, settings: {} }] }))), [true, true, false]);
  assert.deepEqual(of(Song.changePattern(song, 2, () => ({ bars: 1 }))), [false, true, true]);
  assert.deepEqual(of(Song.changePattern(song, 2, () => ({ name: 'x' }))), [false, true, false]);
  assert.deepEqual(of(Song.setOrder(song, [2, 2])), [false, true, true]);
});

test('something dropped before or after another one, also right beside it and at the ends', () => {
  const list = ['a', 'b', 'c'];
  const drop = (from, target, after) => Song.moved(list, from, Song.droppedAt(from, target, after)).join('');
  assert.deepEqual([drop(0, 1, true), drop(0, 2, true), drop(0, 2, false), drop(2, 0, false), drop(2, 1, false), drop(1, 2, true)], ['bac', 'bca', 'bac', 'cab', 'acb', 'acb']);
  assert.deepEqual([drop(0, 0, false), drop(0, 0, true), drop(0, 1, false), drop(1, 0, true)], Array(4).fill('abc'));
});

test('a few names, and how many more', () => {
  assert.deepEqual([[], ['a'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd', 'e']].map(Song.fewNames), ['', 'a', 'a, b, c', 'a, b, c and 2 more']);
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
  for (const bad of [undefined, null, 5, [], {}]) {
    refuse((s) => { s.tracks = bad; }, /no tracks/);
    refuse((s) => { s.patterns = bad; }, /no patterns/);
  }
  for (const bad of [null, 5, [], {}, { format: 'x' }]) assert.throws(() => Song.read(bad), /not a Wave song/);
  for (const version of [Song.VERSION + 1, 0, 1.5, 'x', undefined, null]) refuse((s) => { s.version = version; }, /newer version/);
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
});

test('a song that can be opened can be changed and saved, however high its ids are', () => {
  const LAST = 1e9;
  const grow = (song) => {
    let s = song;
    for (let i = 0; i < 20; i++) s = Song.addPattern(Song.addTrack(s, 'synth').song).song;
    return s;
  };
  const high = [
    (s) => { s.nextId = LAST; },
    (s) => { s.nextId = LAST + 5; },
    (s) => { s.master.effects = [{ id: LAST, type: 'drive', settings: {} }]; },
    (s) => { s.patterns[1].id = LAST; s.order = [LAST, 2]; },
    (s) => { s.tracks[1].id = LAST - 3; s.patterns[1].notes = { [LAST - 3]: [note(480, 40)] }; },
  ];
  for (const [i, change] of high.entries()) {
    const song = saved(example());
    change(song);
    const opened = Song.read(song);
    assert.deepEqual(Song.read(saved(grow(opened))), grow(opened), String(i));
    assert.deepEqual(Song.read(saved(opened)), opened, 'and once is enough: ' + i);
    // It is the same song: the same patterns play, with the same notes on the same tracks.
    const heard = (s) => s.order.map((id) => { const p = s.patterns.find((one) => one.id === id); return [p.name, s.tracks.map((t) => [t.name, p.notes[t.id] || []])]; });
    const plain = Song.read(saved(example()));
    assert.deepEqual(heard({ ...opened, order: opened.patterns.map((p) => p.id) }), heard({ ...plain, order: plain.patterns.map((p) => p.id) }), String(i));
  }
  // Effects are told apart by their ids on their own track only, and each keeps its curves.
  const twice = saved(example());
  for (const [i, track] of twice.tracks.entries()) {
    track.effects = [{ id: 9, type: 'filter', settings: {} }];
    twice.patterns[0].automation[track.id] = { 'effects.9.cutoff': [{ tick: i, value: 500 }] };
  }
  twice.nextId = LAST;
  const given = Song.read(twice), curves = given.tracks.map(({ id, effects }) => given.patterns[0].automation[id]['effects.' + effects[0].id + '.cutoff']);
  assert.deepEqual(curves, [[{ tick: 0, value: 500 }], [{ tick: 1, value: 500 }]]);
  assert.notEqual(given.tracks[0].effects[0].id, given.tracks[1].effects[0].id);
  // And should the ids run out, a sentence says so and nothing is made.
  const full = { ...example(), nextId: LAST + 1 };
  assert.throws(() => Song.addTrack(full, 'synth'), /Save the song and open it again/);
  assert.throws(() => Song.addPattern(full), /Save the song and open it again/);
});

test('a song never has more notes than one that can be opened again', () => {
  const many = Array(5000).fill(note(0));
  let song = Song.blank(1);
  for (let i = 0; i < 40; i++) {
    const made = Song.addPattern(song);
    song = Song.setNotes(made.song, made.id, 1, many);
  }
  assert.throws(() => Song.addPattern(song, 2 + 3, true), /200,000 notes/);
  assert.throws(() => Song.setNotes(song, 2, 1, [note(0)]), /200,000 notes/);
  assert.equal(Song.setNotes(song, song.patterns[1].id, 1, many.slice(1)).patterns.length, 41, 'fewer is always possible');
  const text = JSON.stringify(song);
  assert.equal(Song.read(JSON.parse(text)).patterns.length, 41);
  const tooMany = JSON.parse(text);
  tooMany.patterns[0].notes = { 1: [note(0)] };
  assert.throws(() => Song.read(tooMany), /200,000 notes/);
  // The largest one is well below what the main process reads (main/projects.js).
  const { mostBytes } = require('../../../main/projects.js');
  const longest = { start: 107519, length: 107520, key: 127, strength: 0.1234567890123456, slide: -48, repeat: 64 };
  assert.ok(200000 * (JSON.stringify(longest).length + 1) < mostBytes('song-2.json'));
  assert.equal(mostBytes('kick-project.wav'), Infinity);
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

// An id that has gone (a drop after a delete, an undo in a drag) is not found: -1, which splice takes as the last one.
test('moving something that is not there moves nothing, in every list', () => {
  const song = example(), ids = (list) => list.map((one) => one.id);
  assert.deepEqual(ids(Song.moveTrack(song, 99, 0).tracks), ids(song.tracks));
  assert.deepEqual(ids(Song.movePattern(song, 99, 0).patterns), ids(song.patterns));
  const { song: kit, id } = withKit(), pads = ids(Song.padsOf(Song.trackOf(kit, id)));
  assert.deepEqual(ids(Song.padsOf(Song.trackOf(Song.movePad(kit, id, 9999, 0), id))), pads);
  assert.deepEqual([Song.moved(['a', 'b', 'c'], -1, 0), Song.moved(['a', 'b', 'c'], 3, 0), Song.moved(['a', 'b', 'c'], 2, 0)], [['a', 'b', 'c'], ['a', 'b', 'c'], ['c', 'a', 'b']]);
  // The very same list, since what has not changed in a song is the same object (undo and "unsaved" go by it).
  const list = ['a', 'b', 'c'];
  for (const from of [-1, 3, 7, NaN]) assert.equal(Song.moved(list, from, 0), list, String(from));
});

test('a track\'s name says its kind beside it, unless the name says it already', () => {
  const said = (name, kind) => Song.nameWithKind({ name, kind });
  assert.deepEqual([said('Bass', 'synth'), said('Synth', 'synth'), said('Synth 3', 'synth'), said('Sampler', 'sampler'), said('sampler 2', 'sampler')],
    ['Bass (Synth)', 'Synth', 'Synth 3', 'Sampler', 'sampler 2']);
  assert.deepEqual([said('Drums', 'drums'), said('Drum kit 2', 'drums'), said('Drums', 'synth'), said('Synthetic', 'synth'), said('Synth 2b', 'synth')],
    ['Drums', 'Drum kit 2', 'Drums (Synth)', 'Synthetic (Synth)', 'Synth 2b (Synth)']);
  // The first names a new track gets say it.
  let song = example();
  for (const kind of Object.keys(Song.KINDS)) ({ song } = Song.addTrack(song, kind));
  assert.deepEqual(song.tracks.slice(-3).map(Song.nameWithKind), song.tracks.slice(-3).map((t) => t.name));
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
  const moved = Song.movePattern(frozen(gone), 6, 0);
  assert.deepEqual([moved.patterns.map((p) => p.id), moved.order], [[6, id], [6, id]], 'a pattern moves in the list, and the song plays as before');
  assert.deepEqual(Song.movePattern(gone, id, 99).patterns.map((p) => p.id), [6, id], 'as far as there is room');
  assert.equal(Song.addPattern(Song.changePattern(one, 2, () => ({ bars: 7 })), 2).song.patterns[1].bars, 7, 'a new one is as long as the one before');
  assert.throws(() => Song.setOrder(one, Array(1001).fill(2)), /1000 patterns long/);
  assert.throws(() => Song.setNotes(one, 2, 1, Array(5001).fill(note(0))), /5000 notes/);
});

// The example with a drum kit, its id, and its pads' ids by their names.
function withKit() {
  const { song, id } = Song.addTrack(example(), 'drums');
  const pads = Song.padsOf(Song.trackOf(song, id));
  return { song: frozen(song), id, ids: Object.fromEntries(pads.map((pad) => [pad.name, pad.id])) };
}

test('a new drum track has the starter kit, and it is read back as it was and heard', () => {
  const { song, id, ids } = withKit();
  const track = Song.trackOf(song, id), pads = Song.padsOf(track);
  assert.deepEqual([track.name, track.kind, pads.length], ['Drums', 'drums', 10]);
  assert.equal(new Set([...Object.values(ids), ...song.tracks.map((t) => t.id), ...song.patterns.map((p) => p.id)]).size, 10 + 3 + 2);
  assert.ok(song.nextId > Math.max(...Object.values(ids)));
  const hits = frozen(Song.setNotes(song, 2, id, [note(0, 0), note(480, 3, { repeat: 4 })]));
  assert.deepEqual(hits.patterns[0].hits[id].map((hit) => [hit.start, hit.pad, hit.key]), [[0, ids.Kick, undefined], [480, ids.Hat, undefined]]);
  assert.deepEqual(Song.read(saved(hits)), hits);
  const { left } = render({ ...hits, tracks: hits.tracks.map((t) => ({ ...t, mix: { ...t.mix, solo: t.id === id } })), order: [2] });
  assert.ok(peak(left) > 0.1 && peak(left) < 0.9, String(peak(left)));
});

test('hits are shown as notes whose key is the pad\'s place, the same ones until something changes', () => {
  const { song, id } = withKit();
  const list = frozen([note(0, 0), note(480, 3)]);
  const one = frozen(Song.setNotes(song, 2, id, list));
  assert.equal(Song.notesOf(one, 2, id), list, 'the notes that were set are the ones one gets');
  const opened = Song.read(saved(one));
  assert.deepEqual(Song.notesOf(opened, 2, id), list);
  assert.equal(Song.notesOf(opened, 2, id), Song.notesOf(opened, 2, id));
  const tuned = Song.changePad(one, id, one.patterns[0].hits[id][0].pad, () => ({ tune: 3 }));
  assert.equal(Song.notesOf(tuned, 2, id), list, 'also when a pad has been changed');
  assert.deepEqual(Song.notesOf(one, 2, 1), one.patterns[0].notes[1]);
  assert.deepEqual(Song.notesOf(one, 6, id), []);
});

test('pads can be moved, renamed, copied, added and removed, and their hits follow them', () => {
  const { song, id, ids } = withKit();
  const base = frozen(Song.setNotes(Song.setNotes(song, 2, id, [note(0, 0), note(480, 3)]), 6, id, [note(0, 3)]));
  const names = (s) => Song.padsOf(Song.trackOf(s, id)).map((pad) => pad.name);
  const keys = (s, pattern = 2) => Song.notesOf(s, pattern, id).map(({ key }) => key);

  const moved = frozen(Song.movePad(base, id, ids.Hat, 0));
  assert.deepEqual(names(moved).slice(0, 4), ['Hat', 'Kick', 'Snare', 'Ghost']);
  assert.deepEqual([keys(moved), keys(moved, 6), keys(base)], [[1, 0], [0], [0, 3]]);
  assert.equal(moved.patterns, base.patterns);
  assert.deepEqual(scoreOf({ ...moved, order: [2] }).rows.filter((_, i) => i % 7 === 3).sort().join(), '0,1,60,72,72,72');

  const renamed = Song.changePad(base, id, ids.Hat, () => ({ name: 'Tss' }));
  assert.deepEqual([names(renamed)[3], keys(renamed)], ['Tss', [0, 3]]);

  const copied = Song.addPad(base, id, ids.Kick, true), added = Song.addPad(copied.song, id, ids.Kick), last = Song.addPad(added.song, id);
  assert.deepEqual(names(last.song).slice(0, 4), ['Kick', 'Drum', 'Kick 2', 'Snare']);
  assert.equal(names(last.song)[12], 'Drum 2');
  assert.deepEqual(keys(last.song), [0, 5]);
  assert.equal(new Set(Song.padsOf(Song.trackOf(last.song, id)).map((pad) => pad.id)).size, 13);
  assert.deepEqual(Song.read(saved(last.song)), last.song);

  const removed = frozen(Song.removePad(base, id, ids.Hat));
  assert.deepEqual([names(removed).length, keys(removed), removed.patterns[1].hits], [9, [0], {}]);
  assert.deepEqual(Song.read(saved(removed)), removed);
  let few = base;
  for (const pad of Object.values(ids)) few = Song.removePad(few, id, pad);
  assert.deepEqual([names(few), Song.removePad(few, id, ids['Tom low']) === few], [['Tom low'], true]);
  let many = base;
  while (names(many).length < 64) many = Song.addPad(many, id).song;
  assert.throws(() => Song.addPad(many, id), /64 drums/);
  assert.deepEqual(Song.read(saved(many)), many);
});

test('a kit from a file: names, hits on pads that are not there, no pads, and ids that must be new', () => {
  const { song, id, ids } = withKit();
  const data = saved(Song.setNotes(song, 2, id, [note(0, 0), note(480, 3)]));
  const pads = data.tracks[2].instrument.drums.pads;
  pads[0].name = 5;
  pads[1].name = ' Crack ';
  pads[1].moved = true;
  pads[2].moved = 'x';
  pads[2].extra = 1;
  data.patterns[0].hits[id].push({ start: 0, length: 1, pad: 999 }, { start: 0, length: 1 });
  const opened = Song.read(data), read = Song.padsOf(Song.trackOf(opened, id));
  assert.deepEqual(read.slice(0, 3).map(({ name, moved, extra }) => [name, moved, extra]), [['Drum 1', false, undefined], ['Crack', true, undefined], ['Ghost', false, undefined]]);
  assert.equal(opened.patterns[0].hits[id].length, 2);

  data.tracks[2].instrument.drums.pads = [];
  const empty = Song.read(data), [only] = Song.padsOf(Song.trackOf(empty, id));
  assert.deepEqual([only.name, only.id, empty.nextId, empty.patterns[0].hits], ['Drum 1', song.nextId, song.nextId + 1, {}]);
  assert.deepEqual(Song.read(saved(empty)), empty);

  // A pad with the highest id there is: everything gets a new one, and the hits still play the same pads.
  const high = saved(Song.setNotes(song, 2, id, [note(0, 0), note(480, 3)]));
  high.tracks[2].instrument.drums.pads[3].id = 1e9;
  high.patterns[0].hits[id][1].pad = 1e9;
  const low = Song.read(high), [kick, hat] = [0, 3].map((i) => Song.padsOf(low.tracks[2])[i]);
  assert.deepEqual([kick.name, hat.name], ['Kick', 'Hat']);
  assert.deepEqual(Object.values(low.patterns[0].hits)[0].map((hit) => hit.pad), [kick.id, hat.id]);
  assert.ok(low.nextId < 100 && hat.id !== ids.Hat + 1e8);
  assert.deepEqual(Song.read(saved(low)), low);
  assert.throws(() => Song.addTrack({ ...song, nextId: 1e9 - 5 }, 'drums'), /Save the song and open it again/);
  assert.equal(Song.addTrack({ ...song, nextId: 1e9 - 5 }, 'sampler').id, 1e9 - 5);
});

test('a kit with no pads can be opened, also when the ids are nearly used up', () => {
  const { song } = withKit(), LAST = 1e9;
  const changes = [
    (s) => { s.tracks[2].instrument.drums.pads = []; s.nextId = LAST; },
    (s) => { s.tracks[2].instrument.drums.pads = []; s.tracks[0].id = LAST; s.patterns[0].notes = {}; },
    (s) => { s.tracks[2].instrument.drums.pads = []; s.tracks.push({ ...structuredClone(s.tracks[2]), id: 500 }); s.nextId = LAST; },
  ];
  for (const [i, change] of changes.entries()) {
    const data = saved(song);
    change(data);
    const opened = Song.read(data);
    const ids = [...opened.tracks.map((t) => t.id), ...opened.tracks.flatMap((t) => Song.padsOf(t).map((pad) => pad.id)), ...opened.patterns.map((p) => p.id)];
    assert.equal(new Set(ids).size, ids.length, String(i));
    assert.ok(opened.nextId > Math.max(...ids) && opened.nextId < 1000, String(i));
    assert.deepEqual(Song.read(saved(opened)), opened, String(i));
  }
});

test('a song can have so many pads and zones in all, when it is opened and when it is changed', () => {
  const Parts = require('../src/parts.js'), { MOST } = require('../src/engine/song.js');
  assert.ok(MOST.allPads >= 256 && MOST.allZones >= 256, 'and that is far more than a song needs');
  let pads = Song.blank(1), count = 0, kit = null;
  const fill = () => {
    for (;;) {
      const made = Song.addTrack(pads, 'drums');
      pads = made.song;
      kit = made.id;
      count += 10;
      while (Song.padsOf(Song.trackOf(pads, kit)).length < 64) {
        pads = Song.addPad(pads, kit).song;
        count++;
      }
    }
  };
  assert.throws(fill, /A song can have \d+ drums in all/);
  assert.equal(count, MOST.allPads);
  assert.throws(() => Song.addTrack(pads, 'drums'), /drums in all/);
  assert.ok(Song.addTrack(pads, 'synth').id);
  assert.deepEqual(Song.read(saved(pads)), pads);
  const more = saved(pads);
  more.tracks.push({ ...structuredClone(more.tracks[1]), id: 99999 });
  assert.throws(() => Song.read(more), /drums in all/);

  let zones = Song.blank(1), made = null;
  const spread = () => {
    for (;;) {
      made = Song.addTrack(zones, 'sampler');
      zones = made.song;
      for (let i = 0; i < MOST.zones; i++) zones = Parts.addZone(zones, { track: made.id, layer: 0, zone: 999 }, 1).song;
    }
  };
  assert.throws(spread, /A song can have \d+ sampler sounds in all/);
  assert.equal(zones.tracks.reduce((sum, track) => sum + Parts.zonesOf(track).length, 0), MOST.allZones);
  assert.deepEqual(Song.read(saved(zones)), zones);
});

test('a change leaves what it does not touch as the same object', () => {
  const song = example(), changed = Song.setNotes(song, 2, 1, [note(5)]);
  assert.equal(changed.tracks, song.tracks);
  assert.equal(changed.patterns[1], song.patterns[1]);
  assert.notEqual(changed.patterns[0], song.patterns[0]);
  assert.equal(Song.changeTrack(song, 5, () => ({ name: 'x' })).tracks[0], song.tracks[0]);
});

test('a song that has been changed and changed back is the same, whatever it is made of', () => {
  const { song, id } = Song.addTrack(Song.blank(1), 'drums'), copy = (s) => ({ ...s, tracks: JSON.parse(JSON.stringify(s.tracks)) });
  assert.equal(Song.isSame(song, song), true);
  assert.equal(Song.isSame(copy(song), song), true);
  assert.equal(Song.isSame(Song.changeTrack(song, id, () => ({ name: 'x' })), song), false);
  assert.equal(Song.isSame(Song.changeTrack(song, id, (track) => ({ mix: { ...track.mix, volume: -5 } })), song), false);
  assert.equal(Song.isSame({ ...song, tempo: 99 }, song), false);
  assert.equal(Song.isSame({ ...song, patterns: song.patterns.slice() }, song), false, 'notes are not compared: they can be very many');
  assert.equal(Song.isSame(Song.removeTrack(song, id), song), false);
  for (const part of ['returns', 'master']) assert.equal(Song.isSame({ ...song, [part]: JSON.parse(JSON.stringify(song[part])) }, song), true, part);
  assert.equal(Song.isSame({ ...song, master: { ...song.master, limiter: { on: false, ceiling: -1 } } }, song), false);
});

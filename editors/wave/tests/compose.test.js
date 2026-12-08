'use strict';
// The rules of Compose: compose.js, notes.js, lanes.js and typing.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Compose = require('../src/compose.js');
const Song = require('../src/song.js');
const Auto = require('../src/automation.js');
const Notes = require('../src/notes.js');
const Lanes = require('../src/lanes.js');
const Typing = require('../src/typing.js');

const PPQ = 960, STEP = 240, LENGTH = 3840;
const note = (start, key, length = STEP, strength = 0.8, more = {}) => Object.freeze({ start, length, key, strength, ...more });
const NOTES = Object.freeze([note(0, 60, 480), note(480, 64), note(480, 67), note(1440, 60, 960)]);
const short = ({ notes }) => notes.map((n) => [n.start, n.key, n.length]);

// ---- notes

test('the note at a place is the one on top, up to but not at its end', () => {
  assert.equal(Notes.at(NOTES, 0, 60), 0);
  assert.equal(Notes.at(NOTES, 479, 60), 0);
  assert.equal(Notes.at(NOTES, 480, 60), -1);
  assert.equal(Notes.at(NOTES, 10, 61), -1);
  assert.equal(Notes.at([...NOTES, note(100, 60)], 120, 60), 4);
});

test('the note under the pointer: one on a black key lies over its white neighbours', () => {
  const all = Lanes.keys(60, 71, 70); // ten pixels for each white key
  assert.deepEqual([5, 8, 12, 14, -3, 999].map((x) => Lanes.keysAt(all, x)), [[60], [61, 60], [61, 62], [62], [60], [71]]);
  const notes = [note(0, 61), note(0, 60, 960)];
  assert.equal(Notes.hit(notes, 100, [61, 60]), 0);
  assert.equal(Notes.hit(notes, 500, [61, 60]), 1, 'the white one goes on under the black key');
  assert.equal(Notes.hit(notes, 1000, [61, 60]), -1);
});

test('a key\'s own part of the lane begins after the black key that lies over it, where the line at the scale\'s key goes', () => {
  const all = Lanes.keys(60, 71, 70), at = (key) => Lanes.ownX(all, all.findIndex((one) => one.key === key));
  assert.deepEqual([60, 61, 62, 64, 65, 66, 67].map(at), [0, 7, 13, 23, 30, 37, 43]);
  for (const [i, key] of all.entries()) {
    const there = Lanes.keysAt(all, Lanes.ownX(all, i) + 0.5);
    assert.equal(there[0], key.key, key.key + ' is on top there');
    if (!key.black) assert.equal(there.length, 1, 'and a white one alone');
  }
});

test('a drawn box takes every note it touches', () => {
  assert.deepEqual(Notes.within(NOTES, 400, 500, 60, 64), [0, 1]);
  assert.deepEqual(Notes.within(NOTES, 0, 9999, 67, 67), [2]);
  assert.deepEqual(Notes.within(NOTES, 480, 720, 60, 60), []);
});

test('notes are added and removed', () => {
  const added = Notes.add(NOTES, note(5, 5));
  assert.deepEqual([added.notes.length, added.chosen], [5, [4]]);
  assert.deepEqual(short(Notes.remove(NOTES, [0, 2])), [[480, 64, 240], [1440, 60, 960]]);
  assert.deepEqual(Notes.remove(NOTES, [0]).chosen, []);
});

test('chosen notes move together, and the first to come to an edge stops them all', () => {
  assert.deepEqual(short(Notes.move(NOTES, [0, 1], 240, 2, LENGTH)).slice(0, 2), [[240, 62, 480], [720, 66, 240]]);
  assert.deepEqual(short(Notes.move(NOTES, [0, 1], -240, 2, LENGTH)).slice(0, 2), [[0, 62, 480], [480, 66, 240]], 'one is at the start, so neither moves in time');
  assert.deepEqual(short(Notes.move(NOTES, [1, 2], 0, 100, LENGTH)).slice(1, 3), [[480, 124, 240], [480, 127, 240]]);
  assert.deepEqual(short(Notes.move(NOTES, [0, 2], 0, -100, LENGTH)).map((n) => n[1]), [0, 64, 7, 60]);
  assert.equal(Notes.move(NOTES, [3], 9999, 0, LENGTH).notes[3].start, LENGTH - 1);
  assert.deepEqual(Notes.move(NOTES, [], 1, 1, LENGTH), { notes: NOTES, chosen: [] });
  // A note that already starts after the pattern's end (it has been made shorter) is not made to jump.
  assert.deepEqual(short(Notes.move([note(0, 60), note(5000, 60)], [0, 1], 240, 0, LENGTH)).map((n) => n[0]), [0, 5000]);
});

test('lengths change by as much, and no note gets shorter than a step', () => {
  assert.deepEqual(short(Notes.stretch(NOTES, [0, 1], 240, STEP)).slice(0, 2), [[0, 60, 720], [480, 64, 480]]);
  assert.deepEqual(short(Notes.stretch(NOTES, [0, 1], -400, STEP)).slice(0, 2), [[0, 60, 240], [480, 64, 240]]);
  assert.equal(Notes.stretch([note(0, 60, 100)], [0], -50, STEP).notes[0].length, 100, 'one that already is keeps its length');
  assert.equal(Notes.stretch(NOTES, [0], 1e9, STEP, 5000).notes[0].length, 5000);
});

test('strength, slide and repeat', () => {
  assert.ok(Math.abs(Notes.stronger(NOTES, [0], 0.1).notes[0].strength - 0.9) < 1e-9);
  assert.equal(Notes.stronger(NOTES, [0], 5).notes[0].strength, 1);
  assert.equal(Notes.stronger(NOTES, [0], -5).notes[0].strength, Notes.WEAKEST);
  const set = Notes.set(NOTES, [0, 1], { slide: 5, repeat: 3 }).notes;
  assert.deepEqual([set[0].slide, set[1].repeat, set[2].slide], [5, 3, undefined]);
  const back = Notes.set(set, [0, 1], { slide: 0, repeat: 1 }).notes;
  assert.deepEqual(back, [...NOTES]);
});

test('quantize moves starts to the nearest step, inside the pattern, and keeps lengths', () => {
  const off = [note(100, 60, 333), note(130, 60), note(LENGTH - 10, 60)];
  assert.deepEqual(short(Notes.quantize(off, [0, 1, 2], STEP, LENGTH)), [[0, 60, 333], [240, 60, 240], [LENGTH - STEP, 60, 240]]);
  assert.deepEqual(short(Notes.quantize(off, [1], STEP, LENGTH))[0], [100, 60, 333]);
});

test('a hit with copies a number of rows apart, to the end of the pattern, where there is none already', () => {
  const hit = note(STEP, 2);
  assert.deepEqual(Notes.fill(NOTES, hit, 0, LENGTH), Notes.add(NOTES, hit), '0 apart is one hit');
  const out = Notes.fill([note(960, 2), note(960, 3)], hit, 3 * STEP, LENGTH);
  assert.deepEqual(short(out), [[960, 2, STEP], [960, 3, STEP], [240, 2, STEP], [1680, 2, STEP], [2400, 2, STEP], [3120, 2, STEP]], 'every third row from the click, but not twice on one place');
  assert.deepEqual(out.chosen, [2, 3, 4, 5], 'the new ones are chosen');
  assert.deepEqual(short(Notes.fill([], note(3600, 2), STEP, LENGTH)), [[3600, 2, STEP]], 'none after the end');
});

test('copy, paste and duplicate', () => {
  const copied = Notes.copy(NOTES, [1, 3]);
  assert.deepEqual(copied.map((n) => n.start), [0, 960]);
  const pasted = Notes.paste(NOTES, copied, 3000, LENGTH);
  assert.deepEqual([pasted.notes.length, pasted.chosen], [5, [4]], 'what would start after the end is left out');
  assert.equal(pasted.notes[4].start, 3000);
  const twice = Notes.duplicate(NOTES, [0, 1], STEP, LENGTH);
  assert.deepEqual(short(twice).slice(4), [[720, 60, 480], [1200, 64, 240]]);
  assert.deepEqual(twice.chosen, [4, 5]);
  assert.equal(Notes.duplicate([note(100, 60, 50)], [0], STEP, LENGTH).notes[1].start, 100 + STEP, 'at least a step on');
  assert.deepEqual(Notes.duplicate(NOTES, [], STEP, LENGTH), { notes: NOTES, chosen: [] });
});

test('the reach of the notes, and where the mouse puts things', () => {
  assert.deepEqual(Notes.reach(NOTES), [60, 67]);
  assert.equal(Notes.reach([]), null);
  assert.deepEqual([Notes.floorTo(479, STEP), Notes.floorTo(480, STEP), Notes.floorTo(-5, STEP), Notes.floorTo(479.4, STEP, true)], [240, 480, 0, 479]);
  assert.deepEqual([Notes.roundTo(359, STEP), Notes.roundTo(361, STEP), Notes.roundTo(-130, STEP), Notes.roundTo(361.2, STEP, true)], [240, 480, -240, 361]);
  assert.equal(Notes.floorTo(PPQ / 3 * 2, PPQ / 3), PPQ / 3 * 2, 'a third of a beat is not rounded below itself');
});

test('two lists of notes are the same when nothing has been done, also when they are new lists', () => {
  assert.ok(Notes.same(NOTES, NOTES));
  assert.ok(Notes.same(NOTES, Notes.move(NOTES, [0], -100, 0, LENGTH).notes), 'it was at the start already');
  assert.ok(!Notes.same(NOTES, NOTES.slice(1)));
  for (const change of [{ start: 1 }, { length: 1 }, { key: 1 }, { strength: 0.1 }, { slide: 1 }, { repeat: 2 }]) {
    assert.ok(!Notes.same(NOTES, NOTES.map((n, i) => (i === 2 ? { ...n, ...change } : n))), JSON.stringify(change));
  }
});

// ---- where one is

// Two tracks (1 and 5), and the patterns 2 and 6, where the song is 6, 2, 6.
function song() {
  let s = Song.addTrack(Song.blank(1), 'synth').song;
  s = Song.setOrder(Song.addPattern(s, 2).song, [6, 2, 6]);
  return Song.setNotes(s, 2, 1, [...NOTES]);
}

test('one starts at the first pattern of the song, on the first track', () => {
  assert.deepEqual(Compose.settle(song()), { pattern: 6, track: 1, place: 0, tick: 0, key: 60, kit: false, other: 0, firstPad: 0, pad: null, layer: 0, zone: 0, take: 0, chosen: [], low: {}, automating: false, curves: {}, point: null, strip: null, effect: null });
  assert.deepEqual([Compose.settle(Song.setOrder(song(), []))].map(({ pattern, place }) => [pattern, place]), [[2, null]]);
});

test('a place in the song shows its pattern, and a pattern its first place unless it is there already', () => {
  const s = song(), at = Compose.settle(s);
  const where = (...change) => { const { pattern, place } = Compose.settle(s, ...change); return [pattern, place]; };
  assert.deepEqual(where(at, { place: 1 }), [2, 1]);
  assert.deepEqual(where(at, { place: 2 }), [6, 2]);
  assert.deepEqual(where(Compose.settle(s, at, { place: 2 }), { tick: 5 }), [6, 2], 'it stays at its place');
  assert.deepEqual(where(at, { pattern: 2 }), [2, 1]);
  const without = Song.setOrder(s, [6]);
  assert.deepEqual([Compose.settle(without, at, { pattern: 2 })].map(({ pattern, place }) => [pattern, place]), [[2, null]], 'a pattern that is not in the song');
  assert.deepEqual([Compose.settle(without, Compose.settle(s, at, { place: 1 }))].map(({ pattern, place }) => [pattern, place]), [[2, null]], 'its place is gone, but not the pattern');
});

test('what is gone gives way, the playhead stays in the pattern, and chosen notes are let go when they are not here', () => {
  const s = song(), at = { ...Compose.settle(s, undefined, { pattern: 2 }), chosen: [1, 3] };
  assert.deepEqual(Compose.settle(s, at, { tick: 99 }).chosen, [1, 3]);
  assert.deepEqual(Compose.settle(s, at, { track: 5 }).chosen, []);
  assert.deepEqual(Compose.settle(s, at, { pattern: 6 }).chosen, []);
  assert.deepEqual(Compose.settle(s, { ...at, pattern: 6 }, { pattern: 2, chosen: [2] }).chosen, [2]);
  assert.deepEqual(Compose.settle(Song.setNotes(s, 2, 1, NOTES.slice(0, 2)), at).chosen, [], 'one of them has been removed');
  assert.equal(Compose.settle(s, at, { tick: 1e9 }).tick, 16 * PPQ - 1);
  assert.equal(Compose.settle(s, at, { tick: -5 }).tick, 0);
  const gone = Compose.settle(Song.removeTrack(Song.removePattern(s, 2), 1), at);
  assert.deepEqual([gone.track, gone.pattern, gone.place], [5, 6, 1]);
  assert.ok(Object.isFrozen(Object.freeze(at)) && Compose.settle(s, at, { tick: 5 }) !== at);
});

test('the reach of a track is the same in every pattern', () => {
  let s = song();
  assert.deepEqual(Compose.reachOf(s, 1), [60, 67]);
  assert.equal(Compose.reachOf(s, 5), null);
  s = Song.setNotes(s, 6, 1, [note(0, 40)]);
  assert.deepEqual(Compose.reachOf(s, 1), [40, 67]);
  assert.deepEqual(Compose.reachOf(Song.setNotes(s, 2, 1, []), 1), [40, 40]);
});

// The song above with a kit, its id, and hits on its Snare and its Hat in one pattern and its Kick in the other.
function withKit() {
  const { song: s, id } = Song.addTrack(song(), 'drums');
  return { s: Song.setNotes(Song.setNotes(s, 2, id, [note(0, 3), note(480, 1)]), 6, id, [note(0, 0)]), id };
}

test('the cursor is on a key in one kind of track and on a pad in the other, and each is kept', () => {
  const { s, id } = withKit();
  const where = ({ key, kit }) => [key, kit];
  const synth = Compose.settle(s, undefined, { key: 72 });
  const kit = Compose.settle(s, synth, { track: id });
  assert.deepEqual([where(synth), where(kit)], [[72, false], [0, true]]);
  const hat = Compose.settle(s, kit, { key: 3 });
  assert.deepEqual([where(hat), where(Compose.settle(s, hat, { key: 99 })), where(Compose.settle(s, hat, { key: -5 }))], [[3, true], [9, true], [0, true]]);
  const back = Compose.settle(s, hat, { track: 5 });
  assert.deepEqual([where(back), where(Compose.settle(s, back, { track: id }))], [[72, false], [3, true]]);
  assert.deepEqual(where(Compose.settle(s, back, { track: id, key: 5 })), [5, true]);
  assert.deepEqual(where(Compose.settle(Song.removeTrack(s, id), hat)), [72, false], 'the kit is gone');
  const [pad] = Song.padsOf(Song.trackOf(s, id));
  let few = s;
  for (const { id: other } of Song.padsOf(Song.trackOf(s, id)).slice(1)) few = Song.removePad(few, id, other);
  assert.deepEqual([where(Compose.settle(few, hat)), Compose.highestKey(Song.trackOf(few, id)), pad.name], [[0, true], 0, 'Kick']);
});

test('the sound of a sampler one works on is one it has, and the first one on another track', () => {
  const Parts = require('../src/parts.js');
  let { song: s, id } = Song.addTrack(song(), 'sampler');
  for (const sound of [1, 2, 3]) s = Parts.addZone(s, { track: id, layer: 0, zone: 0 }, sound).song;
  const zone = (at, change) => Compose.settle(s, at, change).zone;
  const at = Compose.settle(s, undefined, { track: id, zone: 2 });
  assert.deepEqual([at.zone, zone(at, { tick: 5 }), zone(at, { zone: 9 }), zone(at, { track: 1 }), zone(undefined, { track: id })], [2, 2, 2, 0, 0]);
  assert.equal(Compose.settle(Parts.removeZone(s, at), at).zone, 1);
});

test('the layer of a sampler one works on is one it has, and on another track the one a note plays as it is drawn', () => {
  const Parts = require('../src/parts.js');
  let { song: s, id } = Song.addTrack(song(), 'sampler');
  s = Parts.addZone(s, { track: id, layer: 0, zone: 0 }, 1).song;
  for (const layer of [0, 1]) s = Parts.addLayer(s, { track: id, layer }).song; // 0 to 50 %, 50 to 75 % and 75 to 100 %
  s = Parts.addZone(s, { track: id, layer: 2, zone: 0 }, 2).song;
  const where = (at, change) => { const { layer, zone } = Compose.settle(s, at, change); return [layer, zone]; };
  const first = Compose.settle(s, undefined, { track: id });
  assert.deepEqual([first.layer, first.zone], [2, 0], 'a usual note is 80 % strong');
  const at = Compose.settle(s, first, { zone: 1 });
  assert.deepEqual([where(at, { tick: 5 }), where(at, { layer: 0 }), where(at, { layer: 9 }), where(at, { layer: 1, zone: 0 }), where(at, { track: 1 })], [[2, 1], [0, 0], [2, 1], [1, 0], [0, 0]]);
  const gone = Compose.settle(Parts.removeLayer(s, at).song, at);
  assert.deepEqual([gone.layer, gone.zone], [1, 0], 'its layer is gone, and the one below has only one sound');
});

test('the keys begin with the first drum of a kit that is chosen, and never with one it does not have', () => {
  let { s, id } = withKit();
  for (let i = 0; i < 30; i++) s = Song.addPad(s, id).song;
  const first = (song1, at, change) => Compose.settle(song1, at, change).firstPad;
  const at = Compose.settle(s, undefined, { track: id, firstPad: 24 });
  assert.deepEqual([at.firstPad, first(s, at, { tick: 5 }), first(s, at, { track: 1 })], [24, 24, 0]);
  // They go along with a drum that is chosen, when they do not play it already.
  assert.deepEqual([first(s, at, { key: 30 }), first(s, at, { key: 3 }), first(s, at, { key: 3, firstPad: 12 })], [24, 0, 12]);
  assert.ok(Typing.labelOfPad(30, first(s, { ...at, firstPad: 0 }, { key: 30 })));
  assert.equal(first(s, Compose.settle(s, at, { track: 1 }), { track: id }), 0);
  let few = s;
  for (const pad of Song.padsOf(Song.trackOf(s, id)).slice(20)) few = Song.removePad(few, id, pad.id);
  assert.equal(first(few, at), 0);
});

test('the pads a narrow lane shows are those played in any pattern, or all of them', () => {
  const { s, id } = withKit();
  assert.deepEqual(Compose.usedPads(s, id), [0, 1, 3]);
  const hat = Song.padsOf(Song.trackOf(s, id))[3].id;
  assert.deepEqual(Compose.usedPads(Song.movePad(s, id, hat, 9), id), [0, 1, 9]);
  const empty = Song.addTrack(s, 'drums');
  assert.equal(Compose.usedPads(empty.song, empty.id).length, 10);
});

test('hits: as they are shown, in words, and carried to another kit', () => {
  const list = [note(0, 3, 10), note(480, 1, STEP), note(960, 0, 480, 0.5, { repeat: 4 })];
  const shown = Notes.asHits(list, STEP);
  assert.deepEqual(shown.map((n) => n.length), [STEP, STEP, 480]);
  assert.equal(Notes.asHits(list, STEP), shown);
  assert.deepEqual(Notes.asHits(list, 120).map((n) => n.length), [120, 120, 480]);
  assert.deepEqual([Notes.at(shown, 200, 3), Notes.at(shown, 1300, 0), Notes.at(Notes.asHits(list, 120), 200, 3)], [0, 2, -1]);
  const place = (t) => Lanes.spokenPlace(t, 4, PPQ, STEP), name = (key) => ['Kick', 'Snare'][key];
  assert.equal(Compose.said(note(480, 1), name, place, STEP, true), 'Snare at 1.1, row 3 of 4, strength 80 %');
  assert.equal(Compose.said(list[2], name, place, STEP, true), 'Kick at 1.2, row 1 of 4, 4 times over 2 rows, strength 50 %');
  assert.deepEqual([Compose.counted(1, true), Compose.counted(2, true), Compose.counted(1), Compose.counted(0)], ['1 hit', '2 hits', '1 note', '0 notes']);
  const keys = (...args) => Compose.carried(list, ...args).map((n) => n.key);
  assert.deepEqual(keys([10, 11, 12, 13], [13, 10, 11], true), [0, 2, 1]);
  assert.deepEqual(keys([10, 11, 12, 13], [13, 10], true), [0, 1]);
  assert.deepEqual(keys([10, 11, 12, 13], [1, 2, 3], false), [1, 0]);
  // They are all kept in the kit when they are moved.
  assert.deepEqual(Notes.move(list, [0, 1], 0, 5, LENGTH, 4).notes.map((n) => n.key), [4, 2, 0]);
});

test('the playhead goes from row to row, from between them to the nearest that way, and stays in the pattern', () => {
  const go = (tick, rows) => Compose.rowFrom(tick, rows, STEP, LENGTH);
  assert.deepEqual([go(0, 1), go(240, -1), go(100, 1), go(100, -1), go(0, -1), go(250, -2)], [240, 0, 240, 0, 0, 0]);
  assert.deepEqual([go(3600, 1), go(3700, 1), go(0, 999), go(3839, -1)], [3600, 3600, 3600, 3600]);
  assert.equal(Compose.rowFrom(2 * (PPQ / 3), 1, PPQ / 3, LENGTH), PPQ, 'also with three rows per beat');
  assert.deepEqual([100, -100, 260, 4, -4, 0].map(Compose.rowsOfWheel), [3, -3, 8, 1, -1, 0]);
});

test('the track or pattern beside another, round the ends', () => {
  const list = [{ id: 4 }, { id: 9 }, { id: 2 }];
  assert.deepEqual([Compose.beside(list, 4, 1), Compose.beside(list, 2, 1), Compose.beside(list, 4, -1)], [9, 4, 2]);
});

test('what chosen notes are, for their sliders, and a note in words', () => {
  const notes = [note(0, 60), note(0, 64, STEP, 0.5, { slide: 3, repeat: 2 })];
  assert.deepEqual(Compose.shared(notes, [1, 0]), { count: 2, length: STEP, strength: 0.5, slide: 3, repeat: 2 });
  assert.deepEqual(Compose.shared(notes, [0]), { count: 1, length: STEP, strength: 0.8, slide: 0, repeat: 1 });
  assert.deepEqual([Compose.toggled([1, 3], 2), Compose.toggled([1, 3], 1)], [[1, 3, 2], [3]]);
  const place = (t) => Lanes.spokenPlace(t, 4, PPQ, STEP);
  assert.equal(Compose.said(note(960, 60, 480), Lanes.nameOf, place, STEP), 'C4 at 1.2, row 1 of 4, 2 rows long, strength 80 %');
  assert.equal(Compose.said(note(250, 61, 240), Lanes.nameOf, place, STEP), 'C#4 at 1.1, after row 2 of 4, 1 row long, strength 80 %');
});

// ---- lanes

const tracks = (n, hidden = []) => Array.from({ length: n }, (_, i) => ({ id: i + 1, visible: !hidden.includes(i + 1) }));

test('the chosen lane is wide, always as wide, and the others share the rest', () => {
  for (const [count, room] of [[1, 1400], [2, 1400], [5, 1400], [8, 1400], [12, 1400], [3, 710]]) {
    const lanes = Lanes.layout(tracks(count), 2 <= count ? 2 : 1, room), wide = lanes.find((l) => l.wide);
    assert.equal(lanes.length, count);
    assert.ok(wide.width === Lanes.WIDE && lanes.every((l) => l.wide || l.width >= Lanes.NARROW));
    assert.equal(new Set(lanes.filter((l) => !l.wide).map((l) => l.width)).size <= 1, true);
    lanes.forEach((lane, i) => { if (i) assert.equal(lane.x, lanes[i - 1].x + lanes[i - 1].width + Lanes.GAP); });
    assert.ok(Lanes.widthOf(lanes) <= room, `${count} in ${room}: ${Lanes.widthOf(lanes)}`);
  }
  assert.deepEqual(Lanes.layout(tracks(5), 1, 1400).map((l) => l.width), [560, 209, 209, 209, 209]);
  assert.ok(Lanes.widthOf(Lanes.layout(tracks(30), 1, 1400)) > 1400, 'too many scroll');
  assert.equal(Lanes.layout(tracks(30), 1, 1400)[0].width, Lanes.WIDE, 'also then');
  assert.deepEqual(Lanes.layout(tracks(3), 1, 99999).map((l) => l.width), [560, 560, 560], 'and none is wider than the chosen one');
});

test('a hidden track has no lane, unless it is chosen', () => {
  assert.deepEqual(Lanes.layout(tracks(4, [2, 3]), 3, 1400).map((l) => l.id), [1, 3, 4]);
  assert.deepEqual(Lanes.layout(tracks(2, [1, 2]), null, 1400), []);
  assert.equal(Lanes.widthOf([]), 0);
});

test('the chosen lane never leaves a note out, however far apart they are', () => {
  assert.deepEqual(Lanes.wideKeys([30, 90]), [24, 95]);
  assert.deepEqual(Lanes.wideKeys([60, 90], 12), [12, 95]);
  assert.deepEqual(Lanes.wideKeys([0, 127]), [0, 127]);
  for (let low = 0; low < 128; low += 5) {
    for (let high = low; high < 128; high += 7) {
      for (const from of [null, 0, 36, 96]) {
        const [a, b] = Lanes.wideKeys([low, high], from);
        assert.ok(a <= low && b >= high && a % 12 === 0 && a >= 0 && b <= 127 && b - a >= 31 && !Lanes.isBlack(b), [low, high, from, a, b].join());
      }
    }
  }
});

test('every row of a beat is said in words of its own, also with three or one', () => {
  const said = (tick, step) => Lanes.spokenPlace(tick, 4, PPQ, step);
  assert.deepEqual([0, 240, 480, 720, 960, 4800].map((t) => said(t, 240)), ['1.1, row 1 of 4', '1.1, row 2 of 4', '1.1, row 3 of 4', '1.1, row 4 of 4', '1.2, row 1 of 4', '2.2, row 1 of 4']);
  assert.deepEqual([320, 640, 641].map((t) => said(t, 320)), ['1.1, row 2 of 3', '1.1, row 3 of 3', '1.1, after row 3 of 3']);
  assert.deepEqual([960, 1000].map((t) => said(t, 960)), ['1.2', '1.2, after row 1 of 1']);
});

test('an empty lane with much room shows more keys, not huge ones, and none is past the ends', () => {
  for (const reach of [null, [60, 60], [0, 2], [120, 127], [61, 66]]) {
    for (const width of [0, 72, 140, 280, 560]) {
      const [low, high] = Lanes.narrowKeys(reach, width), white = Lanes.keys(low, high, width || 1).find((key) => !key.black).width;
      assert.ok(low >= 0 && high <= 127 && !Lanes.isBlack(low) && !Lanes.isBlack(high) && (!reach || (low <= reach[0] && high >= reach[1])), [reach, width, low, high].join());
      assert.ok(white <= 40 || width / 5 <= 40, white + ' px');
    }
  }
  assert.deepEqual(Lanes.narrowKeys(null, 72), [60, 67]);
});

test('the lane goes along to the octaves one plays, and only when it has to', () => {
  assert.deepEqual([48, 60].map((first) => Lanes.lowFor(first, 48, 83)), [null, null]);
  assert.equal(Lanes.lowFor(24, 48, 83), 24);
  assert.equal(Lanes.lowFor(72, 48, 83), 60);
  for (let first = 12; first <= 96; first += 12) {
    const low = Lanes.lowFor(first, 48, 83) ?? 48, [a, b] = Lanes.wideKeys(null, low);
    assert.ok(first >= a && Math.min(first + 23, 127) <= b, first + ' in ' + a + '-' + b);
  }
});

test('the keys lie between the lines of the chosen lane', () => {
  const all = Lanes.keys(60, 71, 70, 4);
  assert.deepEqual([all[0].x, Math.round(all[11].x + all[11].width), Lanes.keyAt(all, 2), Lanes.keyAt(all, 99)], [4, 74, 60, 71]);
});

test('a narrow lane shows its notes with no gaps, the chosen one three octaves from a C', () => {
  assert.deepEqual(Lanes.narrowKeys([60, 72]), [60, 72]);
  assert.deepEqual(Lanes.narrowKeys([61, 61]), [60, 69], 'at least a fifth, and white at both ends');
  assert.deepEqual(Lanes.narrowKeys(null), [60, 67]);
  for (let low = 0; low < 128; low++) {
    for (const reach of [[low, low], [low, 127]]) {
      const [a, b] = Lanes.narrowKeys(reach);
      assert.ok(a >= 0 && b <= 127 && a <= reach[0] && b >= reach[1] && !Lanes.isBlack(a) && !Lanes.isBlack(b) && b - a >= 7, String(reach));
      const [c, d] = Lanes.wideKeys(reach);
      assert.ok(c >= 0 && d <= 127 && c % 12 === 0 && d - c >= 31, `${reach}: ${c}-${d}`);
      if (reach[0] === reach[1]) assert.ok(c <= low && d >= low, `${reach}: ${c}-${d}`);
    }
  }
  assert.deepEqual([Lanes.wideKeys(null), Lanes.wideKeys([62, 70]), Lanes.wideKeys([40, 100]), Lanes.wideKeys([62, 70], 37)], [[48, 83], [60, 95], [36, 107], [36, 71]]);
});

test('keys are laid out as on a piano, and the one under the mouse is found', () => {
  const all = Lanes.keys(48, 83, 560);
  assert.equal(all.length, 36);
  const whites = all.filter((k) => !k.black);
  assert.deepEqual([whites.length, whites[0].x], [21, 0]);
  assert.ok(Math.abs(whites[20].x + whites[20].width - 560) < 1e-9);
  for (const k of all) {
    assert.equal(Lanes.keyAt(all, k.x + k.width / 2), k.black || !all.some((b) => b.black && b.x <= k.x + k.width / 2 && b.x + b.width > k.x + k.width / 2) ? k.key : null, Lanes.nameOf(k.key));
  }
  assert.deepEqual([Lanes.keyAt(all, -5), Lanes.keyAt(all, 9999)], [48, 83]);
  assert.deepEqual([60, 61, 69, 0, 127].map(Lanes.nameOf), ['C4', 'C#4', 'A4', 'C-1', 'G9']);
});

test('a kit has a column for each pad, side by side, and the one under the mouse is found', () => {
  const all = Lanes.columns([0, 3, 7], 300, 4);
  assert.deepEqual(all.map(({ key, x, width, black }) => [key, x, width, black]), [[0, 4, 100, false], [3, 104, 100, false], [7, 204, 100, false]]);
  assert.deepEqual([0, 4, 103.9, 104, 250, 999].map((x) => Lanes.keyAt(all, x)), [0, 0, 0, 3, 7, 7]);
  const of = (name, room) => Lanes.linesOf(name, room, (text) => text.length);
  assert.deepEqual([of('Kick', 8), of('Open hat', 8), of('Open hat', 7), of('Kick 808 deep', 8)], [['Kick'], ['Open hat'], ['Open', 'hat'], ['Kick', '808 deep']]);
  assert.deepEqual([of('Kick 808_deep_room', 8), of('snare_dry_02.wav', 7), of('snare_dry_02.wav', 1), of('', 5), of('  ', 1), of('Tom', 2)], [['Kick', '808_d…om'], ['snar…av'], [''], [''], [''], ['']]);
  assert.deepEqual(['Tom low', 'Wood block', 'Ride'].map((name) => Lanes.cutTo(name, 3, (text) => text.length)), ['To…', 'Wo…', 'Ri…']);
  let asked = 0;
  assert.equal(Lanes.linesOf('a b '.repeat(20).trim(), 20, (text) => { asked++; return text.length; }).length, 1);
  assert.ok(asked < 100, 'a name of very many words does not take long: ' + asked);
  assert.deepEqual(Lanes.columns([2, 5], 500, 4, 56).map(({ x, width }) => [x, width]), [[4, 56], [60, 56]]);
});

test('rows, steps and the name of a place', () => {
  assert.equal(Lanes.perTick(4, PPQ) * PPQ, 4 * Lanes.ROW);
  for (const rows of Lanes.ROWS_PER_BEAT) assert.ok(Number.isInteger(Lanes.stepOf(rows, PPQ)), `${rows} rows`);
  assert.deepEqual([Lanes.rowsNext(4, 1), Lanes.rowsNext(4, -1), Lanes.rowsNext(16, 1), Lanes.rowsNext(1, -1), Lanes.rowsNext(5, 0)], [6, 3, 16, 1, 4]);
  assert.deepEqual([0, 959, 960, 3840, 3840 + 2880].map((t) => Lanes.placeName(t, 4, PPQ)), ['1.1', '1.1', '1.2', '2.1', '2.4']);
  assert.equal(Lanes.placeName(2880, 3, PPQ), '2.1');
});

// ---- the keyboard

test('the keyboard is a piano by where its keys are', () => {
  assert.deepEqual(['KeyZ', 'KeyS', 'KeyM', 'KeyQ', 'KeyI', 'KeyP'].map((c) => Typing.keyFor(c, 4)), [60, 61, 71, 72, 84, 88]);
  for (const code of ['KeyA', 'KeyF', 'Digit1', 'Digit4', 'Space', 'Enter', 'constructor', undefined]) assert.equal(Typing.keyFor(code, 4), null, String(code));
  assert.equal(Typing.keyFor('KeyP', 8), null, 'above the highest note');
  assert.deepEqual([Typing.octaveNext(4, 1), Typing.octaveNext(8, 1), Typing.octaveNext(0, -1)], [5, 8, 0]);
  assert.deepEqual([60, 61, 72, 73, 88, 59, 89].map((k) => Typing.labelFor(k, 4)), ['Z', 'S', 'Q', '2', 'P', '', '']);
  assert.equal(Typing.stepOf('KeyX'), 2);
});

test('the same keys play the pads of a kit in order, and all of them can be reached', () => {
  assert.deepEqual(['KeyZ', 'KeyS', 'KeyN', 'KeyJ'].map((c) => Typing.padFor(c, 0, 10)), [0, 1, 9, null]);
  assert.deepEqual(['KeyZ', 'KeyP', 'KeyA'].map((c) => Typing.padFor(c, 12, 64)), [12, 40, null]);
  assert.deepEqual([0, 9, 12, 28, 29].map((pad) => Typing.labelOfPad(pad, 0)), ['Z', 'N', 'Q', 'P', '']);
  assert.deepEqual([11, 12, 40, 41].map((pad) => Typing.labelOfPad(pad, 12)), ['', 'Z', 'P', '']);
  // The keys go on as far as they have to for a drum that is chosen, and no further.
  for (const count of [1, 10, 29, 30, 64]) {
    for (let first = 0, last = -1; first !== last; last = first, first = Typing.firstNext(first, 1, count)) {
      for (let pad = 0; pad < count; pad++) {
        const now = Typing.firstFor(pad, first, count);
        assert.ok(Typing.labelOfPad(pad, now), [count, first, pad, now].join());
        if (Typing.labelOfPad(pad, first)) assert.equal(now, first);
      }
    }
  }
  assert.deepEqual([Typing.firstNext(0, 1, 10), Typing.firstNext(0, 1, 29), Typing.firstNext(0, 1, 30), Typing.firstNext(12, -1, 64), Typing.firstNext(0, -1, 64)], [0, 0, 12, 0, 0]);
  for (let count = 1; count <= 64; count++) {
    const reached = new Set();
    for (let first = 0, last = -1; first !== last; last = first, first = Typing.firstNext(first, 1, count)) for (let pad = 0; pad < count; pad++) if (Typing.labelOfPad(pad, first)) reached.add(pad);
    assert.equal(reached.size, count);
  }
});

// ---- automation

test('the lane with a curve is right after the chosen one, and the others share what is left', () => {
  const tracks = (count) => Array.from({ length: count }, (_, i) => ({ id: i + 1, visible: true }));
  for (const [count, chosen] of [[1, 1], [2, 1], [5, 3], [5, 5], [30, 4]]) {
    const before = Lanes.layout(tracks(count), chosen, 1400), lanes = Lanes.layout(tracks(count), chosen, 1400, true), wide = lanes.find((lane) => lane.wide);
    assert.equal(before.some((lane) => lane.curve), false);
    assert.deepEqual([wide.width, wide.x >= 0, wide.curve], [Lanes.WIDE, true, { x: wide.x + wide.width + Lanes.GAP, width: Lanes.CURVE }]);
    let x = 0;
    for (const lane of lanes) {
      assert.equal(lane.x, x, count + ' ' + lane.id);
      x += lane.width + Lanes.GAP + (lane.curve ? Lanes.CURVE + Lanes.GAP : 0);
    }
    assert.equal(Lanes.widthOf(lanes), x - Lanes.GAP);
    if (count <= 5) assert.ok(Lanes.widthOf(lanes) <= 1400);
  }
  assert.deepEqual([Lanes.layout(tracks(2), null, 1400, true).some((lane) => lane.curve), Lanes.widthOf([])], [false, 0]);
});

test('the automation lane shows what was picked for the track, or its main control, and lets go of a point that is not there', () => {
  let { song: s, id } = Song.addTrack(Song.blank(1), 'drums');
  const p = (tick) => ({ tick, value: 0 }), pan = 'mix.pan';
  s = Auto.setPoints(Auto.setPoints(s, 2, 1, pan, [p(0), p(100), p(200)]), 2, id, 'instrument.drums.tune', [p(0)]);
  let at = Compose.settle(s);
  assert.deepEqual([at.automating, at.point, Compose.curveOf(s, at)], [false, null, 'instrument.synth.filter.cutoff']);
  at = Compose.settle(s, at, { curves: { 1: pan }, automating: true });
  at = Compose.settle(s, at, { point: 2 });
  assert.deepEqual([Compose.curveOf(s, at), at.point], [pan, 2]);
  assert.equal(Compose.settle(s, at, { tick: 5, chosen: [] }).point, 2);
  assert.equal(Compose.settle(s, at, { point: 3 }).point, null);
  assert.equal(Compose.settle(Auto.setPoints(s, 2, 1, pan, [p(0)]), at).point, null);
  assert.equal(Compose.settle(s, at, { curves: { 1: 'mix.volume' } }).point, null);
  const other = Compose.settle(s, at, { track: id });
  assert.deepEqual([other.point, Compose.curveOf(s, other), other.automating], [null, 'instrument.drums.tune', true]);
  assert.equal(Compose.curveOf(s, Compose.settle(s, other, { track: 1 })), pan, 'it is remembered for each track');
  for (const strange of ['effects.5.mid', 'mix.mute', '', null, 7]) assert.equal(Compose.curveOf(s, { ...at, curves: { 1: strange } }), 'instrument.synth.filter.cutoff', String(strange));
});

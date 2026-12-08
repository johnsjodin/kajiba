'use strict';
// The take that Sound shows and changes (Kajiba's docs/wave-takes.md): where one is (compose.js), what adds, deletes and changes a
// take (parts.js), and where the zone's controls are for it (controls.js). The take row itself is tried in tests/takes.e2e.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Compose = require('../src/compose.js');
const Controls = require('../src/controls.js');
const Knobs = require('../src/knobs.js');
const Points = require('../src/points.js');
const EngineSampler = require('../src/engine/sampler.js');
const { MOST } = require('../src/engine/song.js');

const OFF = { on: false, start: 0, end: 0, fade: 0 };
const take = (sound, more = {}) => ({ sound, tune: 0, level: 1, start: 0, end: 0, loop: OFF, ...more });

// A sampler whose one zone plays sound 1, with takes of sounds 2 and 3, and a kit whose first drum plays 4 with a take of 5.
function example() {
  const sampler = Song.addTrack(Song.blank(1), 'sampler'), id = sampler.id, at = { track: id, pad: null, layer: 0, zone: 0 };
  let song = Parts.addZone(sampler.song, at, 1).song;
  song = Parts.changeZone(song, at, () => ({ tune: 30, level: 0.5, reverse: true, takes: [take(2, { start: 100, end: 900, loop: { on: true, start: 200, end: 800, fade: 10 } }), take(3)] }));
  const kit = Song.addTrack(song, 'drums'), drums = kit.id, pad = Song.padsOf(Song.trackOf(kit.song, drums))[0].id;
  song = Parts.setPadSound(kit.song, drums, pad, 4);
  song = Parts.changePadLayer(song, { track: drums, pad, layer: 0 }, ({ clip }) => ({ clip: { ...clip, takes: [{ sound: 5, start: 50, end: 0 }] } }));
  return { song, id, at, drums, pad, hit: { track: drums, pad, layer: 0, zone: 0 } };
}
const zone = (song, id) => Parts.zonesOf(Song.trackOf(song, id))[0];
const clip = (song, drums, pad) => Song.padLayersOf(Song.padsOf(Song.trackOf(song, drums)).find((one) => one.id === pad))[0].clip;
const sounds = (part) => Parts.soundsIn(part);

test('the chosen part and how many takes it has: of a zone, of a drum, and 1 where there is none', () => {
  const { song, id, at, drums, hit } = example();
  assert.equal(Parts.takesAt(Song.trackOf(song, id), at), 3);
  assert.equal(Parts.takesAt(Song.trackOf(song, drums), hit), 2);
  assert.equal(Parts.takesAt(Song.trackOf(song, id), { ...at, zone: 5 }), 1);
  assert.equal(Parts.partAt(Song.trackOf(song, id), { ...at, zone: 5 }), null);
  const synth = Song.addTrack(song, 'synth');
  assert.equal(Parts.takesAt(Song.trackOf(synth.song, synth.id), { pad: null, layer: 0, zone: 0 }), 1);
});

test('where one is keeps its take while the sound is the same, and goes to the sound\'s own when it is another', () => {
  const { song, id, drums } = example();
  let at = Compose.settle(song, Compose.settle(song), { track: id, take: 2 });
  assert.equal(at.take, 2);
  assert.equal(Compose.settle(song, at, { tick: 1 }).take, 2, 'something else changes');
  assert.equal(Compose.settle(song, at, { zone: 0 }).take, 2, 'the same zone again');
  assert.equal(Compose.settle(song, at, { take: 9 }).take, 2, 'no more than it has');
  assert.equal(Compose.settle(song, at, { take: -1 }).take, 0);
  assert.equal(Compose.settle(song, at, { track: drums }).take, 0, 'another track');
  at = Compose.settle(song, at, { track: drums, take: 1 });
  assert.equal(at.take, 1);
  // A song where the zone has fewer takes, as after an undo: the place is one it has.
  const fewer = Parts.changeZone(song, { track: id, layer: 0, zone: 0 }, (one) => ({ takes: one.takes.slice(0, 1) }));
  assert.equal(Compose.settle(fewer, Compose.settle(song, Compose.settle(song), { track: id, take: 2 })).take, 1);
  // Another zone, and another layer, start at their own.
  const two = Parts.addZone(song, { track: id, layer: 0, zone: 0 }, 6).song, on = Compose.settle(two, Compose.settle(two), { track: id, take: 2 });
  assert.equal(on.take, 2);
  assert.equal(Compose.settle(two, on, { zone: 1 }).take, 0);
  const layered = Parts.addLayer(song, { track: id, pad: null, layer: 0 }).song, up = Compose.settle(layered, Compose.settle(layered), { track: id, layer: 0, take: 2 });
  assert.equal(up.take, 2);
  assert.equal(Compose.settle(layered, up, { layer: 1 }).take, 0);
});

test('a sound or a drum that is chosen shows the first take whose lines an edit moved, to look at (UX review 2026-12-08, L2)', () => {
  const { song, id, drums } = example();
  // Take 3 (sound 3) lost its end; another zone is chosen first.
  const marked = Points.link(3, Points.removed(0, 10), 1000).forward(Parts.changeZone(song, { track: id, layer: 0, zone: 0 }, (one) => ({ takes: [one.takes[0], { ...one.takes[1], end: 5 }] })));
  const two = Parts.addZone(marked, { track: id, layer: 0, zone: 0 }, 6).song, other = Compose.settle(two, Compose.settle(two), { track: id, zone: 1 });
  assert.equal(Compose.settle(two, other, { zone: 0 }).take, 2);
  assert.equal(Compose.settle(two, Compose.settle(two, other, { zone: 0 }), { take: 0 }).take, 0, 'and then the one asked for');
  assert.equal(Compose.settle(two, other, { zone: 0, take: 1 }).take, 1, 'a take that is asked for wins');
  // The same with a drum, from another track.
  const kit = Points.link(5, Points.removed(40, 60), 1000).forward(song);
  assert.equal(Compose.settle(kit, Compose.settle(kit, Compose.settle(kit), { track: id }), { track: drums }).take, 1);
  assert.equal(Compose.settle(song, Compose.settle(song, Compose.settle(song), { track: id }), { track: drums }).take, 0, 'none marked: its own');
});

test('a take is changed in its own place, and the rest of what is changed stays the zone\'s', () => {
  const { song, id } = example(), part = zone(song, id), seen = EngineSampler.takeOf(part, 1);
  assert.equal(seen.reverse, true, 'it plays as the zone does in what it has not of its own');
  const moved = Parts.withTake(part, 1, { ...Points.setPlace(seen, 'start', 300, 1000), reverse: false });
  assert.equal(moved.takes[0].start, 300);
  assert.equal(moved.start, 0, 'the zone\'s own place is as it was');
  assert.equal(moved.reverse, true, 'what a take has not is not changed through it');
  assert.deepEqual(Object.keys(moved.takes[0]).sort(), Object.keys(take(0)).sort());
  assert.deepEqual(moved.takes[1], part.takes[1]);
  assert.equal(Parts.withTake(part, 0, { ...part, start: 5 }).start, 5, 'its own is the zone');
  // A drum's take has only a sound and places.
  const { song: kit, drums, pad } = example(), own = clip(kit, drums, pad), put = Parts.withTake(own, 1, { ...EngineSampler.takeOf(own, 1), end: 70, reverse: true });
  assert.deepEqual(put.takes[0], { sound: 5, start: 50, end: 70 });
});

test('another sound in a take plays all of it and does not loop; the zone and its other takes are as they were', () => {
  const { song, id, at, drums, pad, hit } = example();
  const next = zone(Parts.setTakeSound(song, { ...at, take: 1 }, 7), id);
  assert.deepEqual(next.takes[0], take(7));
  assert.deepEqual(next.takes[1], take(3));
  assert.equal(next.sound, 1);
  assert.equal(next.tune, 30);
  const drum = clip(Parts.setTakeSound(song, { ...hit, take: 1 }, 8), drums, pad);
  assert.deepEqual(drum.takes, [{ sound: 8, start: 0, end: 0 }]);
  assert.equal(drum.sound, 4);
});

test('Add take puts a take last with a sound, all of it played, and gives its place', () => {
  const { song, id, at, drums, pad, hit } = example();
  const made = Parts.addTake(song, at, 7);
  assert.equal(made.take, 3);
  assert.deepEqual(zone(made.song, id).takes[2], take(7));
  const drum = Parts.addTake(song, hit, 8);
  assert.equal(drum.take, 2);
  assert.deepEqual(clip(drum.song, drums, pad).takes[1], { sound: 8, start: 0, end: 0 });
  // The first take of a sound that has none.
  const lone = Parts.addZone(song, at, 9).song, first = Parts.addTake(lone, { ...at, zone: 1 }, 10);
  assert.equal(first.take, 1);
  assert.deepEqual(sounds(Parts.zonesOf(Song.trackOf(first.song, id))[1]), [9, 10]);
  assert.throws(() => Parts.addTake(song, { ...at, zone: 4 }, 7), /choose a sound first/);
});

test('Add take stops at the most takes a sound can have, and at the most sounds a sampler and a kit can have', () => {
  const { song, at, hit } = example();
  let full = song;
  for (let i = 3; i <= MOST.takes; i++) full = Parts.addTake(full, at, 7).song;
  assert.equal(Parts.takesAt(Song.trackOf(full, at.track), at), MOST.takes + 1);
  assert.throws(() => Parts.addTake(full, at, 7), new RegExp('a sound can have ' + (MOST.takes + 1) + ' takes'));
  // A song that a file gave can be saved and read again with as many.
  assert.equal(zone(Song.read(JSON.parse(JSON.stringify(Song.fileOf(full)))), at.track).takes.length, MOST.takes);
  // A sampler with as many sounds as it can have: the zone's 3 and the rest plain zones.
  const { takes, ...plain } = zone(song, at.track), zones = Array.from({ length: MOST.zones - 3 }, () => plain);
  const roomless = Song.changeTrack(song, at.track, (track) => Parts.withLayers(track, [{ to: 1, zones: [zone(song, at.track), ...zones] }]));
  assert.equal(Parts.countOf(Parts.zonesOf(Song.trackOf(roomless, at.track))), MOST.zones);
  assert.equal(takes.length, 2);
  assert.throws(() => Parts.addTake(roomless, at, 7), /A sampler can have/);
  // A kit with as many: the first drum's 2 and 51 drums of 10 layers.
  const pads = Song.padsOf(Song.trackOf(song, hit.track)), layer = (n) => ({ to: (n + 1) / 10, clip: { ...clip(song, hit.track, hit.pad), takes: undefined, sound: 4 }, moved: false });
  const more = Array.from({ length: 51 }, (_, i) => ({ ...pads[0], id: 100 + i, layers: Array.from({ length: 10 }, (__, n) => { const { clip: { takes: none, ...one }, ...rest } = layer(n); return { ...rest, clip: one }; }) }));
  const kitFull = Song.changeTrack(song, hit.track, (track) => ({ instrument: { ...track.instrument, drums: { ...track.instrument.drums, pads: [pads[0], ...more] } } }));
  assert.throws(() => Parts.addTake(kitFull, hit, 8), /A drum kit can have 512 sounds/);
  assert.doesNotThrow(() => Parts.addTake(Song.changeTrack(song, hit.track, (track) => ({ instrument: { ...track.instrument, drums: { ...track.instrument.drums, pads: [pads[0], ...more.slice(1)] } } })), hit, 8));
});

test('Delete take takes the chosen one away; when it is the own, the next one is the own then', () => {
  const { song, id, at, drums, pad, hit } = example();
  assert.deepEqual(sounds(zone(Parts.removeTake(song, { ...at, take: 2 }), id)), [1, 2]);
  assert.deepEqual(sounds(zone(Parts.removeTake(song, { ...at, take: 1 }), id)), [1, 3]);
  const own = zone(Parts.removeTake(song, { ...at, take: 0 }), id);
  assert.deepEqual(sounds(own), [2, 3]);
  assert.equal(own.start, 100);
  assert.deepEqual(own.loop, { on: true, start: 200, end: 800, fade: 10 });
  assert.equal(own.tune, 0, 'its own tune, not the old one\'s');
  assert.equal(own.reverse, true, 'what is the zone\'s stays');
  // The last one gone: a zone or a clip with none, as one that never had any.
  const single = zone(Parts.removeTake(Parts.removeTake(song, { ...at, take: 2 }), { ...at, take: 1 }), id);
  assert.deepEqual([sounds(single), 'takes' in single], [[1], false]);
  const lone =clip(Parts.removeTake(song, { ...hit, take: 1 }), drums, pad);
  assert.equal(lone.sound, 4);
  assert.equal('takes' in lone, false);
  const first = clip(Parts.removeTake(song, { ...hit, take: 0 }), drums, pad);
  assert.deepEqual([first.sound, first.start, 'takes' in first], [5, 50, false]);
  assert.throws(() => Parts.removeTake(Parts.removeTake(song, { ...hit, take: 0 }), { ...hit, take: 0 }), /at least one take/);
});

test('the zone\'s Loop, Level and Tune are the chosen take\'s; its keys and Reverse stay the zone\'s', () => {
  const { song, id, at } = example(), track = Song.trackOf(song, id), value = (where, key) => Knobs.get(track, Controls.wayIn(track, 'zone', where, key));
  assert.equal(value({ ...at, take: 0 }, 'level'), 0.5);
  assert.equal(value({ ...at, take: 1 }, 'level'), 1);
  assert.equal(value({ ...at, take: 0 }, 'tune'), 30);
  assert.equal(value({ ...at, take: 1 }, 'tune'), 0);
  assert.equal(value({ ...at, take: 0 }, 'loop.on'), false);
  assert.equal(value({ ...at, take: 1 }, 'loop.on'), true);
  assert.equal(value({ ...at, take: 1 }, 'reverse'), true);
  assert.deepEqual(Controls.wayIn(track, 'zone', { ...at, take: 2 }, 'level'), ['instrument', 'sampler', 'zones', 0, 'takes', 1, 'level']);
  assert.equal(Controls.wayIn(track, 'zone', { ...at, take: 3 }, 'level'), null, 'a take that is not there');
  assert.deepEqual(Controls.wayIn(track, 'zone', at, 'level'), ['instrument', 'sampler', 'zones', 0, 'level'], 'none chosen');
  assert.deepEqual(Controls.wayIn(track, 'voice', { ...at, take: 1 }, 'filter.cutoff'), ['instrument', 'sampler', 'filter', 'cutoff'], 'the rest of the instrument');
});

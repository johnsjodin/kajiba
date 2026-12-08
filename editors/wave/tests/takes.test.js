'use strict';
// Takes (round robin, Kajiba's docs/wave-takes.md) in the page: the sounds a song uses and lacks, the places that follow an edit,
// presets, the song's file and the room there is. The engine's part is in tests/engine/takes.test.js, the reader's in sfz.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Points = require('../src/points.js');
const Presets = require('../src/presets.js');
const { MOST } = require('../src/engine/song.js');

const saved = (song) => JSON.parse(JSON.stringify(song));
const open = (...ids) => ids.map((id) => ({ id, doc: { sr: 44100, chs: [new Float32Array(1000)] } }));
const OFF = { on: false, start: 0, end: 0, fade: 0 };
const take = (sound, more = {}) => ({ sound, tune: 0, level: 1, start: 0, end: 0, loop: OFF, ...more });

// A sampler whose one zone plays sound 1, with takes of sounds 2 and 3, and a kit whose first drum plays 4 with a take of 5.
function example() {
  const sampler = Song.addTrack(Song.blank(1), 'sampler'), id = sampler.id, at = { track: id, layer: 0, zone: 0 };
  let song = Parts.addZone(sampler.song, at, 1).song;
  song = Parts.changeZone(song, at, () => ({ takes: [take(2, { start: 100, end: 900, loop: { on: true, start: 200, end: 800, fade: 10 } }), take(3)] }));
  const kit = Song.addTrack(song, 'drums'), drums = kit.id, pad = Song.padsOf(Song.trackOf(kit.song, drums))[0].id;
  song = Parts.setPadSound(kit.song, drums, pad, 4);
  song = Parts.changePadLayer(song, { track: drums, pad, layer: 0 }, ({ clip }) => ({ clip: { ...clip, takes: [{ sound: 5, start: 50, end: 0 }] } }));
  return { song, id, at, drums, pad };
}
const zone = (song, id) => Parts.zonesOf(Song.trackOf(song, id))[0];
const clip = (song, drums, pad) => Song.padLayersOf(Song.padsOf(Song.trackOf(song, drums)).find((one) => one.id === pad))[0].clip;

test('the sounds of takes are played, needed and named as a zone\'s or a drum\'s own', () => {
  const { song, id, drums } = example();
  assert.deepEqual(Parts.soundsOf(Song.trackOf(song, id)), [1, 2, 3]);
  assert.deepEqual(Parts.soundsOf(Song.trackOf(song, drums)), [4, 5]);
  assert.deepEqual([...Parts.needed(song)].sort(), [1, 2, 3, 4, 5]);
  assert.equal(Parts.highest(song), 5);
  assert.match(Parts.usedBy(song, 3), /^Sampler/);
  assert.match(Parts.usedBy(song, 5), /^Drums/);
  assert.deepEqual(Parts.played(song, open(1, 2, 3, 4, 5, 6)).map(({ id: one }) => one).sort(), [1, 2, 3, 4, 5]);
});

test('a take whose sound is missing makes its zone or drum one that is silent now and then', () => {
  const { song, id, drums, pad } = example();
  const notes = { ...song, patterns: song.patterns.map((p) => ({ ...p, notes: { [id]: [{ start: 0, length: 96, key: 60, strength: 0.8 }] }, hits: { [drums]: [{ start: 0, length: 1, pad, strength: 0.8 }] } })) };
  assert.deepEqual(Parts.lacking(notes, open(1, 2, 3, 4, 5)), []);
  assert.deepEqual(Parts.lacking(notes, open(1, 2, 4, 5)), ['Sampler']);
  assert.deepEqual(Parts.lacking(notes, open(1, 2, 3, 4)), ['Drums']);
  assert.equal(Parts.missing(Song.trackOf(song, id), open(1, 2)), '1 of its sounds is missing');
  assert.equal(Parts.missing(Song.trackOf(song, id), open(1, 2, 3)), '');
  // A layer's button counts the takes, so one take without a sound is "Missing sounds", not "plays nothing" (UX review 2026-12-08, M2).
  assert.deepEqual(Parts.layerMarks(Song.trackOf(song, id), null, open(1, 3)), [{ off: 1, of: 3, moved: false }]);
  assert.deepEqual(Parts.layerMarks(Song.trackOf(song, id), null, []), [{ off: 3, of: 3, moved: false }]);
  assert.deepEqual(Parts.layerMarks(Song.trackOf(song, drums), pad, open(4)), [{ off: 1, of: 2, moved: false }]);
  assert.deepEqual(Parts.layerMarks(Song.trackOf(song, drums), pad, open(4, 5)), [{ off: 0, of: 2, moved: false }]);
  // The warning and the list of tracks say that a drum lacks a take, and the kit is not one with no sound.
  const kit = Song.trackOf(song, drums);
  assert.deepEqual([Parts.missing(kit, open(4)), Parts.missingLabel(kit, open(4))], ['Kick: 1 of its takes has no sound, so it is silent now and then', '1 drum lacks a take']);
  assert.deepEqual([Parts.missing(kit, open(5)), Parts.missingLabel(kit, open(5))], ['Kick: 1 of its takes has no sound, so it is silent now and then', '1 drum lacks a take'], 'its own sound is a take too');
  assert.deepEqual([Parts.missing(kit, []), Parts.missingLabel(kit, [])], ['These have no sound: Kick', '1 drum has no sound']);
  // The list of tracks works it out once for both (optimizer 2026-12-08, finding 3): what is given is what is said.
  const once = Parts.silentIn(kit, open(4));
  assert.deepEqual([Parts.missing(kit, [], once), Parts.missingLabel(kit, [], once)], [Parts.missing(kit, open(4)), '1 drum lacks a take']);
  const second = Song.padsOf(kit)[1], two = Song.trackOf(Parts.setPadSound(song, drums, second.id, 6), drums);
  assert.deepEqual([Parts.missing(two, open(4)), Parts.missingLabel(two, open(4))], [`These have no sound: Kick (1 take), ${second.name}`, '2 drums lack sounds']);
});

test('a song that names a sound far past any there is plays none in its takes too', () => {
  const { song, id, at } = example(), wild = Parts.changeZone(song, at, (one) => ({ takes: [one.takes[0], take(9e8)] }));
  const { song: fixed, next } = Parts.beside(wild, 10, 1000);
  assert.deepEqual(zone(fixed, id).takes.map(({ sound }) => sound), [2, 0]);
  assert.equal(next, 10);
});

test('a take\'s places follow an edit of its sound, its loop too, and a place that is lost marks its zone', () => {
  const { song, id, drums, pad } = example();
  const edit = Points.link(2, Points.removed(0, 50), 1000), cut = edit.forward(song);
  assert.deepEqual([zone(cut, id).takes[0].start, zone(cut, id).takes[0].end, zone(cut, id).takes[0].loop.start, zone(cut, id).takes[0].loop.end], [50, 850, 150, 750]);
  assert.equal(zone(cut, id).moved, false);
  // The zone's own and the other take are in other sounds: as they were.
  assert.deepEqual([zone(cut, id).start, zone(cut, id).takes[1]], [0, take(3)]);
  assert.equal(Song.trackOf(cut, drums), Song.trackOf(song, drums));
  // Where its loop started was removed: that take is marked, and not the zone's own or the other take (UX review 2026-12-08, L2: the
  // note said "its lines" of every take).
  const lost = Points.link(2, Points.removed(150, 250), 1000).forward(song);
  assert.deepEqual([zone(lost, id).moved, zone(lost, id).takes.map((one) => one.moved)], [false, [true, undefined]]);
  assert.deepEqual(Parts.movedAt(Song.trackOf(lost, id), { pad: null, layer: 0, zone: 0 }), [1]);
  assert.equal(Parts.layerMarks(Song.trackOf(lost, id), null, open(1, 2, 3))[0].moved, true, 'the sampler\'s layer button has the mark');
  // Its own take's mark is the zone's, as before takes.
  const own = Points.link(1, Points.removed(0, 50), 1000).forward(Parts.changeZone(song, { track: id, layer: 0, zone: 0 }, () => ({ end: 40 })));
  assert.deepEqual(Parts.movedAt(Song.trackOf(own, id), { pad: null, layer: 0, zone: 0 }), [0]);
  // A drum's take follows its sound, and its mark is the take's; the layer's is its own take's.
  const drum = Points.link(5, Points.removed(0, 20), 1000).forward(song);
  assert.equal(clip(drum, drums, pad).takes[0].start, 30);
  const drumLost = Points.link(5, Points.removed(40, 60), 1000).forward(song), at = { track: drums, pad, layer: 0 };
  assert.deepEqual([Parts.padLayerAt(Song.trackOf(drumLost, drums), at).moved, Parts.movedAt(Song.trackOf(drumLost, drums), at)], [false, [1]]);
  assert.deepEqual(Parts.layerMarks(Song.trackOf(drumLost, drums), pad, open(4, 5))[0].moved, true, 'the layer button has the mark');
  // An edit of a sound nothing plays changes nothing.
  assert.equal(Points.link(7, Points.removed(0, 20), 1000).forward(song), song);
  // Undone, it is the song it was.
  assert.equal(edit.back(cut), song);
});

test('a drum\'s Sound offers No sound only when it has one take (John, 2026-12-08)', () => {
  const { song, id } = example(), three = zone(song, id), one = { ...three, takes: undefined };
  const two = { ...three, takes: three.takes.slice(0, 1) };
  assert.deepEqual([Parts.offersNoSound(one), Parts.offersNoSound(two), Parts.offersNoSound(three), Parts.offersNoSound(null)], [true, false, false, true]);
});

test('which takes\' lines an edit moved is said by their numbers, and as before for a sound with one take (UX review 2026-12-08, L2)', () => {
  const { song, id } = example(), three = zone(song, id), one = { ...three, takes: undefined };
  assert.equal(Parts.movedWords(one, [0]), 'its lines');
  assert.equal(Parts.movedWords(three, [1]), 'the lines of take 2');
  assert.equal(Parts.movedWords(three, [0, 2]), 'the lines of takes 1 and 3');
  assert.equal(Parts.movedWords({ ...three, takes: [...three.takes, take(4)] }, [0, 1, 3]), 'the lines of takes 1, 2 and 4');
  // A drum's layers: the takes too, when they are in one layer that has several.
  const marked = (clip, n) => ({ ...clip, takes: clip.takes.map((one, i) => (i === n - 2 ? { ...one, moved: true } : one)) }); // (take 2 is takes[0])
  const soft = { to: 0.5, clip: three }, hard = { to: 1, clip: one }, both = [soft, hard];
  assert.equal(Parts.movedInLayers(both), '');
  assert.equal(Parts.movedInLayers([{ ...soft, clip: marked(three, 2) }]), 'the lines of take 2');
  assert.equal(Parts.movedInLayers([{ ...soft, clip: marked(three, 2) }, hard]), 'the lines of take 2 in ' + Parts.layersCalled(both, [0], 'its'));
  assert.equal(Parts.movedInLayers([soft, { ...hard, moved: true }]), 'the lines in ' + Parts.layersCalled(both, [1], 'its'), 'one take: as before');
  assert.equal(Parts.movedInLayers([{ ...soft, clip: marked(three, 2) }, { ...hard, moved: true }]), 'the lines in ' + Parts.layersCalled(both, [0, 1], 'its'));
});

test('a take\'s mark goes when that take is looked at, when it gets another sound, or takes the place of the own one', () => {
  const { song, id, drums, pad } = example(), z = { track: id, pad: null, layer: 0, zone: 0 }, d = { track: drums, pad, layer: 0 };
  const lost = Points.link(3, Points.removed(0, 10), 1000).forward(Points.link(2, Points.removed(150, 250), 1000).forward(
    Parts.changeZone(song, z, (one) => ({ takes: [one.takes[0], { ...one.takes[1], end: 5 }] }))));
  const marks = (s, at = z) => Parts.movedAt(Song.trackOf(s, at.track), at);
  assert.deepEqual(marks(lost), [1, 2]);
  // Looks right, or a line dragged, in take 2: only its mark goes, and it has none left in the file.
  const looked = Parts.looked(lost, { ...z, take: 2 });
  assert.deepEqual([marks(looked), Object.hasOwn(zone(looked, id).takes[1], 'moved')], [[1], false]);
  assert.deepEqual(marks(Parts.looked(lost, { ...z, take: 0 })), [1, 2], 'its own was not marked');
  // Another sound in take 1.
  assert.deepEqual(marks(Parts.setTakeSound(lost, { ...z, take: 1 }, 7)), [2]);
  // The own one deleted: take 1 is its own then, with its mark.
  assert.deepEqual(marks(Parts.removeTake(lost, { ...z, take: 0 })), [0, 1]);
  assert.deepEqual(marks(Parts.removeTake(lost, { ...z, take: 1 })), [1]);
  // As a drum's: its own take's mark is the layer's.
  const drumLost = Points.link(5, Points.removed(40, 60), 1000).forward(song);
  assert.deepEqual(marks(drumLost, d), [1]);
  assert.deepEqual(marks(Parts.removeTake(drumLost, { ...d, take: 0 }), d), [0]);
  assert.equal(Object.hasOwn(Parts.partAt(Song.trackOf(Parts.removeTake(drumLost, { ...d, take: 0 }), drums), d), 'moved'), false, 'the clip has no mark of its own');
  assert.deepEqual(marks(Parts.looked(drumLost, { ...d, take: 1 }), d), []);
  // Saved and read back, the marks are as they were.
  const back = Song.read(saved(Song.fileOf(lost)));
  assert.deepEqual([marks(back), saved(back.tracks)], [[1, 2], saved(lost.tracks)]);
  assert.deepEqual(marks(Song.read(saved(Song.fileOf(drumLost))), d), [1]);
  const layered = Parts.addLayer(drumLost, d).song; // (a drum with layers is saved with them)
  assert.deepEqual([marks(Song.read(saved(Song.fileOf(layered))), d), marks(Song.read(saved(Song.fileOf(layered))), { ...d, layer: 1 })], [[1], [1]]);
});

test('a preset keeps the takes with its own sounds, and the file says that only this Wave opens it', () => {
  const { song, id, drums, pad } = example();
  const { data, sounds } = Presets.saved(Song.trackOf(song, id));
  assert.deepEqual([data.version, Presets.VERSION, sounds], [4, 4, [1, 2, 3]]);
  assert.deepEqual(data.instrument.sampler.zones[0].takes.map(({ sound }) => sound), [2, 3]);
  const back = Presets.read('sampler', saved(data), 3);
  assert.deepEqual(back.sampler.zones[0].takes, zone(song, id).takes);
  // Sounds it does not have are none.
  assert.deepEqual(Presets.read('sampler', saved(data), 2).sampler.zones[0].takes.map(({ sound }) => sound), [2, 0]);
  const kit = Presets.saved(Song.trackOf(song, drums));
  assert.equal(kit.data.version, 4);
  assert.deepEqual(Presets.read('drums', saved(kit.data), 2).drums.pads[0].clip.takes, [{ sound: 2, start: 50, end: 0 }]);
  assert.ok(pad > 0);
  // That an edit moved a take's lines is about this project: a preset has no marks.
  const marked = Points.link(2, Points.removed(150, 250), 1000).forward(Points.link(5, Points.removed(40, 60), 1000).forward(song));
  assert.deepEqual([Presets.saved(Song.trackOf(marked, id)).data.instrument.sampler.zones[0].takes.map((one) => one.moved),
    Presets.saved(Song.trackOf(marked, drums)).data.instrument.drums.pads[0].clip.takes.map((one) => one.moved)], [[undefined, undefined], [undefined]]);
  assert.deepEqual(Parts.movedAt(Song.trackOf(marked, id), { pad: null, layer: 0, zone: 0 }), [1], '(it was marked)');
  // Without takes it is as it was.
  assert.equal(Presets.saved(Song.trackOf(Song.addTrack(Song.blank(1), 'sampler').song, id)).data.version, 1);
});

test('a song with takes is saved as version 6, read back as it was, and one without them as before', () => {
  const { song } = example();
  assert.deepEqual([Song.fileOf(song).version, Song.VERSION], [6, 6]);
  const back = Song.read(saved(Song.fileOf(song)));
  assert.deepEqual(saved(back.tracks), saved(song.tracks));
  assert.equal(Song.fileOf(Song.addTrack(Song.blank(1), 'sampler').song).version, 1);
  for (const version of [5, 6]) assert.ok(Song.read(saved({ ...Song.fileOf(song), version })));
});

test('each take counts as a zone or a drum\'s sound, towards the most an instrument and a song can have', () => {
  const { song, id, at, drums, pad } = example();
  assert.equal(Parts.countOf(Parts.zonesOf(Song.trackOf(song, id))), 3);
  assert.equal(Song.clipsOf(Song.padsOf(Song.trackOf(song, drums))), Song.padsOf(Song.trackOf(song, drums)).length + 1);
  // A sampler with room for one more sound has none for a zone with two more takes beside it.
  const many = Parts.changeZone(song, at, () => ({ takes: Array.from({ length: MOST.takes }, (_, i) => take(10 + i)) }));
  assert.doesNotThrow(() => Parts.roomInSampler(many, id, MOST.zones - MOST.takes - 1));
  assert.throws(() => Parts.roomInSampler(many, id, MOST.zones - MOST.takes), /512 sounds/);
  // Splitting a layer copies its takes too, so it needs room for them.
  assert.deepEqual(Parts.layersOf(Song.trackOf(Parts.addLayer(song, at).song, id)).map(({ zones }) => zones[0].takes.length), [2, 2]);
  const split = Parts.addLayer(Parts.addLayer(song, at).song, { ...at, layer: 1 }).song;
  assert.equal(Parts.countOf(Parts.zonesOf(Song.trackOf(split, id))), 9);
  assert.ok(pad > 0);
});

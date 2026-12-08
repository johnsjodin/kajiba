'use strict';
// The recorded sounds in a song (parts.js), and how their places follow an edit (points.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Points = require('../src/points.js');
const { Random } = require('../src/engine/random.js');
const { MOST } = require('../src/engine/song.js');

const frozen = (thing) => {
  if (thing && typeof thing === 'object' && !Object.isFrozen(thing)) { Object.freeze(thing); Object.values(thing).forEach(frozen); }
  return thing;
};
const saved = (song) => JSON.parse(JSON.stringify(song));
const sound = (id, length = 1000) => ({ id, doc: length ? { sr: 44100, chs: [new Float32Array(length)] } : null });
// A zone's place in a sampler: its track, its layer of strength and its place there (parts.js).
const zoneAt = (track, zone = 0, layer = 0) => ({ track, layer, zone });

// A song with a kit, where Snare and Ghost play sound 3 and Clap has sound 4 but is calculated, and a sampler
// with sound 3 and 5. Gives the song and the ids.
function example() {
  let { song, id: kit } = Song.addTrack(Song.blank(7), 'drums');
  const ids = Object.fromEntries(Song.padsOf(Song.trackOf(song, kit)).map((pad) => [pad.name, pad.id]));
  song = Parts.setPadSound(song, kit, ids.Snare, 3);
  song = Parts.setPadSound(song, kit, ids.Ghost, 3);
  song = Song.changePad(Parts.setPadSound(song, kit, ids.Clap, 4), kit, ids.Clap, () => ({ source: 'synth' }));
  const added = Song.addTrack(song, 'sampler'), sampler = added.id;
  song = Parts.addZone(added.song, zoneAt(sampler), 3).song;
  song = Parts.addZone(song, zoneAt(sampler), 5).song;
  return { song: frozen(Song.changeTrack(song, sampler, () => ({ name: 'Strings' }))), kit, sampler, ids };
}
const zones = ({ song, sampler }) => Parts.zonesOf(Song.trackOf(song, sampler));

test('only what is played can be lacking', () => {
  let { song, id } = Song.addTrack(Song.blank(1), 'sampler');
  song = Parts.changeZone(Parts.addZone(Parts.addZone(song, zoneAt(id), 5).song, zoneAt(id), 6).song, zoneAt(id, 0), () => ({ low: 0, high: 59 }));
  song = Parts.changeZone(song, zoneAt(id, 1), () => ({ low: 60, high: 127 }));
  const note = (key) => ({ start: 0, length: 100, key, strength: 1 }), [first, second] = Parts.zonesOf(Song.trackOf(song, id)).map((zone) => zone.sound), open = (...ids) => ids.map((one) => ({ id: one, doc: {} }));
  const low = Song.setNotes(song, 2, id, [note(40)]), both = Song.setNotes(song, 2, id, [note(40), note(80)]);
  assert.deepEqual([Parts.lacking(song, []), Parts.lacking(low, open(first)), Parts.lacking(low, open(second)), Parts.lacking(both, open(first)), Parts.lacking(both, open(first, second))], [[], [], ['Sampler'], ['Sampler'], []]);
  const kit = Song.addTrack(Song.blank(1), 'drums'), [a, b] = Song.padsOf(Song.trackOf(kit.song, kit.id));
  const drums = Song.setNotes(Parts.setPadSound(Parts.setPadSound(kit.song, kit.id, a.id, 7), kit.id, b.id, 8), 2, kit.id, [note(1)]);
  assert.deepEqual([Parts.lacking(drums, open(7)), Parts.lacking(drums, open(8)), Parts.lacking(drums, [{ id: 8, doc: null }])], [['Drums'], [], ['Drums']]);
});

test('which sounds a song plays, where, and what must be read back', () => {
  const { song } = example();
  assert.deepEqual(Song.read(saved(song)), song);
  assert.deepEqual([...Parts.needed(song)].sort(), [3, 5]);
  assert.equal(Parts.highest(song), 5);
  assert.deepEqual([Parts.highest(song), Parts.highest(Song.blank(1))], [5, 0]);
  assert.deepEqual([3, 4, 5, 6].map((id) => Parts.usedBy(song, id)), ['Drums (Snare, Ghost), Strings', '', 'Strings', ''], 'Clap is calculated now, so it does not use its sound');
  const open = [sound(3), sound(4), sound(5, 0), sound(6)];
  assert.deepEqual(Parts.played(song, open), [{ id: 3, doc: open[0].doc }]);
});

test('the next sound never gets an id the song has, and one far past all others is left out', () => {
  const { song, kit, sampler, ids } = example();
  assert.deepEqual(Parts.beside(song, 9, 1000), { song, next: 9 });
  assert.deepEqual(Parts.beside(song, 4, 1000), { song, next: 6 }, 'its save was interrupted');
  assert.deepEqual(Parts.beside(Song.blank(1), 3, 1000).next, 3);
  const far = frozen(Parts.setZoneSound(Parts.setPadSound(Parts.setPadSound(song, kit, ids.Kick, 5000), kit, ids.Clap, 900), zoneAt(sampler, 1), 6000));
  const out = Parts.beside(far, 4, 1000);
  assert.equal(out.next, 901);
  assert.equal(Parts.highest(out.song), 900);
  assert.deepEqual(Song.read(saved(out.song)), out.song);
  // One that is there is never left out, however high its id is.
  assert.deepEqual(Parts.beside(far, 7000, 1000), { song: far, next: 7000 });
});

test('each of a sampler\'s sounds plays the keys nearest to its root, in whatever order they come', () => {
  const C = { 2: 36, 3: 48, 4: 60 };
  const spans = (song, id) => zones({ song, sampler: id }).map((zone) => [zone.sound, zone.low, zone.high]);
  const right = [[2, 0, 42], [3, 43, 54], [4, 55, 127]];
  // As in the help: each is added, and then its root is set.
  for (const order of [[2, 3, 4], [4, 3, 2], [3, 4, 2], [2, 4, 3]]) {
    let { song, id } = Song.addTrack(Song.blank(7), 'sampler'), place = 0;
    for (const octave of order) {
      ({ song, place } = Parts.addZone(song, zoneAt(id, place), octave));
      ({ song, place } = Parts.setRoot(song, zoneAt(id, place), C[octave]));
      assert.equal(zones({ song, sampler: id })[place].sound, octave, 'the chosen one is still the same');
    }
    assert.deepEqual(spans(song, id), right, order.join());
    assert.deepEqual(Song.read(saved(song)), song);
    assert.deepEqual(spans(Parts.removeZone(song, zoneAt(id, 1)), id), [[2, 0, 48], [4, 49, 127]]);
    // Keys that have been set by hand are kept, and so are the roots' other places then.
    const hand = Parts.setEdge(song, zoneAt(id, 0), 'high', 40);
    assert.deepEqual(spans(Parts.setRoot(hand, zoneAt(id, 2), 70).song, id), [[2, 0, 40], [3, 41, 54], [4, 55, 127]]);
    // Two sounds on the same root cannot both be nearest to it.
    const same = Parts.setRoot(song, zoneAt(id, 1), C[4]);
    assert.deepEqual([spans(same.song, id), same.place], [right, 1]);
  }
  // Every key plays a sound whose root no other one's is nearer to, also when they are an odd number of keys apart.
  for (const roots of [[60, 67], [10, 11], [0, 127], [40, 47, 60, 63]]) {
    let { song: s, id: one } = Song.addTrack(Song.blank(7), 'sampler'), last = 0;
    roots.forEach((root, i) => {
      ({ song: s, place: last } = Parts.addZone(s, zoneAt(one, last), i + 1));
      ({ song: s, place: last } = Parts.setRoot(s, zoneAt(one, last), root));
    });
    for (const { root, low, high } of zones({ song: s, sampler: one })) {
      for (let key = low; key <= high; key++) assert.ok(roots.every((other) => Math.abs(other - key) >= Math.abs(root - key)), `${roots}: ${key} plays ${root}`);
    }
  }
  // At the top there is no key for a new root, so the keys are shared.
  let { song, id } = Song.addTrack(Song.blank(7), 'sampler');
  song = Parts.setRoot(Parts.addZone(song, zoneAt(id), 1).song, zoneAt(id, 0), 127).song;
  assert.deepEqual(spans(Parts.addZone(song, zoneAt(id, 0), 2).song, id), [[1, 0, 63], [2, 64, 127]]);
});

test('where a sound is used and what is missing are never long lists', () => {
  let song = Song.blank(1);
  for (let t = 0; t < 6; t++) {
    const made = Song.addTrack(song, 'drums');
    song = made.song;
    for (const pad of Song.padsOf(Song.trackOf(song, made.id))) song = Parts.setPadSound(song, made.id, pad.id, 3);
  }
  assert.equal(Parts.usedBy(song, 3), ['Drums', 'Drums 2', 'Drums 3'].map((name) => name + ' (Kick, Snare, Ghost and 7 more)').join(', ') + ' and 3 more');
  assert.equal(Parts.missing(song.tracks[1], []), 'These have no sound: Kick, Snare, Ghost and 7 more');
});

test('places and keys stay inside their limits, whatever a song from a file says', () => {
  const wild = { start: 5, end: 900000000, loop: { on: true, start: 1e9, end: 1e9, fade: 0 } };
  for (const changes of [Points.added(0, 2000), Points.removed(10, 500), Points.reversed(0, 1000), Points.stretched(0, 1000, 3000)]) {
    const { clip: { start, end, loop }, } = Points.follow(wild, changes, 1000);
    for (const at of [start, end, loop.start, loop.end]) assert.ok(at >= 0 && at <= 4000, JSON.stringify([changes, start, end, loop]));
  }
  const { song, id } = Song.addTrack(Song.blank(1), 'sampler');
  let odd = Parts.addZone(Parts.addZone(song, zoneAt(id), 1).song, zoneAt(id), 2).song;
  odd = Parts.changeZone(Parts.changeZone(odd, zoneAt(id, 0), () => ({ low: 120, high: 127 })), zoneAt(id, 1), () => ({ low: 127, high: 5 })); // the wrong way round, as a file may have them
  for (const [place, side, key] of [[0, 'high', 200], [0, 'low', -9], [1, 'low', 127], [1, 'high', 0]]) {
    for (const zone of Parts.zonesOf(Song.trackOf(Parts.setEdge(odd, zoneAt(id, place), side, key), id))) assert.ok(zone.low >= 0 && zone.low <= 127 && zone.high >= 0 && zone.high <= 127, JSON.stringify([place, side, key, zone.low, zone.high]));
  }
});

test('what a track is silent for', () => {
  const { song, kit, sampler } = example();
  const of = (id, open) => Parts.missing(Song.trackOf(song, id), open);
  assert.deepEqual([of(1, []), of(kit, [sound(3)]), of(sampler, [sound(3), sound(5)])], ['', '', '']);
  assert.equal(of(kit, [sound(3, 0)]), 'These have no sound: Snare, Ghost');
  assert.equal(of(sampler, [sound(3)]), '1 of its sounds is missing');
  assert.equal(of(sampler, []), 'All of its sounds are missing');
  const empty = Song.addTrack(song, 'sampler');
  assert.equal(Parts.missing(Song.trackOf(empty.song, empty.id), []), 'It has no sound yet');
  const one = Parts.addZone(empty.song, zoneAt(empty.id), 9).song;
  assert.equal(Parts.missing(Song.trackOf(one, empty.id), []), 'Its sound is missing');
  const none = Song.changePad(song, kit, Song.padsOf(Song.trackOf(song, kit))[0].id, () => ({ source: 'sound' }));
  assert.equal(Parts.missing(Song.trackOf(none, kit), [sound(3)]), 'These have no sound: Kick');
  // For the list of tracks, where a kit with nine drums that work is not a kit with no sound; and for the song.
  const label = (s, id, open) => Parts.missingLabel(Song.trackOf(s, id), open);
  assert.deepEqual([label(song, 1, []), label(song, kit, [sound(3)]), label(none, kit, [sound(3)]), label(song, kit, [])], ['', '', '1 drum has no sound', '2 drums have no sound']);
  assert.deepEqual([label(song, sampler, [sound(3)]), label(song, sampler, []), label(empty.song, empty.id, [])], ['1 sound is missing', 'No sound', 'No sound']);
  assert.deepEqual(Parts.missingInSong(none, [sound(3)]), ['Drums (Kick)', 'Strings']);
  assert.deepEqual(Parts.missingInSong(song, [sound(3), sound(5)]), []);
});

test('another sound in a pad or a zone is played from its start to its end', () => {
  const { song, kit, sampler, ids } = example();
  const cut = Song.changePad(song, kit, ids.Snare, (pad) => ({ moved: true, clip: { ...pad.clip, start: 10, end: 20, reverse: true } }));
  const pad = Song.padsOf(Song.trackOf(Parts.setPadSound(cut, kit, ids.Snare, 8), kit))[1];
  assert.deepEqual([pad.source, pad.moved, pad.clip], ['sound', false, { sound: 8, start: 0, end: 0, reverse: true }]);
  const looped = Parts.changeZone(song, zoneAt(sampler, 0), () => ({ moved: true, start: 5, end: 9, loop: { on: true, start: 6, end: 8, fade: 1 }, root: 50 }));
  const [zone, other] = zones({ song: Parts.setZoneSound(looped, zoneAt(sampler, 0), 8), sampler });
  assert.deepEqual([zone.sound, zone.moved, zone.start, zone.end, zone.loop.on, zone.root], [8, false, 0, 0, false, 50]);
  assert.equal(other, zones({ song, sampler })[1]);
});

test('zones share the keys between them, whichever edge is moved, and the keys of one that goes are not left silent', () => {
  let { song, id: sampler } = Song.addTrack(Song.blank(7), 'sampler');
  const spans = () => zones({ song, sampler }).map((zone) => [zone.sound, zone.low, zone.high]);
  const add = (id, from) => { const out = Parts.addZone(song, zoneAt(sampler, from), id); song = frozen(out.song); return out.place; };
  assert.deepEqual([add(1), spans()], [0, [[1, 0, 127]]]);
  assert.deepEqual([add(2, 0), spans()], [1, [[1, 0, 66], [2, 67, 127]]]);
  assert.deepEqual([add(3, 0), spans()], [1, [[1, 0, 63], [3, 64, 69], [2, 70, 127]]]);
  assert.deepEqual(zones({ song, sampler }).map((zone) => zone.root), [60, 66, 72]);
  song = frozen(Parts.setEdge(Parts.setEdge(song, zoneAt(sampler, 1), 'high', 63 + 1), zoneAt(sampler, 1), 'low', 32)); // by hand
  assert.deepEqual(spans().map(([, low, high]) => [low, high]), [[0, 31], [32, 64], [65, 127]]);
  assert.deepEqual([add(4, 2), spans()[3]], [3, [4, 97, 127]], 'then a new one gets half of the keys of the one it comes after');
  song = frozen(Parts.removeZone(song, zoneAt(sampler, 3)));
  assert.deepEqual(spans()[2], [2, 65, 127]);
  const edge = (place, side, key) => { song = frozen(Parts.setEdge(song, zoneAt(sampler, place), side, key)); return spans().map(([, low, high]) => [low, high]); };
  assert.deepEqual(edge(1, 'high', 70), [[0, 31], [32, 70], [71, 127]]);
  assert.deepEqual(edge(1, 'low', 40), [[0, 39], [40, 70], [71, 127]]);
  assert.deepEqual(edge(1, 'low', -5), [[0, 0], [1, 70], [71, 127]]);
  assert.deepEqual(edge(0, 'high', 500), [[0, 69], [70, 70], [71, 127]]);
  assert.deepEqual(edge(1, 'high', 500), [[0, 69], [70, 126], [127, 127]]);
  assert.deepEqual(edge(2, 'low', 0), [[0, 69], [70, 70], [71, 127]]);
  assert.deepEqual(edge(0, 'low', 200), [[69, 69], [70, 70], [71, 127]]);
  assert.throws(() => Parts.addZone(song, zoneAt(sampler, 1), 4), /only one key/);
  assert.deepEqual(Song.read(saved(song)), song);
  song = frozen(Parts.removeZone(song, zoneAt(sampler, 1)));
  assert.deepEqual(spans(), [[1, 69, 70], [2, 71, 127]]);
  song = frozen(Parts.removeZone(song, zoneAt(sampler, 0)));
  assert.deepEqual(spans(), [[2, 69, 127]]);
  song = frozen(Parts.removeZone(song, zoneAt(sampler, 0)));
  assert.deepEqual(spans(), []);
  let many = song;
  for (let i = 0; i < MOST.zones; i++) many = Parts.addZone(many, zoneAt(sampler, 999), 1).song;
  assert.throws(() => Parts.addZone(many, zoneAt(sampler, 999), 1), new RegExp(MOST.zones + ' sounds'));
  assert.deepEqual(Song.read(saved(many)), many);
});

// ---- points

// A part of a sound where every sample is its own number, so that one sees what is played.
const numbers = (n) => Array.from({ length: n }, (_, i) => i + 1);
const heard = (list, { start, end }) => list.slice(start, end || list.length);

test('what is played stays the same when something is removed, put in or turned round beside it', () => {
  const r = new Random(5), at = (n) => Math.floor(r.next() * (n + 1));
  let compared = 0;
  for (let k = 0; k < 3000; k++) {
    let list = numbers(40);
    const changes = [];
    let clip = { start: at(39), end: 0 };
    if (k % 3) clip.end = Math.min(40, clip.start + 1 + at(20));
    const played = heard(list, clip);
    const size = list.length;
    for (let step = 0; step < 1 + (k % 3); step++) {
      const from = at(list.length), to = Math.min(list.length, from + at(12)), what = at(2);
      if (what === 0) {
        changes.push(...Points.removed(from, to));
        list = [...list.slice(0, from), ...list.slice(to)];
      } else if (what === 1) {
        changes.push(...Points.added(from, 5));
        list = [...list.slice(0, from), 0, 0, 0, 0, 0, ...list.slice(from)];
      } else {
        changes.push(...Points.reversed(from, to));
        list = [...list.slice(0, from), ...list.slice(from, to).reverse(), ...list.slice(to)];
      }
    }
    if (!list.length) continue;
    const out = Points.follow(clip, changes, size);
    assert.ok(out.clip.start >= 0 && out.clip.start < list.length && out.clip.end <= list.length, JSON.stringify([clip, changes, out]));
    if (out.lost || clip.start === 0 || clip.end === 0) continue; // they follow the sound's own ends
    // All of it that is still there, and what was put in inside it: nothing from outside.
    const now = heard(list, out.clip).filter(Boolean), left = played.filter((x) => list.includes(x));
    assert.deepEqual([...now].sort((a, b) => a - b), left, JSON.stringify([clip, changes, out]));
    compared++;
  }
  assert.ok(compared > 500, String(compared));
});

test('a place in what was removed goes to the cut and is marked, and one in what got longer goes along', () => {
  const follow = (clip, changes, size = 1000) => { const out = Points.follow(clip, changes, size); return [out.clip.start, out.clip.end, out.lost]; };
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(50, 200)), [50, 350, true]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(100, 200)), [100, 400, true]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(20, 100)), [20, 420, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(200, 300)), [100, 400, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(500, 600)), [100, 500, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(450, 600)), [100, 450, true]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.removed(50, 600)), [50, 50, true]);
  assert.deepEqual(follow({ start: 0, end: 500 }, Points.removed(0, 600)), [0, 1, true]); // an end of 0 would be all of it
  assert.deepEqual(follow({ start: 600, end: 700 }, Points.removed(550, 1000)), [549, 550, true]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.stretched(0, 1000, 2000)), [200, 1000, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.stretched(0, 1000, 1000)), [100, 500, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.stretched(100, 300, 100)), [100, 400, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.kept(50, 600, 0, 1000)), [50, 450, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.kept(400, 600, 300, 700)), [100, 400, false]);
  assert.deepEqual(follow({ start: 350, end: 500 }, Points.kept(400, 600, 300, 700)), [300, 400, true]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.reversed(0, 1000)), [500, 900, false]);
  assert.deepEqual(follow({ start: 100, end: 500 }, Points.reversed(300, 1000)), [100, 500, true]);
});

test('the sound\'s own start and end stay its own, and a loop follows', () => {
  const loop = { on: true, start: 200, end: 400, fade: 10 };
  const follow = (clip, changes) => Points.follow({ loop, ...clip }, changes, 1000).clip;
  for (const changes of [Points.added(0, 50), Points.removed(0, 50), Points.removed(900, 1000), Points.added(1000, 50), Points.reversed(0, 1000), Points.stretched(0, 1000, 300)]) {
    const { start, end } = follow({ start: 0, end: 0 }, changes);
    assert.deepEqual([start, end], [0, 0], JSON.stringify(changes));
  }
  const loopAfter = (changes, more = {}) => { const { loop: { start, end, on, fade } } = follow({ start: 0, end: 0, ...more }, changes); return [start, end, on, fade]; };
  assert.deepEqual(loopAfter(Points.added(0, 50)), [250, 450, true, 10]);
  assert.deepEqual(loopAfter(Points.reversed(0, 1000)), [600, 800, true, 10]);
  assert.deepEqual(loopAfter(Points.removed(0, 1000 - 100)), [0, 1, true, 10]);
  assert.deepEqual(loopAfter(Points.removed(500, 600), { loop: { ...loop, end: 0 } }), [200, 0, true, 10]);
  assert.equal(Points.follow({ start: 0, end: 0, loop }, Points.removed(300, 500), 1000).lost, true);
  assert.equal(Points.follow({ start: 0, end: 0, loop: { ...loop, on: false } }, Points.removed(300, 500), 1000).lost, false);
});

test('a line is moved as far as the one before and after it, and the loop stays inside what is played', () => {
  const clip = frozen({ start: 100, end: 900, loop: { on: true, start: 300, end: 600, fade: 5 } }), size = 1000;
  const places = (one) => { const { start, end, loopStart, loopEnd } = Points.placesOf(one, size); return [start, end, loopStart, loopEnd]; };
  const set = (name, to, from = clip) => Points.setPlace(from, name, to, size);
  assert.deepEqual(places(clip), [100, 900, 300, 600]);
  assert.deepEqual(places({ start: 0, end: 0, loop: { start: 0, end: 0 } }), [0, 1000, 0, 1000]);
  assert.deepEqual(places({ start: 50, end: 5000 }), [50, 1000, 50, 1000]);
  assert.deepEqual([set('start', -5).start, set('start', 400.4).start, set('start', 5000).start], [0, 400, 884]);
  assert.deepEqual(places(set('start', 400)), [400, 900, 400, 600], 'the loop begins no earlier');
  assert.deepEqual([set('end', 0).end, set('end', 500).end, set('end', 5000).end], [116, 500, 0]);
  assert.deepEqual([set('loopStart', 0).loop.start, set('loopStart', 5000).loop.start], [100, 584]);
  assert.deepEqual([set('loopEnd', 0).loop.end, set('loopEnd', 5000).loop.end, set('loopEnd', 700).loop.end], [316, 0, 700]);
  assert.deepEqual(set('loopEnd', 700).loop, { on: true, start: 300, end: 700, fade: 5 });
  // Also in a sound that is shorter than the shortest part.
  for (const name of ['start', 'end', 'loopStart', 'loopEnd']) for (const to of [-9, 3, 99]) places(Points.setPlace({ start: 0, end: 0, loop: { start: 0, end: 0 } }, name, to, 5)).forEach((x) => assert.ok(x >= 0, name));
});

test('a press takes the nearest line, and of two on each other the one that can be moved', () => {
  const take = (start, end, x) => Points.taken([['start', start], ['end', end]], x, 400, 12);
  assert.deepEqual([take(0, 400, 5), take(0, 400, 150), take(0, 400, 250), take(0, 400, 395)],
    [{ name: 'start', x: 0 }, { name: 'start', x: 150 }, { name: 'end', x: 250 }, { name: 'end', x: 400 }]);
  // Both at one end: the one that can go from there, wherever one presses.
  for (const x of [380, 395, 399.5, 400]) assert.equal(take(399.8, 400, x).name, 'start', String(x));
  for (const x of [0, 0.5, 8, 20]) assert.equal(take(0, 0.3, x).name, 'end', String(x));
  // Both in the middle: the one on the pointer's side.
  assert.deepEqual([take(100, 100.2, 94), take(100, 100.2, 107)], [{ name: 'start', x: 100 }, { name: 'end', x: 100.2 }]);
  assert.deepEqual(take(100, 110, 108), { name: 'end', x: 110 }, 'lines near each other can both be taken');
  assert.deepEqual(take(100, 110, 103), { name: 'start', x: 100 });
});

test('what an edit did is known both ways, and an old version of a sound is not kept in memory by it', async () => {
  require('v8').setFlagsFromString('--expose-gc');
  const gc = require('vm').runInNewContext('gc');
  const links = Points.links(), undo = [], weak = [];
  let doc = { n: 0 };
  for (let n = 1; n <= 12; n++) {
    const next = { n }, link = { forward: () => 'forward ' + n, back: () => 'back ' + n };
    links.add(doc, next, link);
    assert.deepEqual([links.between(doc, next)(), links.between(next, doc)()], ['forward ' + n, 'back ' + n]);
    weak.push(new WeakRef(doc));
    if (n > 10) undo.push(doc);
    doc = next;
  }
  assert.equal(links.between(doc, undo[0]), null, 'two edits apart');
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    gc();
  }
  assert.deepEqual(weak.map((one) => one.deref() !== undefined), [...Array(10).fill(false), true, true], 'only those that undo has are there');
  assert.equal(links.between(undo[1], doc)(), 'forward 12');
});

test('an edit and its undo give back the very same song, also after it has been changed elsewhere', () => {
  const { song, kit, sampler, ids } = example();
  const base = frozen(Parts.changeZone(Song.changePad(song, kit, ids.Snare, (pad) => ({ clip: { ...pad.clip, start: 100, end: 500 } })), zoneAt(sampler, 0), () => ({ start: 10, end: 600 })));
  const snare = (s) => { const { clip, moved } = Song.padsOf(Song.trackOf(s, kit))[1]; return [clip.start, clip.end, moved]; };
  const edit = Points.link(3, Points.removed(50, 200), 1000);
  const cut = frozen(edit.forward(base));
  assert.deepEqual([snare(cut), Song.padsOf(Song.trackOf(cut, kit))[2].moved], [[50, 350, true], false]);
  assert.deepEqual(Parts.zonesOf(Song.trackOf(cut, sampler))[0].end, 450);
  assert.equal(cut.tracks[0], base.tracks[0]);
  assert.equal(edit.forward(base), cut);
  assert.equal(edit.back(cut), base, 'the same one, so a song that was saved is saved');
  assert.deepEqual(Song.read(saved(cut)), cut);

  // A song undo can go back to, that shares the tracks: they are still shared.
  const other = frozen({ ...base, tempo: 99 });
  assert.equal(edit.forward(other).tracks[1], cut.tracks[1]);
  // Changed since: what was not touched comes back exactly, and the rest as near as it can.
  const changed = frozen(Song.changePad(cut, kit, ids.Kick, () => ({ tune: 5 })));
  const back = edit.back(frozen({ ...changed, tempo: 88 }));
  assert.deepEqual([back.tempo, back.tracks[2] === base.tracks[2], snare(back).slice(0, 2)], [88, true, [200, 500]]);
  // A song that does not play the sound is not touched, and neither is one where nothing moved.
  const plain = frozen(Song.blank(1));
  assert.equal(edit.forward(plain), plain);
  assert.equal(Points.link(3, Points.removed(700, 800), 1000).forward(base), base);
  assert.equal(Points.link(99, Points.removed(50, 200), 1000).forward(base), base);
});

'use strict';
// Make sample and Merge tracks (packing.js), also as the engine plays them.
const test = require('node:test');
const assert = require('node:assert/strict');
const Packing = require('../src/packing.js');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Effects = require('../src/effects.js');
const Automation = require('../src/automation.js');
const Points = require('../src/points.js');
const Fingerprint = require('../src/fingerprint.js');
const { render } = require('../src/engine/render.js');
const { MOST } = require('../src/engine/song.js');
const { rms, peak, dB } = require('./engine/listen.js');

const RATE = 44100;
const note = (start, key, more = {}) => ({ start, length: 700, key, strength: 0.8, ...more });
const saved = (song) => Song.read(JSON.parse(JSON.stringify(song)));
const isWhole = (song, what) => assert.deepEqual(saved(song), song, what || 'it is saved as it is');

// A song with two synths and a kit, with effects, sends, curves, an LFO and swing, in two patterns and a copy of the first.
function example() {
  let song = Song.addTrack(Song.addTrack(Song.blank(3), 'synth').song, 'drums').song;
  const [one, two, kit] = song.tracks.map(({ id }) => id);
  song = { ...Song.changePattern(song, 2, () => ({ bars: 1, name: 'Verse' })), swing: 0.4, tempo: 130 };
  song = Song.setNotes(song, 2, one, [note(480, 60), note(720, 67, { strength: 0.5 }), note(1920, 64, { slide: 3 })]);
  song = Song.setNotes(song, 2, two, [note(960, 48, { length: 1500 })]);
  song = Song.setNotes(song, 2, kit, [note(0, 0), note(1200, 3), note(1920, 1)]);
  song = Song.changeTrack(song, one, (track) => ({ sends: { reverb: 0.4, delay: 0.2 }, mix: { ...track.mix, pan: 0.3 }, instrument: { ...track.instrument, lfo: { ...track.instrument.lfo, depth: 0.4 } } }));
  song = Song.changeTrack(song, kit, () => ({ sends: { reverb: 0.2, delay: 0 } }));
  song = Effects.add(Effects.add(song, one, 'chorus').song, one, 'eq').song;
  song = Automation.setPoints(song, 2, one, 'instrument.synth.filter.cutoff', [{ tick: 0, value: 800 }, { tick: 3000, value: 9000 }]);
  const second = Song.addPattern(song, 2);
  song = Song.setNotes(Song.changePattern(second.song, second.id, () => ({ name: 'Chorus' })), second.id, one, [note(0, 72), note(960, 76)]);
  const copy = Song.addPattern(song, 2, true);
  song = Song.setOrder(copy.song, [2, second.id, copy.id]);
  return { song, one, two, kit, verse: 2, chorus: second.id, copy: copy.id };
}

// The page, in short: renders what must be made, as 16-bit sounds, and puts them in the song. `sounds` is a Map of an id to
// { sr, chs }, which gets the new ones.
function fill(song, id, sounds) {
  const printOf = (sound) => (sounds.has(sound) ? Fingerprint.ofSound(sounds.get(sound)) : 'none');
  const jobs = Packing.jobs(song, id, printOf), given = () => [...sounds].map(([one, doc]) => ({ id: one, ...doc }));
  const rendered = jobs.map((job) => render(job.song, { order: job.order, from: job.from, sounds: given() }));
  const { gain, lift } = Packing.gainFor(Math.max(...rendered.map(({ left, right }) => Math.max(peak(left), peak(right)))));
  const results = jobs.map((job, i) => {
    const doc = { sr: RATE, chs: [rendered[i].left, rendered[i].right].map((ch) => ch.map((x) => x * gain)) }, sound = 1 + Math.max(0, ...sounds.keys());
    sounds.set(sound, doc);
    return { ...job, sound, content: Fingerprint.ofSound(doc) };
  });
  return { song: Packing.filled(song, id, results, lift), printOf, results };
}
const heardOf = (song, sounds, order) => render(song, { order, sounds: [...sounds].filter(([id]) => Parts.needed(song).has(id)).map(([id, doc]) => ({ id, ...doc })) }).left;
// How much two songs differ, in dB beside the first one.
function apart(before, after) {
  const n = Math.min(before.length, after.length);
  let off = 0;
  for (let i = 0; i < n; i++) off += (before[i] - after[i]) ** 2;
  return 10 * Math.log10(off / n) - dB(rms(before.subarray(0, n)));
}

test('a sample of some notes sounds as the notes did, with effects, sends, curves and swing, and the rest is as it was', () => {
  const { song, one, verse } = example(), sounds = new Map();
  const began = Packing.sample(song, { pattern: verse, track: one, chosen: [1, 2] });
  const { song: made } = fill(began.song, began.id, sounds);
  const holder = Song.trackOf(made, began.id);
  assert.deepEqual([holder.name, holder.kind, holder.instrument.sampler.whole, holder.mix.volume, made.tracks.indexOf(holder)], ['Synth sample', 'sampler', true, 0, 1]);
  assert.deepEqual(Song.notesOf(made, verse, one), [song.patterns[0].notes[one][0]]);
  assert.deepEqual(Song.notesOf(made, verse, began.id), [{ start: 720, length: 1900, key: 60, strength: 1 }]);
  assert.equal(Packing.madeFrom(made, holder), '2 notes');
  isWhole(made);
  // What is left and what is made are together as they were.
  const before = heardOf(song, sounds, [verse]), after = heardOf(made, sounds, [verse]);
  assert.ok(apart(before, after) < -45, 'they differ by ' + apart(before, after).toFixed(1) + ' dB');
  assert.ok(Math.abs(dB(rms(before) / rms(after))) < 0.02);
  // All of them, when none are chosen. And nothing can be made of nothing.
  assert.equal(Packing.sample(song, { pattern: verse, track: one }).song.patterns[0].notes[one], undefined);
  assert.throws(() => Packing.sample(Song.setNotes(song, verse, one, []), { pattern: verse, track: one }), /no notes/);
});

test('tracks that are merged sound as they did, with one sound for each pattern that is not the same as another', () => {
  const { song, one, two, kit, verse, chorus, copy } = example(), sounds = new Map();
  const began = Packing.merge(song, [one, kit]);
  const { song: made, results } = fill(began.song, began.id, sounds);
  const holder = Song.trackOf(made, began.id);
  assert.deepEqual([made.tracks.map(({ id }) => id), made.hidden.map(({ id }) => id), holder.name], [[began.id, two], [one, kit], 'Synth and Drums']);
  assert.deepEqual(results.map((one1) => one1.patterns.map(({ pattern }) => pattern)), [[verse, copy], [chorus]]);
  const given = (pattern) => Song.notesOf(made, pattern, began.id).map(({ start, key, length }) => [start, key, length]);
  assert.deepEqual([given(verse), given(copy), given(chorus)], [[[0, 60, 2620]], [[0, 60, 2620]], [[0, 61, 1660]]]);
  assert.deepEqual(Parts.zonesOf(holder).map(({ sound, root, low, high }) => [sound, root, low, high]), [[1, 60, 0, 60], [2, 61, 61, 127]]);
  assert.equal(Packing.madeFrom(made, holder), '2 tracks');
  isWhole(made);
  const before = heardOf(song, sounds, [verse, chorus, copy]), after = heardOf(made, sounds, [verse, chorus, copy]);
  // The chorus effect goes on through a song, and starts over in each sound, so its patterns are only nearly the same.
  assert.ok(Math.abs(dB(rms(before) / rms(after))) < 0.3, String(dB(rms(before) / rms(after))));
  const firstBefore = heardOf(song, sounds, [verse]), firstAfter = heardOf(made, sounds, [verse]);
  assert.ok(apart(firstBefore, firstAfter) < -45, 'they differ by ' + apart(firstBefore, firstAfter).toFixed(1) + ' dB');
  // Muted ones are heard in it, and one can be merged by itself.
  const muted = Song.changeTrack(song, one, (track) => ({ mix: { ...track.mix, mute: true } })), alone = Packing.merge(muted, [one]);
  assert.ok(rms(render(Packing.jobs(alone.song, alone.id, () => '')[0].song, { order: [verse] }).left) > 0.001);
  assert.equal(Song.trackOf(alone.song, alone.id).name, 'Synth merged');
  assert.throws(() => Packing.merge(song, []), /choose the tracks/);
});

test('a click at the very start is as it was, and what is very loud is kept without being cut off', () => {
  let song = Song.addTrack(Song.blank(3), 'drums').song;
  const kit = song.tracks[1].id;
  song = Song.setNotes(Song.changePattern(song, 2, () => ({ bars: 1 })), 2, kit, [note(0, 0), note(1920, 0)]);
  for (const volume of [-30, -6, 12]) {
    const given = Song.changeTrack(song, kit, (track) => ({ mix: { ...track.mix, volume } })), sounds = new Map();
    const quiet = { ...given, master: { ...given.master, limiter: { ...given.master.limiter, on: false } } };
    const began = Packing.sample(quiet, { pattern: 2, track: kit }), { song: made } = fill(began.song, began.id, sounds);
    const before = heardOf(quiet, sounds, [2]), after = heardOf(made, sounds, [2]);
    assert.ok(apart(before.subarray(0, 400), after.subarray(0, 400)) < -50, volume + ': ' + apart(before.subarray(0, 400), after.subarray(0, 400)));
    assert.ok(apart(before, after) < -50 && sounds.get(1).chs.every((ch) => peak(ch) <= 0.991));
  }
  assert.deepEqual(Packing.gainFor(0.25), { gain: 2, lift: 0 });
  assert.deepEqual(Packing.gainFor(0), { gain: 2, lift: 0 });
  const { gain, lift } = Packing.gainFor(1.5);
  assert.ok(Math.abs(gain * 1.5 - 0.99) < 1e-9 && Math.abs(10 ** (lift / 20) * gain * Packing.LOUDNESS - 1) < 1e-9);
  assert.throws(() => Packing.gainFor(5), /too loud to be kept in a file\. Turn it down by \d+ dB first/);
});

test('unpacking gives the very notes and tracks back, and what is one\'s own on the new track stays', () => {
  const { song, one, two, kit, verse, chorus } = example(), sounds = new Map();
  const same = (a, b) => { const { nextId, ...x } = a, { nextId: other, ...y } = b; assert.deepEqual(x, y); };
  const took = Packing.sample(song, { pattern: verse, track: one, chosen: [1, 2] }), sampled = fill(took.song, took.id, sounds).song;
  const back = Packing.unpack(sampled, took.id);
  assert.deepEqual([back.id, back.notes], [one, 0]);
  same(back.song, song);
  for (const chosen of [[0], [1], [0, 2]]) {
    const some = Packing.sample(song, { pattern: verse, track: one, chosen });
    same(Packing.unpack(fill(some.song, some.id, sounds).song, some.id).song, song);
  }
  const whole = Packing.merge(song, [one, kit]), merged = fill(whole.song, whole.id, sounds).song, apart1 = Packing.unpack(merged, whole.id);
  assert.deepEqual([apart1.id, apart1.notes, apart1.song.tracks.map(({ id }) => id)], [one, 0, [one, kit, two]]);
  same({ ...apart1.song, tracks: song.tracks }, song);
  assert.deepEqual(apart1.song.tracks.map((track) => song.tracks.find(({ id }) => id === track.id)), apart1.song.tracks);
  // A note of one's own on the new track: it stays, as an ordinary sampler track.
  const played = Song.setNotes(merged, chorus, whole.id, [...Song.notesOf(merged, chorus, whole.id), note(1920, 61)]), kept = Packing.unpack(played, whole.id);
  assert.deepEqual([kept.notes, Song.notesOf(kept.song, chorus, whole.id), Song.trackOf(kept.song, whole.id).packed, kept.song.tracks.map(({ id }) => id)], [1, [note(1920, 61)], undefined, [whole.id, one, kit, two]]);
  isWhole(kept.song);
  // When the track they were taken from is gone, they get one of their own, which sounds the same.
  const gone = Packing.unpack(Song.removeTrack(sampled, one), took.id);
  assert.deepEqual([gone.song.hidden, Song.trackOf(gone.song, gone.id).name, Song.notesOf(gone.song, verse, gone.id)], [[], 'Synth', song.patterns[0].notes[one].slice(1)]);
  assert.deepEqual(Object.keys(gone.song.patterns[0].automation), [String(gone.id)]);
  assert.ok(!('in' in Song.trackOf(gone.song, gone.id)) && !('from' in Song.trackOf(gone.song, gone.id)));
  isWhole(gone.song);
  // And so do hits on a drum that is not there any more.
  const beat = Packing.sample(song, { pattern: verse, track: kit, chosen: [0] }), hits = fill(beat.song, beat.id, sounds).song, [kick] = Song.padsOf(Song.trackOf(hits, kit));
  assert.equal(Packing.madeFrom(hits, Song.trackOf(hits, beat.id)), '1 hit');
  same(Packing.unpack(hits, beat.id).song, song);
  const own = Packing.unpack(Song.removePad(hits, kit, kick.id), beat.id);
  assert.equal(own.song.tracks.length, 4);
  isWhole(own.song);
});

test('what it was made from goes with its track, and can itself be something that was made', () => {
  const { song, one, two, kit, verse } = example(), sounds = new Map();
  const took = Packing.sample(song, { pattern: verse, track: one, chosen: [1, 2] }), first = fill(took.song, took.id, sounds).song;
  const whole = Packing.merge(first, [took.id, two]), second = fill(whole.song, whole.id, sounds).song;
  assert.deepEqual([second.tracks.map(({ id }) => id), second.hidden.length, Song.allWithin(second, whole.id).length], [[one, whole.id, kit], 3, 3]);
  isWhole(second);
  const before = heardOf(first, sounds, [verse]), after = heardOf(second, sounds, [verse]);
  assert.ok(apart(before, after) < -40, String(apart(before, after)));
  const back = Packing.unpack(second, whole.id);
  assert.deepEqual([back.song.tracks.map(({ id }) => id), back.song.hidden.map((track) => track.in)], [[one, took.id, two, kit], [took.id]]);
  assert.deepEqual(Packing.unpack(back.song, took.id).song.patterns.map((p) => p.notes), song.patterns.map((p) => p.notes));
  const removed = Song.removeTrack(second, whole.id), ids = new Set([one, kit]);
  assert.deepEqual([removed.hidden, removed.patterns.every((p) => [p.notes, p.hits, p.automation].every((part) => Object.keys(part).every((id) => ids.has(Number(id)))))], [[], true]);
  isWhole(removed);
});

test('it is out of date when anything that it depends on has changed, and not otherwise', () => {
  const { song, one, two, kit, verse, chorus } = example(), sounds = new Map();
  const whole = Packing.merge(song, [one]), { song: made, printOf } = fill(whole.song, whole.id, sounds);
  const isStale = (s, print = printOf) => Packing.nextStale(s, whole.id, print) === whole.id;
  assert.deepEqual([isStale(made), isStale(saved(made)), Packing.nextStale(made, two, printOf), Packing.nextStale(made, 999, printOf)], [false, false, null, null]);
  const strip = (name, change) => ({ ...made, returns: { ...made.returns, [name]: { ...made.returns[name], ...change(made.returns[name]) } } });
  const yes = {
    tempo: { ...made, tempo: 131 }, swing: { ...made, swing: 0 }, seed: { ...made, seed: 4 },
    'the reverb it sends to': strip('reverb', ({ mix }) => ({ mix: { ...mix, volume: -3 } })),
    'an effect on it': strip('delay', ({ effects }) => ({ effects: effects.map((effect) => ({ ...effect, on: false })) })),
    'its pattern is so short that notes are left out': Song.changePattern({ ...made, beatsPerBar: 2 }, verse, () => ({ bars: 1 })),
  };
  for (const [what, next] of Object.entries(yes)) assert.equal(isStale(next), true, what);
  const no = {
    'a name': Song.changeTrack(made, whole.id, () => ({ name: 'Riff', colour: 3 })), 'its own volume': Song.changeTrack(made, whole.id, (track) => ({ mix: { ...track.mix, volume: -20, mute: true } })),
    'another track': Song.changeTrack(made, two, (track) => ({ mix: { ...track.mix, volume: -20 } })), 'another track\'s notes': Song.setNotes(made, verse, two, []),
    Master: { ...made, master: { ...made.master, mix: { ...made.master.mix, volume: -9 } } }, 'the order': Song.setOrder(made, [verse]),
    'its notes on the new track': Song.setNotes(made, chorus, whole.id, []), 'a pattern that is gone': Song.removePattern(made, chorus),
    'a sound it does not play': Song.setNotes({ ...made, tempo: 99, tracks: made.tracks.map((track) => (track.id === whole.id ? { ...track, ...Parts.withLayers(track, [{ to: 1, zones: [] }]) } : track)) }, verse, two, []),
  };
  for (const [what, next] of Object.entries(no)) assert.equal(isStale(next), false, what);
  // The kit sends nothing to the delay, so that can change.
  const beat = Packing.merge(song, [kit]), kitMade = fill(beat.song, beat.id, sounds);
  const delay = { ...kitMade.song, returns: { ...kitMade.song.returns, delay: { ...kitMade.song.returns.delay, mix: { volume: -9, pan: 0, mute: false } } } };
  assert.equal(Packing.nextStale(delay, beat.id, kitMade.printOf), null);
});

test('a sound that it plays belongs to what it depends on, also after an edit of it', () => {
  let { song } = example();
  const sampler = Song.addTrack(song, 'sampler'), sounds = new Map([[1, { sr: RATE, chs: [Float32Array.from({ length: 30000 }, (_, i) => 0.5 * Math.sin(i / 20))] }]]);
  song = Song.setNotes(Parts.addZone(sampler.song, { track: sampler.id, layer: 0, zone: 0 }, 1).song, 2, sampler.id, [note(0, 60)]);
  const whole = Packing.merge(song, [sampler.id]), { song: made, printOf } = fill(whole.song, whole.id, sounds);
  assert.deepEqual([[...Parts.needed(made)].sort(), Parts.usedBy(made, 1), Parts.highest(made)], [[1, 2], 'Sampler in Sampler merged', 2]);
  // Only what went into Sampler merged plays it, so Sound has no track to edit it from (UX review 2026-12-06-6, L1).
  assert.deepEqual([Parts.madeInto(made, 1), Parts.madeInto(made, 99)], ['Sampler merged', '']);
  const shown = Song.addTrack(made, 'sampler');
  assert.equal(Parts.madeInto(Parts.addZone(shown.song, { track: shown.id, layer: 0, zone: 0 }, 1).song, 1), '', 'a shown track plays it too');
  const lost = { ...made, hidden: made.hidden.map((track) => ({ ...track, in: 12345 })) }, round = { ...made, hidden: made.hidden.map((track) => ({ ...track, in: track.id })) };
  assert.deepEqual([Parts.madeInto(lost, 1), Parts.madeInto(round, 1)], ['another track', 'another track'], 'what a file says it is in can be wrong');
  assert.equal(Packing.nextStale(made, whole.id, printOf), null);
  sounds.set(1, { sr: RATE, chs: [sounds.get(1).chs[0].map((x) => x / 2)] });
  assert.equal(Packing.nextStale(made, whole.id, printOf), whole.id);
  // Its places follow the edit, and come back to the very same song.
  const link = Points.link(1, Points.removed(0, 1000), 30000), placed = { ...made, hidden: made.hidden.map((track) => ({ ...track, ...Parts.everyZone(track, (zone) => ({ ...zone, start: 5000 })) })) };
  const after = link.forward(placed);
  assert.deepEqual([Parts.zonesOf(after.hidden[0])[0].start, link.back(after) === placed], [4000, true]);
  // An id far past all others is left out there too.
  const wild = JSON.parse(JSON.stringify(made));
  wild.hidden[0].instrument.sampler.zones[0].sound = 900000000;
  wild.tracks.find(({ id }) => id === whole.id).packed.made[0].sound = 900000001;
  const { song: tame, next } = Parts.beside(Song.read(wild), 3, 1000);
  assert.deepEqual([Parts.zonesOf(tame.hidden[0])[0].sound, Song.trackOf(tame, whole.id).packed.made, next], [0, [], 3]);
});

test('made again, it plays the new sounds where it played the old ones, and what one has set for them stays', () => {
  const { song, one, verse, chorus, copy } = example(), sounds = new Map();
  const whole = Packing.merge(song, [one]), { song: made, printOf } = fill(whole.song, whole.id, sounds), id = whole.id;
  let next = Song.changeTrack({ ...made, tempo: 100 }, id, (track) => ({ mix: { ...track.mix, volume: -4 }, name: 'Riff' }));
  next = Parts.changeZone(next, { track: id, layer: 0, zone: 1 }, () => ({ level: 0.5, start: 100, tune: 20 }));
  // Takes of the old sounds (Kajiba's docs/wave-takes.md) play the new ones too, from their start, and keep their tune.
  const OFF = { on: false, start: 0, end: 0, fade: 0 };
  // (The first with lines that an edit had moved: in the new sound that means nothing, so the mark goes.)
  next = Parts.changeZone(next, { track: id, layer: 0, zone: 1 }, () => ({ takes: [{ sound: 1, tune: 0, level: 1, start: 50, end: 0, loop: { on: true, start: 10, end: 40, fade: 0 }, moved: true }, { sound: 2, tune: 5, level: 1, start: 0, end: 0, loop: OFF }] }));
  next = Song.setNotes(next, chorus, id, [...Song.notesOf(next, chorus, id), note(1920, 70)]);
  next = Song.setNotes(next, verse, id, []);
  const stale = Packing.nextStale(next, id, printOf), again = fill(next, stale, sounds).song, track = Song.trackOf(again, id);
  assert.equal(Packing.nextStale(again, id, printOf), null);
  assert.deepEqual(Parts.zonesOf(track).map(({ sound, root, level, start, tune }) => [sound, root, level, start, tune]), [[3, 60, 1, 0, 0], [4, 61, 0.5, 0, 20]]);
  assert.deepEqual(Parts.zonesOf(track)[1].takes.map(({ sound, start, tune, loop }) => [sound, start, tune, loop.on, loop.start, loop.end]), [[3, 0, 0, false, 0, 0], [4, 0, 5, false, 0, 0]]);
  assert.deepEqual(Parts.movedAt(track, { pad: null, layer: 0, zone: 1 }), []);
  assert.deepEqual([track.name, track.mix.volume, again.patterns.map((p) => p.notes[id])], ['Riff', -4, next.patterns.map((p) => p.notes[id])]);
  isWhole(again);
  // A pattern that was the same as another and is not any more gets a sound and a key of its own.
  const short = Song.changePattern({ ...made, beatsPerBar: 4 }, copy, () => ({ bars: 1 }));
  const other = { ...short, patterns: short.patterns.map((p) => (p.id === copy ? { ...p, notes: { ...p.notes, [one]: p.notes[one].slice(1) } } : p)) };
  const split = fill(other, id, sounds).song, keys = split.patterns.map((p) => p.notes[id].map((n) => [n.start, n.key]));
  assert.deepEqual([split.patterns.map(({ id: one1 }) => one1), keys], [[verse, copy, chorus], [[[480, 60]], [[720, 62]], [[0, 61]]]]);
  isWhole(split);
});

test('a pattern that is copied later is a part of it too', () => {
  const { song, one, verse } = example(), sounds = new Map();
  const began = Packing.sample(song, { pattern: verse, track: one }), { song: made, printOf } = fill(began.song, began.id, sounds), { id } = began;
  const second = Song.addPattern(made, verse, true), copy = second.id;
  assert.equal(Packing.nextStale(second.song, id, printOf), null);
  isWhole(second.song);
  // A change in the copy alone: another end, as when it is shorter.
  const moved = { ...second.song, patterns: second.song.patterns.map((p) => (p.id === copy ? { ...p, automation: {} } : p)) };
  assert.equal(Packing.nextStale(moved, id, printOf), id);
  const again = fill(moved, id, sounds).song, keyOf = (pattern) => Song.notesOf(again, pattern, id).map(({ start, key }) => [start, key]);
  assert.deepEqual([keyOf(verse), keyOf(copy)], [[[480, 60]], [[480, 61]]]);
  const soundAt = (key) => Parts.zonesOf(Song.trackOf(again, id)).find(({ low, high }) => key >= low && key <= high).sound;
  assert.notEqual(soundAt(60), soundAt(61));
  assert.equal(Packing.nextStale(again, id, printOf), null);
  // Each pattern sounds as its notes would.
  for (const pattern of [verse, copy]) {
    const notes = heardOf(Packing.unpack(again, id).song, sounds, [pattern]), heard = heardOf(again, sounds, [pattern]);
    assert.ok(apart(notes, heard) < -45, pattern + ': ' + apart(notes, heard).toFixed(1) + ' dB');
  }
  isWhole(again);
});

test('it is saved as it is with as many patterns as there can be, however often they are copied and deleted', () => {
  let song = Song.setNotes(Song.changePattern(Song.blank(1), 2, () => ({ bars: 1 })), 2, 1, [note(0, 60)]);
  const { song: begun, id } = Packing.merge(song, [1]), sounds = new Map();
  song = fill(begun, id, sounds).song;
  while (song.patterns.length < 200) song = Song.addPattern(song, 2, true).song;
  for (let n = 0; n < 60; n++) {
    song = Song.removePattern(song, song.patterns[5].id);
    song = Song.addPattern(song, 2, true).song;
  }
  isWhole(song);
  const made = new Set(Song.trackOf(song, id).packed.made.map(({ pattern }) => pattern));
  assert.ok(song.patterns.every((one) => made.has(one.id)) && made.size <= 200, String(made.size));
});

// When something begins in what is heard, in seconds: where it is loud after it was not.
function beginnings(x) {
  const size = 441, loud = [], most = peak(x);
  for (let i = 0; i + size <= x.length; i += size) loud.push(rms(x, i, i + size) > 0.05 * most);
  return loud.flatMap((is, i) => (is && !loud[i - 1] ? [Math.round(i / 10) / 10] : []));
}
// As Update does it.
function update(song, id, sounds) {
  const printOf = (sound) => (sounds.has(sound) ? Fingerprint.ofSound(sounds.get(sound)) : 'none');
  let next = song;
  for (let stale = Packing.nextStale(next, id, printOf), n = 0; stale !== null; stale = Packing.nextStale(next, id, printOf), n++) {
    assert.ok(n < 20, 'it ends');
    next = fill(next, stale, sounds).song;
  }
  return next;
}

test('what was made of something that was made is made again in the new tempo too, from what it all began with', () => {
  const hits = (song, track) => Song.setNotes(song, 2, track, [0, 1, 2].map((beat) => note(960 * beat, 60, { length: 100 })));
  const short = (track) => ({ instrument: { ...track.instrument, synth: { ...track.instrument.synth, volumeEnvelope: { attack: 0, decay: 0.05, sustain: 0, release: 0.02 } } } });
  const two = Song.addTrack(Song.blank(1), 'synth'), [{ id: one }, { id: other }] = two.song.tracks;
  const start = { ...hits(Song.changeTrack(Song.changeTrack(two.song, one, short), other, short), one), tempo: 120 };
  const sampled = (song, track, sounds) => { const made = Packing.sample(song, { pattern: 2, track }); return { song: fill(made.song, made.id, sounds).song, id: made.id }; };
  const merged = (song, ids, sounds) => { const made = Packing.merge(song, ids); return { song: fill(made.song, made.id, sounds).song, id: made.id }; };
  const ways = {
    'a sample of a sample': (sounds) => { const a = sampled(start, one, sounds); return sampled(a.song, a.id, sounds); },
    'a sample of a sample of a sample': (sounds) => { const a = sampled(start, one, sounds), b = sampled(a.song, a.id, sounds); return sampled(b.song, b.id, sounds); },
    'a sample of merged tracks': (sounds) => { const a = merged(start, [one, other], sounds); return sampled(a.song, a.id, sounds); },
    'merged tracks of a sample of merged tracks': (sounds) => { const a = merged(start, [one], sounds), b = sampled(a.song, a.id, sounds); return merged(b.song, [b.id, other], sounds); },
  };
  for (const [name, make] of Object.entries(ways)) {
    const sounds = new Map(), { song: made, id } = make(sounds);
    isWhole(made, name);
    assert.equal(update(made, id, sounds), made, name + ': nothing has changed');
    assert.deepEqual(beginnings(heardOf(made, sounds, [2])), [0, 0.5, 1], name);
    const slow = update({ ...made, tempo: 60 }, id, sounds);
    assert.deepEqual(beginnings(heardOf(slow, sounds, [2])), [0, 1, 2], name + ', at half the tempo');
    isWhole(slow, name);
  }
  // Unpacked, the notes go back, and the copies of what was inside are gone.
  const sounds = new Map(), a = merged(start, [one, other], sounds), b = sampled(a.song, a.id, sounds), back = Packing.unpack(b.song, b.id);
  assert.deepEqual([back.id, { ...back.song, nextId: 0 }], [a.id, { ...a.song, nextId: 0 }]);
  // But not when the two are not the same any more: then it is a track of its own, with what is inside it.
  const changed = { ...b.song, hidden: b.song.hidden.map((track) => (track.in === a.id ? { ...track, mix: { ...track.mix, pan: 0.5 } } : track)) }, apart1 = Packing.unpack(changed, b.id).song;
  assert.equal(apart1.tracks.length, 2);
  isWhole(apart1);
  // All of it is counted.
  assert.throws(() => Packing.sample({ ...a.song, hidden: [...a.song.hidden, ...Array.from({ length: 60 }, (_, i) => ({ ...a.song.hidden[0], id: 900 + i, in: 1 }))] }, { pattern: 2, track: a.id }), /64 tracks that others/);
});

test('a long name is cut before what says what it is', () => {
  for (const length of [60, 76, 80]) {
    let song = Song.setNotes(Song.changeTrack(Song.blank(1), 1, () => ({ name: 'a'.repeat(length) })), 2, 1, [note(0, 60), note(960, 60)]);
    for (const end of [/a sample$/, /a sample 2$/]) {
      const made = Packing.sample(song, { pattern: 2, track: 1, chosen: [0] }), { name } = Song.trackOf(made.song, made.id);
      assert.ok(name.length <= Song.LONGEST_NAME && end.test(name), name);
      ({ song } = made);
    }
    assert.match(Song.trackOf(Packing.merge(song, [1]).song, Packing.merge(song, [1]).id).name, /a merged$/);
  }
});

test('it is heard as it was with mute and solo too', () => {
  const { song, one, two, kit, verse } = example(), mix = (track, more) => (s) => Song.changeTrack(s, track, ({ mix: old }) => ({ mix: { ...old, ...more } }));
  const ways = [[mix(one, { solo: true })], [mix(one, { mute: true })], [mix(one, { solo: true }), mix(kit, { solo: true })], [mix(two, { solo: true })], [mix(one, { mute: true, solo: true })]];
  for (const [i, changes] of ways.entries()) {
    const given = changes.reduce((s, change) => change(s), song), sounds = new Map(), made = Packing.sample(given, { pattern: verse, track: one, chosen: [0] });
    const before = heardOf(given, sounds, [verse]), after = heardOf(fill(made.song, made.id, sounds).song, sounds, [verse]);
    assert.ok(apart(before, after) < -45, i + ': ' + apart(before, after).toFixed(1) + ' dB');
  }
  // Tracks that are merged are heard when one of them is the one that is.
  const solo = mix(one, { solo: true })(song), merged = Packing.merge(solo, [one, two]);
  assert.deepEqual([Song.trackOf(merged.song, merged.id).mix.solo, Song.trackOf(merged.song, merged.id).mix.mute], [true, false]);
});

test('the same music is never played twice after Unpack without a word', () => {
  const { song, one, two, verse } = example(), sounds = new Map();
  const took = Packing.sample(song, { pattern: verse, track: one }), made = fill(took.song, took.id, sounds).song;
  // The note it was given has been moved, or is longer: it is still that one.
  for (const change of [{ start: 720 }, { start: 720, length: 99 }, { length: 99, strength: 0.4 }]) {
    const moved = Song.setNotes(made, verse, took.id, Song.notesOf(made, verse, took.id).map((each) => ({ ...each, ...change }))), out = Packing.unpack(moved, took.id);
    assert.deepEqual([out.notes, out.song.tracks.length], [0, 3], JSON.stringify(change));
  }
  // With two notes that play the sound, and none where it was, they are one's own.
  const both = Song.setNotes(made, verse, took.id, [note(100, 60), note(2000, 60)]);
  assert.equal(Packing.unpack(both, took.id).notes, 2);
  // One that is not as any that Wave gives is one's own, also when it is the only one.
  for (const change of [{ strength: 0.3 }, { repeat: 4 }, { slide: 2 }]) {
    const own = Song.setNotes(made, verse, took.id, [{ start: 1920, length: 300, key: 60, strength: 1, ...change }]), out = Packing.unpack(own, took.id);
    assert.deepEqual([out.notes, Song.notesOf(out.song, verse, took.id).length], [1, 1], JSON.stringify(change));
  }
  // The notes go back to their track as it is now, and that is told when it is another than it was.
  assert.equal(Packing.unpack(made, took.id).isOther, false);
  const others = [(s) => Song.changeTrack(s, one, () => ({ effects: [] })), (s) => Song.changeTrack(s, one, (track) => ({ instrument: { ...track.instrument, lfo: { ...track.instrument.lfo, depth: 0 } } })), (s) => Automation.setPoints(s, verse, one, 'instrument.synth.filter.cutoff', [])];
  for (const [i, change] of others.entries()) {
    const out = Packing.unpack(change(made), took.id);
    assert.deepEqual([out.id, out.isOther], [one, true], String(i));
  }
  // What was moved in time is not moved back by Update.
  const late = Song.setNotes(made, verse, took.id, Song.notesOf(made, verse, took.id).map((each) => ({ ...each, start: 720 })));
  assert.equal(Song.notesOf(update({ ...late, tempo: 90 }, took.id, sounds), verse, took.id)[0].start, 720);
  // Something else was made of its notes: that is unpacked first.
  const merged = Packing.merge(song, [one, two]), whole = fill(merged.song, merged.id, sounds).song, sample = Packing.sample(whole, { pattern: verse, track: merged.id }), all = fill(sample.song, sample.id, sounds).song;
  const { name } = Song.trackOf(all, sample.id);
  assert.throws(() => Packing.unpack(all, merged.id), new RegExp('^Error: ' + name + ' is made of its notes\\. Unpack that first\\.$'));
  const first = Packing.unpack(all, sample.id).song;
  assert.equal(Packing.unpack(first, merged.id).song.hidden.length, 0);
});

test('what the box says before tracks are merged has room, and says what would be another', () => {
  const { song, one, two, kit } = example(), say = (s, ids) => Packing.mergeNote(s, ids), mix = (s, id, more) => Song.changeTrack(s, id, ({ mix: old }) => ({ mix: { ...old, ...more } }));
  assert.deepEqual(say(song, [one, two]), { short: 'One sound for each pattern.', whole: 'One sound for each pattern.', can: true });
  assert.deepEqual([say(song, []).can, say(song, []).short], [false, 'Choose the tracks to merge.']);
  const empty = Song.addTrack(song, 'synth');
  assert.deepEqual([say(empty.song, [empty.id]).can, say(empty.song, [empty.id]).short, say(empty.song, [empty.id, one]).can], [false, 'There are no notes to make it from.', true]);
  assert.match(say(mix(song, one, { mute: true }), [one, two]).short, /Silent now, but heard in it: Synth\./);
  assert.doesNotMatch(say(mix(song, one, { mute: true }), [two]).short, /Silent/);
  // With solo: those that are not, when the new track is.
  assert.match(say(mix(song, one, { solo: true }), [one, kit]).short, /Silent now, but heard in it: Drums\./);
  assert.doesNotMatch(say(mix(song, one, { solo: true }), [two, kit]).short, /Silent/);
  let long = song;
  while (long.tracks.length < 32) long = Song.addTrack(long, 'synth').song;
  long = { ...long, tracks: long.tracks.map((track, i) => ({ ...track, name: 'W'.repeat(78) + i, mix: { ...track.mix, mute: true }, sends: { reverb: 0.5, delay: 0.5 } })) };
  for (const type of ['compressor', 'drive']) for (const strip of ['reverb', 'delay']) long = Effects.add(long, strip, type).song;
  const all = say(long, long.tracks.map(({ id }) => id));
  assert.ok(all.short.length < 130 && all.short.includes('32 tracks') && all.short.includes('4 effects') && all.whole.includes('W31'), all.short);
});

test('what cannot be exactly as it was is told before', () => {
  const { song, one, two, kit } = example();
  const drive = (s, strip, type = 'drive') => Effects.add(s, strip, type).song;
  assert.deepEqual([Packing.otherwise(song, [one]), Packing.otherwise(drive(song, one), [one]), Packing.otherwise(drive(song, one), [one], true)], [[], [], ['Drive on Synth']]);
  const both = drive(drive(song, 'reverb', 'compressor'), 'delay');
  assert.deepEqual([Packing.otherwise(both, [one]), Packing.otherwise(both, [kit]), Packing.otherwise(both, [two])], [['Compressor on Reverb', 'Drive on Delay'], ['Compressor on Reverb'], []]);
});

test('there can only be so much, and then nothing is changed', () => {
  const { song, one, verse } = example();
  const hidden = (n) => Array.from({ length: n }, (_, i) => ({ ...song.tracks[0], id: 1000 + i, in: 5, from: 0 }));
  assert.throws(() => Packing.merge({ ...song, hidden: hidden(Song.MOST_HIDDEN) }, [one]), /64 tracks that others were made from/);
  let full = song;
  while (full.tracks.length < MOST.tracks) full = Song.addTrack(full, 'synth').song;
  assert.throws(() => Packing.sample(full, { pattern: verse, track: one }), /32 tracks/);
  const merged = Packing.merge(full, full.tracks.slice(0, 3).map(({ id }) => id));
  assert.equal(merged.song.tracks.length, 30);
  let more = merged.song;
  while (more.tracks.length < MOST.tracks) more = Song.addTrack(more, 'synth').song;
  assert.throws(() => Packing.unpack(more, merged.id), /no room for them/);
});

test('when one of its sounds is missing it is made again, with those inside it first', () => {
  const { song, one, two, verse } = example(), sounds = new Map();
  const inner = Packing.sample(song, { pattern: verse, track: one }), sampled = fill(inner.song, inner.id, sounds).song;
  const outer = Packing.merge(sampled, [inner.id, two]), { song: made, printOf } = fill(outer.song, outer.id, sounds), kept = new Map(sounds);
  const before = heardOf(made, sounds, [verse]);
  assert.equal(Packing.nextStale(made, outer.id, printOf), null);
  sounds.delete(1);
  assert.equal(Packing.nextStale(made, outer.id, printOf), inner.id);
  const next = fill(made, inner.id, sounds).song;
  assert.ok(apart(before, heardOf(fill(next, outer.id, sounds).song, sounds, [verse])) < -80);
  // The outer one's own, as after Update and undo.
  sounds.clear();
  for (const [id, doc] of kept) if (id === 1) sounds.set(id, doc);
  assert.equal(Packing.nextStale(made, outer.id, printOf), outer.id);
  const again = fill(made, outer.id, sounds).song;
  assert.equal(Packing.nextStale(again, outer.id, printOf), null);
  // One that cannot be made again, since its notes are gone, is not asked for again and again.
  assert.equal(Packing.nextStale({ ...made, patterns: made.patterns.map((p) => ({ ...p, notes: {} })) }, outer.id, () => Packing.MISSING), null);
  assert.equal(Packing.MISSING, printOf(999), 'what tells a missing one here and in the page is the same');
});

test('what is asked for each time Compose is shown never fails, and takes as little for a large song', () => {
  const { song, one } = example(), sounds = new Map(), whole = Packing.merge(song, [one]), { song: made } = fill(whole.song, whole.id, sounds), known = () => '0'.repeat(16);
  const odd = (change) => { const s = JSON.parse(JSON.stringify(made)); change(s); return Song.read(s); };
  const many = (count, from) => odd((s) => {
    s.hidden = Array.from({ length: count }, (_, i) => ({ ...s.hidden[0], id: 1000 + i, from: from(i), effects: [] }));
    for (const { id } of s.hidden) s.patterns[0].notes[id] = [note(0, 60)];
  });
  for (const [count, from] of [[2, () => 1], [2, (i) => 1000 + i], [2, (i) => 1001 - i], [3, () => 1001], [32, () => 0], [32, (i) => i]]) {
    const read = many(count, from);
    assert.equal(read.hidden.length, count);
    assert.equal(Packing.nextStale(read, whole.id, known), whole.id);
    isWhole(read);
    assert.equal(Packing.unpack(many(2, from), whole.id).song.hidden.length, 0);
  }
  // As many as can be rendered, and brought back.
  for (const count of [33, 64]) assert.throws(() => many(count, () => 0), /made from more than 32 others/);
  // Two in the same one are never numbered the same.
  assert.deepEqual([many(1, () => 7).hidden[0].from, many(2, () => 7).hidden.map(({ from }) => from), many(2, (i) => 7 + i).hidden.map(({ from }) => from)], [7, [0, 0], [7, 8]]);
  const long = { ...made, patterns: made.patterns.map((p, i) => (i ? p : { ...p, notes: Object.fromEntries(Array.from({ length: 39 }, (_, k) => [2000 + k, Array.from({ length: 5000 }, (__, n) => note(n % 3000, 60))])) })) };
  const full = { ...long, hidden: Array.from({ length: 39 }, (_, k) => ({ ...made.hidden[0], id: 2000 + k })) };
  assert.equal(Packing.nextStale(full, whole.id, known), whole.id);
  assert.equal(Packing.jobOf(full, whole.id, full.patterns[0].id).from, 0);
});

test('Unpack and Update leave a note of one\'s own alone, also one that plays another pattern\'s sound where that one does', () => {
  const { song: empty, id: second } = Song.addPattern(Song.blank(1), 2), [{ id: one }] = empty.tracks, sounds = new Map();
  const song = Song.setNotes(Song.setNotes(empty, 2, one, [note(0, 60)]), second, one, [note(0, 64)]), began = Packing.merge(song, [one]), { song: made } = fill(began.song, began.id, sounds), mine = { start: 0, length: 77, key: 60, strength: 0.3, repeat: 4 };
  const layered = Song.setNotes(made, second, began.id, [mine, ...Song.notesOf(made, second, began.id)]), out = Packing.unpack(layered, began.id);
  assert.deepEqual([out.notes, Song.notesOf(out.song, second, began.id), Song.notesOf(out.song, 2, began.id)], [1, [mine], []]);
  // Twice in its own pattern: one of them was given.
  const twice = Song.setNotes(made, 2, began.id, [...Song.notesOf(made, 2, began.id), mine]), left = Packing.unpack(twice, began.id);
  assert.deepEqual([left.notes, Song.notesOf(left.song, 2, began.id)], [1, [mine]]);
});

test('with as many notes as a song can have there is no room for more, and it says so before anything is rendered', () => {
  let song = Song.blank(1);
  while (song.tracks.length < 2) song = Song.addTrack(song, 'synth').song;
  while (song.patterns.length < 20) song = Song.addPattern(song).song;
  const all = (count) => ({ ...song, patterns: song.patterns.map((p, i) => ({ ...p, notes: Object.fromEntries(song.tracks.map(({ id }, k) => [id, Array.from({ length: i + k ? 5000 : 5000 - count }, () => note(0, 60))])) })) });
  const { id } = song.tracks[1];
  assert.throws(() => Packing.sample(all(0), { pattern: 2, track: id, chosen: [0] }), /200,000 notes/);
  assert.throws(() => Packing.merge(all(19), [id]), /200,000 notes/);
  Packing.sample(all(1), { pattern: 2, track: id, chosen: [0] });
  Packing.merge(all(20), [id]);
  const began = Packing.merge(all(20), [id]), result = { patterns: song.patterns.map((p) => ({ pattern: p.id, from: 0, to: 700 })), sound: 1, print: '0'.repeat(16), content: '0'.repeat(16) };
  isWhole(Packing.filled(began.song, began.id, [result], 0));
  assert.throws(() => Packing.filled({ ...began.song, patterns: all(0).patterns }, began.id, [result], 0), /200,000 notes/);
});

test('an id that is far too high for a sound takes nothing of what it was made from away', () => {
  const { song, one } = example(), sounds = new Map(), whole = Packing.merge(song, [one]), { song: made } = fill(whole.song, whole.id, sounds);
  const wild = { ...made, tracks: made.tracks.map((track) => (track.packed ? { ...track, packed: { ...track.packed, made: track.packed.made.map((each) => ({ ...each, sound: 9e8 })) } } : track)) };
  const { song: opened, next } = Parts.beside(wild, 5, 5e8), back = saved(opened);
  assert.deepEqual([back.hidden.length, back.patterns[0].notes[one], next < 100], [1, song.patterns[0].notes[one], true]);
  isWhole(opened);
});

test('what is inside something that is inside is never left without it', () => {
  const { song, one, two, verse } = example(), sounds = new Map();
  const first = Packing.merge(song, [two]), inner = fill(first.song, first.id, sounds).song;
  const second = Packing.sample(inner, { pattern: verse, track: one }), made = fill(second.song, second.id, sounds).song;
  // As no Wave makes it: what the sample was made from has something in it itself, and is a copy of another track.
  const file = JSON.parse(JSON.stringify(made)), original = file.hidden.find(({ in: holder }) => holder === second.id), holder1 = file.tracks.find(({ id }) => id === first.id);
  Object.assign(original, { kind: 'sampler', instrument: holder1.instrument, packed: holder1.packed, from: first.id });
  file.hidden.find(({ in: holder }) => holder === first.id).in = original.id;
  for (const given of [Song.read(file), file]) {
    const out = Packing.unpack(given, second.id).song, all = new Set(Song.everyTrack(out).map(({ id }) => id));
    assert.ok(out.hidden.length === 1 && out.hidden.every((track) => all.has(track.in)), JSON.stringify(out.hidden.map((track) => track.in)));
    assert.equal(saved(out).hidden.length, 1);
    assert.equal(typeof Parts.usedBy(out, 1), 'string');
  }
  assert.equal(typeof Parts.usedBy({ ...made, hidden: made.hidden.map((track) => ({ ...track, in: 12345, instrument: holder1.instrument, kind: 'sampler' })) }, 1), 'string');
});

test('an older Wave does not open a song with originals in it, and what would be lost is never saved', () => {
  const { song, one } = example(), sounds = new Map(), whole = Packing.merge(song, [one]), { song: made } = fill(whole.song, whole.id, sounds);
  assert.deepEqual([Song.fileOf(song).version, Song.fileOf(made).version, Song.VERSION], [1, 2, 6]); // 3: a place it goes round from (loop.test.js), 4 and 5: layers (layers.test.js, drum-layers.test.js), 6: takes (takes.test.js)
  for (const version of [1, 2, 3, 4, 5, 6]) assert.deepEqual(Song.read(JSON.parse(JSON.stringify({ ...made, version }))), made);
  assert.throws(() => Song.read({ ...made, version: Song.VERSION + 1 }), /newer version of Wave/);
  assert.ok(Song.keeps(made, saved(made)) && Song.keeps(song, saved(song)));
  assert.ok(!Song.keeps(made, { ...made, hidden: [] }) && !Song.keeps(made, { ...made, patterns: made.patterns.map((p) => ({ ...p, automation: {} })) }));
  const less = { ...made, tracks: made.tracks.map((track) => (track.packed ? { ...track, packed: { ...track.packed, made: track.packed.made.slice(1) } } : track)) };
  assert.ok(!Song.keeps(made, less) && !Song.keeps(made, { ...made, patterns: made.patterns.map((p) => ({ ...p, notes: {} })) }));
  // New ids for everything are no loss.
  assert.ok(Song.keeps({ ...made, nextId: 1e9 }, saved({ ...made, nextId: 1e9 })));
});

test('what cannot be kept as a sound says so', () => {
  for (const peak1 of [Infinity, NaN, -Infinity]) assert.throws(() => Packing.gainFor(peak1), /it is too loud to be kept in a file\.$/, String(peak1));
});

test('what a file says about hidden tracks is never trusted', () => {
  const { song, one } = example(), sounds = new Map(), whole = Packing.merge(song, [one]), { song: made } = fill(whole.song, whole.id, sounds);
  const odd = (change) => { const s = JSON.parse(JSON.stringify(made)); change(s, s.tracks.find(({ id }) => id === whole.id)); return Song.read(s); };
  // Nothing is in what is not there, is no sampler that was made, is itself, or goes round.
  for (const holder of [999, null, 'x', one, whole.id + 0.5, '__proto__', song.tracks[1].id]) {
    const read = odd((s) => { s.hidden[0].in = holder; });
    const back = Song.trackOf(read, one);
    assert.deepEqual([read.hidden, read.tracks.some(({ packed }) => packed), back.mix.mute, back.mix.solo, 'in' in back, read.patterns[0].notes[one]], [[], false, true, false, false, made.patterns[0].notes[one]], String(holder));
    isWhole(read);
  }
  // Also when it was alone in a circle, or its track is of another kind, or knows nothing of it. And when there is no room, it is not opened.
  for (const change of [(s, track) => { delete track.packed; }, (s, track) => { track.kind = 'synth'; }, (s) => { s.hidden[0].in = s.hidden[0].id; }]) {
    const read = odd(change);
    assert.deepEqual([read.hidden.length, Song.trackOf(read, one).mix.mute], [0, true], String(change));
    isWhole(read);
  }
  assert.throws(() => odd((s) => {
    s.hidden[0].in = 999;
    while (s.tracks.length < 32) s.tracks.push({ ...s.tracks[0], id: 5000 + s.tracks.length, effects: [] });
  }), /has lost its track, and there is no room for it/);
  // What it is a copy of can never be what it is in, or wait for it.
  for (const from of [whole.id]) {
    const read = odd((s, track) => { track.packed.of = 'notes'; s.hidden[0].from = from; });
    assert.equal(read.hidden[0].from, 0);
    assert.equal(Packing.unpack(read, whole.id).song.hidden.length, 0);
  }
  const circle = odd((s, track) => {
    s.tracks.push({ ...JSON.parse(JSON.stringify(track)), id: 800, effects: [] });
    s.hidden[0].from = 800;
    s.hidden.push({ ...s.hidden[0], id: 801, in: 800, from: whole.id, effects: [] });
  });
  assert.equal(circle.hidden.filter(({ from }) => from).length, 1);
  let free = circle;
  for (const id of [whole.id, 800, whole.id]) {
    try {
      if (Song.trackOf(free, id) && Song.trackOf(free, id).packed) free = Packing.unpack(free, id).song;
    } catch (err) {
      assert.match(err.message, /Unpack that first/);
    }
  }
  assert.equal(free.hidden.length, 0);
  // There is one for each pattern.
  const twice = odd((s, track) => { track.packed.made = Array.from({ length: 200 }, () => track.packed.made[0]); });
  assert.equal(Song.trackOf(twice, whole.id).packed.made.length, 1);
  isWhole(Song.addPattern(twice, twice.patterns[0].id, true).song);
  const round = odd((s) => {
    const base = { ...s.tracks.find(({ id }) => id === whole.id) };
    s.hidden.push({ ...base, id: 900, in: 901 }, { ...base, id: 901, in: 900 });
  });
  assert.deepEqual([round.hidden.map(({ id }) => id), round.tracks.filter(({ mix }) => mix.mute).map(({ id }) => id)], [[one, 901], [900]]);
  const bad = [null, 5, [], {}, { of: 'x' }];
  for (const packed of bad) assert.deepEqual([odd((s, track) => { track.packed = packed; }).hidden, odd((s, track) => { track.packed = packed; }).tracks.some((track) => 'packed' in track), Song.trackOf(odd((s, track) => { track.packed = packed; }), one).mix.mute], [[], false, true], JSON.stringify(packed));
  // Without a sound that is known, the originals are still there, and can be unpacked.
  for (const list of [undefined, 5, [], [{ pattern: 2, sound: 1, print: 'x', content: 'y' }], [{ pattern: -1, sound: 1e99, print: '0'.repeat(16), content: '0'.repeat(16) }]]) {
    const read = odd((s, track) => { track.packed.made = list; });
    assert.deepEqual([read.hidden.length, Song.trackOf(read, whole.id).packed.made, Packing.nextStale(read, whole.id, () => 'none')], [1, [], null], JSON.stringify(list));
    isWhole(read);
    assert.equal(Packing.unpack(read, whole.id).song.hidden.length, 0);
  }
  const numbers = odd((s, track) => { Object.assign(track.packed, { lift: 1e9, extra: 1 }); Object.assign(track.packed.made[0], { start: -5, key: 'x', extra: 1 }); s.hidden[0].from = 'x'; s.hidden[0].packed = { of: 'tracks', made: track.packed.made }; });
  const { packed } = numbers.tracks.find(({ id }) => id === whole.id);
  assert.deepEqual([packed.lift, packed.extra, packed.made[0].start, packed.made[0].key, packed.made[0].extra, numbers.hidden[0].from, 'packed' in numbers.hidden[0]], [12, undefined, 0, 60, undefined, 0, false]);
  isWhole(numbers);
  assert.throws(() => odd((s) => { s.hidden = Array.from({ length: 65 }, (_, i) => ({ ...s.hidden[0], id: 1000 + i })); }), /64 tracks that others/);
  assert.throws(() => odd((s) => { s.hidden[0].id = whole.id; }), /numbers its tracks wrongly/);
  // New ids for everything: it is the same song, and can still be unpacked.
  const high = odd((s) => { s.nextId = 1e9; }), holder = high.tracks.find((track) => track.packed);
  assert.deepEqual([high.hidden.length, high.hidden[0].in, Packing.madeFrom(high, holder)], [1, holder.id, '1 track']);
  assert.ok(holder.packed.made.every(({ pattern }) => high.patterns.some(({ id }) => id === pattern)));
  assert.deepEqual(Packing.unpack(high, holder.id).song.tracks.map(({ name }) => name), song.tracks.map(({ name }) => name));
  isWhole(high);
});

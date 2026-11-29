'use strict';
// Chop (chop.js): the hits are found in beats that the engine plays, where it is known where they are, and the beat it
// writes is compared with the recording.
const test = require('node:test');
const assert = require('node:assert/strict');
const Chop = require('../src/chop.js');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const { render } = require('../src/engine/render.js');
const { beat, JUNGLE, RATE } = require('./beat.js');
const { MOST } = require('../src/engine/song.js');
const { swung } = require('../src/engine/score.js');
const { Random } = require('../src/engine/random.js');
const { rms, peak, dB } = require('./engine/listen.js');

const saved = (song) => Song.read(JSON.parse(JSON.stringify(song)));

const near = (cuts, at, seconds) => at.filter((place) => cuts.some((cut) => cut <= place + 20 && place - cut < seconds * RATE));

test('the hits of a beat are found where they are, a little before each one, and nowhere else', () => {
  for (const [name, options] of Object.entries({ plain: {}, slow: { tempo: 90 }, 'very quiet': { gain: 0.01 }, 'with some hiss': { ride: 0.004 } })) {
    const { doc, at } = beat(JUNGLE, options), cuts = Chop.atHits(doc, 0.9);
    assert.equal(near(cuts, at, 0.008).length, at.length, name + ': ' + (at.length - near(cuts, at, 0.008).length) + ' of ' + at.length + ' were not found');
    const extra = cuts.filter((cut) => !at.some((place) => cut <= place + 20 && place - cut < 0.008 * RATE));
    assert.ok(extra.length <= 1, name + ': ' + extra.length + ' too many, at ' + extra.map((cut) => (cut / RATE).toFixed(3)));
  }
});

test('with less sensitivity only the strong ones are found, and the first one is always there', () => {
  const { doc, at } = beat(JUNGLE), counts = [0, 0.2, 0.4, 0.6, 0.8, 1].map((sensitivity) => Chop.atHits(doc, sensitivity).length);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] >= counts[i - 1], String(counts));
  assert.ok(counts[0] >= 1 && counts[0] < 6 && counts[5] >= at.length, String(counts));
  for (const sensitivity of [0, 0.5, 1]) assert.ok(Chop.atHits(doc, sensitivity)[0] < 200);
  // Silence before the first one is left out.
  const late = { sr: RATE, chs: doc.chs.map((ch) => Float32Array.from([...new Float32Array(RATE), ...ch.subarray(0, 20000)])) };
  assert.ok(Math.abs(Chop.atHits(late, 0.5)[0] - RATE) < 0.005 * RATE, String(Chop.atHits(late, 0.5)[0]));
  assert.ok(Chop.hits(doc) === Chop.hits(doc), 'they are found once');
  // From a line and up to another there are the hits between them, and the line itself.
  const all = Chop.atHits(doc, 0.9), some = Chop.atHits(doc, 0.9, all[6], all[2] + 50);
  assert.deepEqual(some, [all[2] + 50, ...all.slice(3, 6)].filter((cut) => cut <= all[6] - 882));
  assert.deepEqual(Chop.atHits(doc, 0.9, 5000, 4990), [5000 - 882]);
});

test('what has no hits is one slice, whatever it is', () => {
  const tone = (n) => Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(i / 20));
  for (const ch of [new Float32Array(0), new Float32Array(1), new Float32Array(50000), Float32Array.from({ length: 5000 }, () => NaN), Float32Array.from({ length: 5000 }, () => Infinity)]) assert.deepEqual(Chop.atHits({ sr: RATE, chs: [ch] }, 1), [0], String(ch.length));
  assert.equal(Chop.atHits({ sr: RATE, chs: [tone(60000)] }, 0.8).length, 1);
  const began = performance.now();
  const r = new Random(3), long = Float32Array.from({ length: RATE * 120 }, (_, i) => (r.next() - 0.5) * Math.exp(-(i % 20000) / 3000));
  assert.ok(Chop.atHits({ sr: RATE, chs: [long, long] }, 1).length === MOST.pads && performance.now() - began < 3000);
});

test('equal parts, and cuts that are moved, added and removed, always leave every slice some length', () => {
  const doc = { sr: RATE, chs: [new Float32Array(100000)] }, gap = 882;
  assert.deepEqual(Chop.inParts(4, 0, 100000), [0, 25000, 50000, 75000]);
  assert.deepEqual(Chop.inParts(3, 1000, 4000), [1000, 2000, 3000]);
  assert.deepEqual([Chop.mostParts(0, 100000, RATE), Chop.mostParts(0, 2000, RATE), Chop.mostParts(0, 10, RATE)], [64, 2, 1]);
  const part = { cuts: [0, 30000, 60000], end: 90000 };
  assert.deepEqual([Chop.move(part, 1, 40000.4, doc).cuts, Chop.move(part, 1, 99999, doc).cuts, Chop.move(part, 1, -5, doc).cuts], [[0, 40000, 60000], [0, 60000 - gap, 60000], [0, gap, 60000]]);
  assert.deepEqual([Chop.move(part, 0, 5000, doc).cuts, Chop.move(part, 0, -9, doc).cuts[0], Chop.move(part, 2, 1e9, doc).cuts[2]], [[5000, 30000, 60000], 0, 90000 - gap]);
  assert.deepEqual(Chop.move(part, 3, 1e9, doc), { cuts: part.cuts, end: 100000 });
  assert.deepEqual(Chop.add(part, 45000, doc), { cuts: [0, 30000, 45000, 60000], end: 90000, at: 2 });
  assert.deepEqual(Chop.add({ cuts: [5000], end: 90000 }, 1000, doc), { cuts: [1000, 5000], end: 90000, at: 0 });
  for (const to of [30000, 30500, 29500, 89900, 95000, -10]) assert.equal(Chop.add(part, to, doc), null, String(to));
  assert.equal(Chop.add({ cuts: Chop.inParts(64, 0, 100000), end: 100000 }, 780, doc), null);
  assert.deepEqual([Chop.remove(part, 1).cuts, Chop.remove(part, 0).cuts, Chop.remove({ cuts: [7], end: 90 }, 0).cuts], [[0, 60000], [30000, 60000], [7]]);
  assert.deepEqual(Chop.slices(part), [{ start: 0, end: 30000 }, { start: 30000, end: 60000 }, { start: 60000, end: 90000 }]);
  assert.deepEqual([0, 29999, 30000, 89999, 90000].map((at) => Chop.sliceAt(part, at)), [0, 0, 1, 2, -1]);
  assert.equal(Chop.sliceAt({ cuts: [100], end: 200 }, 50), -1);
});

test('how many bars it is, and the tempo it was played in', () => {
  const part = (seconds) => ({ cuts: [0], end: seconds * RATE });
  assert.ok(Math.abs(Chop.tempoOf(part((8 * 60) / 165), 2, 4, RATE) - 165) < 1e-6);
  for (const [tempo, bars] of [[165, 2], [140, 1], [100, 4], [172, 8], [90, 2]]) assert.equal(Chop.barsOf(part((bars * 4 * 60) / tempo), 4, RATE), bars, tempo + ' and ' + bars);
  assert.equal(Chop.barsOf(part((3 * 60) / 120), 3, RATE), 1);
  assert.ok(Chop.barsOf(part(0.01), 4, RATE) === 0.25 && Chop.barsOf(part(600), 4, RATE) === 16);
});

test('the help\'s example of a length that is guessed wrong: four bars at 180 BPM', () => {
  const { doc } = beat(JUNGLE.map(([name, places, strength]) => [name, places.flatMap((place) => [place, place + 32]), strength]), { tempo: 180, bars: 4 }), part = { cuts: Chop.atHits(doc, 0.55), end: doc.chs[0].length };
  const bars = Chop.barsOf(part, 4, RATE), tempo = (n) => Math.round(Chop.tempoOf(part, n, 4, RATE));
  assert.deepEqual([bars, tempo(2), tempo(4)], [2, 90, 180]);
});

test('the first line and End go past the others, which are left out then', () => {
  const doc = { sr: RATE, chs: [new Float32Array(100000)] }, part = { cuts: [0, 30000, 60000], end: 90000 }, gap = 882;
  assert.deepEqual(Chop.move(part, 0, 40000, doc), { cuts: [40000, 60000], end: 90000 });
  assert.deepEqual(Chop.move(part, 0, 99999, doc), { cuts: [90000 - gap], end: 90000 });
  assert.deepEqual(Chop.move(part, 0, 29900, doc), { cuts: [29900, 60000], end: 90000 }, 'a slice that would be too short goes');
  assert.deepEqual(Chop.move(part, 3, 45000, doc), { cuts: [0, 30000], end: 45000 });
  assert.deepEqual(Chop.move(part, 3, -5, doc), { cuts: [0], end: gap });
  // One between them stops at those beside it.
  assert.deepEqual(Chop.move(part, 1, 99999, doc).cuts, [0, 60000 - gap, 60000]);
});

test('with more hits than there can be slices it says so', () => {
  const r = new Random(3), clicks = (count) => ({ sr: RATE, chs: [Float32Array.from({ length: count * 9000 }, (_, i) => (r.next() - 0.5) * Math.exp(-(i % 9000) / 500))] });
  for (const count of [63, 64]) assert.deepEqual([Chop.atHits(clicks(count), 1).length, Chop.isMore(clicks(count), 1)], [count, false], String(count));
  const doc = clicks(65), all = doc.chs[0].length;
  assert.deepEqual([Chop.atHits(doc, 1).length, Chop.isMore(doc, 1), Chop.isMore(doc, 1, all - 9500), Chop.isMore(doc, 1, all, 9500)], [64, true, false, false]);
  // Where the last one ends when it is first cut: where the next hit begins.
  assert.ok(Math.abs(Chop.endFor(doc, 1) - 64 * 9000) < 400 && Chop.endFor(clicks(64), 1) === 64 * 9000, String(Chop.endFor(doc, 1)));
});

test('each slice starts where it was, also when the song has swing', () => {
  const part = { cuts: [1000, 2000, 3500, 4000], end: 5000 };
  assert.deepEqual(Chop.ticksOf(part, 1, { beatsPerBar: 4, swing: 0 }), [0, 960, 2400, 2880, 3840]);
  for (const swing of [0.3, 1]) {
    const cuts = Array.from({ length: 64 }, (_, i) => 100 * i), ticks = Chop.ticksOf({ cuts, end: 6400 }, 1, { beatsPerBar: 4, swing });
    ticks.forEach((tick, i) => assert.ok(Math.abs(swung(tick, swing) - i * 60) <= 1.5, swing + ': ' + i));
    for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i] > ticks[i - 1]);
  }
});

test('each time the beat is repeated it starts where it was, also when it is not a whole number of eighths', () => {
  const doc = { sr: RATE, chs: [new Float32Array(72000)] }, part = { cuts: [0, 12000, 24000, 48000, 60000], end: 72000 };
  for (const [beats, bars, swing] of [[3, 0.25, 0.6], [5, 0.25, 1], [7, 0.75, 0.4], [4, 0.5, 0.5], [3, 0.3, 0.5]]) {
    const made = Song.addTrack(Song.blank(1), 'drums'), song = { ...Song.changePattern(made.song, 2, () => ({ bars: 2 })), beatsPerBar: beats, swing };
    const out = Chop.writeBeat(song, made.id, 2, part, bars, { id: 7, doc }), whole = bars * beats * 960, hits = Song.notesOf(out.song, 2, made.id);
    assert.equal(hits.length, 5 * out.times);
    hits.forEach(({ start }, i) => {
      const at = (Math.floor(i / 5) + part.cuts[i % 5] / 72000) * whole;
      assert.ok(Math.abs(swung(start, swing) - at) <= 2, [beats, bars, swing, i] + ': ' + swung(start, swing) + ' and not ' + at);
    });
    assert.ok(hits.every(({ start, length }, i) => i + 1 === hits.length || start + length === hits[i + 1].start), 'each lasts until the next');
  }
});

// A song with a kit, and a sound that is a recorded beat.
function kitSong(tempo = 165) {
  const { doc } = beat(JUNGLE, { tempo }), made = Song.addTrack(Song.blank(1), 'drums');
  return { song: { ...Song.changePattern(made.song, 2, () => ({ bars: 2 })), tempo }, kit: made.id, sound: { id: 7, doc }, part: { cuts: Chop.atHits(doc, 0.9), end: doc.chs[0].length } };
}

test('the beat it writes sounds as the recording at its own tempo, and each slice stops the one before', () => {
  for (const swing of [0, 0.5]) {
    const { song, kit, sound, part } = kitSong(), given = { ...song, swing };
    const out = Chop.writeBeat(given, kit, 2, part, 2, sound), pads = Song.padsOf(Song.trackOf(out.song, kit)), mine = pads.slice(10);
    assert.deepEqual([out.times, mine.map(({ id }) => id), new Set(mine.map(({ choke }) => choke)).size], [1, out.ids, 1]);
    assert.deepEqual(saved(out.song), out.song);
    assert.deepEqual(Parts.soundsOf(Song.trackOf(out.song, kit)), [7]);
    const plain = { ...Song.changeTrack(out.song, kit, (track) => ({ mix: { ...track.mix, volume: 6.0206 } })), master: { ...out.song.master, limiter: { ...out.song.master.limiter, on: false } } };
    const { left } = render(plain, { order: [2], sounds: [{ id: 7, ...sound.doc }] }), [was] = sound.doc.chs, n = Math.min(left.length, was.length);
    // A slice starts on the nearest tick, 17 samples apart, so every sample may be another. As loud as it was in each
    // hundredth of a second, it is the same beat.
    const size = 441, floor = peak(was) / 1000;
    let most = 0, sum = 0, count = 0;
    for (let i = 0; i + size <= n; i += size) {
      const a = rms(left, i, i + size), b = rms(was, i, i + size);
      if (b < floor) continue;
      const off = Math.abs(dB((a + floor / 10) / (b + floor / 10)));
      most = Math.max(most, off);
      sum += off;
      count++;
    }
    assert.ok(sum / count < 0.5 && most < 6, 'with swing ' + swing + ': ' + (sum / count).toFixed(2) + ' dB, and at most ' + most.toFixed(1));
    assert.ok(Math.abs(dB(rms(left.subarray(0, n)) / rms(was))) < 0.3, String(dB(rms(left.subarray(0, n)) / rms(was))));
  }
});

test('the drums are last in the kit, numbered and in a free group, and play their part of it', () => {
  const { song, kit, sound } = kitSong(), length = sound.doc.chs[0].length, part = { cuts: [500, 20000], end: length };
  const first = Chop.makePads(song, kit, part, sound), pads = () => Song.padsOf(Song.trackOf(first.song, kit));
  assert.deepEqual(pads().slice(10).map(({ name, source, choke, clip, envelope }) => [name, source, choke, clip.start, clip.end, Math.round(envelope.hold * RATE)]),
    [['Slice 1', 'sound', 2, 500, 20000, 19500], ['Slice 2', 'sound', 2, 20000, 0, length - 20000]]);
  const again = Chop.makePads(first.song, kit, { cuts: [0], end: 30000 }, sound), last = Song.padsOf(Song.trackOf(again.song, kit)).at(-1);
  assert.deepEqual([last.name, last.choke, last.clip.end], ['Slice 3', 3, 30000]);
  assert.deepEqual(saved(again.song), again.song);
  assert.deepEqual(Song.notesOf(first.song, 2, kit), []);
  // With no room nothing is changed.
  assert.throws(() => Chop.makePads(song, kit, { cuts: Chop.inParts(60, 0, length), end: length }, sound), /64 drums, and there is room for 54 more in this one\. Remove some lines/);
});

test('the beat is repeated as long as there is room, and a short pattern becomes longer', () => {
  const { song, kit, sound } = kitSong(), length = sound.doc.chs[0].length, part = { cuts: Chop.inParts(4, 0, length), end: length };
  const write = (bars, had) => {
    const given = Song.changePattern(song, 2, () => ({ bars: had })), out = Chop.writeBeat(Song.setNotes(given, 2, kit, [{ start: 0, length: 100, key: 3, strength: 1 }]), kit, 2, part, bars, sound);
    assert.deepEqual(saved(out.song), out.song);
    const notes = Song.notesOf(out.song, 2, kit);
    assert.equal(notes[0].key, 3, 'what was there stays');
    return [out.times, Song.patternOf(out.song, 2).bars, notes.slice(1).map(({ start }) => start / 960)];
  };
  assert.deepEqual(write(1, 2), [2, 2, [0, 1, 2, 3, 4, 5, 6, 7]]);
  assert.deepEqual(write(2, 3), [1, 3, [0, 2, 4, 6]]);
  assert.deepEqual(write(4, 1), [1, 4, [0, 4, 8, 12]]);
  assert.deepEqual(write(0.5, 1), [2, 1, [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]]);
  assert.deepEqual(write(1.5, 1).slice(0, 2), [1, 2]);
});

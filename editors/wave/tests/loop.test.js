'use strict';
// Intro and loop (Kajiba's docs/wave-loop.md): a sound's own loop points through edits, the smpl chunk a WAV gets for Godot and
// Redot, the place a song goes round from, and what Play song plays with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Points = require('../src/points.js');
const WAV = require('../src/wav.js');
const Song = require('../src/song.js');
const Transport = require('../src/transport.js');
const { PPQ } = require('../src/engine/score.js');

// ---------- a sound's loop points through edits ----------

// What an edit does to a sound whose every sample is told apart by its number: [{ from, to, length }] or reversed, as Edit's tools
// give them (points.js). What is put in is new (-1).
function edited(samples, changes) {
  let out = samples.slice();
  for (const change of changes) {
    const { from, to } = change, part = out.slice(from, to);
    const now = change.reversed ? part.reverse() : Array(change.length).fill(-1);
    out = [...out.slice(0, from), ...now, ...out.slice(to)];
  }
  return out;
}

test('a loop that is kept still starts on the same sample and ends on the same one, whatever the edit', () => {
  const size = 40, samples = Array.from({ length: size }, (_, i) => i);
  let kept = 0, lost = 0;
  for (let start = 0; start < size; start += 3) {
    for (let from = 0; from <= size; from++) {
      for (let to = from; to <= Math.min(size, from + 12); to++) {
        for (const changes of [Points.removed(from, to), Points.stretched(from, to, to - from + 3), Points.stretched(from, to, Math.max(1, to - from - 2)), Points.added(from, 5), Points.reversed(from, to)]) {
          if (!changes.length) continue;
          const after = edited(samples, changes), out = Points.loopAfter({ start }, changes, size, after.length);
          if (out.lost) { lost++; continue; }
          kept++;
          assert.equal(after[out.loop.start], start, JSON.stringify(changes));
          assert.equal(after[after.length - 1], size - 1, JSON.stringify(changes));
        }
      }
    }
  }
  assert.ok(kept > 500 && lost > 500, kept + ' kept, ' + lost + ' lost');
});

test('which edits keep the loop: before it moves it, inside it leaves it, at its seam it is lost', () => {
  const loop = { start: 100 }, size = 1000, after = (changes) => Points.loopAfter(loop, changes, size, edited(Array(size).fill(0), changes).length);
  assert.deepEqual(Points.loopAfter(null, Points.removed(0, 10), size, 990), { loop: null, lost: false });
  // An edit that says nothing of its length: one that stays as long keeps them (Gain, Mono), a tail past the end does not.
  assert.deepEqual(Points.loopAfter(loop, [], size, size), { loop, lost: false });
  assert.deepEqual(Points.loopAfter(loop, [], size, size + 4410), { loop: null, lost: true });
  assert.deepEqual(Points.loopAfter(loop, Points.added(500, 10), size, size + 20), { loop: null, lost: true });
  assert.deepEqual(after(Points.removed(10, 30)), { loop: { start: 80 }, lost: false });
  assert.deepEqual(after(Points.removed(10, 100)), { loop: { start: 10 }, lost: false }, 'all of the intro after 10');
  assert.deepEqual(after(Points.added(100, 50)), { loop: { start: 150 }, lost: false }, 'put in at the start is in the intro');
  assert.deepEqual(after(Points.stretched(0, 100, 200)), { loop: { start: 200 }, lost: false });
  assert.deepEqual(after(Points.reversed(0, 100)), { loop: { start: 100 }, lost: false });
  assert.deepEqual(after(Points.removed(400, 500)), { loop: { start: 100 }, lost: false }, 'inside it');
  assert.deepEqual(after(Points.reversed(101, 999)), { loop: { start: 100 }, lost: false });
  for (const changes of [Points.removed(90, 110), Points.removed(100, 101), Points.removed(990, 1000), Points.added(1000, 10), Points.stretched(500, 1000, 400),
    Points.reversed(50, 150), Points.reversed(500, 1000), Points.kept(200, 1000, 0, 1000), Points.kept(0, 999, 0, 1000)]) {
    assert.deepEqual(after(changes), { loop: null, lost: true }, JSON.stringify(changes));
  }
  // Keep selection of all of the loop and some of the intro: the intro is shorter.
  assert.deepEqual(after(Points.kept(60, 1000, 0, 1000)), { loop: { start: 40 }, lost: false });
  // A change after another is in the sound the one before made: its end has moved with what was put in or taken out.
  assert.deepEqual(after([...Points.added(0, 10), ...Points.stretched(999, 1000, 2)]), { loop: { start: 110 }, lost: false }, 'now inside it');
  assert.deepEqual(after([...Points.removed(0, 10), ...Points.stretched(989, 990, 2)]), { loop: null, lost: true }, 'now its last sample');
});

// ---------- the smpl chunk ----------

const chunksOf = (buf) => {
  const v = new DataView(buf), out = {};
  for (let off = 12; off + 8 <= buf.byteLength;) {
    const id = String.fromCharCode(...new Uint8Array(buf, off, 4)), size = v.getUint32(off + 4, true);
    out[id] = { at: off + 8, size };
    off += 8 + size + (size & 1);
  }
  return out;
};

test('without loop points a WAV is as it was: fmt and data, nothing more', () => {
  const chs = [Float32Array.from([0, 0.5, -0.5]), Float32Array.from([0.25, 0, 1])];
  const buf = WAV.encodeWav(chs, 44100);
  assert.equal(buf.byteLength, 44 + 3 * 2 * 2);
  assert.deepEqual(Object.keys(chunksOf(buf)), ['fmt ', 'data']);
  assert.equal(new DataView(buf).getUint32(4, true), buf.byteLength - 8);
});

test('with loop points the WAV gets a smpl chunk as Godot and Redot read it, and the loop\'s first sample once more at the end', async () => {
  const n = 10, start = 3, chs = [0, 1].map((c) => Float32Array.from({ length: n }, (_, i) => (i + 1 + c * 100) / 1000));
  const buf = WAV.encodeWav(chs, 48000, { start }), v = new DataView(buf), chunks = chunksOf(buf);
  assert.deepEqual(Object.keys(chunks), ['fmt ', 'data', 'smpl']);
  assert.equal(v.getUint32(4, true), buf.byteLength - 8);
  assert.equal(chunks.data.size, (n + 1) * 2 * 2);
  const sample = (i, c) => v.getInt16(chunks.data.at + (i * 2 + c) * 2, true);
  for (const c of [0, 1]) assert.equal(sample(n, c), sample(start, c), 'the last is the loop\'s first, in channel ' + c);
  const at = chunks.smpl.at, word = (off) => v.getUint32(at + off, true);
  assert.equal(chunks.smpl.size, 60);
  assert.deepEqual([word(8), word(12), word(28)], [Math.round(1e9 / 48000), 60, 1], 'its period, its key and one loop');
  assert.deepEqual([word(36), word(40), word(44), word(48), word(52), word(56)], [0, 0, start, n, 0, 0], 'forward, from the start to the sample it ends on');
  // Wave opens it as before: the chunks after its sound are not read.
  const bytes = new Uint8Array(buf), layout = await WAV.layoutOf(async (from, length) => bytes.subarray(from, from + length));
  assert.deepEqual([layout.channels, layout.rate, layout.dataLength], [2, 48000, (n + 1) * 4]);
});

test('played as Redot plays it, the file is the sound and then its loop over and over, with no sample left out or twice', () => {
  // Redot 26.3 (measured, docs/wave-loop.md): it plays to the sample the loop ends on, and then goes on from the one after its start.
  for (const [n, start] of [[10, 3], [10, 0], [10, 9], [1, 0]]) {
    const chs = [Float32Array.from({ length: n }, (_, i) => (i + 1) / 100)];
    const buf = WAV.encodeWav(chs, 44100, { start }), v = new DataView(buf), { data, smpl } = chunksOf(buf);
    const file = Array.from({ length: data.size / 2 }, (_, i) => v.getInt16(data.at + i * 2, true));
    const begin = v.getUint32(smpl.at + 44, true), end = v.getUint32(smpl.at + 48, true);
    const played = [];
    for (let i = 0; played.length < 4 * n; i = i === end ? begin + 1 : i + 1) played.push(file[i]);
    const meant = [];
    for (let i = 0; meant.length < 4 * n; i = i === n - 1 ? start : i + 1) meant.push(WAV.floatToInt16(chs[0])[i]);
    assert.deepEqual(played, meant, n + ' samples from ' + start);
  }
});

// ---------- the place a song goes round from ----------

const songOf = (order) => {
  let s = Song.blank(1);
  s = Song.addPattern(s, 2).song;
  s = Song.addPattern(s, 2).song;
  const ids = s.patterns.map((p) => p.id);
  return { s: Song.setOrder(s, order.map((i) => ids[i])), ids };
};

test('a song goes round from nowhere until it is told a place, and only then is its file one an older Wave does not open', () => {
  const { s } = songOf([0, 1, 1]);
  assert.equal(Song.blank(1).loopFrom, null);
  assert.equal(Song.fileOf(s).version, 1);
  const looped = Song.setLoopFrom(s, 1);
  assert.equal(looped.loopFrom, 1);
  assert.equal(Song.fileOf(looped).version, 3, 'what a newer version brings (layers) is not here');
  assert.equal(Song.setLoopFrom(looped, null).loopFrom, null);
  for (const wrong of [-1, 3, 1.5, '1', undefined]) assert.throws(() => Song.setLoopFrom(s, wrong), /no place/);
  assert.equal(Song.changes(s, looped).shape, true, 'what plays goes round another way');
});

test('the place goes with its place when the order changes, and goes when it does', () => {
  const { s, ids } = songOf([0, 1, 2, 1]), looped = Song.setLoopFrom(s, 2), places = looped.order.map((_, i) => i);
  const moved = Song.moved(places, 2, 0);
  assert.equal(Song.setOrder(looped, moved.map((i) => looped.order[i]), moved).loopFrom, 0, 'moved to the start');
  const before = Song.moved(places, 0, 3);
  assert.equal(Song.setOrder(looped, before.map((i) => looped.order[i]), before).loopFrom, 1, 'one before it moved after it');
  const without = places.filter((i) => i !== 2);
  assert.equal(Song.setOrder(looped, without.map((i) => looped.order[i]), without).loopFrom, null, 'its place was taken away');
  const earlier = places.filter((i) => i !== 0);
  assert.equal(Song.setOrder(looped, earlier.map((i) => looped.order[i]), earlier).loopFrom, 1);
  assert.equal(Song.setOrder(looped, [...looped.order, ids[0]], [...places, -1]).loopFrom, 2, 'one added at the end');
  assert.equal(Song.setOrder(looped, looped.order.slice()).loopFrom, null, 'a whole new order');
  // A pattern taken away from the song takes its places with it.
  assert.equal(Song.removePattern(looped, ids[0]).loopFrom, 1);
  assert.equal(Song.removePattern(looped, ids[2]).loopFrom, null);
  assert.equal(Song.removePattern(Song.setLoopFrom(s, 3), ids[2]).loopFrom, 2);
  // A change that takes it away says so; one that moves it, or a song that had none, says nothing.
  const straight = 'The song plays straight through again';
  assert.deepEqual([Song.loopTaken(looped, Song.removePattern(looped, ids[2])), Song.loopTaken(looped, Song.setLoopFrom(looped, null))], [straight, straight]);
  assert.deepEqual([Song.loopTaken(looped, Song.removePattern(looped, ids[0])), Song.loopTaken(s, Song.removePattern(s, ids[2])), Song.loopTaken(looped, looped)], ['', '', '']);
});

test('song.json keeps the place, and one that is not a place in the order is read as none', () => {
  const { s, ids } = songOf([0, 1, 2]), looped = Song.setLoopFrom(s, 2);
  const back = (song) => Song.read(JSON.parse(JSON.stringify(Song.fileOf(song))));
  assert.equal(back(looped).loopFrom, 2);
  assert.equal(back(s).loopFrom, null);
  for (const wrong of [3, -1, 1.5, '2', null, true]) assert.equal(back({ ...looped, loopFrom: wrong }).loopFrom, null, String(wrong));
  // A place of a pattern that is not in the file is left out of the order, and the place goes on with the one it was.
  const file = JSON.parse(JSON.stringify(Song.fileOf(looped)));
  file.order = [ids[0], 9999, ids[1], ids[2]];
  file.loopFrom = 3;
  assert.deepEqual([Song.read(file).order, Song.read(file).loopFrom], [[ids[0], ids[1], ids[2]], 2]);
  file.loopFrom = 1;
  assert.equal(Song.read(file).loopFrom, null);
  // An older Wave's song (version 1 or 2) has none.
  assert.equal(Song.read({ ...JSON.parse(JSON.stringify(Song.fileOf(s))), version: 2 }).loopFrom, null);
});

// ---------- Play song ----------

test('Play song plays the intro once and then goes round from the place, as the game does; Loop pattern is as it was', () => {
  const { s, ids } = songOf([0, 1, 2]), bar = 4 * PPQ, looped = Song.setLoopFrom(s, 1);
  const at = (place, tick = 0) => ({ pattern: looped.order[place], place, tick });
  assert.deepEqual(Transport.planOf(s, at(0), false).loop, null);
  assert.deepEqual(Transport.planOf(looped, at(0), false).loop, [4 * bar, 12 * bar]);
  assert.equal(Transport.planOf(looped, at(2, 96), false).from, 8 * bar + 96, 'from a place inside it');
  assert.deepEqual(Transport.planOf(looped, at(2), true).loop, [0, 4 * bar], 'Loop pattern');
  assert.equal(Transport.planOf({ ...looped, order: [], loopFrom: null }, { pattern: ids[0], place: null, tick: 0 }, false).loop, null);
  // What is heard after the end of the song is the place it goes round from, and the intro is never heard again.
  const plan = Transport.planOf(looped, at(0), false), perTick = 10;
  const heard = (tick) => Transport.heardTick(0, { tick: 12 * bar, frame: 12 * bar * perTick, round: true }, tick * perTick, perTick, plan.loop);
  assert.equal(heard(12 * bar + 5), 4 * bar + 5);
  assert.equal(Transport.placeOf(looped.order, () => 4 * bar, heard(12 * bar + 5)).place, 1);
});

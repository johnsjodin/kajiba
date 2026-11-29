'use strict';
// What Render makes of a song (rendering.js), also as the engine renders it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Rendering = require('../src/rendering.js');
const Song = require('../src/song.js');
const Effects = require('../src/effects.js');
const { render } = require('../src/engine/render.js');
const { rms } = require('./engine/listen.js');
const { recordedSong, bigSong, withCurves } = require('./engine/songs.js');

// Three tracks: two synths that send to both returns, and a kit, with something on Master.
function threeTracks() {
  let song = Song.addTrack(Song.addTrack(Song.blank(3), 'synth').song, 'drums').song;
  const [one, two, kit] = song.tracks.map(({ id }) => id), note = (start, key, more = {}) => ({ start, length: 700, key, strength: 0.8, ...more });
  song = Song.changePattern(song, 2, () => ({ bars: 1 }));
  song = Song.setNotes(song, 2, one, [note(0, 60), note(1920, 64)]);
  song = Song.setNotes(song, 2, two, [note(960, 48)]);
  song = Song.setNotes(song, 2, kit, [note(0, 0), note(1920, 1)]);
  for (const id of [one, two]) song = Song.changeTrack(song, id, () => ({ sends: { reverb: 0.5, delay: 0.3 } }));
  song = Effects.add(Effects.add(song, one, 'drive').song, 'master', 'compressor').song;
  return { ...song, master: { ...song.master, mix: { ...song.master.mix, volume: -3 } } };
}

test('one mix is the song as it is, and the tracks on their own are those that are heard', () => {
  const song = threeTracks(), [one, two, kit] = song.tracks;
  assert.deepEqual(Rendering.jobsOf(song, 'Tune', {}), [{ name: 'Tune', song, order: [2] }]);
  assert.equal(Rendering.jobsOf(song, 'Tune', {})[0].song, song);
  const names = (s) => Rendering.jobsOf(s, 'Tune', { each: true, pattern: 2 }).map(({ name }) => name);
  assert.deepEqual(names(song), ['Tune - Synth', 'Tune - Synth 2', 'Tune - Drums']);
  const mixed = (id, mix) => Song.changeTrack(song, id, (track) => ({ mix: { ...track.mix, ...mix } }));
  assert.deepEqual([names(mixed(two.id, { mute: true })), names(mixed(kit.id, { solo: true })), names(mixed(kit.id, { solo: true, mute: true }))], [['Tune - Synth', 'Tune - Drums'], ['Tune - Drums'], []]);
  // The others are not even played, which takes most of the time.
  for (const job of Rendering.jobsOf(mixed(two.id, { solo: true }), '', { each: true })) assert.deepEqual(job.song.tracks.map(({ id, mix }) => [id, mix.mute, mix.solo]), [[two.id, false, false]]);
  assert.deepEqual([Rendering.lengthOf(song, null), Rendering.lengthOf({ ...song, order: [2, 2] }, null), Rendering.lengthOf(song, 2), Rendering.lengthOf({ ...song, order: [] }, null)], [88200, 176400, 88200, 0]);
  assert.deepEqual([Rendering.bytesOf(song, {}), Rendering.bytesOf(song, { each: true, pattern: 2 })], [88200 * 8, 3 * 88200 * 8]);
});

test('the tracks on their own are together what the mix is without Master, when nothing on the returns works on all of it', () => {
  const song = threeTracks(), plain = { ...song, master: Rendering.alone(song, 1).master };
  for (const end of ['ring', 'loop']) {
    const all = render(plain, { end }), parts = Rendering.together(Rendering.jobsOf(song, '', { each: true }).map((job) => render(job.song, { order: job.order, end })));
    assert.equal(new Set(parts.map(({ left }) => left.length)).size, 1);
    for (const side of ['left', 'right']) {
      let most = 0;
      for (let i = 0; i < Math.min(all[side].length, parts[0][side].length); i++) most = Math.max(most, Math.abs(parts.reduce((sum, part) => sum + part[side][i], 0) - all[side][i]));
      assert.ok(most < 1e-4, end + ': ' + most);
    }
    for (const { left } of parts) assert.ok(rms(left) > 0.001);
  }
});

test('a track on its own is the same to the last bit as with the others there and muted, whatever it is and wherever it is', () => {
  const { song: recorded, sounds } = recordedSong(), [sampler, kit] = recorded.tracks;
  const synths = bigSong().tracks.slice(0, 2).map((track, i) => ({ ...track, id: 50 + i, instrument: { ...track.instrument, lfo: { depth: 0.5, shape: 'random', moves: ['pitch', 'cutoff'] }, synth: { ...track.instrument.synth, noise: 0.3 } } }));
  const all = { ...recorded, tracks: [synths[0], sampler, kit, synths[1]] };
  const song = withCurves({ ...all, patterns: recorded.patterns.map((p) => ({ ...p, notes: { ...p.notes, 50: p.notes[1], 51: p.notes[1] } })) }).song;
  const order = [song.patterns[0].id];
  for (const { id } of song.tracks) {
    const alone = Rendering.alone(song, id);
    const muted = { ...alone, tracks: song.tracks.map((track) => ({ ...track, mix: { ...track.mix, mute: track.id !== id, solo: false } })) };
    const [a, b] = [alone, muted].map((s) => render(s, { order, sounds }));
    assert.ok(rms(a.left) > 1e-4, String(id));
    assert.deepEqual([a.left.length, a.left.findIndex((x, i) => x !== b.left[i]), a.right.findIndex((x, i) => x !== b.right[i])], [b.left.length, -1, -1], String(id));
  }
});

test('how much room they take is known after each one, with what rings out', () => {
  const of = (length) => ({ left: new Float32Array(length), right: new Float32Array(length) });
  assert.deepEqual([Rendering.bytesWhen([of(10)], 3), Rendering.bytesWhen([of(10), of(40)], 3), Rendering.bytesWhen([], 3)], [240, 960, 0]);
});

test('what goes over full level is told', () => {
  const of = (...left) => ({ left: Float32Array.from(left), right: new Float32Array(1) });
  assert.equal(Rendering.overText(['a', 'b'], [of(1), of(-0.5)]), '');
  assert.equal(Rendering.overText(['a', 'b'], [of(-1.1), of(0.5)]), 'a is above full level, which a file cuts off. Normalize it in Edit before you export it');
  assert.equal(Rendering.overText(['a', 'b'], [of(2), of(NaN)]), 'a, b are above full level, which a file cuts off. Normalize them in Edit before you export them');
});

test('sounds become as long as the longest one, which is not copied', () => {
  const of = (...left) => ({ left: Float32Array.from(left), right: Float32Array.from(left) }), long = of(1, 2, 3);
  const out = Rendering.together([of(4), long]);
  assert.deepEqual([[...out[0].left], [...out[0].right], out[1].left === long.left], [[4, 0, 0], [4, 0, 0], true]);
  assert.deepEqual(Rendering.together([]), []);
});

test('what is said says what is not heard, and what makes the tracks another thing together', () => {
  const song = threeTracks(), muted = Song.changeTrack(song, 1, (track) => ({ mix: { ...track.mix, mute: true } }));
  assert.equal(Rendering.noteOf(song, {}), 'All tracks are heard.');
  assert.equal(Rendering.noteOf(muted, { each: true }, 'Drums (Snare)'), 'Not heard (mute and solo): Synth. No sound: Drums (Snare).');
  const made = Effects.add(Effects.add(song, 'reverb', 'drive').song, 'delay', 'compressor');
  assert.equal(Rendering.noteOf(made.song, { each: true }), 'All tracks are heard. Together they do not sound exactly like the mix, because of Drive on Reverb, Compressor on Delay.');
  assert.equal(Rendering.noteOf(made.song, {}), 'All tracks are heard.');
  assert.deepEqual(Rendering.shared(Effects.setOn(made.song, 'delay', made.id, false)), ['Drive on Reverb']);
});

'use strict';
// What Render makes of a song (rendering.js), also as the engine renders it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Rendering = require('../src/rendering.js');
const Song = require('../src/song.js');
const Effects = require('../src/effects.js');
const { render } = require('../src/engine/render.js');
const { rms, peak, dB } = require('./engine/listen.js');
const Automation = require('../src/automation.js');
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

test('what is out of date is told before it is rendered', () => {
  const song = Song.setNotes(Song.blank(1), 2, 1, [{ start: 0, length: 100, key: 60, strength: 1 }]);
  assert.equal(Rendering.noteOf(song, {}).short, 'All tracks are heard.');
  assert.deepEqual(Rendering.noteOf(song, {}, [], ['Riff']), { short: 'Out of date: Riff.', whole: 'These are out of date, and Update in Compose makes them again: Riff.' });
});

test('one mix is the song as it is, and the tracks on their own are those that are heard', () => {
  const song = threeTracks(), [one, two, kit] = song.tracks;
  assert.deepEqual(Rendering.jobsOf(song, 'Tune', {}), [{ name: 'Tune', song, order: [2], loopFrom: 0 }]);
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

// docs/wave-loop.md: Render with Loop goes round from the place the song goes round from, and a pattern from its start.
test('a rendered loop goes round from where the place the song goes round from starts, and keeps where that is', () => {
  const song = Song.setLoopFrom({ ...threeTracks(), order: [2, 2, 2] }, 2), bar = 4 * 960;
  assert.deepEqual(Rendering.jobsOf(song, '', {}).map(({ loopFrom }) => loopFrom), [2 * bar]);
  assert.deepEqual(Rendering.jobsOf(song, '', { each: true }).map(({ loopFrom }) => loopFrom), [2 * bar, 2 * bar, 2 * bar]);
  assert.deepEqual(Rendering.jobsOf(song, '', { pattern: 2 }).map(({ loopFrom }) => loopFrom), [0]);
  assert.deepEqual(Rendering.jobsOf(Song.setLoopFrom(song, null), '', {}).map(({ loopFrom }) => loopFrom), [0]);
  const parts = Rendering.together(Rendering.jobsOf(song, '', { each: true }).map((job) => render(job.song, { order: job.order, end: 'loop', loopFrom: job.loopFrom })));
  const intro = Math.round(2 * bar * (44100 * 60) / (song.tempo * 960));
  assert.deepEqual(parts.map(({ loopStart }) => loopStart), [intro, intro, intro]);
  assert.equal(Rendering.together([{ left: new Float32Array(3), right: new Float32Array(3) }])[0].loopStart, undefined, 'one that rings out has none');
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

test('the help\'s filter: before the chorus as through a wall, then it opens, and the chorus is as without it', () => {
  // Intro, verse and chorus, with the same bright notes.
  let song = Song.changePattern(Song.blank(5), 2, () => ({ bars: 1, name: 'Intro' }));
  song = Song.setNotes(song, 2, 1, [0, 1, 2, 3].map((beat) => ({ start: beat * 960, length: 900, key: 60, strength: 0.8 })));
  const verse = Song.addPattern(song, 2, true), chorus = Song.addPattern(verse.song, verse.id, true);
  song = Song.setOrder(chorus.song, [2, verse.id, chorus.id]);
  // How much of it is above 3 kHz, in each half of each pattern.
  const bright = (s) => {
    const { left } = render(s), half = 44100;
    return [0, 1, 2, 3, 4, 5].map((n) => {
      const part = left.subarray(n * half + 2000, (n + 1) * half), high = new Float64Array(part.length);
      for (let i = 1, y = 0; i < part.length; i++) { y = 0.7 * (y + part[i] - part[i - 1]); high[i] = y; }
      return rms(high) / rms(part);
    });
  };
  const plain = bright(song), made = Effects.add(song, 1, 'filter'), id = 'effects.' + made.id + '.cutoff';
  let next = Song.changeTrack(made.song, 1, (track) => ({ effects: track.effects.map((one) => ({ ...one, settings: { ...one.settings, cutoff: 20000 } })) }));
  next = Automation.setPoints(next, 2, 1, id, [{ tick: 0, value: 500 }]);
  next = Automation.setPoints(next, verse.id, 1, id, [{ tick: 0, value: 500 }, { tick: 3840 - 240, value: 20000 }]);
  const walled = bright(next).map((x, i) => x / plain[i]);
  assert.ok(walled[0] < 0.5 && walled[1] < 0.5, 'the intro: ' + walled);
  assert.ok(walled[2] > walled[1] && walled[2] < 0.75 && walled[3] > 0.9, 'the verse opens: ' + walled);
  assert.ok(walled[4] > 0.99 && walled[5] > 0.99, 'the chorus: ' + walled);
});

test('the help\'s compressor: the hits of a beat stick out more', () => {
  const made = Song.addTrack(Song.blank(1), 'drums'), kit = made.id, pads = Song.padsOf(Song.trackOf(made.song, kit)), of = (name) => pads.findIndex((pad) => pad.name === name);
  let song = Song.changePattern(made.song, 2, () => ({ bars: 2 }));
  const hits = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((beat) => [[beat, beat % 2 ? of('Snare') : of('Kick')], [beat, of('Hat')], [beat + 0.5, of('Hat')]]);
  song = Song.setNotes(song, 2, kit, hits.map(([beat, key]) => ({ start: beat * 960, length: 100, key, strength: 0.8 })));
  const sticks = (s) => { const { left } = render({ ...s, master: { ...s.master, limiter: { ...s.master.limiter, on: false } } }, { end: 'loop' }); return dB(peak(left) / rms(left)); };
  const added = Effects.add(song, kit, 'compressor');
  const tight = Song.changeTrack(added.song, kit, (track) => ({ effects: track.effects.map((one) => ({ ...one, settings: { ...one.settings, threshold: -24, attack: 0.02, makeUp: 4 } })) }));
  assert.ok(sticks(tight) > sticks(song) + 2, sticks(song) + ' and ' + sticks(tight));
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

// Render says where the loop points it gave start (UX review 2026-12-07-2, L5): the readout in Edit says the same.
test('what Render says of its loop points', () => {
  assert.deepEqual([Rendering.loopText(null), Rendering.loopText(0), Rendering.loopText(26460), Rendering.loopText(44100 * 75.25)],
    ['', 'with loop points from the start', 'with loop points from 0:00.600', 'with loop points from 1:15.250']);
});

test('sounds become as long as the longest one, which is not copied', () => {
  const of = (...left) => ({ left: Float32Array.from(left), right: Float32Array.from(left) }), long = of(1, 2, 3);
  const out = Rendering.together([of(4), long]);
  assert.deepEqual([[...out[0].left], [...out[0].right], out[1].left === long.left], [[4, 0, 0], [4, 0, 0], true]);
  assert.deepEqual(Rendering.together([]), []);
});

test('what is said says what is not heard, and what makes the tracks another thing together', () => {
  const song = threeTracks(), muted = Song.changeTrack(song, 1, (track) => ({ mix: { ...track.mix, mute: true } }));
  const same = (text) => ({ short: text, whole: text });
  assert.deepEqual(Rendering.noteOf(song, {}), same('All tracks are heard.'));
  assert.deepEqual(Rendering.noteOf(muted, { each: true }, ['Drums (Snare)']), { short: 'Not heard (mute and solo): Synth. No sound: Drums (Snare).', whole: 'Not heard, because of mute and solo: Synth. These have no sound: Drums (Snare).' });
  // There is room for a few short names. Of the others there is only the number, but all of them are in the hover text.
  const long = 'Awan2_1-i2v-480p_' + 'x'.repeat(60) + '_end', named = Song.changeTrack(muted, 1, () => ({ name: long }));
  assert.equal(Rendering.noteOf(named, {}).short, 'Not heard (mute and solo): Awan2_1-...x_end.');
  assert.equal(Rendering.noteOf(named, {}).whole, 'Not heard, because of mute and solo: ' + long + '.');
  assert.match(Rendering.noteOf(song, {}, ['Choir of the north', 'Strings low', 'Pad warm']).short, /^No sound: 3 tracks\.$/);
  const returns = { ...song.returns, reverb: { ...song.returns.reverb, mix: { ...song.returns.reverb.mix, mute: true } } };
  assert.equal(Rendering.noteOf({ ...song, returns }, {}).short, 'Not heard (mute and solo): Reverb return.');
  // And it says when nothing would be heard.
  const all = { ...song, tracks: song.tracks.map((track) => ({ ...track, mix: { ...track.mix, mute: true } })) };
  assert.deepEqual(Rendering.noteOf(all, {}, ['Drums']), same('Nothing is heard: every track is silent because of mute and solo.'));
  assert.equal(Rendering.noteOf({ ...song, master: { ...song.master, mix: { ...song.master.mix, mute: true } } }, {}).short, 'Nothing is heard: Master is muted.');
  const empty = Song.addPattern(song, 2);
  assert.equal(Rendering.noteOf(empty.song, { pattern: empty.id }).short, 'Nothing is heard: there are no notes.');
  assert.equal(Rendering.noteOf(Song.setOrder(song, []), {}).short, 'Nothing is heard: there are no notes.');
  assert.equal(Rendering.noteOf(Song.changeTrack(Song.changeTrack(song, 1, (t) => ({ mix: { ...t.mix, solo: true } })), 1, (t) => t), { pattern: empty.id === 2 ? null : 2 }).short, 'Not heard (mute and solo): Synth 2, Drums.');
  const made = Effects.add(Effects.add(song, 'reverb', 'drive').song, 'delay', 'compressor');
  assert.deepEqual(Rendering.noteOf(made.song, { each: true }), {
    short: 'Together not exactly the mix: 2 effects on returns. All tracks are heard.', whole: 'Together they do not sound exactly like the mix, because of Drive on Reverb, Compressor on Delay. All tracks are heard.',
  });
  assert.deepEqual(Rendering.noteOf(made.song, {}), same('All tracks are heard.'));
  assert.deepEqual(Rendering.shared(Effects.setOn(made.song, 'delay', made.id, false)), ['Drive on Reverb']);
});

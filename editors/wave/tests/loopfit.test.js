'use strict';
// What swings in its own time and does not fit a loop, and Fit to loop (src/loopfit.js; Kajiba's docs/wave-loop.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Fit = require('../src/loopfit.js');
const Rendering = require('../src/rendering.js');
const { render } = require('../src/engine/render.js');
const { jump } = require('./engine/listen.js');
const { track, song } = require('./engine/songs.js');

// A song of one synth track at 120 bpm with one pattern of one bar: a turn of the loop is 2 s and 4 beats. `lfo` and `effects`
// are put on its track; `more` over the song.
function songWith({ lfo = {}, effects = [], more = {} } = {}) {
  let s = Song.blank(1);
  s = { ...s, patterns: s.patterns.map((p) => ({ ...p, bars: 1 })) };
  const [track] = s.tracks;
  const withLfo = { ...track, effects, instrument: { ...track.instrument, lfo: { ...track.instrument.lfo, shape: 'sine', depth: 0.5, moves: ['pitch'], restart: false, sync: false, ...lfo } } };
  return { ...s, tempo: 120, tracks: [withLfo], ...more };
}
const chorus = (id, rate, more = {}) => ({ id, type: 'chorus', on: true, settings: { rate, depth: 0.5, mix: 0.4, ...more } });

test('a turn of the loop is from the loop place to the end, or the whole song, or the pattern', () => {
  let s = songWith();
  s = Song.addPattern(s).song;
  s = { ...s, patterns: s.patterns.map((p, i) => ({ ...p, bars: i + 1 })) }; // one bar and two
  const [one, two] = s.patterns.map((p) => p.id);
  s = Song.setOrder(s, [one, two, two]);
  assert.deepEqual(Fit.loopOf(s), { seconds: 10, beats: 20 });
  assert.deepEqual(Fit.loopOf(Song.setLoopFrom(s, 1)), { seconds: 8, beats: 16 });
  assert.deepEqual(Fit.loopOf(Song.setLoopFrom(s, 1), two), { seconds: 4, beats: 8 }, 'a pattern goes round whole');
  assert.deepEqual(Fit.loopOf({ ...s, tempo: 90 }), { seconds: 40 / 3, beats: 20 });
});

test('an LFO or a Chorus that does not go round a whole number of times is a misfit; one that does is not', () => {
  const loop = { seconds: 2, beats: 4 };
  assert.deepEqual(Fit.misfits(songWith({ lfo: { rate: 0.7 } }), loop).map(({ name, kind, turns }) => [name, kind, +turns.toFixed(6)]), [['LFO on ' + songWith().tracks[0].name, 'lfo', 1.4]]);
  for (const rate of [0.5, 1, 3]) assert.deepEqual(Fit.misfits(songWith({ lfo: { rate } }), loop), [], rate + ' Hz');
  // In step with the song: 3 beats in a loop of 4 does not go round whole; 4, 2 and 1 do.
  assert.equal(Fit.misfits(songWith({ lfo: { sync: true, beats: 3 } }), loop).length, 1);
  for (const beats of [4, 2, 1, 0.5]) assert.deepEqual(Fit.misfits(songWith({ lfo: { sync: true, beats } }), loop), [], beats + ' beats');
  // Slower than one turn in the loop never fits: it is somewhere else each time round.
  assert.equal(Fit.misfits(songWith({ lfo: { rate: 0.25 } }), loop).length, 1);
  const s = songWith({ lfo: { depth: 0 }, effects: [chorus(1, 0.8), chorus(2, 0.5)] });
  assert.deepEqual(Fit.misfits(s, loop).map(({ kind, effect }) => [kind, effect]), [['chorus', 1]]);
});

test('only what is heard counts', () => {
  const loop = { seconds: 2, beats: 4 }, off = (s) => Fit.misfits(s, loop);
  assert.deepEqual(off(songWith({ lfo: { rate: 0.7, depth: 0 } })), [], 'no depth');
  assert.deepEqual(off(songWith({ lfo: { rate: 0.7, moves: [] } })), [], 'moves nothing');
  assert.deepEqual(off(songWith({ lfo: { rate: 0.7, restart: true } })), [], 'starts with each note');
  assert.deepEqual(off(songWith({ lfo: { rate: 0.7, moves: ['vowel'] } })), [], 'the vowel with no formant');
  const s = songWith({ lfo: { rate: 0.7 } });
  assert.deepEqual(off({ ...s, tracks: s.tracks.map((t) => ({ ...t, mix: { ...t.mix, mute: true } })) }), [], 'a muted track');
  assert.deepEqual(off(songWith({ lfo: { depth: 0 }, effects: [chorus(1, 0.8, { mix: 0 })] })), [], 'a Chorus with no mix');
  assert.deepEqual(off(songWith({ lfo: { depth: 0 }, effects: [{ ...chorus(1, 0.8), on: false }] })), [], 'a Chorus that is off');
  // On a return only when a track sends to it, and on Master only in one mix.
  const quiet = songWith({ lfo: { depth: 0 } });
  const onReturn = { ...quiet, returns: { ...quiet.returns, reverb: { ...quiet.returns.reverb, effects: [chorus(1, 0.8)] } } };
  assert.deepEqual(off(onReturn), [], 'nothing sent to it');
  const sent = { ...onReturn, tracks: onReturn.tracks.map((t) => ({ ...t, sends: { ...t.sends, reverb: 0.3 } })) };
  assert.deepEqual(off(sent).map(({ name, strip }) => [name, strip]), [['Chorus on Reverb return', 'reverb']]);
  const onMaster = { ...quiet, master: { ...quiet.master, effects: [chorus(4, 2.9)] } };
  assert.deepEqual(off(onMaster).map(({ name, strip }) => [name, strip]), [['Chorus on Master', 'master']]);
  assert.deepEqual(Fit.misfits(onMaster, loop, { each: true }), [], 'a sound per track has no Master');
});

test('Fit to loop takes the nearest whole number of turns, keeps an LFO in step with the song in step, and stays in range', () => {
  const loop = { seconds: 2, beats: 4 };
  const lead = songWith({ lfo: { rate: 0.7 }, effects: [chorus(1, 2.9)] });
  const fit = Fit.fitted(lead, loop, Fit.misfits(lead, loop));
  assert.equal(fit.tracks[0].instrument.lfo.rate, 0.5); // 1.4 turns -> 1
  assert.equal(fit.tracks[0].effects[0].settings.rate, 3); // 5.8 turns -> 6
  assert.deepEqual(Fit.misfits(fit, loop), [], 'and then it fits');
  assert.equal(lead.tracks[0].instrument.lfo.rate, 0.7, 'the song it was given is not changed');
  const synced = songWith({ lfo: { sync: true, beats: 3 } });
  const beats = Fit.fitted(synced, loop, Fit.misfits(synced, loop)).tracks[0].instrument.lfo;
  assert.deepEqual([beats.sync, beats.beats], [true, 4]);
  // Slower than one turn goes up to one; a Chorus can swing at most 10 times a second, so a loop of 0.05 s has no pace for it.
  assert.equal(Fit.fitted(songWith({ lfo: { rate: 0.25 } }), loop, Fit.misfits(songWith({ lfo: { rate: 0.25 } }), loop)).tracks[0].instrument.lfo.rate, 0.5);
  const short = { seconds: 0.05, beats: 0.1 }, fast = songWith({ lfo: { depth: 0 }, effects: [chorus(1, 0.8)] });
  const list = Fit.misfits(fast, short);
  assert.equal(Fit.paceOf(fast, short, list[0]).to, null);
  assert.equal(Fit.fitted(fast, short, list), fast, 'left as it is');
  assert.match(Fit.fitText(fast, short, list), /cannot fit a loop of 0\.05 s/);
});

test('Render says what can click and how fast it goes, and Fit to loop says what it did', () => {
  const loop = { seconds: 2, beats: 4 }, s = songWith({ lfo: { rate: 0.7 }, effects: [chorus(1, 2.9)] }), name = s.tracks[0].name;
  assert.equal(Fit.noteOf(s, loop, []), null);
  const { short, whole } = Fit.noteOf(s, loop, Fit.misfits(s, loop));
  assert.equal(short, 'Can click at the loop\'s seam: LFO on ' + name + ', Chorus on ' + name);
  assert.match(whole, /\(2 s\)/);
  assert.match(whole, /LFO on \S+ \(0\.7 Hz, 1\.4 turns\), Chorus on \S+ \(2\.9 Hz, 5\.8 turns\)\. Fit to loop sets each/);
  assert.equal(Fit.fitText(s, loop, Fit.misfits(s, loop)), 'LFO on ' + name + ' 0.7 -> 0.5 Hz, Chorus on ' + name + ' 2.9 -> 3 Hz');
  const synced = songWith({ lfo: { sync: true, beats: 3 } });
  assert.equal(Fit.fitText(synced, loop, Fit.misfits(synced, loop)), 'LFO on ' + name + ' 3 -> 4 beats');
  // Many, or long names, are how many, and Render says what is not heard first (UX review 2026-12-08, M3: they hid the rest).
  const many = Array.from({ length: 6 }, (_, i) => ({ name: 'A long name of a track ' + i }));
  assert.equal(Fit.noteOf(s, loop, many.map(({ name: called }) => ({ ...Fit.misfits(s, loop)[0], name: 'LFO on ' + called }))).short, 'Can click at the loop\'s seam: 6 settings');
  const muted = Song.changeTrack(s, s.tracks[0].id, (t) => ({ mix: { ...t.mix, mute: true } }));
  const other = Song.addTrack(muted, 'synth'), heard = Song.setNotes(other.song, s.patterns[0].id, other.id, [{ start: 0, length: 96, key: 60, strength: 0.8 }]);
  const said = Rendering.noteOf(heard, {}, [], [], Fit.noteOf(s, loop, Fit.misfits(s, loop))).short;
  assert.match(said, /^Not heard \(mute and solo\): [^.]+\. Can click at the loop's seam/);
});

// A curve sets what is heard, not the value that is set (code review 2026-12-08, note 2).
test('a pace with a curve is said and left as it is, and a depth or mix with a curve can be heard', () => {
  const loop = { seconds: 2, beats: 4 }, curve = (s, id) => ({ ...s, patterns: s.patterns.map((p) => ({ ...p, automation: { [s.tracks[0].id]: { [id]: [{ tick: 0, value: 0.5 }] } } })) });
  const s = curve(songWith({ lfo: { rate: 0.7 } }), 'instrument.lfo.rate'), list = Fit.misfits(s, loop);
  assert.deepEqual(list.map(({ kind, curved }) => [kind, curved]), [['lfo', true]]);
  assert.deepEqual([Fit.paceOf(s, loop, list[0]).to, Fit.fitted(s, loop, list)], [null, s]);
  assert.match(Fit.fitText(s, loop, list), /^LFO on \S+ is left, as a curve sets its pace$/);
  assert.match(Fit.noteOf(s, loop, list).whole, /1\.4 turns, and a curve on its pace\).*but not one whose pace has a curve/);
  assert.equal(Fit.misfits(curve(songWith({ lfo: { rate: 0.7 } }), 'instrument.lfo.beats'), loop)[0].curved, false, 'the beats are not its pace out of step');
  // An LFO or a Chorus that is set to nothing but has a curve that turns it up.
  assert.equal(Fit.misfits(songWith({ lfo: { rate: 0.7, depth: 0 } }), loop).length, 0);
  assert.equal(Fit.misfits(curve(songWith({ lfo: { rate: 0.7, depth: 0 } }), 'instrument.lfo.depth'), loop).length, 1);
  const quiet = songWith({ lfo: { depth: 0 }, effects: [chorus(7, 2.9, { mix: 0 })] });
  assert.deepEqual([Fit.misfits(quiet, loop).length, Fit.misfits(curve(quiet, 'effects.7.mix'), loop).map(({ kind, curved }) => [kind, curved])], [0, [['chorus', false]]]);
  assert.equal(Fit.misfits(curve(songWith({ lfo: { depth: 0 }, effects: [chorus(7, 2.9)] }), 'effects.7.rate'), loop)[0].curved, true);
});

test('Loop from here says what can click where the whole song goes round, and nothing when all fits', () => {
  const s = songWith({ lfo: { rate: 0.7 } }), name = s.tracks[0].name;
  assert.equal(Fit.roundText(s), 'LFO on ' + name + ' does not go round a whole number of times in the loop and can click where it goes round. '
    + 'Fit to loop is in Mix, under Render with Loop');
  assert.match(Fit.roundText(songWith({ lfo: { rate: 0.7 }, effects: [chorus(1, 0.8)] })), / do not go round/);
  assert.equal(Fit.roundText(songWith({ lfo: { rate: 0.5 } })), '');
});

// The engine's own word: the seam of a looped render, against the largest step inside it (the measurement of 2026-12-08).
test('in the engine, what Fit to loop changes makes the seam no steeper than the loop itself', () => {
  const seam = (s) => {
    const { left } = render(s, { order: s.order, end: 'loop' });
    const twice = new Float32Array(left.length * 2);
    twice.set(left);
    twice.set(left, left.length);
    return jump(twice, left.length - 1, left.length + 1) / jump(left);
  };
  // The engine tests' plain sine, where a click stands out, held over the seam, with an LFO on its pitch at 0.7 Hz.
  const held = song([track(1, { lfo: { shape: 'sine', rate: 0.7, depth: 0.5, moves: ['pitch'] } })], { 1: [[0, 4, 57]] }, { loopFrom: null });
  const loop = Fit.loopOf(held);
  assert.deepEqual(loop, { seconds: 2, beats: 4 });
  assert.ok(seam(held) > 5, 'it clicks before: ' + seam(held));
  assert.ok(seam(Fit.fitted(held, loop, Fit.misfits(held, loop))) < 1, 'and not after');
});

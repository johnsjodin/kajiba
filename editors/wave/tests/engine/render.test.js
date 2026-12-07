'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../../src/engine/engine.js');
const { scoreOf } = require('../../src/engine/score.js');
const { render, warmUp, QUIET } = require('../../src/engine/render.js');
const { RATE, dB, rms, peak, jump, apart } = require('./listen.js');
const { prepare } = require('../../src/engine/recorded.js');
const { track, strip, song, bigSong, recordedSong } = require('./songs.js');

const BEAT = RATE / 2;
const A3 = 57;

// What the engine plays of a song, block by block as live does, beside what Render gives.
function liveAndRendered(s, sounds = []) {
  const { left, right } = render(s, { sounds });
  const engine = new Engine(RATE), blocks = Math.floor(left.length / 128);
  for (const sound of sounds) engine.setSound(sound.id, prepare(sound));
  engine.setSong(s);
  engine.setScore(scoreOf(s));
  engine.play();
  const L = new Float32Array(blocks * 128), R = new Float32Array(blocks * 128);
  for (let i = 0; i < L.length; i += 128) engine.render(L.subarray(i, i + 128), R.subarray(i, i + 128));
  const late = engine.latency;
  assert.ok(late > 0);
  return { live: [L.subarray(late), R.subarray(late)], rendered: [left.subarray(0, L.length - late), right.subarray(0, R.length - late)] };
}

test('Render gives what the engine plays, to the last bit', () => {
  const { live, rendered } = liveAndRendered(bigSong());
  assert.deepEqual(rendered, live);
});

test('also a sampler with layers, where the notes play other sounds by their strength', () => {
  const { song: s, sounds } = recordedSong(), sampler = s.tracks[0].instrument.sampler;
  sampler.layers = [{ to: 0.7, zones: sampler.zones }, { to: 1, zones: [{ sound: 6, root: 60 }] }];
  delete sampler.zones;
  const { live, rendered } = liveAndRendered(s, sounds), plain = recordedSong();
  assert.deepEqual(rendered, live);
  assert.notDeepEqual(rendered[0], liveAndRendered(plain.song, plain.sounds).rendered[0], 'the hard notes play the other sound');
});

test('a rendered song starts at its start, also with the limiter on, and in a loop', () => {
  for (const on of [false, true]) {
    const s = song([track(1)], { 1: [[0, 0.5, 69], [1, 0.5, 69]] }, { master: { ...strip(), limiter: { on, ceiling: -1 } } });
    for (const end of ['ring', 'loop']) {
      const { left } = render(s, { end }), second = left.findIndex((x, i) => i > BEAT * 0.8 && x !== 0);
      assert.ok(left[0] !== 0 || left[1] !== 0, `${on} ${end}`);
      assert.ok(second === BEAT || second === BEAT + 1, `${on} ${end}: ${second}, not ${BEAT}`);
      assert.equal(left.length, 4 * BEAT);
    }
  }
});

test('it rings out until it is silent, but is never shorter than the song', () => {
  const dry = render(song([track(1)], { 1: [[0, 1, A3]] }));
  assert.equal(dry.left.length, 4 * BEAT);
  const echo = (feedback) => song([track(1, { effects: [{ id: 1, type: 'delay', on: true, settings: { sync: false, seconds: 4, feedback, mix: 0.5 } }] })], { 1: [[3, 1, A3]] });
  const { left } = render(echo(0.1)); // each echo is four seconds after the one before
  assert.ok(left.length > 4 * BEAT + 8 * RATE && left.length < 4 * BEAT + 17 * RATE, String(left.length / RATE));
  assert.ok(peak(left, left.length - 10) > QUIET * 0.5 && peak(left, left.length - 1000) < QUIET * 1.5);
  const endless = render(echo(0.95));
  assert.ok(endless.left.length < 4 * BEAT + 61 * RATE, 'it stops after a minute');
});

test('from a note it is what the whole song has from there, also with swing, to the last that is heard', () => {
  for (const swing of [0, 0.6]) {
    const s = { ...song([track(1)], { 1: [[1.25, 0.5, A3], [2, 0.5, A3 + 5]] }), swing }, whole = render(s), part = render(s, { from: 1.25 * 960 });
    const start = whole.left.findIndex((x) => x !== 0);
    assert.ok(Math.abs(start - Math.round((swing ? 1.25 + 0.25 * 0.5 * swing : 1.25) * BEAT)) <= 2, String(start / BEAT));
    const at = start - part.left.findIndex((x) => x !== 0);
    for (let i = 0; i < part.left.length && at + i < whole.left.length; i++) if (part.left[i] !== whole.left[at + i]) assert.fail('sample ' + i);
    assert.ok(part.left.length < 2.5 * BEAT && part.left.findIndex((x) => x !== 0) < 3 && peak(part.left, part.left.length - 20) > QUIET / 20);
  }
  // What is never heard is still a sound.
  const none = render(song([track(1, { mix: { volume: -60 } })], { 1: [[1, 1, A3]] }), { from: 960 });
  assert.ok(none.left.length > 100 && none.left.length < RATE / 10 && peak(none.left) === 0);
});

test('a loop is as long as the song and repeats without a seam, with its end ringing in its start', () => {
  const s = song([track(1, { synth: { volumeEnvelope: { attack: 0.02, decay: 0.1, sustain: 1, release: 0.3 } } })], { 1: [[0, 0.5, A3], [3, 1, 69]] },
    { tempo: 133.7, returns: { reverb: strip({ effects: [{ id: 1, type: 'reverb', on: true, settings: { mix: 1 } }] }), delay: strip() } });
  s.tracks[0].sends.reverb = 0.5;
  const { left } = render(s, { end: 'loop' }), once = render(s).left, length = (4 * 60 * RATE) / 133.7;
  assert.ok(Math.abs(left.length - length) <= 1);
  assert.ok(rms(left, 0, 400) > rms(once, 0, 400) * 2, 'the end rings in the start');
  const twice = new Float32Array(left.length * 2);
  twice.set(left);
  twice.set(left, left.length);
  assert.ok(jump(twice, left.length - 200, left.length + 200) < jump(left) * 1.01);
  assert.ok(Math.abs(dB(rms(left) / rms(once, 0, length))) < 3);
});

// docs/wave-loop.md: an intro played once, and the rest made to go round, as a game plays it from the file's loop points. (No
// reverb: it sways by itself, and two turns of it are not the same. Kajiba's docs/session-log/2026-12-07.md.)
test('a loop with an intro: the intro as it is played, then the part that goes round, with its end ringing in its start', () => {
  const s = song([track(1, { synth: { volumeEnvelope: { attack: 0.02, decay: 0.1, sustain: 1, release: 0.3 } } })], { 1: [[0, 0.5, A3], [2, 1, 64]] }, { tempo: 133.7 });
  // What goes round begins with a beat where nothing is played: there, only the end can be heard. Its last note is held to the end.
  s.patterns.push({ id: 2, bars: 1, notes: { 1: [{ start: 960, length: 960, key: 69, strength: 1 }, { start: 3 * 960, length: 960, key: 72, strength: 1 }] }, hits: {} });
  const order = [1, 2, 2], bar = 4 * 960, perTick = (RATE * 60) / (133.7 * 960);
  const { left, right, loopStart } = render(s, { order, end: 'loop', loopFrom: bar });
  const intro = Math.round(bar * perTick), turn = Math.round(5 * bar * perTick) - Math.round(3 * bar * perTick);
  assert.equal(loopStart, intro);
  assert.equal(left.length, intro + turn);
  assert.equal(right.length, left.length);
  // The intro is what is played from the start, to the last bit.
  const played = render(s, { order }).left;
  assert.equal(apart(left.subarray(0, intro), played.subarray(0, intro)), -1);
  // What goes round is the second turn: its start has the end of the first ringing in it, and round and round it has no seam.
  const loop = left.subarray(intro), plain = render(s, { order: [2, 2] }).left;
  assert.equal(peak(plain.subarray(0, 4000)), 0);
  assert.ok(rms(loop, 0, 4000) > 0.01, 'the end rings in the start');
  const twice = new Float32Array(loop.length * 2);
  twice.set(loop);
  twice.set(loop, loop.length);
  assert.ok(jump(twice, loop.length - 200, loop.length + 200) < jump(loop) * 1.01);
  // From the start it is the loop it always was.
  const whole = render(s, { order, end: 'loop' });
  assert.equal(whole.loopStart, 0);
  assert.equal(apart(render(s, { order, end: 'loop', loopFrom: 0 }).left, whole.left), -1);
  assert.equal(whole.left.length, Math.round(6 * bar * perTick) - Math.round(3 * bar * perTick));
});

// The reverb sways by itself: before it was fitted to the loop, the seam jumped two to seven times as far as anything in the loop
// (Kajiba's docs/session-log/2026-12-07.md). At 120 beats a minute a bar is a whole number of samples, so two times round can be the same.
test('a loop with reverb goes round without a seam, with an intro and without, wherever the reverb is', () => {
  const reverb = [{ id: 1, type: 'reverb', on: true, settings: { mix: 0.5 } }];
  for (const where of ['return', 'track', 'master']) {
    const s = song([track(1, { synth: { volumeEnvelope: { attack: 0.02, decay: 0.1, sustain: 1, release: 0.3 } }, effects: where === 'track' ? reverb : [] })],
      { 1: [[0, 0.5, A3], [3, 1, 69]] }, { returns: { reverb: strip({ effects: where === 'return' ? reverb : [] }), delay: strip() } });
    if (where === 'return') s.tracks[0].sends.reverb = 0.5;
    if (where === 'master') s.master.effects = reverb;
    s.patterns.push({ id: 2, bars: 1, notes: { 1: [{ start: 960, length: 960, key: 69, strength: 1 }, { start: 3 * 960, length: 960, key: 72, strength: 1 }] }, hits: {} });
    for (const [order, loopFrom] of [[[1], 0], [[1, 2, 2], 4 * 960]]) {
      const { left, loopStart } = render(s, { order, end: 'loop', loopFrom });
      const loop = left.subarray(loopStart), twice = new Float32Array(loop.length * 2);
      twice.set(loop);
      twice.set(loop, loop.length);
      const seam = jump(twice, loop.length - 2, loop.length + 2), inside = jump(loop);
      assert.ok(seam < inside, `on the ${where}, from ${loopFrom}: the seam jumps ${seam.toExponential(2)}, the loop at most ${inside.toExponential(2)}`);
    }
  }
});

test('only the patterns it is given, an empty song, and how far it has got', () => {
  const s = song([track(1)], { 1: [[0, 1, A3]] });
  s.patterns.push({ id: 2, bars: 1, notes: {}, hits: {} });
  assert.equal(peak(render(s, { order: [2] }).left), 0);
  assert.equal(render(s, { order: [1, 2] }).left.length, 8 * BEAT);
  for (const end of ['ring', 'loop']) {
    assert.equal(render(s, { order: [], end }).left.length, 0);
    const seen = [];
    render(s, { order: [1, 1, 1], end, progress: (p) => seen.push(p) });
    assert.ok(seen.length > 5 && seen.every((p, i) => p >= 0 && p <= 1 && (i === 0 || p >= seen[i - 1])), end);
  }
});

test('warming up plays the engine and leaves nothing behind', () => {
  const s = song([track(1)], { 1: [[0, 1, A3]] }), before = render(s);
  warmUp(RATE, 50);
  assert.deepEqual(render(s), before);
});

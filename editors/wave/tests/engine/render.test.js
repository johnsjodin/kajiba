'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../../src/engine/engine.js');
const { scoreOf } = require('../../src/engine/score.js');
const { render, warmUp, QUIET } = require('../../src/engine/render.js');
const { RATE, dB, rms, peak, jump } = require('./listen.js');
const { track, strip, song, bigSong } = require('./songs.js');

const BEAT = RATE / 2;
const A3 = 57;

test('Render gives what the engine plays, to the last bit', () => {
  const s = bigSong(), { left, right } = render(s);
  const engine = new Engine(RATE), L = new Float32Array(128), R = new Float32Array(128);
  engine.setSong(s);
  engine.setScore(scoreOf(s));
  engine.play();
  for (let i = 0; i + 128 <= left.length; i += 128) {
    engine.render(L, R);
    assert.deepEqual(left.subarray(i, i + 128), L);
    assert.deepEqual(right.subarray(i, i + 128), R);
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

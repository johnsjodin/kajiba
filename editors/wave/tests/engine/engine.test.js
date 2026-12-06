'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../../src/engine/engine.js');
const Score = require('../../src/engine/score.js');
const Lfo = require('../../src/engine/lfo.js');
const { RATE, dB, tone, rms, peak, jump } = require('./listen.js');
const { track, strip, song, bigSong, recordedSong } = require('./songs.js');

const { PPQ, ROW, scoreOf, swung } = Score;
const BEAT = RATE / 2; // samples, at 120 beats a minute
const A3 = 57; // 220 Hz

const engineFor = (s) => { const e = new Engine(RATE); e.setSong(s); e.setScore(scoreOf(s)); return e; };

// Renders `blocks` of 128. `at` is { block: fn }, each run before its block.
function run(engine, blocks, at = {}) {
  const left = new Float64Array(blocks * 128), right = new Float64Array(blocks * 128);
  for (let b = 0; b < blocks; b++) {
    if (at[b]) at[b]();
    engine.render(left.subarray(b * 128, b * 128 + 128), right.subarray(b * 128, b * 128 + 128));
  }
  return { left, right };
}
const beats = (n) => Math.ceil((n * BEAT) / 128);
const played = (s, n, from, loop) => { const e = engineFor(s); e.play(from, loop); return run(e, beats(n)); };
// Where the sound begins after at least `quiet` silent samples.
function starts(x, quiet = 1000) {
  const found = [];
  let silent = quiet;
  for (let i = 0; i < x.length; i++) {
    if (Math.abs(x[i]) > 1e-12) { if (silent >= quiet) found.push(i); silent = 0; } else silent++;
  }
  return found;
}

// ---- the score

test('the score has the notes in order, with their tracks, and notes beyond the pattern left out', () => {
  const s = song([track(5), track(9)], { 5: [[1, 1, 60], [0, 1, 50], [4, 1, 1]], 9: [[0, 2, 40, 0.5, { slide: 7 }]], 77: [[0, 1, 1]] });
  const { rows, length } = scoreOf(s);
  assert.equal(length, 4 * PPQ);
  assert.deepEqual([...rows], [
    0, PPQ, 0, 50, 1, 0, 0,
    0, 2 * PPQ, 1, 40, 0.5, 7, 0,
    PPQ, 2 * PPQ, 0, 60, 1, 0, PPQ,
  ]);
});

test('a note that goes on past the end of its pattern stops there, and so do the parts of a repeated one', () => {
  const s = song([track(1)], { 1: [[3, 8, 60], [2, 4, 50, 1, { repeat: 4 }]] });
  const { rows } = scoreOf(s), ends = [];
  for (let i = 0; i < rows.length / ROW; i++) ends.push([rows[i * ROW], rows[i * ROW + 1], rows[i * ROW + 3]]);
  assert.deepEqual(ends, [[2 * PPQ, 3 * PPQ, 50], [3 * PPQ, 4 * PPQ, 50], [3 * PPQ, 4 * PPQ, 60]], 'nothing goes on into the next round');
});

test('notes that start together are in the same order however they were drawn', () => {
  const notes = [[0, 1, 60], [0, 2, 60], [0, 1, 40], [1, 1, 50]], rows = (a, b) => [...scoreOf(song([track(1), track(2)], { 1: a, 2: b })).rows];
  assert.deepEqual(rows(notes, notes), rows(notes.slice().reverse(), notes.slice().sort((a, b) => b[2] - a[2])));
});

test('the score follows the order of the song, or the one it is given, and passes over what is missing', () => {
  const s = song([track(1)], { 1: [[1, 1, 60]] });
  s.patterns.push({ id: 2, bars: 2, notes: { 1: [[0, 1]].map(() => ({ start: 0, length: 10, key: 70, strength: 1 })) }, hits: {} });
  s.order = [2, 99, 1, 2];
  const { rows, length } = scoreOf(s);
  assert.equal(length, (8 + 4 + 8) * PPQ);
  assert.deepEqual([0, 1, 2].map((i) => rows[i * ROW]), [0, 9 * PPQ, 12 * PPQ]);
  assert.equal(scoreOf(s, [1]).length, 4 * PPQ);
  assert.deepEqual(scoreOf(s, []), { rows: new Float64Array(0), length: 0, curves: [] });
});

test('a repeated note is as many short ones, and a hit plays its pad wherever the pad has been moved', () => {
  const s = song([track(1), { ...track(2), kind: 'drums', instrument: { drums: { pads: [{ id: 30 }, { id: 10 }] } } }], { 1: [[1, 1, 60, 1, { repeat: 4 }]] });
  s.patterns[0].hits[2] = [{ start: 0, length: 10, pad: 10, strength: 1 }, { start: 5, length: 10, pad: 44, strength: 1 }];
  const { rows } = scoreOf(s);
  assert.equal(rows.length / ROW, 5);
  assert.deepEqual([...rows.slice(0, 4)], [0, 10, 1, 1]);
  assert.deepEqual([1, 2, 3, 4].map((i) => [rows[i * ROW], rows[i * ROW + 1]]), [0, 1, 2, 3].map((k) => [PPQ * (1 + k / 4), PPQ * (1.25 + k / 4)]));
});

test('swing moves every other sixteenth, keeps the order and leaves the eighths alone', () => {
  for (const swing of [0, 0.12, 1]) {
    for (let beat = 0; beat < 4; beat += 0.5) assert.equal(swung(beat * PPQ, swing), beat * PPQ);
    for (let t = 1; t < PPQ; t++) assert.ok(swung(t, swing) > swung(t - 1, swing));
    assert.equal(swung(PPQ / 4, swing), PPQ / 4 + (swing * PPQ) / 8);
  }
  const s = song([track(1)], { 1: [[0.25, 0.25, 60]] }, { swing: 1 });
  assert.deepEqual([...scoreOf(s).rows.slice(0, 2)], [PPQ * 0.375, PPQ * 0.5]);
  assert.equal(scoreOf(s).rows[6], PPQ * 0.25, 'chance follows where the note is written');
});

// ---- the LFO

test('the LFO has its shapes between -1 and 1, and its chance is the same each time', () => {
  for (const [shape, values] of [['sine', [0, 1, 0, -1]], ['triangle', [0, 1, 0, -1]], ['square', [1, 1, -1, -1]]]) {
    values.forEach((v, k) => assert.ok(Math.abs(Lfo.valueAt(shape, 3 + k / 4, 1) - v) < 1e-9, `${shape} ${k}`));
  }
  const row = (seed) => Array.from({ length: 400 }, (_, i) => Lfo.valueAt('random', i / 4, seed));
  assert.deepEqual(row(3), row(3));
  assert.notDeepEqual(row(3), row(4));
  assert.equal(new Set(row(3)).size, 100, 'one value for each turn');
  assert.ok(row(3).every((v) => v >= -1 && v <= 1));
  assert.ok(Math.abs(row(3).reduce((a, b) => a + b) / 400) < 0.2);
  assert.equal(Lfo.turnsPerSecond({ sync: true, beats: 2, rate: 99 }, 120), 1);
  assert.equal(Lfo.turnsPerSecond({ sync: false, beats: 2, rate: 3 }, 120), 3);
});

test('the LFO moves the pitch, the volume and the pan', () => {
  const at = (lfo) => played(song([track(1, { lfo: { shape: 'square', rate: 1, depth: 1, ...lfo } })], { 1: [[0, 4, A3]] }), 2);
  const up = at({ moves: ['pitch'] }).left;
  assert.ok(tone(up, 220 * 2 ** (2 / 12), 2000, BEAT - 500) > 0.2 && tone(up, 220 * 2 ** (-2 / 12), BEAT + 500, 2 * BEAT - 500) > 0.2);
  const soft = at({ moves: ['volume'] }).left;
  assert.ok(peak(soft, 2000, BEAT - 500) > 0.2 && peak(soft, BEAT + 500, 2 * BEAT - 500) < 1e-6);
  const { left, right } = at({ moves: ['pan'] });
  assert.ok(peak(left, 2000, BEAT - 500) < 1e-6 && peak(right, 2000, BEAT - 500) > 0.2);
  assert.ok(peak(left, BEAT + 500, 2 * BEAT - 500) > 0.2 && peak(right, BEAT + 500, 2 * BEAT - 500) < 1e-6);
});

test('the LFO follows the song, or starts anew with each note', () => {
  const lfo = { shape: 'square', sync: true, beats: 4, depth: 1, moves: ['volume'] };
  const heard = (restart) => { const { left } = played(song([track(1, { lfo: { ...lfo, restart } })], { 1: [[0, 1, A3], [2.5, 1, A3]] }), 4); return peak(left, 2.7 * BEAT, 3.3 * BEAT) > 0.2; };
  assert.equal(heard(false), false); // the second half of the bar is silent
  assert.equal(heard(true), true);
});

// ---- playing

test('notes start exactly where they are written, also at tempos where a beat is not a whole sample', () => {
  for (const tempo of [60, 120, 133.7, 174]) {
    const times = [0, 1.25, 2, 3.75];
    const s = song([track(1)], { 1: times.map((t) => [t, 0.1, 69]) }, { tempo });
    const { left } = played(s, (4 * 120) / tempo);
    // A sine starts where its chance says, so its first sample may be 0: one sample late is allowed.
    const found = starts(left), wanted = times.map((t) => Math.round((t * 60 * RATE) / tempo));
    assert.equal(found.length, wanted.length);
    found.forEach((f, i) => assert.ok(f - wanted[i] >= 0 && f - wanted[i] <= 1, `${tempo}: ${f}, not ${wanted[i]}`));
  }
});

test('a note lasts as long as it is written', () => {
  const { left } = played(song([track(1)], { 1: [[0, 1.5, A3]] }), 3);
  assert.ok(rms(left, 1.4 * BEAT, 1.5 * BEAT) > 0.1);
  assert.equal(peak(left, 1.5 * BEAT + 0.03 * RATE), 0);
});

test('a loop goes round without drifting, and the end stops the song', () => {
  const s = song([track(1)], { 1: [[0, 0.1, 69], [3, 0.1, 69]] }, { tempo: 133.7 });
  const beat = (60 * RATE) / 133.7;
  const { left } = played(s, 60, 0, [0, 2 * PPQ]);
  const found = starts(left);
  assert.ok(found.length > 30);
  found.forEach((f, k) => assert.ok(Math.abs(f - k * 2 * beat) <= 1.5, `turn ${k}: ${f}, not ${k * 2 * beat}`));
  const once = engineFor(s);
  once.play();
  run(once, beats(3.5));
  assert.equal(once.playing, true);
  run(once, beats(1));
  assert.equal(once.playing, false);
  const outside = engineFor(s);
  outside.play(3 * PPQ, [0, 2 * PPQ]);
  assert.equal(outside.tick, 0);
});

test('playing from the middle plays what is left of a long note, and only that', () => {
  const s = song([track(1)], { 1: [[0, 2, A3], [0, 0.5, 69], [1, 0.5, 81]] });
  const { left } = played(s, 3, PPQ);
  assert.ok(tone(left, 220, 2000, 0.9 * BEAT) > 0.2 && tone(left, 880, 2000, 0.4 * BEAT) > 0.2);
  assert.ok(tone(left, 440, 2000, 0.9 * BEAT) < 0.001);
  assert.equal(peak(left, BEAT + 0.03 * RATE), 0, 'it ends where it is written');
});

test('stop lets the notes go without a click, and play starts from nothing', () => {
  const s = song([track(1, { effects: [{ id: 1, type: 'delay', on: true, settings: { mix: 0.5 } }] })], { 1: [[0, 4, A3]] });
  const e = engineFor(s);
  e.play();
  const { left } = run(e, 900, { 300: () => e.stop(), 500: () => e.play() });
  const own = jump(left, 5000, 300 * 128);
  assert.equal(e.playing, true);
  assert.ok(jump(left, 5000, 501 * 128) < own * 1.5, `${jump(left, 5000, 501 * 128) / own} times the tone's own`);
  // One block fades out what was still heard, and then it is the same as the first time, to the last bit.
  assert.ok(peak(left, 499 * 128, 500 * 128) > 0.01);
  assert.ok(left[501 * 128 - 1] === 0);
  assert.deepEqual(left.slice(501 * 128, 800 * 128), left.slice(0, 299 * 128));
});

test('a changed score goes on from where it is: nothing is played twice or lost', () => {
  const times = Array.from({ length: 32 }, (_, i) => i / 8);
  const s = song([track(1)], { 1: times.map((t) => [t, 0.01, 69]) }, { tempo: 133.7 });
  const score = scoreOf(s), same = {};
  for (let b = 1; b < 700; b++) same[b] = () => e.setScore(score);
  const e = engineFor(s);
  e.play();
  const { left } = run(e, 700, same);
  assert.deepEqual(left, (() => { const f = engineFor(s); f.play(); return run(f, 700).left; })());
  assert.equal(starts(left, 500).length, 32);
});

// A new track's strip starts from nothing (reset() in setSong). Without it, its formant glided in from another vowel
// (code review 2026-12-06: the line could be taken away and no test saw it; 24808 samples were then another).
test('a track added while it plays is heard as when it was there from the start, also with a formant', () => {
  for (const vowel of [0.6, 4]) {
    const s = song([track(1), track(2, { formant: { mix: 1, vowel } })], { 1: [[0, 4, A3]], 2: [[1, 1, 64]] }), first = { ...s, tracks: s.tracks.slice(0, 1) };
    const whole = played(s, 3).left, e = engineFor(first);
    e.play();
    const { left } = run(e, beats(3), { [Math.floor(BEAT / 128) - 2]: () => { e.setSong(s); e.setScore(scoreOf(s)); } });
    let differ = 0;
    for (let i = BEAT; i < left.length; i++) if (left[i] !== whole[i]) differ++;
    assert.ok(peak(whole, BEAT) > 0.1, 'its note is heard');
    assert.equal(differ, 0, 'vowel ' + vowel);
  }
});

test('a new tempo while it plays goes on from where it is', () => {
  const s = song([track(1)], { 1: [0, 1, 2, 3].map((t) => [t, 0.05, 69]) });
  const e = engineFor(s);
  e.play();
  const change = beats(1.5);
  const { left } = run(e, beats(6), { [change]: () => e.setSong({ ...s, tempo: 60 }) });
  const found = starts(left), second = change * 128 + (2 * BEAT - change * 128) * 2;
  [0, BEAT, second, second + 2 * BEAT].forEach((want, i) => assert.ok(Math.abs(found[i] - want) <= 1.5, `${found[i]}, not ${want}`));
});

test('a sampler and a kit are played in a song, the same each time, and silent without their sounds', () => {
  const { song: s, sounds } = recordedSong();
  const { render } = require('../../src/engine/render.js');
  const a = render(s, { sounds }), b = render(s, { sounds });
  assert.deepEqual(a, b);
  assert.ok(peak(a.left) > 0.1 && peak(a.left) < 2);
  const only = (kind) => render({ ...s, tracks: s.tracks.map((t) => ({ ...t, mix: { ...t.mix, solo: t.kind === kind } })) }, { sounds });
  assert.ok(peak(only('sampler').left) > 0.05 && peak(only('drums').left) > 0.05);
  const without = render({ ...s, tracks: s.tracks.map((t) => ({ ...t, mix: { ...t.mix, solo: t.kind === 'sampler' } })) });
  assert.equal(peak(without.left), 0);
});

test('what a pad sends follows its track\'s level, mute and LFO, but not the track\'s own effects or sends', () => {
  const { prepare } = require('../../src/engine/recorded.js');
  const steady = { sr: RATE, chs: [Float32Array.from({ length: RATE * 3 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 500 * i) / RATE))] };
  const heard = (more, pad = {}) => {
    const drums = { ...track(1, more), kind: 'drums', instrument: { ...track(1, more).instrument, drums: { pads: [{ id: 1, source: 'sound', clip: { sound: 1 }, sends: { reverb: 0.5, delay: 0 }, ...pad }] } } };
    const s = song([drums], {});
    s.patterns[0].hits = { 1: [{ start: 0, length: 1, pad: 1, strength: 1 }] };
    const e = new Engine(RATE);
    e.setSound(1, prepare(steady));
    e.setSong(s);
    e.setScore(scoreOf(s));
    e.play();
    const out = new Float64Array(200 * 128), L = new Float64Array(128), R = new Float64Array(128);
    for (let b = 0; b < 200; b++) { e.render(L, R); out.set(e.returns.reverb.L, b * 128); }
    return rms(out, 5000);
  };
  const full = heard({});
  assert.ok(full > 0.03, String(full));
  assert.ok(Math.abs(dB(heard({ mix: { volume: -12 } }) / full) + 12) < 0.1);
  assert.equal(heard({ mix: { mute: true } }), 0);
  assert.equal(heard({}, { sends: { reverb: 0, delay: 0 } }), 0);
  assert.ok(Math.abs(dB(heard({ effects: [{ id: 9, type: 'filter', on: true, settings: { cutoff: 50 } }] }) / full)) < 0.1, 'before the kit\'s effects');
  assert.ok(heard({ lfo: { depth: 1, rate: 3, moves: ['volume'] } }) < full * 0.9);
});

test('the metronome knocks exactly on the beats, with the first of a bar higher, also round a loop', () => {
  for (const [tempo, beatsPerBar, loop, beatsHeard] of [[120, 4, null, 8], [133.7, 3, null, 8], [133.7, 4, [0, 1920], 9]]) {
    const s = song([track(1)], {}, { tempo, beatsPerBar });
    s.patterns[0].bars = 4;
    const e = engineFor(s), beat = (60 * RATE) / tempo;
    e.play(0, loop, { clicks: true });
    const { left } = run(e, Math.ceil((beatsHeard * beat) / 128));
    const found = starts(left, 2000).slice(0, beatsHeard);
    assert.equal(found.length, beatsHeard);
    found.forEach((f, k) => assert.ok(f - k * beat >= -1 && f - k * beat <= 2, `${tempo}, knock ${k}: ${f}, not ${k * beat}`));
    const high = found.map((f) => tone(left, 1050, f, f + 600) > tone(left, 780, f, f + 600));
    const inBar = loop ? 2 : beatsPerBar;
    assert.deepEqual(high, found.map((_, k) => k % inBar === 0));
    assert.ok(peak(left) > 0.05 && peak(left) < 0.2);
  }
});

test('a count-in is only knocks, also with the metronome off, and then the song is what it is without one', () => {
  const s = bigSong(), plain = engineFor(s), counted = engineFor(s), bar = 4 * PPQ;
  plain.play(0);
  counted.play(0, null, { clicks: false, countIn: bar });
  const late = Math.round(4 * BEAT), a = run(plain, 400).left, b = run(counted, 400 + Math.ceil(late / 128)).left;
  assert.deepEqual(starts(b.slice(0, late - 200), 2000).map((f) => Math.round(f / BEAT)), [0, 1, 2, 3]);
  assert.ok(peak(b, Math.round(3.5 * BEAT), late) < 1e-4, 'and nothing else');
  // After it the metronome is silent, also when the song goes round.
  const quiet = engineFor(song([track(1)], {}));
  quiet.play(0, [0, 2 * PPQ], { clicks: false, countIn: bar });
  assert.equal(starts(run(quiet, Math.ceil((4 * BEAT) / 128) - 2).left, 2000).length, 4);
  assert.ok(peak(run(quiet, Math.ceil((6 * BEAT) / 128)).left, 2000) < 1e-4);
  quiet.setTempo(60);
  assert.ok(peak(run(quiet, Math.ceil((6 * BEAT) / 128)).left) < 1e-4, 'nor in a new tempo');
  assert.ok(peak(b, late + 200, late + 2000) > 0.01);
  // Its chance and its LFOs are the song's, so the notes are the same ones (the blocks they lie in are not).
  assert.ok(Math.abs(dB(rms(b, late, late + 40000) / rms(a, 0, 40000))) < 1);
  const knocks = engineFor(song([track(1)], { 1: [[0, 1, A3]] }));
  knocks.play(PPQ, null, { clicks: true, countIn: bar });
  assert.equal(knocks.tick, PPQ - bar);
  const heard = run(knocks, Math.ceil((4 * BEAT - 200) / 128)).left;
  assert.deepEqual(starts(heard, 2000).map((f) => Math.round(f / BEAT)), [0, 1, 2, 3], 'and the note before is not played');
  assert.ok(tone(heard, 1050, BEAT * 3, BEAT * 3 + 600) > 0.001, 'the first beat of the song is the high one');
  for (const bad of [NaN, -5, Infinity, '9']) { const e = engineFor(s); e.play(0, null, { countIn: bad }); assert.equal(e.tick, 0); }
});

test('the metronome turned on while it plays knocks where it would have from the start, and turned off it stops, but not a count-in', () => {
  const s = song([track(1)], {}, { tempo: 133.7, beatsPerBar: 3 });
  s.patterns[0].bars = 4;
  const beat = (60 * RATE) / 133.7, blocks = (beats) => Math.ceil((beats * beat) / 128);
  for (const loop of [null, [0, 1920]]) {
    const all = engineFor(s), later = engineFor(s);
    all.play(0, loop, { clicks: true });
    later.play(0, loop, { clicks: false });
    const a = run(all, blocks(9)).left, from = blocks(3.5) * 128, heard = new Float64Array(a.length);
    heard.set(run(later, blocks(3.5)).left);
    later.setClicks(true);
    heard.set(run(later, blocks(9) - blocks(3.5)).left, from);
    const knocks = starts(a, 2000).filter((f) => f >= from);
    assert.ok(knocks.length >= 4, String(knocks));
    assert.deepEqual(starts(heard, 2000), knocks, (loop ? 'round a loop' : 'in the song') + ': the same knocks from then on, and none before');
    let differs = -1; // from the first knock: before it, the tail of the one before the switch, which was not played
    for (let i = knocks[0]; i < a.length && differs < 0; i++) if (heard[i] !== a[i]) differs = i;
    assert.equal(differs, -1, 'on the very samples');
    // Off again: nothing more after what rings of the last one.
    later.setClicks(false);
    run(later, blocks(0.5)); // the knock on beat 9 rings out
    assert.ok(peak(run(later, blocks(4)).left) < 1e-4);
  }
  // During a count-in it goes on to the count-in's end, and the song is silent after it.
  const bar = 3 * PPQ, counted = engineFor(s);
  counted.play(0, null, { clicks: true, countIn: bar });
  run(counted, blocks(1.2));
  counted.setClicks(false);
  const rest = run(counted, blocks(6)).left;
  const after = starts(rest, 2000).filter((f) => f > 0); // at 0: what rings of beat 1
  assert.deepEqual(after.map((f) => Math.round((f + blocks(1.2) * 128) / beat)), [2], 'the count-in\'s last beat');
  // Stopped, it is what the next play has.
  const next = engineFor(s);
  next.setClicks(true);
  next.play(0, null, { clicks: false });
  assert.equal(peak(run(next, blocks(2)).left), 0, 'play says it again');
  next.setClicks(true);
  assert.ok(peak(run(next, blocks(2)).left) > 0.05);
});

test('Render and a song without its metronome never have a knock in them', () => {
  const s = song([track(1)], {}), e = engineFor(s);
  e.play(0);
  assert.equal(peak(run(e, 500).left), 0);
  e.play(0, null, { clicks: true });
  run(e, 2);
  assert.ok(peak(run(e, 10).left) > 0);
  e.silence();
  run(e, 1);
  assert.equal(peak(run(e, 100).left), 0);
});

// ---- the mixer

const hold = { 1: [[0, 4, A3]], 2: [[0, 4, 69]] };
const levels = ({ left, right }) => [tone(left, 220, BEAT, 2 * BEAT), tone(right, 220, BEAT, 2 * BEAT), tone(left, 440, BEAT, 2 * BEAT), tone(right, 440, BEAT, 2 * BEAT)];
const mixed = (a, b = {}, more = {}) => levels(played(song([track(1, a), track(2, b)], hold, more), 3));

test('volume, pan, mute and solo', () => {
  const [l, r, l2] = mixed({});
  assert.ok(l > 0.2 && Math.abs(l - r) < 1e-12);
  assert.ok(Math.abs(dB(mixed({ mix: { volume: -6 } })[0] / l) + 6) < 0.01);
  assert.equal(mixed({ mix: { volume: -60 } })[0] < 1e-4, true);
  const [pl, pr] = mixed({ mix: { pan: 1 } });
  assert.ok(pl < 1e-6 && Math.abs(pr - r) < 1e-9);
  const [ml, , other] = mixed({ mix: { mute: true } });
  assert.ok(ml < 1e-6 && Math.abs(other - l2) < 1e-6);
  const [sl, , not] = mixed({ mix: { solo: true } });
  assert.ok(Math.abs(sl - l) < 1e-6 && not < 1e-6);
  const both = mixed({ mix: { solo: true, mute: true } });
  assert.ok(both[0] < 1e-6 && both[2] < 1e-6, 'a muted track that is soloed is still muted');
});

test('sends follow the level, and go to their own return, which solo leaves alone', () => {
  const wet = (effect) => strip({ effects: [{ id: 1, type: effect, on: true, settings: effect === 'filter' ? { type: 'high', cutoff: 20000 } : { mix: 1 } }] });
  const back = (a, b, name) => { // only what comes back: everything direct is panned hard left
    const returns = { reverb: strip({ mix: { mute: true } }), delay: strip({ mix: { mute: true } }) };
    returns[name] = strip({ mix: { pan: 0 } });
    return mixed({ ...a, mix: { pan: 0, ...a.mix } }, b, { returns });
  };
  const direct = mixed({})[0];
  assert.ok(Math.abs(back({ sends: { reverb: 0.5, delay: 0 } }, {}, 'reverb')[0] - direct * 1.5) < 1e-3);
  assert.ok(Math.abs(back({ sends: { reverb: 0.5, delay: 0 } }, {}, 'delay')[0] - direct) < 1e-3);
  assert.ok(Math.abs(back({ sends: { reverb: 1, delay: 0 }, mix: { volume: -20 } }, {}, 'reverb')[0] - direct * 0.2) < 1e-3);
  assert.ok(Math.abs(back({ sends: { reverb: 1, delay: 0 }, mix: { solo: true } }, {}, 'reverb')[0] - direct * 2) < 1e-3);
  assert.ok(back({ sends: { reverb: 1, delay: 0 }, mix: { mute: true } }, {}, 'reverb')[0] < 1e-6);
  assert.ok(peak(played(song([track(1, { sends: { reverb: 1, delay: 0 } })], { 1: [[0, 0.5, A3]] }, { returns: { reverb: wet('reverb'), delay: strip() } }), 3).left, BEAT, 2 * BEAT) > 0.001, 'the reverb rings on');
});

test('effects are in their order, and one that is off is not heard', () => {
  const cut = { id: 1, type: 'filter', on: true, settings: { type: 'high', cutoff: 12000 } };
  assert.ok(mixed({ effects: [cut] })[0] < 0.001);
  assert.ok(Math.abs(mixed({ effects: [{ ...cut, on: false }] })[0] - mixed({})[0]) < 1e-12);
  const quiet = { id: 2, type: 'eq', on: true, settings: { low: -24, mid: -24, high: -24 } }, squeeze = { id: 3, type: 'compressor', on: true, settings: { threshold: -40, ratio: 20 } };
  assert.ok(Math.abs(dB(mixed({ effects: [quiet, squeeze] })[0] / mixed({ effects: [squeeze, quiet] })[0])) > 6);
});

test('what changes in the mix while it plays does not click, and effects keep what they remember', () => {
  const delay = { id: 4, type: 'delay', on: true, settings: { mix: 0.5 } }, base = song([track(1, { effects: [delay] })], { 1: [[0, 4, A3]] });
  const changed = (fn) => { const s = structuredClone(base); fn(s.tracks[0], s); return s; };
  const changes = {
    volume: (t) => { t.mix.volume = -20; }, pan: (t) => { t.mix.pan = 1; }, mute: (t) => { t.mix.mute = true; }, send: (t) => { t.sends.reverb = 1; },
    off: (t) => { t.effects[0].on = false; }, moved: (t) => { t.effects.unshift({ id: 9, type: 'eq', on: true, settings: {} }); },
    master: (t, s) => { s.master.mix.volume = -20; }, vowel: (t) => { t.instrument.formant.mix = 1; },
  };
  for (const [name, fn] of Object.entries(changes)) {
    const e = engineFor(base);
    e.play();
    const { left } = run(e, 500, { 300: () => e.setSong(changed(fn)) });
    // Against the tone's own right before and right after: later, the echo is louder or softer.
    const own = Math.max(jump(left, 280 * 128, 299 * 128), jump(left, 305 * 128, 325 * 128)), there = jump(left, 299 * 128, 305 * 128);
    assert.ok(there < own * 1.2, `${name}: ${(there / own).toFixed(1)} times`);
  }
  const e = engineFor(base);
  const { slots: [slot] } = e.tracks[0];
  e.setSong(changed(changes.moved));
  assert.equal(e.tracks[0].slots[1], slot);
});

test('what changes in the synth while a note sounds does not click', () => {
  const plain = { oscillators: [{ on: true, wave: 'sine', octave: 0, level: 1 }, { on: false, wave: 'sine', octave: 0, level: 1 }], unison: 2, detune: 5, noise: 0 };
  const base = song([track(1, { synth: { ...plain, filter: { type: 'low', cutoff: 3000, resonance: 0.3, envelope: 0, keyTrack: 0 } } })], { 1: [[0, 4, 45]] });
  const changes = {
    level: (s) => { s.oscillators[0].level = 0.2; }, 'the second one on': (s) => { s.oscillators[1].on = true; }, 'the first one off': (s) => { s.oscillators[0].on = false; },
    wave: (s) => { s.oscillators[0].wave = 'triangle'; }, octave: (s) => { s.oscillators[0].octave = -1; }, unison: (s) => { s.unison = 5; }, detune: (s) => { s.detune = 100; },
    cutoff: (s) => { s.filter.cutoff = 150; }, resonance: (s) => { s.filter.resonance = 0.9; }, type: (s) => { s.filter.type = 'band'; }, envelope: (s) => { s.filter.envelope = -4; }, keyTrack: (s) => { s.filter.keyTrack = 1; },
    sustain: (s) => { s.volumeEnvelope.sustain = 0.3; },
  };
  for (const [name, fn] of Object.entries(changes)) {
    const e = engineFor(base), s = structuredClone(base);
    fn(s.tracks[0].instrument.synth);
    e.play();
    const { left } = run(e, 500, { 301: () => e.setSong(s) });
    const own = Math.max(jump(left, 280 * 128, 300 * 128), jump(left, 310 * 128, 340 * 128)), there = jump(left, 300 * 128, 310 * 128);
    assert.ok(there < own * 1.5, `${name}: ${(there / own).toFixed(1)} times the tone's own`);
    assert.notDeepEqual(left.slice(310 * 128), played(base, 500 * 128 / BEAT).left.slice(310 * 128), name + ' changes something');
  }
});

test('a change in the synth is heard for good after a block, and two in a row end at the last one', () => {
  const at = (level) => song([track(1, { synth: { oscillators: [{ on: true, wave: 'sine', octave: 0, level }] } })], { 1: [[0, 4, A3]] });
  const e = engineFor(at(1)), straight = engineFor(at(0.25));
  e.play();
  straight.play();
  const changed = run(e, 400, { 100: () => { e.setSong(at(0.8)); e.setSong(at(0.25)); } }).left, right = run(straight, 400).left;
  // (The filter remembers a little of the louder sound for a while.)
  assert.ok(changed.subarray(110 * 128).every((x, i) => Math.abs(x - right[110 * 128 + i]) < 1e-9));
  assert.ok(Math.abs(changed[104 * 128] - right[104 * 128]) < 1e-3);
});

test('changes in one block after the other do not click, whatever they are', () => {
  const at = (level) => song([track(1, { synth: { oscillators: [{ on: true, wave: 'sine', octave: 0, level }] } })], { 1: [[0, 4, A3]] });
  for (const levels of [[0.25, 1], [0.25, 1, 0.25, 1], [0.1, 0.1, 1, 1, 0.5]]) {
    const e = engineFor(at(1));
    e.play();
    const { left } = run(e, 200, Object.fromEntries(levels.map((level, k) => [100 + k, () => e.setSong(at(level))])));
    const own = jump(left, 60 * 128, 99 * 128), there = jump(left, 99 * 128, 110 * 128);
    assert.ok(there < own * 1.5, `${levels}: ${(there / own).toFixed(1)} times the tone's own`);
  }
});

test('playing from the middle of a slide goes on from there', () => {
  const s = song([track(1)], { 1: [[0, 4, A3, 1, { slide: 12 }]] });
  const turns = (x, from, to) => { let n = 0; for (let i = Math.round(from) + 1; i < to; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return (n * RATE) / (to - from); };
  const { left } = played(s, 2, 2 * PPQ);
  const start = turns(left, 0, BEAT * 0.2), end = turns(left, BEAT * 1.8, BEAT * 2);
  assert.ok(Math.abs(start - 220 * 2 ** 0.525) < 12, String(start));
  assert.ok(Math.abs(end - 220 * 2 ** 0.975) < 12, String(end));
  assert.equal(peak(played(s, 3, 2 * PPQ).left, 2 * BEAT + 0.03 * RATE), 0, 'and it ends where it is written');
});

test('the limiter is last, and can be turned off', () => {
  const loud = { mix: { volume: 12 } };
  const most = (limiter) => peak(played(song([track(1, loud), track(2, loud)], hold, { master: { ...strip(), limiter } }), 2).left);
  assert.ok(most({ on: true, ceiling: -1 }) <= 10 ** (-1 / 20) && most({ on: true, ceiling: -1 }) > 0.85);
  assert.ok(most({ on: false, ceiling: -1 }) > 1);
});

test('what is played live has voices of its own, and the meter keeps the highest peak', () => {
  const s = song([track(1)], { 1: Array.from({ length: 16 }, (_, i) => [0, 4, 40 + i, 0.2]) });
  const e = engineFor(s);
  e.play();
  run(e, 100);
  for (let i = 0; i < 20; i++) e.liveOn(1, i, 90 + i, 0.1);
  run(e, 10);
  assert.equal(e.tracks[0].song.playing, 16);
  assert.equal(e.tracks[0].live.playing, 16);
  for (let i = 0; i < 20; i++) e.liveOff(1, i);
  assert.equal(e.tracks[0].live.playing, 0);
  e.liveOn(99, 1, 60, 1); // a track that is not there
  const { left } = run(e, 200);
  assert.ok(e.tracks[0].peak >= peak(left) * 0.99);
});

// ---- the same every time

test('the same song is the same to the last bit, whatever was played before', () => {
  const s = bigSong(), blocks = beats(10);
  const first = engineFor(s);
  first.play();
  const a = run(first, blocks);
  assert.ok(peak(a.left) > 0.1 && peak(a.left) <= 10 ** (-1 / 20) && a.left.every(Number.isFinite));
  const second = engineFor(s);
  second.liveOn(2, 1, 60, 1);
  run(second, 333); // it has been on for a while, and something was played
  second.play(3 * PPQ);
  run(second, 200);
  second.play();
  run(second, 1); // the block that fades out
  const b = run(second, blocks);
  assert.deepEqual(b.left, a.left);
  assert.deepEqual(b.right, a.right);
});

test('a track sounds the same to the last bit with or without the others', () => {
  const s = bigSong({ returns: { reverb: strip({ mix: { mute: true } }), delay: strip({ mix: { mute: true } }) }, master: { ...strip(), limiter: { on: false, ceiling: -1 } } });
  const only = (id) => { const c = structuredClone(s); for (const t of c.tracks) t.mix.solo = t.id === id; return played(c, 8).left; };
  const alone = (id) => played({ ...structuredClone(s), tracks: s.tracks.filter((t) => t.id === id) }, 8).left;
  for (const id of [1, 4, 5]) assert.deepEqual(only(id), alone(id));
});

test('a song that has rung out leaves nothing to work on', () => {
  const { tiny } = require('./tiny.js');
  const s = bigSong(), e = engineFor(s);
  e.play(14 * PPQ);
  run(e, beats(4));
  run(e, beats(120));
  assert.deepEqual(tiny(e.tracks.map((t) => [t.song, t.live, t.formant, t.slots, t.L])), []);
  assert.deepEqual(tiny([e.returns, e.master, e.limiter]), []);
});

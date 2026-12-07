'use strict';
// SoundFonts (soundfont.js), with files that are made here (sf2.js). What an instrument becomes is played by the engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const Font = require('../src/soundfont.js');
const Presets = require('../src/presets.js');
const WAV = require('../src/wav.js');
const Song = require('../src/song.js');
const { MOST } = require('../src/engine/song.js');
const { MOST_PART } = require('../../../main/files.js');
const { prepare } = require('../src/engine/recorded.js');
const { Sampler } = require('../src/engine/sampler.js');
const { Drums } = require('../src/engine/drums.js');
const { Envelope } = require('../src/engine/envelope.js');
const { makeFont, reader, keys, strengths } = require('./sf2.js');
const { RATE, rms, dB, jump, play, tone: levelAt } = require('./engine/listen.js');

const tone = (hz, length = 22050, rate = RATE, level = 0.5) => Float32Array.from({ length }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / rate));
const opened = async (font) => { const file = makeFont(font), read = reader(file); return { file, read, font: await Font.open(read, file.length) }; };
// A font with one preset and one instrument.
const simple = (zones, samples, more = {}) => ({ presets: [{ name: 'One', zones: [{ to: 0 }], ...more }], instruments: [{ name: 'I', zones }], samples });
const made = async (zones, samples, more) => { const { font, read } = await opened(simple(zones, samples, more)); return { font, read, ...Font.instrument(font, 0) }; };
const zonesOf = ({ instrument }) => instrument.sampler.zones;
// Its layers of strength: [[to, zones]], one when it has only zones.
const layersOf = ({ instrument: { sampler } }) => (sampler.layers || [{ to: 1, zones: sampler.zones }]).map(({ to, zones }) => [to, zones]);
// How a key sounds in the engine, as strong as can be or as `strength` says.
async function hear({ font, read, sounds, instrument }, key, seconds, strength = 1) {
  const ready = new Map(await Promise.all(sounds.map(async (sound, i) => [i + 1, prepare(await Font.soundOf(font, read, sound))])));
  const sampler = new Sampler(RATE, ready, instrument.sampler);
  return play(sampler, seconds, [[0, () => sampler.noteOn(1, key, strength, 5)]]).left;
}
// A font with one drum kit.
const kitOf = async (zones, samples) => { const { font, read } = await opened(simple(zones, samples, { bank: 128 })); return { font, read, ...Font.kit(font, 0) }; };
const padsOf = ({ instrument }) => instrument.drums.pads;
// How a drum sounds in the engine, by its place in the kit.
async function hearDrum({ font, read, sounds, instrument }, place, seconds, strength = 1) {
  const ready = new Map(await Promise.all(sounds.map(async (sound, i) => [i + 1, prepare(await Font.soundOf(font, read, sound))])));
  const drums = new Drums(RATE, ready, instrument.drums), block = { render(L, R, from, to) { if (from === 0) drums.move(0, 0); drums.render(L, R, from, to); } };
  return play(block, seconds, [[0, () => drums.noteOn(1, place, strength, 5, 10, 0)]]).left;
}

test('what is in it is listed, in the order of its banks and programs, without reading the sounds', async () => {
  const zones = [{ to: 0 }];
  const { font, read, file } = await opened({
    name: 'My font  \t2', presets: [{ name: 'Standard kit', bank: 128, zones }, { name: 'Violin', program: 40, zones }, { name: 'Piano\u0001 1', zones }, { name: '', program: 3, bank: 2, zones }],
    instruments: [{ name: 'I', zones }], samples: [{ name: 'a', data: tone(440, 400000) }],
  });
  assert.equal(font.name, 'My font 2');
  assert.deepEqual(font.presets.map(({ name, bank, program, index }) => [name, bank, program, index]), [['Piano 1', 0, 0, 2], ['Violin', 0, 40, 1], ['Preset 4', 2, 3, 3], ['Standard kit', 128, 0, 0]]);
  assert.ok(read.bytes < 2000 && file.length > 800000, read.bytes + ' bytes were read');
});

test('a sound is read as it is, also in pieces, and only the ones the instrument plays', async () => {
  const a = tone(440, 5000), b = tone(330, 7001);
  const one = await made([{ set: [keys(0, 127)], to: 1 }], [{ name: 'a', data: a }, { name: 'Flute C4', data: b, rate: 22050 }]);
  assert.deepEqual(one.sounds, [{ name: 'Flute C4.wav', rate: 22050, length: 7001, sides: [5046] }]);
  one.read.bytes = 0;
  const doc = await Font.soundOf(one.font, one.read, one.sounds[0]);
  assert.deepEqual([doc.sr, doc.chs.length, doc.chs[0].length, one.read.bytes, Font.bytesOf(one.sounds[0])], [22050, 1, 7001, 14002, 28004]);
  assert.ok(doc.chs[0].every((x, i) => Math.abs(x - b[i]) < 1e-4));
  // Saved and opened again, each sample is as it was in the font.
  const loudest = Float32Array.from([1, -1, 0.5, -0.5, 0]), full = await made([{ to: 0 }], [{ name: 'full', data: loudest }]), [ch] = (await Font.soundOf(full.font, full.read, full.sounds[0])).chs;
  assert.deepEqual([...WAV.floatToInt16(ch)], [...loudest].map((x) => Math.round(x * 32767)));
  assert.ok(Font.PIECE <= MOST_PART && Font.MOST_TABLES <= MOST_PART, 'the main process reads that much at a time');
  const { PIECE } = Font, long = Float32Array.from({ length: PIECE / 2 + 100 }, (_, i) => (i % 1000) / 1000), two = await made([{ to: 0 }], [{ name: 'long', data: long }]);
  const whole = (await Font.soundOf(two.font, two.read, two.sounds[0])).chs[0];
  for (const i of [0, 999, PIECE / 2 - 1, PIECE / 2, PIECE / 2 + 99]) assert.ok(Math.abs(whole[i] - long[i]) < 1e-4, String(i));
});

test('each key plays its own sound at its own pitch', async () => {
  const samples = [{ name: 'low', data: tone(220), root: 57 }, { name: 'high', data: tone(880), root: 80, cents: -50 }, { name: 'odd', data: tone(440), root: 255 }];
  const one = await made([
    { set: [keys(0, 59)], to: 0 }, { set: [keys(60, 90), [51, 1], [52, 25]], to: 1 }, { set: [keys(91, 127), [58, 100], [51, -12]], to: 2 },
  ], samples);
  assert.deepEqual(zonesOf(one).map(({ sound, low, high, root, tune }) => [sound, low, high, root, Math.round(tune)]), [[1, 0, 59, 57, 0], [2, 60, 90, 79, -25], [3, 91, 127, 112, 0]]);
  // As the engine plays it: the second one is a semitone and 25 cents, less 50 cents, higher than it was recorded.
  for (const [key, hz] of [[57, 220], [45, 110], [80, 880 * 2 ** (0.75 / 12)], [112, 440]]) {
    const left = await hear(one, key, 0.25), level = (freq) => levelAt(left, freq, 1000, 10000);
    assert.ok(level(hz) > 0.2, 'key ' + key + ': ' + level(hz));
  }
});

test('a scale of its own: the same pitch on every key, or smaller steps', async () => {
  const one = await made([{ set: [keys(40, 43), [56, 0]], to: 0 }, { set: [keys(60, 62), [56, 50]], to: 0 }], [{ name: 'a', data: tone(440), root: 60 }]);
  assert.deepEqual(zonesOf(one).map(({ low, high, root, tune }) => [low, high, root + tune * -0.01]),
    [[40, 40, 40], [41, 41, 41], [42, 42, 42], [43, 43, 43], [60, 60, 60], [61, 61, 60.5], [62, 62, 61]]);
});

test('what the first zone and the preset say is added, and they only make the ranges smaller', async () => {
  const { font } = await opened({
    presets: [{ name: 'P', zones: [{ set: [[51, 2]] }, { set: [keys(20, 80), [52, 10], [58, 10], [48, 100]], to: 0 }, { set: [keys(81, 100)], to: 0 }] }],
    instruments: [{ name: 'I', zones: [{ set: [[51, 5], [48, 50]] }, { set: [keys(0, 50)], to: 0 }, { set: [keys(51, 127), [51, 7]], to: 0 }] }],
    samples: [{ name: 'a', data: tone(440), root: 60 }],
  });
  const zones = zonesOf(Font.instrument(font, 0));
  assert.deepEqual(zones.map(({ low, high, root, tune }) => [low, high, root + tune * -0.01]), [[20, 50, 60 - 7.1], [51, 80, 60 - 9.1], [81, 100, 60 - 9]]);
  assert.deepEqual(zones.map(({ level }) => Math.round(10 * dB(level)) / 10), [-4, -4, 0], '10 dB there is 4 dB, as it was on the sound cards');
});

// Kajiba's docs/wave-layers.md: where what a key plays changes with the strength, a layer begins.
test('with several for a key, each strength is a layer, and a usual note plays the one for a usual strength, or else the nearest', async () => {
  const samples = [['soft', 200], ['usual', 400], ['hard', 800]].map(([name, hz]) => ({ name, data: tone(hz), root: 60 }));
  const one = await made([
    { set: [keys(0, 99), strengths(0, 60)], to: 0 }, { set: [keys(0, 99), strengths(61, 110)], to: 1 }, { set: [keys(0, 99), strengths(111, 127)], to: 2 },
    { set: [keys(100, 127), strengths(0, 20)], to: 0 }, { set: [keys(100, 127), strengths(112, 127)], to: 2 },
  ], samples);
  assert.deepEqual([one.sounds.map(({ name }) => name), layersOf(one).map(([to, zones]) => [to, zones.map(({ low, high, sound }) => [low, high, sound])])], [['soft.wav', 'usual.wav', 'hard.wav'], [
    [0.48, [[0, 127, 1]]], // up to 60 of 127; the two parts for the keys play the same recording at the same pitch, so they are one zone
    [0.53, [[0, 99, 2], [100, 127, 1]]], // up to 66: from 67 the hard one is nearer for the high keys
    [0.88, [[0, 99, 2], [100, 127, 3]]], // up to 110, with the usual 100 of 127, which is 80 % (a usual note)
    [1, [[0, 127, 3]]],
  ]]);
  assert.deepEqual(one.layersLeft, { soft: 0, hard: 0, all: false }, 'all of them had room');
  // As the engine plays them: each strength the recording for it, at the key's pitch.
  for (const [key, strength, base] of [[60, 0.3, 200], [60, 0.8, 400], [60, 1, 800], [100, 0.5, 200], [100, 0.6, 800], [100, 0.8, 800]]) {
    const left = await hear(one, key, 0.25, strength), level = (hz) => levelAt(left, hz * 2 ** ((key - 60) / 12), 1000, 10000);
    const others = [200, 400, 800].filter((hz) => hz !== base);
    assert.ok(others.every((hz) => level(base) > 10 * level(hz)), `key ${key} at ${strength}: ${level(base)} beside ${others.map(level)}`);
  }
  // Two at once that are as loud and in tune: the first of them, in one layer.
  const both = await made([{ to: 1 }, { to: 0 }], samples);
  assert.deepEqual([both.sounds.map(({ name }) => name), layersOf(both).length], [['usual.wav'], 1]);
  // A zone has its own level and pitch, and the rest of a sampler is the same for all of them: parts of one recording that differ in
  // pan or filter play the same, and are one layer; in level or tuning they are not (UX review 2026-12-07-4, M3).
  const twoOf = async (...sets) => layersOf(await made(sets.map((set, i) => ({ set: [keys(0, 127), strengths(...[[0, 60], [61, 127]][i]), ...set], to: 1 })), samples)).length;
  assert.deepEqual([await twoOf([[17, -250], [8, 3000]], []), await twoOf([[48, 60]], []), await twoOf([[52, 30]], [])], [1, 2, 2]);
});

test('a layer that no strength would play is left out, and a usual note plays the one for 100 of 127', async () => {
  const samples = ['a', 'b', 'c', 'd'].map((name, i) => ({ name, data: tone(200 * (i + 1)) }));
  const tops = async (...ranges) => layersOf(await made(ranges.map(([low, high], to) => ({ set: [keys(0, 127), strengths(low, high)], to })), samples)).map(([to, [zone]]) => [to, zone.sound]);
  // 99 is 79.6 %, which would be 80 %: then a usual note would play it.
  assert.deepEqual(await tops([0, 99], [100, 127]), [[0.79, 1], [1, 2]]);
  assert.deepEqual(await tops([0, 100], [101, 127]), [[0.8, 1], [1, 2]]);
  // 103 and 104 are both 83 %: the one up to 104 is never played, and is not there.
  assert.deepEqual(await tops([0, 100], [101, 103], [104, 104], [105, 127]), [[0.8, 1], [0.83, 2], [1, 3]]);
  assert.deepEqual([0, 50, 100, 113.5, 127].map((velocity) => Math.round(Font.strengthOf(velocity) * 1000) / 1000), [0, 0.4, 0.8, 0.9, 1]);
});

test('of several at once, it is the loudest, or one in tune that is nearly as loud', async () => {
  const samples = ['first', 'second', 'third'].map((name, i) => ({ name, data: tone(200 + i), root: 60 })), QUIETER = 48, COARSE = 51, ROOT = 58;
  const chosen = async (zones, more, given = samples) => (await made(zones.map((set, to) => ({ set, to })), given, more)).sounds.map(({ name }) => name.replace('.wav', '')).join();
  // 100 there is 4 dB, and 150 is 6 dB.
  assert.equal(await chosen([[[QUIETER, 100]], []]), 'second', 'the loudest');
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 100]], []]), 'third', 'of two in tune, the first in the file is not always the loudest');
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 100]]]), 'second', 'in tune, and 4 dB less');
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 250]]]), 'first', 'in tune, but 10 dB less');
  assert.equal(await chosen([[[COARSE, 12]], []]), 'second', 'in tune before an octave');
  assert.equal(await chosen([[[COARSE, 7]], [[COARSE, -12]]]), 'second', 'an octave before a fifth');
  assert.equal(await chosen([[[ROOT, 53]], []]), 'second', 'another root makes another tone as well');
  assert.equal(await chosen([[[ROOT, 53], [COARSE, -7]], []]), 'first', 'unless it is tuned back');
  // A sample's own correction of its pitch tunes it too.
  const FINE = 52, corrected = samples.map((one, i) => (i ? one : { ...one, cents: 80 }));
  assert.equal(await chosen([[], [[QUIETER, 100]]], undefined, corrected), 'second', 'a sample that is 80 cents off');
  assert.equal(await chosen([[[FINE, -80]], [[QUIETER, 100]]], undefined, corrected), 'first', 'and one that the zone tunes back');
  // A tone that goes on as long as the key is held, before a short one that is only its beginning (an organ and its click).
  const SUSTAIN = 37, LOOPS = 54, held = [[QUIETER, 100], [LOOPS, 1]], looped = samples.map((one) => ({ ...one, loop: [0, 22000] }));
  const kept = async (zones, more) => (await made(zones.map((set, to) => ({ set, to })), looped, more)).sounds[0].name.replace('.wav', '');
  assert.equal(await kept([[], held]), 'second');
  assert.equal(await kept([[[LOOPS, 1], [SUSTAIN, 960]], held]), 'second', 'one that falls away is short, also with a loop');
  assert.equal(await kept([[], [...held, [COARSE, 7]]]), 'first', 'in tune before held');
  assert.equal(await kept([[], [[QUIETER, 250], [LOOPS, 1]]]), 'first', 'not when it is much weaker');
  // Of a drum in a kit it is the loudest, since drums are often tuned to something else on purpose.
  const drum = async (zones, given = samples) => (await kitOf(zones.map((set, to) => ({ set, to })), given)).sounds[0].name.replace('.wav', '');
  assert.equal(await drum([[], held], looped), 'first', 'not held before loud');
  assert.equal(await drum([[[COARSE, 7]], [[QUIETER, 100]]]), 'first');
  assert.equal(await drum([[[QUIETER, 100]], [[COARSE, 7]]]), 'second');
});

test('a tone that the other envelope keeps higher or lower is played where it stays', async () => {
  // Tuned a fifth down, and the envelope lifts it up again, so that each tone begins with a slide.
  const PITCH = 7, SUSTAIN = 29, samples = [{ name: 'Ocarina', data: tone(440), root: 69, loop: [0, 22000] }];
  const tuneOf = async (set) => { const [{ root, tune }] = zonesOf(await made([{ set, to: 0 }], samples)); return Math.round(100 * root - tune); };
  assert.equal(await tuneOf([[51, -7], [PITCH, 700]]), 6900, 'it stays at the top');
  assert.equal(await tuneOf([[51, -7], [PITCH, 700], [SUSTAIN, 1000]]), 7600, 'it falls all the way');
  assert.equal(await tuneOf([[PITCH, 400], [SUSTAIN, 250]]), 6600, 'it stays at three quarters');
  const one = await made([{ set: [[51, -7], [PITCH, 700]], to: 0 }], samples), left = await hear(one, 69, 0.25);
  assert.ok(levelAt(left, 440, 1000, 10000) > 0.2 && levelAt(left, 440 * 2 ** (-7 / 12), 1000, 10000) < 0.02);
  // What it does to the tone also says which one is in tune.
  const two = await made([{ set: [[51, 5]], to: 0 }, { set: [[51, -7], [PITCH, 700], [48, 100]], to: 1 }], [...samples, { name: 'second', data: tone(440), root: 69 }]);
  assert.deepEqual(two.sounds.map(({ name }) => name), ['second.wav']);
});

test('left and right are one sound with two channels, however the file says it', async () => {
  const left = tone(300, 5000), right = tone(500, 4800);
  const linked = [{ name: 'Piano C4 (R)', data: right, link: 1, type: 2 }, { name: 'Piano C4 (L)', data: left, link: 0, type: 4 }];
  const panned = [{ name: 'Choir-R', data: right }, { name: 'Choir-L', data: left }];
  for (const [samples, name] of [[linked, 'Piano C4.wav'], [panned, 'Choir.wav']]) {
    const one = await made([{ set: [[17, 500]], to: 0 }, { set: [[17, -500]], to: 1 }], samples);
    assert.deepEqual(one.sounds, [{ name, rate: RATE, length: 4800, sides: [4846, 0] }]);
    const { chs } = await Font.soundOf(one.font, one.read, one.sounds[0]);
    assert.ok(chs.length === 2 && chs[0].every((x, i) => Math.abs(x - left[i]) < 1e-4) && chs[1].every((x, i) => Math.abs(x - right[i]) < 1e-4));
    assert.equal(zonesOf(one).length, 1);
  }
  // One side alone, or two that are not tuned the same, are no pair.
  assert.equal((await made([{ to: 0 }], linked)).sounds[0].sides.length, 1);
  assert.equal((await made([{ set: [[17, 500]], to: 0 }, { set: [[17, -500], [52, 5]], to: 1 }], panned)).sounds[0].sides.length, 1);
  assert.equal((await made([{ set: [[17, 100]], to: 0 }, { set: [[17, -100]], to: 1 }], panned)).sounds[0].sides.length, 1);
});

test('a loop goes round without a click, and the parts of a sample are where the file says', async () => {
  const samples = [{ name: 'a', data: tone(441, 44100), root: 69, loop: [10000, 40000] }]; // 100 samples in each turn of the wave
  const one = await made([{ set: [[54, 1]], to: 0 }], samples);
  assert.deepEqual(zonesOf(one)[0].loop, { on: true, start: 10000, end: 40000, fade: 0 });
  assert.deepEqual(zonesOf(await made([{ to: 0 }], samples))[0].loop.on, false);
  assert.deepEqual(zonesOf(await made([{ set: [[54, 3]], to: 0 }], samples))[0].loop.on, true, 'also one that ends when the key is let go');
  // It starts 5000 in, ends 32768 and 100 before its end, and the loop is 200 and 300 later.
  const moved = await made([{ set: [[54, 1], [0, 5000], [12, -1], [1, 22768], [2, 200], [3, -10000]], to: 0 }], samples);
  assert.deepEqual([moved.sounds, zonesOf(moved)[0].loop], [[{ name: 'a.wav', rate: RATE, length: 44100 - 5000 - 10000, sides: [5000] }], { on: true, start: 5200, end: 25000, fade: 0 }]);
  // A loop that is not in it is none.
  for (const set of [[[2, -10001]], [[3, 5000]], [[2, 30000]]]) assert.equal(zonesOf(await made([{ set: [[54, 1], ...set], to: 0 }], samples))[0].loop.on, false, String(set));
  const left = await hear(one, 69, 3), usual = jump(left, 3000, 6000);
  assert.ok(jump(left, 3000) < 1.02 * usual && rms(left, 120000) > 0.1, jump(left, 3000) + ' and ' + usual);
});

test('the volume falls as fast as the file says', async () => {
  const cents = (s) => Math.round(1200 * Math.log2(s)), samples = [{ name: 'a', data: tone(440) }];
  const shape = async (...set) => (await made([{ set, to: 0 }], samples)).instrument.sampler.volumeEnvelope;
  assert.deepEqual(await shape(), { attack: 0, decay: 0, sustain: 1, release: 0 }, 'as it is with nothing said');
  const one = await shape([34, cents(0.5)], [36, cents(2)], [37, 1000], [38, cents(1)]);
  assert.ok(Math.abs(one.attack - 0.5) < 0.01 && one.sustain === 0, JSON.stringify(one));
  // After half a second of the decay it is 25 dB down, as 100 dB in 2 s is, and after half a second of the release 50 dB.
  const env = new Envelope(RATE), run = (time) => { let x = 0; for (let i = 0; i < time * RATE; i += 16) x = env.advance(16, one); return x; };
  env.start();
  run(one.attack + 0.001);
  const top = env.value;
  assert.ok(Math.abs(dB(run(0.5) / top) + 25) < 1);
  env.start();
  run(one.attack + 0.001);
  const there = env.value;
  env.release();
  assert.ok(Math.abs(dB(run(0.5) / there) + 50) < 1);
  // A sustain 20 dB down is reached after a fifth of that time. And what is far too long is as long as it can be.
  const two = await shape([35, cents(0.25)], [36, cents(5)], [37, 200]);
  assert.ok(Math.abs(two.sustain - 0.1) < 1e-6 && Math.abs(two.decay - 1.25) < 0.01, JSON.stringify(two));
  assert.deepEqual(await shape([34, 32767], [36, 32767], [37, 1000], [38, 32767]), { attack: 10, decay: 10, sustain: 0, release: 10 });
});

test('the filter is as the file says, and an open one is open', async () => {
  const samples = [{ name: 'a', data: tone(440) }], filter = async (...set) => (await made([{ set, to: 0 }], samples)).instrument.sampler.filter;
  assert.deepEqual(await filter(), { type: 'low', cutoff: 20000, resonance: 0, envelope: 0, keyTrack: 0 });
  assert.deepEqual(await filter([9, 100]), await filter(), 'what is open has no resonance');
  const one = await filter([8, 9000], [9, 60], [11, 2400]);
  assert.ok(Math.abs(one.cutoff - 1480) < 2 && one.envelope === 2 && one.resonance > 0.6 && one.resonance < 0.7, JSON.stringify(one));
  assert.ok(Math.abs((await filter([8, 9000])).resonance - 0.3) < 0.01, 'none is as flat as it can be');
});

test('a drum kit is a kit of drums: one for each key, with its own sound, pitch, level, pan, filter and choke', async () => {
  const zones = [
    { set: [keys(36, 36), [58, 36]], to: 0 },
    { set: [keys(38, 38), [58, 38], [17, -250], [48, 60]], to: 1 }, // to the left, and 2.4 dB down
    { set: [keys(42, 42), [58, 42], [57, 3], [8, 9000], [9, 60]], to: 2 }, // a dull closed hat, which an open one stops
    { set: [keys(44, 44), [58, 42], [57, 9]], to: 2 }, // two semitones up, and in another group
    { set: [keys(46, 46), [57, 3]], to: 2 }, // the sound's own root is 42
  ];
  const samples = [{ name: 'Kick', data: tone(60), root: 36 }, { name: 'Snare', data: tone(200), root: 38 }, { name: 'Hat', data: tone(8000), root: 42 }];
  const kit = await kitOf(zones, samples), pads = padsOf(kit);
  assert.deepEqual(pads.map(({ name, source, clip, choke, tune }) => [name, source, clip.sound, choke, tune]), [
    ['Kick', 'sound', 1, 0, 0], ['Snare', 'sound', 2, 0, 0], ['Hat', 'sound', 3, 1, 0], ['Pedal Hi-Hat', 'sound', 3, 2, 2], ['Open Hi-Hat', 'sound', 3, 1, 4], // the hats that their keys are
  ]);
  assert.deepEqual(kit.sounds.map(({ name, length }) => [name, length]), [['Kick.wav', 22050], ['Snare.wav', 22050], ['Hat.wav', 22050]]);
  assert.deepEqual([pads[1].pan, Math.round(10 * pads[1].volume) / 10, pads[0].volume, pads[0].pan], [-0.5, -2.4, 0, 0]);
  assert.deepEqual(pads[0].filter, { type: 'low', cutoff: 20000, resonance: 0 });
  assert.ok(Math.abs(pads[2].filter.cutoff - 1480) < 2 && pads[2].filter.resonance > 0.6 && pads[2].filter.resonance < 0.7, JSON.stringify(pads[2].filter));
  assert.deepEqual(kit.left, []);
  // The filter of one drum is not the others': the open hat is bright, and the closed one is dull.
  const open = levelAt(await hearDrum(kit, 4, 0.25), 8000 * 2 ** (4 / 12), 1000, 10000), closed = levelAt(await hearDrum(kit, 2, 0.25), 8000, 1000, 10000);
  assert.ok(open > 0.2 && closed < 0.1 * open, open + ' and ' + closed);
  // It is a kit for a drum track, which a song can have and save.
  const { song, id } = Song.addTrack(Song.blank(4), 'drums'), loaded = Presets.load(song, id, 'font:x', Presets.withSounds('drums', kit.instrument, (n) => n + 10));
  assert.deepEqual(Song.padsOf(Song.trackOf(loaded, id)).map((pad) => pad.clip.sound), [11, 12, 13, 13, 13]);
  assert.ok(Presets.isAs(Song.trackOf(loaded, id), kit.instrument));
  assert.deepEqual(Song.read(JSON.parse(JSON.stringify(loaded))), loaded);
});

// As in GeneralUser GS: its 808 kit (program 25) calls its drums after its recordings, and its orchestra's kit (48) has timpani
// where a usual kit has toms.
test('a drum whose name says no kind of drum, or only a hat, is called what General MIDI has on its key, except in the orchestra\'s and the effects\' kits', async () => {
  const recorded = ['WhiteNoiseWave', 'Standard Snare 1', 'Sine', 'TR-808 Hat 3', 'TR-808 Cymbal'];
  const zones = [28, 38, 41, 46, 49].map((key, i) => ({ set: [keys(key, key)], to: i })), samples = recorded.map((name) => ({ name, data: tone(200, 1000) }));
  const kitIn = async (program) => { const { font } = await opened(simple(zones, samples, { bank: 128, program })); return Font.kit(font, 0); };
  const kit = await kitIn(25);
  assert.deepEqual(padsOf(kit).map(({ name }) => name), ['WhiteNoiseWave', 'Standard Snare 1', 'Low Floor Tom', 'Open Hi-Hat', 'Crash Cymbal 1']);
  assert.deepEqual(kit.sounds.map(({ name }) => name), recorded.map((name) => name + '.wav'), 'the sounds keep the names of the recordings');
  for (const program of [48, 56]) assert.deepEqual(padsOf(await kitIn(program)).map(({ name }) => name), recorded, 'program ' + program);
});

test('each drum rings as long as the file lets it, and one that goes round is played out into its sound', async () => {
  const cents = (s) => Math.round(1200 * Math.log2(s)), round = (sample) => ({ name: sample, data: tone(441, 4410), root: 69, loop: [400, 4400] }); // 100 samples in each turn
  const zones = [
    { set: [keys(36, 36)], to: 0 }, // plays to its end
    { set: [keys(37, 37), [36, cents(1)], [37, 1000]], to: 0 }, // falls 100 dB in a second, and 40 dB in 0.4 s
    { set: [keys(38, 38), [54, 1], [36, cents(2)], [37, 960]], to: 1 }, // goes round, and falls
    { set: [keys(39, 39), [54, 1], [38, cents(2)]], to: 2 }, // goes round and never falls: it is held for a second, and let go
    { set: [keys(40, 40), [54, 1], [36, cents(100)], [37, 1000]], to: 3 }, // would ring very long
    { set: [keys(41, 41), [54, 1], [36, cents(0.5)], [37, 1000]], to: 1 }, // the same sound as 38, and shorter
  ];
  const kit = await kitOf(zones, [{ name: 'Thud', data: tone(100, 44100) }, round('A'), round('B'), round('C')]), pads = padsOf(kit);
  assert.deepEqual(pads.map(({ envelope: { attack, hold, decay } }) => [attack, hold, Math.round(1000 * decay) / 1000]), [[0, 10, 30], [0, 0, 0.4], [0, 0, 0.8], [0, 1, 0.8], [0, 0, 30], [0, 0, 0.2]]);
  // The one that plays to its end is as loud at its end as the recording is.
  const thud = await hearDrum(kit, 0, 1.1), level = (s) => dB(rms(thud, s * RATE, (s + 0.05) * RATE));
  assert.ok(Math.abs(level(0.9) - level(0.1)) < 0.2, level(0.1) + ' and ' + level(0.9));
  // As long as it takes to fall 60 dB, and at most ten seconds.
  assert.deepEqual(kit.sounds.map(({ name, length }) => [name, length]), [['Thud.wav', 44100], ['A.wav', 52920], ['B.wav', 97020], ['C.wav', 441000]]);
  const { chs: [a] } = await Font.soundOf(kit.font, kit.read, kit.sounds[1]);
  assert.ok(a.length === 52920 && Math.abs(a[20000] - a[20000 - 4000]) < 1e-6 && a[a.length - 1] === 0 && Math.abs(a[a.length - 1000]) > 0, 'the loop goes on in it, and it ends softly');
  // The loop of 4410 samples is heard as a drum that falls, without a click, and is gone by the time it has fallen 60 dB.
  const left = await hearDrum(kit, 2, 1.5), at = (s) => dB(rms(left, s * RATE, (s + 0.05) * RATE));
  assert.ok(Math.abs(at(0.4) - at(0) + 20) < 2.5 && at(1.25) - at(0) < -55, [at(0), at(0.4), at(1.25)].join(' '));
  assert.ok(jump(a) <= 1.05 * jump(a, 1, 4400), 'no click where it goes round');
});

test('a drum whose loop is past the end of its other side does not go round, and plays to its end', async () => {
  const pair = [
    { name: 'Tom (R)', data: tone(500, 4800), link: 1, type: 2, loop: [400, 4700] },
    { name: 'Tom (L)', data: tone(300, 5000), link: 0, type: 4, loop: [400, 4900] },
  ];
  const kit = await kitOf([{ set: [keys(36, 36), [54, 1]], to: 0 }, { set: [keys(36, 36), [54, 1]], to: 1 }], pair), { envelope } = padsOf(kit)[0];
  assert.deepEqual(kit.sounds, [{ name: 'Tom.wav', rate: RATE, length: 4800, sides: [4846, 0] }]);
  assert.deepEqual([envelope.hold, envelope.decay], [10, 30], 'as a drum that plays to its end');
});

test('drums that would be too long together are played out shorter, and only those that go round', async () => {
  // Each one goes round and rings for longer than 10 s, and 64 of them would be 28 million samples.
  const samples = Array.from({ length: MOST.pads }, (_, i) => ({ name: 'Bell ' + i, data: tone(441, 4410), root: 69, loop: [400, 4400] }));
  const zones = samples.map((_, i) => ({ set: [keys(i, i), [54, 1], [36, 8000], [37, 1000]], to: i }));
  const ring = await kitOf(zones, samples);
  assert.equal(padsOf(ring).length, MOST.pads);
  assert.deepEqual([...new Set(ring.sounds.map(({ length }) => length))], [5 * RATE], 'half of 10 s is short enough');
  // Those that do not go round are as long as their recordings.
  const plain = await kitOf([...zones.slice(0, 40), { set: [keys(40, 40)], to: 40 }], [...samples.slice(0, 40), { name: 'Thud', data: tone(100, 30000) }]);
  assert.deepEqual([plain.sounds.length, plain.sounds[0].length, plain.sounds[40].length], [41, 10 * RATE, 30000], 'and these are short enough at 10 s');
});

test('of the groups of drums that stop each other, there is room for 16, and a drum in another one stops none', async () => {
  const zones = Array.from({ length: 17 }, (_, i) => ({ set: [keys(20 + i, 20 + i), [57, 100 + i]], to: 0 }));
  const kit = await kitOf(zones, [{ name: 'Hat', data: tone(8000, 1000) }]);
  assert.deepEqual(padsOf(kit).map(({ choke }) => choke), [...Array.from({ length: 16 }, (_, i) => i + 1), 0]);
});

test('a kit with more drums than a kit can have keeps the first of them, and says which are left', async () => {
  const zones = Array.from({ length: MOST.pads + 3 }, (_, i) => ({ set: [keys(61 + i, 61 + i)], to: 0 })); // above General MIDI's kinds of drums
  const kit = await kitOf(zones, [{ name: 'Drum', data: tone(200, 1000) }]);
  assert.deepEqual([padsOf(kit).length, kit.sounds.length, kit.left], [MOST.pads, 1, ['Drum 65', 'Drum 66', 'Drum 67']]);
  assert.deepEqual(padsOf(kit).slice(0, 2).map(({ name }) => name), ['Drum', 'Drum 2']);
});

// Kajiba's docs/wave-layers.md: a drum has a sound for each range of strengths, as a sampler has.
test('a drum with several for its key has a layer for each strength, and the rest of it is as a usual hit has it', async () => {
  const samples = [['Kick', 60], ['Soft', 200], ['Usual', 400], ['Hard', 800]].map(([name, hz]) => ({ name, data: tone(hz), root: name === 'Kick' ? 36 : 38 }));
  const zones = [
    { set: [keys(36, 36)], to: 0 },
    { set: [keys(38, 38), strengths(0, 60), [48, 60]], to: 1 }, // the soft one is 2.4 dB down, which the drum is not
    { set: [keys(38, 38), strengths(61, 110), [17, -250]], to: 2 }, // the usual one is to the left, and so is the drum
    { set: [keys(38, 38), strengths(111, 127), [52, 50]], to: 3 }, // the hard one is 50 cents up, which the drum is not
  ];
  const kit = await kitOf(zones, samples), pads = padsOf(kit), layered = pads[1];
  assert.deepEqual([pads[0].clip.sound, 'layers' in pads[0]], [1, false], 'a drum with one sound has no layers');
  assert.deepEqual([layered.layers.map(({ to, clip }) => [to, clip.sound]), 'clip' in layered], [[[0.48, 2], [0.88, 3], [1, 4]], false]);
  assert.deepEqual(kit.sounds.map(({ name }) => name), ['Kick.wav', 'Soft.wav', 'Usual.wav', 'Hard.wav']);
  assert.deepEqual([layered.pan, layered.volume, layered.tune], [-0.5, 0, 0]);
  assert.deepEqual(kit.layersLeft, { soft: 0, hard: 0, all: false });
  // As the engine plays it: each strength the recording for it.
  for (const [strength, base] of [[0.3, 200], [0.8, 400], [1, 800]]) {
    const left = await hearDrum(kit, 1, 0.25, strength), level = (hz) => levelAt(left, hz, 1000, 10000), others = [200, 400, 800].filter((hz) => hz !== base);
    assert.ok(others.every((hz) => level(base) > 10 * level(hz)), `${strength}: ${level(base)} beside ${others.map(level)}`);
  }
  // A kit for a drum track, which a song can have and save.
  const { song, id } = Song.addTrack(Song.blank(4), 'drums'), loaded = Presets.load(song, id, 'font:x', Presets.withSounds('drums', kit.instrument, (n) => n + 10));
  assert.deepEqual(Song.padsOf(Song.trackOf(loaded, id))[1].layers.map(({ clip }) => clip.sound), [12, 13, 14]);
  assert.ok(Presets.isAs(Song.trackOf(loaded, id), kit.instrument));
  assert.deepEqual(Song.read(JSON.parse(JSON.stringify(loaded))), loaded);
});

test('a drum\'s layers that play the same recording are one, since the rest of a drum is a usual hit\'s (UX review 2026-12-07-4, M3)', async () => {
  const samples = [['Snare', 400], ['Hard', 800]].map(([name, hz]) => ({ name, data: tone(hz), root: 38 }));
  // Soft hits play the snare softer and to the left, and usual hits as it is: in Wave they are one layer, up to where usual hits go.
  const kit = await kitOf([
    { set: [keys(38, 38), strengths(0, 60), [48, 60], [17, -250]], to: 0 },
    { set: [keys(38, 38), strengths(61, 110)], to: 0 },
    { set: [keys(38, 38), strengths(111, 127)], to: 1 },
  ], samples);
  assert.deepEqual(padsOf(kit)[0].layers.map(({ to, clip }) => [to, clip.sound]), [[0.88, 1], [1, 2]]);
  // When all of them play it, the drum has none.
  const one = await kitOf([[0, 60], [61, 110], [111, 127]].map(([low, high], i) => ({ set: [keys(38, 38), strengths(low, high), [48, 20 * i], [8, 9000 - 1000 * i]], to: 0 })), samples);
  assert.deepEqual([padsOf(one)[0].clip.sound, 'layers' in padsOf(one)[0], one.sounds.length], [1, false, 1]);
});

test('a kit has room for 512 sounds in its drums\' layers, and the drum with the most loses the one farthest from a usual hit\'s', async () => {
  // 64 drums with 9 layers each are 576 sounds: each loses its softest.
  const samples = Array.from({ length: 9 }, (_, i) => ({ name: 'Hit ' + i, data: tone(200 * (i + 1), 1000) }));
  const zones = Array.from({ length: MOST.pads }, (_, key) => samples.map((_, i) => ({ set: [keys(key, key), strengths(14 * i, i === 8 ? 127 : 14 * i + 13)], to: i }))).flat();
  const kit = await kitOf(zones, samples), counts = padsOf(kit).map((pad) => pad.layers.length);
  assert.deepEqual([counts.length, Math.min(...counts), Math.max(...counts), kit.layersLeft], [MOST.pads, 8, 8, { soft: MOST.pads, hard: 0, all: false }]);
  assert.deepEqual([padsOf(kit)[0].layers[0].clip.sound, kit.sounds.length, kit.sounds[0].name], [1, 8, 'Hit 1.wav'], 'the softest is not even read');
  assert.equal(Font.leftSaid(kit.layersLeft, true), 'A kit has room for 512 sounds, so 64 of the softest layers of its drums were left out');
  assert.equal(Font.leftSaid({ soft: 0, hard: 1 }, true), 'A kit has room for 512 sounds, so the hardest layer of a drum was left out');
  assert.equal(Font.leftSaid({ soft: 0, hard: 0, all: true }, true), 'It has more layers than Wave can read, so some of its drums play the sound of a usual hit at every strength');
  // Where a usual hit plays the softest, the hardest goes, and the one below it plays up to the hardest.
  const high = [[0, 100], ...Array.from({ length: 7 }, (_, i) => [101 + 3 * i, 103 + 3 * i]), [122, 127]];
  const hard = await kitOf(Array.from({ length: MOST.pads }, (_, key) => high.map(([low, top], i) => ({ set: [keys(key, key), strengths(low, top)], to: i }))).flat(), samples);
  assert.deepEqual([padsOf(hard)[0].layers.map(({ to }) => to), hard.layersLeft], [[0.8, 0.83, 0.85, 0.87, 0.89, 0.91, 0.94, 1], { soft: 0, hard: MOST.pads, all: false }]);
  // A few drums with more: only they lose any.
  const fewer = await kitOf(zones.slice(0, 9 * 3), samples);
  assert.deepEqual([padsOf(fewer).map((pad) => pad.layers.length), fewer.layersLeft], [[9, 9, 9], { soft: 0, hard: 0, all: false }]);
});

test('a drum with more layers than can be read plays a usual hit\'s sound at every strength, and the others keep theirs, as a kit opened before there were layers', async () => {
  // (Layers are other recordings: a drum's layers that play the same one are one.)
  const sample = ['a', 'b', 'c'].map((name) => ({ name, data: tone(200, 500) })), three = [[0, 40], [41, 90], [91, 127]].map(([low, high], i) => ({ set: [keys(38, 38), strengths(low, high)], to: i }));
  // Too many kinds of strengths to look for where they change, or too many parts to look at for each of them.
  const kinds = Array.from({ length: 128 }, (_, low) => Array.from({ length: 128 - low }, (_, i) => [low, low + i])).flat().slice(0, 1100);
  const parts = Array.from({ length: 9000 }, (_, i) => [1 + (i % 127), 1 + (i % 127)]);
  for (const ranges of [kinds, parts]) {
    const kit = await kitOf([...ranges.map(([low, high]) => ({ set: [keys(36, 36), strengths(low, high)], to: 0 })), ...three], sample), pads = padsOf(kit);
    assert.deepEqual([pads.length, 'layers' in pads[0], pads[1].layers.length, kit.layersLeft.all], [2, false, 3, true], ranges.length + ' parts');
  }
  // A drum there is no room for is not looked at, and says nothing about the others (code review 2026-12-07-5, note 1).
  const past = await kitOf([...Array.from({ length: MOST.pads }, (_, key) => ({ set: [keys(key, key)], to: 0 })), ...kinds.map(([low, high]) => ({ set: [keys(100, 100), strengths(low, high)], to: 0 }))], sample);
  assert.deepEqual([padsOf(past).length, past.left.length, past.layersLeft.all], [MOST.pads, 1, false]);
  // Each of many drums could be read, and not all of them together: the first have layers, and the last does not.
  const each = Array.from({ length: 20 }, (_, key) => Array.from({ length: 400 }, (_, i) => ({ set: [keys(key, key), strengths(1 + (i % 127), 1 + (i % 127))], to: i % 3 }))).flat();
  const many = await kitOf(each, sample), counts = padsOf(many).map((pad) => (pad.layers ? pad.layers.length : 1));
  assert.ok(counts.length === 20 && counts[0] > 1 && counts[19] === 1 && many.layersLeft.all, counts.join(' '));
  // Each look at a drum's parts is counted, the first too (security review 2026-12-07-5, note 2): 64 drums with 5,961 parts each, in
  // two ranges, are more than can be looked at together (three looks at each, and 55 drums have room for them), though each of them
  // could be. The 56th has room for two looks and not three, and is not refused.
  const twoEach = await kitOf(Array.from({ length: 5961 }, (_, i) => ({ set: [keys(0, MOST.pads - 1), strengths(i % 2 ? 1 : 64, i % 2 ? 63 : 127)], to: i % 2 })), sample);
  const twos = padsOf(twoEach).map((pad) => (pad.layers ? pad.layers.length : 1));
  assert.ok(twos.length === MOST.pads && twos[0] === 2 && twos[MOST.pads - 1] === 1 && twoEach.layersLeft.all, twos.join(' '));
});

test('it can be loaded as a preset, saved as one, and is checked as a song is', async () => {
  const one = await made([{ set: [keys(0, 59)], to: 0 }, { set: [keys(60, 127)], to: 1 }], [{ name: 'a', data: tone(440) }, { name: 'b', data: tone(440) }]);
  const { song, id } = Song.addTrack(Song.blank(4), 'sampler'), loaded = Presets.load(song, id, 'font:x', Presets.withSounds('sampler', one.instrument, (n) => n + 10));
  const track = Song.trackOf(loaded, id);
  assert.deepEqual(track.instrument.sampler.zones.map(({ sound }) => sound), [11, 12]);
  assert.ok(Presets.isAs(track, one.instrument));
  assert.deepEqual(Song.read(JSON.parse(JSON.stringify(loaded))), loaded);
  assert.equal(Presets.saved(track).sounds.length, 2);
});

test('a file that is not one, or not whole, says so', async () => {
  const good = makeFont(simple([{ to: 0 }], [{ name: 'a', data: tone(440, 1000) }])), open = (file) => Font.open(reader(file), file.length);
  for (const file of [Buffer.alloc(0), Buffer.alloc(11), Buffer.alloc(100), Buffer.from('RIFF....WAVEfmt ')]) await assert.rejects(open(file), /it is not a SoundFont/);
  await assert.rejects(open(good.subarray(0, 600)), /it has no sounds in it|it is not whole/);
  const without = Buffer.from(good);
  without.write('xxxx', without.indexOf('shdr'), 'latin1');
  await assert.rejects(open(without), /its table "shdr" is missing/);
  await assert.rejects(Font.open(async () => new Uint8Array(3), good.length), /it is not whole/);
  // Sounds that are in a sound card.
  for (const type of [0x8001]) {
    const { font } = await opened(simple([{ to: 0 }], [{ name: 'a', data: tone(440), type }]));
    assert.throws(() => Font.instrument(font, 0), /there is nothing in it that Wave can play/);
  }
  const { font } = await opened(simple([{ to: 0 }], [{ name: 'a', data: tone(440) }]));
  for (const index of [-1, 1, 5, NaN, undefined]) assert.throws(() => Font.instrument(font, index), /nothing in it/);
});

test('more than a sampler can have is refused, and so is what would take very long', async () => {
  // (Each at its own pitch: zones next to each other that play the same are one, IN_A_SOUNDFONT.same.)
  const each = Array.from({ length: 128 }, (_, key) => ({ set: [keys(key, key), [58, key]], to: 0 })), sample = [{ name: 'a', data: tone(440, 2000) }];
  assert.equal(zonesOf(await made(each, sample)).length, 128);
  assert.ok(MOST.zones >= 128);
  // Each of very many zones in the preset plays an instrument with very many.
  const many = Array.from({ length: 5000 }, () => ({ to: 0 })), { font } = await opened({ presets: [{ name: 'P', zones: many }], instruments: [{ name: 'I', zones: many }], samples: sample });
  const began = performance.now();
  assert.throws(() => Font.instrument(font, 0), /too many parts/);
  assert.ok(performance.now() - began < 2000);
  const names = Array.from({ length: 3000 }, (_, i) => ({ name: 'P' + i, zones: [{ to: 0 }] }));
  assert.equal((await opened({ presets: names, instruments: [{ name: 'I', zones: [{ to: 0 }] }], samples: sample })).font.presets.length, 2000);
});

test('a font is known by what is in it, and not by its name', async () => {
  const of = (name, more = {}) => opened({ name: 'F', presets: [{ name, zones: [{ to: 0 }] }], instruments: [{ name: 'I', zones: [{ to: 0 }] }], samples: [{ name: 'a', data: tone(440, 500) }], ...more });
  const [a, again, b] = [(await of('Piano')).font, (await of('Piano')).font, (await of('Flute')).font];
  assert.deepEqual([a.print === again.print, a.print === b.print, /^[0-9a-f]{16}$/.test(a.print)], [true, false, true]);
  const ids = (font) => Presets.list('sampler', [], '', font).filter(({ index }) => index !== undefined).map(({ id }) => id);
  assert.deepEqual([ids({ ...a, file: 'x.sf2' }), ids({ ...a, file: 'x.sf2' })[0] === ids({ ...b, file: 'x.sf2' })[0]], [ids({ ...again, file: 'y.sf2' }), false]);
});

test('the drum kits are a drum track\'s and the instruments a sampler\'s, and two with the same name are told apart', async () => {
  const zones = [{ to: 0 }], presets = [{ name: 'Grand piano', program: 0, zones }, { name: 'Grand piano', bank: 1, program: 3, zones }, { name: 'Flute', program: 5, zones }, { name: 'Standard', bank: 128, zones }, { name: 'Standard', bank: 128, program: 8, zones }, { name: 'Flute', bank: 128, program: 9, zones }];
  const { font } = await opened({ name: 'F', presets, instruments: [{ name: 'I', zones }], samples: [{ name: 'a', data: tone(440, 500) }] });
  const found = (kind, words = '') => Presets.list(kind, [], words, { ...font, file: 'x.sf2' }).filter(({ index }) => index !== undefined).map(({ name, note }) => [name, note]);
  assert.deepEqual(found('sampler'), [['Grand piano', '0:0'], ['Flute', ''], ['Grand piano', '1:3']]);
  assert.deepEqual(found('drums'), [['Standard', '128:0'], ['Standard', '128:8'], ['Flute', '']]);
  assert.deepEqual([found('sampler', 'standard'), found('synth')], [[], []]);
  assert.equal(Presets.list('drums', [], '', { ...font, file: 'x.sf2' })[0].group, 'SoundFont: F', 'first, as in a sampler');
});

test('a kit with nothing that can be played, or no kit at all, says so', async () => {
  for (const type of [0x8001, 0x11]) {
    const { font } = await opened(simple([{ set: [keys(36, 36)], to: 0 }], [{ name: 'a', data: tone(440), type }, { name: 'b', data: tone(440) }], { bank: 128 }));
    assert.throws(() => Font.kit(font, 0), type === 0x11 ? /its sounds are compressed/ : /there is nothing in it that Wave can play/);
  }
  const { font } = await opened(simple([{ to: 0 }], [{ name: 'a', data: tone(440) }], { bank: 128 }));
  for (const index of [-1, 1, NaN, undefined]) assert.throws(() => Font.kit(font, index), /nothing in it/);
});

test('compressed sounds are told as that, when it is opened or when one is chosen', async () => {
  const zones = [{ to: 0 }, { to: 1 }], of = (...types) => opened({ presets: [{ name: 'P', zones: [{ to: 0 }] }, { name: 'Q', program: 1, zones: [{ to: 1 }] }], instruments: [{ name: 'I', zones: zones.slice(0, 1) }, { name: 'J', zones: zones.slice(1) }], samples: types.map((type) => ({ name: 'a', data: tone(440, 500), type })) });
  await assert.rejects(of(0x11, 0x11), /its sounds are compressed \(\.sf3\), which Wave cannot read/);
  const { font } = await of(0x11, 1);
  assert.throws(() => Font.instrument(font, 0), /its sounds are compressed \(\.sf3\), which Wave cannot read/);
  assert.equal(Font.instrument(font, 1).sounds.length, 1);
});

test('what nothing can play is counted too, and takes neither time nor room', async () => {
  const all = (count, set, to = 0) => Array.from({ length: count }, () => ({ set, to })), sample = [{ name: 'a', data: tone(440, 2000) }], rom = [{ name: 'a', data: tone(440, 2000), type: 0x8001 }];
  const many = (count, zones) => ({ presets: [{ name: 'P', zones: Array.from({ length: count }, (_, to) => ({ to })) }], instruments: Array.from({ length: count }, () => ({ name: 'I', zones })) });
  const shared = { set: Array.from({ length: 200 }, (_, id) => [100 + id, 1]) };
  const fonts = {
    'a sound that is not in the file': [{ ...many(1, all(5000, [])), presets: [{ name: 'P', zones: all(5000, []) }], samples: rom }, /nothing in it that Wave can play/],
    'keys that never meet': [{ ...many(1, all(4000, [keys(60, 70)])), presets: [{ name: 'P', zones: all(4000, [keys(1, 9)]) }], samples: sample }, /too many parts/],
    'many instruments, with much that they share': [{ ...many(50, [shared, ...all(900, [])]), samples: rom }, /nothing in it that Wave can play/],
  };
  for (const [name, [given, why]] of Object.entries(fonts)) {
    const { font } = await opened(given), began = performance.now(), before = process.memoryUsage().heapUsed;
    assert.throws(() => Font.instrument(font, 0), why, name);
    assert.ok(performance.now() - began < 1000 && process.memoryUsage().heapUsed - before < 200e6, name + ': ' + Math.round(performance.now() - began) + ' ms');
  }
  // As small as a file can be: every other instrument has the same 20,000 zones, which are only there once.
  const file = makeFont({ presets: [{ name: 'P', zones: Array.from({ length: 200 }, (_, i) => ({ to: 2 * i })) }], instruments: Array.from({ length: 400 }, (_, i) => ({ name: 'I', zones: i ? [] : [shared, ...all(20000, [])] })), samples: rom });
  const rows = file.indexOf('inst', file.indexOf('pdta')) + 8;
  for (let i = 0; i < 400; i++) file.writeUInt16LE(i % 2 ? 20001 : 0, rows + 22 * i + 20);
  const font = await Font.open(reader(file), file.length), began = performance.now(), before = process.memoryUsage().heapUsed;
  assert.throws(() => Font.instrument(font, 0), /too many parts/);
  assert.ok(file.length < 250000 && performance.now() - began < 1000 && process.memoryUsage().heapUsed - before < 400e6, file.length + ' bytes: ' + Math.round(performance.now() - began) + ' ms');
});

test('sounds that together are far more than what is in the file are refused, and a few that begin at other places are not', async () => {
  const zones = (count) => Array.from({ length: count }, (_, i) => ({ set: [keys(i, i), [0, i]], to: 0 }));
  await assert.rejects(made(zones(128), [{ name: 'a', data: new Float32Array(400000) }]), /Its sounds overlap too much|its sounds overlap too much/);
  assert.equal((await made(zones(128), [{ name: 'a', data: tone(440, 30000) }])).sounds.length, 128);
  assert.equal((await made(zones(2), [{ name: 'a', data: new Float32Array(12e6) }])).sounds.length, 2);
});

test('how many instruments there are is known, also those that there is no room for in the list', async () => {
  const names = (count) => Array.from({ length: count }, (_, i) => ({ name: 'P' + i, zones: [{ to: 0 }] })), of = async (count) => (await opened({ presets: names(count), instruments: [{ name: 'I', zones: [{ to: 0 }] }], samples: [{ name: 'a', data: tone(440, 200) }] })).font;
  assert.deepEqual([(await of(3)).total, (await of(2500)).total, (await of(2500)).presets.length], [3, 2500, 2000]);
});

test('whatever bytes are wrong in it, it is a sentence or a song that can be saved', async () => {
  const good = makeFont({
    presets: [{ name: 'A', zones: [{ set: [[51, 2]] }, { set: [keys(20, 80)], to: 0 }, { to: 1 }] }, { name: 'B', program: 4, zones: [{ to: 1 }] }, { name: 'K', bank: 128, zones: [{ set: [[57, 2]] }, { set: [keys(30, 40)], to: 0 }, { to: 1 }] }],
    instruments: [{ name: 'I', zones: [{ set: [[54, 1]] }, { set: [keys(0, 50), [17, -500]], to: 0 }, { set: [keys(0, 50), [17, 500]], to: 1 }, { to: 1 }] }, { name: 'J', zones: [{ set: [[56, 0], keys(1, 9)], to: 1 }] }],
    samples: [{ name: 'a', data: tone(440, 400), loop: [100, 200] }, { name: 'b', data: tone(440, 300), loop: [10, 290] }],
  });
  const tables = good.indexOf('pdta');
  let random = 7, fine = 0;
  const next = (n) => { random = (random * 48271) % 2147483647; return random % n; };
  for (let turn = 0; turn < 3000; turn++) {
    const file = Buffer.from(good);
    for (let k = 1 + next(6); k > 0; k--) file[next(5) ? tables + next(file.length - tables) : next(file.length)] = [0, 255, 128, next(256)][next(4)];
    const read = reader(file);
    try {
      const font = await Font.open(read, file.length);
      for (const { index, bank } of font.presets) {
        const kind = bank === Font.DRUMS ? 'drums' : 'sampler', { instrument, sounds } = (kind === 'drums' ? Font.kit : Font.instrument)(font, index), { song, id } = Song.addTrack(Song.blank(4), kind);
        const loaded = Presets.load(song, id, 'font:x', instrument);
        assert.deepEqual(Song.read(JSON.parse(JSON.stringify(loaded))), loaded);
        for (const sound of sounds) {
          const { chs, sr } = await Font.soundOf(font, read, sound);
          assert.ok(chs.every((ch) => ch.length === sound.length && ch.length > 0 && ch.every((x) => x >= -1 && x <= 1)) && sr >= 4000);
        }
        fine++;
      }
    } catch (err) {
      assert.ok(/^(it|its|there) /.test(err.message), 'turn ' + turn + ': ' + err.stack);
    }
  }
  assert.ok(fine > 1000, fine + ' could be played');
});

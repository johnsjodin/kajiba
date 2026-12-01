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
const { Envelope } = require('../src/engine/envelope.js');
const { makeFont, reader, keys, strengths } = require('./sf2.js');
const { RATE, rms, dB, jump, play, tone: levelAt } = require('./engine/listen.js');

const tone = (hz, length = 22050, rate = RATE, level = 0.5) => Float32Array.from({ length }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / rate));
const opened = async (font) => { const file = makeFont(font), read = reader(file); return { file, read, font: await Font.open(read, file.length) }; };
// A font with one preset and one instrument.
const simple = (zones, samples, more = {}) => ({ presets: [{ name: 'One', zones: [{ to: 0 }], ...more }], instruments: [{ name: 'I', zones }], samples });
const made = async (zones, samples, more) => { const { font, read } = await opened(simple(zones, samples, more)); return { font, read, ...Font.instrument(font, 0) }; };
const zonesOf = ({ instrument }) => instrument.sampler.zones;
// How a key sounds in the engine.
async function hear({ font, read, sounds, instrument }, key, seconds) {
  const ready = new Map(await Promise.all(sounds.map(async (sound, i) => [i + 1, prepare(await Font.soundOf(font, read, sound))])));
  const sampler = new Sampler(RATE, ready, instrument.sampler);
  return play(sampler, seconds, [[0, () => sampler.noteOn(1, key, 1, 5)]]).left;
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

test('with several for a key, it is the one for a usual strength, or else the nearest', async () => {
  const samples = ['soft', 'usual', 'hard'].map((name, i) => ({ name, data: tone(200 + i) }));
  const one = await made([
    { set: [keys(0, 99), strengths(0, 60)], to: 0 }, { set: [keys(0, 99), strengths(61, 110)], to: 1 }, { set: [keys(0, 99), strengths(111, 127)], to: 2 },
    { set: [keys(100, 127), strengths(0, 20)], to: 0 }, { set: [keys(100, 127), strengths(112, 127)], to: 2 },
  ], samples);
  assert.deepEqual([one.sounds.map(({ name }) => name), zonesOf(one).map(({ low, high, sound }) => [low, high, sound])], [['usual.wav', 'hard.wav'], [[0, 99, 1], [100, 127, 2]]]);
  // Two at once that are as loud and in tune: the first of them.
  const both = await made([{ to: 1 }, { to: 0 }], samples);
  assert.deepEqual(both.sounds.map(({ name }) => name), ['usual.wav']);
});

test('of several at once, it is the loudest, or one in tune that is nearly as loud', async () => {
  const samples = ['first', 'second', 'third'].map((name, i) => ({ name, data: tone(200 + i), root: 60 })), QUIETER = 48, COARSE = 51, ROOT = 58;
  const chosen = async (zones, more) => (await made(zones.map((set, to) => ({ set, to })), samples, more)).sounds.map(({ name }) => name.replace('.wav', '')).join();
  // 100 there is 4 dB, and 150 is 6 dB.
  assert.equal(await chosen([[[QUIETER, 100]], []]), 'second', 'the loudest');
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 100]], []]), 'third', 'of two in tune, the first in the file is not always the loudest');
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 100]]]), 'second', 'in tune, and 4 dB less');
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 250]]]), 'first', 'in tune, but 10 dB less');
  assert.equal(await chosen([[[COARSE, 12]], []]), 'second', 'in tune before an octave');
  assert.equal(await chosen([[[COARSE, 7]], [[COARSE, -12]]]), 'second', 'an octave before a fifth');
  assert.equal(await chosen([[[ROOT, 53]], []]), 'second', 'another root makes another tone as well');
  assert.equal(await chosen([[[ROOT, 53], [COARSE, -7]], []]), 'first', 'unless it is tuned back');
  // A tone that goes on as long as the key is held, before a short one that is only its beginning (an organ and its click).
  const SUSTAIN = 37, LOOPS = 54, held = [[QUIETER, 100], [LOOPS, 1]], looped = samples.map((one) => ({ ...one, loop: [0, 22000] }));
  const kept = async (zones, more) => (await made(zones.map((set, to) => ({ set, to })), looped, more)).sounds[0].name.replace('.wav', '');
  assert.equal(await kept([[], held]), 'second');
  assert.equal(await kept([[[LOOPS, 1], [SUSTAIN, 960]], held]), 'second', 'one that falls away is short, also with a loop');
  assert.equal(await kept([[], [...held, [COARSE, 7]]]), 'first', 'in tune before held');
  assert.equal(await kept([[], [[QUIETER, 250], [LOOPS, 1]]]), 'first', 'not when it is much weaker');
  assert.equal(await kept([[], held], { bank: 128 }), 'first', 'not for drums');
  // Drums are often tuned to something else on purpose.
  assert.equal(await chosen([[[COARSE, 7]], [[QUIETER, 100]]], { bank: 128 }), 'first');
  assert.equal(await chosen([[[QUIETER, 100]], [[COARSE, 7]]], { bank: 128 }), 'second');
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

test('a drum kit plays each sound to its end', async () => {
  const zones = [35, 36].map((key, i) => ({ set: [keys(key, key), [58, key]], to: i })), samples = [{ name: 'Kick', data: tone(60) }, { name: 'Snare', data: tone(200) }];
  const kit = await made(zones, samples, { bank: 128 });
  assert.deepEqual([kit.instrument.sampler.whole, zonesOf(kit).map(({ low, high, root }) => [low, high, root])], [true, [[35, 35, 35], [36, 36, 36]]]);
  assert.equal((await made(zones, samples)).instrument.sampler.whole, false);
});

test('the filter of one drum is not the filter of the whole kit', async () => {
  // The middle C is a dull bongo, and the others are bright.
  const zones = [{ set: [keys(60, 60), [8, 9400], [11, 600], [9, 100]], to: 0 }, { set: [keys(42, 42)], to: 1 }], samples = [{ name: 'Bongo', data: tone(200) }, { name: 'Hi-hat', data: tone(8000), root: 42 }];
  const heard = async (more) => { const one = await made(zones, samples, more); return { filter: one.instrument.sampler.filter, level: levelAt(await hear(one, 42, 0.25), 8000, 1000, 10000) }; };
  const kit = await heard({ bank: 128 }), other = await heard();
  assert.deepEqual(kit.filter, { type: 'low', cutoff: 20000, resonance: 0, envelope: 0, keyTrack: 0 });
  assert.ok(kit.level > 0.2, 'the hi-hat in a kit: ' + kit.level);
  assert.ok(other.filter.cutoff < 2000 && other.level < 0.1, 'an instrument has the filter of its middle C: ' + other.level);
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
  const each = Array.from({ length: 128 }, (_, key) => ({ set: [keys(key, key)], to: 0 })), sample = [{ name: 'a', data: tone(440, 2000) }];
  assert.equal(zonesOf(await made(each, sample)).length, 128);
  assert.equal(MOST.zones, 128);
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

test('drum kits are found by that word, and two with the same name are told apart', async () => {
  const zones = [{ to: 0 }], presets = [{ name: 'Grand piano', program: 0, zones }, { name: 'Grand piano', bank: 1, program: 3, zones }, { name: 'Flute', program: 5, zones }, { name: 'Standard', bank: 128, zones }, { name: 'Standard', bank: 128, program: 8, zones }];
  const { font } = await opened({ name: 'F', presets, instruments: [{ name: 'I', zones }], samples: [{ name: 'a', data: tone(440, 500) }] });
  const found = (words) => Presets.list('sampler', [], words, { ...font, file: 'x.sf2' }).filter(({ index }) => index !== undefined).map(({ name, note }) => [name, note]);
  assert.deepEqual(found(''), [['Grand piano', '0:0'], ['Flute', ''], ['Grand piano', '1:3'], ['Standard', 'drums 128:0'], ['Standard', 'drums 128:8']]);
  assert.deepEqual(found('drums'), [['Standard', 'drums 128:0'], ['Standard', 'drums 128:8']]);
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
    presets: [{ name: 'A', zones: [{ set: [[51, 2]] }, { set: [keys(20, 80)], to: 0 }, { to: 1 }] }, { name: 'B', program: 4, zones: [{ to: 1 }] }],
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
      for (const { index } of font.presets) {
        const { instrument, sounds } = Font.instrument(font, index), { song, id } = Song.addTrack(Song.blank(4), 'sampler');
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

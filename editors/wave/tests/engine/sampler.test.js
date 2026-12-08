'use strict';
// Recorded sounds and the sampler.
const test = require('node:test');
const assert = require('node:assert/strict');
const Recorded = require('../../src/engine/recorded.js');
const { Sampler, DEFAULTS, ZONE, layerOf } = require('../../src/engine/sampler.js');
const { hz, Voices } = require('../../src/engine/voices.js');
const { Random } = require('../../src/engine/random.js');
const { RATE, dB, tone, rms, peak, jump, play } = require('./listen.js');

const wave = (n, at) => Float32Array.from({ length: n }, (_, i) => at(i));
const sine = (freq, seconds = 2, sr = RATE) => ({ sr, chs: [wave(Math.round(seconds * sr), (i) => 0.5 * Math.sin((2 * Math.PI * freq * i) / sr))] });
const settings = (zones, more = {}) => ({ ...DEFAULTS, ...more, zones: zones.map((zone) => ({ ...ZONE, ...zone, loop: { ...ZONE.loop, ...zone.loop } })) });
// A sampler with these sounds (their ids are 1 and on), and how it sounds when a key is pressed.
function samplerOf(sounds, zones, more) {
  return new Sampler(RATE, new Map(sounds.map((sound, i) => [i + 1, Recorded.prepare(sound)])), settings(zones, more));
}
const hear = (sampler, key, seconds = 1, events = []) => play(sampler, seconds, [[0, () => sampler.noteOn(1, key, 1, 5)], ...events]);
const FULL = 0.5; // how loud a sound is at full strength

test('a sound is played as it is at its root, at any rate, and an octave up at twice its pitch', () => {
  for (const sr of [44100, 48000, 22050]) {
    const { left, right } = hear(samplerOf([sine(440, 2, sr)], [{ sound: 1, root: 69 }]), 69);
    assert.ok(Math.abs(dB(tone(left, 440, 2000, 40000) / (0.5 * FULL))) < 0.1, sr + ': ' + tone(left, 440, 2000, 40000));
    assert.deepEqual(left, right);
  }
  const sampler = () => samplerOf([sine(440)], [{ sound: 1, root: 69 }]);
  for (const [key, freq] of [[81, 880], [57, 220], [70, hz(70)], [93, 1760]]) {
    const { left } = hear(sampler(), key, 0.45);
    assert.ok(Math.abs(dB(tone(left, freq, 1000, 19000) / (0.5 * FULL))) < 0.3, key + ': ' + dB(tone(left, freq, 1000, 19000) / (0.5 * FULL)));
  }
  const tuned = hear(samplerOf([sine(440)], [{ sound: 1, root: 69, tune: 50 }]), 69).left;
  assert.ok(tone(tuned, hz(69.5), 2000, 40000) > 0.24, 'tuned half a semitone up');
});

test('at the sound\'s own pitch and rate every sample is the sound\'s own', () => {
  const r = new Random(3), noise = { sr: RATE, chs: [wave(4000, () => r.next() - 0.5), wave(4000, () => r.next() - 0.5)] };
  const open = { filter: { ...DEFAULTS.filter, type: 'low', cutoff: 1e9 } };
  const sampler = samplerOf([noise], [{ sound: 1 }], open);
  const v = { sound: sampler.sounds.get(1), size: 0, phase: new Float64Array(1), ended: false };
  const left = new Float64Array(128), right = new Float64Array(128);
  for (let block = 0; block < 4; block++) {
    Recorded.play(v, settings([{}]).zones[0], 1, 1, left, right, 128);
    for (let i = 0; i < 128; i++) assert.deepEqual([left[i], right[i]], [noise.chs[0][block * 128 + i], noise.chs[1][block * 128 + i]]);
  }
});

test('with an open filter a sound is as loud as it is, also far up', () => {
  for (const freq of [100, 1000, 10000, 15000, 18000]) {
    const { left } = hear(samplerOf([sine(freq)], [{ sound: 1 }]), 60);
    const off = dB(tone(left, freq, 2000, 40000) / (0.5 * FULL));
    assert.ok(Math.abs(off) < 0.01, freq + ' Hz: ' + off.toFixed(3) + ' dB');
  }
  // A cutoff below that is where it says.
  const halfOpen = (cutoff) => ({ filter: { ...DEFAULTS.filter, cutoff } });
  for (const cutoff of [1000, 8000]) {
    const { left } = hear(samplerOf([sine(cutoff)], [{ sound: 1 }], halfOpen(cutoff)), 60);
    assert.ok(Math.abs(dB(tone(left, cutoff, 2000, 40000) / (0.5 * FULL)) + 6.02) < 0.05, 'half of it at ' + cutoff + ' Hz, with no resonance');
  }
  // It closes evenly from there: never more open with a lower cutoff.
  const through = [20000, 18000, 16000, 14500, 14000, 13500, 12000].map((cutoff) => tone(hear(samplerOf([sine(12000)], [{ sound: 1 }], halfOpen(cutoff)), 60, 0.3).left, 12000, 1000, 12000));
  for (let i = 1; i < through.length; i++) assert.ok(through[i] < through[i - 1] && through[i] > through[i - 1] * 0.8, 'step ' + i + ': ' + through.map((x) => x.toFixed(3)));
});

test('what plays to the end goes on after its note, and ends with the sound, or when everything is let go', () => {
  const short = { sr: RATE, chs: [sine(440, 0.5).chs[0]] };
  const loudAt = (sampler, seconds, events) => { const { left } = hear(sampler, 60, 1, events); return rms(left, seconds * RATE, (seconds + 0.02) * RATE); };
  const up = [[0.1, (s) => s.noteOff(1)]];
  const events = (sampler) => up.map(([at, fn]) => [at, () => fn(sampler)]);
  const usual = () => samplerOf([short], [{ sound: 1 }]), whole = () => samplerOf([short], [{ sound: 1 }], { whole: true });
  let one = usual();
  assert.ok(loudAt(one, 0.35, events(one)) < 0.001, 'usually it ends with the key');
  one = whole();
  assert.ok(Math.abs(loudAt(one, 0.35, events(one)) - loudAt(whole(), 0.05, [])) < 0.005, 'as loud as before');
  one = whole();
  assert.equal(loudAt(one, 0.6, events(one)), 0, 'it ends where the sound ends');
  // A note in the song has a length.
  const note = (sampler, at) => { const { left } = play(sampler, 1, [[0, () => sampler.noteOn(1, 60, 1, 5, Math.round(0.1 * RATE))]]); return rms(left, at * RATE, (at + 0.02) * RATE); };
  assert.ok(note(whole(), 0.35) > 0.1 && note(usual(), 0.35) < 0.001);
  // Stop lets everything go.
  one = whole();
  assert.ok(loudAt(one, 0.45, [[0.1, () => one.releaseAll()]]) < 0.001);
  // It never goes round, or it would never end.
  one = samplerOf([short], [{ sound: 1, loop: { on: true, start: 1000, end: 9000, fade: 0 } }], { whole: true });
  assert.equal(loudAt(one, 0.6, events(one)), 0);
  assert.equal(one.playing, 0);
});

test('far up there are no tones that are not in the sound', () => {
  // A high tone, which would come back as another one when it is played faster than it can be heard.
  for (const [freq, up] of [[9000, 24], [5000, 36], [15000, 12], [2000, 48]]) {
    const { left } = hear(samplerOf([sine(freq, 3)], [{ sound: 1, root: 60 }]), 60 + up, 0.15);
    assert.ok(dB(rms(left, 1000, 6000) / (0.35 * FULL)) < -35, `${freq} Hz ${up} up: ${dB(rms(left, 1000, 6000) / (0.35 * FULL)).toFixed(1)} dB`);
  }
  // And one that can be heard is as loud as it should be.
  const { left } = hear(samplerOf([sine(500, 3)], [{ sound: 1, root: 60 }]), 84, 0.3);
  assert.ok(Math.abs(dB(tone(left, 2000, 1000, 12000) / (0.5 * FULL))) < 0.5);
});

test('each key plays the first zone it is in, and a key in none, or a missing sound, is silent', () => {
  const sampler = () => samplerOf([sine(300), sine(700)], [{ sound: 1, low: 40, high: 59, root: 50 }, { sound: 2, low: 55, high: 80, root: 60 }, { sound: 9, low: 90, high: 95 }]);
  assert.ok(tone(hear(sampler(), 50, 0.5).left, 300, 2000, 20000) > 0.2);
  assert.ok(tone(hear(sampler(), 60, 0.5).left, 700, 2000, 20000) > 0.2);
  assert.ok(tone(hear(sampler(), 57, 0.5).left, 300 * 2 ** (7 / 12), 2000, 20000) > 0.2, 'in two: the first');
  for (const key of [39, 81, 92]) {
    const one = sampler();
    assert.equal(peak(hear(one, key, 0.2).left), 0, String(key));
    assert.equal(one.playing, 0);
  }
  assert.equal(peak(hear(new Sampler(RATE), 60, 0.2).left), 0, 'a new one has no sounds');
});

test('only its part is played, forwards or backwards, without a click at either end, and then the voice is free', () => {
  // Louder and louder, so that one can hear where in the sound it is.
  const ramp = { sr: RATE, chs: [wave(RATE, (i) => ((i / RATE) * Math.sin((2 * Math.PI * 500 * i) / RATE)))] };
  const loud = (x, at) => rms(x, at * RATE, at * RATE + 1000) * Math.SQRT2 / FULL;
  for (const reverse of [false, true]) {
    const sampler = samplerOf([ramp], [{ sound: 1, start: 0.4 * RATE, end: 0.8 * RATE, reverse }]);
    const { left } = hear(sampler, 60, 1);
    const [first, last] = reverse ? [0.75, 0.45] : [0.45, 0.75];
    assert.ok(Math.abs(loud(left, 0.04) - first) < 0.03 && Math.abs(loud(left, 0.34) - last) < 0.03, `${reverse}: ${loud(left, 0.04)} ${loud(left, 0.34)}`);
    assert.equal(peak(left, 0.42 * RATE), 0, 'and nothing after it');
    assert.equal(sampler.playing, 0);
    const own = jump(left, 0.1 * RATE, 0.3 * RATE);
    assert.ok(jump(left, 0, 0.05 * RATE) < own * 1.6 && jump(left, 0.38 * RATE, 0.45 * RATE) < own * 1.6, 'no click');
  }
  // A drum starts at once, though: its own start is as it is.
  const hit = { sr: RATE, chs: [wave(1000, (i) => (i < 500 ? 1 : 0.5))] };
  const { left } = hear(samplerOf([hit], [{ sound: 1 }], { filter: { ...DEFAULTS.filter } }), 60, 0.05);
  assert.ok(left[40] > 0.3 * FULL, String(left[40]));
});

test('a loop goes round for as long as the key is held, also backwards and at any pitch, and its fade hides the seam', () => {
  const r = new Random(5);
  const changing = { sr: RATE, chs: [wave(RATE, (i) => 0.4 * Math.sin((2 * Math.PI * (300 + i / 300) * i) / RATE) + 0.02 * r.next())] };
  const seam = (loop, reverse, key = 60) => {
    const { left } = hear(samplerOf([changing], [{ sound: 1, reverse, loop: { on: true, start: 12000, end: 20011, ...loop } }]), key, 3);
    assert.ok(rms(left, 2.5 * RATE) > 0.08, 'it still sounds');
    return { most: jump(left, 1000), left };
  };
  for (const reverse of [false, true]) {
    for (const key of [55, 60, 67]) {
      const hard = seam({ fade: 0 }, reverse, key).most, soft = seam({ fade: 3000 }, reverse, key).most;
      assert.ok(soft < hard * 0.75 || hard < 0.06, `${reverse} ${key}: ${soft} against ${hard}`);
      assert.ok(soft < 0.06 * 2 ** ((key - 60) / 12) * 1.5, `${reverse} ${key}: ${soft}`);
    }
  }
  // Let go, it fades out, still going round.
  const sampler = samplerOf([sine(441, 0.5)], [{ sound: 1, loop: { on: true, start: 4410, end: 8820 } }]);
  const { left } = hear(sampler, 60, 1.5, [[1, () => sampler.noteOff(1)]]);
  assert.ok(rms(left, 0.9 * RATE, RATE) > 0.1);
  assert.equal(peak(left, 1.4 * RATE), 0);
  // A loop that is too short, outside its part or the wrong way round does nothing bad.
  for (const loop of [{ start: 100, end: 105 }, { start: 1e9, end: 5 }, { start: 5, end: 1e9, fade: 1e9 }, { start: 0, end: 0, fade: 1e9 }]) {
    const x = hear(samplerOf([sine(441, 0.2)], [{ sound: 1, start: 50, end: 5000, loop: { on: true, ...loop } }]), 72, 1).left;
    assert.ok(x.every(Number.isFinite) && peak(x) < 0.5, JSON.stringify(loop));
  }
});

test('its pitch slides and bends, its envelopes and its filter are the ones all instruments have', () => {
  const sampler = samplerOf([sine(440, 4)], [{ sound: 1, root: 60 }]);
  const { left } = play(sampler, 1, [[0, () => sampler.noteOn(1, 60, 1, 1, RATE, 12)]]);
  assert.ok(tone(left, 440 * 2 ** 0.1, 0.09 * RATE, 0.11 * RATE) > 0.1 && tone(left, 440 * 2 ** 0.9, 0.89 * RATE, 0.91 * RATE) > 0.1);
  const dark = samplerOf([sine(5000, 2)], [{ sound: 1 }], { filter: { ...DEFAULTS.filter, cutoff: 300 } });
  assert.ok(peak(hear(dark, 60, 0.5).left, 5000) < 0.01);
  const soft = samplerOf([sine(440, 2)], [{ sound: 1 }], { volumeEnvelope: { attack: 0.5, decay: 0.1, sustain: 0.5, release: 0.1 } });
  const x = hear(soft, 60, 1.5).left;
  assert.ok(rms(x, 4000, 5000) < rms(x, 18000, 20000) && rms(x, 18000, 20000) > rms(x, 50000, 60000));
  const late = samplerOf([sine(440, 2)], [{ sound: 1 }]);
  const heard = play(late, 0.2, [[0, () => late.noteOn(1, 60, 1, 1, RATE, 0, 5000)]]).left;
  const whole = hear(samplerOf([sine(440, 2)], [{ sound: 1 }]), 60, 0.4).left;
  for (let i = 1000; i < 5000; i++) assert.ok(Math.abs(heard[i] - whole[i + 5000]) < 1e-3, 'one that began earlier goes on from where it would be');
});

test('what changes while a note sounds does not click, also when its zone or its sound goes away', () => {
  const zone = { sound: 1, loop: { on: true, start: 4410, end: 44100, fade: 500 } };
  const changes = [
    { level: 0.3 }, { tune: 80 }, { root: 64 }, { start: 3000 }, { reverse: true }, { loop: { on: false } }, { sound: 2 }, { low: 70 }, null,
  ];
  for (const change of changes) {
    const sampler = samplerOf([sine(440, 2), sine(700, 2)], [zone]);
    const next = settings(change ? [{ ...zone, ...change }] : []);
    const when = (103 * 128) / RATE; // between two blocks, as in the engine
    const block = { render: (L, R, from, to) => { if (from === 0) sampler.move(0, 0); sampler.render(L, R, from, to); } };
    const { left } = play(block, 0.6, [[0, () => sampler.noteOn(1, 60, 1, 1)], [when, () => sampler.set(next)]]);
    const own = jump(left, 1000, 0.29 * RATE);
    assert.ok(jump(left, 0.29 * RATE, 0.6 * RATE) < own * 1.8, JSON.stringify(change) + ': ' + jump(left, 0.29 * RATE, 0.6 * RATE) / own);
  }
  // A sound that is edited or removed while it plays: what plays goes on as it was, and the next note is new.
  const sampler = samplerOf([sine(440, 2)], [{ sound: 1 }]);
  const { left } = play(sampler, 1, [[0, () => sampler.noteOn(1, 60, 1, 1)], [0.2, () => sampler.sounds.set(1, Recorded.prepare(sine(900, 2)))],
    [0.5, () => { sampler.noteOff(1); sampler.noteOn(2, 60, 1, 1); }], [0.8, () => sampler.sounds.delete(1)]]);
  assert.ok(tone(left, 440, 0.25 * RATE, 0.45 * RATE) > 0.2 && tone(left, 900, 0.7 * RATE, 0.95 * RATE) > 0.2);
});

test('a note does not go on in another sound when its zone gets one, and the next note plays it', () => {
  const sampler = samplerOf([sine(440), sine(1000)], [{ sound: 1, root: 69 }]);
  const { left } = hear(sampler, 69, 0.8, [[0.2, () => sampler.set(settings([{ sound: 2, root: 69 }]))], [0.5, () => sampler.noteOn(2, 69, 1, 5)]]);
  assert.ok(tone(left, 440, 2000, 0.15 * RATE) > 0.2);
  assert.ok(peak(left, 0.25 * RATE, 0.45 * RATE) < 1e-3, 'it has faded out: ' + peak(left, 0.25 * RATE, 0.45 * RATE));
  assert.ok(tone(left, 1000, 0.55 * RATE, 0.75 * RATE) > 0.2);
});

// Layers of strength (Kajiba's docs/wave-layers.md): [{ to, zones }], and a note plays the first its strength reaches up to.
const layered = (layers, more = {}) => {
  const { zones, ...rest } = settings([], more);
  return { ...rest, layers: layers.map(({ to, zones: list }) => ({ to, zones: settings(list).zones })) };
};
const heardAt = (sampler, strength, key = 69) => play(sampler, 0.4, [[0, () => sampler.noteOn(1, key, strength, 5)]]).left;
const sounds2 = () => new Map([sine(300), sine(700), sine(1100)].map((sound, i) => [i + 1, Recorded.prepare(sound)]));

test('a note plays the layer its strength reaches up to, and a sampler without layers has one for all strengths', () => {
  const three = () => new Sampler(RATE, sounds2(), layered([{ to: 0.3, zones: [{ sound: 1, root: 69 }] }, { to: 0.8, zones: [{ sound: 2, root: 69 }] }, { to: 1, zones: [{ sound: 3, root: 69, low: 60, high: 70 }] }]));
  const which = (strength, key) => [300, 700, 1100].findIndex((freq) => tone(heardAt(three(), strength, key), freq, 2000, 15000) > 0.01 * strength);
  assert.deepEqual([0.1, 0.3, 0.31, 0.8, 0.81, 1].map((strength) => which(strength)), [0, 0, 1, 1, 2, 2]);
  // A layer that has nothing for the key is silent: the layers below are not played instead.
  assert.equal(peak(heardAt(three(), 1, 80)), 0);
  assert.ok(tone(heardAt(three(), 0.8, 80), 700 * 2 ** (11 / 12), 2000, 15000) > 0.1);
  // The same zones as zones, or as one layer, sound the same on every sample.
  const zones = [{ sound: 2, root: 69 }];
  assert.deepEqual(heardAt(new Sampler(RATE, sounds2(), settings(zones)), 0.6), heardAt(new Sampler(RATE, sounds2(), layered([{ to: 1, zones }])), 0.6));
  assert.deepEqual([0, 0.5, 1].map((strength) => layerOf(settings(zones), strength)), [0, 0, 0]);
  assert.deepEqual([0, 0.3, 0.31, 0.8, 0.81, 1, 2].map((strength) => layerOf(layered([{ to: 0.3, zones }, { to: 0.8, zones }, { to: 1, zones }]), strength)), [0, 0, 1, 1, 2, 2, 2]);
});

test('a note goes on in its layer while the layers change, and fades out when its zone there goes', () => {
  const zone = { sound: 1, root: 69, loop: { on: true, start: 4410, end: 44100, fade: 500 } };
  const was = layered([{ to: 0.5, zones: [{ ...zone, sound: 2 }] }, { to: 1, zones: [zone] }]);
  const when = (103 * 128) / RATE;
  const run = (next) => {
    const sampler = new Sampler(RATE, sounds2(), was);
    const block = { render: (L, R, from, to) => { if (from === 0) sampler.move(0, 0); sampler.render(L, R, from, to); } };
    return play(block, 0.6, [[0, () => sampler.noteOn(1, 69, 1, 1)], [when, () => sampler.set(next)]]).left;
  };
  // The upper layer's border moves: the note goes on in its zone.
  const moved = run(layered([{ to: 0.2, zones: [{ ...zone, sound: 2 }] }, { to: 1, zones: [zone] }]));
  assert.ok(tone(moved, 300, 0.3 * RATE, 0.55 * RATE) > 0.2);
  // Its layer goes (one layer is zones), or plays another sound now: it fades out, without a click.
  for (const next of [settings([{ ...zone, sound: 2 }]), layered([{ to: 0.5, zones: [zone] }, { to: 1, zones: [{ ...zone, sound: 3 }] }]), layered([{ to: 0.5, zones: [zone] }, { to: 1, zones: [] }])]) {
    const left = run(next), own = jump(left, 1000, 0.29 * RATE);
    assert.ok(peak(left, 0.35 * RATE, 0.6 * RATE) < 1e-3, 'it has faded out');
    assert.ok(jump(left, 0.29 * RATE, 0.6 * RATE) < own * 1.8, 'without a click');
  }
});

test('a voice that is silent does not keep its sound, so one that has been replaced can be let go', () => {
  const sampler = samplerOf([sine(440)], [{ sound: 1, root: 69 }]);
  play(sampler, 1, [0, 1, 2, 3].flatMap((id) => [[0, () => sampler.noteOn(id, 60 + id, 1, 5)], [0.2, () => sampler.noteOff(id)]]));
  assert.ok(sampler.voices.every((v) => !v.volume.on && v.sound === null && v.part === null));
});

test('a sound that is not sound does no harm, and one with nothing in it is silent', () => {
  const bad = { sr: RATE, chs: [wave(3000, (i) => [NaN, Infinity, -Infinity, 1e30, 0][i % 5])] };
  const ready = Recorded.prepare(bad);
  for (const { left } of ready.sizes) assert.ok(left.every((x) => Number.isFinite(x) && Math.abs(x) < 8));
  for (const key of [0, 60, 127]) assert.ok(hear(samplerOf([bad], [{ sound: 1 }]), key, 0.3).left.every(Number.isFinite));
  for (const n of [0, 1, 2, 63, 64, 65]) {
    const x = hear(samplerOf([{ sr: RATE, chs: [wave(n, () => 0.5)] }], [{ sound: 1, loop: { on: n % 2 === 0, start: 0, end: 0, fade: 9 } }]), 60, 0.1).left;
    assert.ok(x.every(Number.isFinite) && peak(x) <= 0.5, String(n));
  }
});

test('it is built on the same voices as the synth', () => {
  assert.ok(new Sampler(RATE) instanceof Voices);
});

test('a prepared sound is a copy with smaller and smaller sizes, and counts what it holds', () => {
  const given = sine(100, 1), before = given.chs[0].slice(), ready = Recorded.prepare(given);
  assert.deepEqual([ready.rate, ready.length, ready.sizes.length], [RATE, RATE, 8]);
  assert.deepEqual(given.chs[0], before);
  assert.equal(ready.sizes[0].left, ready.sizes[0].right, 'mono takes half the room');
  ready.sizes.forEach(({ left }, k) => assert.equal(left.length - 2 * Recorded.PAD, Math.ceil(RATE / 2 ** k)));
  assert.equal(Recorded.samplesOf(ready), ready.sizes.reduce((sum, { left }) => sum + left.length, 0));
  const stereo = Recorded.prepare({ sr: RATE, chs: [before, before] });
  assert.equal(Recorded.samplesOf(stereo), 2 * Recorded.samplesOf(ready));
  assert.deepEqual([0.1, 1, 1.4, 1.5, 2, 2.9, 300, 1e9, 0].map((step) => Recorded.sizeFor(ready, step)), [0, 0, 0, 1, 1, 2, 7, 7, 0]);
});

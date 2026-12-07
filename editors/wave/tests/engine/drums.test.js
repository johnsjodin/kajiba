'use strict';
// The drum kit.
const test = require('node:test');
const assert = require('node:assert/strict');
const Recorded = require('../../src/engine/recorded.js');
const { Drums, DEFAULTS, PAD } = require('../../src/engine/drums.js');
const { RATE, dB, tone, rms, peak, jump, play } = require('./listen.js');

const wave = (n, at) => Float32Array.from({ length: n }, (_, i) => at(i));
// A pad with an id; what is an object is put over the usual one.
function pad(id, more = {}) {
  const out = { id, ...PAD };
  for (const [key, value] of Object.entries(more)) out[key] = value && typeof value === 'object' ? { ...PAD[key], ...value } : value;
  return out;
}
const kit = (pads, sounds = []) => new Drums(RATE, new Map(sounds.map((sound, i) => [i + 1, Recorded.prepare(sound)])), { ...DEFAULTS, pads });
// Plays hits, [seconds, the pad's place, strength], in blocks as the engine does. `changes` run between two blocks.
function hear(drums, seconds, hits, changes = []) {
  const sends = { reverb: new Float64Array(Math.ceil(seconds * RATE) + 128), delay: new Float64Array(Math.ceil(seconds * RATE) + 128) };
  let start = -128;
  const block = {
    render(L, R, from, to) {
      if (from === 0) {
        start += 128;
        drums.move(0, 0);
        drums.clearSends();
      }
      drums.render(L, R, from, to);
      if (to === 128) for (const name of ['reverb', 'delay']) sends[name].set(drums.sends[name].L, start);
    },
  };
  const events = hits.map(([at, place, strength = 1], i) => [at, () => drums.noteOn(i, place, strength, 100 + i, 10, 0)]);
  const sound = play(block, seconds, [...events, ...changes.map(([at, fn]) => [(Math.round((at * RATE) / 128) * 128) / RATE, fn])]);
  return { ...sound, sends };
}
const BODY = { body: 1, bodyDecay: 1, noise: 0, metal: 0, click: 0 };

test('a hit sounds to its end, however short its note is and also when its key comes up, and then its voice is free', () => {
  const drums = kit([pad(1, { synth: { ...BODY, tone: 200, bodyDecay: 0.3 } })]);
  const { left } = hear(drums, 2, [[0, 0]], [[0.02, () => drums.noteOff(0)]]);
  assert.ok(rms(left, 0.1 * RATE, 0.15 * RATE) > 0.05);
  assert.ok(Math.abs(dB(rms(left, 0.29 * RATE, 0.31 * RATE) / rms(left, 0, 0.01 * RATE)) + 40) < 3, 'it has fallen by 40 dB in its time');
  assert.equal(peak(left, 1.5 * RATE), 0);
  assert.equal(drums.playing, 0);
});

test('the body has its tone, and a drop begins higher and falls to it', () => {
  const still = hear(kit([pad(1, { synth: { ...BODY, tone: 200 } })]), 0.5, [[0, 0]]).left;
  assert.ok(tone(still, 200, 0.05 * RATE, 0.4 * RATE) > 0.1);
  const drop = hear(kit([pad(1, { synth: { ...BODY, tone: 100 }, drop: { amount: 24, time: 0.2 } })]), 0.6, [[0, 0]]).left;
  const crossings = (from, to) => { let n = 0; for (let i = Math.round(from * RATE); i < to * RATE; i++) if (drop[i - 1] < 0 && drop[i] >= 0) n++; return n / (to - from); };
  assert.ok(crossings(0.001, 0.02) > 230 && Math.abs(crossings(0.3, 0.6) - 100) < 5, crossings(0.001, 0.02) + ' ' + crossings(0.3, 0.6));
  const tuned = hear(kit([pad(1, { tune: 12, synth: { ...BODY, tone: 200 } })]), 0.5, [[0, 0]]).left;
  assert.ok(tone(tuned, 400, 0.05 * RATE, 0.4 * RATE) > 0.1);
});

test('the tune of the kit is added to each pad\'s, calculated and recorded', () => {
  const steady = { sr: RATE, chs: [wave(RATE, (i) => 0.5 * Math.sin((2 * Math.PI * 300 * i) / RATE))] };
  const pads = [pad(1, { tune: -5, synth: { ...BODY, tone: 200 } }), pad(2, { source: 'sound', clip: { sound: 1 } })];
  const drums = kit(pads, [steady]);
  drums.set({ tune: 12, pads });
  const { left } = hear(drums, 1, [[0, 0], [0.5, 1]]);
  const first = left.subarray(0.1 * RATE, 0.3 * RATE), second = left.subarray(0.7 * RATE, 0.9 * RATE);
  const up = 200 * 2 ** (7 / 12);
  assert.ok(tone(first, up) > 20 * tone(first, 200), 'calculated');
  assert.ok(tone(second, 600) > 20 * tone(second, 300), 'recorded');
});

test('noise and metal are only what is bright, have a fall of their own, and the click is short', () => {
  for (const what of ['noise', 'metal']) {
    const synth = { ...BODY, body: 0, [what]: 1, noiseDecay: 0.5 };
    const bright = hear(kit([pad(1, { synth: { ...synth, bright: 7000 } })]), 0.3, [[0, 0]]).left;
    const all = hear(kit([pad(1, { synth: { ...synth, bright: 200 } })]), 0.3, [[0, 0]]).left;
    const low = (x) => [300, 500, 800, 1200].reduce((sum, hz) => sum + tone(x, hz, 100, 12000), 0);
    assert.ok(low(bright) < low(all) / 20, what + ': ' + low(bright) + ' ' + low(all));
    assert.ok(rms(bright) > 0.01, what);
  }
  const click = hear(kit([pad(1, { synth: { ...BODY, body: 0, click: 1 } })]), 0.3, [[0, 0]]).left;
  assert.ok(peak(click, 0, 200) > 0.1 && peak(click, 0.02 * RATE) < 1e-4);
});

test('two hits with the same seed are the same, and with others not quite', () => {
  const synth = { ...BODY, noise: 0.5, metal: 0.5 };
  const hit = (seed) => { const drums = kit([pad(1, { synth })]); return play(drums, 0.1, [[0, () => drums.noteOn(1, 0, 1, seed)]]).left; };
  assert.deepEqual(hit(5), hit(5));
  assert.notDeepEqual(hit(5), hit(6));
});

test('a recorded sound is played from its part, tuned, dropped and backwards, and a missing one is silent', () => {
  const sound = { sr: 22050, chs: [wave(22050, (i) => 0.8 * Math.sin((2 * Math.PI * 300 * i) / 22050)), wave(22050, () => 0)] };
  const of = (more) => hear(kit([pad(1, { source: 'sound', clip: { sound: 1 }, ...more })], [sound]), 0.6, [[0, 0]]);
  const { left, right } = of({});
  assert.ok(tone(left, 300, 2000, 20000) > 0.2 && peak(right) === 0, 'in stereo');
  assert.ok(tone(of({ tune: 12 }).left, 600, 2000, 16000) > 0.2);
  const part = of({ clip: { sound: 1, start: 1000, end: 1000 + 2205 } }).left;
  assert.ok(rms(part, 1000, 3500) > 0.1 && peak(part, 0.12 * RATE) === 0);
  assert.ok(jump(part) < jump(left, 2000, 20000) * 1.6, 'no click at its ends');
  assert.ok(tone(of({ clip: { sound: 1, reverse: true } }).left, 300, 2000, 20000) > 0.2);
  assert.ok(peak(of({ drop: { amount: -24, time: 0.1 } }).left) > 0.1);
  for (const gone of [{ clip: { sound: 7 } }, { clip: { sound: 0 } }]) assert.equal(peak(of(gone).left), 0);
  assert.equal(peak(hear(kit([pad(1)]), 0.1, [[0, 1], [0, -1], [0, 1.5], [0, NaN]]).left), 0, 'nor is there a pad everywhere');
});

// Layers of strength (Kajiba's docs/wave-layers.md): a pad that plays a sound may have one for each range of strength,
// [{ to, clip }], as a sampler's layers have zones. With layers it has no clip of its own.
test('a pad with layers plays the part of the layer its strength reaches, and a layer taken away ends what it played', () => {
  const sine = (hz) => ({ sr: RATE, chs: [wave(RATE, (i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE))] });
  const { clip, ...rest } = pad(1, { source: 'sound' });
  const layered = { ...rest, layers: [{ to: 0.5, clip: { ...clip, sound: 1 } }, { to: 1, clip: { ...clip, sound: 2, end: 2205 } }] };
  const at = (strength) => hear(kit([layered], [sine(300), sine(900)]), 0.3, [[0, 0, strength]]).left;
  for (const [strength, hz, not] of [[0.2, 300, 900], [0.5, 300, 900], [0.51, 900, 300], [1, 900, 300]]) {
    const x = at(strength);
    assert.ok(tone(x, hz, 0, 2205) > 100 * tone(x, not, 0, 2205), `${strength} plays ${hz} Hz`);
  }
  assert.ok(peak(at(0.2), 0.1 * RATE) > 0.01 && peak(at(1), 0.1 * RATE) === 0, 'each from its own part: the hard one is 50 ms long');
  // A layer whose sound is not there is silent; one taken away while it sounds ends what it played.
  assert.equal(peak(hear(kit([layered], [sine(300)]), 0.2, [[0, 0, 1]]).left), 0);
  const drums = kit([{ ...layered, layers: [layered.layers[0], { to: 1, clip: { ...clip, sound: 1 } }] }], [sine(300)]);
  const { left } = hear(drums, 0.6, [[0, 0, 1]], [[0.3, () => drums.set({ ...DEFAULTS, pads: [{ ...rest, clip: { ...clip, sound: 1 } }] })]]);
  assert.ok(peak(left, 0.1 * RATE, 0.29 * RATE) > 0.01 && peak(left, 0.4 * RATE) === 0, 'the layer it played has gone');
});

test('pads in the same choke group stop each other without a click, and others do not', () => {
  const long = (id, choke, hz) => pad(id, { choke, synth: { ...BODY, tone: hz, bodyDecay: 5 } });
  const heard = (chokes) => hear(kit([long(1, chokes[0], 300), long(2, chokes[1], 700)]), 1, [[0, 0], [0.3, 1]]).left;
  const stopped = heard([1, 1]), both = heard([1, 2]), none = heard([0, 0]);
  const open = (x) => tone(x, 300, 0.5 * RATE, 0.9 * RATE);
  assert.ok(open(stopped) < 1e-4 && open(both) > 0.05 && open(none) > 0.05);
  assert.ok(jump(stopped, 0.29 * RATE, 0.32 * RATE) < jump(both, 0.29 * RATE, 0.5 * RATE) * 1.3);
  // Also a pad itself, which is how a break is cut up.
  const again = hear(kit([long(1, 1, 300)]), 1, [[0, 0], [0.3, 0]]);
  assert.ok(peak(again.left, 0.35 * RATE) < 0.6);
});

test('the click has its own tone and length', () => {
  const click = (more) => hear(kit([pad(1, { synth: { body: 0, noise: 0, click: 1, ...more } })]), 0.3, [[0, 0]]).left;
  const first = click({ clickTone: 3000, clickDecay: 0.02 }).subarray(0, 0.01 * RATE), other = click({ clickTone: 6000, clickDecay: 0.02 }).subarray(0, 0.01 * RATE);
  assert.ok(tone(first, 3000) > 5 * tone(first, 6000) && tone(other, 6000) > 5 * tone(other, 3000));
  const long = click({ clickDecay: 0.1 }), short = click({ clickDecay: 0.002 });
  assert.ok(rms(long, 0.03 * RATE, 0.06 * RATE) > 0.01 && rms(short, 0.03 * RATE, 0.06 * RATE) < 1e-4);
});

test('a hit can be held at its top before it falls', () => {
  const held = (hold, stop) => {
    const drums = kit([pad(1, { synth: { ...BODY, bodyDecay: 10 }, envelope: { attack: 0.01, hold, decay: 0.05 } })]);
    return hear(drums, 0.6, [[0, 0]], stop ? [[stop, () => drums.releaseAll()]] : []).left;
  };
  const none = held(0), some = held(0.2);
  assert.ok(rms(none, 0.1 * RATE, 0.2 * RATE) < 0.02);
  assert.ok(Math.abs(dB(rms(some, 0.15 * RATE, 0.2 * RATE) / rms(some, 0.03 * RATE, 0.08 * RATE))) < 1.5);
  assert.ok(rms(some, 0.35 * RATE, 0.45 * RATE) < 0.02);
  assert.ok(rms(held(5, 0.1), 0.3 * RATE) < 1e-3, 'Stop lets it go');
});

test('the mix of the drive is between the sound as it is and all of the drive', () => {
  const through = (drive, driveMix) => hear(kit([pad(1, { drive, driveMix, synth: { ...BODY, tone: 200, bodyDecay: 10 } })]), 0.3, [[0, 0]]).left.subarray(0.1 * RATE, 0.2 * RATE);
  const dry = through(0, 1), wet = through(0.8, 1), half = through(0.8, 0.5);
  assert.deepEqual(through(0.8, 0), dry);
  for (let i = 0; i < half.length; i += 50) assert.ok(Math.abs(half[i] - (dry[i] + wet[i]) / 2) < 1e-6);
  assert.ok(tone(wet, 600) > 3 * tone(dry, 600));
});

test('each pad has its own filter, drive, level, pan and sends', () => {
  const synth = { ...BODY, tone: 1000, bodyDecay: 5 };
  const one = (more) => hear(kit([pad(1, { synth, ...more })]), 0.3, [[0, 0]]);
  const plain = one({});
  assert.ok(rms(one({ filter: { cutoff: 100 } }).left, 4000) < rms(plain.left, 4000) / 30);
  const near = (a, b) => Math.abs(dB(a / b)) < 0.1;
  assert.ok(near(rms(one({ volume: -6 }).left), rms(plain.left) * 10 ** (-6 / 20)));
  assert.equal(peak(one({ volume: -60 }).left), 0);
  const panned = one({ pan: -1 });
  assert.ok(near(rms(panned.left), rms(plain.left)) && peak(panned.right) < 1e-9);
  const right = one({ pan: 1 });
  assert.ok(near(rms(right.right), rms(plain.right)) && peak(right.left) < 1e-9);
  const driven = one({ drive: 0.6 });
  assert.ok(tone(driven.left, 3000, 1000) > 20 * tone(plain.left, 3000, 1000), 'the drive adds overtones');
  assert.ok(Math.abs(dB(rms(driven.left) / rms(plain.left))) < 6, 'and is about as loud: ' + dB(rms(driven.left) / rms(plain.left)));
  const sent = one({ volume: -6, sends: { reverb: 0.5, delay: 0 } });
  assert.ok(near(rms(sent.sends.reverb), rms(sent.left) * 0.5 * Math.sqrt(sent.left.length / sent.sends.reverb.length)));
  assert.equal(peak(sent.sends.delay), 0);
  assert.equal(peak(plain.sends.reverb), 0);
});

test('a recorded drum in stereo stays in stereo to its very end, also through the drive, and is then let go', () => {
  const stereo = { sr: RATE, chs: [wave(RATE, (i) => 0.5 * Math.sin(i / 10)), wave(RATE, () => 0)] };
  const drums = kit([pad(1, { source: 'sound', clip: { sound: 1 }, drive: 0.5, envelope: { attack: 0, hold: 0, decay: 0.2 } })], [stereo]);
  const { left, right } = hear(drums, 1, [[0, 0]]);
  assert.ok(peak(left) > 0.05);
  assert.equal(peak(right), 0);
  assert.ok(drums.voices.every((v) => v.sound === null));
});

test('what is sent is not there any more when the pads are silent', () => {
  const { sends } = hear(kit([pad(1, { synth: { ...BODY, bodyDecay: 0.05 }, sends: { reverb: 1, delay: 1 } })]), 1, [[0, 0]]);
  assert.ok(peak(sends.reverb) > 0.1);
  assert.equal(peak(sends.reverb, 0.6 * RATE) + peak(sends.delay, 0.6 * RATE), 0);
});

test('a kit that is changed while it sounds does not click, and its pads can be moved and removed', () => {
  const steady = { ...BODY, tone: 250, bodyDecay: 20 };
  const changes = [{ volume: -20 }, { pan: 1 }, { drive: 0.8 }, { tune: 5 }, { synth: { ...steady, tone: 400 } }, { synth: { ...steady, body: 0.2 } }, { filter: { type: 'band', cutoff: 500 } },
    { sends: { reverb: 1 } }, { source: 'sound' }, { choke: 3 }, { envelope: { attack: 0.5, decay: 1 } }];
  for (const drive of [0, 0.5]) {
    for (const change of changes) {
      const drums = kit([pad(1, { drive, synth: steady })]);
      const { left, right } = hear(drums, 0.5, [[0, 0]], [[0.25, () => drums.set({ ...DEFAULTS, pads: [pad(1, { drive, synth: steady, ...change })] })]]);
      // A click is a jump that is larger than the sound's own, before and after.
      for (const x of [left, right]) {
        const own = Math.max(jump(x, 0.1 * RATE, 0.24 * RATE), jump(x, 0.27 * RATE, 0.5 * RATE)), most = jump(x, 0.24 * RATE, 0.27 * RATE);
        assert.ok(most < own * 1.5, `${drive} ${JSON.stringify(change)}: ${most / own}`);
      }
    }
  }
  // Moved: what sounds is still its own pad. Removed: it ends.
  const a = pad(1, { synth: { ...steady, tone: 300 } }), b = pad(2, { synth: { ...steady, tone: 900 } });
  const moved = kit([a, b]);
  const { left } = hear(moved, 1, [[0, 0]], [[0.3, () => moved.set({ ...DEFAULTS, pads: [b, a] })]]);
  assert.ok(tone(left, 300, 0.5 * RATE) > 0.1 && tone(left, 900, 0.5 * RATE) < 1e-3);
  const removed = kit([a, b]);
  const gone = hear(removed, 1, [[0, 0], [0.5, 0]], [[0.3, () => removed.set({ ...DEFAULTS, pads: [b] })]]).left;
  assert.ok(jump(gone, 0.28 * RATE, 0.35 * RATE) < jump(gone, 0.1 * RATE, 0.2 * RATE) * 2, 'without a click');
  assert.ok(tone(gone, 300, 0.4 * RATE, 0.49 * RATE) < 1e-3 && tone(gone, 900, 0.6 * RATE) > 0.1, 'and its place is the next pad\'s');
});

test('Stop lets the hits go, and they fade in their release', () => {
  const drums = kit([pad(1, { envelope: { attack: 0, decay: 10, release: 0.05 }, synth: { ...BODY, bodyDecay: 10 } })]);
  const { left } = hear(drums, 1, [[0, 0]], [[0.3, () => drums.releaseAll()]]);
  assert.ok(rms(left, 0.2 * RATE, 0.3 * RATE) > 0.1);
  assert.equal(peak(left, 0.5 * RATE), 0);
});

test('whatever a pad is set to, it is finite and not too loud, with many hits at once', () => {
  const extremes = { tone: [10, 20000], bodyDecay: [0, 10], noiseDecay: [0, 10], bright: [20, 20000], click: [0, 1], noise: [0, 1], metal: [0, 1], body: [0, 1] };
  for (let n = 0; n < 16; n++) {
    const synth = Object.fromEntries(Object.entries(extremes).map(([key, range], i) => [key, range[(n >> (i % 4)) & 1]]));
    const more = { synth, drive: n % 3 ? 1 : 0, tune: [-48, 0, 48][n % 3], drop: { amount: [-48, 48][n % 2], time: n % 2 ? 0 : 2 }, filter: { type: ['low', 'high', 'band'][n % 3], cutoff: [20, 20000][n % 2], resonance: 1 } };
    const { left } = hear(kit([pad(1, more)]), 0.4, Array.from({ length: 30 }, (_, i) => [i * 0.005, 0]));
    assert.ok(left.every(Number.isFinite) && peak(left) < 200, n + ': ' + peak(left));
  }
});

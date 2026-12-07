'use strict';
// Whatever a song says, the engine must not freeze, run out of memory, get stuck or put out what is not
// sound. The cases are from the security review of 2026-11-29 (docs/review), where each of them did.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../../src/engine/engine.js');
const { scoreOf } = require('../../src/engine/score.js');
const { render } = require('../../src/engine/render.js');
const { soundOf, effectOf, number, MOST, RANGES } = require('../../src/engine/song.js');
const { DEFAULTS: SYNTH } = require('../../src/engine/synth.js');
const { DEFAULTS: FORMANT } = require('../../src/engine/formant.js');
const { DEFAULTS: LFO } = require('../../src/engine/lfo.js');
const { DEFAULTS: EFFECTS, NAMES } = require('../../src/engine/effects.js');
const { Random } = require('../../src/engine/random.js');
const FX = require('../../src/fx.js');
const { RATE, rms, peak } = require('./listen.js');
const { track, strip, song, bigSong, worstSong, recordedSong, largeSamplers } = require('./songs.js');

const HOLD = { 1: [[0, 4, 57]] };
const engineFor = (s) => { const e = new Engine(RATE); e.setSong(s); e.setScore(scoreOf(s)); return e; };
function run(engine, blocks) {
  const left = new Float64Array(blocks * 128), R = new Float64Array(128);
  for (let b = 0; b < blocks; b++) engine.render(left.subarray(b * 128, b * 128 + 128), R);
  return left;
}
const change = (s, fn) => { const c = structuredClone(s); fn(c, c.tracks[0]); return c; };

test('recorded sounds that are too long together are refused before they take any memory', () => {
  const { soundsWithRoom, NO_ROOM, MOST } = require('../../src/engine/song.js');
  const { prepare, samplesOf, roomOf } = require('../../src/engine/recorded.js');
  for (const length of [1, 63, 64, 65, 1000, 44100]) {
    for (const sides of [1, 2, 3]) {
      const chs = Array.from({ length: sides }, () => new Float32Array(length));
      assert.ok(samplesOf(prepare({ sr: 44100, chs })) <= roomOf(chs), `${length} ${sides}`);
    }
  }
  const sound = (id, seconds, sides = 2) => ({ id, sr: 44100, chs: Array(sides).fill({ length: seconds * 44100 }) });
  assert.deepEqual(soundsWithRoom([sound(1, 600), sound(2, 600), sound(3, 100)]).map(({ id }) => id), [1, 3]);
  assert.equal(soundsWithRoom([sound(1, 14 * 60)]).length, 1, 'what the sentence says');
  assert.equal(soundsWithRoom([sound(1, 28 * 60, 1)]).length, 1);
  assert.equal(soundsWithRoom([sound(1, 15 * 60)]).length, 0);
  assert.ok(MOST.sounds * 4 <= 600e6);
  assert.throws(() => render(song([], {}), { sounds: [sound(1, 600), sound(2, 600)] }), { message: NO_ROOM });
  // A song that is refused for its length has not had its sounds made ready first.
  const untouched = new Proxy([], { get: (_, key) => { if (key === 'length') return 1000; throw new Error('made ready too early: ' + String(key)); } });
  const long = { ...song([track(1)], {}), tempo: 20, order: Array(1000).fill(1) };
  long.patterns[0].bars = 16;
  assert.throws(() => render(long, { sounds: [{ id: 1, sr: 44100, chs: [untouched] }] }), /too long to hold in memory/);
});

test('samplers and kits from a file: too much is refused, and whatever else is in them does no harm', () => {
  const { song: s, sounds } = recordedSong();
  const bad = (fn) => change(s, (c) => fn(c.tracks[0].instrument.sampler, c.tracks[1].instrument.drums));
  assert.throws(() => soundOf(bad((sampler) => { sampler.zones = Array(MOST.zones + 1).fill({}); })), /512 zones/);
  assert.throws(() => soundOf(bad((sampler, drums) => { drums.pads = Array.from({ length: 65 }, (_, i) => ({ id: i + 1 })); })), /64 drums/);
  for (const ids of [[1, 1], [0], [-1], [1.5], ['1'], [1e10], [undefined]]) {
    assert.throws(() => soundOf(bad((sampler, drums) => { drums.pads = ids.map((id) => ({ id })); })), /numbers its pads wrongly/, String(ids));
  }
  const values = [NaN, Infinity, -Infinity, 1e300, -1e300, 1e-300, 0.5, -1, 'x', null, undefined, {}, [], true, '__proto__'];
  const r = new Random(8);
  const spoil = (thing) => {
    for (const key of Object.keys(thing)) {
      if (key === 'id') continue;
      if (thing[key] && typeof thing[key] === 'object' && r.next() < 0.7) spoil(thing[key]);
      else if (r.next() < 0.5) thing[key] = values[Math.floor(r.next() * values.length)];
    }
  };
  for (let n = 0; n < 150; n++) {
    const c = bad((sampler, drums) => {
      sampler.zones.forEach(spoil);
      spoil(sampler);
      drums.pads.forEach(spoil);
    });
    c.tracks[0].effects = c.tracks[1].effects = [];
    const { left, right } = render({ ...c, master: { ...c.master, effects: [] }, order: [1] }, { sounds, end: 'loop' });
    for (const x of [left, right]) assert.ok(x.every(Number.isFinite), 'song ' + n);
  }
});

// A pad's layers (drums.js), checked as a sampler's: in order, at most so many, and their sounds count in the kit and in the song.
test('a pad\'s layers are checked, and one layer is its clip', () => {
  const kit = (pads) => soundOf({ tracks: [{ id: 1, kind: 'drums', instrument: { drums: { pads } } }] }).tracks[0].instrument.drums;
  const pad = (data) => kit([{ id: 1, source: 'sound', ...data }]).pads[0];
  const two = pad({ layers: [{ to: 0.5, clip: { sound: 1 } }, { to: 0.7, clip: { sound: 2, start: 9.4 } }] });
  assert.deepEqual([two.clip, two.layers.map(({ to, clip }) => [to, clip.sound, clip.start, clip.reverse])], [undefined, [[0.5, 1, 0, false], [1, 2, 9, false]]]);
  // One layer, or none, is the pad's clip, as before there were layers, and in the same place among its settings.
  for (const data of [{ layers: [{ to: 0.2, clip: { sound: 3 } }], clip: { sound: 4 } }, { layers: [], clip: { sound: 3 } }, { layers: 'x', clip: { sound: 3 } }]) {
    const one = pad(data);
    assert.deepEqual([one.layers, one.clip.sound, Object.keys(one)], [undefined, 3, Object.keys(pad({}))], JSON.stringify(data));
  }
  const refuse = (layers, why) => assert.throws(() => pad({ layers }), why, JSON.stringify(layers));
  for (const tops of [[0.5, 0.5, 1], [0.6, 0.4, 1], [1, 1], [NaN, 1], ['0.5', 1], [-0.1, 1], [undefined, 1], [0.5, Infinity, 1]]) refuse(tops.map((to) => ({ to, clip: {} })), /drum whose layers are out of order/);
  refuse(Array.from({ length: MOST.layers + 1 }, (_, i) => ({ to: i / (MOST.layers + 1), clip: {} })), /A drum can have 128 layers/);
  // A kit's sounds are those of all its pads' layers, and so are the song's.
  const pads = (count, each) => Array.from({ length: count }, (_, i) => ({ id: i + 1, source: 'sound', layers: Array.from({ length: each }, (__, k) => ({ to: (k + 1) / each, clip: {} })) }));
  assert.equal(kit(pads(MOST.zones / MOST.layers, MOST.layers)).pads.length, 4);
  assert.throws(() => kit([...pads(MOST.zones / MOST.layers, MOST.layers), { id: 99 }]), /A drum kit can have 512 sounds/);
  const tracks = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'drums', instrument: { drums: { pads: pads(MOST.zones / MOST.layers, MOST.layers) } } }));
  assert.equal(soundOf({ tracks: tracks(MOST.allZones / MOST.zones) }).tracks.length, 4);
  assert.throws(() => soundOf({ tracks: tracks(MOST.allZones / MOST.zones + 1) }), /2048 drum sounds in all/);
  // Whatever else is in them does no harm.
  const values = [NaN, Infinity, 1e300, -1, 0.5, 'x', null, undefined, {}, [], true];
  const r = new Random(5), any = () => values[Math.floor(r.next() * values.length)];
  for (let n = 0; n < 300; n++) {
    const layers = Array.from({ length: 1 + Math.floor(r.next() * 4) }, (_, i) => (r.next() < 0.2 ? any() : { to: r.next() < 0.3 ? any() : (i + 1) / 5, clip: r.next() < 0.2 ? any() : { sound: any(), start: any(), reverse: any() } }));
    try {
      const out = pad({ layers });
      for (const { to, clip } of out.layers || [{ to: 1, clip: out.clip }]) {
        assert.ok(Number.isFinite(to) && Number.isInteger(clip.sound) && Number.isInteger(clip.start) && typeof clip.reverse === 'boolean', JSON.stringify(layers));
      }
    } catch (err) {
      assert.match(err.message, /^A drum can have|layers are out of order/, JSON.stringify(layers));
    }
  }
});

// Layers of strength (sampler.js): in order, the last for all that is left, at most so many, and their zones count with the rest.
test('a sampler\'s layers are checked, and one layer is its zones', () => {
  const sampler = (data) => soundOf({ tracks: [{ id: 1, kind: 'sampler', instrument: { sampler: data } }] }).tracks[0].instrument.sampler;
  const two = sampler({ layers: [{ to: 0.5, zones: [{ sound: 1 }] }, { to: 0.7, zones: [{ sound: 2, high: 60 }, {}] }] });
  assert.deepEqual([two.zones, two.layers.map(({ to, zones }) => [to, zones.map(({ sound, high }) => [sound, high])])], [undefined, [[0.5, [[1, 127]]], [1, [[2, 60], [0, 127]]]]]);
  // One layer, or none, is the sampler's zones, as before there were layers.
  for (const data of [{ layers: [{ to: 0.2, zones: [{ sound: 3 }] }], zones: [{ sound: 4 }] }, { layers: [], zones: [{ sound: 3 }] }, { layers: 'x', zones: [{ sound: 3 }] }]) {
    const one = sampler(data);
    assert.deepEqual([one.layers, one.zones.map(({ sound }) => sound)], [undefined, [3]], JSON.stringify(data));
  }
  const refuse = (layers, why) => assert.throws(() => sampler({ layers }), why, JSON.stringify(layers));
  for (const tops of [[0.5, 0.5, 1], [0.6, 0.4, 1], [1, 1], [NaN, 1], ['0.5', 1], [-0.1, 1], [undefined, 1], [0.5, Infinity, 1]]) refuse(tops.map((to) => ({ to, zones: [] })), /layers are out of order/);
  refuse(Array.from({ length: MOST.layers + 1 }, (_, i) => ({ to: i / (MOST.layers + 1), zones: [] })), /128 layers/);
  refuse([{ to: 0.5, zones: Array(MOST.zones).fill({}) }, { zones: [{}] }], /512 zones/);
  // The song's zones in all are those of every layer.
  const full = { layers: [{ to: 0.5, zones: Array(MOST.zones / 2).fill({}) }, { zones: Array(MOST.zones / 2).fill({}) }] };
  const tracks = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'sampler', instrument: { sampler: full } }));
  assert.equal(soundOf({ tracks: tracks(MOST.allZones / MOST.zones) }).tracks.length, 4);
  assert.throws(() => soundOf({ tracks: tracks(MOST.allZones / MOST.zones + 1) }), /2048 sampler sounds in all/);
  // The largest, which the load is measured with (tools/engine-load.js), is a song, and as large as there can be.
  const largest = soundOf(largeSamplers()).tracks.map(({ instrument: { sampler } }) => sampler.layers.map(({ zones }) => zones.length));
  assert.deepEqual([largest.flat().reduce((sum, n) => sum + n, 0), largest.length], [MOST.allZones, MOST.allZones / MOST.zones]);
  // Whatever else is in them does no harm.
  const values = [NaN, Infinity, 1e300, -1, 0.5, 'x', null, undefined, {}, [], true];
  const r = new Random(4), any = () => values[Math.floor(r.next() * values.length)];
  for (let n = 0; n < 300; n++) {
    const layers = Array.from({ length: 1 + Math.floor(r.next() * 4) }, (_, i) => (r.next() < 0.2 ? any() : { to: r.next() < 0.3 ? any() : (i + 1) / 5, zones: r.next() < 0.2 ? any() : [{ sound: 1, low: any(), root: any() }] }));
    try {
      const out = sampler({ layers });
      for (const { to, zones } of out.layers || [{ to: 1, zones: out.zones }]) assert.ok(Number.isFinite(to) && zones.every((zone) => Number.isInteger(zone.low) && Number.isInteger(zone.root)), JSON.stringify(layers));
    } catch (err) {
      assert.match(err.message, /^A sampler can have|layers are out of order/, JSON.stringify(layers));
    }
  }
});

test('every number and name in the settings has a range, and the usual value is in it', () => {
  const check = (usual, ranges, where) => {
    for (const [key, value] of Object.entries(usual)) {
      const at = `${where}.${key}`;
      if (typeof value === 'number') assert.ok(value >= ranges[key][0] && value <= ranges[key][1], at);
      else if (typeof value === 'string') assert.ok(ranges[key].includes(value), at);
      else if (Array.isArray(value)) continue;
      else if (typeof value === 'object') check(value, ranges[key], at);
    }
  };
  const { oscillators, ...rest } = SYNTH;
  check(rest, RANGES.synth, 'synth');
  oscillators.forEach((osc) => check(osc, RANGES.oscillator, 'oscillator'));
  check(require('../../src/engine/sampler.js').DEFAULTS, RANGES.sampler, 'sampler');
  check(require('../../src/engine/sampler.js').ZONE, RANGES.zone, 'zone');
  check(require('../../src/engine/drums.js').PAD, RANGES.pad, 'pad');
  check({ tune: require('../../src/engine/drums.js').DEFAULTS.tune }, RANGES.drums, 'drums');
  check(FORMANT, RANGES.formant, 'formant');
  check(LFO, RANGES.lfo, 'lfo');
  for (const name of NAMES) check(EFFECTS[name], RANGES[name], name);
});

test('a song is copied with all that is in range as it was, and nothing that does not belong there', () => {
  for (const s of [bigSong(), worstSong({ unison: 7 })]) {
    const out = soundOf(s);
    assert.deepEqual(soundOf(out), out, 'a checked song is not changed by another check');
    for (const [i, t] of s.tracks.entries()) {
      assert.deepEqual(out.tracks[i].instrument.synth, t.instrument.synth);
      assert.deepEqual(out.tracks[i].mix, t.mix);
      assert.deepEqual(out.tracks[i].sends, t.sends);
      t.effects.forEach((fx, k) => assert.deepEqual(out.tracks[i].effects[k], { ...fx, settings: { ...EFFECTS[fx.type], ...fx.settings } }));
    }
  }
  const odd = change(bigSong(), (c, t) => { c.extra = 1; t.extra = 1; t.instrument.synth.extra = 1; t.effects[0].settings.extra = 1; });
  assert.deepEqual(soundOf(odd), soundOf(bigSong()));
});

test('what is missing, of the wrong kind or not a number is as usual, the rest is in its range, and the inaudible is 0', () => {
  assert.deepEqual(soundOf({}).tracks, []);
  assert.deepEqual(soundOf(null), soundOf({}));
  assert.deepEqual([NaN, Infinity, -Infinity, '1', null, undefined, {}, [1], true].map((v) => number(v, 5, [0, 10])), Array(9).fill(5));
  assert.deepEqual([-3, 30, 1e-310, -1e-9, 1e-3].map((v) => number(v, 5, [0, 10])), [0, 10, 0, 0, 1e-3]);
  assert.equal(number(1e-310, 5, [1, 10]), 1);
  const bare = soundOf({ tracks: [{ id: 1, kind: 'synth' }] }).tracks[0];
  assert.deepEqual(bare.instrument, { synth: SYNTH, formant: FORMANT, lfo: LFO });
  assert.deepEqual([bare.mix, bare.sends, bare.effects], [{ volume: 0, pan: 0, mute: false, solo: false }, { reverb: 0, delay: 0 }, []]);
  assert.equal(soundOf({}).master.limiter.on, true, 'the limiter is on unless the song says no');
  const { synth, lfo } = soundOf({ tracks: [{ id: 1, kind: 'synth', instrument: { synth: { oscillators: [{ wave: 'constructor' }], filter: { type: '__proto__' } }, lfo: { moves: ['cutoff', 'x', 'cutoff'], shape: 5 } } }] }).tracks[0].instrument;
  assert.deepEqual([synth.oscillators[0].wave, synth.filter.type, lfo.moves, lfo.shape], ['saw', 'low', ['cutoff'], 'sine']);
});

test('too much of something, wrong ids and unknown names are refused', () => {
  const refuse = (s, why) => assert.throws(() => soundOf(s), why);
  const effects = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, type: 'eq' }));
  const tracks = (n, more = {}) => Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'synth', ...more }));
  refuse({ tracks: tracks(MOST.tracks + 1) }, /more than 32 tracks/);
  refuse({ tracks: tracks(1, { effects: effects(MOST.effects + 1) }) }, /too many effects/);
  refuse({ tracks: tracks(13, { effects: effects(8) }) }, /too many effects/);
  for (const id of [0, -1, 1.5, '1', null, 'constructor', 1e9 + 1]) refuse({ tracks: [{ id, kind: 'synth' }] }, /numbers its tracks wrongly/);
  refuse({ tracks: [{ id: 1, kind: 'synth' }, { id: 1, kind: 'synth' }] }, /numbers its tracks wrongly/);
  refuse({ master: { effects: [{ id: 1, type: 'eq' }, { id: 1, type: 'eq' }] } }, /numbers its effects wrongly/);
  for (const kind of ['kazoo', 'constructor', undefined, ['synth']]) refuse({ tracks: [{ id: 1, kind }] }, /no such instrument/);
  for (const type of ['nope', '__proto__', 'limiter', undefined, ['delay'], ['limiter']]) refuse({ master: { effects: [{ id: 1, type }] } }, /no such effect/);
  assert.throws(() => effectOf('toString', {}), /no such effect/);
});

test('a song that is refused changes nothing', () => {
  const good = song([track(1, { mix: { volume: -20 } })], HOLD);
  const e = engineFor(good), plain = engineFor(good);
  e.play();
  plain.play();
  run(e, 100);
  run(plain, 100);
  const bad = change(good, (c, t) => { t.mix.volume = 12; c.tempo = 60; c.master.limiter.on = true; c.master.effects = [{ id: 1, type: 'nope' }]; });
  assert.throws(() => e.setSong(bad), /no such effect/);
  assert.deepEqual(run(e, 200), run(plain, 200));
});

test('no tempo and no loop can keep a block from ending', () => {
  for (const tempo of [-120, Infinity, NaN, 0, 1e10, 1e-10, '120', undefined]) {
    const s = song([track(1)], HOLD, { tempo }), e = engineFor(s);
    for (const loop of [[0, 3840], [0, 1], [0, 0], [10, 0], [0, Infinity], [NaN, 5], [-5, 10]]) {
      e.play(0, loop);
      const began = process.hrtime.bigint();
      run(e, 20);
      assert.ok(Number(process.hrtime.bigint() - began) / 1e6 < 2000, `tempo ${tempo}, loop ${loop}`);
      assert.ok(Number.isFinite(e.tick));
    }
    e.play(NaN);
    run(e, 2);
    assert.ok(Number.isFinite(e.tick));
  }
});

test('stop lets every note go, also one played by hand, and silence ends all that rings', () => {
  const ringing = song([track(1, { synth: { volumeEnvelope: { attack: 0, decay: 0, sustain: 1, release: 10 } }, effects: [{ id: 1, type: 'reverb', on: true, settings: { decay: 20, mix: 0.5 } }] })], HOLD);
  const e = engineFor(ringing);
  e.play();
  e.liveOn(1, 5, 60, 1); // and no liveOff
  run(e, 300);
  e.stop();
  assert.deepEqual([e.playing, e.tracks[0].song.playing, e.tracks[0].live.playing], [false, 0, 0]);
  assert.ok(rms(run(e, 100)) > 0.001, 'what rings rings out');
  e.silence();
  const fading = run(e, 1);
  assert.ok(peak(fading) > 0 && Math.abs(fading[127]) === 0, 'it fades over a block');
  assert.equal(peak(run(e, 300)), 0);
  assert.equal(e.playing, false);
  e.play();
  assert.ok(peak(run(e, 100)) > 0.1, 'and it can be played again');
  e.silence();
  run(e, 1);
  assert.equal(peak(run(e, 100)), 0, 'also while it plays');
  // The longest times there can be do end.
  const longest = soundOf({ tracks: [{ id: 1, kind: 'synth', instrument: { synth: { volumeEnvelope: { release: 1e9 } } }, effects: [{ id: 1, type: 'reverb', settings: { decay: 1e9 } }] }] }).tracks[0];
  assert.deepEqual([longest.instrument.synth.volumeEnvelope.release, longest.effects[0].settings.decay], [10, 20]);
});

test('silence cannot be taken back by what comes before its block', () => {
  const ringing = song([track(1, { effects: [{ id: 1, type: 'reverb', on: true, settings: { decay: 20, mix: 0.5 } }] })], HOLD);
  for (const orders of ['silence', 'silence stop', 'stop silence', 'play silence', 'play silence stop', 'silence play stop', 'silence stop stop']) {
    const e = engineFor(ringing);
    e.play();
    run(e, 300);
    for (const order of orders.split(' ')) e[order]();
    run(e, 1);
    assert.equal(peak(run(e, 300)), 0, orders);
  }
  const e = engineFor(ringing);
  e.play();
  run(e, 300);
  e.silence();
  e.play();
  run(e, 1);
  assert.ok(peak(run(e, 100)) > 0.1, 'but a play after it plays');
  assert.equal(e.playing, true);
});

test('a song that is too loud in every block is stopped, and is played again when it is changed', () => {
  const eq = (id) => ({ id, type: 'eq', on: true, settings: { low: 24, mid: 24, high: 24 } });
  const loud = song([track(1, { mix: { volume: 12 }, effects: [1, 2, 3, 4, 5, 6, 7, 8].map(eq) })], { 1: Array.from({ length: 64 }, (_, i) => [i / 16, 4, 40 + (i % 40)]) },
    { master: { ...strip({ effects: [1, 2, 3, 4, 5, 6, 7, 8].map(eq) }), limiter: { on: true, ceiling: -1 } } });
  const e = engineFor(loud);
  e.play(0, [0, 3840]);
  const out = run(e, 3000);
  assert.ok(out.every((x) => Math.abs(x) <= 1));
  assert.equal(e.broken, true);
  assert.ok(e.failures < 300, String(e.failures));
  e.setSong(change(loud, (c, t) => { t.effects = []; c.master.effects = []; }));
  assert.equal(e.broken, false);
  e.play();
  assert.ok(peak(run(e, 100)) > 0.05);
});

test('no more notes start together on a track than it could play, also from the middle of them', () => {
  const s = song([track(1), track(2)], { 1: Array.from({ length: 5000 }, () => [1, 2, 57]), 2: [[1, 2, 60]] });
  assert.equal(scoreOf(s).rows.length / 7, MOST.together + 1);
  const spread = song([track(1)], { 1: Array.from({ length: 5000 }, (_, i) => [i / 5000, 3, 57]) });
  const e = engineFor(spread);
  let started = 0;
  const was = e.start;
  e.start = function (...args) { started++; return was.apply(this, args); };
  e.play(2 * 960);
  assert.equal(started, MOST.together);
});

test('a small song cannot make a score that fills the memory', () => {
  const rows = (s) => scoreOf(s).rows.length / 7;
  const repeated = song([track(1)], { 1: [[0, 1, 57, 1, { repeat: 1e8 }]] });
  assert.equal(rows(repeated), MOST.repeat);
  for (const repeat of [Infinity, NaN, -5, 0, '9', null]) assert.equal(rows(song([track(1)], { 1: [[0, 1, 57, 1, { repeat }]] })), 1, String(repeat));
  const many = song([track(1)], { 1: Array.from({ length: 1000 }, (_, i) => [i / 300, 0.1, 57]) });
  assert.equal(rows(many), 1000);
  many.order = Array(200).fill(1);
  assert.equal(rows(many), 200000);
  many.order.push(1);
  assert.throws(() => scoreOf(many), /more than 200000 notes/);
  // Notes that are left out are looked at too, and tracks that are too many or the same one cannot multiply them.
  const junk = song([track(1)], { 1: Array.from({ length: 5000 }, () => [NaN, 1, 57]) });
  junk.patterns = Array.from({ length: 100 }, (_, i) => ({ ...junk.patterns[0], id: i + 1 }));
  junk.order = junk.patterns.map((p) => p.id);
  assert.throws(() => scoreOf(junk), /more than 400000 notes/);
  assert.throws(() => scoreOf({ ...junk, tracks: Array(20000).fill(junk.tracks[0]) }), /more than 32 tracks/);
  for (const shape of [{}, { tracks: 5, patterns: 'x', order: {} }, { tracks: [null], patterns: [null, { id: 1, notes: 5 }], order: [1, null] }]) assert.equal(scoreOf(shape).rows.length, 0);
  many.order = Array(MOST.order + 1).fill(99);
  assert.throws(() => scoreOf(many), /too long/);
  // Notes that make no sense are left out, and names that every object has are not notes.
  const odd = song([track(1), { ...track(2), id: 'constructor' }], { 1: [[NaN, 1, 57], [-1, 1, 57], [0, NaN, 57], [0, Infinity, 57], [0, -1, 57], [0, 1, 'x'], [0, 1, 999, 7, { slide: 1e9 }]] });
  assert.deepEqual([...scoreOf(odd).rows], [0, 960, 0, 127, 1, 48, 0]);
});

test('Render refuses a song too long to hold, before it takes any memory, by the limit the rest of Wave has', () => {
  assert.equal(FX.tooLarge(MOST.samples, 1), false);
  assert.equal(FX.tooLarge(MOST.samples + 1, 1), true);
  const s = song([track(1)], HOLD);
  s.patterns[0].bars = 1e9; // 16, the most there can be
  assert.equal(scoreOf(s).length, 16 * 4 * 960);
  s.order = Array(60).fill(1);
  for (const end of ['ring', 'loop']) assert.throws(() => render(s, { end }), /too long to hold in memory/);
});

test('an effect that has never been on is not made, and one that is turned on is as a new one', () => {
  const effect = (on, mix = 0.5) => ({ id: 1, type: 'delay', on, settings: { mix, sync: false, seconds: 0.1, feedback: 0.9 } });
  const s = song([track(1, { effects: [effect(false)] })], { 1: [[0, 0.5, 57], [2, 0.5, 57]] });
  const e = engineFor(s);
  e.play();
  run(e, 10);
  assert.equal(e.tracks[0].slots[0].fx, null);
  // On while it sounds, off when it has an echo in it, and on again in the silence: the echo is gone.
  const turn = (on) => e.setSong(change(s, (c, t) => { t.effects = [effect(on)]; }));
  turn(true);
  run(e, 100);
  turn(false);
  run(e, 150);
  turn(true);
  assert.equal(peak(run(e, 50)), 0);
});

test('numbers that are none do not get out or stay, should they ever get in', () => {
  const s = song([track(1, { effects: [{ id: 1, type: 'reverb', on: true, settings: { mix: 0.5 } }] })], { 1: [[0, 1, 57], [2, 1, 57]] },
    { master: { ...strip({ effects: [{ id: 1, type: 'reverb', on: true, settings: { mix: 0.5 } }, { id: 2, type: 'compressor', on: true }] }), limiter: { on: false, ceiling: -1 } } });
  for (const bad of [NaN, Infinity, 1e200]) {
    for (const put of [(e) => { e.tracks[0].slots[0].fx.lines[0].data.fill(bad); }, (e) => { e.master.gainL.value = bad; }, (e) => { e.master.slots[1].fx.reduction = -bad; }, (e) => { e.tracks[0].song.voices[0].l1 = bad; }]) {
      const e = engineFor(s);
      e.play();
      run(e, 50);
      put(e);
      const out = run(e, 900); // past the second note, with no new play
      assert.ok(out.every((x) => Number.isFinite(x) && Math.abs(x) < 10), `${bad} ${put}`);
      assert.ok(peak(out, 700 * 128) > 0.05, `the song goes on: ${bad} ${put}`);
    }
  }
});

test('levels too small to hear do not slow the engine down', () => {
  const time = (s) => { const e = engineFor(s); e.play(); run(e, 60); const t = process.hrtime.bigint(); run(e, 150); return Number(process.hrtime.bigint() - t) / 1e6; };
  const tiny = (fn) => { const s = worstSong(); s.tracks = s.tracks.slice(0, 2); if (fn) fn(s); return s; };
  time(tiny()); // the first is slow before the code is fast
  const usual = Math.min(time(tiny()), time(tiny()));
  const levels = Math.min(...[1, 2].map(() => time(tiny((s) => s.tracks.forEach((t) => t.instrument.synth.oscillators.forEach((o) => { o.level = 1e-310; }))))));
  const strengths = Math.min(...[1, 2].map(() => time(tiny((s) => Object.values(s.patterns[0].notes).flat().forEach((n) => { n.strength = 1e-312; })))));
  // They took 25 and 18 times as long (measured 2026-11-29).
  assert.ok(levels < usual * 3, `levels: ${levels.toFixed(0)} ms, usually ${usual.toFixed(0)}`);
  assert.ok(strengths < usual * 3, `strengths: ${strengths.toFixed(0)} ms, usually ${usual.toFixed(0)}`);
});

// Any kind of wrong value in any place, and the engine goes on with sound under its ceiling.
test('songs with wrong values anywhere never break it', () => {
  const r = new Random(5), pick = (list) => list[Math.floor(r.next() * list.length)];
  const WRONG = [NaN, Infinity, -Infinity, 1e308, -1e308, 1e-310, 0, -1, '1', 'x', null, undefined, true, [], {}, 'constructor'];
  const places = (thing, at = [], out = []) => {
    for (const key of Object.keys(thing)) {
      out.push([...at, key]);
      if (thing[key] && typeof thing[key] === 'object' && !at.includes('patterns')) places(thing[key], [...at, key], out);
    }
    return out;
  };
  const base = bigSong();
  base.tracks = base.tracks.slice(0, 2);
  const all = places({ ...base, patterns: undefined, order: undefined });
  const e = engineFor(base);
  e.play(0, [0, 3840]);
  let refused = 0, played = 0;
  for (let n = 0; n < 250; n++) {
    const s = structuredClone(base);
    for (let k = 0; k < 1 + r.next() * 4; k++) {
      const place = pick(all);
      let thing = s;
      for (const key of place.slice(0, -1)) thing = thing && typeof thing === 'object' ? thing[key] : null;
      if (thing && typeof thing === 'object') thing[place[place.length - 1]] = pick(WRONG);
    }
    s.master = s.master && typeof s.master === 'object' ? { ...s.master, limiter: { on: true, ceiling: -1 } } : s.master;
    try { e.setSong(s); played++; } catch (err) { assert.match(err.message, /^(The song |no such )/); refused++; }
    const out = run(e, 12);
    assert.ok(out.every(Number.isFinite) && peak(out) <= 10 ** (-1 / 20) + 1e-12, JSON.stringify(s).slice(0, 300));
  }
  assert.ok(refused > 20 && played > 100, `${refused} refused, ${played} played`);
  assert.equal(e.failures, 0);
});

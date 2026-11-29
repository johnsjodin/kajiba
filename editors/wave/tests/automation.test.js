'use strict';
// A song's automation: its file, what happens to it when the song changes, and its points.
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Auto = require('../src/automation.js');
const Presets = require('../src/presets.js');
const Compose = require('../src/compose.js');
const { MOST, soundOf } = require('../src/engine/song.js');
const { scoreOf } = require('../src/engine/score.js');

const VOLUME = 'mix.volume', CUTOFF = 'instrument.synth.filter.cutoff';
const p = (tick, value, step) => (step ? { tick, value, step: true } : { tick, value });
const read = (song) => Song.read(JSON.parse(JSON.stringify(song)));
const put = (song, id, points, { track = song.tracks[0].id, pattern = song.patterns[0].id } = {}) => Auto.setPoints(song, pattern, track, id, points);
const curves = (song, pattern = 0) => song.patterns[pattern].automation;

test('what a file says about a point must be numbers, and names that are no settings are not looked at for long', () => {
  const tracks = soundOf({ tracks: [{ id: 1, kind: 'synth' }] }).tracks, count = () => ({ points: 0, curves: new Set() });
  const of = (tick) => Auto.readAutomation({ 1: { 'mix.volume': [{ tick, value: -3 }] } }, tracks, 10000, count());
  for (const bad of ['1', [5], null, undefined, true, NaN, {}]) assert.deepEqual(of(bad), {}, String(bad));
  assert.deepEqual(of(4.6), { 1: { 'mix.volume': [{ tick: 5, value: -3 }] } });
  const many = (n, length) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i).padStart(length, 'x.'), []]));
  const began = performance.now();
  assert.deepEqual(Auto.readAutomation({ 1: { ['x.'.repeat(5e6)]: [], 'mix.volume': [{ tick: 0, value: -3 }] } }, tracks, 10000, count()), { 1: { 'mix.volume': [{ tick: 0, value: -3 }] } });
  assert.throws(() => Auto.readAutomation({ 1: many(100000, 20) }, tracks, 10000, count()), /automation curves for 256 settings/);
  const shared = count();
  Auto.readAutomation({ 1: many(40000, 20) }, tracks, 10000, shared);
  assert.throws(() => Auto.readAutomation({ 1: many(40000, 20) }, tracks, 10000, shared), /automation curves for 256 settings/);
  assert.ok(performance.now() - began < 1500);
});

test('the points and the part of the line in view are found without going through them all, and no more is drawn than is seen', () => {
  const points = Array.from({ length: 1000 }, (_, i) => ({ tick: 10 * i, value: 0 }));
  assert.deepEqual([-5, 0, 1, 10, 9990, 9991].map((tick) => Auto.countBefore(points, tick)), [0, 0, 1, 1, 999, 1000]);
  assert.equal(Auto.countBefore([], 5), 0);
  assert.deepEqual([0, 5, 6].map((tick) => Auto.countBefore([[0, 1], [5, 1], [5, 2], [9, 1]], tick, ([at]) => at)), [0, 1, 3]);
  // What is in one row of pixels is drawn from side to side, once, and goes on from where it was last.
  const line = [[0, 0.9], [2, 0.1], [4, 0.5], [6, 0.05], [9, 0.2], [40, 0.3], [90, 0.31], [99, 1]];
  assert.deepEqual(Auto.thinned(line, 1, 7, 100, 0.1), [[0.05, 100.5], [0.5, 100.5], [0.2, 100.5], [0.3, 104], [0.31, 109]]);
  const steep = Array.from({ length: 20000 }, (_, i) => [i, i % 2 ? 1 : 0]), drawn = Auto.thinned(steep, 0, 20000, 0, 1 / 30);
  assert.ok(drawn.length <= 3 * Math.ceil(20000 / 30) && drawn.some(([x]) => x === 0) && drawn.some(([x]) => x === 1), String(drawn.length));
  assert.deepEqual(Auto.thinned([], 0, 0, 0, 1), []);
});

test('what comes after the end of a pattern does nothing, and is said to do nothing, but is kept', () => {
  let song = Song.changePattern(put(put(Song.blank(1), VOLUME, [p(0, -20), p(9600, -6)]), CUTOFF, [p(9600, 500)]), 2, () => ({ bars: 1 }));
  const of = (id) => [Auto.playedOf(song, 2, 1, id), Auto.patternsWith(song, 1, id)];
  assert.deepEqual([of(VOLUME), of(CUTOFF)], [[[p(0, -20)], ['Pattern']], [[], []]]);
  assert.deepEqual([Auto.idsIn(song, 2, 1), Auto.idsOf(song, 1), Auto.pointsOf(song, 2, 1, CUTOFF).length], [[VOLUME], [VOLUME], 1]);
  // And no point that is not there can be the chosen one.
  const point = (at) => Compose.settle(song, Compose.settle(song), { curves: { 1: VOLUME }, point: at }).point;
  assert.deepEqual([point(0), point(1)], [0, null]);
  song = Song.changePattern(song, 2, () => ({ bars: 4 }));
  assert.deepEqual([Auto.idsIn(song, 2, 1), Auto.playedOf(song, 2, 1, VOLUME) === Auto.pointsOf(song, 2, 1, VOLUME), point(1)], [[VOLUME, CUTOFF], true, 1]);
});

test('a song\'s curves are saved and read back, and nothing else is', () => {
  const song = put(put(Song.blank(1), VOLUME, [p(0, -20), p(960, 0, true), p(1920, -6)]), CUTOFF, [p(0, 200)]);
  assert.deepEqual(read(song), song);
  assert.deepEqual(curves(read(song)), { 1: { [VOLUME]: [p(0, -20), p(960, 0, true), p(1920, -6)], [CUTOFF]: [p(0, 200)] } });
  const given = JSON.parse(JSON.stringify(song));
  given.patterns[0].automation = {
    1: {
      [VOLUME]: [p(960, 99), p(0, -99), p(960, -3), { tick: 1, value: 'x' }, { tick: -1, value: 0 }, { tick: 1e9, value: 0 }, { tick: 10.4, value: 0, step: 'yes', more: 1 }, null, 7],
      [CUTOFF]: [], 'instrument.lfo.rate': [p(0, 1)], 'mix.mute': [p(0, 1)], 'instrument.drums.tune': [p(0, 1)], constructor: [p(0, 1)], __proto__x: [p(0, 1)], 'effects.77.mix': [p(0, 1)],
    },
    99: { [VOLUME]: [p(0, 0)] },
    x: 3,
  };
  assert.deepEqual(curves(Song.read(given)), { 1: { [VOLUME]: [p(0, -60), p(10, 0), p(960, -3)] } });
  for (const strange of [undefined, null, 7, 'x', [], { 1: null }, { 1: [p(0, 0)] }, { 1: { [VOLUME]: { 0: p(0, 0) } } }]) {
    given.patterns[0].automation = strange;
    assert.deepEqual(curves(Song.read(given)), {}, JSON.stringify(strange));
  }
  // From a file __proto__ can be a name of its own.
  given.patterns[0].automation = JSON.parse('{"1":{"__proto__":[{"tick":0,"value":1}],"mix.pan":[{"tick":0,"value":1}]},"__proto__":{"1":{"mix.volume":[{"tick":0,"value":1}]}}}');
  assert.deepEqual(curves(Song.read(given)), { 1: { 'mix.pan': [p(0, 1)] } });
});

test('a song can have so much automation, and one that can be opened can always be saved and played', () => {
  const many = Array.from({ length: MOST.points }, (_, i) => p(i, 0));
  const full = put(Song.blank(1), VOLUME, many);
  assert.equal(curves(read(full))[1][VOLUME].length, MOST.points);
  assert.ok(scoreOf(full));
  assert.throws(() => put(full, CUTOFF, [p(0, 500)]), /20,000 automation points/);
  assert.throws(() => put(Song.blank(1), VOLUME, [...many, p(MOST.points, 0)]), /20,000/);
  assert.equal(curves(put(full, VOLUME, many.slice(1)))[1][VOLUME].length, MOST.points - 1, 'fewer is always possible');
  const over = JSON.parse(JSON.stringify(full));
  over.patterns[0].automation[1][CUTOFF] = [p(0, 500)];
  assert.throws(() => Song.read(over), /20,000 automation points/);
  // A copy of the pattern has as many again.
  assert.throws(() => Song.addPattern(full, full.patterns[0].id, true), /20,000 automation points/);
  assert.ok(Song.addPattern(full, full.patterns[0].id).id, 'but a new one has none');

  // The settings that have a curve in any pattern are counted once.
  let song = Song.addTrack(Song.blank(1), 'drums').song, n = 0;
  for (let i = 0; i < 20; i++) song = Song.addPad(song, song.tracks[1].id).song;
  const kit = song.tracks[1], ids = Song.padsOf(kit).flatMap(({ id }) => ['tune', 'pan', 'volume', 'drive', 'driveMix', 'drop.amount', 'drop.time', 'synth.tone', 'synth.body'].map((name) => `instrument.drums.pads.${id}.${name}`));
  song = Song.addPattern(song, song.patterns[0].id).song;
  assert.ok(ids.length > MOST.curves);
  const low = (id) => Auto.targetOf(Song.trackOf(song, kit.id), id).range[0];
  for (const id of ids.slice(0, MOST.curves)) song = put(song, id, [p(0, low(id))], { track: kit.id, pattern: song.patterns[n++ % 2].id });
  song = put(song, ids[0], [p(0, low(ids[0]))], { track: kit.id, pattern: song.patterns[1].id });
  assert.throws(() => put(song, ids[MOST.curves], [p(0, 0)], { track: kit.id }), /curves for 256 settings/);
  assert.deepEqual(read(song), song);
  assert.ok(scoreOf(song));
  const more = JSON.parse(JSON.stringify(song));
  more.patterns[0].automation[kit.id][ids[MOST.curves]] = [p(0, 0)];
  assert.throws(() => Song.read(more), /curves for 256 settings/);
});

test('curves go with what they are about: a track, a drum or an effect, and they are told by its id', () => {
  let { song, id } = Song.addTrack(Song.blank(1), 'drums');
  const pads = () => Song.padsOf(Song.trackOf(song, id)), of = (pad, name = 'tune') => `instrument.drums.pads.${pad.id}.${name}`;
  const [kick, snare] = pads();
  for (const which of [of(kick), of(snare), 'instrument.drums.tune']) song = put(song, which, [p(0, 2)], { track: id });
  song = put(song, VOLUME, [p(0, 0)]);
  assert.deepEqual(Object.keys(curves(Song.movePad(song, id, snare.id, 0))[id]), [of(kick), of(snare), 'instrument.drums.tune']);
  const without = Song.removePad(song, id, kick.id);
  assert.deepEqual([Object.keys(curves(without)[id]), curves(without)[1]], [[of(snare), 'instrument.drums.tune'], curves(song)[1]]);
  assert.deepEqual(curves(Song.removeTrack(song, id)), { 1: curves(song)[1] });
  // A copy of a pattern has the same curves, and changing it does not change the first one.
  const copied = Song.addPattern(song, song.patterns[0].id, true), changed = put(copied.song, of(kick), [], { track: id, pattern: copied.id });
  assert.deepEqual([Object.keys(curves(changed, 0)[id]).length, Object.keys(curves(changed, 1)[id]).length], [3, 2]);
  assert.deepEqual(Auto.patternsWith(changed, id, of(snare)), ['Pattern', 'Pattern 2']);
  assert.deepEqual(Auto.patternsWith(changed, id, of(kick)), ['Pattern']);
  assert.deepEqual(Auto.idsOf(changed, id), [of(kick), of(snare), 'instrument.drums.tune']);
  // Another kit: those of the drums that are gone go too, and none is ever another drum's.
  const small = Presets.load(song, id, 'mine:small', { ...pads()[0] && Song.trackOf(song, id).instrument, drums: { tune: 0, pads: [{ ...snare, id: 1 }] } });
  assert.deepEqual([Song.padsOf(Song.trackOf(small, id)).map((pad) => pad.id), Object.keys(curves(small)[id])], [[snare.id], [of(snare), 'instrument.drums.tune']]);
  // An effect.
  const eq = { id: 900, type: 'eq', on: true, settings: { lowCut: 0, low: 0, mid: 0, midHz: 1000, high: 0 } };
  let mixed = put({ ...Song.changeTrack(song, 1, () => ({ effects: [eq] })), nextId: 901 }, 'effects.900.mid', [p(0, 3)]);
  assert.deepEqual(read(mixed), mixed);
  mixed = Auto.pruned(Song.changeTrack(mixed, 1, () => ({ effects: [] })), 1);
  assert.deepEqual(curves(mixed)[1], curves(song)[1]);
  assert.equal(Auto.pruned(mixed, 1), mixed, 'the same song when there is nothing to take away');
});

test('when all the ids are given anew, the curves of drums and effects follow', () => {
  let { song, id } = Song.addTrack(Song.blank(1), 'drums');
  const [, snare] = Song.padsOf(Song.trackOf(song, id));
  const eq = { id: MOST.id - 5, type: 'eq', on: true, settings: { lowCut: 0, low: 0, mid: 0, midHz: 1000, high: 0 } };
  song = { ...Song.changeTrack(song, id, () => ({ effects: [eq] })), nextId: MOST.id - 4 };
  song = put(put(put(song, `instrument.drums.pads.${snare.id}.tune`, [p(0, 2)], { track: id }), `effects.${eq.id}.mid`, [p(0, 3)], { track: id }), VOLUME, [p(0, -3)], { track: id });
  const now = read(song), kit = now.tracks[1];
  assert.ok(now.nextId < 1000);
  assert.deepEqual(curves(now), { [kit.id]: { [`instrument.drums.pads.${Song.padsOf(kit)[1].id}.tune`]: [p(0, 2)], [`effects.${kit.effects[0].id}.mid`]: [p(0, 3)], [VOLUME]: [p(0, -3)] } });
  assert.deepEqual(read(now), now);
});

test('points are added, moved, changed and removed, and none goes past those beside it', () => {
  const list = [p(0, 1), p(100, 2, true), p(200, 3)], same = (out, points, at) => assert.deepEqual(out, { points, at });
  same(Auto.add(list, 50, 9), [p(0, 1), p(50, 9), p(100, 2, true), p(200, 3)], 1);
  same(Auto.add([], 50, 9), [p(50, 9)], 0);
  same(Auto.add(list, 300, 9), [...list, p(300, 9)], 3);
  same(Auto.add(list, 100, 9), [p(0, 1), p(100, 9, true), p(200, 3)], 1);
  same(Auto.remove(list, 1), [p(0, 1), p(200, 3)], null);
  same(Auto.change(list, 0, { step: true }), [p(0, 1, true), p(100, 2, true), p(200, 3)], 0);
  same(Auto.change(list, 1, { step: false }), [p(0, 1), p(100, 2), p(200, 3)], 1);
  same(Auto.move(list, 1, 150.4, 5, 1000), [p(0, 1), p(150, 5, true), p(200, 3)], 1);
  same(Auto.move(list, 1, 500, 5, 1000), [p(0, 1), p(199, 5, true), p(200, 3)], 1);
  same(Auto.move(list, 1, -50, 5, 1000), [p(0, 1), p(1, 5, true), p(200, 3)], 1);
  same(Auto.move(list, 0, -50, 1, 1000), list, 0);
  same(Auto.move(list, 2, 5000, 3, 1000), [...list.slice(0, 2), p(999, 3)], 2);
  same(Auto.move(list, 2, 5000, 3, 150), list, 2); // one that is after the pattern's end is not moved by that
  for (const out of [Auto.move(list, 1, 100, 2, 1000), Auto.change(list, 1, {}), Auto.change(list, 0, { value: 1 })]) assert.equal(out.points, list, 'nothing has changed');
});

test('the line is what the engine plays, and the point nearest to the pointer is taken', () => {
  const target = Auto.targetOf(Song.blank(1).tracks[0], 'mix.pan');
  assert.deepEqual(Auto.lineOf(target, [p(100, -1), p(300, 1, true), p(500, 0)], 1000), [[0, 0], [100, 0], [100, 0], [300, 1], [300, 1], [500, 1], [500, 0.5], [1000, 0.5]]);
  assert.deepEqual(Auto.lineOf(target, [], 1000), []);
  const at = (tick) => Auto.valueAt(target, [p(100, -1), p(300, 1, true), p(500, 0)], tick, 1000);
  assert.deepEqual([0, 100, 200, 300, 499, 500, 999].map(at), [-1, -1, 0, 1, 1, 0, 0]);
  assert.equal(Auto.valueAt(target, [], 5, 1000), null);
  assert.deepEqual([Auto.hit([[0, 0], [10, 0]], 6, 0, 8), Auto.hit([[0, 0], [10, 0]], 4, 0, 8), Auto.hit([[0, 0]], 9, 0, 8), Auto.hit([], 0, 0, 8)], [1, 0, -1, -1]);
});

'use strict';
// Takes (round robin, Kajiba's docs/wave-takes.md): a zone or a drum's clip with other recordings of what it plays.
const test = require('node:test');
const assert = require('node:assert/strict');
const Recorded = require('../../src/engine/recorded.js');
const { Sampler, DEFAULTS, ZONE, takesIn, takeOf, nextTake } = require('../../src/engine/sampler.js');
const { Drums, DEFAULTS: KIT, PAD } = require('../../src/engine/drums.js');
const { soundOf, MOST } = require('../../src/engine/song.js');
const { Engine } = require('../../src/engine/engine.js');
const { scoreOf } = require('../../src/engine/score.js');
const { render } = require('../../src/engine/render.js');
const { RATE, tone, peak, play } = require('./listen.js');
const { recordedSong } = require('./songs.js');

const FREQS = [300, 700, 1100];
const sine = (freq) => ({ sr: RATE, chs: [Float32Array.from({ length: RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * freq * i) / RATE))] });
const sounds = () => new Map(FREQS.map((freq, i) => [i + 1, Recorded.prepare(sine(freq))]));
const SHORT = { volumeEnvelope: { ...DEFAULTS.volumeEnvelope, release: 0.005 } };
const zoneOf = (zone) => ({ ...ZONE, root: 69, ...zone, loop: { ...ZONE.loop } });
const samplerOf = (zones) => new Sampler(RATE, sounds(), { ...DEFAULTS, ...SHORT, zones: zones.map(zoneOf) });
const GAP = 0.1; // seconds from one note to the next

// Which of the three sounds each of `n` notes in a row played (-1 for none), one every GAP seconds.
function heard(instrument, n, on) {
  const events = [];
  for (let i = 0; i < n; i++) events.push([i * GAP, () => on(i)]);
  const { left } = play(instrument, n * GAP, events);
  return Array.from({ length: n }, (_, i) => {
    const from = Math.round((i * GAP + 0.01) * RATE), to = Math.round((i * GAP + 0.07) * RATE);
    return FREQS.findIndex((freq) => tone(left, freq, from, to) > 0.05);
  });
}
const notes = (sampler, n, seed = 0) => heard(sampler, n, (i) => {
  sampler.noteOn(i, 69, 1, seed + i * 7919, 0.08 * RATE);
});
const THREE = [{ sound: 1, takes: [{ sound: 2 }, { sound: 3 }] }];

test('the next take is never the last one, comes from the chance, and one alone is always played', () => {
  for (const count of [2, 3, 4, 16]) {
    const seen = new Set();
    for (let last = -1; last < count; last++) {
      for (let k = 0; k < 200; k++) {
        const r = k / 200, take = nextTake(count, last, r);
        assert.ok(Number.isInteger(take) && take >= 0 && take < count, `${count} ${last} ${r}: ${take}`);
        if (last >= 0) assert.notEqual(take, last, `${count} after ${last} with ${r}`);
        if (last === 0) seen.add(take);
      }
      assert.equal(nextTake(count, last, 0.999999) < count, true);
    }
    // After the first, every other one can come next.
    assert.equal(seen.size, count - 1, String(count));
  }
  // Two go in turn, and one, or none, is always its own.
  assert.deepEqual([0, 1, 0, 1].map((last) => nextTake(2, last, 0.7)), [1, 0, 1, 0]);
  for (const r of [0, 0.5, 0.99]) assert.deepEqual([nextTake(1, -1, r), nextTake(1, 0, r), nextTake(0, -1, r)], [0, 0, 0]);
  // A last take that is no longer there is as none.
  assert.ok(nextTake(3, 7, 0.5) < 3);
});

test('a take plays its own sound, places and loop, with the rest of its zone', () => {
  const loop = { on: true, start: 50, end: 300, fade: 9 };
  const zone = { ...zoneOf({ sound: 1, low: 40, reverse: true }), loop: { on: true, start: 5, end: 90, fade: 2 }, takes: [{ sound: 2, tune: 30, level: 0.5, start: 10, end: 400, loop }] };
  const take = takeOf(zone, 1), { takes, ...own } = zone;
  assert.deepEqual(take, { ...own, sound: 2, tune: 30, level: 0.5, start: 10, end: 400, loop });
  assert.equal(takeOf(zone, 0), zone);
  assert.equal(takeOf(zone, 1), take, 'made once');
  assert.equal(takeOf(zone, 2), null);
  assert.equal(takeOf(zoneOf({ sound: 1 }), 1), null);
  assert.deepEqual([takesIn(zoneOf({})), takesIn(zone)], [1, 2]);
});

test('notes in a row never play the same take twice, and all of them are played', () => {
  const played = notes(samplerOf(THREE), 30);
  assert.ok(played.every((take) => take >= 0), played.join(' '));
  for (let i = 1; i < played.length; i++) assert.notEqual(played[i], played[i - 1], played.join(' '));
  assert.deepEqual([...new Set(played)].sort(), [0, 1, 2]);
  // With two they go in turn.
  const two = notes(samplerOf([{ sound: 1, takes: [{ sound: 2 }] }]), 8);
  assert.ok(two.join('') === '01010101' || two.join('') === '10101010', two.join(''));
  // A zone without takes plays its sound each time.
  assert.deepEqual(notes(samplerOf([{ sound: 3 }]), 6), [2, 2, 2, 2, 2, 2]);
});

test('the same notes play the same takes after a reset, and other seeds other takes', () => {
  const first = notes(samplerOf(THREE), 20);
  // Whichever take played last before it, a reset forgets it.
  for (let before = 1; before <= 6; before++) {
    const sampler = samplerOf(THREE);
    notes(sampler, before, 1000);
    sampler.reset();
    assert.deepEqual(notes(sampler, 20), first, 'as Render plays what was heard, after ' + before);
  }
  assert.deepEqual(notes(samplerOf(THREE), 20), first);
  assert.notDeepEqual(notes(samplerOf(THREE), 20, 5), first);
});

test('each zone and each layer has its own last take', () => {
  // Two zones side by side: what one plays does not move the other's.
  const zones = [{ sound: 1, high: 60, root: 50, takes: [{ sound: 2 }] }, { sound: 3, low: 61, takes: [{ sound: 1 }] }];
  const sampler = samplerOf(zones);
  const played = heard(sampler, 12, (i) => sampler.noteOn(i, i % 3 === 2 ? 69 : 50, 1, i * 31, 0.08 * RATE));
  const low = played.filter((_, i) => i % 3 !== 2), high = played.filter((_, i) => i % 3 === 2);
  for (let i = 1; i < low.length; i++) assert.notEqual(low[i], low[i - 1], played.join(' '));
  for (let i = 1; i < high.length; i++) assert.notEqual(high[i], high[i - 1], played.join(' '));
});

test('a take has its own tune and level', () => {
  const sampler = samplerOf([{ sound: 1, takes: [{ sound: 1, tune: 100 * 12 * Math.log2(330 / 300), level: 0.5 }] }]);
  const { left } = play(sampler, 0.2, [[0, () => sampler.noteOn(1, 69, 1, 3, 0.08 * RATE)], [0.1, () => sampler.noteOn(2, 69, 1, 4, 0.08 * RATE)]]);
  const at = (i, freq) => tone(left, freq, Math.round((i * 0.1 + 0.01) * RATE), Math.round((i * 0.1 + 0.07) * RATE));
  // One is the zone's own, the other the take: higher and half as loud.
  const [own, other] = at(0, 300) > 0.05 ? [0, 1] : [1, 0];
  assert.ok(at(other, 330) > 0.05 && at(other, 300) < 0.02, `${at(other, 330)} ${at(other, 300)}`);
  assert.ok(Math.abs(at(other, 330) / at(own, 300) - 0.5) < 0.05, String(at(other, 330) / at(own, 300)));
});

test('a take is looped by its own loop, and the zone by its own', () => {
  const loop = { on: true, start: 4410, end: 8820, fade: 400 };
  const sampler = samplerOf([{ sound: 1, takes: [{ sound: 2, loop }] }]);
  const { left } = play(sampler, 3, [[0, () => sampler.noteOn(1, 69, 1, 3, 1.4 * RATE)], [1.5, () => sampler.noteOn(2, 69, 1, 4, 1.4 * RATE)]]);
  // The sounds are a second long: what is heard after that is the take's loop.
  const late = (from, freq) => tone(left, freq, Math.round((from + 1.1) * RATE), Math.round((from + 1.3) * RATE));
  const [own, take] = late(0, 700) > 0.05 ? [1.5, 0] : [0, 1.5];
  assert.ok(late(take, 700) > 0.1, 'the take goes on in its loop: ' + late(take, 700));
  assert.ok(peak(left, Math.round((own + 1.05) * RATE), Math.round((own + 1.3) * RATE)) < 1e-3, 'the zone, without a loop, has ended');
});

test('a note whose take goes away fades out, and one whose take stays goes on', () => {
  const run = (next) => {
    const sampler = samplerOf([{ sound: 1, takes: [{ sound: 2 }, { sound: 3 }] }]);
    const block = { render: (L, R, from, to) => { if (from === 0) sampler.move(0, 0); sampler.render(L, R, from, to); } };
    let took = -1;
    const { left } = play(block, 0.5, [[0, () => { sampler.noteOn(1, 69, 1, 11, Infinity); took = sampler.voices.find((v) => v.volume.on).take; }], [0.2, () => sampler.set({ ...sampler.settings, zones: next(took) })]]);
    return { left, took };
  };
  // The takes go: a note playing one of them fades out; one playing the zone's own goes on.
  const gone = run(() => [zoneOf({ sound: 1 })]);
  if (gone.took === 0) assert.ok(tone(gone.left, 300, 0.3 * RATE, 0.5 * RATE) > 0.1);
  else assert.ok(peak(gone.left, 0.3 * RATE, 0.5 * RATE) < 1e-3, 'take ' + gone.took);
  // Its take is changed to another sound: it fades out.
  const changed = run((took) => [zoneOf({ sound: took === 0 ? 3 : 1, takes: [{ sound: took === 1 ? 3 : 2 }, { sound: took === 2 ? 1 : 3 }] })]);
  assert.ok(peak(changed.left, 0.3 * RATE, 0.5 * RATE) < 1e-3, 'take ' + changed.took);
});

test('a drum plays its clip\'s takes in the same way, never the same one twice', () => {
  // Each hit stops the one before (its choke group), so that one is heard at a time.
  const pad = { id: 4, ...PAD, source: 'sound', choke: 1, envelope: { ...PAD.envelope, release: 0.005 }, clip: { ...PAD.clip, sound: 1, takes: [{ sound: 2 }, { sound: 3, start: 0, end: 0 }] } };
  const drums = new Drums(RATE, sounds(), { ...KIT, pads: [pad] });
  const block = { render: (L, R, from, to) => { if (from === 0) { drums.move(0, 0); drums.clearSends(); } drums.render(L, R, from, to); } };
  const played = heard(block, 24, (i) => drums.noteOn(i, 0, 1, i * 13));
  assert.ok(played.every((take) => take >= 0), played.join(' '));
  for (let i = 1; i < played.length; i++) assert.notEqual(played[i], played[i - 1], played.join(' '));
  assert.deepEqual([...new Set(played)].sort(), [0, 1, 2]);
  drums.reset();
  assert.deepEqual(heard(block, 24, (i) => drums.noteOn(i, 0, 1, i * 13)), played);
});

// The takes as they play are made with the settings, not by a note: nothing is made on the audio thread while it plays (voices.js;
// code review 2026-12-08, finding 1). Counted as the cache of them is filled (sampler.js, takeOf).
// The take that played last is kept in a Map whose spots are put there with the settings too: a note, also after a reset, only
// changes one (optimizer 2026-12-08, finding 1: the first note at each spot added it, again after every reset).
test('the takes as they play are made with new settings, and a note makes none', () => {
  const weak = WeakMap.prototype.set, { set } = Map.prototype;
  let made = 0;
  const counted = (fn) => {
    made = 0;
    WeakMap.prototype.set = function counting(...args) { made++; return weak.apply(this, args); };
    Map.prototype.set = function counting(key, value) { if (!this.has(key)) made++; return set.call(this, key, value); };
    try { fn(); } finally { WeakMap.prototype.set = weak; Map.prototype.set = set; }
    return made;
  };
  const sampler = samplerOf(THREE);
  assert.equal(counted(() => notes(sampler, 4)), 0, 'notes of a new sampler');
  assert.equal(counted(() => sampler.set({ ...sampler.settings, zones: THREE.map(zoneOf) })) > 0, true, 'new settings make them');
  assert.equal(counted(() => notes(sampler, 4)), 0, 'notes after new settings');
  assert.equal(counted(() => { sampler.reset(); notes(sampler, 4); }), 0, 'notes after a reset');
  const pad = { id: 4, ...PAD, source: 'sound', layers: [{ to: 0.5, clip: { ...PAD.clip, sound: 1, takes: [{ sound: 2, start: 0, end: 0 }] } }, { to: 1, clip: { ...PAD.clip, sound: 3, takes: [{ sound: 1, start: 0, end: 0 }] } }] };
  const drums = new Drums(RATE, sounds(), { ...KIT, pads: [pad] }), hits = () => heard(drums, 6, (i) => drums.noteOn(i, 0, i % 2 ? 1 : 0.3, i * 13));
  assert.equal(counted(hits), 0, 'hits on both layers');
  assert.equal(counted(() => { drums.reset(); hits(); }), 0, 'hits after a reset');
});

test('a song\'s takes are read as the rest of it: whole places, in range, and none is no takes', () => {
  const { song } = recordedSong(), sampler = song.tracks[0].instrument.sampler, kit = song.tracks[1].instrument.drums;
  sampler.zones[0].takes = [{ sound: 6.4, tune: 900, level: -1, start: 3.6, end: 7, loop: { on: true, end: 99.7 }, low: 3, extra: 1 }, {}];
  kit.pads[1].clip.takes = [{ sound: 6, start: 100, end: 200, tune: 3, loop: { on: true } }];
  const read = soundOf(song), zone = read.tracks[0].instrument.sampler.zones[0], off = { on: false, start: 0, end: 0, fade: 0 };
  assert.deepEqual(zone.takes, [{ sound: 6, tune: 100, level: 0, start: 4, end: 7, loop: { ...off, on: true, end: 100 } }, { sound: 0, tune: 0, level: 1, start: 0, end: 0, loop: off }]);
  // The zone's own loop is not a take's.
  assert.equal(zone.loop.start, 4000);
  assert.deepEqual(read.tracks[1].instrument.drums.pads[1].clip.takes, [{ sound: 6, start: 100, end: 200 }]);
  // No takes, an empty list or something else is none at all, so a song without them is as it was.
  for (const none of [undefined, [], 'x', 3]) {
    sampler.zones[0].takes = none;
    assert.equal('takes' in soundOf(song).tracks[0].instrument.sampler.zones[0], false, String(none));
  }
  assert.equal('takes' in soundOf(recordedSong().song).tracks[1].instrument.drums.pads[1].clip, false);
  sampler.zones[0].takes = Array.from({ length: MOST.takes + 1 }, () => ({ sound: 5 }));
  assert.throws(() => soundOf(song), /A sound can have 17 takes/); // (as Add take and the SFZ reader say it)
  sampler.zones[0].takes = Array.from({ length: MOST.takes }, () => ({ sound: 5 }));
  assert.equal(soundOf(song).tracks[0].instrument.sampler.zones[0].takes.length, MOST.takes);
});

test('each take counts as a zone, or a drum\'s sound, towards the most an instrument and a song can have', () => {
  const zones = (n) => Array.from({ length: n }, () => ({ sound: 5, takes: Array.from({ length: MOST.takes - 1 }, () => ({ sound: 6 })) }));
  const withZones = (lists) => {
    const { song } = recordedSong();
    song.tracks = lists.map((list, i) => ({ ...song.tracks[0], id: i + 1, instrument: { ...song.tracks[0].instrument, sampler: { zones: list } } }));
    return song;
  };
  // 32 zones with 15 takes each are 512 sounds, as many as a sampler can have; one more is too many.
  const per = MOST.zones / MOST.takes;
  assert.doesNotThrow(() => soundOf(withZones([zones(per)])));
  assert.throws(() => soundOf(withZones([[...zones(per), { sound: 5 }]])), /512 zones and takes/);
  // Four such samplers fill the song.
  assert.doesNotThrow(() => soundOf(withZones(Array.from({ length: MOST.allZones / MOST.zones }, () => zones(per)))));
  assert.throws(() => soundOf(withZones([...Array.from({ length: MOST.allZones / MOST.zones }, () => zones(per)), [{ sound: 5, takes: [{ sound: 6 }] }]])), /sampler sounds in all/);
  // A drum's takes in the same way, in the kit and in the song.
  const kit = (clips) => {
    const { song } = recordedSong();
    song.tracks[1].instrument.drums.pads = Array.from({ length: clips.length }, (_, i) => ({ id: i + 1, source: 'sound', clip: clips[i] }));
    return song;
  };
  const full = Array.from({ length: per }, () => ({ sound: 5, takes: Array.from({ length: MOST.takes - 1 }, () => ({ sound: 6 })) }));
  assert.doesNotThrow(() => soundOf(kit(full)));
  assert.throws(() => soundOf(kit([...full, { sound: 5 }])), /512 sounds and takes|512 sounds/);
});

test('Render gives what the engine plays with takes too, and the takes are heard', () => {
  const withTakes = () => {
    const { song, sounds: list } = recordedSong();
    song.tracks[0].instrument.sampler.zones[0].takes = [{ sound: 6, tune: 20 }, { sound: 5, start: 3000, level: 0.7 }];
    song.tracks[1].instrument.drums.pads[1].clip.takes = [{ sound: 6, start: 500 }, { sound: 5, start: 4000, end: 12000 }];
    return { song, sounds: list };
  };
  const { song, sounds: list } = withTakes(), { left, right } = render(song, { sounds: list });
  const engine = new Engine(RATE), blocks = Math.floor(left.length / 128);
  for (const sound of list) engine.setSound(sound.id, Recorded.prepare(sound));
  engine.setSong(song);
  engine.setScore(scoreOf(song));
  engine.play();
  const L = new Float32Array(blocks * 128), R = new Float32Array(blocks * 128);
  for (let i = 0; i < L.length; i += 128) engine.render(L.subarray(i, i + 128), R.subarray(i, i + 128));
  const late = engine.latency;
  assert.deepEqual([left.subarray(0, L.length - late), right.subarray(0, R.length - late)], [L.subarray(late), R.subarray(late)]);
  // Played twice, the same; without the takes, not.
  assert.deepEqual(render(withTakes().song, { sounds: list }).left, left);
  const plain = recordedSong();
  assert.notDeepEqual(render(plain.song, { sounds: plain.sounds }).left, left);
});

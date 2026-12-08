'use strict';
// Automation: which settings can have a curve, how a value goes, and the curves as rows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { soundOf, RANGES } = require('../../src/engine/song.js');
const Auto = require('../../src/engine/automation.js');
const Controls = require('../../src/controls.js');
const Knobs = require('../../src/knobs.js');
const { Engine } = require('../../src/engine/engine.js');
const { scoreOf, readOf } = require('../../src/engine/score.js');
const { render } = require('../../src/engine/render.js');
const { prepare } = require('../../src/engine/recorded.js');
const { bigSong, recordedSong, withCurves } = require('./songs.js');
const { RATE, dB, rms, peak, jump, tone } = require('./listen.js');

const PPQ = 960, BEAT = RATE / 2; // at 120

const track = (kind, more = {}) => soundOf({ tracks: [{ id: 1, kind, instrument: { drums: { pads: [{ id: 7 }, { id: 9 }] }, sampler: { zones: [{ sound: 1 }] } }, effects: [{ id: 31, type: 'eq' }, { id: 32, type: 'delay' }], ...more }] }).tracks[0];

test('a setting is found by its way, also in a drum and an effect by their ids', () => {
  const synth = track('synth'), drums = track('drums');
  const of = (one, id) => { const { holder, key, scale, part, effect } = Auto.targetOf(one, id); return [holder[key], scale, part, effect]; };
  assert.deepEqual(of(synth, 'instrument.synth.filter.cutoff'), [8000, 'log', 'synth', null]);
  assert.deepEqual(of(synth, 'instrument.synth.oscillators.1.level'), [0.5, 'even', 'synth', null]);
  assert.deepEqual(of(synth, 'instrument.formant.vowel'), [0, 'even', 'formant', null]);
  assert.deepEqual(of(synth, 'instrument.lfo.depth'), [0, 'even', 'lfo', null]);
  assert.deepEqual(of(synth, 'mix.volume'), [0, 'level', 'mix', null]);
  assert.deepEqual(of(synth, 'sends.reverb'), [0, 'even', 'sends', null]);
  assert.deepEqual(of(synth, 'effects.31.midHz'), [1000, 'log', 'effects', 31]);
  assert.equal(Auto.targetOf(drums, 'instrument.drums.pads.9.drop.time').holder, drums.instrument.drums.pads[1].drop);
  assert.equal(Auto.targetOf(track('sampler'), 'instrument.sampler.volumeEnvelope.release').scale, 'times');
});

test('nothing else is, whatever the id says', () => {
  const synth = track('synth'), drums = track('drums'), sampler = track('sampler');
  for (const id of [
    null, 7, {}, '', '.', 'id', 'kind', 'mix', 'mix.mute', 'mix.solo', 'mix.other', 'instrument', 'instrument.synth', 'instrument.drums.tune', 'instrument.synth.filter', 'instrument.synth.filter.type',
    'instrument.synth.unison', 'instrument.synth.oscillators.0.octave', 'instrument.synth.oscillators.0.wave', 'instrument.synth.oscillators.5.level', 'instrument.synth.oscillators.length', 'instrument.synth.oscillators',
    'instrument.lfo.rate', 'instrument.lfo.beats', 'instrument.lfo.shape', 'effects', 'effects.31', 'effects.31.settings.low', 'effects.99.low', 'effects.32.sync', 'effects.32.other', 'effects.0.low',
    'constructor.name', '__proto__.x', 'instrument.__proto__.x', 'instrument.constructor.length', 'mix.constructor', 'mix.__proto__', 'mix.toString.length',
  ]) assert.equal(Auto.targetOf(synth, id), null, String(id));
  for (const id of ['instrument.drums.pads.8.tune', 'instrument.drums.pads.0.tune', 'instrument.drums.pads.7.choke', 'instrument.drums.pads.7.clip.start', 'instrument.drums.pads.length', 'instrument.drums.pads']) assert.equal(Auto.targetOf(drums, id), null, id);
  for (const id of ['instrument.sampler.zones.0.level', 'instrument.sampler.zones.length']) assert.equal(Auto.targetOf(sampler, id), null, id);
  const layered = soundOf({ tracks: [{ id: 1, kind: 'sampler', instrument: { sampler: { layers: [{ to: 0.5, zones: [{ sound: 1 }] }, { zones: [{ sound: 2 }] }] } } }] }).tracks[0];
  for (const id of ['instrument.sampler.layers.0.to', 'instrument.sampler.layers.1.zones.0.level', 'instrument.sampler.layers.length']) assert.equal(Auto.targetOf(layered, id), null, id);
  assert.notEqual(Auto.targetOf(layered, 'instrument.sampler.filter.cutoff'), null);
  assert.equal(Auto.targetOf(null, 'mix.volume'), null);
  assert.equal(Auto.targetOf({ mix: 5 }, 'mix.volume'), null);
});

test('a curve goes from place to place as its knob does, in every control that can have one', () => {
  let seen = 0;
  for (const [kind, groups] of [['synth', ['voice', 'synth', 'track']], ['sampler', ['voice', 'track']], ['drums', ['pad', 'track']]]) {
    const one = track(kind);
    for (const group of groups) {
      for (const id of Object.keys(Controls.CONTROLS[group])) {
        const base = Controls.baseOf(one, group, { pad: 7 });
        const way = [...base, ...Controls.wayOf(id)].map((part, i) => (group === 'pad' && i === 3 ? 7 : part)).join('.');
        const target = Auto.targetOf(one, way), { knob } = Controls.controlOf(group, id), { range, curve } = Knobs.KNOBS[knob];
        if (!target) {
          assert.ok(/octave$|unison$|lfo\.(rate|beats)$|drums\.tune$/.test(way), way + ' can have no curve');
          continue;
        }
        seen++;
        assert.deepEqual(target.range, range, way);
        assert.equal(target.scale, curve, way);
        for (const p of [0, 0.1, 0.5, 0.77, 1]) {
          const value = Auto.valueOf(target, p);
          assert.ok(Math.abs(Auto.placeOf(target, value) - p) < 1e-9, way + ' ' + p);
          assert.ok(Math.abs(Knobs.placeOf(knob, value) - p) < 1e-9, way + ' ' + p);
        }
      }
    }
  }
  assert.ok(seen > 70, String(seen));
});

test('every number of every effect has a scale that goes both ways, and stays in its range', () => {
  for (const type of ['eq', 'compressor', 'drive', 'chorus', 'filter', 'delay', 'reverb']) {
    const one = track('synth', { effects: [{ id: 5, type }] });
    for (const [key, range] of Object.entries(RANGES[type])) {
      if (typeof range[0] !== 'number') continue;
      const target = Auto.targetOf(one, 'effects.5.' + key);
      assert.ok(target, type + ' ' + key);
      for (const p of [0, 0.3, 1, -4, 9]) {
        const value = Auto.valueOf(target, p);
        assert.ok(value >= range[0] && value <= range[1] && Number.isFinite(value), `${type} ${key} ${p}: ${value}`);
        if (p >= 0 && p <= 1) assert.ok(Math.abs(Auto.placeOf(target, value) - p) < 1e-9, `${type} ${key} ${p}`);
      }
    }
  }
});

test('a curve\'s rows cover its pattern, with lines, steps, and what comes before the first point and after the last', () => {
  const target = { scale: 'even', range: [0, 1] };
  const rows = (points, from = 0, length = 1000) => Auto.rowsOf(target, points, from, length);
  assert.deepEqual(rows([]), []);
  assert.deepEqual(rows([{ tick: 100, value: 0.2 }]), [0, 100, 0.2, 0.2, 100, 1000, 0.2, 0.2]);
  assert.deepEqual(rows([{ tick: 0, value: 0.2 }, { tick: 400, value: 0.8, step: true }, { tick: 600, value: 0.1 }], 5000),
    [5000, 5400, 0.2, 0.8, 5400, 5600, 0.8, 0.8, 5600, 6000, 0.1, 0.1]);
  assert.deepEqual(rows([{ tick: 0, value: 5 }, { tick: 0, value: 0.5 }, { tick: 1000, value: 0 }]), [0, 1000, 0.5, 0.5], 'one outside the pattern is not played, and of two at once the last one is');
  const at = { rows: Float64Array.from([...rows([{ tick: 0, value: 0 }, { tick: 400, value: 1 }]), ...rows([{ tick: 0, value: 0.5 }], 3000)]), at: 0 };
  for (const [tick, place] of [[0, 0], [100, 0.25], [399, 0.9975], [400, 1], [999, 1], [1000, -1], [2999.9, -1], [3000, 0.5], [3999, 0.5], [4000, -1], [9e9, -1], [200, 0.5], [-1, -1], [0, 0], [NaN, -1]]) {
    const is = Auto.placeAt(at, tick);
    assert.ok(Math.abs(is - place) < 1e-12, tick + ': ' + is);
  }
});

// ---- in the engine

// A song of one track (with all a song from a file has), with the notes and curves of each of its patterns (of one bar), one after the other.
function songOf(one, patterns, more = {}) {
  return {
    tempo: 120, beatsPerBar: 4, seed: 3, tracks: soundOf({ tracks: [{ id: 1, kind: 'synth', ...one }] }).tracks,
    patterns: patterns.map(({ notes = [], hits = [], automation = {} }, i) => ({ id: 10 + i, bars: 1, notes: { 1: notes }, hits: { 1: hits }, automation: { 1: automation } })),
    order: patterns.map((_, i) => 10 + i), master: { limiter: { on: false } }, ...more,
  };
}
const SINE = { instrument: { synth: { oscillators: [{ on: true, wave: 'sine', octave: 0, level: 1 }, { on: false }], filter: { cutoff: 20000 }, volumeEnvelope: { attack: 0.005, decay: 0.1, sustain: 1, release: 0.05 } } } };
const LONG = [{ start: 0, length: 4 * PPQ, key: 69, strength: 1 }];
const level = (out, beat, beats = 0.1) => dB(rms(out.left, beat * BEAT, (beat + beats) * BEAT));

test('a level follows its curve, and is the knob\'s again in a pattern with none', () => {
  const plain = render(songOf(SINE, [{ notes: LONG }, { notes: LONG }]));
  const moved = render(songOf(SINE, [{ notes: LONG, automation: { 'mix.volume': [{ tick: PPQ, value: -24 }, { tick: 2 * PPQ, value: -12 }, { tick: 3 * PPQ, value: 6, step: true }] } }, { notes: LONG }]));
  for (const [beat, gain] of [[0.5, -24], [0.8, -24], [1.98, -12], [3.2, 6], [3.8, 6], [4.5, 0], [7, 0]]) {
    const is = level(moved, beat, 0.02) - level(plain, beat, 0.02);
    assert.ok(Math.abs(is - gain) < 0.3, beat + ': ' + is.toFixed(2));
  }
  // Between two points it is where the knob would be, half way between them.
  const target = Auto.targetOf(track('synth'), 'mix.volume'), half = Auto.valueOf(target, (Auto.placeOf(target, -24) + Auto.placeOf(target, -12)) / 2);
  assert.ok(Math.abs(level(moved, 1.49, 0.02) - level(plain, 1.49, 0.02) - half) < 0.3);
});

// What each way to move a setting does, as [what, the track, its curve, what is heard where].
const MOVES = [
  ['a cutoff', { instrument: { synth: { oscillators: [{ on: true, wave: 'saw', octave: 0, level: 1 }, { on: false }], filter: { cutoff: 5000, resonance: 0 } } } }, 'instrument.synth.filter.cutoff', 5000, 300, (x, a, b) => tone(x, 4400, a, b) / tone(x, 440, a, b)],
  ['a vowel', { instrument: { ...SINE.instrument, synth: { oscillators: [{ on: true, wave: 'saw', octave: -1, level: 1 }, { on: false }], filter: { cutoff: 20000 } }, formant: { mix: 1, vowel: 0, glide: 0.1 } } }, 'instrument.formant.vowel', 0, 2, (x, a, b) => tone(x, 1100, a, b) / tone(x, 220, a, b)],
  ['what the voices play', { instrument: { synth: { ...SINE.instrument.synth, noise: 1 } } }, 'instrument.synth.noise', 1, 0, (x, a, b) => Math.sqrt(Math.max(0, rms(x, a, b) ** 2 - tone(x, 440, a, b) ** 2 / 2)) + 1e-4],
  ['an effect', { ...SINE, effects: [{ id: 5, type: 'filter', settings: { type: 'low', cutoff: 18000 } }] }, 'effects.5.cutoff', 18000, 60, (x, a, b) => rms(x, a, b)],
  ['an EQ', { ...SINE, effects: [{ id: 5, type: 'eq', settings: { midHz: 440 } }] }, 'effects.5.mid', 0, -24, (x, a, b) => rms(x, a, b)],
  ['the formant\'s mix', { ...SINE, instrument: { ...SINE.instrument, formant: { vowel: 2 } } }, 'instrument.formant.mix', 0, 1, (x, a, b) => 1 / tone(x, 440, a, b)],
];
test('each kind of setting follows its curve: it is as with the knob there, and goes back', () => {
  for (const [what, one, id, base, to, heard] of MOVES) {
    const at = (song) => { const { left } = render(song); return (beat) => heard(left, beat * BEAT, (beat + 0.4) * BEAT); };
    const set = JSON.parse(JSON.stringify(soundOf(songOf(one, [])).tracks[0])), target = Auto.targetOf(set, id);
    target.holder[target.key] = to;
    const low = at(songOf(set, [{ notes: LONG }]))(1.5), high = at(songOf(one, [{ notes: LONG }]))(1.5);
    const moved = at(songOf(one, [{ notes: LONG, automation: { [id]: [{ tick: 0, value: to, step: true }, { tick: 2 * PPQ, value: base, step: true }] } }, { notes: LONG }]));
    assert.ok(Math.abs(dB(high / low)) > 3, what + ' is heard: ' + dB(high / low).toFixed(1));
    assert.ok(Math.abs(dB(moved(1.5) / low)) < 1, `${what} is moved: ${dB(moved(1.5) / low).toFixed(2)} dB off`);
    for (const beat of [3, 5.5]) assert.ok(Math.abs(dB(moved(beat) / high)) < 1, `${what} is back at ${beat}: ${dB(moved(beat) / high).toFixed(2)} dB off`);
  }
});

test('a drum has a curve of its own, by its id, also when it has been moved in the kit', () => {
  const pad = (id, tone1) => ({ id, synth: { tone: tone1, body: 1, bodyDecay: 0.2, click: 0 }, volume: 0 });
  const hits = [0, 1, 2, 3].flatMap((beat) => [{ start: beat * PPQ, length: 100, pad: 7, strength: 1 }]);
  const curve = { 'instrument.drums.pads.7.volume': [{ tick: 0, value: 0, step: true }, { tick: 2 * PPQ, value: -20, step: true }] };
  for (const pads of [[pad(7, 200), pad(9, 900)], [pad(9, 900), pad(7, 200)]]) {
    const { left } = render(songOf({ kind: 'drums', instrument: { drums: { pads } } }, [{ hits, automation: curve }]));
    const hit = (beat) => peak(left, beat * BEAT, (beat + 0.5) * BEAT);
    assert.ok(Math.abs(dB(hit(0) / hit(1))) < 0.5);
    assert.ok(Math.abs(dB(hit(1) / hit(3)) - 20) < 1, dB(hit(1) / hit(3)).toFixed(1));
  }
});

test('a curve never clicks, however steep it is and whatever it moves', () => {
  for (const [what, one, id, base, to] of MOVES.filter(([what]) => what !== 'what the voices play')) {
    const zigzag = Array.from({ length: 16 }, (_, i) => ({ tick: (i * PPQ) / 4, value: i % 2 ? base : to, step: i % 4 < 2 }));
    const own = (song) => jump(render(song).left, 0.1 * BEAT, 3.9 * BEAT);
    const set = JSON.parse(JSON.stringify(soundOf(songOf(one, [])).tracks[0])), target = Auto.targetOf(set, id);
    target.holder[target.key] = to;
    const most = Math.max(own(songOf(one, [{ notes: LONG }])), own(songOf(set, [{ notes: LONG }])));
    const moved = own(songOf(one, [{ notes: LONG, automation: { [id]: zigzag } }]));
    assert.ok(moved < 1.5 * most, `${what}: ${moved.toFixed(4)}, and ${most.toFixed(4)} without`);
  }
});

test('it is the same every time it is played, as in Render, and from wherever it is played', () => {
  const automation = { 'mix.pan': [{ tick: 0, value: -1 }, { tick: 3 * PPQ, value: 1 }], ...Object.fromEntries(MOVES.slice(0, 3).map(([, , id, base, to]) => [id, [{ tick: 0, value: base }, { tick: 3 * PPQ, value: to }]])) };
  const one = { ...MOVES[0][1], effects: [{ id: 5, type: 'eq' }] };
  automation['effects.5.mid'] = [{ tick: PPQ, value: 12 }, { tick: 2 * PPQ, value: -12, step: true }, { tick: 3 * PPQ, value: 0 }];
  const song = songOf(one, [{ notes: LONG, automation }, { notes: LONG }, { notes: LONG, automation: { 'instrument.synth.noise': [{ tick: 0, value: 0.5 }] } }]);
  const engine = new Engine(RATE), L = new Float64Array(128), R = new Float64Array(128);
  const played = (from, seconds) => {
    engine.play(from);
    while (engine.waiting) engine.render(L, R);
    const out = new Float64Array(Math.round((seconds * RATE) / 128) * 256);
    for (let at = 0; at < out.length; at += 256) {
      engine.render(L, R);
      out.set(L, at);
      out.set(R, at + 128);
    }
    return out;
  };
  engine.setSong(song);
  engine.setScore(scoreOf(song));
  const first = played(0, 8), again = played(0, 8), middle = played(2 * PPQ, 3);
  assert.deepEqual(again, first);
  const { left, right } = render(song, { end: 'ring' });
  for (let i = 0; i < 6 * RATE; i++) {
    const block = i >> 7, j = block * 256 + (i & 127);
    if (Math.abs(first[j] - left[i]) > 1e-7 || Math.abs(first[j + 128] - right[i]) > 1e-7) assert.fail('Render is not the same at ' + i);
  }
  // The song that was sent first, or sent again as it plays, makes no difference.
  const other = new Engine(RATE);
  other.setScore(scoreOf(song));
  other.setSong(song);
  other.setSong(song);
  engine.play(0);
  engine.stop();
  assert.equal(engine.curveTick, -1);
  assert.deepEqual(played(2 * PPQ, 3), middle);
});

test('with a curve for every setting there is, and with an LFO, it sounds the same each time it is played, as in Render, to the last bit', () => {
  const songs = [['synths', withCurves(bigSong()).song, []]], recorded = recordedSong();
  for (const track1 of recorded.song.tracks) track1.effects = ['eq', 'compressor', 'drive', 'chorus', 'filter', 'delay', 'reverb'].map((type, i) => ({ id: i + 1, type, on: true, settings: {} }));
  songs.push(['sampler and drums', withCurves(recorded.song).song, recorded.sounds]);
  // With no curves too, where the LFO moves the vowel, and is somewhere else when it is played again.
  const voices = bigSong();
  for (const { instrument } of voices.tracks) Object.assign(instrument, { formant: { ...instrument.formant, mix: 0.7 }, lfo: { ...instrument.lfo, depth: 0.9, moves: ['vowel'] } });
  songs.push(['an LFO on the vowel', voices, []]);
  for (const [what, song, sounds] of songs.reverse()) {
    const engine = new Engine(RATE), L = new Float64Array(128), R = new Float64Array(128), blocks = Math.round((3 * RATE) / 128);
    engine.setSong(song);
    engine.setScore(scoreOf(song));
    for (const sound of sounds) engine.setSound(sound.id, prepare(sound));
    const { left, right } = render(song, { sounds });
    for (let turn = 0; turn < 3; turn++) {
      engine.play(0);
      while (engine.waiting) engine.render(L, R);
      let differ = 0, first = -1;
      for (let b = 0; b < blocks; b++) {
        engine.render(L, R);
        for (let i = 0; i < 128; i++) {
          const at = b * 128 + i - engine.latency;
          if (at < 0 || (Math.fround(L[i]) === left[at] && Math.fround(R[i]) === right[at])) continue;
          differ++;
          if (first < 0) first = at;
        }
      }
      assert.deepEqual([differ, first], [0, -1], what + ', time ' + (turn + 1));
      // From another place each time: where the curves are then must leave nothing behind.
      for (let b = 0; b < 37 * (turn + 1); b++) engine.render(L, R);
    }
  }
});

test('at the end of the song what rings stays as it was, and when it is stopped it is as the knob says', () => {
  const ringing = { instrument: { synth: { ...SINE.instrument.synth, volumeEnvelope: { attack: 0, decay: 0.1, sustain: 1, release: 3 } } } };
  const curve = { 'mix.volume': [{ tick: 0, value: 0 }, { tick: 3 * PPQ, value: -30 }] };
  const plain = render(songOf(ringing, [{ notes: LONG }])), moved = render(songOf(ringing, [{ notes: LONG, automation: curve }]));
  for (const beat of [3.9, 4.1, 4.6, 5.5]) assert.ok(Math.abs(level(moved, beat) - level(plain, beat) + 30) < 0.5, beat + ': ' + (level(moved, beat) - level(plain, beat)).toFixed(1));
  const engine = new Engine(RATE), L = new Float64Array(128), R = new Float64Array(128), s = songOf(ringing, [{ notes: LONG, automation: curve }]);
  engine.setSong(s);
  engine.setScore(scoreOf(s));
  engine.play(3.5 * PPQ);
  for (let b = 0; b < 100; b++) engine.render(L, R);
  const playing = peak(L);
  engine.stop();
  for (let b = 0; b < 4; b++) engine.render(L, R);
  assert.ok(peak(L) > 10 * playing);
});

// How a song sounds while `each(engine, block)` is done before every block.
function playWith(given, blocks, each = () => {}, sounds = []) {
  const engine = new Engine(RATE), out = new Float64Array(blocks * 128), L = new Float64Array(128), R = new Float64Array(128);
  for (const sound of sounds) engine.setSound(sound.id, prepare(sound));
  engine.setSong(given);
  engine.setScore(scoreOf(given));
  engine.play();
  for (let b = 0; b < blocks; b++) {
    each(engine, b);
    engine.render(L, R);
    out.set(L, b * 128);
  }
  return out;
}

test('a change while it plays never takes a setting away from its curve, not even for a moment', () => {
  const song = (change = () => {}) => {
    const one = {
      seed: 1, tempo: 120, beatsPerBar: 4, swing: 0, order: [9],
      tracks: [
        {
          id: 1, kind: 'synth', mix: { volume: -12 }, effects: [{ id: 5, type: 'compressor', settings: { threshold: 0, makeUp: 24 } }, { id: 6, type: 'filter', settings: { type: 'low', cutoff: 20000 } }],
          instrument: { synth: { volumeEnvelope: { sustain: 1 }, noise: 1 }, formant: { mix: 0.5, vowel: 4 } },
        },
        { id: 2, kind: 'synth', mix: { volume: 0, mute: true } },
      ],
      patterns: [{
        id: 9, bars: 4, notes: { 1: [{ start: 0, length: 15000, key: 50, strength: 1 }], 2: [{ start: 0, length: 15000, key: 50, strength: 1 }] },
        automation: { 1: {
          'effects.5.makeUp': [{ tick: 0, value: 0 }], 'effects.6.cutoff': [{ tick: 0, value: 300 }], 'instrument.synth.noise': [{ tick: 0, value: 0 }], 'mix.volume': [{ tick: 0, value: -20 }],
          'instrument.synth.filter.cutoff': [{ tick: 0, value: 500 }], 'instrument.formant.vowel': [{ tick: 0, value: 1 }], 'instrument.formant.size': [{ tick: 0, value: 5 }],
        } },
      }],
      master: { limiter: { on: false } },
    };
    change(one);
    return { ...one, tracks: soundOf(one).tracks }; // with every setting, as the page has it
  };
  for (const id of Object.keys(song().patterns[0].automation[1])) assert.ok(Auto.targetOf(song().tracks[0], id), id);
  const BLOCKS = 300, usual = playWith(song(), BLOCKS), late = 40 * 128; // from when all of them have got there
  const same = (change, name) => {
    const heard = playWith(song(), BLOCKS, change);
    for (let i = 0; i < heard.length; i++) if (heard[i] !== usual[i]) assert.fail(name + ': sample ' + i + ', ' + heard[i] + ' and not ' + usual[i]);
  };
  same((engine) => engine.setSong(song()), 'the same song again and again');
  same((engine) => engine.setScore(scoreOf(song())), 'the same score again and again');
  same((engine, b) => { engine.setSong(song((s) => { s.tracks[1].mix.volume = -b % 12; })); engine.setScore(scoreOf(song())); }, 'a knob of another track');
  same((engine, b) => engine.setSong(song((s) => { s.tracks[1].mix.volume = -b % 12; })), 'a knob of another track, with no new score (as the page sends it)');
  same((engine, b) => engine.setScore(scoreOf(song((s) => s.patterns[0].notes[1].push({ start: 15000 + b, length: 10, key: 60, strength: 1 })))), 'a note far ahead');
  // A knob of the same track: one that is not heard, and those that have the curves.
  const near = (change, name) => {
    const heard = playWith(song(), BLOCKS, (engine, b) => { if (b > 20) engine.setSong(song((s) => change(s.tracks[0], b))); });
    const off = dB(rms(heard, late) / rms(usual, late)), top = dB(peak(heard, late) / peak(usual, late));
    assert.ok(Math.abs(off) < 0.1 && Math.abs(top) < 0.2, name + ': ' + off.toFixed(2) + ' and ' + top.toFixed(2) + ' dB');
  };
  near((one, b) => { one.instrument.lfo = { depth: 0, rate: 1 + (b % 5) }; }, 'another knob');
  near((one, b) => { one.effects[0].settings.makeUp = b % 24; }, 'the knob of an effect\'s curve');
  near((one, b) => { one.effects[1].settings.cutoff = 5000 + 10 * b; }, 'the knob of a filter\'s curve');
  near((one, b) => { one.mix.volume = -(b % 12); }, 'the volume\'s');
  near((one, b) => { one.instrument.synth.noise = (b % 10) / 10; }, 'a voice\'s');
  near((one, b) => { one.instrument.synth.filter = { cutoff: 1000 + 10 * b }; }, 'the cutoff\'s');
  near((one, b) => { one.instrument.formant = { mix: 0.5, vowel: (b % 8) / 2, size: -5 }; }, 'the vowel\'s');
  // Points that are dragged: the others stay, and the new place is gone to from where it was.
  const dragged = playWith(song(), BLOCKS, (engine, b) => engine.setScore(scoreOf(song((s) => { s.patterns[0].automation[1]['sends.reverb'] = [{ tick: b, value: 0 }]; }))));
  assert.ok(Math.abs(dB(rms(dragged, late) / rms(usual, late))) < 0.1);
});

test('a change that has nothing to do with a track leaves all of it alone, so that it takes no time', () => {
  const { song: plain, sounds } = recordedSong(), { song } = withCurves(plain), engine = new Engine(RATE);
  for (const sound of sounds) engine.setSound(sound.id, prepare(sound));
  engine.setSong(song);
  engine.setScore(scoreOf(song));
  const settings = () => engine.tracks.map(({ song: voices, moving }) => [voices.settings, moving]);
  const before = settings();
  engine.setSong({ ...song, tracks: song.tracks.map((one, i) => (i ? one : { ...one, mix: { ...one.mix, pan: 0.5 } })) });
  engine.setScore(scoreOf(song));
  const after = settings();
  assert.notEqual(after[0][1], before[0][1]);
  for (let i = 1; i < before.length; i++) assert.deepEqual([after[i][0] === before[i][0], after[i][1] === before[i][1]], [true, true], 'track ' + i);
  // But what they all share is heard in them: solo and the tempo.
  engine.setSong({ ...song, tempo: song.tempo + 20, tracks: song.tracks.map((one, i) => (i ? one : { ...one, mix: { ...one.mix, solo: true } })) });
  assert.deepEqual(engine.tracks.slice(1).map(({ level }) => level), engine.tracks.slice(1).map(() => 0));
  assert.ok(engine.tracks.every(({ tempo }) => tempo === song.tempo + 20));
});

// The page makes the score again while it plays only when what it reads of the tracks has changed (readOf), so a track
// that reads the same must make the same score: every number, name and tick box in it, one at a time, in synths,
// samplers and drums with every effect and a curve on every setting there is.
test('a track that reads the same to the score makes the same score, whatever number, name or tick box in it is changed', () => {
  const recorded = recordedSong().song;
  for (const one of recorded.tracks) one.effects = ['eq', 'compressor', 'drive', 'chorus', 'filter', 'delay', 'reverb'].map((type, i) => ({ id: i + 1, type, on: true, settings: {} }));
  const leaves = (thing, way = []) => Object.entries(thing).flatMap(([key, value]) => (value && typeof value === 'object' ? leaves(value, [...way, key]) : [[...way, key]]));
  const changedAt = (thing, [key, ...rest]) => {
    const copy = Array.isArray(thing) ? [...thing] : { ...thing }, value = thing[key];
    copy[key] = rest.length ? changedAt(value, rest) : { number: value * 1.5 + 1, string: value + 'x', boolean: !value }[typeof value];
    return copy;
  };
  const kinds = new Set();
  for (const given of [withCurves(bigSong()).song, withCurves(recorded).song]) {
    // With every setting, as the page has it, and a name.
    const song = { ...given, tracks: soundOf(given).tracks.map((one) => ({ ...one, name: 'Track ' + one.id })) }, want = scoreOf(song);
    assert.ok(want.curves.length > 100, want.curves.length + ' curves');
    for (const one of song.tracks) kinds.add(one.kind);
    let tried = 0;
    song.tracks.forEach((track, place) => {
      for (const way of leaves(track)) {
        const other = changedAt(track, way);
        if (readOf(other) !== readOf(track)) continue; // an id, a kind or a type: the score is made again
        assert.deepEqual(scoreOf({ ...song, tracks: song.tracks.map((one, i) => (i === place ? other : one)) }), want, way.join('.'));
        tried++;
      }
    });
    assert.ok(tried > 200, tried + ' tried'); // (392 and 244, 2026-12-06)
  }
  assert.deepEqual([...kinds].sort(), ['drums', 'sampler', 'synth']);
});

test('a track reads otherwise to the score when what it reads changes: its id, kind, pads, effects or which settings it has', () => {
  const kit = { ...soundOf({ tracks: [{ id: 1, kind: 'drums', instrument: { drums: { pads: [{ id: 7 }, { id: 9 }] } }, effects: [{ id: 31, type: 'eq' }] }] }).tracks[0], name: 'Drums' };
  const changed = (change) => { const copy = structuredClone(kit); change(copy); return readOf(copy) !== readOf(kit); };
  assert.equal(readOf(kit), readOf(structuredClone(kit)), 'a copy reads the same');
  assert.deepEqual([
    changed((t) => { t.id = 2; }), changed((t) => { t.kind = 'synth'; }), changed((t) => { t.instrument.drums.pads[1].id = 8; }),
    changed((t) => { t.instrument.drums.pads.reverse(); }), changed((t) => { t.instrument.drums.pads.pop(); }), changed((t) => { t.effects[0].type = 'delay'; }),
    changed((t) => { t.effects[0].id = 32; }), changed((t) => { t.effects.pop(); }), changed((t) => { delete t.mix.volume; }), changed((t) => { t.mix.volume = 'loud'; }),
  ], Array(10).fill(true));
  assert.deepEqual([
    changed((t) => { t.mix.volume = -3; }), changed((t) => { t.name = 'Kick'; }), changed((t) => { t.mix.mute = !t.mix.mute; }), changed((t) => { t.instrument.lfo.shape = 'square'; }),
  ], [false, false, false, false]);
});

test('where a curve is costs the same wherever that is: before it, in it, between its parts and after it', () => {
  // So long that going through it all in each block would be seen: it has a row for every tick.
  const count = 50000, rows = new Float64Array(count * 4);
  for (let i = 0; i < count; i++) rows.set([10 * i + (i >= count / 2 ? 1000 : 0), 10 * i + 10 + (i >= count / 2 ? 1000 : 0), 0.25, 0.5], i * 4);
  let looked = 0;
  const curve = { at: 0, rows: new Proxy(rows, { get: (of, key) => { if (key !== 'length') looked++; return of[key]; } }) };
  const places = { 'at its start': 5, 'half way to the gap': 125005, 'before the gap': 249999, 'in the gap': 250500, 'in the gap again': 250600, 'after the gap': 251005, 'at its end': 500995, after: 600000, 'after that': 700000, 'before it': -5, 'at the start again': 5 };
  const found = Object.fromEntries(Object.entries(places).map(([name, tick]) => {
    looked = 0;
    const place = Auto.placeAt(curve, tick);
    assert.ok(looked < 60, name + ': looked at ' + looked + ' numbers');
    return [name, place];
  }));
  assert.deepEqual(found, {
    'at its start': 0.375, 'half way to the gap': 0.375, 'before the gap': 0.475, 'in the gap': -1, 'in the gap again': -1, 'after the gap': 0.375, 'at its end': 0.375, after: -1, 'after that': -1, 'before it': -1, 'at the start again': 0.375,
  });
  assert.equal(Auto.placeAt({ at: 0, rows: new Float64Array(0) }, 5), -1);
});

test('a curve that has been taken away, or whose setting has gone, leaves the knob\'s value', () => {
  const curve = { 'mix.volume': [{ tick: 0, value: -60 }], 'effects.5.mid': [{ tick: 0, value: -24 }], 'instrument.synth.noise': [{ tick: 0, value: 1 }] };
  const one = { ...SINE, effects: [{ id: 5, type: 'eq', settings: { midHz: 440 } }] };
  const with1 = songOf(one, [{ notes: LONG, automation: curve }]), without = songOf(one, [{ notes: LONG }]);
  const engine = new Engine(RATE), L = new Float64Array(128), R = new Float64Array(128);
  const after = () => { for (let b = 0; b < 60; b++) engine.render(L, R); return rms(L); };
  engine.setSong(with1);
  engine.setScore(scoreOf(with1));
  engine.play(0);
  assert.ok(after() < 1e-6);
  engine.setScore(scoreOf(without));
  const plain = after();
  assert.ok(plain > 0.05);
  engine.setScore(scoreOf(with1));
  assert.ok(after() < 1e-6);
  // With the old score, and a song where the effect is gone and the track another one.
  engine.setSong({ ...with1, tracks: [{ ...one, id: 2, kind: 'sampler', effects: [] }] });
  after();
  engine.setSong(without);
  engine.setScore(scoreOf(without));
  engine.play(0);
  after();
  assert.ok(Math.abs(dB(after() / plain)) < 1);
});

test('what a file says is never trusted, and far too much is refused', () => {
  const curve = (points) => scoreOf(songOf(SINE, [{ notes: LONG, automation: { 'mix.volume': points } }])).curves;
  for (const bad of [null, 5, 'text', {}, [], [null], [5], [{}], [{ tick: -1, value: 0 }], [{ tick: NaN, value: 0 }], [{ tick: 0, value: 'x' }], [{ tick: 0, value: Infinity }], [{ tick: 1e9, value: 0 }]]) assert.deepEqual(curve(bad), [], JSON.stringify(bad));
  assert.deepEqual([...curve([{ tick: 5 * PPQ, value: 1 }, { tick: PPQ, value: 1e9 }, null])[0].rows], [0, PPQ, 1, 1, PPQ, 4 * PPQ, 1, 1], 'and a value stays in its range');
  for (const automation of [null, 5, [], { 1: null }, { 1: 5 }, { 1: { 'mix.mute': [{ tick: 0, value: 1 }], __proto__: null } }, { 9: { 'mix.volume': [{ tick: 0, value: 1 }] } }]) {
    const s = songOf(SINE, [{ notes: LONG }]);
    s.patterns[0].automation = automation;
    assert.deepEqual(scoreOf(s).curves, []);
  }
  // Rows that are no rows never put anything but a value in its range in the song.
  for (const rows of [[0, 1e6, NaN, NaN], [0, 1e6, 5, 5], [0, 1e6, -Infinity, Infinity], [NaN, NaN, 0, 0], [0, 0, 1, 1], [5, 1, 0, 1], [0]]) {
    const engine = new Engine(RATE), L = new Float64Array(128), R = new Float64Array(128), s = songOf(SINE, [{ notes: LONG }]);
    engine.setSong(s);
    engine.setScore({ ...scoreOf(s), curves: [...MOVES.map(([, , id]) => id), 'mix.volume', 'mix.other', null].map((id) => ({ track: 0, id, rows: Float64Array.from(rows) })) });
    engine.play(0);
    for (let b = 0; b < 40; b++) engine.render(L, R);
    assert.ok(L.every(Number.isFinite) && peak(L) < 10, JSON.stringify(rows));
    assert.equal(engine.failures, 0);
  }
  const zigzag = Array.from({ length: 1000 }, (_, i) => ({ tick: i, value: i % 2 }));
  const large = songOf(SINE, [{ automation: { 'mix.pan': zigzag } }]);
  assert.throws(() => scoreOf({ ...large, order: Array.from({ length: 900 }, () => 10) }), /too much automation/);
  const pads = Array.from({ length: 64 }, (_, i) => ({ id: i + 1 }));
  const many = songOf({ kind: 'drums', instrument: { drums: { pads } } }, [{ automation: Object.fromEntries(pads.flatMap(({ id }) => ['volume', 'pan', 'tune', 'drive', 'driveMix'].map((name) => ['instrument.drums.pads.' + id + '.' + name, [{ tick: 0, value: 0 }]]))) }]);
  assert.throws(() => scoreOf(many), /more than 256 automation curves/);
});

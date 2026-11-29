'use strict';
// What a slider's place means (knobs.js), against the engine's ranges.
const test = require('node:test');
const assert = require('node:assert/strict');
const Knobs = require('../src/knobs.js');
const Song = require('../src/song.js');
const { soundOf } = require('../src/engine/song.js');

test('every knob goes from its lowest to its highest, always up, and back to where it was', () => {
  for (const [name, { range: [low, high] }] of Object.entries(Knobs.KNOBS)) {
    assert.equal(Knobs.valueAt(name, 0), low, name);
    assert.equal(Knobs.valueAt(name, 1), high, name);
    assert.equal(Knobs.valueAt(name, -1), low);
    assert.equal(Knobs.valueAt(name, 5), high);
    let before = -Infinity;
    for (let place = 0; place <= 1000; place++) {
      const value = Knobs.valueAt(name, place / 1000);
      assert.ok(value >= before && value >= low && value <= high, name + ' ' + place);
      before = value;
      // A slider with a thousand places that shows a value gives that value back.
      // (One with a few whole values goes to the nearest one.)
      const near = Math.max(0.015, (10 ** -Knobs.KNOBS[name].digits / (high - low)) * 0.51);
      assert.ok(Math.abs(Knobs.placeOf(name, value) - place / 1000) < near || value === low || Knobs.KNOBS[name].curve === 'times', `${name} ${place}: ${Knobs.placeOf(name, value)}`);
    }
    assert.ok(typeof Knobs.textOf(name, low) === 'string');
  }
});

test('the volume slider has most of its way where one mixes, and the cutoff goes by octaves', () => {
  assert.ok(Knobs.placeOf('volume', 0) > 0.65 && Knobs.placeOf('volume', 0) < 0.8);
  assert.ok(Math.abs(Knobs.valueAt('volume', 0.5) + 12) < 1);
  const octave = Knobs.placeOf('cutoff', 200) - Knobs.placeOf('cutoff', 100);
  assert.ok(Math.abs(Knobs.placeOf('cutoff', 8000) - Knobs.placeOf('cutoff', 4000) - octave) < 1e-9);
});

test('the values as text', () => {
  assert.deepEqual([-60, -59.9, -6, 0, 3.25].map((x) => Knobs.textOf('volume', x)), ['silent', '-59.9 dB', '-6 dB', '0 dB', '+3.3 dB']);
  assert.deepEqual([20, 999.6, 1234, 20000].map((x) => Knobs.textOf('cutoff', x)), ['20 Hz', '1.00 kHz', '1.23 kHz', '20.0 kHz']);
});

test('the other values as text', () => {
  const text = (name, ...values) => values.map((x) => Knobs.textOf(name, x));
  assert.deepEqual(text('stage', 0, 0.0052, 0.05, 0.4, 2.345, 10), ['0 ms', '5.2 ms', '50 ms', '0.40 s', '2.35 s', '10.0 s']);
  assert.deepEqual(text('part', 0, 0.555, 1), ['0 %', '56 %', '100 %']);
  assert.deepEqual(text('pan', -1, -0.321, 0, 1), ['L100', 'L32', 'C', 'R100']);
  assert.deepEqual(text('vowel', 0, 0.5, 1, 3.9, 4), ['A', 'A to E', 'E', 'O to U', 'U']);
  assert.deepEqual([...text('octave', -1, 0, 2), ...text('opening', 1.5), ...text('tune', -3, 3), ...text('detune', 12)], ['-1', '0', '+2', '+1.5 oct', '-3 st', '+3 st', '12 ct']);
  assert.deepEqual([...text('rate', 0.25, 12), ...text('beats', 1, 0.0625, 4)], ['0.25 Hz', '12 Hz', '1 beat', '0.063 beats', '4 beats']);
});

test('a value can be typed with its unit, without it, or as it is written', () => {
  const of = (name, ...typed) => typed.map((text) => Knobs.parse(name, text));
  assert.deepEqual(of('stage', '70', '70 ms', '0.5 s', '2s', '0,5 s', '11 s', '-1', 'x', '', '5 hz'), [0.07, 0.07, 0.5, 2, 0.5, null, null, null, null, null]);
  // A time with no unit is never what it happened to be written with before.
  assert.deepEqual(of('stage', '0.3', '.05', '0', '10.5', '250'), [0.3, 0.05, 0, 0.0105, 0.25]);
  assert.deepEqual([...of('stage', '1', '2.5', '10'), ...of('clickDecay', '5', '0.05'), ...of('fade', '1', '1.5')], [null, null, null, 0.005, 0.05, null, 0.0015]);
  assert.deepEqual(['1', '2,5', '10', '10.5', '0.9', '2 s', 'x', ''].map((text) => Knobs.unclear('stage', text)), ['1 s or 1 ms', '2.5 s or 2.5 ms', '10 s or 10 ms', '', '', '', '', '']);
  assert.equal(Knobs.unclear('volume', '2'), '');
  for (const name of ['gain', 'threshold', 'makeUp', 'ceiling']) assert.deepEqual([Knobs.stepped(name, Knobs.KNOBS[name].range[0], 1, false), Knobs.stepped(name, Knobs.KNOBS[name].range[0], 1, true)].map((x) => x - Knobs.KNOBS[name].range[0]), [0.5, 3], name + ' goes in the same steps as the volume');
  assert.deepEqual(of('cutoff', '500', '5', '1.2k', '1.2 kHz', '440 Hz', '19', '50000'), [500, 5000, 1200, 1200, 440, 19000, null]);
  // As for the other pitches, and what nobody cuts below is kHz.
  assert.deepEqual(of('lowCut', '1.5', '0.15', '150', '150 Hz', '1.5 kHz', '0', 'off', '5', '3000'), [1500, 150, 150, 150, 1500, 0, 0, null, null]);
  assert.deepEqual(of('part', '50', '50 %', '.5', '101', '-3'), [0.5, 0.5, 0.005, null, null]);
  assert.deepEqual(of('pan', 'L32', 'r', 'C', '-40', '40', 'l200'), [-0.32, 1, 0, -0.4, 0.4, null]);
  assert.deepEqual(of('vowel', 'o', '2.5', '9'), [3, 2.5, null]);
  assert.deepEqual([...of('volume', '-3', '+2 dB', 'silent', '30'), ...of('rate', '5.5', '5.5 hz'), ...of('unison', '5', '9'), ...of('padTune', '-12', '+7 st')], [-3, 2, -60, null, 5.5, 5.5, 5, null, -12, 7]);
  assert.deepEqual(['volume', 'pan', 'stage', 'vowel'].map(Knobs.rangeText), ['silent to +12 dB', 'L100 to R100', '0 ms to 10.0 s', 'A to U']);
  // What is written can always be typed, and gives the same text again.
  for (const [name, { range: [low, high] }] of Object.entries(Knobs.KNOBS)) {
    if (name === 'vowel') continue; // between two vowels it is written in words
    for (let place = 0; place <= 60; place++) {
      const value = Knobs.valueAt(name, place / 60), text = Knobs.textOf(name, value), back = Knobs.parse(name, text);
      assert.ok(back !== null && Knobs.textOf(name, back) === text, `${name}: ${value} is written ${text}, which is ${back}`);
    }
    assert.ok(low < high);
  }
});

test('a value is never longer than there is room for in a knob', () => {
  assert.deepEqual([Knobs.shortOf('cutoff', 8000), Knobs.shortOf('padTune', 30), Knobs.shortOf('volume', -2.5), Knobs.shortOf('volume', -6), Knobs.shortOf('stage', 0.4)], ['8.00k', '+30', '-2.5', '-6 dB', '0.40 s']);
  for (const [name, { range: [low, high] }] of Object.entries(Knobs.KNOBS)) {
    if (name === 'vowel' || name === 'beats') continue; // the first has a row of its own, and the other has no more than this
    for (let place = 0; place <= 200; place++) {
      const text = Knobs.shortOf(name, Knobs.valueAt(name, place / 200));
      assert.ok(text.length <= 6, name + ': ' + text);
    }
    assert.ok(low < high);
  }
  for (const beats of [1 / 16, 0.75, 4, 12.5, 64]) assert.ok(Knobs.shortOf('beats', beats).length <= 5, Knobs.shortOf('beats', beats));
});

test('a key press is a step one can use: half a decibel or three, a semitone or an octave', () => {
  assert.deepEqual([Knobs.stepped('volume', -6, 1), Knobs.stepped('volume', -6, -1), Knobs.stepped('volume', -6, 1, true)], [-5.5, -6.5, -3]);
  assert.deepEqual([Knobs.stepped('volume', 12, 1), Knobs.stepped('volume', -60, -1, true)], [12, -60]);
  assert.deepEqual([Knobs.stepped('cutoff', 1000, 1, true), Knobs.stepped('cutoff', 1000, 1), Knobs.stepped('cutoff', 20, -1)], [2000, 1059, 20]);
  for (const name of Object.keys(Knobs.KNOBS)) {
    const [low, high] = Knobs.KNOBS[name].range;
    for (let x = low, n = 0; x < high; x = Knobs.stepped(name, x, 1)) assert.ok(++n < 1000 && Knobs.stepped(name, x, 1) > x, name + ' gets stuck at ' + x);
  }
});

test('the listening volume goes from silent to as it is, and never louder', () => {
  assert.deepEqual([Knobs.gainAt('listen', 0), Knobs.gainAt('listen', 1)], [0, 1]);
  assert.ok(Math.abs(Knobs.gainAt('listen', Knobs.placeOf('listen', -6)) - 0.501) < 0.01);
});

test('every kind of track has a main control, whose value is in the song and is kept by the engine', () => {
  for (const kind of Object.keys(Song.KINDS)) {
    const { name, knob, path } = Knobs.MAIN[kind];
    assert.ok(name && Knobs.KNOBS[knob]);
    const { song, id } = Song.addTrack(Song.blank(1), kind), track = Song.trackOf(song, id);
    for (const value of Knobs.KNOBS[knob].range) {
      const changed = Knobs.set(track, path, value);
      assert.equal(Knobs.get(changed, path), value);
      assert.equal(Knobs.get(soundOf({ ...song, tracks: [changed] }).tracks[0], path), value);
    }
    const changed = Knobs.set(track, path, 7);
    assert.notEqual(Knobs.get(track, path), 7, 'and not in place');
    assert.equal(changed.mix, track.mix);
    assert.equal(changed.instrument.lfo, track.instrument.lfo);
  }
  assert.deepEqual(Knobs.set({ list: [{ a: 1 }, { a: 2 }] }, ['list', 1, 'a'], 5), { list: [{ a: 1 }, { a: 5 }] });
});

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
      assert.ok(Math.abs(Knobs.placeOf(name, value) - place / 1000) < 0.015 || value === low, `${name} ${place}: ${Knobs.placeOf(name, value)}`);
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

test('the listening volume goes from silent to as it is, and never louder', () => {
  assert.deepEqual([Knobs.gainAt('listen', 0), Knobs.gainAt('listen', 1)], [0, 1]);
  assert.ok(Math.abs(Knobs.gainAt('listen', Knobs.placeOf('listen', -6)) - 0.501) < 0.01);
});

test('every kind of track has a main control, whose value is in the song and is kept by the engine', () => {
  for (const kind of Object.keys(Song.KINDS)) {
    const { name, knob, path } = Knobs.MAIN[kind];
    assert.ok(name && Knobs.KNOBS[knob]);
    const song = Song.blank(1), track = song.tracks[0];
    const changed = Knobs.set(track, path, 432);
    assert.equal(Knobs.get(changed, path), 432);
    assert.notEqual(Knobs.get(track, path), 432, 'and not in place');
    assert.equal(Knobs.get(soundOf({ ...song, tracks: [changed] }).tracks[0], path), 432);
    assert.equal(changed.mix, track.mix);
    assert.equal(changed.instrument.lfo, track.instrument.lfo);
  }
  assert.deepEqual(Knobs.set({ list: [{ a: 1 }, { a: 2 }] }, ['list', 1, 'a'], 5), { list: [{ a: 1 }, { a: 5 }] });
});

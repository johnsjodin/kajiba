'use strict';
// The starter kit, measured: nobody can hear a test, so this is what can be said about how it sounds.
const test = require('node:test');
const assert = require('node:assert/strict');
const { STARTER, GM, kindOf, drumName } = require('../src/kit.js');
const Song = require('../src/song.js');
const { Drums, PAD } = require('../src/engine/drums.js');
const { RATE, dB, rms, play } = require('./engine/listen.js');

const kit = () => {
  const { song, id } = Song.addTrack(Song.blank(1), 'drums');
  return Song.trackOf(song, id).instrument.drums;
};
// One hit at full strength: its peak on both sides, and how long it is heard (above -60 dB).
function hit(place, strength = 1) {
  const drums = new Drums(RATE, new Map(), kit());
  const { left, right } = play(drums, 4, [[0, () => drums.noteOn(1, place, strength, 12345)]]);
  let top = 0, last = 0;
  for (let i = 0; i < left.length; i++) {
    const x = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    top = Math.max(top, x);
    if (x > 0.001) last = i;
  }
  return { top: dB(top), seconds: last / RATE, left, right };
}

test('a drum in a General MIDI kit is called what its key has when its own name says no kind of drum, or only a hat', () => {
  for (const [key, name] of Object.entries(GM)) assert.ok(kindOf(name), key + ': ' + name + ' says what kind of drum it is');
  const named = [['Sine', 41], ['TR-808 Hat 3', 44], ['Hat', 46], ['Hat', 42], ['Hat', 36], ['Open hat', 46], ['Kick', 38], ['Snare 2', 38], ['Bongo', 60], ['Sine', 37]];
  assert.deepEqual(named.map(([name, key]) => drumName(name, key)), ['Low Floor Tom', 'Pedal Hi-Hat', 'Open Hi-Hat', 'Hat', 'Hat', 'Open hat', 'Kick', 'Snare 2', 'Bongo', 'Sine']);
});

test('every setting of the starter kit is one a pad has, inside its range, and kept as it was written', () => {
  const pads = Song.padsOf({ kind: 'drums', instrument: { drums: kit() } });
  STARTER.forEach((given, i) => {
    for (const [name, value] of Object.entries(given)) {
      if (name === 'name') assert.equal(pads[i].name, value);
      else if (typeof value === 'object') for (const [part, x] of Object.entries(value)) assert.deepEqual([part in PAD[name], pads[i][name][part]], [true, x], `${given.name} ${name} ${part}`);
      else assert.deepEqual([name in PAD, pads[i][name]], [true, value], `${given.name} ${name}`);
    }
  });
  assert.equal(new Set(STARTER.map((pad) => pad.name)).size, STARTER.length);
});

test('its sounds are as loud as they usually are beside each other', () => {
  // How far below the kick each one's peak is (dB).
  const usual = { Kick: 0, Snare: 0, Ghost: 10, Hat: 11, 'Open hat': 11, Ride: 12, Crash: 6, Clap: 3, 'Tom high': 2.5, 'Tom low': 2 };
  const kick = hit(0).top;
  assert.ok(kick > -8 && kick < -3, String(kick));
  STARTER.forEach(({ name }, i) => {
    const below = kick - hit(i).top;
    assert.ok(Math.abs(below - usual[name]) < 1.5, `${name}: ${below.toFixed(1)} dB`);
  });
});

test('they ring as long as they should, and the closed hat stops the open one', () => {
  const longest = { Kick: 1, Snare: 0.5, Ghost: 0.3, Hat: 0.2, 'Open hat': 1, Ride: 2.5, Crash: 3, Clap: 0.5, 'Tom high': 1, 'Tom low': 1.2 };
  STARTER.forEach(({ name }, i) => assert.ok(hit(i).seconds < longest[name], name));
  const place = (name) => STARTER.findIndex((pad) => pad.name === name);
  assert.ok(hit(place('Open hat')).seconds > 3 * hit(place('Hat')).seconds);
  const both = (stop) => {
    const drums = new Drums(RATE, new Map(), kit());
    const events = [[0, () => drums.noteOn(1, place('Open hat'), 1, 5)]];
    if (stop) events.push([0.1, () => drums.noteOn(2, place('Hat'), 0.001, 5)]);
    return rms(play(drums, 0.4, events).left, 0.15 * RATE);
  };
  assert.ok(both(true) < both(false) / 100);
});

test('a whole beat with them all does not clip', () => {
  const drums = new Drums(RATE, new Map(), kit());
  const { left, right } = play(drums, 2, STARTER.map((_, i) => [0.01, () => drums.noteOn(i, i, 1, 77 + i)]));
  for (const x of [left, right]) assert.ok(x.every((y) => Math.abs(y) < 2));
});

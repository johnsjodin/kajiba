'use strict';
// Beats as they are recorded, for the tests of Chop: the engine plays them, so it is known where the hits are.
const Song = require('../src/song.js');
const { render } = require('../src/engine/render.js');
const { Random } = require('../src/engine/random.js');

const RATE = 44100;

// A beat with the starter kit, as it is recorded: `rows` are [the drum's name, its sixteenths]. Gives { doc, at (samples) }.
function beat(rows, { tempo = 165, bars = 2, ride = 0, gain = 1 } = {}) {
  let song = Song.addTrack(Song.blank(4), 'drums').song;
  const kit = song.tracks[1].id, pads = Song.padsOf(song.tracks[1]);
  song = { ...Song.changePattern(song, 2, () => ({ bars })), tempo };
  const notes = rows.flatMap(([name, places, strength = 0.9]) => places.map((place) => ({ start: place * 240, length: 100, key: pads.findIndex((pad) => pad.name === name), strength })));
  song = Song.setNotes(song, 2, kit, notes);
  const { left, right } = render({ ...song, master: { ...song.master, limiter: { ...song.master.limiter, on: false } } }, { end: 'loop' });
  const r = new Random(5), chs = [left, right].map((ch) => ch.map((x) => gain * x + ride * (r.next() - 0.5)));
  const at = [...new Set(notes.map(({ start }) => start))].sort((a, b) => a - b).map((start) => (start / 960) * (60 / tempo) * RATE);
  return { doc: { sr: RATE, chs }, at };
}
const JUNGLE = [['Kick', [0, 2, 10, 11, 16, 18, 26, 27]], ['Snare', [4, 12, 20, 28]], ['Ghost', [7, 9, 15, 23, 25, 31]], ['Hat', [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30]]];

module.exports = { beat, JUNGLE, RATE };

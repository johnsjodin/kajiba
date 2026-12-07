'use strict';
// A sampler's layers of strength in the page (Kajiba's docs/wave-layers.md): the song's file, the zones of one layer and the
// layers themselves (parts.js), and what plays, is lacking, follows an edit or is saved as a preset in all of them. The engine's
// part is in tests/engine/sampler.test.js and safe.test.js, and the readers' in soundfont.test.js and sfz.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Points = require('../src/points.js');
const Presets = require('../src/presets.js');
const Packing = require('../src/packing.js');
const Notes = require('../src/notes.js');
const { MOST } = require('../src/engine/song.js');

const frozen = (thing) => {
  if (thing && typeof thing === 'object' && !Object.isFrozen(thing)) { Object.freeze(thing); Object.values(thing).forEach(frozen); }
  return thing;
};
const saved = (song) => JSON.parse(JSON.stringify(song));
const open = (...ids) => ids.map((id) => ({ id, doc: { sr: 44100, chs: [new Float32Array(1000)] } }));
const note = (key, strength) => ({ start: 0, length: 100, key, strength });

// A sampler with sound 1 over all the keys, split in three layers (0 to 50 %, 50 to 75 % and 75 to 100 %), where the hardest
// plays sound 2 instead, and the softest has sound 3 from the key 72 up. Gives the song, the track's id and `at`, for a place.
function example() {
  const made = Song.addTrack(Song.blank(1), 'sampler'), id = made.id, at = (layer, zone = 0) => ({ track: id, layer, zone });
  let song = Parts.addZone(made.song, at(0), 1).song;
  song = Parts.addLayer(song, at(0)).song;
  song = Parts.addLayer(song, at(1)).song;
  song = Parts.setZoneSound(song, at(2), 2);
  song = Parts.changeZone(Parts.addZone(song, at(0), 3).song, at(0, 1), () => ({ low: 72, high: 127 }));
  song = Parts.changeZone(song, at(0, 0), () => ({ high: 71 }));
  return { song: frozen(song), id, at };
}
const layers = (song, id) => Parts.layersOf(Song.trackOf(song, id)).map(({ to, zones }) => [to, zones.map(({ sound, low, high }) => [sound, low, high])]);

test('a layer is split in two halves of its strength with its zones, and one that goes gives its strength to the one beside it', () => {
  const { song, id, at } = example();
  assert.deepEqual(layers(song, id), [[0.5, [[1, 0, 71], [3, 72, 127]]], [0.75, [[1, 0, 127]]], [1, [[2, 0, 127]]]]);
  const split = Parts.addLayer(song, at(1));
  assert.deepEqual([split.layer, layers(split.song, id).map(([to]) => to)], [2, [0.5, 0.63, 0.75, 1]], 'whole percents, and the upper half is chosen');
  // The lowest gives its strength to the one above, and the others to the one below.
  assert.deepEqual(layers(Parts.removeLayer(song, at(0)).song, id).map(([to, zones]) => [to, zones.length]), [[0.75, 1], [1, 1]]);
  assert.deepEqual([Parts.removeLayer(song, at(1)).layer, layers(Parts.removeLayer(song, at(1)).song, id).map(([to]) => to)], [0, [0.75, 1]]);
  assert.deepEqual(layers(Parts.removeLayer(song, at(2)).song, id).map(([to]) => to), [0.5, 1], 'the highest always goes up to 100 %');
  // The last one left is the sampler's zones, as a song without layers has them, so that an older Wave opens it.
  const one = Parts.removeLayer(Parts.removeLayer(song, at(2)).song, at(1)).song;
  assert.deepEqual([Song.trackOf(one, id).instrument.sampler.zones.length, 'layers' in Song.trackOf(one, id).instrument.sampler], [2, false]);
  assert.throws(() => Parts.removeLayer(one, at(0)), /at least one layer/);
  assert.deepEqual(Song.read(saved(split.song)), split.song);
});

test('where two layers meet is a whole percent, and each keeps at least one', () => {
  const { song, id, at } = example(), tops = (s) => layers(s, id).map(([to]) => to);
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(1), 'high', 0.6)), [0.5, 0.6, 1]);
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(1), 'low', 0.333)), [0.33, 0.75, 1], 'the one below follows');
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(1), 'low', 0.9)), [0.74, 0.75, 1]);
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(1), 'high', 0)), [0.5, 0.51, 1]);
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(0), 'low', 0.3)), [0.5, 0.75, 1], 'the lowest starts at 0');
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(2), 'high', 0.3)), [0.5, 0.75, 1], 'and the highest ends at 100 %');
  assert.deepEqual(tops(Parts.setLayerEdge(song, at(0), 'high', -1)), [0.01, 0.75, 1]);
  // A file can have edges that are not whole percents. A layer narrower than one percent then keeps its edges, so that two are
  // never in the same place or out of order (a song like that would not open again).
  const odd = (given) => {
    const made = structuredClone(song), sampler = Song.trackOf(made, id).instrument.sampler;
    sampler.layers = given.map((to, i) => ({ to, zones: sampler.layers[Math.min(i, 2)].zones }));
    return Song.read(saved(made));
  };
  for (const given of [[0.5, 0.505, 0.51, 1], [0.001, 0.002, 1]]) {
    for (const layer of given.keys()) {
      for (const [side, strength] of [['high', 0.2], ['high', 0.9], ['low', 0.2], ['low', 0.9]]) {
        const moved = Parts.setLayerEdge(odd(given), at(layer), side, strength);
        assert.doesNotThrow(() => Song.read(saved(moved)), `${given}, layer ${layer} ${side} ${strength}: ${tops(moved)}`);
      }
    }
  }
  assert.deepEqual(tops(Parts.setLayerEdge(odd([0.5, 0.505, 0.51, 1]), at(1), 'high', 0.3)), [0.5, 0.505, 0.51, 1]);
  assert.deepEqual(tops(Parts.setLayerEdge(odd([0.001, 0.002, 1]), at(0), 'high', 0.5)), [0.001, 0.002, 1]);
  assert.deepEqual(tops(Parts.setLayerEdge(odd([0.001, 0.002, 1]), at(1), 'high', 0.5)), [0.001, 0.5, 1], 'where there is room it moves');
  // One that is too narrow cannot be split.
  const narrow = Parts.setLayerEdge(song, at(1), 'high', 0.51);
  assert.throws(() => Parts.addLayer(narrow, at(1)), /too little strength/);
});

test('a note plays the layer its strength is in, and Sound\'s piano plays the chosen one', () => {
  const { song, id } = example(), track = Song.trackOf(song, id);
  assert.deepEqual([0.2, 0.5, 0.51, 0.75, Notes.USUAL, 1].map((strength) => Parts.layerFor(track, strength)), [0, 0, 1, 1, 2, 2]);
  assert.deepEqual([[60, 0.3], [80, 0.3], [80, 0.6], [80, 0.9]].map(([key, strength]) => Parts.zoneFor(track, key, strength).sound), [1, 3, 1, 2]);
  // As strong as a usual note when that plays it, or else the middle of its strength.
  assert.deepEqual([0, 1, 2].map((layer) => Parts.strengthIn(track, layer, Notes.USUAL)), [0.25, 0.625, Notes.USUAL]);
  assert.deepEqual([0, 1, 2].map((layer) => Parts.layerFor(track, Parts.strengthIn(track, layer, Notes.USUAL))), [0, 1, 2]);
  const synth = Song.trackOf(song, 1);
  assert.deepEqual([Parts.layerFor(synth, 0.3), Parts.strengthIn(synth, 0, Notes.USUAL), Parts.layersOf(synth)], [0, Notes.USUAL, []]);
});

test('a layer\'s name says how strong it is', () => {
  const { song, id, at } = example(), names = (s) => { const all = Parts.layersOf(Song.trackOf(s, id)); return all.map((_, i) => Parts.layerName(all, i)); };
  assert.deepEqual(names(song), ['Soft', 'Medium', 'Hard']);
  assert.deepEqual(names(Parts.removeLayer(song, at(1)).song), ['Soft', 'Hard']);
  assert.deepEqual(names(Parts.removeLayer(Parts.removeLayer(song, at(1)).song, at(1)).song), ['Every strength']);
  assert.deepEqual(names(Parts.addLayer(song, at(2)).song), ['0–50%', '50–75%', '75–88%', '88–100%']);
});

test('only what a note plays at its strength can be lacking, and a sound in several layers is missing once', () => {
  const { song, id } = example(), notes = (...list) => Song.setNotes(song, 2, id, list);
  assert.deepEqual([Parts.lacking(notes(note(80, 0.9)), open(2)), Parts.lacking(notes(note(80, 0.9)), open(1, 3))], [[], ['Sampler']]);
  assert.deepEqual([Parts.lacking(notes(note(80, 0.3)), open(2)), Parts.lacking(notes(note(80, 0.3)), open(3))], [['Sampler'], []], 'a soft note plays sound 3');
  assert.deepEqual(Parts.lacking(notes(note(60, 0.6), note(60, 0.3)), open(1)), [], 'sound 1 in two layers');
  const track = Song.trackOf(song, id);
  assert.deepEqual([Parts.missing(track, open(2, 3)), Parts.missing(track, []), Parts.missingLabel(track, open(3))], ['1 of its sounds is missing', 'All of its sounds are missing', '2 sounds are missing']);
  assert.deepEqual([...Parts.needed(song)].sort(), [1, 2, 3]);
  assert.equal(Parts.usedBy(song, 2), 'Sampler');
});

test('an older Wave does not open a song with layers, also when they are in what another track was made of', () => {
  const { song, id } = example();
  assert.deepEqual([Song.fileOf(Song.blank(1)).version, Song.fileOf(song).version, Song.VERSION], [1, 4, 4]);
  // Each zone keeps whether an edit moved its lines, in each layer.
  const moved = Parts.changeZone(song, { track: id, layer: 1, zone: 0 }, () => ({ moved: true }));
  const back = Song.read(saved(Song.fileOf(moved)));
  assert.deepEqual([back, Parts.layersOf(Song.trackOf(back, id)).map(({ zones }) => zones.map((zone) => zone.moved))], [moved, [[false, false], [true], [false]]]);
  const merged = Packing.merge(Song.setNotes(song, 2, id, [note(60, 0.8)]), [id]).song;
  assert.deepEqual([merged.tracks.some((track) => track.id === id), Song.fileOf(merged).version], [false, 4]);
});

test('a sampler and a song have room for as many zones as can be, in all the layers', () => {
  const { song, id, at } = example();
  let full = song;
  while (Parts.zonesOf(Song.trackOf(full, id)).length < MOST.zones) full = Parts.addZone(full, at(2, 999), 1).song;
  assert.throws(() => Parts.addZone(full, at(0, 999), 1), new RegExp(MOST.zones + ' sounds'));
  assert.throws(() => Parts.addLayer(full, at(1)), new RegExp(MOST.zones + ' sounds'), 'a new layer copies the zones of one');
  assert.deepEqual(Song.read(saved(full)), full);
  // As many layers as can be, from a file: Sound's are whole percents, so it makes at most 100.
  const data = saved(song), sampler = data.tracks.find((track) => track.id === id).instrument.sampler;
  sampler.layers = Array.from({ length: MOST.layers }, (_, i) => ({ to: (i + 1) / MOST.layers, zones: [] }));
  const many = Song.read(data);
  assert.equal(Parts.layersOf(Song.trackOf(many, id)).length, MOST.layers);
  assert.throws(() => Parts.addLayer(many, at(0)), new RegExp(MOST.layers + ' layers'));
});

test('an edit of a sound moves its places in every layer, and an id far past the others is left out of them', () => {
  const { song, id, at } = example();
  const placed = Parts.changeZone(Parts.changeZone(song, at(0, 0), () => ({ start: 500 })), at(1), () => ({ start: 500 }));
  const cut = Points.link(1, Points.removed(0, 100), 1000).forward(placed);
  assert.deepEqual(Parts.layersOf(Song.trackOf(cut, id)).map(({ zones }) => zones.map((zone) => zone.start)), [[400, 0], [400], [0]]);
  const wild = Parts.setZoneSound(song, at(2), 9000), out = Parts.beside(wild, 4, 1000);
  assert.deepEqual([out.next, Parts.layersOf(Song.trackOf(out.song, id))[2].zones[0].sound, Parts.layersOf(Song.trackOf(out.song, id))[0].zones[1].sound], [4, 0, 3]);
});

test('a preset keeps the layers, and an older Wave does not read one that has them', () => {
  const { song, id } = example(), track = Song.trackOf(song, id);
  const { data, sounds } = Presets.saved(track);
  assert.deepEqual([data.version, sounds, data.instrument.sampler.layers.map(({ zones }) => zones.map((zone) => zone.sound))], [2, [1, 3, 2], [[1, 2], [1], [3]]]);
  const plain = Song.addTrack(Song.blank(1), 'sampler');
  assert.equal(Presets.saved(Song.trackOf(plain.song, plain.id)).data.version, 1, 'one without layers is as before');
  const back = Presets.withSounds('sampler', Presets.read('sampler', saved(data), 3), (n) => [0, 1, 3, 2][n]);
  assert.equal(Presets.isAs(track, back), true);
  assert.equal(Presets.isAs(track, { ...back, sampler: { ...back.sampler, layers: back.sampler.layers.map((one, i) => (i ? one : { ...one, to: 0.4 })) } }), false, 'where the layers meet is part of it');
  // Loaded in another sampler, which then has the layers; and a shape keeps them.
  const other = Song.addTrack(Song.blank(1), 'sampler'), loaded = Presets.load(other.song, other.id, 'mine:Layers', back);
  assert.deepEqual(layers(loaded, other.id), layers(song, id));
  const tape = Presets.builtIn('sampler', Presets.ofWave('Old tape')), shaped = Presets.load(loaded, other.id, 'wave:Old tape', tape);
  assert.deepEqual([layers(shaped, other.id), Presets.zonesAs(Song.trackOf(shaped, other.id), back)], [layers(song, id), true]);
  assert.deepEqual(Song.read(saved(shaped)), shaped);
});

test('a track made of others plays its new sounds in the layer its notes play', () => {
  const { song, id } = example();
  const sample = Packing.sample(Song.setNotes(song, 2, id, [note(60, 0.8)]), { pattern: 2, track: id });
  const filled = Packing.filled(Parts.addLayer(sample.song, { track: sample.id, layer: 0 }).song, sample.id, [{ sound: 7, patterns: [{ pattern: 2, from: 0, to: 960 }], print: 'x', content: 'x' }], 0);
  assert.deepEqual(layers(filled, sample.id).map(([to, zones]) => [to, zones.map(([sound]) => sound)]), [[0.5, []], [1, [7]]]);
  assert.deepEqual(Song.notesOf(filled, 2, sample.id).map(({ strength }) => strength), [1], 'as strong as can be: the highest');
});

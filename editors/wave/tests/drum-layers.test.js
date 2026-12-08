'use strict';
// A drum's layers of strength in the page (Kajiba's docs/wave-layers.md): each has one recorded sound, and they are added,
// deleted and moved as a sampler's are (parts.js, layers.test.js). What plays, is lacking, follows an edit, has room or is saved as
// a preset or a song, in all of them. The engine's part is in tests/engine/drums.test.js and safe.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Points = require('../src/points.js');
const Presets = require('../src/presets.js');
const Packing = require('../src/packing.js');
const Compose = require('../src/compose.js');
const Chop = require('../src/chop.js');
const Notes = require('../src/notes.js');
const { MOST, TOO_MANY } = require('../src/engine/song.js');

const frozen = (thing) => {
  if (thing && typeof thing === 'object' && !Object.isFrozen(thing)) { Object.freeze(thing); Object.values(thing).forEach(frozen); }
  return thing;
};
const saved = (song) => JSON.parse(JSON.stringify(song));
const open = (...ids) => ids.map((id) => ({ id, doc: { sr: 44100, chs: [new Float32Array(1000)] } }));
const hit = (pad, strength) => ({ start: 0, length: 100, key: pad, strength });

// A kit where the snare (the second drum) plays sound 1 up to 50 %, sound 2 up to 75 % and sound 3 above that, and the kick sound 4
// in its one layer. Gives the song, the kit's id, the snare's and `at`, for a place among the snare's layers.
function example() {
  const made = Song.addTrack(Song.blank(1), 'drums'), kit = made.id, [kick, snare] = Song.padsOf(Song.trackOf(made.song, kit)).map((pad) => pad.id);
  const at = (layer) => ({ track: kit, pad: snare, layer });
  let song = Parts.setPadSound(made.song, kit, snare, 1);
  song = Parts.addLayer(song, at(0)).song;
  song = Parts.addLayer(song, at(1)).song;
  song = Parts.setPadSound(Parts.setPadSound(song, kit, snare, 2, 1), kit, snare, 3, 2);
  song = Parts.setPadSound(song, kit, kick, 4);
  return { song: frozen(song), kit, snare, kick, at };
}
const padOf = (song, kit, id) => Song.padsOf(Song.trackOf(song, kit)).find((pad) => pad.id === id);
const layers = (song, kit, id) => Song.padLayersOf(padOf(song, kit, id)).map(({ to, clip }) => [to, clip.sound]);

test('a drum\'s layer is split in two halves of its strength with its sound, and one that goes gives its strength to the one beside it', () => {
  const { song, kit, snare, at } = example();
  assert.deepEqual(layers(song, kit, snare), [[0.5, 1], [0.75, 2], [1, 3]]);
  const split = Parts.addLayer(song, at(1));
  assert.deepEqual([split.layer, layers(split.song, kit, snare)], [2, [[0.5, 1], [0.63, 2], [0.75, 2], [1, 3]]], 'the upper half is chosen, with the same sound');
  assert.deepEqual(layers(Parts.removeLayer(song, at(0)).song, kit, snare), [[0.75, 2], [1, 3]]);
  assert.deepEqual(layers(Parts.removeLayer(song, at(2)).song, kit, snare), [[0.5, 1], [1, 2]], 'the hardest always goes up to 100 %');
  // The last one left is the drum's clip, as a drum without layers has it, so that an older Wave opens it.
  const one = Parts.removeLayer(Parts.removeLayer(song, at(2)).song, at(1)).song, pad = padOf(one, kit, snare);
  assert.deepEqual([pad.clip.sound, 'layers' in pad, pad.moved], [1, false, false]);
  assert.throws(() => Parts.removeLayer(one, at(0)), { message: 'a drum has at least one layer.' });
  // Up to, and the other drums are as they were.
  assert.deepEqual(layers(Parts.setLayerEdge(song, at(0), 'high', 0.3), kit, snare).map(([to]) => to), [0.3, 0.75, 1]);
  assert.deepEqual(Parts.topsFor(Parts.layersAt(Song.trackOf(song, kit), snare), 1), [51, 99]);
  assert.equal(padOf(split.song, kit, example().kick), padOf(song, kit, example().kick));
  assert.deepEqual(Song.read(saved(split.song)), split.song);
});

// What a layer's button and Sound's warning say (UX review 2026-12-07-4, L1 and L2; the mockup docs/mockups/wave-layer-marks.html,
// John: "A: ikon"): which layers cannot be heard, and which have lines that an edit moved.
test('each layer of a drum says whether it can be heard and whether an edit moved its lines, and the warning names the layers', () => {
  const { song, kit, snare, kick, at } = example(), track = Song.trackOf(song, kit);
  const marks = (s, sounds, pad = snare) => Parts.layerMarks(Song.trackOf(s, kit), pad, sounds).map(({ off, of, moved }) => [off, of, moved]);
  assert.deepEqual(marks(song, open(1, 2, 3, 4)), [[0, 1, false], [0, 1, false], [0, 1, false]]);
  assert.deepEqual(marks(song, open(2, 4)), [[1, 1, false], [0, 1, false], [1, 1, false]], 'a sound that is not open');
  assert.deepEqual(marks(Parts.setPadSound(song, kit, snare, 0, 1), open(1, 2, 3, 4)), [[0, 1, false], [1, 1, false], [0, 1, false]], 'none chosen');
  assert.deepEqual(marks(Parts.changePadLayer(song, at(2), () => ({ moved: true })), open(1, 2, 3, 4)), [[0, 1, false], [0, 1, false], [0, 1, true]]);
  assert.deepEqual(marks(song, [], kick), [[1, 1, false]], 'a drum with one layer has its mark too');
  assert.deepEqual(marks(Song.changePad(song, kit, snare, () => ({ source: 'synth' })), []), [[0, 1, false], [0, 1, false], [0, 1, false]], 'a calculated drum plays none of them');
  // The warning says which layers, when a drum can be heard in others; a drum heard in none is its name, as before.
  const said = (sounds, s = song) => Parts.missing(Song.trackOf(s, kit), sounds);
  assert.equal(said(open(2, 3, 4)), 'Snare: the Soft layer has no sound');
  assert.equal(said(open(1, 2, 3)), 'These have no sound: Kick');
  assert.equal(said(open(1, 4)), 'Snare: the Medium and Hard layers have no sound');
  assert.equal(said(open(2, 3)), 'These have no sound: Kick, Snare (its Soft layer)');
  assert.deepEqual([said(open(4)), said([])], ['These have no sound: Snare', 'These have no sound: Kick, Snare']);
  // Layers named by their percent are named by where they go up to, and several by how many.
  const four = Parts.addLayer(song, at(1)).song; // 50 %, 63 %, 75 % and 100 %, with sounds 1, 2, 2 and 3
  assert.deepEqual([said(open(2, 3, 4), four), said(open(1, 3, 4), four)], ['Snare: the layer up to 50 % has no sound', 'Snare: 2 of its layers have no sound']);
  assert.deepEqual([Parts.layersCalled(Parts.layersAt(track, snare), [1], 'its'), Parts.layersCalled(Parts.layersAt(Song.trackOf(four, kit), snare), [3], 'its')], ['its Medium layer', 'its layer up to 100 %']);
  // The list of tracks and Render's note still count and name the drums.
  assert.equal(Parts.missingLabel(track, open(2, 3, 4)), '1 drum has no sound');
});

test('a hit plays the layer of its drum that its strength is in, and Sound\'s piano plays the chosen one', () => {
  const { song, kit, snare, kick } = example(), track = Song.trackOf(song, kit);
  assert.deepEqual([0.2, 0.5, 0.51, 0.75, 1].map((strength) => Parts.layerFor(track, strength, snare)), [0, 0, 1, 1, 2]);
  assert.deepEqual([Parts.layerFor(track, 0.2, kick), Parts.layerFor(track, 0.2)], [0, 0], 'a drum with one layer, and the kit itself');
  assert.deepEqual([0, 1, 2].map((layer) => Parts.strengthIn(track, layer, Notes.USUAL, snare)), [0.5, 0.75, Notes.USUAL]);
  assert.deepEqual([Parts.strengthIn(track, 0, Notes.USUAL, kick), Parts.strengthIn(track, 1, Notes.USUAL, kick)], [Notes.USUAL, Notes.USUAL]);
  // Compose's place: a drum's layer that is chosen stays chosen, and another drum starts at the one a usual hit plays.
  let at = Compose.settle(song, undefined, { track: kit, key: 1 });
  assert.equal(at.layer, 2, 'a usual hit (80 %) plays the hardest');
  at = Compose.settle(song, at, { layer: 0 });
  assert.deepEqual([Compose.settle(song, at, { tick: 10 }).layer, Compose.settle(song, at, { key: 0 }).layer], [0, 0]);
  assert.equal(Compose.settle(song, Compose.settle(song, at, { key: 0 }), { key: 1 }).layer, 2);
  assert.equal(Compose.settle(song, at, { layer: 7 }).layer, 2, 'as many as it has');
  // Another drum at the same place, once the chosen one is deleted, is another drum: it too starts at the layer a usual hit plays
  // (code review 2026-12-07-5, note 2).
  const third = Song.padsOf(Song.trackOf(song, kit))[2].id, place = (layer) => ({ track: kit, pad: third, layer });
  let more = Parts.setPadSound(song, kit, third, 5);
  more = Parts.addLayer(Parts.addLayer(more, place(0)).song, place(1)).song;
  const before = Compose.settle(more, Compose.settle(more, undefined, { track: kit, key: 1 }), { layer: 0 });
  assert.deepEqual([before.layer, before.pad], [0, snare]);
  const after = Compose.settle(Song.removePad(more, kit, snare), before, { chosen: [] });
  assert.deepEqual([after.key, after.pad, after.layer], [1, third, 2]);
});

test('a drum\'s sound is set, changed and lacking in each layer, and one in several layers is named once', () => {
  const { song, kit, snare, at } = example();
  assert.deepEqual(Parts.padLayerAt(Song.trackOf(song, kit), at(1)), { to: 0.75, clip: { sound: 2, start: 0, end: 0, reverse: false }, moved: false });
  const placed = Parts.changePadLayer(song, at(1), ({ clip }) => ({ clip: { ...clip, start: 100 }, moved: true }));
  assert.deepEqual(Song.padLayersOf(padOf(placed, kit, snare)).map(({ clip, moved }) => [clip.start, moved]), [[0, false], [100, true], [0, false]]);
  // Another sound in one layer plays all of it, and its lines are looked at.
  const set = Parts.setPadSound(placed, kit, snare, 9, 1);
  assert.deepEqual(Song.padLayersOf(padOf(set, kit, snare)).map(({ clip, moved }) => [clip.sound, clip.start, moved]), [[1, 0, false], [9, 0, false], [3, 0, false]]);
  // Every sound of every layer is needed and used; only what a hit plays at its strength can be lacking.
  assert.deepEqual([...Parts.needed(song)].sort(), [1, 2, 3, 4]);
  assert.deepEqual([Parts.usedBy(song, 2), Parts.usedBy(Parts.setPadSound(song, kit, snare, 2, 0), 2)], ['Drums (Snare)', 'Drums (Snare)']);
  const hits = (...list) => Song.setNotes(song, 2, kit, list);
  assert.deepEqual([Parts.lacking(hits(hit(1, 0.3)), open(1)), Parts.lacking(hits(hit(1, 0.3)), open(2, 3))], [[], ['Drums']]);
  assert.deepEqual([Parts.lacking(hits(hit(1, 1)), open(3)), Parts.lacking(hits(hit(1, 0.6), hit(1, 0.9)), open(2))], [[], ['Drums']]);
  const track = Song.trackOf(song, kit);
  assert.deepEqual([Parts.missing(track, open(1, 2, 3, 4)), Parts.missing(track, open(1, 4))], ['', 'Snare: the Medium and Hard layers have no sound']);
  assert.equal(Parts.missingLabel(track, open(4)), '1 drum has no sound', 'a drum silent in any layer counts once');
  // A drum whose source is the synth plays none of them, but keeps them for when it plays them again.
  const synth = Song.changePad(song, kit, snare, () => ({ source: 'synth' }));
  assert.deepEqual([Parts.lacking(Song.setNotes(synth, 2, kit, [hit(1, 0.3)]), []), [...Parts.needed(synth)], layers(synth, kit, snare)], [[], [4], layers(song, kit, snare)]);
});

test('an older Wave does not open a song with a drum\'s layers, and each keeps whether an edit moved its lines', () => {
  const { song, kit, snare, at } = example();
  assert.deepEqual([Song.fileOf(Song.blank(1)).version, Song.fileOf(song).version, Song.VERSION], [1, 5, 6]); // 6: takes (takes.test.js)
  const one = Parts.removeLayer(Parts.removeLayer(song, at(2)).song, at(1)).song;
  assert.equal(Song.fileOf(one).version, 1, 'one layer is as before');
  const moved = Parts.changePadLayer(song, at(2), () => ({ moved: true }));
  const back = Song.read(saved(Song.fileOf(moved)));
  assert.deepEqual([back, Song.padLayersOf(padOf(back, kit, snare)).map((layer) => layer.moved)], [moved, [false, false, true]]);
  assert.throws(() => Song.read({ ...saved(Song.fileOf(song)), version: Song.VERSION + 1 }), /newer version of Wave/);
  // Also when it is in what another track was made of.
  const merged = Packing.merge(Song.setNotes(song, 2, kit, [hit(1, 0.8)]), [kit]).song;
  assert.deepEqual([merged.tracks.some((track) => track.id === kit), Song.fileOf(merged).version], [false, 5]);
});

test('an edit of a sound moves its places in every layer of a drum, and an id far past the others is left out of them', () => {
  const { song, kit, snare, at } = example();
  const placed = Parts.changePadLayer(Parts.setPadSound(song, kit, snare, 1, 2), at(2), ({ clip }) => ({ clip: { ...clip, start: 500 } }));
  const cut = Points.link(1, Points.removed(0, 100), 1000).forward(placed);
  assert.deepEqual(Song.padLayersOf(padOf(cut, kit, snare)).map(({ clip }) => clip.start), [0, 0, 400]);
  const lost = Points.link(1, Points.removed(400, 600), 1000).forward(placed);
  assert.deepEqual(Song.padLayersOf(padOf(lost, kit, snare)).map(({ moved }) => moved), [false, false, true], 'what it played is gone: look at it');
  const wild = Parts.setPadSound(song, kit, snare, 9000, 1), out = Parts.beside(wild, 5, 1000);
  assert.deepEqual([out.next, layers(out.song, kit, snare).map(([, sound]) => sound)], [5, [1, 0, 3]]);
});

test('a kit has room for 512 sounds and a song for 2048, in all the drums\' layers, on every way that adds them', () => {
  const { song, kit, snare, at } = example();
  // From a file: kits of `count` drums with `layersEach` layers, one for each [count, layersEach] (the first is the example's kit).
  const kitsOf = (...sizes) => {
    let s = song;
    for (let k = 1; k < sizes.length; k++) s = Song.addTrack(s, 'drums').song;
    const data = saved(s);
    data.tracks.filter((one) => one.kind === 'drums').forEach((track, k) => {
      const [count, layersEach] = sizes[k];
      track.instrument.drums.pads = Array.from({ length: count }, (_, i) => ({ id: track.id * 1000 + i + 1, name: 'D' + i, source: 'sound', layers: Array.from({ length: layersEach }, (_, n) => ({ to: (n + 1) / layersEach, clip: { sound: 1 } })) }));
    });
    return Song.read({ ...data, nextId: 1e5 });
  };
  const filled = (count, layersEach) => kitsOf([count, layersEach]);
  const many = filled(1, MOST.layers);
  const first = Song.padsOf(Song.trackOf(many, kit))[0].id;
  assert.throws(() => Parts.addLayer(many, { track: kit, pad: first, layer: 0 }), { message: 'A drum can have ' + MOST.layers + ' layers.' });
  // A kit of 64 drums with 8 layers each is full: no layer, no drum and no slice more.
  const full = filled(MOST.zones / 8, 8), pad = Song.padsOf(Song.trackOf(full, kit))[0].id;
  assert.throws(() => Parts.addLayer(full, { track: kit, pad, layer: 7 }), { message: 'A drum kit can have ' + MOST.zones + ' sounds.' });
  const roomy = filled(30, 17); // 510 sounds
  assert.throws(() => Song.addPad(roomy, kit, Song.padsOf(Song.trackOf(roomy, kit))[0].id, true), { message: 'A drum kit can have ' + MOST.zones + ' sounds.' }, 'a copy has the layers too');
  assert.doesNotThrow(() => Song.addPad(roomy, kit), 'a new one has one');
  // Kits with 2048 sounds together, none of them full: there is room for no more in the song, until one goes.
  const song5 = kitsOf([32, 15], [32, 15], [32, 15], [32, 15], [64, 2]), kits = song5.tracks.filter((one) => one.kind === 'drums');
  assert.equal(kits.reduce((sum, one) => sum + Song.clipsOf(Song.padsOf(one)), 0), MOST.allZones);
  const place = (k) => ({ track: kits[k].id, pad: Song.padsOf(kits[k])[0].id, layer: 0 });
  assert.throws(() => Parts.addLayer(song5, place(4)), { message: TOO_MANY.clips });
  assert.throws(() => Song.addPad(song5, kits[0].id), { message: TOO_MANY.clips });
  assert.throws(() => Song.addTrack(song5, 'drums'), { message: TOO_MANY.clips }, 'a new kit has sounds too');
  const last = Parts.addLayer(Parts.removeLayer(song5, place(0)).song, place(4)).song;
  assert.deepEqual(Song.read(saved(last)), last);
  // A kit in a file with no drums gets one when it is read, with a sound: a file where there is no room for it is not opened, as one with
  // that drum would not be (security review 2026-12-07-5, note 1). With room for it, what is opened saves.
  assert.throws(() => kitsOf([32, 15], [32, 15], [32, 15], [32, 15], [64, 2], [0, 0]), { message: TOO_MANY.clips });
  assert.throws(() => kitsOf(...Array(8).fill([64, 1]), [0, 0]), { message: TOO_MANY.pads });
  const roomForOne = kitsOf([32, 15], [32, 15], [32, 15], [32, 15], [63, 2], [0, 0]);
  assert.equal(Song.everyTrack(roomForOne).reduce((sum, one) => sum + Song.clipsOf(Song.padsOf(one)), 0), MOST.allZones - 1);
  assert.deepEqual(Song.read(saved(roomForOne)), roomForOne);
  // Make sample copies the kit, with all its sounds (480 here, where there is room for 448, and for its 32 drums); and Chop adds a drum
  // with a sound for each slice.
  const roomFor448 = kitsOf([32, 15], [32, 15], [32, 15], [32, 5]), firstKit = roomFor448.tracks.find((one) => one.kind === 'drums').id;
  assert.throws(() => Packing.sample(Song.setNotes(roomFor448, 2, firstKit, [hit(0, 0.8)]), { pattern: 2, track: firstKit }), { message: TOO_MANY.clips });
  const few = kitsOf([4, 127]), chs = [new Float32Array(40000)], cuts = (n) => ({ cuts: Chop.inParts(n, 0, 40000), end: 40000 });
  assert.throws(() => Chop.makePads(few, kit, cuts(5), { id: 1, doc: { sr: 44100, chs } }), { message: 'A drum kit can have ' + MOST.zones + ' sounds.' });
  assert.equal(Chop.makePads(few, kit, cuts(4), { id: 1, doc: { sr: 44100, chs } }).ids.length, 4);
  // A preset of a kit with layers (16 drums with 31 each), and the drums that are kept for their hits beside it: the old kit has more
  // drums than the preset, and the last one, which is hit, has nowhere to go.
  const { data } = Presets.saved(Song.trackOf(filled(16, 31), kit)), preset = Presets.read('drums', saved(data), 1);
  assert.doesNotThrow(() => Presets.load(song, kit, 'mine:Big', preset));
  assert.doesNotThrow(() => Presets.load(roomy, kit, 'mine:Big', preset), 'the old drums without hits go');
  const kept = Song.setNotes(roomy, 2, kit, [hit(29, 0.8)]);
  assert.throws(() => Presets.load(kept, kit, 'mine:Big', preset), { message: 'A drum kit can have 512 sounds, and with the drums that are kept for their hits it would have 513.' });
  // In the song that is full, a kit of 16 drums with 9 layers each is loaded in place of 64 drums with 2: fewer drums, but 16 more sounds.
  const nine = Presets.read('drums', saved(Presets.saved(Song.trackOf(kitsOf([16, 9]), kit)).data), 1);
  assert.throws(() => Presets.load(song5, kits[4].id, 'mine:Nine', nine), { message: TOO_MANY.clips });
  assert.ok(snare && at);
});

test('a kit that is loaded shows the layer a usual hit plays on the chosen drum, also one that keeps its id (UX review 2026-12-07-4, M2)', () => {
  const { song, kit, snare } = example(), preset = Presets.read('drums', saved(Presets.saved(Song.trackOf(song, kit)).data), 4);
  // The snare is chosen at its softest layer, in a kit where it has one; the loaded kit's snare has the place and the id it had.
  const plain = Song.read(saved(Parts.removeLayer(Parts.removeLayer(song, { track: kit, pad: snare, layer: 2 }).song, { track: kit, pad: snare, layer: 1 }).song));
  const where = Compose.settle(plain, Compose.settle(plain), { track: kit, key: 1 });
  const loaded = Presets.load(plain, kit, 'mine:Kit', preset);
  assert.deepEqual([where.pad, where.layer, Song.padsOf(Song.trackOf(loaded, kit))[1].id], [snare, 0, snare]);
  assert.equal(Compose.usualLayer(loaded, where), 2, 'a hit of 80 % plays the layer above 75 %');
  assert.equal(Compose.settle(loaded, where, { layer: Compose.usualLayer(loaded, where) }).layer, 2);
  // A sampler's, as before.
  const sampler = Song.addTrack(song, 'sampler'), at = Compose.settle(sampler.song, Compose.settle(sampler.song), { track: sampler.id });
  assert.equal(Compose.usualLayer(sampler.song, at), Parts.layerFor(Song.trackOf(sampler.song, sampler.id), Notes.USUAL));
});

test('a preset keeps a drum\'s layers, and an older Wave does not read one that has them', () => {
  const { song, kit, snare, at } = example(), track = Song.trackOf(Parts.changePadLayer(song, at(1), () => ({ moved: true })), kit);
  const { data, sounds } = Presets.saved(track), pads = data.instrument.drums.pads;
  assert.deepEqual(pads[1].layers.map(({ moved }) => moved), [false, false, false], 'that an edit moved the lines is about this project');
  assert.deepEqual([data.version, sounds, pads[1].layers.map(({ clip }) => clip.sound), pads[0].clip.sound], [3, [4, 1, 2, 3], [2, 3, 4], 1]);
  const plain = Song.addTrack(Song.blank(1), 'drums');
  assert.equal(Presets.saved(Song.trackOf(plain.song, plain.id)).data.version, 1, 'a kit without layers is as before');
  const back = Presets.withSounds('drums', Presets.read('drums', saved(data), 4), (n) => [0, 4, 1, 2, 3][n]);
  assert.equal(Presets.isAs(track, back), true);
  assert.equal(Presets.isAs(track, Presets.withSounds('drums', back, (n) => (n === 2 ? 1 : n))), true, 'which sounds they are does not count');
  const moved = { ...back, drums: { ...back.drums, pads: back.drums.pads.map((one, place) => (place === 1 ? Song.withPadLayers(one, Song.padLayersOf(one).map((layer, i) => (i ? layer : { ...layer, to: 0.4 }))) : one)) } };
  assert.equal(Presets.isAs(track, moved), false, 'where the layers meet is part of it');
  // Loaded in another kit, its snare has the layers; an edit's marks are not part of a preset.
  const other = Song.addTrack(Song.blank(1), 'drums'), loaded = Presets.load(other.song, other.id, 'mine:Layers', back);
  const snareThere = Song.padsOf(Song.trackOf(loaded, other.id))[1];
  assert.deepEqual(Song.padLayersOf(snareThere).map(({ to, clip, moved: was }) => [to, clip.sound, was]), [[0.5, 1, false], [0.75, 2, false], [1, 3, false]]);
  assert.throws(() => Presets.read('drums', { ...saved(data), version: Presets.VERSION + 1 }, 4), /newer version/);
  assert.deepEqual(Song.read(saved(loaded)), loaded);
});

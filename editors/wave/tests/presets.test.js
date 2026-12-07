'use strict';
// Presets: Wave's own, measured, and what loading, saving and reading one does to a song.
const test = require('node:test');
const assert = require('node:assert/strict');
const { BUILT_IN } = require('../src/factory.js');
const Presets = require('../src/presets.js');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Effects = require('../src/effects.js');
const Auto = require('../src/automation.js');
const { STARTER } = require('../src/kit.js');
const { MOST } = require('../src/engine/song.js');
const { Drums } = require('../src/engine/drums.js');
const { render } = require('../src/engine/render.js');
const { RATE, dB, tone, peak, loudness, play } = require('./engine/listen.js');

const frozen = (thing) => {
  if (thing && typeof thing === 'object' && !Object.isFrozen(thing)) {
    Object.freeze(thing);
    Object.values(thing).forEach(frozen);
  }
  return thing;
};
const stored = (thing) => JSON.parse(JSON.stringify(thing));
const all = (kind) => BUILT_IN[kind].flatMap(([group, presets]) => presets.map((preset) => ({ group, ...preset })));
const trackWith = (kind) => {
  const { song, id } = Song.addTrack(Song.blank(3), kind);
  return { song: frozen(song), id };
};
const at = (song, id) => Song.trackOf(song, id);
const zoneAt = (track, zone = 0, layer = 0) => ({ track, layer, zone }); // a zone's place (parts.js)

test('the meter of loudness says what the standard does', () => {
  const sine = (hz, level) => Float32Array.from({ length: RATE }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
  const both = sine(997, 1), none = new Float32Array(RATE);
  assert.ok(Math.abs(loudness({ left: both, right: both })) < 0.1, String(loudness({ left: both, right: both })));
  assert.ok(Math.abs(loudness({ left: both, right: none }) + 3.01) < 0.1);
  const deep = sine(40, 1), bright = sine(4000, 1);
  assert.ok(loudness({ left: deep, right: deep }) < -3 && loudness({ left: bright, right: bright }) > 2.5);
});

test('every setting of Wave\'s own presets is one there is, inside its range, and kept as it was written', () => {
  const check = (made, given, where) => {
    for (const [name, value] of Object.entries(given)) {
      assert.ok(name in made, where + ' has no ' + name);
      if (Array.isArray(value) && typeof value[0] === 'string') assert.deepEqual(made[name], value, where + ' ' + name);
      else if (value && typeof value === 'object') check(made[name], value, where + ' ' + name);
      else assert.equal(made[name], value, where + ' ' + name);
    }
  };
  for (const kind of Object.keys(BUILT_IN)) {
    const names = [];
    for (const { group, name, ...instrument } of all(kind)) {
      check(Presets.builtIn(kind, Presets.ofWave(name)), instrument, name);
      names.push(name);
      assert.ok(group && name.length < 24, name);
    }
    assert.equal(new Set(names).size, names.length, kind);
    assert.equal(Presets.builtIn(kind, 'wave:no such'), null);
  }
  assert.ok(all('synth').length >= 12 && all('sampler').length >= 4 && all('drums').length >= 3);
});

// A synth preset played as a song plays it: its track at -6 dB, and no limiter.
function sing(name, keys, beats = 6) {
  const song = Presets.load(Song.blank(1), 1, '', Presets.builtIn('synth', Presets.ofWave(name))), [pattern] = song.patterns;
  return render({
    ...song, master: { ...song.master, limiter: { ...song.master.limiter, on: false } },
    patterns: [{ ...pattern, bars: 2, notes: { 1: keys.map((key) => ({ start: 0, length: beats * 960, key, strength: 0.8 })) } }],
  }, {});
}
const high = (out) => dB(Math.max(peak(out.left), peak(out.right)));

test('the synth presets are about as loud as each other to the ear, and a chord does not clip', () => {
  for (const { group, name } of all('synth')) {
    const low = group === 'Bass', level = loudness(sing(name, [low ? 48 : 60]));
    assert.ok(Math.abs(level + 24.5) < 3, `${name}: ${level.toFixed(1)} LUFS`);
    const chord = high(sing(name, low ? [48] : [60, 64, 67, 72]));
    assert.ok(chord < -4, `${name}: a chord's peak is ${chord.toFixed(1)} dB`);
  }
});

test('they play the note one plays, and die away', () => {
  for (const { group, name } of all('synth')) {
    if (group === 'Sound effects') continue;
    const key = group === 'Bass' ? 48 : 60, hz = 440 * 2 ** ((key - 69) / 12), out = sing(name, [key], 2);
    // Its own pitch, or the octave below it, is far louder than the notes beside them.
    const from = 0.3 * RATE, to = 0.9 * RATE, heard = (x) => Math.max(tone(out.left, x, from, to), tone(out.left, x / 2, from, to));
    assert.ok(heard(hz) > 3 * heard(hz * 2 ** (1 / 12)), name);
    assert.ok(out.left.length / RATE < 1 + 4, name + ' rings for ' + (out.left.length / RATE - 1).toFixed(1) + ' s');
  }
});

test('the drums of each kit are as loud beside its kick as they should be, and all the kits are as loud', () => {
  const usual = { Kick: 0, Snare: 0, Ghost: 10, Hat: 11, 'Open hat': 11, Ride: 12, Crash: 6, Clap: 3, 'Tom high': 2.5, 'Tom low': 2 };
  for (const { name } of all('drums')) {
    const { drums } = Presets.builtIn('drums', Presets.ofWave(name));
    const hit = (place) => {
      const kit = new Drums(RATE, new Map(), drums), out = play(kit, 4, [[0, () => kit.noteOn(1, place, 1, 12345)]]);
      return high(out);
    };
    const kick = hit(0);
    assert.ok(kick > -8 && kick < -3, `${name}: the kick's peak is ${kick.toFixed(1)} dB`);
    drums.pads.forEach((pad, i) => {
      const below = kick - hit(i);
      assert.ok(Math.abs(below - usual[pad.name]) < 2.5, `${name}, ${pad.name}: ${below.toFixed(1)} dB below the kick, and not ${usual[pad.name]}`);
    });
    assert.deepEqual(drums.pads.map((pad) => pad.name), STARTER.map((pad) => pad.name), name);
  }
});

test('they are listed in groups, one\'s own last, and can be found by name and group', () => {
  const list = Presets.list('synth', ['Cave choir']);
  assert.deepEqual(list[0], { id: 'wave:Warm pad', name: 'Warm pad', group: 'Pads', mine: false });
  assert.deepEqual(list[list.length - 1], { id: 'mine:Cave choir', name: 'Cave choir', group: 'Mine', mine: true });
  assert.deepEqual(Presets.list('synth', ['Cave choir'], ' CHOIR ').map(({ name }) => name), ['Strings to choir', 'Choir ahh', 'Cave choir']);
  assert.deepEqual(Presets.list('synth', ['Warm pad'], 'pad warm').map(({ id }) => id), ['wave:Warm pad', 'mine:Warm pad'], 'two with the same name are two');
  assert.deepEqual(Presets.list('synth', [], 'bass acid').map(({ name }) => name), ['Acid bass']);
  assert.deepEqual(Presets.list('synth', [], 'nothing like this'), []);
});

test('a sampler\'s shapes are all of Wave\'s own for it and nothing else, and have no sounds', () => {
  const own = all('sampler');
  assert.deepEqual(Presets.SHAPES, own.map(({ name }) => ({ id: Presets.ofWave(name), name })));
  assert.ok(Presets.SHAPES.length > 1 && Object.isFrozen(Presets.SHAPES) && Presets.SHAPES.every(Object.isFrozen));
  for (const { id } of Presets.SHAPES) {
    assert.equal(Presets.isShape('sampler', id), true, id);
    assert.deepEqual(Presets.builtIn('sampler', id).sampler.zones, [], id + ' says nothing about the sounds, which stay');
  }
  const font = { file: 'a.sf2', print: 'p', name: 'A', presets: [{ index: 0, name: 'As recorded', bank: 0, program: 0 }] };
  const others = [...Presets.list('sampler', ['As recorded'], '', font), ...Presets.list('synth', ['As recorded']), ...Presets.list('drums', ['As recorded'])]
    .filter(({ group }) => group !== own[0].group);
  assert.ok(others.length > 3);
  for (const { id } of others) assert.equal(Presets.isShape('sampler', id), false, id);
  for (const kind of ['synth', 'drums']) assert.equal(Presets.isShape(kind, Presets.SHAPES[0].id), false, kind);
  assert.equal(Presets.isShape('sampler', undefined), false, 'a sampler with no preset');
});

test('loading one copies all of it, and the track\'s name, mix and notes stay', () => {
  const { song } = { song: frozen(Song.setNotes(Song.blank(1), 2, 1, [{ start: 0, length: 10, key: 60, strength: 1 }])) };
  const id = Presets.ofWave('Acid bass'), acid = Presets.builtIn('synth', id), loaded = frozen(Presets.load(song, 1, id, acid));
  const { instrument, preset, effects, ...rest } = at(loaded, 1), { instrument: old, preset: none, effects: nothing, ...before } = at(song, 1), { effects: given, ...sound } = acid;
  assert.deepEqual([instrument, preset, rest, none, nothing], [sound, id, before, '', []]);
  assert.deepEqual([effects.map(({ type }) => type), effects[0].settings, effects[0].id], [['drive'], given[0].settings, song.nextId], 'with an id of the song\'s own');
  assert.notDeepEqual(instrument, old);
  assert.equal(loaded.patterns, song.patterns);
  assert.deepEqual(Song.read(stored(loaded)), loaded, 'and it is in the file');
  // It is as the preset until something in it is changed.
  assert.equal(Presets.isAs(at(loaded, 1), acid), true);
  const turned = Song.changeTrack(loaded, 1, (track) => ({ instrument: { ...track.instrument, formant: { ...track.instrument.formant, mix: 0.1 } } }));
  assert.equal(Presets.isAs(at(turned, 1), acid), false);
  assert.equal(Presets.isAs(at(Song.changeTrack(loaded, 1, () => ({ mix: { volume: 0 }, name: 'x' })), 1), acid), true, 'what is not in a preset does not count');
});

test('a preset\'s effects take the place of the track\'s, and those that stay the same keep their curves', () => {
  const pad = Presets.builtIn('synth', 'wave:Warm pad'), organ = Presets.builtIn('synth', 'wave:Organ'), bass = Presets.builtIn('synth', 'wave:Sub bass');
  let song = Presets.load(Song.blank(1), 1, 'wave:Warm pad', pad);
  const types = (s) => at(s, 1).effects.map(({ type }) => type), [chorus, reverb] = at(song, 1).effects;
  for (const effect of [chorus, reverb]) song = Auto.setPoints(song, 2, 1, 'effects.' + effect.id + '.mix', [{ tick: 0, value: 0.5 }]);
  song = frozen(song);
  assert.equal(Song.isSame(Presets.load(song, 1, 'wave:Warm pad', pad), song), true, 'loaded again it is just the same');
  const other = frozen(Presets.load(song, 1, 'wave:Organ', organ));
  assert.deepEqual([types(song), types(other), at(other, 1).effects[0].id, Auto.idsOf(other, 1)], [['chorus', 'reverb'], ['chorus'], chorus.id, ['effects.' + chorus.id + '.mix']]);
  const none = Presets.load(song, 1, 'wave:Sub bass', bass);
  assert.deepEqual([types(none), Auto.idsOf(none, 1)], [[], []]);
  for (const s of [other, none]) assert.deepEqual(Song.read(stored(s)), s);
  // It is changed when an effect has been: added, removed, moved, turned off, or turned.
  assert.equal(Presets.isAs(at(song, 1), pad), true);
  for (const changed of [Effects.add(song, 1, 'eq').song, Effects.remove(song, 1, chorus.id), Effects.move(song, 1, chorus.id, 1), Effects.setOn(song, 1, reverb.id, false)]) assert.equal(Presets.isAs(at(changed, 1), pad), false);
  // Saved and read back they are the same, and from before there were any there are none.
  const { data } = Presets.saved(at(song, 1)), back = Presets.read('synth', stored(data), 0);
  assert.deepEqual([back.effects.map(({ id, type }) => [id, type]), Presets.isAs(at(song, 1), back)], [[[1, 'chorus'], [2, 'reverb']], true]);
  delete data.effects;
  assert.deepEqual(Presets.read('synth', stored(data), 0).effects, []);
  for (const effects of [null, 5, 'abc', {}]) assert.deepEqual(Presets.read('synth', { ...stored(data), effects }, 0).effects, []);
  assert.throws(() => Presets.read('synth', { ...stored(data), effects: [{ type: 'constructor' }] }, 0), /no such effect/);
  assert.throws(() => Presets.read('synth', { ...stored(data), effects: [null] }, 0), /no such effect/);
  assert.throws(() => Presets.read('synth', { ...stored(data), effects: Array.from({ length: 1e5 }, () => ({ type: 'eq' })) }, 0), /8 effects/);
  const odd = Presets.read('synth', { ...stored(data), effects: [{ id: 99, type: 'eq', on: 0, settings: { low: 1e9, mid: 'x' }, more: 1 }] }, 0);
  assert.deepEqual(odd.effects, [{ id: 1, type: 'eq', on: true, settings: { lowCut: 0, low: 24, mid: 0, midHz: 1000, high: 0 } }]);
});

test('a sampler keeps its sounds when the preset has none, and gets the preset\'s when it has', () => {
  const { song, id } = trackWith('sampler');
  const own = frozen(Parts.setRoot(Parts.addZone(Parts.addZone(song, zoneAt(id), 7).song, zoneAt(id), 9).song, zoneAt(id, 0), 50).song);
  const shape = Presets.builtIn('sampler', Presets.ofWave('Old tape'));
  const shaped = frozen(Presets.load(own, id, 'wave:Old tape', shape));
  assert.equal(at(shaped, id).instrument.sampler.zones, at(own, id).instrument.sampler.zones);
  assert.equal(at(shaped, id).instrument.sampler.filter.cutoff, 3000);
  assert.equal(Presets.isAs(at(shaped, id), shape), true);
  // Saved, its sounds are numbered from 1. Read back, they get the ids they have there.
  const { data, sounds } = Presets.saved(at(shaped, id));
  assert.deepEqual([sounds, data.instrument.sampler.zones.map((zone) => zone.sound)], [[7, 9], [1, 2]]);
  const back = Presets.read('sampler', stored(data), 2), here = Presets.withSounds('sampler', back, (n) => [0, 31, 32][n]);
  const loaded = frozen(Presets.load(song, id, 'mine:Tape', here));
  assert.deepEqual(Parts.zonesOf(at(loaded, id)).map((zone) => [zone.sound, zone.root]), [[31, 50], [32, 72]]);
  assert.equal(Presets.isAs(at(loaded, id), back), true, 'whatever ids its sounds have here');
  assert.equal(Presets.isAs(at(Parts.setRoot(loaded, zoneAt(id, 0), 51).song, id), back), false);
  assert.deepEqual(Song.read(stored(loaded)), loaded);
  // A sound that is not there plays nothing.
  assert.deepEqual(Presets.read('sampler', stored(data), 1).sampler.zones.map((zone) => zone.sound), [1, 0]);
});

// Kajiba's docs/wave-shape-memory.md: the list shows the instrument and Shape the shape on top of it.
test('a sampler remembers the instrument under its shape, and which of the two has been changed', () => {
  const { song, id } = trackWith('sampler');
  const own = frozen(Parts.addZone(Parts.addZone(song, zoneAt(id), 7).song, zoneAt(id), 9).song);
  const { data } = Presets.saved(at(own, id)), cello = Presets.withSounds('sampler', Presets.read('sampler', stored(data), 2), (n) => [0, 7, 9][n]);
  const marks = (s) => [at(s, id).preset, at(s, id).shape, Presets.shapeOf(at(s, id))];
  assert.deepEqual(marks(own), ['', '', ''], 'a new track has neither');
  const loaded = frozen(Presets.load(own, id, 'mine:Cello', cello));
  assert.deepEqual(marks(loaded), ['mine:Cello', '', '']);
  const tape = Presets.builtIn('sampler', Presets.ofWave('Old tape'));
  const shaped = frozen(Presets.load(loaded, id, 'wave:Old tape', tape));
  assert.deepEqual(marks(shaped), ['mine:Cello', 'wave:Old tape', 'wave:Old tape']);
  // Cello's recordings are as they were, and the rest is the shape's.
  assert.deepEqual([Presets.zonesAs(at(shaped, id), cello), Presets.isAs(at(shaped, id), cello), Presets.isAs(at(shaped, id), tape)], [true, false, true]);
  const turned = Song.changeTrack(shaped, id, (one) => ({ instrument: { ...one.instrument, sampler: { ...one.instrument.sampler, filter: { ...one.instrument.sampler.filter, cutoff: 500 } } } }));
  assert.deepEqual([Presets.zonesAs(at(turned, id), cello), Presets.isAs(at(turned, id), tape)], [true, false], 'a knob changes the shape, not the instrument');
  assert.equal(Presets.zonesAs(at(Parts.setRoot(shaped, zoneAt(id, 0), 51).song, id), cello), false, 'its recordings are the instrument\'s');
  assert.equal(Presets.zonesAs(at(Song.changeTrack(shaped, id, (one) => ({ instrument: Presets.withSounds('sampler', one.instrument, (n) => n + 20) })), id), cello), true, 'whatever ids its sounds have');
  // Another shape is on top of the same instrument, and the instrument again is as it came, with no shape.
  const [other] = Presets.SHAPES.filter((one) => one.id !== Presets.ofWave('Old tape'));
  assert.deepEqual(marks(Presets.load(shaped, id, other.id, Presets.builtIn('sampler', other.id))), ['mine:Cello', other.id, other.id]);
  const again = frozen(Presets.load(shaped, id, 'mine:Cello', cello));
  assert.deepEqual([...marks(again), Presets.isAs(at(again, id), cello)], ['mine:Cello', '', '', true]);
  // In the song's file. A song from before, where a shape was the preset, still has its shape, and the next shape takes its place.
  assert.deepEqual(Song.read(stored(shaped)), shaped);
  const older = stored(shaped);
  older.tracks = older.tracks.map((one) => (one.id === id ? (({ shape, ...rest }) => ({ ...rest, preset: 'wave:Old tape' }))(one) : one));
  const read = frozen(Song.read(older));
  assert.deepEqual(marks(read), ['wave:Old tape', '', 'wave:Old tape']);
  assert.deepEqual(marks(Presets.load(read, id, other.id, Presets.builtIn('sampler', other.id))), ['', other.id, other.id]);
  // Other kinds have no shape.
  const synth = Presets.load(Song.blank(1), 1, 'wave:Acid bass', Presets.builtIn('synth', Presets.ofWave('Acid bass')));
  assert.deepEqual([at(synth, 1).preset, at(synth, 1).shape], ['wave:Acid bass', '']);
});

// The mark on the preset's row (code review 2026-12-06-6, findings 3 and 5) and a shape no Wave has (security review).
test('the preset is changed by its recordings under a shape and by anything without one, and a shape is one of Wave\'s on a sampler', () => {
  const { song, id } = trackWith('sampler');
  const own = frozen(Parts.addZone(Parts.addZone(song, zoneAt(id), 7).song, zoneAt(id), 9).song);
  const cello = Presets.withSounds('sampler', Presets.read('sampler', stored(Presets.saved(at(own, id)).data), 2), (n) => [0, 7, 9][n]);
  const tape = Presets.builtIn('sampler', Presets.ofWave('Old tape'));
  const shaped = frozen(Presets.load(Presets.load(own, id, 'mine:Cello', cello), id, 'wave:Old tape', tape));
  const knob = Song.changeTrack(shaped, id, (one) => ({ instrument: { ...one.instrument, sampler: { ...one.instrument.sampler, filter: { ...one.instrument.sampler.filter, cutoff: 500 } } } }));
  const changed = (s) => Presets.presetChanged(at(s, id), cello);
  assert.deepEqual([changed(shaped), changed(knob), changed(Parts.setRoot(shaped, zoneAt(id, 0), 51).song)], [false, false, true], 'under a shape only the recordings');
  const plain = Presets.load(own, id, 'mine:Cello', cello);
  assert.deepEqual([changed(plain), changed(Song.changeTrack(plain, id, (one) => ({ instrument: { ...one.instrument, sampler: { ...one.instrument.sampler, filter: { ...one.instrument.sampler.filter, cutoff: 500 } } } })))], [false, true], 'without one, a knob too');
  // A preset with no recordings keeps the sampler's own, and they are as it whatever they are, also under a shape.
  const bare = Presets.read('sampler', stored(Presets.saved(at(song, id)).data), 0);
  assert.equal(bare.sampler.zones.length, 0);
  const keptOwn = Presets.load(Presets.load(own, id, 'mine:Bare', bare), id, 'wave:Old tape', tape);
  assert.equal(at(keptOwn, id).instrument.sampler.zones.length, 2);
  assert.deepEqual([Presets.zonesAs(at(keptOwn, id), bare), Presets.presetChanged(at(keptOwn, id), bare)], [true, false]);
  // A file can name any shape on any track: only one of Wave's on a sampler is one.
  const named = (kind, shape) => Presets.shapeOf({ kind, shape, preset: '' });
  assert.deepEqual([named('sampler', 'wave:Old tape'), named('sampler', 'wave:No such shape'), named('synth', 'wave:Old tape'), named('drums', 'wave:Old tape')], ['wave:Old tape', '', '', '']);
  const others = stored(Song.addTrack(Song.addTrack(shaped, 'synth').song, 'drums').song);
  others.tracks = others.tracks.map((one) => ({ ...one, shape: 'wave:Old tape' }));
  const kinds = Song.read(others).tracks.map((one) => [one.kind, one.shape]);
  assert.deepEqual(kinds, kinds.map(([kind]) => [kind, kind === 'sampler' ? 'wave:Old tape' : '']), 'read only for a sampler');
  assert.deepEqual(['synth', 'drums', 'sampler'].map((kind) => kinds.some((one) => one[0] === kind)), [true, true, true]);
  const acid = Presets.builtIn('synth', Presets.ofWave('Acid bass')), loadedSynth = Presets.load(Song.blank(1), 1, 'wave:Acid bass', acid);
  assert.equal(Presets.presetChanged({ ...at(loadedSynth, 1), shape: 'wave:Old tape' }, acid), false, 'a synth with a shape in its file is still compared whole');
});

test('what an edit has moved is said in the project where it was, and not with a preset', () => {
  const { song, id } = trackWith('sampler'), zoned = Parts.addZone(song, zoneAt(id), 4).song;
  const shape = Presets.saved(at(zoned, id)), looked = Presets.read('sampler', stored(shape.data), 1);
  const moved = Parts.changeZone(zoned, zoneAt(id, 0), () => ({ moved: true }));
  const { data } = Presets.saved(at(moved, id));
  assert.equal(data.instrument.sampler.zones[0].moved, false);
  assert.equal(Presets.isAs(at(moved, id), looked), true, 'nor is it a change');
  data.instrument.sampler.zones[0].moved = true;
  assert.equal(Presets.read('sampler', stored(data), 1).sampler.zones[0].moved, false);
  const kit = trackWith('drums'), [{ id: kick }] = Song.padsOf(at(kit.song, kit.id));
  const drums = Presets.saved(at(Song.changePad(kit.song, kit.id, kick, () => ({ moved: true })), kit.id)).data;
  assert.equal(drums.instrument.drums.pads[0].moved, false);
});

test('the names of a preset\'s sounds are only names, and no more than it can have', () => {
  assert.deepEqual(Presets.soundNames({ sounds: ['a.wav', 5, null, '  ', 'b'] }), ['a.wav', '', '', '', 'b']);
  for (const bad of [null, {}, { sounds: 'abc' }, { sounds: { length: 1e9 } }]) assert.deepEqual(Presets.soundNames(bad), []);
  const { MAX_SOUNDS } = require('../../../main/presets.js');
  assert.equal(Presets.soundNames({ sounds: Array.from({ length: 1e5 }, () => 'x') }).length, MAX_SOUNDS);
  assert.equal(MAX_SOUNDS, MOST.zones + MOST.pads, 'a preset can have a sound for each zone of a sampler and each drum of a kit, and the app keeps as many');
});

test('a drum that is calculated does not take the sound it played before with it', () => {
  const { song, id } = trackWith('drums'), [kick, snare] = Song.padsOf(at(song, id));
  let s = Parts.setPadSound(Parts.setPadSound(song, id, kick.id, 5), id, snare.id, 6);
  s = frozen(Song.changePad(s, id, kick.id, () => ({ source: 'synth' })));
  const { data, sounds } = Presets.saved(at(s, id));
  assert.deepEqual([sounds, data.instrument.drums.pads.slice(0, 2).map((pad) => pad.clip.sound)], [[6], [0, 1]]);
});

test('another kit goes on playing the same beat', () => {
  const { song, id } = trackWith('drums'), pads = Song.padsOf(at(song, id)), [kick, snare, , hat] = pads;
  const beat = frozen(Song.setNotes(song, 2, id, [[0, 0], [1, 960], [3, 480]].map(([key, start]) => ({ start, length: 100, key, strength: 1 }))));
  const deep = Presets.builtIn('drums', Presets.ofWave('Deep kit'));
  const other = frozen(Presets.load(beat, id, 'wave:Deep kit', deep));
  assert.deepEqual([other.patterns, other.nextId], [beat.patterns, beat.nextId]);
  assert.deepEqual(Song.padsOf(at(other, id)).map((pad) => pad.id), pads.map((pad) => pad.id));
  assert.equal(Song.padsOf(at(other, id))[0].synth.tone, deep.drums.pads[0].synth.tone);
  assert.equal(Presets.isAs(at(other, id), deep), true);
  assert.deepEqual(Song.read(stored(other)), other);

  // Moved, and with a drum more that has hits, and one that has none: the first stays (last), and the second goes.
  let odd = Song.movePad(beat, id, hat.id, 0);
  const cow = Song.addPad(odd, id), spare = Song.addPad(cow.song, id);
  odd = Song.changePad(spare.song, id, cow.id, () => ({ name: 'Cow bell' }));
  const notes = Song.notesOf(odd, 2, id), place = Song.padsOf(at(odd, id)).findIndex((pad) => pad.id === cow.id);
  odd = frozen(Song.setNotes(odd, 2, id, [...notes, { start: 1500, length: 100, key: place, strength: 1 }]));
  const back = frozen(Presets.load(odd, id, 'wave:Deep kit', deep)), now = Song.padsOf(at(back, id));
  assert.deepEqual(now.map((pad) => pad.name), [...STARTER.map((pad) => pad.name), 'Cow bell']);
  assert.deepEqual([now[0].id, now[1].id, now[3].id, now[10].id], [kick.id, snare.id, hat.id, cow.id]);
  assert.equal(back.patterns, odd.patterns, 'no hit is lost or played by another drum');
  assert.deepEqual(Song.read(stored(back)), back);

  // A kit with more drums and other names: those that are left take the next ones, and the new ones get new ids.
  const break1 = { ...deep, drums: { ...deep.drums, pads: Array.from({ length: 14 }, (_, i) => ({ ...deep.drums.pads[i % 10], name: 'Slice ' + (i + 1) })) } };
  const sliced = frozen(Presets.load(beat, id, 'mine:Break', break1)), ids = Song.padsOf(at(sliced, id)).map((pad) => pad.id);
  assert.deepEqual(ids.slice(0, 10), pads.map((pad) => pad.id));
  assert.deepEqual([ids.slice(10), sliced.nextId, new Set(ids).size], [[0, 1, 2, 3].map((n) => beat.nextId + n), beat.nextId + 4, 14]);
  assert.deepEqual(Song.read(stored(sliced)), sliced);
});

// A kit with no preset began as the Starter kit, and is it, changed or not, as a loaded kit is (UX review 2026-12-06, second
// round: "no preset" after one change). Sound asks every frame while a knob is turned, so it is no heavy question.
test('a new kit has Wave\'s Starter kit, also once it is changed, and other tracks have the preset they say', (t) => {
  const { song, id } = trackWith('drums');
  assert.deepEqual([at(song, id).preset, Presets.presetIdOf(at(song, id))], ['', Presets.STARTER_KIT]);
  assert.ok(Presets.isAs(at(song, id), Presets.builtIn('drums', Presets.STARTER_KIT)), 'a new kit is the Starter kit, as it is');
  const kick = Song.padsOf(at(song, id))[0];
  const louder = at(Song.changePad(song, id, kick.id, () => ({ volume: kick.volume + 3 })), id);
  const written = t.mock.method(JSON, 'stringify');
  assert.equal(Presets.presetIdOf(louder), Presets.STARTER_KIT, 'a changed one has it too');
  assert.equal(written.mock.callCount(), 0);
  written.mock.restore();
  assert.equal(Presets.isAs(louder, Presets.builtIn('drums', Presets.STARTER_KIT)), false, 'and is not as it, so Sound says changed');
  const deep = Presets.load(song, id, 'wave:Deep kit', Presets.builtIn('drums', Presets.ofWave('Deep kit')));
  assert.equal(Presets.presetIdOf(at(deep, id)), 'wave:Deep kit');
  for (const kind of ['synth', 'sampler']) {
    const other = trackWith(kind);
    assert.equal(Presets.presetIdOf(at(other.song, other.id)), '', kind);
  }
});

test('a beat goes on with the same kind of drum when the new kit calls it something else', () => {
  const { song, id } = trackWith('drums'), pads = Song.padsOf(at(song, id));
  const beat = frozen(Song.setNotes(song, 2, id, pads.map((_, key) => ({ start: 10 * key, length: 5, key, strength: 1 }))));
  const starter = Presets.builtIn('drums', Presets.ofWave('Starter kit'));
  // As the drums of a SoundFont's kit are called: by their recordings, in the order of their keys.
  const names = ['Filter Snap', 'Standard Kick 2', 'Bass Drum', 'Standard Snare 1', 'Hand Clap', 'Snare 3', 'Standard Tom 5', 'Hi-Hat Closed Soft', 'Standard Tom 4', 'Hi-Hat Pedal', 'Hi-Hat Open', 'Standard Tom 1', 'Crash Cymbal', 'Ride Cymbal'];
  const other = { ...starter, drums: { ...starter.drums, pads: names.map((name) => ({ ...starter.drums.pads[0], name })) } };
  const loaded = frozen(Presets.load(beat, id, 'font:0:x', other)), now = Song.padsOf(at(loaded, id));
  const playing = (name) => now.find((pad) => pad.id === pads.find((one) => one.name === name).id).name;
  assert.deepEqual(STARTER.map(({ name }) => [name, playing(name)]), [
    ['Kick', 'Standard Kick 2'], ['Snare', 'Standard Snare 1'], ['Ghost', 'Snare 3'], ['Hat', 'Hi-Hat Closed Soft'], ['Open hat', 'Hi-Hat Open'],
    ['Ride', 'Ride Cymbal'], ['Crash', 'Crash Cymbal'], ['Clap', 'Hand Clap'], ['Tom high', 'Standard Tom 1'], ['Tom low', 'Standard Tom 5'],
  ]);
  assert.equal(loaded.patterns, beat.patterns, 'no hit is lost or played by another drum');
  assert.deepEqual(Song.read(stored(loaded)), loaded);
  // A tom that says how high it is goes to one that says the same.
  const said = { ...other, drums: { ...other.drums, pads: ['High Tom', 'Low Tom', 'Mid Tom'].map((name) => ({ ...starter.drums.pads[0], name })) } };
  const toms = Song.padsOf(at(Presets.load(beat, id, '', said), id));
  assert.deepEqual(['Tom high', 'Tom low'].map((name) => toms.find((pad) => pad.id === pads.find((one) => one.name === name).id).name), ['High Tom', 'Low Tom']);
});

test('a song stays one that can be saved, however many drums and sounds a preset has', () => {
  const { song, id } = trackWith('drums'), kit = Presets.builtIn('drums', 'wave:Starter kit');
  const large = (n) => ({ ...kit, drums: { ...kit.drums, pads: Array.from({ length: n }, (_, i) => ({ ...kit.drums.pads[0], name: 'D' + i })) } });
  const beat = Song.setNotes(song, 2, id, STARTER.map((_, key) => ({ start: key, length: 10, key, strength: 1 })));
  assert.equal(Song.padsOf(at(Presets.load(beat, id, '', large(MOST.pads)), id)).length, MOST.pads);
  // Small kits cannot take all the drums with hits away.
  const small = Presets.load(beat, id, '', large(2));
  assert.equal(Song.padsOf(at(small, id)).length, 10);
  assert.deepEqual(Song.read(stored(small)), small);
  let full = song;
  for (let i = 0; i < 7; i++) {
    const more = Song.addTrack(full, 'drums');
    full = Presets.load(more.song, more.id, '', large(MOST.pads));
  }
  full = Song.addTrack(full, 'drums').song;
  assert.throws(() => Presets.load(full, id, '', large(MOST.pads)), /512 drums/);
  const sampler = trackWith('sampler'), zones = (n) => ({ ...Presets.builtIn('sampler', 'wave:As recorded'), sampler: { ...Presets.builtIn('sampler', 'wave:As recorded').sampler, zones: Array.from({ length: n }, () => Parts.zonesOf(at(Parts.addZone(sampler.song, zoneAt(sampler.id), 1).song, sampler.id))[0]) } });
  let many = sampler.song;
  for (let i = 0; i < MOST.allZones / MOST.zones; i++) {
    const more = Song.addTrack(many, 'sampler');
    many = Presets.load(more.song, more.id, '', zones(MOST.zones));
  }
  assert.throws(() => Presets.load(many, sampler.id, '', zones(1)), new RegExp(MOST.allZones + ' sampler sounds'));
});

test('a file that is no preset, or is made to do harm, is refused or comes out as a preset', () => {
  const { data } = Presets.saved(at(trackWith('drums').song, 5));
  const read = (change, kind = 'drums', count = 0) => Presets.read(kind, change(stored(data)), count);
  assert.equal(read((d) => d).drums.pads.length, 10);
  assert.throws(() => read((d) => d, 'synth'), /not a preset for this kind/);
  for (const bad of [null, 7, 'text', [], {}, { format: 'kajiba-wave-song' }]) assert.throws(() => Presets.read('synth', bad, 0), /not a preset/, JSON.stringify(bad));
  assert.throws(() => read((d) => ({ ...d, version: Presets.VERSION + 1 })), /newer version/);
  for (const version of [0, 1.5, '1', null]) assert.throws(() => read((d) => ({ ...d, version })), /not a preset/);
  // Anything at all in the place of its parts.
  for (const bad of [null, 7, 'text', [], { __proto__: null }, { drums: 5 }, { drums: { pads: 'abc' } }]) assert.equal(typeof read((d) => ({ ...d, instrument: bad })).drums.tune, 'number', JSON.stringify(bad));
  const odd = read((d) => {
    d.instrument.drums.pads = [null, 'x', { id: 1, name: 5, volume: 1e9, clip: { sound: 99, start: -5 }, synth: { tone: 'loud' }, extra: 1 }, { id: 1 }];
    return d;
  }, 'drums', 3);
  assert.deepEqual(odd.drums.pads.map((pad) => [pad.id, pad.name, pad.clip.sound]), [[1, 'Drum 1', 0], [2, 'Drum 2', 0], [3, 'Drum 3', 0], [4, 'Drum 4', 0]]);
  assert.deepEqual([odd.drums.pads[2].volume, 'extra' in odd.drums.pads[2]], [12, false]);
  assert.throws(() => read((d) => { d.instrument.drums.pads = Array.from({ length: 1e5 }, () => ({})); return d; }), /64 drums/);
  // And what comes out can be loaded and saved.
  const { song, id } = trackWith('drums'), loaded = Presets.load(song, id, 'mine:odd', odd);
  assert.deepEqual(Song.read(stored(loaded)), loaded);
  // A kit with no drums leaves one, as a kit always has one.
  const none = read((d) => { d.instrument.drums.pads = []; return d; });
  assert.ok(Song.padsOf(at(Presets.load(song, id, '', none), id)).length >= 1);
});

test('a file\'s text is read, and one that is no preset is said', () => {
  const { song, id } = trackWith('sampler'), { data } = Presets.saved(at(Parts.addZone(Parts.addZone(song, zoneAt(id), 7).song, zoneAt(id), 9).song, id));
  const read = Presets.readText('sampler', JSON.stringify({ ...data, sounds: ['a.wav', 'b.wav'] }), 2);
  assert.deepEqual([read.names, read.needed, read.instrument], [['a.wav', 'b.wav'], [1, 2], Presets.read('sampler', data, 2)]);
  assert.deepEqual(Presets.readText('sampler', JSON.stringify(data), 1).needed, [1], 'one that is not there is not read');
  assert.throws(() => Presets.readText('sampler', '{"a":', 0), /its file cannot be read/);
  assert.throws(() => Presets.readText('synth', JSON.stringify(data), 0), /not a preset for this kind/);
  // A text in the place of a drum is not taken apart.
  const kit = Presets.saved(at(trackWith('drums').song, 5)).data;
  kit.instrument.drums.pads[0] = 'x'.repeat(900000);
  const start = performance.now();
  assert.equal(Presets.readText('drums', JSON.stringify(kit), 0).instrument.drums.pads[0].name, 'Drum 1');
  assert.ok(performance.now() - start < 300, (performance.now() - start) + ' ms');
});

test('the largest preset Wave can make is far below what can be saved and opened', () => {
  const { MAX_FILE, MAX_SOUNDS } = require('../../../main/presets.js'), name = '\u{1f941}'.repeat(40);
  const real = (x) => -Math.abs(x) - 1 / 3; // numbers that take as much room as they can
  const sampler = trackWith('sampler'), [zone] = Parts.zonesOf(at(Parts.addZone(sampler.song, zoneAt(sampler.id), 1).song, sampler.id));
  const zones = Array.from({ length: MOST.zones }, (_, i) => ({ ...zone, sound: i + 1, tune: real(i % 50), level: 1 / 3, start: 999999999, end: 999999999, loop: { ...zone.loop, start: 999999999, end: 999999999, fade: 999999999 } }));
  const drums = trackWith('drums'), [pad] = Song.padsOf(at(drums.song, drums.id));
  const pads = Array.from({ length: MOST.pads }, (_, i) => ({ ...JSON.parse(JSON.stringify(pad), (key, value) => (typeof value === 'number' ? value + 1 / 3 : value)), id: i + 1, name, clip: { ...pad.clip, sound: i + 1 } }));
  for (const [kind, one] of [['sampler', { kind: 'sampler', instrument: { ...at(sampler.song, sampler.id).instrument, sampler: { ...at(sampler.song, sampler.id).instrument.sampler, zones } } }], ['drums', { kind: 'drums', instrument: { ...at(drums.song, drums.id).instrument, drums: { tune: 0, pads: pads.map((x) => ({ ...x, source: 'sound' })) } } }]]) {
    const { data, sounds } = Presets.saved(one), text = JSON.stringify({ ...data, sounds: sounds.map(() => name) }, null, 1);
    assert.ok(sounds.length <= MAX_SOUNDS, kind);
    assert.ok(Buffer.byteLength(text) * 3 < MAX_FILE, `${kind}: ${Buffer.byteLength(text)} bytes`);
  }
});

test('a song from before there were presets has none, and a name in a file is only a name', () => {
  const song = stored(Song.blank(1));
  delete song.tracks[0].preset;
  assert.equal(Song.read(song).tracks[0].preset, '');
  for (const preset of [5, null, {}, 'x'.repeat(500)]) {
    song.tracks[0].preset = preset;
    const read = Song.read(song).tracks[0].preset;
    assert.ok(typeof read === 'string' && read.length <= 100, JSON.stringify(read));
  }
});

// Presets as rules: Wave's own (factory.js) and those one has saved. A preset is an instrument of one kind, with the
// `effects` after it. Loading one copies all of it into a track, so a preset that is changed never changes a song. No
// browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { BUILT_IN } = need('WaveFactory', './factory.js');
  const { MOST, own, listOf } = need('EngineSong', './engine/song.js');
  const { text, trackOf, changeTrack, padsOf, roomForPads, newId, readInstrument, readEffects } = need('WaveSong', './song.js');
  const { zonesOf, roomForZones, soundsOf } = need('WaveParts', './parts.js');
  const { pruned } = need('WaveAutomation', './automation.js');
  const { taken } = need('WaveEffects', './effects.js');
  const { DRUMS } = need('WaveSoundFont', './soundfont.js');
  const { kindOf, heightOf } = need('WaveKit', './kit.js');

  const FORMAT = 'kajiba-wave-preset', VERSION = 1;
  const MINE = 'Mine';
  // What a track remembers of its preset. (For one in a SoundFont: what tells its file from others, and which it is there.)
  const ofWave = (name) => 'wave:' + name, ofMine = (name) => 'mine:' + name, ofFont = (print, index) => 'font:' + index + ':' + print;

  // ---- which there are

  // Wave's own and one's own (`mine` are their names), in order: [{ id, name, group, mine }]. Those in an open SoundFont
  // (`font`: { file, print, name, presets }, soundfont.js), or in a folder of SFZ instruments (sfz.js, with `sfz`), are first,
  // the instruments for a sampler and the drum kits for a kit, and have { index, note } too, where `note` says which one it is
  // when there are more with that name. With words in `find`, those where the name, the note or the group has all of them.
  function list(kind, mine = [], find = '', font = null) {
    const fonts = font && (kind === 'sampler' || kind === 'drums') ? font.presets.filter(({ bank }) => (bank === DRUMS) === (kind === 'drums')) : [], times = new Map();
    for (const { name } of fonts) times.set(name, (times.get(name) || 0) + 1);
    const noteOf = ({ name, bank, program }) => (times.get(name) > 1 ? bank + ':' + program : '');
    const group = font && (font.sfz ? 'SFZ: ' : 'SoundFont: ') + (font.name || font.file);
    const all = [
      ...fonts.map((one) => ({ id: ofFont(font.print, one.index), name: one.name, group, mine: false, index: one.index, note: noteOf(one) })),
      ...BUILT_IN[kind].flatMap(([group, presets]) => presets.map(({ name }) => ({ id: ofWave(name), name, group, mine: false }))),
      ...mine.map((name) => ({ id: ofMine(name), name, group: MINE, mine: true })),
    ];
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(({ name, note = '', group }) => words.every((word) => (name + ' ' + note + ' ' + group).toLowerCase().includes(word)));
  }

  // Wave's own for a sampler have no sounds (factory.js): they shape the sounds it has. Sound shows them in a drop-down of
  // their own, Shape (John, 2026-12-05), and its list has the others.
  const SHAPES = Object.freeze(BUILT_IN.sampler.flatMap(([, presets]) => presets.map(({ name }) => Object.freeze({ id: ofWave(name), name }))));
  const isShape = (kind, id) => kind === 'sampler' && SHAPES.some((one) => one.id === id);

  const whole = (kind, instrument, effects) => ({ ...readInstrument(kind, instrument), effects: readEffects(effects) });

  // One of Wave's own as a whole preset, or null when there is none with that id. (Each is made once.)
  const made = new Map();
  function builtIn(kind, id) {
    const key = kind + ' ' + id;
    if (!made.has(key)) {
      const found = BUILT_IN[kind].flatMap(([, presets]) => presets).find(({ name }) => ofWave(name) === id);
      made.set(key, found ? whole(kind, found, found.effects) : null);
    }
    return made.get(key);
  }

  // ---- the file of one that is saved

  // A track's instrument and effects, to be saved: { data, sounds (their ids: the first is 1 in the file, and so on) }.
  function saved(track) {
    const sounds = soundsOf(track), numbered = (id) => (id ? sounds.indexOf(id) + 1 : 0);
    const { kind, effects } = track;
    return { data: { format: FORMAT, version: VERSION, kind, instrument: looked(kind, withSounds(kind, track.instrument, numbered)), effects }, sounds };
  }

  // The instrument with other zones or pads.
  function changed(kind, instrument, zone, pad) {
    if (kind === 'sampler') return { ...instrument, sampler: { ...instrument.sampler, zones: instrument.sampler.zones.map(zone) } };
    if (kind === 'drums') return { ...instrument, drums: { ...instrument.drums, pads: instrument.drums.pads.map(pad) } };
    return instrument;
  }
  // With other sounds: `give` gives each one's new id.
  const withSounds = (kind, instrument, give) => changed(kind, instrument, (zone) => ({ ...zone, sound: give(zone.sound) }), (pad) => ({ ...pad, clip: { ...pad.clip, sound: give(pad.clip.sound) } }));
  // That an edit has moved its lines is about the project where that was.
  const looked = (kind, instrument) => changed(kind, instrument, (zone) => ({ ...zone, moved: false }), (pad) => ({ ...pad, moved: false }));

  // What the sounds in a file were called, the first one first.
  const soundNames = (data) => listOf(own(data, 'sounds')).slice(0, MOST.zones + MOST.pads).map((name) => text(name, ''));

  // The preset in a file, checked. Its sounds are numbered from 1 to `count`, and what plays any other has none.
  // Throws a sentence when it is no preset of this kind.
  function read(kind, data, count) {
    if (own(data, 'format') !== FORMAT || own(data, 'kind') !== kind) throw new Error('it is not a preset for this kind of track.');
    const version = own(data, 'version');
    if (!Number.isInteger(version) || version < 1) throw new Error('it is not a preset.');
    if (version > VERSION) throw new Error('it was saved by a newer version of Wave.');
    return looked(kind, withSounds(kind, whole(kind, own(data, 'instrument'), own(data, 'effects')), (n) => (n <= count ? n : 0)));
  }

  // The same from the file's text: { instrument (the whole preset), names (of its sounds), needed (the numbers of those that are heard) }.
  function readText(kind, text1, count) {
    let data;
    try {
      data = JSON.parse(text1);
    } catch (err) {
      throw new Error('its file cannot be read: ' + err.message);
    }
    const instrument = read(kind, data, count), needed = new Set();
    withSounds(kind, instrument, (n) => {
      if (n) needed.add(n);
      return n;
    });
    return { instrument, names: soundNames(data), needed: [...needed] };
  }

  // ---- loading one

  // The song with a preset in a track: its instrument, and its effects in the place of the track's own. A sampler whose preset
  // has no sounds keeps its own, and a kit's hits go on playing the drum with the same name.
  function load(song, id, preset, { effects: given = [], ...instrument }) {
    const { song: next, effects } = taken(song, id, given), loaded = loadInstrument(next, id, preset, instrument);
    return pruned(changeTrack(loaded, id, () => ({ effects })), id);
  }

  function loadInstrument(song, id, preset, instrument) {
    const track = trackOf(song, id), { kind } = track;
    if (kind === 'drums') return loadKit(song, track, preset, instrument);
    let next = instrument;
    if (kind === 'sampler') {
      const zones = instrument.sampler.zones.length ? instrument.sampler.zones : zonesOf(track);
      roomForZones(song, zones.length - zonesOf(track).length);
      next = { ...instrument, sampler: { ...instrument.sampler, zones } };
    }
    return changeTrack(song, id, () => ({ preset, instrument: next }));
  }

  // The place of a free new drum (`places` has those that are taken) of the kind a name says, or -1.
  function likeIn(pads, places, name) {
    const kind = kindOf(name), height = heightOf(name), free = pads.map((_, i) => i).filter((i) => kind && !places[i] && kindOf(pads[i].name) === kind);
    const as = free.filter((i) => height && heightOf(pads[i].name) === height);
    if (!free.length) return -1;
    return as.length ? as[0] : height > 0 ? free[free.length - 1] : free[0];
  }

  // Each new drum takes the place, and so the hits, of the old one with its name. An old one that is left goes to a new one
  // of the same kind (kindOf in kit.js), and a tom to one as high, or else to the highest or the lowest. Then each new one takes
  // the next one that is left. Old ones that are left are gone, but not those with hits: they come last. So there are never
  // more than in the larger of the two.
  function loadKit(song, track, preset, instrument) {
    const { drums } = instrument, left = padsOf(track).slice(), places = drums.pads.map(() => null);
    const take = (i, pad) => { places[i] = pad.id; left.splice(left.indexOf(pad), 1); };
    for (const pad of left.slice()) {
      const i = places.findIndex((place, j) => !place && drums.pads[j].name === pad.name);
      if (i >= 0) take(i, pad);
    }
    for (const pad of left.slice()) {
      const i = likeIn(drums.pads, places, pad.name);
      if (i >= 0) take(i, pad);
    }
    for (let i = 0; i < places.length && left.length; i++) if (!places[i]) take(i, left[0]);
    const hit = new Set(song.patterns.flatMap((pattern) => listOf(own(pattern.hits, track.id)).map(({ pad }) => pad)));
    const kept = left.filter((pad) => hit.has(pad.id)), fresh = places.filter((pad) => !pad).length;
    roomForPads(song, drums.pads.length + kept.length - padsOf(track).length);
    let nextId = fresh ? newId(song, fresh) : song.nextId;
    const made = [...drums.pads.map((pad, i) => ({ ...pad, id: places[i] || nextId++ })), ...kept];
    const pads = made.length ? made : [padsOf(track)[0]]; // a kit always has one
    return { ...changeTrack(song, track.id, () => ({ preset, instrument: { ...instrument, drums: { ...drums, pads } } })), nextId };
  }

  // Whether a track still is as its preset. Which sounds it plays does not count (they have other ids in each
  // project), and neither do the ids of its drums and effects, or a sampler's own sounds when the preset has none.
  function isAs(track, instrument) {
    const { kind } = track;
    const plain = (one) => {
      const same = looked(kind, withSounds(kind, one, () => 0));
      return kind === 'sampler' && !instrument.sampler.zones.length ? { ...same, sampler: { ...same.sampler, zones: [] } } : same;
    };
    const said = (one) => JSON.stringify(plain(one), (key, value) => (key === 'id' ? undefined : value));
    return said({ ...track.instrument, effects: track.effects || [] }) === said(instrument);
  }

  // The preset a track has. A kit with none has Wave's Starter kit while it is as that one: a new kit is (song.js and
  // factory.js give it the same drums), and Sound says so (UX review 2026-12-06, L9: "Now: no preset" beside Starter kit).
  // Every reader of a track's preset asks here. Worked out once for each instrument and its effects, since Sound asks every
  // frame while a knob is turned, and a song is never changed in place (code review 2026-12-06).
  const STARTER_KIT = ofWave('Starter kit');
  const asStarter = new WeakMap(); // a kit's instrument: [its effects, whether it is the Starter kit]
  function presetIdOf(track) {
    if (track.preset || track.kind !== 'drums') return track.preset || '';
    let seen = asStarter.get(track.instrument);
    if (!seen || seen[0] !== track.effects) asStarter.set(track.instrument, (seen = [track.effects, isAs(track, builtIn('drums', STARTER_KIT))]));
    return seen[1] ? STARTER_KIT : '';
  }

  const api = { MINE, SHAPES, STARTER_KIT, ofWave, ofMine, ofFont, list, isShape, builtIn, saved, withSounds, soundNames, read, readText, load, isAs, presetIdOf };
  root.WavePresets = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

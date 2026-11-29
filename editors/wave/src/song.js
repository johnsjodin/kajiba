// A song as rules: what a new one is, what audio/song.json holds and how it is read back, and every change
// to its tracks, patterns and order. A song is never changed in place: each change gives a new one, and
// what did not change is the same object, so that undo can keep many of them. What its notes can do is in
// notes.js, and how its sound is checked in engine/song.js. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { soundOf, number, own, listOf, MOST, RANGES } = need('EngineSong', './engine/song.js');
  const { PPQ } = need('EngineScore', './engine/score.js');

  const FORMAT = 'kajiba-song', VERSION = 1;
  const ENGINE = 1; // the engine the song was made with: a change that can be heard gets a new number
  const RATE = 44100;
  const COLOURS = 8; // --track-0 and on (styles.css)
  const MOST_PATTERNS = 200, MOST_NOTES = 5000; // notes of one track in one pattern
  const LONGEST = RANGES.song.bars[1] * RANGES.song.beatsPerBar[1] * PPQ; // ticks, of a pattern or a note
  const LONGEST_NAME = 80;
  const KINDS = { synth: 'Synth' };

  // A name the others do not have: Verse, Verse 2, Verse 3.
  function freeName(name, names) {
    const base = name.replace(/ \d+$/, ''), taken = new Set(names);
    let out = name;
    for (let n = 2; taken.has(out); n++) out = base + ' ' + n;
    return out;
  }

  // ---- a new song

  const newStrip = (effects = []) => ({ effects, mix: { volume: 0, pan: 0, mute: false } });

  function newTrack(id, kind, name, colour) {
    return { id, name, colour, kind, visible: true, ...soundOf({ tracks: [{ id, kind, mix: { volume: -6 } }] }).tracks[0] };
  }

  const newPattern = (id, name, bars) => ({ id, name, bars, notes: {}, hits: {}, automation: {} });

  // One synth and one empty pattern of four bars, with a reverb and a delay in the returns. `seed` decides
  // all of the song's chance.
  function blank(seed) {
    return {
      format: FORMAT, version: VERSION, engine: ENGINE, ppq: PPQ, sampleRate: RATE,
      seed, nextId: 5, tempo: 120, beatsPerBar: 4, swing: 0,
      tracks: [newTrack(1, 'synth', 'Synth', 0)],
      patterns: [newPattern(2, 'Pattern', 4)],
      order: [2],
      ...soundReturns({
        returns: {
          reverb: newStrip([{ id: 3, type: 'reverb', settings: { mix: 1, decay: 2.4 } }]),
          delay: newStrip([{ id: 4, type: 'delay', settings: { mix: 1 } }]),
        },
      }),
    };
  }

  function soundReturns(song) {
    const { returns, master } = soundOf(song);
    return { returns, master };
  }

  // ---- the file

  const text = (value, usual) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, LONGEST_NAME) : usual);
  const whole = (value, usual, range) => Math.round(number(value, usual, range));

  // A note or a hit, or null when it has no place or no key.
  function readNote(data, pads) {
    const start = own(data, 'start'), length = own(data, 'length');
    if (!Number.isFinite(start) || start < 0 || start >= LONGEST || !Number.isFinite(length) || length <= 0) return null;
    const what = pads ? { pad: own(data, 'pad') } : { key: whole(own(data, 'key'), -1, [-1, RANGES.note.key[1]]) };
    if (pads ? !pads.has(what.pad) : what.key < 0) return null;
    const out = { start: Math.round(start), length: Math.max(1, Math.round(Math.min(length, LONGEST))), ...what, strength: number(own(data, 'strength'), 1, RANGES.note.strength) };
    const slide = whole(own(data, 'slide'), 0, RANGES.note.slide), repeat = whole(own(data, 'repeat'), 1, [1, MOST.repeat]);
    if (slide) out.slide = slide;
    if (repeat > 1) out.repeat = repeat;
    return out;
  }

  function readPattern(data, ids, tracks) {
    const id = own(data, 'id');
    if (!Number.isInteger(id) || id < 1 || id > MOST.id || ids.has(id)) throw new Error('The song numbers its patterns wrongly.');
    ids.add(id);
    const out = newPattern(id, text(own(data, 'name'), 'Pattern'), whole(own(data, 'bars'), 4, RANGES.song.bars));
    for (const track of tracks) {
      const pads = track.kind === 'drums' ? new Set(track.instrument.pads.map((pad) => pad.id)) : null;
      const from = own(data, pads ? 'hits' : 'notes'), notes = listOf(own(from, track.id));
      if (notes.length > MOST_NOTES) throw new Error('The song has more than ' + MOST_NOTES + ' notes in one pattern.');
      const read = notes.map((note) => readNote(note, pads)).filter(Boolean);
      if (read.length) out[pads ? 'hits' : 'notes'][track.id] = read;
    }
    return out;
  }

  // What song.json holds, read back and checked: a whole new song, with nothing it should not have. Throws
  // a sentence when it is not a song, is from a newer Wave (so that it is never saved over), or has too
  // much of something.
  function read(data) {
    if (own(data, 'format') !== FORMAT) throw new Error('song.json is not a Wave song.');
    const known = (value, newest) => Number.isInteger(value) && value >= 1 && value <= newest;
    if (!known(own(data, 'version'), VERSION) || !known(own(data, 'engine'), ENGINE)) throw new Error('song.json was saved by a newer version of Wave.');
    const sound = soundOf(data), given = listOf(own(data, 'tracks'));
    const tracks = sound.tracks.map((track, i) => ({
      ...track,
      name: text(own(given[i], 'name'), KINDS[track.kind]),
      colour: whole(own(given[i], 'colour'), i % COLOURS, [0, COLOURS - 1]),
      visible: own(given[i], 'visible') !== false,
    }));
    const patterns = listOf(own(data, 'patterns'));
    if (patterns.length > MOST_PATTERNS) throw new Error('The song has more than ' + MOST_PATTERNS + ' patterns.');
    const ids = new Set(tracks.map((track) => track.id));
    const out = {
      format: FORMAT, version: VERSION, engine: ENGINE, ppq: PPQ, sampleRate: RATE,
      seed: sound.seed, nextId: 1, tempo: sound.tempo,
      beatsPerBar: whole(own(data, 'beatsPerBar'), 4, RANGES.song.beatsPerBar),
      swing: number(own(data, 'swing'), 0, RANGES.song.swing),
      tracks,
      patterns: patterns.map((pattern) => readPattern(pattern, ids, tracks)),
      order: [],
      returns: sound.returns, master: sound.master,
    };
    if (!out.patterns.length) out.patterns.push(newPattern(Math.max(0, ...ids) + 1, 'Pattern', 4));
    const order = listOf(own(data, 'order'));
    if (order.length > MOST.order) throw new Error('The song is too long: more than ' + MOST.order + ' patterns.');
    out.order = order.filter((id) => out.patterns.some((pattern) => pattern.id === id));
    // An id that has been used is never used again, also when what had it is gone.
    const strips = [...tracks, out.returns.reverb, out.returns.delay, out.master];
    const used = [...tracks, ...out.patterns, ...strips.flatMap((strip) => strip.effects)].map((thing) => thing.id);
    out.nextId = Math.max(whole(own(data, 'nextId'), 1, [1, MOST.id]), ...used.map((id) => id + 1));
    return out;
  }

  // ---- changes

  const patternTicks = (song, pattern) => pattern.bars * song.beatsPerBar * PPQ;
  const trackOf = (song, id) => song.tracks.find((track) => track.id === id) || null;
  const patternOf = (song, id) => song.patterns.find((pattern) => pattern.id === id) || null;
  const replace = (list, id, change) => list.map((thing) => (thing.id === id ? { ...thing, ...change(thing) } : thing));

  function changeTrack(song, id, change) { return { ...song, tracks: replace(song.tracks, id, change) }; }
  function changePattern(song, id, change) { return { ...song, patterns: replace(song.patterns, id, change) }; }

  // A new track, last. Gives { song, id }. Its colour is the one fewest tracks have.
  function addTrack(song, kind) {
    if (song.tracks.length >= MOST.tracks) throw new Error('A song can have ' + MOST.tracks + ' tracks.');
    if (!Object.hasOwn(KINDS, kind)) throw new Error('no such instrument: ' + kind);
    const id = song.nextId, uses = Array.from({ length: COLOURS }, (_, c) => song.tracks.filter((track) => track.colour === c).length);
    const track = newTrack(id, kind, freeName(KINDS[kind], song.tracks.map((t) => t.name)), uses.indexOf(Math.min(...uses)));
    return { song: { ...song, nextId: id + 1, tracks: [...song.tracks, track] }, id };
  }

  const without = (part, id) => {
    const { [id]: gone, ...rest } = part;
    return gone === undefined ? part : rest;
  };

  // Takes a track away, with its notes in every pattern. The last one stays.
  function removeTrack(song, id) {
    if (song.tracks.length < 2) return song;
    return {
      ...song,
      tracks: song.tracks.filter((track) => track.id !== id),
      patterns: song.patterns.map((p) => ({ ...p, notes: without(p.notes, id), hits: without(p.hits, id), automation: without(p.automation, id) })),
    };
  }

  // Moves one thing in a list to another place.
  function moved(list, from, to) {
    const out = list.slice();
    out.splice(Math.max(0, Math.min(out.length - 1, to)), 0, ...out.splice(from, 1));
    return out;
  }

  const moveTrack = (song, id, to) => ({ ...song, tracks: moved(song.tracks, song.tracks.findIndex((track) => track.id === id), to) });

  // A new pattern, or a copy of `like`, right after it in the list. Gives { song, id }.
  function addPattern(song, like = null, copy = false) {
    if (song.patterns.length >= MOST_PATTERNS) throw new Error('A song can have ' + MOST_PATTERNS + ' patterns.');
    const id = song.nextId, from = patternOf(song, like), at = from ? song.patterns.indexOf(from) + 1 : song.patterns.length;
    const name = freeName(copy && from ? from.name : 'Pattern', song.patterns.map((p) => p.name));
    const pattern = copy && from ? { ...from, id, name } : newPattern(id, name, from ? from.bars : 4);
    return { song: { ...song, nextId: id + 1, patterns: [...song.patterns.slice(0, at), pattern, ...song.patterns.slice(at)] }, id };
  }

  // Takes a pattern away, also from the song's order. The last one stays.
  function removePattern(song, id) {
    if (song.patterns.length < 2) return song;
    return { ...song, patterns: song.patterns.filter((p) => p.id !== id), order: song.order.filter((one) => one !== id) };
  }

  function setOrder(song, order) {
    if (order.length > MOST.order) throw new Error('A song can be ' + MOST.order + ' patterns long.');
    return { ...song, order };
  }

  // The notes (or hits) of a track in a pattern, and a song with other ones there.
  // What has changed from one song (or null) to another: its sound, what is played (its notes and order), and
  // its shape, by which a place in it is told: the patterns in its order, and how long they are. They
  // share what did not change, so this is quick.
  const SOUND = ['tracks', 'returns', 'master', 'tempo', 'beatsPerBar', 'seed'];
  const PLAYED = ['patterns', 'order', 'tracks', 'beatsPerBar', 'swing'];
  const shapeOf = (song) => JSON.stringify([song.order, song.patterns.map((p) => [p.id, patternTicks(song, p)])]);
  function changes(from, to) {
    if (!from) return { sound: true, played: true, shape: true };
    const any = (names) => names.some((name) => from[name] !== to[name]);
    const played = any(PLAYED);
    return { sound: any(SOUND), played, shape: played && shapeOf(from) !== shapeOf(to) };
  }

  // The names of the tracks that are not heard, because of mute and solo.
  function silent(song) {
    const solo = song.tracks.some((track) => track.mix.solo);
    return song.tracks.filter(({ mix }) => mix.mute || (solo && !mix.solo)).map((track) => track.name);
  }

  const partName = (song, track) => (trackOf(song, track).kind === 'drums' ? 'hits' : 'notes');
  const notesOf = (song, pattern, track) => patternOf(song, pattern)[partName(song, track)][track] || [];
  function setNotes(song, pattern, track, notes) {
    if (notes.length > MOST_NOTES) throw new Error('A track can have ' + MOST_NOTES + ' notes in a pattern.');
    const part = partName(song, track);
    return changePattern(song, pattern, (p) => ({ [part]: notes.length ? { ...p[part], [track]: notes } : without(p[part], track) }));
  }

  const api = {
    FORMAT, VERSION, ENGINE, COLOURS, KINDS, LONGEST, LONGEST_NAME, freeName, blank, read,
    patternTicks, trackOf, patternOf, changeTrack, changePattern, addTrack, removeTrack, moveTrack, moved, addPattern, removePattern, setOrder, notesOf, setNotes, changes, silent, text,
  };
  root.WaveSong = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

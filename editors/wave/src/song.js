// A song as rules: what a new one is, what audio/song.json holds and how it is read back, and every change
// to its tracks, patterns and order. A song is never changed in place: each change gives a new one, and
// what did not change is the same object, so that undo can keep many of them. What its notes can do is in
// notes.js, and how its sound is checked in engine/song.js. No browser APIs.
//
// `hidden` are the tracks that others were made from (packing.js). Each has `in`, the id of the track it is in (which may
// be hidden itself), and `from`, the id of the one it is a copy of, or 0. Their notes and automation are in the patterns,
// as those of the others. Nothing else shows or plays them, but they count where there can only be so many.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { soundOf, number, own, listOf, MOST, TOO_MANY, RANGES } = need('EngineSong', './engine/song.js');
  const { layersOf, withLayers, takesIn } = need('EngineSampler', './engine/sampler.js');
  const { PPQ, readOf } = need('EngineScore', './engine/score.js');
  const { STARTER } = need('WaveKit', './kit.js');
  const WaveScale = need('WaveScale', './scale.js');
  const { counted, check, readAutomation, renamed, pruned } = need('WaveAutomation', './automation.js');

  // Of the file. 2 has what tracks were made from, which an older Wave would lose; 3 a place the song goes round from (`loopFrom`), which it
  // would play without; 4 a sampler with layers of strength (engine/sampler.js), of which it would play none; 5 a drum with them
  // (engine/drums.js), which it would play as silent.
  const FORMAT = 'kajiba-song', VERSION = 6;
  const ENGINE = 1; // the engine the song was made with: a change that can be heard gets a new number
  const RATE = 44100;
  const COLOURS = 8; // --track-0 and on (styles.css)
  const MOST_PATTERNS = 200, MOST_NOTES = 5000; // notes of one track in one pattern
  const MOST_HIDDEN = 64;
  const MOST_IN_ALL = 200000; // notes in a song, so that its file is never too large to open
  const ROOM = 1e6; // when there are no more ids than this left, a song that is opened gets new ones
  const LONGEST = RANGES.song.bars[1] * RANGES.song.beatsPerBar[1] * PPQ; // ticks, of a pattern or a note
  const LONGEST_NAME = 80;
  const KINDS = { synth: 'Synth', sampler: 'Sampler', drums: 'Drum kit' };
  const FIRST_NAMES = { ...KINDS, drums: 'Drums' };

  // A track's name where its kind is said too, as in Sound's drop-down: Bass (Synth), but Sampler 2 and Drums, which say it
  // already (UX review 2026-12-06, L9: "Sampler (Sampler)").
  function nameWithKind({ name, kind }) {
    const base = name.replace(/ \d+$/, '').toLowerCase();
    return [KINDS[kind], FIRST_NAMES[kind]].some((word) => word.toLowerCase() === base) ? name : name + ' (' + KINDS[kind] + ')';
  }

  // A name the others do not have: Verse, Verse 2, Verse 3.
  function freeName(name, names) {
    const base = name.replace(/ \d+$/, ''), taken = new Set(names);
    let out = name;
    for (let n = 2; taken.has(out); n++) out = base + ' ' + n;
    return out;
  }

  // ---- a new song

  const newStrip = (effects = []) => ({ effects, mix: { volume: 0, pan: 0, mute: false } });

  // A kit's pads have the ids after the track's.
  function newTrack(id, kind, name, colour) {
    const pads = kind === 'drums' ? STARTER.map((pad, i) => ({ id: id + 1 + i, ...pad })) : [];
    const track = soundOf({ tracks: [{ id, kind, mix: { volume: -6 }, instrument: { drums: { pads } } }] }).tracks[0];
    return { id, name, colour, kind, visible: true, preset: '', shape: '', ...withWords(track, { instrument: { drums: { pads } } }) };
  }

  const newPattern = (id, name, bars) => ({ id, name, bars, notes: {}, hits: {}, automation: {} });

  // One synth and one empty pattern of four bars, with a reverb and a delay in the returns. `seed` decides
  // all of the song's chance.
  function blank(seed) {
    return {
      format: FORMAT, version: VERSION, engine: ENGINE, ppq: PPQ, sampleRate: RATE,
      seed, nextId: 5, tempo: 120, beatsPerBar: 4, swing: 0, key: 0, scale: WaveScale.CHROMATIC,
      tracks: [newTrack(1, 'synth', 'Synth', 0)],
      hidden: [],
      patterns: [newPattern(2, 'Pattern', 4)],
      order: [2],
      loopFrom: null,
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

  // A track as the engine checked it, with what is only for people, from `given`: each pad's name, and
  // whether a place in a recorded sound has been moved and should be looked at (points.js), in each of a pad's layers.
  function withWords(track, given) {
    const { instrument } = track, from = own(given, 'instrument');
    const moved = (data) => ({ moved: own(data, 'moved') === true });
    // A part's other takes have their own marks, kept only where they are (parts.js, movedTakes).
    const takesMarked = (part, data) => {
      if (!part.takes) return part;
      const given = listOf(own(data, 'takes'));
      return { ...part, takes: part.takes.map((take, i) => (own(given[i], 'moved') === true ? { ...take, moved: true } : take)) };
    };
    if (track.kind === 'drums') {
      const list = listOf(own(own(from, 'drums'), 'pads'));
      const pads = instrument.drums.pads.map((pad, i) => {
        const data = list[i], layers = own(data, 'layers'), places = Array.isArray(layers) && layers.length ? layers : [data];
        return withPadLayers({ ...pad, name: text(own(data, 'name'), 'Drum ' + (i + 1)) }, padLayersOf(pad).map((layer, at) => ({ ...layer, clip: takesMarked(layer.clip, own(places[at], 'clip')), ...moved(places[at]) })));
      });
      return { ...track, instrument: { ...instrument, drums: { ...instrument.drums, pads } } };
    }
    if (track.kind === 'sampler') {
      // Each zone in its layer, as the engine read them (engine/song.js).
      const data = own(from, 'sampler'), given = own(data, 'layers'), lists = (Array.isArray(given) && given.length ? given : [data]).map((one) => listOf(own(one, 'zones')));
      const layers = layersOf(instrument.sampler).map((layer, i) => ({ ...layer, zones: layer.zones.map((zone, at) => ({ ...takesMarked(zone, (lists[i] || [])[at]), ...moved((lists[i] || [])[at]) })) }));
      return { ...track, instrument: { ...instrument, sampler: withLayers(instrument.sampler, layers) } };
    }
    return track;
  }

  // An instrument of a kind from anywhere, checked: with nothing missing, nothing more and nothing out of range. The
  // drums of a kit are numbered from 1. Throws when there is too much in it.
  function readInstrument(kind, given) {
    const pads = kind === 'drums' ? listOf(own(own(given, 'drums'), 'pads')).slice(0, MOST.pads + 1).map((pad, i) => ({ ...(typeof pad === 'object' && !Array.isArray(pad) ? pad : {}), id: i + 1 })) : [];
    const data = kind === 'drums' ? { formant: own(given, 'formant'), lfo: own(given, 'lfo'), drums: { tune: own(own(given, 'drums'), 'tune'), pads } } : given;
    return withWords(soundOf({ tracks: [{ id: 1, kind, instrument: data }] }).tracks[0], { instrument: data }).instrument;
  }

  // A list of effects from anywhere, checked in the same way. They are numbered from 1. Throws when there are too many, or
  // one that there is no such effect as.
  function readEffects(given) {
    const effects = listOf(given).slice(0, MOST.effects + 1).map((effect, i) => ({ id: i + 1, type: own(effect, 'type'), on: own(effect, 'on'), settings: own(effect, 'settings') }));
    if (effects.length > MOST.effects) throw new Error('There can be ' + MOST.effects + ' effects after each other.');
    return soundOf({ tracks: [{ id: 1, kind: 'synth', effects }] }).tracks[0].effects;
  }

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

  const tooMany = () => new Error('A song can have ' + MOST_IN_ALL.toLocaleString('en') + ' notes.');

  function readPattern(data, ids, tracks, count) {
    const id = own(data, 'id');
    if (!Number.isInteger(id) || id < 1 || id > MOST.id || ids.has(id)) throw new Error('The song numbers its patterns wrongly.');
    ids.add(id);
    const out = newPattern(id, text(own(data, 'name'), 'Pattern'), whole(own(data, 'bars'), 4, RANGES.song.bars));
    for (const track of tracks) {
      const pads = track.kind === 'drums' ? new Set(padsOf(track).map((pad) => pad.id)) : null;
      const from = own(data, pads ? 'hits' : 'notes'), notes = listOf(own(from, track.id));
      if (notes.length > MOST_NOTES) throw new Error('The song has more than ' + MOST_NOTES + ' notes in one pattern.');
      count.notes += notes.length;
      if (count.notes > MOST_IN_ALL) throw tooMany();
      const read = notes.map((note) => readNote(note, pads)).filter(Boolean);
      if (read.length) out[pads ? 'hits' : 'notes'][track.id] = read;
    }
    out.automation = readAutomation(own(data, 'automation'), tracks, LONGEST, count);
    return out;
  }

  const isId = (id) => Number.isInteger(id) && id >= 1 && id <= MOST.id;
  const PRINT = /^[0-9a-f]{16}$/; // of what something was made from (packing.js)

  // What a track that was made from others knows about that, or nothing: { of ('notes' or 'tracks'), lift (dB of its volume
  // that make up for how loud its sounds are kept), made: [{ pattern, sound, start, key (where its note was put), print (of
  // what the sound was made from), content (of the sound as it was made) }] }.
  function readPacked(data) {
    // (With none that is known, the originals are still there.)
    const made = listOf(own(data, 'made')).slice(0, MOST_PATTERNS).filter((one) => isId(own(one, 'pattern')) && isId(own(one, 'sound')) && ['print', 'content'].every((name) => typeof own(one, name) === 'string' && PRINT.test(one[name])))
      .filter((one, i, list) => list.findIndex(({ pattern }) => pattern === one.pattern) === i); // one for each
    const of = own(data, 'of');
    if (of !== 'notes' && of !== 'tracks') return {};
    return {
      packed: {
        of, lift: number(own(data, 'lift'), 0, [0, RANGES.mix.volume[1]]),
        made: made.map((one) => ({ pattern: one.pattern, sound: one.sound, start: whole(own(one, 'start'), 0, [0, LONGEST - 1]), key: whole(own(one, 'key'), 60, RANGES.note.key), print: one.print, content: one.content })),
      },
    };
  }

  // The hidden tracks that are in one that there is, by way of others or not, and the rest with nothing about those that
  // are not. (So there are none that are only in each other.) What is in the same one is never numbered the same (a copy is
  // rendered with the id of what it is of), and no copy is of what it is in, or of what waits for it (unpack() in packing.js).
  // `lost` are the rest.
  function settled(tracks, hidden) {
    const inside = new Set();
    const holders = new Set(tracks.filter(({ packed }) => packed).map(({ id }) => id));
    for (let found = true; found;) {
      found = false;
      for (const one of hidden) {
        if (inside.has(one) || !holders.has(one.in)) continue;
        inside.add(one);
        if (one.packed) holders.add(one.id);
        found = true;
      }
    }
    const kept = hidden.filter((one) => inside.has(one)), full = new Set(kept.map((one) => one.in));
    const tidy = ({ packed, ...track }) => (packed && full.has(track.id) ? { ...track, packed } : track);
    for (const id of full) if (kept.filter((one) => one.in === id).length > MOST.tracks) throw new Error('The song has a track that was made from more than ' + MOST.tracks + ' others.');
    const byId = new Map([...tracks, ...kept].map((track) => [track.id, track])), waits = new Map(); // a track to those that its notes are from
    const leads = (from, to, seen = new Set()) => from === to || (!seen.has(from) && !!seen.add(from) && (waits.get(from) || []).some((next) => leads(next, to, seen)));
    function isFree(one) {
      const holders = [];
      for (let at = byId.get(one.in); at; at = byId.get(at.in)) holders.push(at.id);
      const top = holders[holders.length - 1];
      if (holders.includes(one.from) || leads(one.from, top)) return false;
      waits.set(top, [...(waits.get(top) || []), one.from]);
      return true;
    }
    const copies = new Set(kept.filter((one) => one.from && isFree(one)));
    const isTwice = (list) => new Set(list.map((one) => (copies.has(one) && one.from) || one.id)).size < list.length;
    const same = new Set([...full].filter((id) => isTwice(kept.filter((one) => one.in === id))));
    return { tracks: tracks.map(tidy), hidden: kept.map((one) => (copies.has(one) && !same.has(one.in) ? tidy(one) : { ...tidy(one), from: 0 })), lost: hidden.filter((one) => !inside.has(one)) };
  }

  // What is saved. A song that has nothing of what is new in a version can be opened by the one before.
  const isLayered = (track) => track.kind === 'sampler' && !!track.instrument.sampler.layers;
  const hasLayeredDrums = (track) => padsOf(track).some((pad) => !!pad.layers);
  // Whether a zone or a drum's clip has takes (engine/sampler.js).
  const hasTakes = (track) => (track.kind === 'sampler'
    ? (track.instrument.sampler.layers || [{ zones: track.instrument.sampler.zones }]).some(({ zones }) => zones.some((zone) => !!zone.takes))
    : padsOf(track).some((pad) => padLayersOf(pad).some(({ clip }) => !!clip.takes)));
  const fileOf = (song) => {
    const all = everyTrack(song);
    return { ...song, version: all.some(hasTakes) ? 6 : all.some(hasLayeredDrums) ? 5 : all.some(isLayered) ? 4 : song.loopFrom !== null ? 3 : song.hidden.length ? 2 : 1 };
  };

  // Whether a song that was read back from its file still has all of what its tracks were made from. (All of it may have new ids.)
  function keeps(song, back) {
    const points = (one) => one.patterns.reduce((sum, { automation }) => Object.values(automation).reduce((all, curves) => Object.values(curves).reduce((more, list) => more + list.length, all), sum), 0);
    const many = (one) => [notesInAll(one), points(one), ...everyTrack(one).map(({ packed }) => (packed ? packed.made.length : -1))];
    return song.hidden.length === back.hidden.length && JSON.stringify(many(song)) === JSON.stringify(many(back));
  }

  // What song.json holds, read back and checked: a whole new song, with nothing it should not have. Throws
  // a sentence when it is not a song, is from a newer Wave (so that it is never saved over), or has too
  // much of something.
  function read(data) {
    if (own(data, 'format') !== FORMAT) throw new Error('song.json is not a Wave song.');
    const known = (value, newest) => Number.isInteger(value) && value >= 1 && value <= newest;
    if (!known(own(data, 'version'), VERSION) || !known(own(data, 'engine'), ENGINE)) throw new Error('song.json was saved by a newer version of Wave.');
    const shown = listOf(own(data, 'tracks')), given = [...shown, ...listOf(own(data, 'hidden'))];
    if (shown.length > MOST.tracks) throw new Error('The song has more than ' + MOST.tracks + ' tracks.');
    if (given.length - shown.length > MOST_HIDDEN) throw new Error('The song has more than ' + MOST_HIDDEN + ' tracks that others were made from.');
    const sound = soundOf({ ...data, tracks: given }, MOST.tracks + MOST_HIDDEN);
    const all = sound.tracks.map((track, i) => ({
      ...withWords(track, given[i]),
      name: text(own(given[i], 'name'), KINDS[track.kind]),
      colour: whole(own(given[i], 'colour'), i % COLOURS, [0, COLOURS - 1]),
      visible: own(given[i], 'visible') !== false,
      preset: text(own(given[i], 'preset'), ''), // which one its instrument was last loaded from or saved as (presets.js)
      // A sampler's shape on top of that one; an older Wave leaves it out, and no sound is lost. Which shapes there are is presets.js's.
      shape: track.kind === 'sampler' ? text(own(given[i], 'shape'), '') : '',
      ...(track.kind === 'sampler' ? readPacked(own(given[i], 'packed')) : {}),
      ...(i < shown.length ? {} : { in: own(given[i], 'in'), from: isId(own(given[i], 'from')) ? given[i].from : 0 }),
    }));
    if (!shown.length) throw new Error('The song has no tracks.');
    // What has lost the track it was in is a track again, so that nothing of it is. It is muted, and so the song sounds as it did.
    let whole1 = all.slice(0, shown.length), rest = all.slice(shown.length), found = settled(whole1, rest);
    while (found.lost.length) {
      const [first] = found.lost, one = Object.fromEntries(Object.entries(first).filter(([key]) => key !== 'in' && key !== 'from'));
      whole1 = [...whole1, { ...one, visible: true, mix: { ...one.mix, mute: true, solo: false } }];
      if (whole1.length > MOST.tracks) throw new Error('Something that its tracks were made from has lost its track, and there is no room for it.');
      rest = rest.filter(({ id }) => id !== one.id);
      found = settled(whole1, rest);
    }
    const { tracks, hidden } = found, both = [...tracks, ...hidden];
    const patterns = listOf(own(data, 'patterns')), count = { notes: 0, points: 0, curves: new Set() };
    if (!patterns.length) throw new Error('The song has no patterns.');
    if (patterns.length > MOST_PATTERNS) throw new Error('The song has more than ' + MOST_PATTERNS + ' patterns.');
    const ids = new Set(both.map((track) => track.id));
    const out = {
      format: FORMAT, version: VERSION, engine: ENGINE, ppq: PPQ, sampleRate: RATE,
      seed: sound.seed, nextId: 1, tempo: sound.tempo,
      beatsPerBar: whole(own(data, 'beatsPerBar'), 4, RANGES.song.beatsPerBar),
      swing: number(own(data, 'swing'), 0, RANGES.song.swing),
      // Only seen (scale.js). An older Wave leaves them out, so they raise no version: it would not open the song at all then.
      key: WaveScale.readKey(own(data, 'key')), scale: WaveScale.readScale(own(data, 'scale')),
      tracks, hidden,
      patterns: patterns.map((pattern) => readPattern(pattern, ids, both, count)),
      order: [], loopFrom: null,
      returns: sound.returns, master: sound.master,
    };
    const order = listOf(own(data, 'order'));
    if (order.length > MOST.order) throw new Error('The song is too long: more than ' + MOST.order + ' patterns.');
    const places = order.map((_, place) => place).filter((place) => out.patterns.some((pattern) => pattern.id === order[place]));
    out.order = places.map((place) => order[place]);
    out.loopFrom = loopPlace(own(data, 'loopFrom'), places);
    // An id that has been used is never used again, also when what had it is gone.
    const strips = [...both, out.returns.reverb, out.returns.delay, out.master];
    const used = [...both, ...both.flatMap(padsOf), ...out.patterns, ...strips.flatMap((strip) => strip.effects)].map((thing) => thing.id);
    out.nextId = used.reduce((next, id) => Math.max(next, id + 1), whole(own(data, 'nextId'), 1, [1, MOST.id]));
    // Where the ids are nearly used up, everything gets a new one, or what is added could not be saved.
    const song = out.nextId > MOST.id - ROOM ? renumbered(out) : out;
    // A kit always has a pad, as a song always has a track. The pads it is given are counted as the engine counted the others, so that
    // a song that is opened can be played and saved (security review 2026-12-07-5, note 1).
    const empty = everyTrack(song).filter((track) => track.kind === 'drums' && !padsOf(track).length).length;
    roomForPads(song, empty);
    for (const list of ['tracks', 'hidden']) song[list] = song[list].map((track) => (track.kind === 'drums' && !padsOf(track).length ? withPads(track, [newPad(song.nextId++, 'Drum 1')]) : track));
    return song;
  }

  // The same song with ids from 1 and on.
  function renumbered(song) {
    let nextId = 1;
    const give = (list) => new Map(list.map(({ id }) => [id, nextId++]));
    const both = everyTrack(song), tracks = give(both), patterns = give(song.patterns);
    const effects = new Map(); // for each strip, the old ids to the new
    const strip = (one) => ({
      ...one,
      effects: one.effects.map((effect) => {
        if (!effects.has(one.id)) effects.set(one.id, new Map());
        effects.get(one.id).set(effect.id, nextId);
        return { ...effect, id: nextId++ };
      }),
    });
    const pads = new Map(both.map((track) => [track.id, give(padsOf(track))]));
    const part = (lists, change = (list) => list) => Object.fromEntries(Object.entries(lists).map(([id, list]) => [tracks.get(Number(id)), change(list, Number(id))]));
    const onPads = (hits, id) => hits.map((hit) => ({ ...hit, pad: pads.get(id).get(hit.pad) }));
    const kit = (track) => (track.kind === 'drums' ? withPads(track, padsOf(track).map((pad) => ({ ...pad, id: pads.get(track.id).get(pad.id) }))) : track);
    const known = ({ packed }) => (packed ? { packed: { ...packed, made: packed.made.map((one) => ({ ...one, pattern: patterns.get(one.pattern) || MOST.id })) } } : {}); // (one that is gone stays gone)
    const track = (one) => ({ ...strip(kit(one)), id: tracks.get(one.id), ...known(one) });
    const out = {
      ...song,
      tracks: song.tracks.map(track),
      hidden: song.hidden.map((one) => ({ ...track(one), in: tracks.get(one.in), from: tracks.get(one.from) || 0 })),
      patterns: song.patterns.map((p) => ({ ...p, id: patterns.get(p.id), notes: part(p.notes), hits: part(p.hits, onPads), automation: part(p.automation, (curves, id) => renamed(curves, pads.get(id), effects.get(id) || new Map())) })),
      order: song.order.map((id) => patterns.get(id)),
      returns: { reverb: strip(song.returns.reverb), delay: strip(song.returns.delay) },
      master: strip(song.master),
    };
    return { ...out, nextId };
  }

  // Whether two songs are the same, when one was made from the other by changes to what is in them, but not to their notes.
  const alike = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const isSame = (a, b) => a === b || (Object.keys(b).every((key) => ['tracks', 'returns', 'master'].includes(key) || a[key] === b[key]) && alike(a.returns, b.returns) && alike(a.master, b.master)
    && a.tracks.length === b.tracks.length && a.tracks.every((track, i) => alike(track, b.tracks[i])));

  // ---- changes

  const patternTicks = (song, pattern) => pattern.bars * song.beatsPerBar * PPQ;
  const trackOf = (song, id) => song.tracks.find((track) => track.id === id) || null;
  const patternOf = (song, id) => song.patterns.find((pattern) => pattern.id === id) || null;
  const replace = (list, id, change) => list.map((thing) => (thing.id === id ? { ...thing, ...change(thing) } : thing));

  // The hidden tracks that are in one, and all that are in them in turn.
  const within = (song, id) => song.hidden.filter((one) => one.in === id);
  const allWithin = (song, id) => within(song, id).flatMap((one) => [one, ...allWithin(song, one.id)]);
  // All the tracks, the hidden ones too.
  const everyTrack = ({ tracks, hidden }) => (hidden.length ? [...tracks, ...hidden] : tracks);

  function changeTrack(song, id, change) { return { ...song, tracks: replace(song.tracks, id, change) }; }
  function changePattern(song, id, change) { return { ...song, patterns: replace(song.patterns, id, change) }; }

  // The id for something new, or the first of `count`.
  function newId({ nextId }, count = 1) {
    if (nextId + count - 1 > MOST.id) throw new Error('There are no numbers left for tracks and patterns. Save the song and open it again.');
    return nextId;
  }

  const notesIn = (pattern) => [...Object.values(pattern.notes), ...Object.values(pattern.hits)].reduce((sum, list) => sum + list.length, 0);
  const notesInAll = (song) => song.patterns.reduce((sum, pattern) => sum + notesIn(pattern), 0);

  function roomForNotes(song, more) {
    if (more > 0 && notesInAll(song) + more > MOST_IN_ALL) throw tooMany();
  }

  // A new track, last. Gives { song, id }. Its colour is the one fewest tracks have.
  function addTrack(song, kind) {
    if (song.tracks.length >= MOST.tracks) throw new Error('A song can have ' + MOST.tracks + ' tracks.');
    if (!Object.hasOwn(KINDS, kind)) throw new Error('no such instrument: ' + kind);
    if (kind === 'drums') roomForPads(song, STARTER.length);
    const id = newId(song, kind === 'drums' ? 1 + STARTER.length : 1), uses = Array.from({ length: COLOURS }, (_, c) => song.tracks.filter((track) => track.colour === c).length);
    const track = newTrack(id, kind, freeName(FIRST_NAMES[kind], song.tracks.map((t) => t.name)), uses.indexOf(Math.min(...uses)));
    return { song: { ...song, nextId: id + 1 + padsOf(track).length, tracks: [...song.tracks, track] }, id };
  }

  // ---- pads

  const padsOf = (track) => (track.kind === 'drums' ? track.instrument.drums.pads : []);
  const withPads = (track, pads) => ({ ...track, instrument: { ...track.instrument, drums: { ...track.instrument.drums, pads } } });
  const newPad = (id, name) => padsOf(withWords(soundOf({ tracks: [{ id: 1, kind: 'drums', instrument: { drums: { pads: [{ id }] } } }] }).tracks[0], { instrument: { drums: { pads: [{ name }] } } }))[0];
  const changePads = (song, id, change) => changeTrack(song, id, (track) => withPads(track, change(padsOf(track))));
  const changePad = (song, id, pad, change) => changePads(song, id, (pads) => replace(pads, pad, change));
  const movePad = (song, id, pad, to) => changePads(song, id, (pads) => moved(pads, pads.findIndex((one) => one.id === pad), to));

  // A pad's layers of strength (engine/drums.js), each with its recorded sound and whether an edit moved its lines: [{ to, clip, moved }].
  // A pad with one has them on itself, as a pad had before there were layers, so that an older Wave opens it.
  function padLayersOf(pad) {
    return pad.layers || [{ to: 1, clip: pad.clip, moved: pad.moved === true }];
  }
  // The pad with these layers. They are its last keys, whichever way it came, as a sampler's are (engine/sampler.js): a preset and
  // a song are compared as text (presets.js isAs, alike below).
  function withPadLayers(pad, layers) {
    const { clip, moved, layers: had, ...rest } = pad;
    if (layers.length === 1) return { ...rest, clip: layers[0].clip, moved: layers[0].moved === true };
    return { ...rest, layers: layers.map(({ to, clip: one, moved: also }) => ({ to, clip: one, moved: also === true })) };
  }
  // How many recorded sounds pads have, one in each layer and one for each take there (engine/sampler.js), also those whose source
  // is the synth (as the engine counts them).
  const clipsOf = (pads) => pads.reduce((sum, pad) => padLayersOf(pad).reduce((all, { clip }) => all + takesIn(clip), sum), 0);

  // There is room in the song for `more` pads, which have `clips` recorded sounds (engine/song.js).
  function roomForPads(song, more, clips = more) {
    const all = everyTrack(song);
    if (all.reduce((sum, track) => sum + padsOf(track).length, more) > MOST.allPads) throw new Error(TOO_MANY.pads);
    if (all.reduce((sum, track) => sum + clipsOf(padsOf(track)), clips) > MOST.allZones) throw new Error(TOO_MANY.clips);
  }
  // And in a kit for `clips` more.
  function roomInKit(song, id, clips) {
    if (clipsOf(padsOf(trackOf(song, id))) + clips > MOST.zones) throw new Error('A drum kit can have ' + MOST.zones + ' sounds.');
  }

  // A new pad, or a copy of `like`, right after it in the kit (or last). Gives { song, id }.
  function addPad(song, id, like = null, copy = false) {
    const pads = padsOf(trackOf(song, id)), from = pads.find((one) => one.id === like), clips = copy && from ? clipsOf([from]) : 1;
    if (pads.length >= MOST.pads) throw new Error('A drum kit can have ' + MOST.pads + ' drums.');
    roomForPads(song, 1, clips);
    roomInKit(song, id, clips);
    const made = newId(song), at = from ? pads.indexOf(from) + 1 : pads.length;
    const pad = copy && from ? { ...from, id: made } : newPad(made, 'Drum');
    pad.name = freeName(pad.name, pads.map((one) => one.name));
    return { song: { ...changePads(song, id, () => [...pads.slice(0, at), pad, ...pads.slice(at)]), nextId: made + 1 }, id: made };
  }

  // Takes a pad away, with its hits in every pattern. The last one stays.
  function removePad(song, id, pad) {
    if (padsOf(trackOf(song, id)).length < 2) return song;
    const patterns = song.patterns.map((p) => {
      const hits = p.hits[id] || [], left = hits.filter((hit) => hit.pad !== pad);
      if (left.length === hits.length) return p;
      return { ...p, hits: left.length ? { ...p.hits, [id]: left } : without(p.hits, id) };
    });
    return pruned({ ...changePads(song, id, (pads) => pads.filter((one) => one.id !== pad)), patterns }, id);
  }

  const without = (part, id) => {
    const { [id]: gone, ...rest } = part;
    return gone === undefined ? part : rest;
  };

  // Takes a track away, with its notes in every pattern and what it was made from. The last one stays.
  function removeTrack(song, id) {
    if (song.tracks.length < 2) return song;
    const gone = allWithin(song, id);
    return {
      ...song,
      tracks: song.tracks.filter((track) => track.id !== id),
      hidden: gone.length ? song.hidden.filter((track) => !gone.includes(track)) : song.hidden,
      patterns: song.patterns.map((p) => withoutTracks(p, [id, ...gone.map((track) => track.id)])),
    };
  }
  const withoutTracks = (p, ids) => ids.reduce((q, id) => ({ ...q, notes: without(q.notes, id), hits: without(q.hits, id), automation: without(q.automation, id) }), p);

  // Moves one thing in a list to another place. A place that is not in it (an id that has gone: findIndex gives -1) moves
  // nothing, where splice would take the last one (code review 2026-12-06).
  function moved(list, from, to) {
    if (!(from >= 0 && from < list.length)) return list;
    const out = list.slice();
    out.splice(Math.max(0, Math.min(out.length - 1, to)), 0, ...out.splice(from, 1));
    return out;
  }

  const moveTrack = (song, id, to) => ({ ...song, tracks: moved(song.tracks, song.tracks.findIndex((track) => track.id === id), to) });
  // Only the list changes: the song is its order, which has the patterns' ids.
  const movePattern = (song, id, to) => ({ ...song, patterns: moved(song.patterns, song.patterns.findIndex((p) => p.id === id), to) });

  // A new pattern, or a copy of `like`, right after it in the list. Gives { song, id }.
  function addPattern(song, like = null, copy = false) {
    if (song.patterns.length >= MOST_PATTERNS) throw new Error('A song can have ' + MOST_PATTERNS + ' patterns.');
    if (copy) roomForNotes(song, notesIn(patternOf(song, like)));
    if (copy) check(counted([...song.patterns, patternOf(song, like)]));
    const id = newId(song), from = patternOf(song, like), at = from ? song.patterns.indexOf(from) + 1 : song.patterns.length;
    const name = freeName(copy && from ? from.name : 'Pattern', song.patterns.map((p) => p.name));
    const pattern = copy && from ? { ...from, id, name } : newPattern(id, name, from ? from.bars : 4), patterns = [...song.patterns.slice(0, at), pattern, ...song.patterns.slice(at)];
    // What a track was made from is in the copy too, and became the same sound. (Those of patterns that are gone go, or
    // there could be any number of them.)
    const copied = (track) => {
      const mine = track.packed && copy && from ? track.packed.made.find((one) => one.pattern === from.id) : null;
      return mine ? { ...track, packed: { ...track.packed, made: [...track.packed.made.filter((one) => patterns.some((each) => each.id === one.pattern)), { ...mine, pattern: id }] } } : track;
    };
    const each = (list) => (list.some((track) => copied(track) !== track) ? list.map(copied) : list);
    return { song: { ...song, nextId: id + 1, tracks: each(song.tracks), hidden: each(song.hidden), patterns }, id };
  }

  // Takes a pattern away, also from the song's order. The last one stays.
  function removePattern(song, id) {
    if (song.patterns.length < 2) return song;
    const places = song.order.map((_, place) => place).filter((place) => song.order[place] !== id);
    return { ...song, patterns: song.patterns.filter((p) => p.id !== id), order: places.map((place) => song.order[place]), loopFrom: loopPlace(song.loopFrom, places) };
  }

  // Where the place the song goes round from (`loopFrom`, or null; docs/wave-loop.md) is in an order made from `places`, each the
  // place it had before (-1: a new one). It goes with its place, and when that goes, so does it.
  function loopPlace(loopFrom, places) {
    const at = Number.isInteger(loopFrom) ? places.indexOf(loopFrom) : -1;
    return at < 0 ? null : at;
  }

  // The song with another order. `places` says where each place in it was before (-1: it is new), and the place it goes round from
  // goes with it. Without them it is a new order, which goes round from nowhere.
  function setOrder(song, order, places = []) {
    if (order.length > MOST.order) throw new Error('A song can be ' + MOST.order + ' patterns long.');
    return { ...song, order, loopFrom: loopPlace(song.loopFrom, places) };
  }

  // The song going round from a place in its order, or from nowhere (null).
  function setLoopFrom(song, place) {
    if (place !== null && !(Number.isInteger(place) && place >= 0 && place < song.order.length)) throw new Error('There is no place ' + place + ' in the song.');
    return { ...song, loopFrom: place };
  }

  // What a change that took away the place the song went round from says, or '' (UX review 2026-12-07: Remove from song and
  // Delete pattern took it away without a word).
  const loopTaken = (before, after) => (before.loopFrom !== null && after.loopFrom === null ? 'The song plays straight through again' : '');

  // What has changed from one song (or null) to another: its sound, what is played (its notes and order), and
  // its shape, by which a place in it is told: the patterns in its order, how long they are, and where it goes round from. They
  // share what did not change, so this is quick.
  // The tracks are played only as the score reads them (EngineScore.readOf), so a knob turned in one is not.
  const SOUND = ['tracks', 'returns', 'master', 'tempo', 'beatsPerBar', 'seed'];
  const PLAYED = ['patterns', 'order', 'loopFrom', 'beatsPerBar', 'swing'];
  const shapeOf = (song) => JSON.stringify([song.order, song.loopFrom, song.patterns.map((p) => [p.id, patternTicks(song, p)])]);
  const readOtherwise = (from, to) => from !== to && (from.length !== to.length || from.some((track, i) => readOf(track) !== readOf(to[i])));
  function changes(from, to) {
    if (!from) return { sound: true, played: true, shape: true };
    const any = (names) => names.some((name) => from[name] !== to[name]);
    const played = any(PLAYED) || readOtherwise(from.tracks, to.tracks);
    return { sound: any(SOUND), played, shape: played && shapeOf(from) !== shapeOf(to) };
  }

  // Where something in a list is when it is dropped before or after another one: its place once it is taken
  // out from `from`.
  function droppedAt(from, target, after) {
    const to = target + (after ? 1 : 0);
    return from < to ? to - 1 : to;
  }

  // At most three names, and how many more there are.
  function fewNames(names) {
    const more = names.length - 3;
    return names.slice(0, 3).join(', ') + (more > 0 ? ' and ' + more + ' more' : '');
  }

  // The names of the tracks that are not heard, because of mute and solo.
  function silent(song) {
    const solo = song.tracks.some((track) => track.mix.solo);
    return song.tracks.filter(({ mix }) => mix.mute || (solo && !mix.solo)).map((track) => track.name);
  }

  const isDrums = (song, track) => trackOf(song, track).kind === 'drums';

  // Everything that can be done with notes can be done with hits, so they are shown and changed as notes: the
  // key is the pad's place in its kit. In the song a hit has its pad's id, so that the pads can be moved.
  // (Remembered for each list of hits, so that nothing is made anew until something changes.)
  const asNotes = new WeakMap(); // a list of hits to { order (of the pads), notes }
  const orderOf = (track) => padsOf(track).map((pad) => pad.id).join();
  function notesOfHits(track, hits) {
    const order = orderOf(track), known = asNotes.get(hits);
    if (known && known.order === order) return known.notes;
    const places = new Map(padsOf(track).map((pad, i) => [pad.id, i]));
    const notes = hits.map(({ pad, ...hit }) => ({ ...hit, key: places.get(pad) }));
    asNotes.set(hits, { order, notes });
    return notes;
  }
  function hitsOfNotes(track, notes) {
    const pads = padsOf(track), hits = notes.map(({ key, ...note }) => ({ ...note, pad: pads[key].id }));
    asNotes.set(hits, { order: orderOf(track), notes });
    return hits;
  }

  // The notes of a track in a pattern, and a song with other ones there.
  function notesOf(song, pattern, track) {
    const { notes, hits } = patternOf(song, pattern);
    if (!isDrums(song, track)) return notes[track] || [];
    return hits[track] ? notesOfHits(trackOf(song, track), hits[track]) : [];
  }

  function setNotes(song, pattern, track, notes) {
    if (notes.length > MOST_NOTES) throw new Error('A track can have ' + MOST_NOTES + ' notes in a pattern.');
    const part = isDrums(song, track) ? 'hits' : 'notes', more = notes.length - notesOf(song, pattern, track).length;
    roomForNotes(song, more);
    const list = isDrums(song, track) ? hitsOfNotes(trackOf(song, track), notes) : notes;
    return changePattern(song, pattern, (p) => ({ [part]: list.length ? { ...p[part], [track]: list } : without(p[part], track) }));
  }

  const api = {
    FORMAT, VERSION, ENGINE, COLOURS, KINDS, LONGEST, LONGEST_NAME, MOST_HIDDEN, MOST_NOTES, nameWithKind, freeName, blank, read, fileOf, isLayered, hasLayeredDrums, hasTakes, keeps, roomForNotes,
    isSame, within, allWithin, everyTrack, withoutTracks, patternTicks, trackOf, patternOf, changeTrack, changePattern, addTrack, removeTrack, moveTrack, moved, isDrums, padsOf, padLayersOf, withPadLayers, clipsOf, roomForPads, roomInKit, newId, readInstrument, readEffects, newPad, changePads, changePad, addPad, removePad, movePad, addPattern, removePattern, movePattern, setOrder, setLoopFrom, loopTaken, notesOf, setNotes, changes, droppedAt, fewNames, silent, text,
  };
  root.WaveSong = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

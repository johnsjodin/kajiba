// Make sample and Merge tracks, as rules. Notes, or whole tracks, become sounds that a new sampler track plays. What they
// were made from is kept as hidden tracks (song.js), with their notes and curves in the patterns, so that it can be taken
// back (unpack), and made again when something it depends on has changed (stale, jobs, filled). The page renders the jobs.
// Nothing is changed in place. No browser APIs.
//
// A pattern's notes become one sound, which starts with the first of them and rings out after the last. The new track
// plays it with one note. Patterns where they are the same share one sound. Each sound has a key of its own, which plays
// it as it is.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const Song = need('WaveSong', './song.js');
  const { soundOf, MOST, RANGES } = need('EngineSong', './engine/song.js');
  const { counted, check } = need('WaveAutomation', './automation.js');
  const { layersOf, zonesOf, zonesFor, withLayers, soundsOf, roomForZones, soundsIn, withEachTake, unmarkTakes, countOf: soundsCounted } = need('WaveParts', './parts.js');
  const { RETURNS, EFFECTS, countOf, TOO_MANY } = need('WaveEffects', './effects.js');
  const { TOGETHER, PLAIN, few, inBoth } = need('WaveRendering', './rendering.js');
  const { ofText } = need('WaveFingerprint', './fingerprint.js');

  const { trackOf, patternOf, patternTicks, padsOf, within, allWithin, everyTrack, withoutTracks, freeName, newId, roomForNotes, MOST_HIDDEN } = Song;
  const FIRST_KEY = 60, KEYS = 128;
  const LOUDNESS = 0.5; // how loud the sampler plays a sound at full strength (engine/sampler.js)
  const FULL = 0.99; // how loud a sound may be kept, so that its file does not cut anything off
  const MISSING = 'none'; // what is told of a sound that is not there

  const anyTrack = (song, id) => everyTrack(song).find((track) => track.id === id) || null;
  const changeAny = (song, id, change) => {
    const each = (list) => (list.some((track) => track.id === id) ? list.map((track) => (track.id === id ? { ...track, ...change(track) } : track)) : list);
    return { ...song, tracks: each(song.tracks), hidden: each(song.hidden) };
  };
  const partOf = ({ kind }) => (kind === 'drums' ? 'hits' : 'notes');
  const listIn = (pattern, track) => pattern[partOf(track)][track.id] || [];
  const withList = (pattern, track, list) => {
    const part = partOf(track), { [track.id]: old, ...rest } = pattern[part];
    return old === list ? pattern : { ...pattern, [part]: list.length ? { ...rest, [track.id]: list } : rest };
  };
  // A track that is no longer made from anything.
  const plain = (track) => Object.fromEntries(Object.entries(track).filter(([key]) => key !== 'packed'));
  // Notes that are put back among others, in the order they are played. (The order in a list means nothing: the engine sorts
  // them, and chance goes by a note's place and key. But what was in order is so again.)
  const inOrder = (notes, more) => (more.length ? [...notes, ...more].sort((a, b) => a.start - b.start || a.key - b.key || a.pad - b.pad || 0) : notes);
  const insert = (list, at, ...more) => [...list.slice(0, at), ...more, ...list.slice(at)];

  // ---------- making one

  function room(song, tracks, zones) {
    if (song.hidden.length + tracks.length > MOST_HIDDEN) throw new Error('a song can keep ' + MOST_HIDDEN + ' tracks that others were made from. Unpack one first.');
    roomForZones(song, zones);
  }

  // An empty sampler track for them, at a place among the tracks. It plays its sounds to their ends, at 0 dB, and is as muted
  // and as solo as it says. Its name ends with `end`, also when there is only room for a part of the rest.
  function addHolder(song, place, name, end, of, { mute, solo }) {
    const made = Song.addTrack(song, 'sampler'), track = trackOf(made.song, made.id), { sampler } = track.instrument;
    const holder = {
      ...track, name: freeName(name.slice(0, Song.LONGEST_NAME - end.length - 4) + end, song.tracks.map((one) => one.name)), // (and a number)
      mix: { ...track.mix, volume: 0, mute, solo },
      instrument: { ...track.instrument, sampler: { ...sampler, whole: true } }, packed: { of, lift: 0, made: [] },
    };
    return { song: { ...made.song, tracks: insert(song.tracks, place, holder) }, id: made.id };
  }

  // The song where some of a track's notes in a pattern (their places in its list, or all when there are none) are what a
  // new track is made from. Gives { song, id (the new track's) }. It has no sounds before filled().
  function sample(song, { pattern, track, chosen = [] }) {
    const source = trackOf(song, track), all = listIn(patternOf(song, pattern), source), which = new Set(chosen);
    const taken = which.size ? all.filter((_, i) => which.has(i)) : all, left = which.size ? all.filter((_, i) => !which.has(i)) : [];
    if (!taken.length) throw new Error('there are no notes to make it from.');
    // When the track was itself made of something, the copy has copies of that too, so that all of it can be made again.
    const inner = allWithin(song, track), all1 = [source, ...inner], sum = (count) => all1.reduce((total, one) => total + count(one), 0);
    room(song, all1, sum((one) => soundsCounted(zonesOf(one))) + 1);
    Song.roomForPads(song, sum((one) => padsOf(one).length), sum((one) => Song.clipsOf(padsOf(one))));
    roomForNotes(song, 1 + song.patterns.reduce((total, one) => total + inner.reduce((more, each) => more + listIn(one, each).length, 0), 0));
    if (countOf(song) + sum((one) => one.effects.length) > MOST.allEffects) throw new Error(TOO_MANY.all);
    const made = addHolder(song, song.tracks.indexOf(source) + 1, source.name, ' sample', 'notes', source.mix), id = newId(made.song, all1.length);
    const ids = new Map(all1.map((one, i) => [one.id, id + i])), copy = { ...source, id, in: made.id, from: track };
    const copies = inner.map((one) => ({ ...one, id: ids.get(one.id), in: ids.get(one.in), from: one.from || one.id }));
    const patterns = made.song.patterns.map((one) => {
      let next = one.id === pattern ? withList(withList(one, source, left), copy, taken) : one;
      inner.forEach((each, i) => { next = withList(next, copies[i], listIn(one, each)); });
      const curves = [...(one.id === pattern ? [source] : []), ...inner].filter((each) => one.automation[each.id]).map((each) => [ids.get(each.id), one.automation[each.id]]);
      return curves.length ? { ...next, automation: { ...next.automation, ...Object.fromEntries(curves) } } : next;
    });
    check(counted(patterns));
    return { song: { ...made.song, nextId: id + all1.length, hidden: [...song.hidden, copy, ...copies], patterns }, id: made.id };
  }

  // The same with whole tracks (their ids), in all the patterns.
  function merge(song, ids) {
    const list = song.tracks.filter((track) => ids.includes(track.id));
    if (!list.length) throw new Error('choose the tracks to merge first.');
    room(song, list, 1);
    roomForNotes(song, song.patterns.filter((one) => list.some((track) => listIn(one, track).length)).length);
    const place = song.tracks.indexOf(list[0]), rest = song.tracks.filter((track) => !list.includes(track));
    const name = list.length > 2 ? list[0].name + ' and ' + (list.length - 1) + ' more' : list.map((track) => track.name).join(' and ');
    const made = addHolder({ ...song, tracks: rest }, place, name, list.length === 1 ? ' merged' : '', 'tracks', { mute: false, solo: list.some((track) => track.mix.solo) });
    return { song: { ...made.song, hidden: [...song.hidden, ...list.map((track) => ({ ...track, in: made.id, from: 0 }))] }, id: made.id };
  }

  // ---------- what is rendered

  // What a track's originals are in a pattern, as something to render: { pattern, song, order, from and to (ticks, of the
  // first note and of the end of the last) }, or null when nothing of it would be played. Chance goes by a track's id, so
  // a copy plays as the one it is of.
  function jobOf(song, id, pattern) {
    const one = patternOf(song, pattern), length = one ? patternTicks(song, one) : 0, list = within(song, id);
    const notes = one ? list.flatMap((track) => listIn(one, track)).filter(({ start }) => start < length) : [];
    if (!notes.length) return null;
    const idOf = (track) => track.from || track.id;
    // (There can be so many that Math.min(...notes) would fail.)
    const first = notes.reduce((least, { start }) => Math.min(least, start), length), last = notes.reduce((most, note) => Math.max(most, note.start + note.length), 0);
    const part = (name) => Object.fromEntries(list.filter((track) => one[name][track.id]).map((track) => [idOf(track), one[name][track.id]]));
    return {
      pattern, order: [pattern], from: first, to: Math.min(length, last),
      song: {
        ...song, hidden: [], order: [pattern], master: PLAIN(song),
        tracks: list.map((track) => ({ ...track, id: idOf(track), mix: { ...track.mix, mute: false, solo: false } })),
        patterns: [{ ...one, notes: part('notes'), hits: part('hits'), automation: part('automation') }],
      },
    };
  }

  // What a job becomes depends on all of this, and on nothing else. `printOf` gives what tells a recorded sound (its id) from
  // others.
  function printOfJob({ song }, printOf) {
    const [one] = song.patterns, length = patternTicks(song, one), { tempo, seed, tracks, returns } = soundOf(song, MOST_HIDDEN); // more than can be rendered, which is told then
    const played = (lists) => Object.entries(lists).map(([id, list]) => [id, list.filter(({ start }) => start < length)]);
    const sendsTo = (name) => tracks.some((track) => track.sends[name] > 0 || padsOf(track).some((pad) => pad.sends[name] > 0) || Object.keys(one.automation[track.id] || {}).some((id) => id.endsWith('sends.' + name)));
    const curves = Object.keys(one.automation).length ? [length, one.automation] : [];
    return ofText(JSON.stringify([
      Song.ENGINE, tempo, seed, song.swing, tracks, Object.keys(RETURNS).filter(sendsTo).map((name) => [name, returns[name]]),
      played(one.notes), played(one.hits), curves, song.tracks.flatMap(soundsOf).map(printOf),
    ]));
  }

  // The same for what a track is made from in a pattern. It is remembered as long as everything it is made of is the same
  // (and as long as that is there).
  const remembered = new WeakMap(); // the first of those it is made from to a Map of a pattern to { deps, print }
  function printNow(song, id, pattern, printOf) {
    const one = patternOf(song, pattern), list = within(song, id);
    if (!one || !list.length) return null;
    if (!remembered.has(list[0])) remembered.set(list[0], new Map());
    const deps = [song.tempo, song.seed, song.swing, song.beatsPerBar, song.returns, one.bars,
      ...list.flatMap((track) => [track, listIn(one, track), one.automation[track.id], ...soundsOf(track).map(printOf)])].map((x) => (Array.isArray(x) && !x.length ? null : x));
    const mine = remembered.get(list[0]), known = mine.get(pattern);
    if (known && known.deps.length === deps.length && deps.every((x, i) => x === known.deps[i])) return known.print;
    const job = jobOf(song, id, pattern), print = job && printOfJob(job, printOf);
    mine.set(pattern, { deps, print });
    return print;
  }

  // Whether what a track was made from would become something else now, or its sound is missing and can be made again. A sound
  // it does not play any more, or whose pattern is gone, does not count.
  function isOwnStale(song, track, printOf) {
    const plays = new Set(soundsOf(track));
    return track.packed.made.some(({ pattern, sound, print }) => {
      const now = plays.has(sound) ? printNow(song, track.id, pattern, printOf) : null;
      return now !== null && (now !== print || printOf(sound) === MISSING);
    });
  }

  // The first track that must be made again for this one to be as it should, with those inside it first, or null.
  function nextStale(song, id, printOf) {
    const track = anyTrack(song, id);
    if (!track || !track.packed) return null;
    for (const one of within(song, id)) {
      const found = nextStale(song, one.id, printOf);
      if (found !== null) return found;
    }
    return isOwnStale(song, track, printOf) ? id : null;
  }

  // What is rendered for a track: [{ ...a job, print, patterns: [{ pattern, from, to }] }], one for all the patterns where its
  // originals are the same.
  function jobs(song, id, printOf) {
    const out = new Map();
    for (const { id: pattern } of song.patterns) {
      const job = jobOf(song, id, pattern);
      if (!job) continue;
      const print = printOfJob(job, printOf), { from, to } = job;
      if (!out.has(print)) out.set(print, { ...job, print, patterns: [] });
      out.get(print).patterns.push({ pattern, from, to });
    }
    if (!out.size) throw new Error('there are no notes to make it from.');
    if (out.size > MOST.zones) throw new Error('that would be ' + out.size + ' sounds, and a sampler can have ' + MOST.zones + '.');
    return [...out.values()];
  }

  // How much louder the sounds are kept than they were rendered, when the highest peak of them is \`peak\`, so that the
  // sampler plays them as they were: { gain, lift }, where \`lift\` (dB) is what its volume must make up for, for loud ones.
  function gainFor(peak) {
    if (!Number.isFinite(peak)) throw new Error('it is too loud to be kept in a file.');
    const gain = Math.min(1 / LOUDNESS, peak > 0 ? FULL / peak : Infinity), lift = Math.max(0, -20 * Math.log10(gain * LOUDNESS)), [, most] = RANGES.mix.volume;
    if (lift > most) throw new Error('it is too loud to be kept in a file. Turn it down by ' + Math.ceil(lift - most) + ' dB first.');
    return { gain, lift };
  }

  // ---------- with its sounds

  // The note in a list that plays a pattern's own sound, as it was given, or null. When there are several, one that has not been
  // changed. When there is none at its place, the only one that plays the sound has been moved from there, if it is otherwise
  // as it was given. (Any other is one's own.)
  function givenIn(list, { start, key }) {
    const all = list.filter((note) => note.key === key), there = all.filter((note) => note.start === start), isPlain = (note) => note.strength === 1 && !note.repeat && !note.slide;
    return there.find(isPlain) || there[0] || (all.length === 1 && isPlain(all[0]) ? all[0] : null);
  }

  // A key for each sound: the one it had, or else the next free one.
  function keysFor(results, old) {
    const taken = new Set(), keys = results.map(({ patterns: [{ pattern }] }) => {
      const before = old.find((one) => one.pattern === pattern);
      if (!before || taken.has(before.key)) return null;
      taken.add(before.key);
      return before.key;
    });
    let next = FIRST_KEY;
    return keys.map((key) => {
      if (key !== null) return key;
      while (taken.has(next)) next = (next + 1) % KEYS;
      taken.add(next);
      return next;
    });
  }

  // The song where a track plays what its jobs became: \`results\` are the jobs with \`sound\` (its id) and \`content\` (what tells
  // it from others). The first time it gets a note for each pattern. After that, its notes and what has been set for its
  // sounds stay, but a place in a sound means nothing in another.
  function filled(song, id, results, lift) {
    const track = anyTrack(song, id), { packed } = track, old = packed.made, keys = keysFor(results, old), isFirst = !old.length;
    const made = results.flatMap(({ patterns, sound, print, content }, i) => patterns.map(({ pattern, from }) => ({ pattern, sound, start: from, key: keys[i], print, content })));
    // Its zones: those that played an old sound play the new one instead.
    const replaced = new Map(); // an old sound to the new
    results.forEach(({ patterns: [{ pattern }], sound }) => {
      const before = old.find((one) => one.pattern === pattern);
      if (before && !replaced.has(before.sound)) replaced.set(before.sound, sound);
    });
    // (Takes too, which have places and loops of their own.)
    const fresh = (one) => (replaced.has(one.sound) ? { ...one, sound: replaced.get(one.sound), start: 0, end: 0, loop: { ...one.loop, on: false, start: 0, end: 0 } } : one);
    const swap = (zone) => (soundsIn(zone).some((sound) => replaced.has(sound)) ? { ...unmarkTakes(withEachTake(zone, fresh)), moved: false } : zone);
    const playing = new Set([...replaced.values()]), added = results.map(({ sound }, i) => ({ sound, root: keys[i] })).filter(({ sound }) => !playing.has(sound));
    roomForZones(song, added.length);
    if (soundsCounted(zonesOf(track)) + added.length > MOST.zones) throw new Error('A sampler can have ' + MOST.zones + ' sounds.');
    // New ones go into the layer its notes play (they are as strong as can be), which is the highest when it has more than one.
    const layers = layersOf(track).map((layer) => ({ ...layer, zones: layer.zones.map(swap) })), top = layers.length - 1, mine = layers[top].zones;
    layers[top] = { ...layers[top], zones: mine.length ? [...zonesFor(added).map((zone) => ({ ...zone, low: zone.root, high: zone.root })), ...mine] : zonesFor(added) };
    const [low, high] = RANGES.mix.volume, volume = Math.max(low, Math.min(high, track.mix.volume - packed.lift + lift));
    if (isFirst) roomForNotes(song, made.length);
    const next = changeAny(song, id, () => ({ ...withLayers(track, layers), mix: { ...track.mix, volume }, packed: { ...packed, lift, made } }));
    const patterns = next.patterns.map((one) => {
      const now = made.find(({ pattern }) => pattern === one.id), before = old.find(({ pattern }) => pattern === one.id);
      if (!now) return one;
      const list = listIn(one, track);
      if (isFirst) {
        const { to } = results.flatMap((result) => result.patterns).find(({ pattern }) => pattern === one.id);
        return withList(one, track, [...list, { start: now.start, length: Math.max(1, to - now.start), key: now.key, strength: 1 }]);
      }
      if (!before || (before.start === now.start && before.key === now.key)) return one;
      const given = givenIn(list, before);
      return withList(one, track, list.map((note) => (note === given ? { ...note, start: note.start === before.start ? now.start : note.start, key: now.key } : note)));
    });
    return { ...next, patterns };
  }

  // ---------- taking it back

  // All of what a track was made from, as a text that is the same for a copy of it.
  function inside(song, { id, packed }) {
    const list = allWithin(song, id), places = new Map([[id, -1], ...list.map((one, i) => [one.id, i])]);
    return JSON.stringify([packed ? packed.of : '', list.map(({ id: own, in: holder, from, ...one }) => [
      places.get(holder), from || own, one, song.patterns.map((pattern) => [listIn(pattern, { ...one, id: own }), pattern.automation[own] || null]),
    ])]);
  }

  // The song where a track's originals are back, as { song, id (of a track to choose), notes (how many of its own the track
  // still has, when it stays), isOther (whether they went back to a track that sounds another way now) }. The notes it was given go away, and the track too when it has no others. Notes that
  // became a sample go back to their own track. When that is gone, or is made from something else now, they get a track of
  // their own. It cannot be done while something else is made of its notes: they would be heard twice.
  function unpack(song, id) {
    const other = song.hidden.find((one) => one.from === id);
    if (other) {
      let holder = other;
      while (holder.in) holder = anyTrack(song, holder.in);
      throw new Error(holder.name + ' is made of its notes. Unpack that first.');
    }
    const track = trackOf(song, id), list = within(song, id), { made, of } = track.packed, place = song.tracks.indexOf(track);
    let patterns = song.patterns.map((one) => {
      const mine = made.find(({ pattern }) => pattern === one.id), given = mine && givenIn(listIn(one, track), mine);
      return given ? withList(one, track, listIn(one, track).filter((note) => note !== given)) : one;
    });
    const notes = patterns.reduce((sum, one) => sum + listIn(one, track).length, 0), stays = notes > 0;
    const home = of === 'notes' && list.length === 1 ? trackOf(song, list[0].from) : null, drums = home ? new Set(padsOf(home).map((pad) => pad.id)) : null;
    const inner = home ? allWithin(song, list[0].id) : [], isSame = home && inside(song, home) === inside(song, list[0]);
    const fits = home && home.id !== id && isSame && home.kind === list[0].kind && patterns.every((one) => listIn(one, list[0]).every((note) => home.kind !== 'drums' || drums.has(note.pad)));
    const soundsAs = (one) => JSON.stringify([one.instrument, one.effects, song.patterns.filter((each) => listIn(each, list[0]).length).map((each) => each.automation[one.id] || null)]);
    const isOther = !!fits && soundsAs(home) !== soundsAs(list[0]);
    let tracks = insert(song.tracks.filter((one) => one !== track), place, ...(stays ? [plain(track)] : []));
    if (fits) {
      patterns = patterns.map((one) => withoutTracks(withList(one, home, inOrder(listIn(one, home), listIn(one, list[0]))), [list[0].id, ...inner.map((each) => each.id)]));
      if (patterns.some((one) => listIn(one, home).length > Song.MOST_NOTES)) throw new Error('A track can have ' + Song.MOST_NOTES + ' notes in a pattern.');
    } else {
      const names = tracks.map((one) => one.name), back = list.map(({ in: holder, from, ...one }) => {
        const name = freeName(one.name, names);
        names.push(name);
        return { ...one, name };
      });
      tracks = insert(tracks, place + (stays ? 1 : 0), ...back);
      if (tracks.length > MOST.tracks) throw new Error('A song can have ' + MOST.tracks + ' tracks, so there is no room for them.');
    }
    if (!stays) patterns = patterns.map((one) => withoutTracks(one, [id]));
    return { song: { ...song, tracks, hidden: song.hidden.filter((one) => !list.includes(one) && !(fits && inner.includes(one))), patterns }, id: fits ? home.id : list[0].id, notes: stays ? notes : 0, isOther };
  }

  // ---------- in words

  // What is said before these tracks are merged, as { short (with room for it), whole, can (whether they can be) }.
  function mergeNote(song, ids) {
    const list = song.tracks.filter((track) => ids.includes(track.id)), solo = song.tracks.some((track) => track.mix.solo);
    if (!list.length) return { ...inBoth([['Choose the tracks to merge', 'Choose the tracks to merge']]), can: false };
    if (!song.patterns.some((one) => list.some((track) => listIn(one, track).length))) return { ...inBoth([['There are no notes to make it from', 'There are no notes to make it from']]), can: false };
    const isSilent = ({ mix }) => mix.mute || (solo && !mix.solo), will = !solo || list.some((track) => track.mix.solo);
    const silent = will ? list.filter(isSilent).map((track) => track.name) : [], other = otherwise(song, ids);
    return {
      ...inBoth([
        ['One sound for each pattern', 'One sound for each pattern'],
        silent.length && ['Silent now, but heard in it: ' + few(silent, 'tracks'), 'Silent now, but heard in it: ' + silent.join(', ')],
        other.length && ['It may sound a little different, because of ' + few(other, 'effects', (name) => name), 'It may sound a little different, because of ' + other.join(', ')],
      ].filter(Boolean)),
      can: true,
    };
  }

  // What a track was made from: "12 notes", "3 tracks".
  function madeFrom(song, { id, packed }) {
    const list = within(song, id), some = (n, what) => n + ' ' + what + (n === 1 ? '' : 's');
    if (packed.of === 'tracks') return some(list.length, 'track');
    return some(song.patterns.reduce((sum, one) => sum + list.reduce((all, track) => all + listIn(one, track).length, 0), 0), list.some(({ kind }) => kind === 'drums') ? 'hit' : 'note');
  }

  // What makes the sound another than it was, since it works on everything at once, in words: those on the returns that these
  // tracks send to, and (when only some of a track's notes are made into a sound) those on the track itself.
  function otherwise(song, ids, isPart = false) {
    const tracks = song.tracks.filter((track) => ids.includes(track.id));
    const on = (effects, name) => effects.filter((one) => one.on && TOGETHER.includes(one.type)).map(({ type }) => EFFECTS[type].name + ' on ' + name);
    const sendsTo = (name) => tracks.some((track) => track.sends[name] > 0 || padsOf(track).some((pad) => pad.sends[name] > 0)
      || song.patterns.some((one) => Object.keys(one.automation[track.id] || {}).some((id) => id.endsWith('sends.' + name))));
    return [...(isPart ? tracks.flatMap((track) => on(track.effects, track.name)) : []), ...Object.entries(RETURNS).filter(([name]) => sendsTo(name)).flatMap(([name, called]) => on(song.returns[name].effects, called))];
  }

  // The sounds a song's tracks have been made of, that are still as they were made: their ids. \`printOf\` gives what tells a
  // sound from others now (or null).
  const madeSounds = (song, printOf) => [...new Set(everyTrack(song).flatMap(({ packed }) => (packed ? packed.made : [])).filter(({ sound, content }) => printOf(sound) === content).map(({ sound }) => sound))];

  const api = { LOUDNESS, MISSING, sample, merge, jobOf, jobs, printOfJob, nextStale, gainFor, filled, unpack, madeFrom, mergeNote, otherwise, madeSounds };
  root.WavePacking = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

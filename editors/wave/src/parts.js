// The parts of a song that play recorded sounds: a sampler's zones and a drum kit's pads. Which sounds a song
// plays and where, changing one for another, and a sampler's zones. A sound is told by its id in the
// project's list (sounds.js). A song is never changed in place. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { trackOf, changeTrack, padsOf, changePad, changePads, padLayersOf, withPadLayers, roomForPads, roomInKit, fewNames, everyTrack } = need('WaveSong', './song.js');
  const { soundOf, MOST, TOO_MANY } = need('EngineSong', './engine/song.js');
  const EngineSampler = need('EngineSampler', './engine/sampler.js');

  const NO_LOOP = { on: false, start: 0, end: 0, fade: 0 };

  // A sampler's layers of strength (engine/sampler.js, Kajiba's docs/wave-layers.md): [{ to, zones }], one when it has only zones.
  // A place among them is `at` = { track (its id), layer, zone (places in the lists) }, as Compose's `at` has it (compose.js).
  const layersOf = (track) => (track.kind === 'sampler' ? EngineSampler.layersOf(track.instrument.sampler) : []);
  // Its zones, of every layer, and those of one.
  const zonesOf = (track) => (track.kind !== 'sampler' ? [] : track.instrument.sampler.layers ? track.instrument.sampler.layers.flatMap(({ zones }) => zones) : track.instrument.sampler.zones);
  const zonesIn = (track, layer) => (layersOf(track)[layer] || { zones: [] }).zones;
  const withLayers = (track, layers) => ({ instrument: { ...track.instrument, sampler: EngineSampler.withLayers(track.instrument.sampler, layers) } });
  // Every zone of a track, changed, as { instrument }. Another kind of track has none, and its instrument is as it was.
  const everyZone = (track, change) => (track.kind === 'sampler' ? withLayers(track, layersOf(track).map((layer) => ({ ...layer, zones: layer.zones.map(change) }))) : { instrument: track.instrument });
  const changeLayers = (song, id, change) => changeTrack(song, id, (track) => withLayers(track, change(layersOf(track))));
  const changeZones = (song, { track, layer }, change) => changeLayers(song, track, (layers) => layers.map((one, i) => (i === layer ? { ...one, zones: change(one.zones) } : one)));
  const changeZone = (song, at, change) => changeZones(song, at, (zones) => zones.map((zone, i) => (i === at.zone ? { ...zone, ...change(zone) } : zone)));

  // A drum's layers are as a sampler's, each with one recorded sound: [{ to, clip, moved }] (song.js). A place among them is `at` =
  // { track, pad (its id), layer }; with no pad it is among a sampler's.
  const padIn = (track, id) => padsOf(track).find((pad) => pad.id === id) || null;
  const layersAt = (track, pad = null) => {
    const one = pad === null ? null : padIn(track, pad);
    return one ? padLayersOf(one) : layersOf(track);
  };
  function changeLayersAt(song, { track: id, pad = null }, change) {
    if (pad === null) return changeLayers(song, id, change);
    return changePads(song, id, (pads) => pads.map((one) => (one.id === pad ? withPadLayers(one, change(padLayersOf(one))) : one)));
  }
  // Every layer of every drum of a track, changed, as { instrument }. Another kind of track has none, and its instrument is as it was.
  const everyPadLayer = (track, change) => ({ instrument: track.kind !== 'drums' ? track.instrument : { ...track.instrument, drums: { ...track.instrument.drums, pads: padsOf(track).map((pad) => withPadLayers(pad, padLayersOf(pad).map(change))) } } });
  // What the chosen layer of a drum has: { to, clip, moved }, or null. And the song where `change` gives what is new in it.
  const padLayerAt = (track, { pad = null, layer }) => (pad === null ? null : layersAt(track, pad)[layer] || null);
  const changePadLayer = (song, at, change) => changeLayersAt(song, at, (layers) => layers.map((one, i) => (i === at.layer ? { ...one, ...change(one) } : one)));

  // Takes (round robin, engine/sampler.js): a zone or a drum's clip can have other recordings of what it plays, each with its own
  // sound and places. The sounds it plays, its own first, and the one where `change` is made to it and to each of its takes.
  const soundsIn = (part) => (part.takes ? [part.sound, ...part.takes.map((take) => take.sound)] : [part.sound]);
  const withEachTake = (part, change) => (part.takes ? { ...change(part), takes: part.takes.map(change) } : change(part));
  // Whether an edit moved the lines of a part's takes, each to be looked at (points.js; UX review 2026-12-08, L2). Its own take's mark is
  // its holder's, as before there were takes: the zone itself, or the drum's layer ({ to, clip, moved }). Each other take has its own,
  // `moved: true`, or none. Gives the places of the marked takes.
  const movedTakes = (holder, part) => [holder.moved === true, ...(part.takes || []).map((take) => take.moved === true)].flatMap((is, n) => (is ? [n] : []));
  const unmarked = ({ moved, ...take }) => take;
  // Those takes in words, after "An edit moved": "its lines" for a sound with one take, else by their numbers.
  function movedWords(part, marked) {
    if (EngineSampler.takesIn(part) < 2) return 'its lines';
    const numbers = marked.map((n) => String(n + 1)), last = numbers.pop();
    return 'the lines of ' + (numbers.length ? 'takes ' + numbers.join(', ') + ' and ' + last : 'take ' + last);
  }
  // Whether a drum's Sound offers No sound: only for one take. A take with no sound would make the drum silent now and then, and
  // Delete take is what takes one away (John, 2026-12-08).
  const offersNoSound = (part) => !part || EngineSampler.takesIn(part) < 2;
  // The same part with no other take marked: what is played is new (a preset loaded, a sound put in another's place).
  const unmarkTakes = (part) => (part.takes ? { ...part, takes: part.takes.map(unmarked) } : part);
  // How many sounds zones or clips have in all, their takes too: each counts towards the most an instrument and a song can have.
  const countOf = (parts) => parts.reduce((sum, part) => sum + EngineSampler.takesIn(part), 0);

  // A pad plays its recorded sounds only while that is its source, but it keeps them for when it is again.
  const usesOf = (track) => [
    ...zonesOf(track).flatMap((zone) => soundsIn(zone).map((sound) => ({ sound, name: null, plays: true }))),
    ...padsOf(track).flatMap((pad) => padLayersOf(pad).flatMap(({ clip }) => soundsIn(clip).map((sound) => ({ pad: pad.id, sound, name: pad.name, plays: pad.source === 'sound' })))),
  ].filter(({ sound }) => sound > 0);

  // The ids of the sounds that are heard, and of all that a song has anything to do with, also those that what others were
  // made from (packing.js) would play.
  const heard = (song) => new Set(song.tracks.flatMap(soundsOf));
  const needed = (song) => new Set(everyTrack(song).flatMap(soundsOf));
  const ids = (song) => new Set(everyTrack(song).flatMap((track) => [...usesOf(track), ...(track.packed ? track.packed.made : [])].map((use) => use.sound)));
  // Those that are heard in a track, in order, once each.
  const soundsOf = (track) => [...new Set(usesOf(track).filter((use) => use.plays).map((use) => use.sound))];
  const highest = (song) => [...ids(song)].reduce((most, id) => Math.max(most, id), 0);

  // A song that has been opened, beside sounds whose next id is `next`. The next one must also come after every
  // id the song has: one that is not there (its save was interrupted, or its files are gone) would otherwise
  // be another sound one day. An id far past any that is used (over `most`) is left out, or there
  // would soon be none left. Gives { song, next }.
  function beside(song, next, most) {
    const wild = new Set([...ids(song)].filter((id) => id >= next && id > most));
    if (wild.size) {
      const fix = (clip) => withEachTake(clip, (one) => (wild.has(one.sound) ? { ...one, sound: 0 } : one));
      const fixed = (track) => {
        const { packed, instrument } = track, out = packed ? { ...track, packed: { ...packed, made: packed.made.filter(({ sound }) => !wild.has(sound)) } } : track;
        if (zonesOf(track).length) return { ...out, ...everyZone(out, fix) };
        return padsOf(track).length ? { ...out, ...everyPadLayer(out, (layer) => ({ ...layer, clip: fix(layer.clip) })) } : out;
      };
      song = { ...song, tracks: song.tracks.map(fixed), hidden: song.hidden.map(fixed) };
    }
    return { song, next: Math.max(next, highest(song) + 1) };
  }

  // The recorded sounds the engine needs to play a song, of those that are open, as [{ id, doc }].
  function played(song, sounds) {
    const those = heard(song);
    return sounds.filter((sound) => sound.doc && those.has(sound.id)).map(({ id, doc }) => ({ id, doc }));
  }

  // Where a sound is played, in words: "Drums (Snare, Ghost), Strings". Empty when it is not. What another track was
  // made from would play it again: "Strings in Riff".
  function usedBy(song, id) {
    const all = everyTrack(song), nameOf = (one) => (all.find((track) => track.id === one) || { name: 'another track' }).name;
    return fewNames(all.map((track) => {
      const uses = usesOf(track).filter((use) => use.plays && use.sound === id);
      const names = [...new Set(uses.filter((use) => use.name).map((use) => use.name))]; // (a drum that has it in several layers, once)
      return uses.length ? track.name + (track.in ? ' in ' + nameOf(track.in) : names.length ? ' (' + fewNames(names) + ')' : '') : '';
    }).filter(Boolean));
  }

  // When only tracks that others were made from play a sound (Make sample, Merge), the names of the shown tracks they went into:
  // Sound shows only those, and Edit sound there opens what they made, not this sound. Empty when a shown track plays it.
  function madeInto(song, id) {
    const all = everyTrack(song), byId = new Map(all.map((track) => [track.id, track]));
    const users = all.filter((track) => usesOf(track).some((use) => use.plays && use.sound === id));
    if (!users.length || users.some((track) => !track.in)) return '';
    const top = (track) => {
      for (let n = 0; track.in && byId.has(track.in) && n < all.length; n++) track = byId.get(track.in);
      return track.in ? 'another track' : track.name;
    };
    return fewNames([...new Set(users.map(top))]);
  }

  // The ids of the sounds that can be heard: open, with a file.
  const openIn = (sounds) => new Set(sounds.filter((sound) => sound.doc).map((sound) => sound.id));

  // What in a track is silent because its sound is not open (or has no file, or has not been chosen): { count, all
  // (whether that is everything in the track), names (of the drums), drums ({ name, layers, off: the layers none of whose takes can be
  // heard, takes: how many takes cannot be heard in its other layers }) }. A sound in zones of several layers counts once, and a drum
  // that lacks a sound anywhere once. A layer with only some of its takes silent plays now and then, so it is not one that is silent
  // (UX review 2026-12-08, M2: one take without a sound said that the drum played nothing).
  function silentIn(track, sounds) {
    const open = openIn(sounds), inZones = [...new Set(zonesOf(track).flatMap(soundsIn))];
    const drums = padsOf(track).filter((pad) => pad.source === 'sound').map((pad) => {
      const layers = padLayersOf(pad), lost = layers.map(({ clip }) => soundsIn(clip).filter((id) => !open.has(id)).length);
      const whole = (i) => lost[i] === soundsIn(layers[i].clip).length;
      return { name: pad.name, layers, off: layers.map((_, i) => i).filter(whole), takes: lost.reduce((sum, n, i) => sum + (whole(i) ? 0 : n), 0) };
    }).filter(({ off, takes }) => off.length || takes);
    const zones = inZones.filter((id) => !open.has(id)), count = drums.length + zones.length;
    const none = drums.filter(({ off, layers }) => off.length === layers.length).length + zones.length;
    return { count, all: track.kind !== 'synth' && none === padsOf(track).length + inZones.length, names: drums.map(({ name }) => name), drums };
  }

  // What is wrong in each layer of a sampler, or of a drum (its id: `pad`), as its button shows it (UX review 2026-12-07-4, L1 and L2):
  // [{ off, of, moved }], where `off` of its `of` sounds (each take one, and one in several zones once) cannot be heard, as in
  // silentIn (a layer with no sounds has 0 of 0, and plays nothing), and `moved` is whether an edit moved the lines of one. A
  // calculated drum plays none of its layers' sounds.
  function layerMarks(track, pad = null, sounds) {
    const open = openIn(sounds), one = pad === null ? null : padIn(track, pad);
    const count = (ids, plays = true) => ({ off: plays ? ids.filter((id) => !open.has(id)).length : 0, of: ids.length });
    if (one) return padLayersOf(one).map((layer) => ({ ...count(soundsIn(layer.clip), one.source === 'sound'), moved: movedTakes(layer, layer.clip).length > 0 }));
    return layersOf(track).map(({ zones }) => ({ ...count([...new Set(zones.flatMap(soundsIn))]), moved: zones.some((zone) => movedTakes(zone, zone).length > 0) }));
  }

  // Some of a drum's or a sampler's layers (their places, in order) in words, after `the` ("the" or "its"): "the Soft layer", "its
  // Medium and Hard layers", "the layer up to 50 %", or "2 of its layers" when they are named by percent.
  function layersCalled(layers, ids, the) {
    const names = ids.map((id) => layerName(layers, id)), last = names.pop();
    if (isNamed(layers)) return the + ' ' + (names.length ? names.join(', ') + ' and ' : '') + last + (ids.length > 1 ? ' layers' : ' layer');
    return ids.length > 1 ? ids.length + ' of its layers' : the + ' layer up to ' + percent(layers[ids[0]].to) + ' %';
  }

  // Where an edit moved the lines of a drum's layers, after "An edit moved", or '' when nowhere: the layer when it has more than one
  // (UX review 2026-12-07-4, L2), and the takes when they are in one layer that has several (UX review 2026-12-08, L2).
  function movedInLayers(layers) {
    const marked = layers.map((layer) => movedTakes(layer, layer.clip)), edited = layers.map((_, i) => i).filter((i) => marked[i].length);
    if (!edited.length) return '';
    if (layers.length < 2) return movedWords(layers[0].clip, marked[0]);
    const [one] = edited, where = layersCalled(layers, edited, 'its');
    return edited.length === 1 && EngineSampler.takesIn(layers[one].clip) > 1 ? movedWords(layers[one].clip, marked[one]) + ' in ' + where : 'the lines in ' + where;
  }

  // The same in words, or '' when nothing is: in a sentence, for the list of tracks, and for a whole song. A drum that is heard in
  // some of its layers is said with the others (L1), and one that lacks only takes by how many (UX review 2026-12-08, M2).
  const takesWord = (n) => n + (n === 1 ? ' take' : ' takes');
  // (`silent` is silentIn's, when the caller has it: the list of tracks says both, optimizer 2026-12-08, finding 3.)
  function missing(track, sounds, silent = silentIn(track, sounds)) {
    const { count, all, names, drums } = silent, some = ({ layers, off }) => off.length < layers.length;
    if (drums.length === 1 && some(drums[0])) {
      const [{ name, layers, off, takes }] = drums;
      if (!off.length) return name + ': ' + (takes === 1 ? '1 of its takes has' : takes + ' of its takes have') + ' no sound, so it is silent now and then';
      return name + ': ' + layersCalled(layers, off, 'the') + (off.length > 1 ? ' have' : ' has') + ' no sound';
    }
    const part = (drum) => (!some(drum) ? '' : ' (' + (drum.off.length ? layersCalled(drum.layers, drum.off, 'its') : takesWord(drum.takes)) + ')');
    if (names.length) return 'These have no sound: ' + fewNames(drums.map((drum) => drum.name + part(drum)));
    if (all && !count) return 'It has no sound yet';
    if (!count) return '';
    return all && count === 1 ? 'Its sound is missing' : (all ? 'All' : count) + ' of its sounds ' + (count === 1 ? 'is' : 'are') + ' missing';
  }
  function missingLabel(track, sounds, silent = silentIn(track, sounds)) {
    const { count, all, drums } = silent, some = (one, more) => count + (count === 1 ? one : more);
    if (all) return 'No sound';
    if (!count) return '';
    if (track.kind !== 'drums') return some(' sound is missing', ' sounds are missing');
    const lacking = drums.filter(({ off }) => !off.length).length; // (that lack only takes)
    return lacking === count ? some(' drum lacks a take', ' drums lack takes') : lacking ? count + ' drums lack sounds' : some(' drum has no sound', ' drums have no sound');
  }
  const missingInSong = (song, sounds) => song.tracks.map((track) => {
    const { count, all, names } = silentIn(track, sounds);
    return all || (count && !names.length) ? track.name : count ? track.name + ' (' + fewNames(names) + ')' : '';
  }).filter(Boolean);

  // The zone a note of this key and strength plays in a track, as the engine picks it (engine/sampler.js), or null.
  const zoneFor = (track, key, strength) => zonesIn(track, layerFor(track, strength)).find(({ low, high }) => key >= low && key <= high) || null;
  // The layer a note of this strength plays, in a sampler or in a drum (its id: `pad`), as the engine picks it (engine/drums.js). 0
  // when there are none.
  function layerFor(track, strength, pad = null) {
    const one = pad === null ? null : padIn(track, pad);
    return one ? EngineSampler.layerOf(one, strength) : track.kind === 'sampler' ? EngineSampler.layerOf(track.instrument.sampler, strength) : 0;
  }

  // The sounds that a track's notes or hits play: their ids. (Those in other zones, layers or drums are never heard.)
  function playedIn(song, track) {
    const all = (part) => song.patterns.flatMap((pattern) => pattern[part][track.id] || []);
    if (track.kind === 'drums') {
      const pads = new Map(padsOf(track).filter((pad) => pad.source === 'sound').map((pad) => [pad.id, pad]));
      return [...new Set(all('hits').filter(({ pad }) => pads.has(pad)).flatMap(({ pad, strength }) => {
        const one = pads.get(pad);
        return soundsIn(padLayersOf(one)[EngineSampler.layerOf(one, strength)].clip);
      }))];
    }
    return [...new Set([...new Set(all('notes').map(({ key, strength }) => zoneFor(track, key, strength)).filter(Boolean))].flatMap(soundsIn))];
  }
  // The names of the tracks that play a sound which is not open, or has no file. (One that has not been chosen is none.)
  function lacking(song, sounds) {
    const open = openIn(sounds);
    return song.tracks.filter((track) => playedIn(song, track).some((id) => id && !open.has(id))).map((track) => track.name);
  }

  // Another sound in a layer of a pad or in a zone (or none in a pad: 0). The places in the old one mean nothing in it, so it plays all
  // of it. A pad plays its recorded sounds from then on.
  function setPadSound(song, track, pad, sound, layer = 0) {
    const set = changePadLayer(song, { track, pad, layer }, ({ clip }) => ({ moved: false, clip: { ...clip, sound, start: 0, end: 0 } }));
    return changePad(set, track, pad, () => ({ source: 'sound' }));
  }
  const setZoneSound = (song, at, sound) => changeZone(song, at, () => ({ sound, moved: false, start: 0, end: 0, loop: NO_LOOP }));

  // ---- zones

  const newZone = (sound) => ({ ...soundOf({ tracks: [{ id: 1, kind: 'sampler', instrument: { sampler: { zones: [{ sound }] } } }] }).tracks[0].instrument.sampler.zones[0], moved: false });

  // Zones whose keys have not been set by hand are spread: they are in order of their roots, and each has the keys
  // that are nearest to its own root, so that a sound is played as little higher or lower as can be.
  const middle = (a, b) => Math.floor((a.root + b.root) / 2);
  const apart = (zones) => new Set(zones.map((zone) => zone.root)).size === zones.length;
  function spread(zones) {
    const list = zones.slice().sort((a, b) => a.root - b.root), last = list.length - 1;
    return list.map((zone, i) => ({ ...zone, low: i ? middle(list[i - 1], zone) + 1 : 0, high: i < last ? middle(zone, list[i + 1]) : 127 }));
  }
  const isSpread = (zones) => apart(zones) && spread(zones).every((zone, i) => zone.root === zones[i].root && zone.low === zones[i].low && zone.high === zones[i].high);

  // Everything below is about the zones of one layer (`at`), which lie edge to edge as if it were the only one.

  // Sets the key that plays a zone as it is. Spread zones are spread again. Gives { song, place }, where it is then.
  function setRoot(song, at, root) {
    const zones = zonesIn(trackOf(song, at.track), at.layer), next = zones.map((zone, i) => (i === at.zone ? { ...zone, root } : zone));
    if (!isSpread(zones) || !apart(next)) return { song: changeZones(song, at, () => next), place: at.zone };
    const list = spread(next);
    return { song: changeZones(song, at, () => list), place: list.findIndex((zone) => zone.root === root) };
  }

  // The root of a new zone after this one: an octave up, or half way to the next one. Null when there is none.
  function rootAfter(zones, place) {
    const { root } = zones[place], next = zones[place + 1], to = next ? middle(zones[place], next) : Math.min(127, root + 12);
    return to > root ? to : null;
  }

  function roomForZones(song, more) {
    if (everyTrack(song).reduce((sum, track) => sum + countOf(zonesOf(track)), more) > MOST.allZones) throw new Error(TOO_MANY.zones);
  }

  // There is room for `more` sounds in a sampler (zones or takes), and in the song.
  function roomInSampler(song, id, more) {
    if (countOf(zonesOf(trackOf(song, id))) + more > MOST.zones) throw new Error('A sampler can have ' + MOST.zones + ' sounds.');
    roomForZones(song, more);
  }

  // A new zone with a sound, after the one at `at.zone`. The first one is for all the keys. Spread zones are spread again
  // with it. Otherwise, or when there is no root for it, it gets the upper half of that one's keys. Without one
  // there it is last, over all the keys. Gives { song, place }.
  function addZone(song, at, sound) {
    const zones = zonesIn(trackOf(song, at.track), at.layer), made = newZone(sound), from = at.zone, old = zones[from];
    roomInSampler(song, at.track, 1);
    if (!old) return { song: changeZones(song, at, () => [...zones, made]), place: zones.length };
    const root = isSpread(zones) ? rootAfter(zones, from) : null;
    if (root !== null) {
      const list = spread([...zones, { ...made, root }]);
      return { song: changeZones(song, at, () => list), place: from + 1 };
    }
    if (old.high <= old.low) throw new Error('that sound has only one key, which cannot be shared. Give it more keys first.');
    const low = Math.ceil((old.low + old.high + 1) / 2), zone = { ...made, low, high: old.high, root: Math.round((low + old.high) / 2) };
    const next = zones.map((one, i) => (i === from ? { ...one, high: low - 1 } : one));
    return { song: changeZones(song, at, () => [...next.slice(0, from + 1), zone, ...next.slice(from + 1)]), place: from + 1 };
  }

  // Takes a zone away. Spread zones are spread again. Otherwise its keys go to the one that lies against it, if any.
  function removeZone(song, at) {
    const place = at.zone;
    return changeZones(song, at, (zones) => {
      if (isSpread(zones)) return spread(zones.filter((_, i) => i !== place));
      const gone = zones[place], below = zones.findIndex((zone) => zone.high === gone.low - 1), above = zones.findIndex((zone) => zone.low === gone.high + 1);
      return zones.map((zone, i) => (i === below ? { ...zone, high: gone.high } : i === above && below < 0 ? { ...zone, low: gone.low } : zone)).filter((_, i) => i !== place);
    });
  }

  // Sets the lowest or the highest key of a zone (`side`), and the zone that lies against it follows, so
  // that no key is left out between them. Each keeps at least one key.
  function setEdge(song, at, side, key) {
    const place = at.zone;
    return changeZones(song, at, (zones) => {
      const zone = zones[place], up = side === 'high';
      const beside = zones.findIndex((one, i) => i !== place && (up ? one.low === zone.high + 1 : one.high === zone.low - 1));
      const other = zones[beside], inside = (to) => Math.max(0, Math.min(127, to)), clamp = (lo, hi) => inside(Math.max(lo, Math.min(hi, key)));
      const to = up ? clamp(zone.low, other ? other.high - 1 : 127) : clamp(other ? other.low + 1 : 0, zone.high);
      return zones.map((one, i) => (i === place ? { ...one, [side]: to } : i === beside ? { ...one, [up ? 'low' : 'high']: inside(to + (up ? 1 : -1)) } : one));
    });
  }

  // The zones of sounds ([{ sound, root }]), spread.
  const zonesFor = (list) => spread(list.map(({ sound, root }) => ({ ...newZone(sound), root })));

  // ---- takes, of the chosen zone or of the chosen drum's sound (`at` = { track, pad, layer, zone, take }, as Sound has it). `take`
  // is a place among them: 0 is the zone's or the clip's own, and 1 and up its `takes` (engine/sampler.js, Kajiba's docs/wave-takes.md).

  // The chosen zone, or the clip of the chosen drum's chosen layer, or null; and how many takes it has, its own too (1 with none).
  function partAt(track, { pad = null, layer, zone }) {
    if (pad === null) return zonesIn(track, layer)[zone] || null;
    const one = padLayerAt(track, { pad, layer });
    return one ? one.clip : null;
  }
  const takesAt = (track, at) => { const part = partAt(track, at); return part ? EngineSampler.takesIn(part) : 1; };
  // The marked takes (movedTakes) of the chosen zone or drum's layer.
  function movedAt(track, at) {
    if (at.pad === null || at.pad === undefined) {
      const zone = zonesIn(track, at.layer)[at.zone];
      return zone ? movedTakes(zone, zone) : [];
    }
    const layer = padLayerAt(track, at);
    return layer ? movedTakes(layer, layer.clip) : [];
  }
  // The song where the chosen take's lines have been looked at: its mark is gone (Looks right, or a line that was dragged).
  function looked(song, at) {
    const n = at.take || 0, take = (part) => ({ takes: part.takes.map((one, i) => (i === n - 1 ? unmarked(one) : one)) });
    if (at.pad === null || at.pad === undefined) return changeZone(song, at, (zone) => (n ? take(zone) : { moved: false }));
    return changePadLayer(song, at, (layer) => (n ? { clip: { ...layer.clip, ...take(layer.clip) } } : { moved: false }));
  }
  // The part with take `n` as `view` (takeOf, changed): a take keeps only what it has of its own (TAKE or CLIP_TAKE), and what else
  // is in `view` is the part's own and stays as it is. With 0 `view` is the part.
  function withTake(part, n, view) {
    if (!n) return view;
    return { ...part, takes: part.takes.map((take, i) => (i === n - 1 ? Object.fromEntries(Object.keys(take).map((key) => [key, view[key]])) : take)) };
  }
  // The song with the chosen part as `change` gives it: all of it, so that what it leaves out is gone (as `takes` when the last is).
  function changePart(song, at, change) {
    if (at.pad !== null && at.pad !== undefined) return changePadLayer(song, at, ({ clip }) => ({ clip: change(clip) }));
    return changeZones(song, at, (zones) => zones.map((zone, i) => (i === at.zone ? change(zone) : zone)));
  }

  // The most takes a sound can have: its own and MOST.takes more. (Add take is off at it: UX review 2026-12-08, L6.)
  const MOST_TAKES = MOST.takes + 1;
  // A new take of the chosen part, last, with a sound and all of it played. It counts as a sound, as a zone does. Gives { song, take }.
  function addTake(song, at, sound) {
    const part = partAt(trackOf(song, at.track), at), ofZone = at.pad === null || at.pad === undefined;
    if (!part) throw new Error('choose a sound first.');
    if (EngineSampler.takesIn(part) >= MOST_TAKES) throw new Error('a sound can have ' + MOST_TAKES + ' takes.');
    if (ofZone) roomInSampler(song, at.track, 1);
    else {
      roomInKit(song, at.track, 1);
      roomForPads(song, 0, 1);
    }
    const made = { ...(ofZone ? EngineSampler.TAKE : EngineSampler.CLIP_TAKE), sound };
    return { song: changePart(song, at, (one) => ({ ...one, takes: [...(one.takes || []), made] })), take: EngineSampler.takesIn(part) };
  }

  // Takes the chosen take away. When it is the part's own, the next one is its own then, with its sound, places, loop, level and tune,
  // and its mark (movedTakes), which is then its holder's.
  function removeTake(song, at) {
    const n = at.take || 0, ofZone = at.pad === null || at.pad === undefined;
    const without = (part) => {
      if (!part.takes) throw new Error('a sound has at least one take.');
      const { takes, ...own } = part, rest = takes.filter((_, i) => i !== Math.max(0, n - 1)), kept = n ? own : { ...own, ...unmarked(takes[0]) };
      if (!n && ofZone) kept.moved = takes[0].moved === true;
      return rest.length ? { ...kept, takes: rest } : kept;
    };
    if (ofZone || n) return changePart(song, at, without);
    return changePadLayer(song, at, ({ clip }) => ({ clip: without(clip), moved: clip.takes[0].moved === true }));
  }

  // Another sound in the chosen take. As with a zone's own (setZoneSound), the places in the old one mean nothing in it, so it plays all
  // of it and does not loop.
  const setTakeSound = (song, at, sound) => looked(changePart(song, at, (part) => withTake(part, at.take, { ...EngineSampler.takeOf(part, at.take), sound, start: 0, end: 0, loop: NO_LOOP })), at);

  // ---- layers, of a sampler or of a drum (`at` = { track, pad, layer }, as above)

  // Their edges are whole percents of strength, as Sound lists them, and each plays at least one.
  const STEP = 0.01;
  const { percents } = EngineSampler;
  // The strength a layer starts above: the top of the one below it, or 0 for the lowest.
  const bottomOf = (layers, layer) => (layer ? layers[layer - 1].to : 0);
  const ownerOf = ({ pad = null }) => (pad === null ? 'sampler' : 'drum');

  // A new layer: the chosen one is split at the middle of its strength, and both halves have its zones, or a drum's sound. Gives
  // { song, layer }, the upper half, after the one that was chosen (as a new zone comes after).
  function addLayer(song, at) {
    const { track: id, pad = null, layer } = at, layers = layersAt(trackOf(song, id), pad), one = layers[layer], low = bottomOf(layers, layer), half = percents((low + one.to) / 2);
    if (layers.length >= MOST.layers) throw new Error('A ' + ownerOf(at) + ' can have ' + MOST.layers + ' layers.');
    if (!(half > low && half < one.to)) throw new Error('the chosen layer goes from ' + strengthsOf(layers, layer) + ', too little to split. Choose a wider one, or make it wider with Up to');
    if (pad === null) roomInSampler(song, id, countOf(one.zones));
    else {
      roomInKit(song, id, countOf([one.clip]));
      roomForPads(song, 0, countOf([one.clip]));
    }
    return { song: changeLayersAt(song, at, () => [...layers.slice(0, layer), { ...one, to: half }, ...layers.slice(layer)]), layer: layer + 1 };
  }

  // Takes a layer away. Its strength goes to the one below it, or, for the lowest, to the one above. Gives { song, layer }, the
  // one that took it.
  function removeLayer(song, at) {
    const { layer } = at, layers = layersAt(trackOf(song, at.track), at.pad);
    if (layers.length < 2) throw new Error('a ' + ownerOf(at) + ' has at least one layer.');
    const next = layers.map((one, i) => (i === layer - 1 ? { ...one, to: layers[layer].to } : one)).filter((_, i) => i !== layer);
    return { song: changeLayersAt(song, at, () => next), layer: Math.max(0, layer - 1) };
  }

  // Sets the strength where a layer starts or ends (`side` 'low' or 'high', 0 to 1), and the layer that lies against it follows,
  // so that every strength plays one. The lowest starts at 0 and the highest ends at 1.
  function setLayerEdge(song, at, side, strength) {
    const { layer } = at;
    return changeLayersAt(song, at, (layers) => {
      const edge = side === 'high' ? layer : layer - 1;
      if (edge < 0 || edge >= layers.length - 1) return layers;
      const bottom = bottomOf(layers, edge), top = layers[edge + 1].to, to = percents(Math.max(bottom + STEP, Math.min(top - STEP, strength)));
      // Layers narrower than one percent (only a file can have them) keep their edges: two never meet or cross.
      if (!(to > bottom && to < top)) return layers;
      return layers.map((one, i) => (i === edge ? { ...one, to } : one));
    });
  }

  // The whole percents a layer can go up to, [lowest, highest], so that it and the one above keep at least one percent each:
  // those that setLayerEdge sets as they are. Null for the hardest, which always goes up to 100 %. (A tiny bit is let through, as
  // 0.29 - 0.28 is not quite 0.01.)
  function topsFor(layers, layer) {
    if (layer >= layers.length - 1) return null;
    const NEAR = 1e-9;
    return [Math.ceil((bottomOf(layers, layer) + STEP) * 100 - NEAR), Math.floor((layers[layer + 1].to - STEP) * 100 + NEAR)];
  }

  // How strong a note on Sound's piano is, so that it plays the chosen layer: as a usual note (`usual`) when that plays it, or else
  // as hard as the layer goes, which is still that layer (UX review 2026-12-07-3, L8: its middle could be almost silent). The same as
  // a usual note in a track that has no layers. In a kit, the layer of the drum `pad` (its id).
  function strengthIn(track, layer, usual, pad = null) {
    const layers = layersAt(track, pad);
    return !layers[layer] || layerFor(track, usual, pad) === layer ? usual : layers[layer].to;
  }

  // A layer's name on its button: Soft and Hard, with Medium between them for three, and when there are more, how hard it goes (it
  // starts where the one before it ends), so that more of them fit (UX review 2026-12-07-3, M1).
  const NAMES = { 1: ['Every strength'], 2: ['Soft', 'Hard'], 3: ['Soft', 'Medium', 'Hard'] };
  const isNamed = (layers) => Object.hasOwn(NAMES, layers.length);
  const percent = (strength) => Math.round(strength * 100); // as a number of percent, for what is shown
  const layerName = (layers, layer) => (isNamed(layers) ? NAMES[layers.length][layer] : percent(layers[layer].to) + ' %');
  const strengthsOf = (layers, layer) => percent(bottomOf(layers, layer)) + ' to ' + percent(layers[layer].to) + ' %';
  // What a change of Up to did, to the chosen layer and the one above it. (A drum's play hits.)
  const edgeSaid = (layers, layer, notes = 'notes') => (isNamed(layers) ? layerName(layers, layer) : 'The chosen layer') + ' plays ' + notes + ' from ' + strengthsOf(layers, layer) + ' now, and '
    + (isNamed(layers) ? layerName(layers, layer + 1) : 'the one above') + ' from ' + strengthsOf(layers, layer + 1);

  const api = { soundsIn, withEachTake, movedTakes, movedWords, movedInLayers, offersNoSound, unmarkTakes, countOf, MOST_TAKES, partAt, takesAt, movedAt, looked, withTake, addTake, removeTake, setTakeSound, roomInSampler, layersOf, layersAt, zonesOf, zonesIn, withLayers, everyZone, everyPadLayer, padLayerAt, changePadLayer, zonesFor, changeZone, zoneFor, layerFor, soundsOf, roomForZones, needed, highest, beside, played, usedBy, madeInto, silentIn, missing, missingLabel, missingInSong, lacking, layerMarks, layersCalled, setPadSound, setZoneSound, setRoot, addZone, removeZone, setEdge, bottomOf, addLayer, removeLayer, setLayerEdge, topsFor, strengthIn, isNamed, layerName, strengthsOf, edgeSaid, percent };
  root.WaveParts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

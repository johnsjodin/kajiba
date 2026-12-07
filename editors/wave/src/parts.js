// The parts of a song that play recorded sounds: a sampler's zones and a drum kit's pads. Which sounds a song
// plays and where, changing one for another, and a sampler's zones. A sound is told by its id in the
// project's list (sounds.js). A song is never changed in place. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { trackOf, changeTrack, padsOf, changePad, fewNames, everyTrack } = need('WaveSong', './song.js');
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

  // A pad plays its recorded sound only while that is its source, but it keeps it for when it is again.
  const usesOf = (track) => [
    ...zonesOf(track).map((zone) => ({ sound: zone.sound, name: null, plays: true })),
    ...padsOf(track).map((pad) => ({ pad: pad.id, sound: pad.clip.sound, name: pad.name, plays: pad.source === 'sound' })),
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
      const fix = (clip) => (wild.has(clip.sound) ? { ...clip, sound: 0 } : clip);
      const fixed = (track) => {
        const { packed, instrument } = track, out = packed ? { ...track, packed: { ...packed, made: packed.made.filter(({ sound }) => !wild.has(sound)) } } : track;
        if (zonesOf(track).length) return { ...out, ...everyZone(out, fix) };
        return padsOf(track).length ? { ...out, instrument: { ...instrument, drums: { ...instrument.drums, pads: padsOf(track).map((pad) => ({ ...pad, clip: fix(pad.clip) })) } } } : out;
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
      const names = uses.filter((use) => use.name).map((use) => use.name);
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

  // What in a track is silent because its sound is not open (or has no file, or has not been chosen): { count, all
  // (whether that is everything in the track), names (of the drums) }. A sound in zones of several layers counts once.
  function silentIn(track, sounds) {
    const open = new Set(sounds.filter((sound) => sound.doc).map((sound) => sound.id)), inZones = [...new Set(zonesOf(track).map((zone) => zone.sound))];
    const pads = padsOf(track).filter((pad) => pad.source === 'sound' && !open.has(pad.clip.sound)), zones = inZones.filter((id) => !open.has(id));
    const count = pads.length + zones.length;
    return { count, all: track.kind !== 'synth' && count === padsOf(track).length + inZones.length, names: pads.map((pad) => pad.name) };
  }

  // The same in words, or '' when nothing is: in a sentence, for the list of tracks, and for a whole song.
  function missing(track, sounds) {
    const { count, all, names } = silentIn(track, sounds);
    if (names.length) return 'These have no sound: ' + fewNames(names);
    if (all && !count) return 'It has no sound yet';
    if (!count) return '';
    return all && count === 1 ? 'Its sound is missing' : (all ? 'All' : count) + ' of its sounds ' + (count === 1 ? 'is' : 'are') + ' missing';
  }
  function missingLabel(track, sounds) {
    const { count, all } = silentIn(track, sounds), some = (one, more) => count + (count === 1 ? one : more);
    if (all) return 'No sound';
    if (!count) return '';
    return track.kind === 'drums' ? some(' drum has no sound', ' drums have no sound') : some(' sound is missing', ' sounds are missing');
  }
  const missingInSong = (song, sounds) => song.tracks.map((track) => {
    const { count, all, names } = silentIn(track, sounds);
    return all || (count && !names.length) ? track.name : count ? track.name + ' (' + fewNames(names) + ')' : '';
  }).filter(Boolean);

  // The zone a note of this key and strength plays in a track, as the engine picks it (engine/sampler.js), or null.
  const zoneFor = (track, key, strength) => zonesIn(track, layerFor(track, strength)).find(({ low, high }) => key >= low && key <= high) || null;
  // The layer a note of this strength plays. 0 when the track has none.
  const layerFor = (track, strength) => (track.kind === 'sampler' ? EngineSampler.layerOf(track.instrument.sampler, strength) : 0);

  // The sounds that a track's notes or hits play: their ids. (Those in other zones, layers or drums are never heard.)
  function playedIn(song, track) {
    const all = (part) => song.patterns.flatMap((pattern) => pattern[part][track.id] || []);
    if (track.kind === 'drums') {
      const hit = new Set(all('hits').map(({ pad }) => pad));
      return padsOf(track).filter((pad) => hit.has(pad.id) && pad.source === 'sound').map((pad) => pad.clip.sound);
    }
    return [...new Set(all('notes').map(({ key, strength }) => zoneFor(track, key, strength)).filter(Boolean))].map((zone) => zone.sound);
  }
  // The names of the tracks that play a sound which is not open, or has no file. (One that has not been chosen is none.)
  function lacking(song, sounds) {
    const open = new Set(sounds.filter((sound) => sound.doc).map((sound) => sound.id));
    return song.tracks.filter((track) => playedIn(song, track).some((id) => id && !open.has(id))).map((track) => track.name);
  }

  // Another sound in a pad or a zone (or none in a pad: 0). The places in the old one mean nothing in it, so it plays all of it.
  const setPadSound = (song, track, pad, sound) => changePad(song, track, pad, ({ clip }) => ({ source: 'sound', moved: false, clip: { ...clip, sound, start: 0, end: 0 } }));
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
    if (everyTrack(song).reduce((sum, track) => sum + zonesOf(track).length, more) > MOST.allZones) throw new Error(TOO_MANY.zones);
  }

  // There is room for one more zone in a sampler, and for `more` in the song.
  function roomInSampler(song, id, more) {
    if (zonesOf(trackOf(song, id)).length + more > MOST.zones) throw new Error('A sampler can have ' + MOST.zones + ' sounds.');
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

  // ---- layers (`at` = { track, layer })

  // Their edges are whole percents of strength, as Sound lists them, and each plays at least one.
  const STEP = 0.01;
  const { percents } = EngineSampler;
  // The strength a layer starts above: the top of the one below it, or 0 for the lowest.
  const bottomOf = (layers, layer) => (layer ? layers[layer - 1].to : 0);

  // A new layer: the chosen one is split at the middle of its strength, and both halves have its zones. Gives { song, layer },
  // the upper half, after the one that was chosen (as a new zone comes after).
  function addLayer(song, { track: id, layer }) {
    const layers = layersOf(trackOf(song, id)), one = layers[layer], low = bottomOf(layers, layer), half = percents((low + one.to) / 2);
    if (layers.length >= MOST.layers) throw new Error('A sampler can have ' + MOST.layers + ' layers.');
    if (!(half > low && half < one.to)) throw new Error('the chosen layer goes from ' + strengthsOf(layers, layer) + ', too little to split. Choose a wider one, or make it wider with Up to');
    roomInSampler(song, id, one.zones.length);
    return { song: changeLayers(song, id, () => [...layers.slice(0, layer), { to: half, zones: one.zones }, ...layers.slice(layer)]), layer: layer + 1 };
  }

  // Takes a layer away. Its strength goes to the one below it, or, for the lowest, to the one above. Gives { song, layer }, the
  // one that took it.
  function removeLayer(song, { track: id, layer }) {
    const layers = layersOf(trackOf(song, id));
    if (layers.length < 2) throw new Error('a sampler has at least one layer.');
    const next = layers.map((one, i) => (i === layer - 1 ? { ...one, to: layers[layer].to } : one)).filter((_, i) => i !== layer);
    return { song: changeLayers(song, id, () => next), layer: Math.max(0, layer - 1) };
  }

  // Sets the strength where a layer starts or ends (`side` 'low' or 'high', 0 to 1), and the layer that lies against it follows,
  // so that every strength plays one. The lowest starts at 0 and the highest ends at 1.
  function setLayerEdge(song, { track: id, layer }, side, strength) {
    return changeLayers(song, id, (layers) => {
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
  // a usual note in a track that has no layers.
  function strengthIn(track, layer, usual) {
    const layers = layersOf(track);
    return !layers[layer] || layerFor(track, usual) === layer ? usual : layers[layer].to;
  }

  // A layer's name on its button: Soft and Hard, with Medium between them for three, and when there are more, how hard it goes (it
  // starts where the one before it ends), so that more of them fit (UX review 2026-12-07-3, M1).
  const NAMES = { 1: ['Every strength'], 2: ['Soft', 'Hard'], 3: ['Soft', 'Medium', 'Hard'] };
  const isNamed = (layers) => Object.hasOwn(NAMES, layers.length);
  const percent = (strength) => Math.round(strength * 100); // as a number of percent, for what is shown
  const layerName = (layers, layer) => (isNamed(layers) ? NAMES[layers.length][layer] : percent(layers[layer].to) + ' %');
  const strengthsOf = (layers, layer) => percent(bottomOf(layers, layer)) + ' to ' + percent(layers[layer].to) + ' %';
  // What a change of Up to did, to the chosen layer and the one above it.
  const edgeSaid = (layers, layer) => (isNamed(layers) ? layerName(layers, layer) : 'The chosen layer') + ' plays notes from ' + strengthsOf(layers, layer) + ' now, and '
    + (isNamed(layers) ? layerName(layers, layer + 1) : 'the one above') + ' from ' + strengthsOf(layers, layer + 1);

  const api = { layersOf, zonesOf, zonesIn, withLayers, everyZone, zonesFor, changeZone, zoneFor, layerFor, soundsOf, roomForZones, needed, highest, beside, played, usedBy, madeInto, missing, missingLabel, missingInSong, lacking, setPadSound, setZoneSound, setRoot, addZone, removeZone, setEdge, bottomOf, addLayer, removeLayer, setLayerEdge, topsFor, strengthIn, isNamed, layerName, strengthsOf, edgeSaid, percent };
  root.WaveParts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

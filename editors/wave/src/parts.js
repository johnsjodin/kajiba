// The parts of a song that play recorded sounds: a sampler's zones and a drum kit's pads. Which sounds a song
// plays and where, changing one for another, and a sampler's zones. A sound is told by its id in the
// project's list (sounds.js). A song is never changed in place. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { trackOf, changeTrack, padsOf, changePad, fewNames } = need('WaveSong', './song.js');
  const { soundOf, MOST, TOO_MANY } = need('EngineSong', './engine/song.js');

  const NO_LOOP = { on: false, start: 0, end: 0, fade: 0 };

  const zonesOf = (track) => (track.kind === 'sampler' ? track.instrument.sampler.zones : []);
  const withZones = (track, zones) => ({ instrument: { ...track.instrument, sampler: { ...track.instrument.sampler, zones } } });
  const changeZones = (song, id, change) => changeTrack(song, id, (track) => withZones(track, change(zonesOf(track))));
  const changeZone = (song, id, place, change) => changeZones(song, id, (zones) => zones.map((zone, i) => (i === place ? { ...zone, ...change(zone) } : zone)));

  // A pad plays its recorded sound only while that is its source, but it keeps it for when it is again.
  const usesOf = (track) => [
    ...zonesOf(track).map((zone, place) => ({ place, sound: zone.sound, name: null, plays: true })),
    ...padsOf(track).map((pad) => ({ pad: pad.id, sound: pad.clip.sound, name: pad.name, plays: pad.source === 'sound' })),
  ].filter(({ sound }) => sound > 0);

  // The ids of the sounds a song has anything to do with, and of those that are heard.
  const ids = (song, every) => new Set(song.tracks.flatMap((track) => usesOf(track).filter((use) => every || use.plays).map((use) => use.sound)));
  const highest = (song) => [...ids(song, true)].reduce((most, id) => Math.max(most, id), 0);

  // A song that has been opened, beside sounds whose next id is `next`. The next one must also come after every
  // id the song has: one that is not there (its save was interrupted, or its files are gone) would otherwise
  // be another sound one day. An id far past any that is used (over `most`) is left out, or there
  // would soon be none left. Gives { song, next }.
  function beside(song, next, most) {
    const wild = new Set([...ids(song, true)].filter((id) => id >= next && id > most));
    if (wild.size) {
      const fix = (clip) => (wild.has(clip.sound) ? { ...clip, sound: 0 } : clip);
      for (const track of song.tracks) {
        song = padsOf(track).reduce((s, pad) => changePad(s, track.id, pad.id, () => ({ clip: fix(pad.clip) })), song);
        if (zonesOf(track).length) song = changeZones(song, track.id, (zones) => zones.map(fix));
      }
    }
    return { song, next: Math.max(next, highest(song) + 1) };
  }

  // The recorded sounds the engine needs to play a song, of those that are open, as [{ id, doc }].
  function played(song, sounds) {
    const heard = ids(song, false);
    return sounds.filter((sound) => sound.doc && heard.has(sound.id)).map(({ id, doc }) => ({ id, doc }));
  }

  // Where a sound is played, in words: "Drums (Snare, Ghost), Strings". Empty when it is not.
  function usedBy(song, id) {
    return fewNames(song.tracks.map((track) => {
      const uses = usesOf(track).filter((use) => use.plays && use.sound === id);
      const names = uses.filter((use) => use.name).map((use) => use.name);
      return uses.length ? track.name + (names.length ? ' (' + fewNames(names) + ')' : '') : '';
    }).filter(Boolean));
  }

  // What a track is silent for, in words: the zones and pads whose sound is not open (or has no file). Empty
  // when nothing is missing. A sampler with no sound yet says so too.
  function missing(track, sounds) {
    const open = new Set(sounds.filter((sound) => sound.doc).map((sound) => sound.id));
    if (track.kind === 'sampler' && !zonesOf(track).length) return 'It has no sound yet';
    const gone = usesOf(track).filter((use) => use.plays && !open.has(use.sound)), empty = padsOf(track).filter((pad) => pad.source === 'sound' && !pad.clip.sound);
    const names = [...gone.map((use) => use.name), ...empty.map((pad) => pad.name)].filter(Boolean);
    if (names.length) return 'These have no sound: ' + fewNames(names);
    if (!gone.length) return '';
    const all = zonesOf(track).length;
    return all === 1 ? 'Its sound is missing' : (gone.length === all ? 'All' : gone.length) + ' of its sounds are missing';
  }

  // Another sound in a pad or a zone. The places in the old one mean nothing in it, so it plays all of it.
  const setPadSound = (song, track, pad, sound) => changePad(song, track, pad, ({ clip }) => ({ source: 'sound', moved: false, clip: { ...clip, sound, start: 0, end: 0 } }));
  const setZoneSound = (song, track, place, sound) => changeZone(song, track, place, () => ({ sound, moved: false, start: 0, end: 0, loop: NO_LOOP }));

  // ---- zones

  const newZone = (sound) => ({ ...soundOf({ tracks: [{ id: 1, kind: 'sampler', instrument: { sampler: { zones: [{ sound }] } } }] }).tracks[0].instrument.sampler.zones[0], moved: false });

  // A new zone with a sound. The first one is for all the keys. After that it gets the upper half of the keys
  // of the zone at `from`, and its middle key plays it as it is. Gives { song, place }.
  function addZone(song, id, sound, from = 0) {
    const zones = zonesOf(trackOf(song, id)), made = newZone(sound), old = zones[from];
    if (zones.length >= MOST.zones) throw new Error('A sampler can have ' + MOST.zones + ' sounds.');
    if (song.tracks.reduce((sum, track) => sum + zonesOf(track).length, 1) > MOST.allZones) throw new Error(TOO_MANY.zones);
    if (!old) return { song: changeZones(song, id, () => [...zones, made]), place: zones.length };
    if (old.high <= old.low) throw new Error('that sound has only one key, which cannot be shared. Give it more keys first.');
    const low = Math.ceil((old.low + old.high + 1) / 2), zone = { ...made, low, high: old.high, root: Math.round((low + old.high) / 2) };
    const next = zones.map((one, i) => (i === from ? { ...one, high: low - 1 } : one));
    return { song: changeZones(song, id, () => [...next.slice(0, from + 1), zone, ...next.slice(from + 1)]), place: from + 1 };
  }

  // Takes a zone away. Its keys go to the one that lies against it, if any.
  function removeZone(song, id, place) {
    return changeZones(song, id, (zones) => {
      const gone = zones[place], below = zones.findIndex((zone) => zone.high === gone.low - 1), above = zones.findIndex((zone) => zone.low === gone.high + 1);
      return zones.map((zone, i) => (i === below ? { ...zone, high: gone.high } : i === above && below < 0 ? { ...zone, low: gone.low } : zone)).filter((_, i) => i !== place);
    });
  }

  // Sets the lowest or the highest key of a zone (`side`), and the zone that lies against it follows, so
  // that no key is left out between them. Each keeps at least one key.
  function setEdge(song, id, place, side, key) {
    return changeZones(song, id, (zones) => {
      const zone = zones[place], up = side === 'high';
      const beside = zones.findIndex((one, i) => i !== place && (up ? one.low === zone.high + 1 : one.high === zone.low - 1));
      const other = zones[beside], inside = (at) => Math.max(0, Math.min(127, at)), clamp = (lo, hi) => inside(Math.max(lo, Math.min(hi, key)));
      const to = up ? clamp(zone.low, other ? other.high - 1 : 127) : clamp(other ? other.low + 1 : 0, zone.high);
      return zones.map((one, i) => (i === place ? { ...one, [side]: to } : i === beside ? { ...one, [up ? 'low' : 'high']: inside(to + (up ? 1 : -1)) } : one));
    });
  }

  const api = { zonesOf, changeZone, ids, highest, beside, played, usedBy, missing, setPadSound, setZoneSound, addZone, removeZone, setEdge };
  root.WaveParts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

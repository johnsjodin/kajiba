// Where one is in a song, as rules: { pattern, track (their ids), place (in the song's order, or null), tick
// (in the pattern), key (of the keyboard's cursor: in a kit a pad's place), kit (whether it is one) and other
// (what it was on the other kind of track), firstPad (the place of the drum that the first key plays), layer and zone (the places of the
// sampler's layer of strength and of the sound in it that one works on, parts.js), take (the place of the take of that sound, or of
// the chosen drum's, that one works on: 0 is its own), chosen (the chosen notes, as places in the list of the
// track's notes), low: { track id: the lowest key its wide lane shows } }, and for automation: whether its lane is
// shown (automating), curves: { track id: the setting whose curve it shows } and point (the chosen point's place in it,
// or null). In Mix: strip (the chosen one: 'reverb', 'delay' or 'master', or null for the chosen track's) and effect (the id
// of the chosen one in it, or null). Nothing is changed in place. It
// is no part of the song: changing it is no change to undo or save. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { patternOf, trackOf, patternTicks, notesOf, isDrums, padsOf } = need('WaveSong', './song.js');
  const { layersAt, zonesIn, layerFor, takesAt, movedAt } = need('WaveParts', './parts.js');
  const { reach, USUAL } = need('WaveNotes', './notes.js');
  const { firstFor } = need('WaveTyping', './typing.js');
  const { targetOf, playedOf } = need('WaveAutomation', './automation.js');
  const { MAIN } = need('WaveKnobs', './knobs.js');
  const { RETURNS, typeOf } = need('WaveEffects', './effects.js');

  const START = { pattern: null, track: null, place: null, tick: 0, key: 60, kit: false, other: 0, firstPad: 0, pad: null, layer: 0, zone: 0, take: 0, chosen: [], low: {}, automating: false, curves: {}, point: null, strip: null, effect: null };
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  const highestKey = (track) => (track.kind === 'drums' ? padsOf(track).length - 1 : 127);
  const lengthOf = (song, at) => patternTicks(song, patternOf(song, at.pattern));

  // The setting whose curve the automation lane shows: the one that was picked for the track, or its main control.
  function curveOf(song, { track, curves }) {
    const one = trackOf(song, track), id = Object.hasOwn(curves, track) ? curves[track] : null;
    return targetOf(one, id) ? id : MAIN[one.kind].path.join('.');
  }

  // The strip one works on: the one that was chosen, or the chosen track's.
  const stripAt = ({ strip, track }) => strip || track;

  // `at`, changed, as it can be in `song`: what is gone gives way to what is there, and the chosen notes are
  // let go when they are not in this track and pattern any more.
  function settle(song, at = START, change = {}) {
    const next = { ...START, ...at, ...change };
    if (!trackOf(song, next.track)) next.track = song.tracks[0].id;
    if ('place' in change && change.place !== null && !('pattern' in change)) next.pattern = song.order[change.place];
    if (!patternOf(song, next.pattern)) next.pattern = song.order.length ? song.order[0] : song.patterns[0].id;
    if (next.place === null || song.order[next.place] !== next.pattern) {
      const place = song.order.indexOf(next.pattern);
      next.place = place < 0 ? null : place;
    }
    next.tick = clamp(next.tick, 0, lengthOf(song, next) - 1);
    if (isDrums(song, next.track) !== next.kit) {
      next.kit = !next.kit;
      [next.key, next.other] = ['key' in change ? change.key : next.other, next.key];
    }
    next.key = clamp(next.key, 0, highestKey(trackOf(song, next.track)));
    const kept = next.track === at.track || 'firstPad' in change, pads = padsOf(trackOf(song, next.track)).length;
    if (!kept || next.firstPad >= pads) next.firstPad = 0;
    // A drum that is chosen can be played with the keys.
    if (next.kit && 'key' in change && !('firstPad' in change)) next.firstPad = firstFor(next.key, next.firstPad, pads);
    // In another track, or at another drum, the layer that a note plays as it is drawn, and its first sound. A drum is known by its
    // id (`pad`), not its place: once the chosen one is deleted, the next one is at its place (code review 2026-12-07-5, note 2).
    const track = trackOf(song, next.track), pad = next.kit ? padsOf(track)[next.key].id : null, same = next.track === at.track && pad === at.pad;
    next.pad = pad;
    next.layer = clamp(same || 'layer' in change ? next.layer : layerFor(track, USUAL, pad), 0, Math.max(0, layersAt(track, pad).length - 1));
    next.zone = clamp((same && next.layer === at.layer) || 'zone' in change ? next.zone : 0, 0, Math.max(0, zonesIn(track, next.layer).length - 1));
    // The take of that zone or that drum's sound (parts.js): the same while that is, or else the first whose lines an edit moved, to
    // look at (UX review 2026-12-08, L2), or its own.
    const sameTake = (same && next.layer === at.layer && next.zone === at.zone) || 'take' in change;
    next.take = clamp(sameTake ? next.take : movedAt(track, next).concat(0)[0], 0, takesAt(track, next) - 1);
    const moved = next.pattern !== at.pattern || next.track !== at.track, count = notesOf(song, next.pattern, next.track).length;
    if (moved && !('chosen' in change)) next.chosen = [];
    if (next.chosen.some((i) => i >= count)) next.chosen = [];
    if (next.track !== at.track && !('strip' in change)) next.strip = null;
    if (next.strip !== 'master' && !Object.hasOwn(RETURNS, String(next.strip))) next.strip = null;
    if (!typeOf(song, stripAt(next), next.effect)) next.effect = null;
    if (!('point' in change) && (moved || next.curves !== at.curves)) next.point = null;
    if (next.point !== null && next.point >= playedOf(song, next.pattern, next.track, curveOf(song, next)).length) next.point = null;
    return next;
  }

  // The layer that a note of usual strength plays where `at` is in a song that has changed: of the drum that is chosen there, or of the
  // sampler. For a change that gives the instrument other layers, as a preset that is loaded does: a drum it gives a place keeps its id
  // (UX review 2026-12-07-4, M2).
  function usualLayer(song, at) {
    const { track, pad } = settle(song, at);
    return layerFor(trackOf(song, track), USUAL, pad);
  }

  // The lowest and the highest key of a track, in all the patterns, so that its lane is the same in all of
  // them. Null when it has no notes. (Remembered for each list of notes, since they are never changed.)
  const known = new WeakMap();
  function reachOf(song, id) {
    let low = Infinity, high = -Infinity;
    for (const { notes } of song.patterns) {
      const list = notes[id];
      if (!list) continue;
      if (!known.has(list)) known.set(list, reach(list));
      const found = known.get(list);
      if (!found) continue;
      low = Math.min(low, found[0]);
      high = Math.max(high, found[1]);
    }
    return low > high ? null : [low, high];
  }

  // The places of a kit's pads that are played in any pattern, or of all its pads when none are.
  const hitPads = new WeakMap(); // a list of hits to the ids of its pads
  function usedPads(song, id) {
    const used = new Set();
    for (const { hits } of song.patterns) {
      const list = hits[id];
      if (!list) continue;
      if (!hitPads.has(list)) hitPads.set(list, new Set(list.map((hit) => hit.pad)));
      for (const pad of hitPads.get(list)) used.add(pad);
    }
    const pads = padsOf(trackOf(song, id)), places = pads.map((_, i) => i);
    return used.size ? places.filter((i) => used.has(pads[i].id)) : places;
  }

  // The start of the row above (-1) or below (1) a tick, inside the pattern. `rows` is how many.
  function rowFrom(tick, rows, step, length) {
    const row = rows > 0 ? Math.floor(tick / step + 1e-9) + rows : Math.ceil(tick / step - 1e-9) + rows;
    return clamp(row, 0, Math.ceil(length / step - 1e-9) - 1) * step;
  }

  // How many rows a turn of the wheel is: three for each of its steps, and at least one.
  const WHEEL = 100 / 3;
  const rowsOfWheel = (delta) => (delta ? Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) / WHEEL)) : 0);

  // The thing `by` places on from the one with this id, round the ends.
  function beside(list, id, by) {
    const at = list.findIndex((thing) => thing.id === id);
    return list[(at + by + list.length) % list.length].id;
  }

  // `chosen` with one more, or without it when it was there.
  const toggled = (chosen, i) => (chosen.includes(i) ? chosen.filter((one) => one !== i) : [...chosen, i]);

  // What the notes in `chosen` are, to show beside their sliders: the first one's, and how many they are.
  function shared(notes, chosen) {
    const { length = 0, strength = 0, slide = 0, repeat = 1 } = notes[chosen[0]] || {};
    return { count: chosen.length, length, strength, slide, repeat };
  }

  const counted = (n, kit) => n + (kit ? ' hit' : ' note') + (n === 1 ? '' : 's');

  // A note in words: "C4 at 2.3, row 1 of 4, 4 rows long, strength 80 %" (for those who do not see the grid). A
  // hit has no length of its own, but what is repeated takes some time.
  function said(note, nameOf, placeName, step, kit = false) {
    const rows = Math.round((note.length / step) * 100) / 100, span = rows + (rows === 1 ? ' row' : ' rows');
    const times = note.repeat > 1 ? ', ' + note.repeat + ' times' + (kit ? ' over ' + span : '') : '';
    return `${nameOf(note.key)} at ${placeName(note.start)}${kit ? '' : ', ' + span + ' long'}${times}, strength ${Math.round(note.strength * 100)} %`;
  }

  // Copied hits, for the kit they are put in. `from` and `to` are the ids of the pads of the two kits, then and
  // now. In the kit they were copied in they go by their pads, also when those have been moved. In another
  // kit they go by their places. What has no pad there is left out.
  function carried(copied, from, to, same) {
    const key = (note) => (same ? to.indexOf(from[note.key]) : note.key < to.length ? note.key : -1);
    return copied.map((note) => ({ ...note, key: key(note) })).filter((note) => note.key >= 0);
  }

  const api = { START, highestKey, lengthOf, curveOf, stripAt, settle, usualLayer, reachOf, usedPads, rowFrom, rowsOfWheel, beside, toggled, shared, counted, said, carried };
  root.WaveCompose = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Where one is in a song, as rules: { pattern, track (their ids), place (in the song's order, or null), tick
// (in the pattern), key (of the keyboard's cursor), chosen (the chosen notes, as places in the list of the
// track's notes), noteLength (how long the next note is: as the one that was added, clicked or given another
// length last; null is a row), low: { track id: the lowest key its wide lane shows } }. Nothing is changed in place. It
// is no part of the song: changing it is no change to undo or save. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { patternOf, trackOf, patternTicks, notesOf } = need('WaveSong', './song.js');
  const { reach } = need('WaveNotes', './notes.js');

  const START = { pattern: null, track: null, place: null, tick: 0, key: 60, chosen: [], noteLength: null, low: {} };
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  const lengthOf = (song, at) => patternTicks(song, patternOf(song, at.pattern));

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
    const moved = next.pattern !== at.pattern || next.track !== at.track, count = notesOf(song, next.pattern, next.track).length;
    if (moved && !('chosen' in change)) next.chosen = [];
    if (next.chosen.some((i) => i >= count)) next.chosen = [];
    return next;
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

  // A note in words: "C4 at 2.3, row 1 of 4, 4 rows long, strength 80 %" (for those who do not see the grid).
  function said(note, nameOf, placeName, step) {
    const rows = Math.round((note.length / step) * 100) / 100;
    return `${nameOf(note.key)} at ${placeName(note.start)}, ${rows} ${rows === 1 ? 'row' : 'rows'} long, strength ${Math.round(note.strength * 100)} %`;
  }

  const api = { START, lengthOf, settle, reachOf, rowFrom, rowsOfWheel, beside, toggled, shared, said };
  root.WaveCompose = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

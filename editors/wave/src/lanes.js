// Where everything is in Compose: how wide each track's lane is, which keys it shows, where each key is across
// it, and where each time is down the grid. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { nameParts } = need('WaveSounds', './sounds.js');

  const WIDE = 560, NARROW = 72; // how wide the chosen lane is (three octaves), and the others at least (px)
  const CURVE = 120; // the lane with an automation curve, beside the chosen one (px)
  const GAP = 1; // between two lanes
  const EDGE = 4; // the line in its colour on each side of the chosen one, outside its keys (px)
  const FAT = 40; // an empty narrow lane shows more keys rather than white ones wider than this (px)
  const ROW = 13; // the height of a row (px)
  const ROWS_PER_BEAT = [1, 2, 3, 4, 6, 8, 12, 16];
  const OCTAVES = 3; // in the chosen lane
  const BLACK = [1, 3, 6, 8, 10];
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const isBlack = (key) => BLACK.includes(key % 12);
  const nameOf = (key) => NAMES[key % 12] + (Math.floor(key / 12) - 1);

  // The lanes of the visible tracks: [{ id, x, width, wide }]. The others share what the chosen one leaves,
  // and none is wider than it. When even the narrowest do not fit, they go on past `room` and the grid scrolls.
  // With `curve` there is room for one right after the chosen lane, which then has its { x, width } as `curve`.
  function layout(tracks, chosen, room, curve = false) {
    const shown = tracks.filter((track) => track.visible || track.id === chosen);
    const others = shown.filter((track) => track.id !== chosen).length, hasWide = others < shown.length;
    const beside = hasWide && curve ? GAP + CURVE : 0, space = room - beside - GAP * Math.max(0, shown.length - 1);
    const wide = hasWide ? Math.min(WIDE, Math.max(WIDE / 2, room)) : 0;
    const narrow = others ? Math.max(NARROW, Math.min(WIDE, Math.floor((space - wide) / others))) : 0;
    let x = 0;
    return shown.map((track) => {
      const isWide = track.id === chosen, lane = { id: track.id, x, width: isWide ? wide : narrow, wide: isWide };
      x += lane.width + GAP;
      if (!isWide || !beside) return lane;
      x += beside;
      return { ...lane, curve: { x: lane.x + wide + GAP, width: CURVE } };
    });
  }

  const widthOf = (lanes) => Math.max(0, ...lanes.map(({ x, width, curve }) => (curve ? curve.x + curve.width : x + width)));

  // The keys a narrow lane shows: from its lowest note to its highest with no gaps, at least a fifth, and
  // white ones at both ends. One with room for it (`width`) shows more, in both directions. `reach` is
  // [lowest, highest], or null with no notes.
  function narrowKeys(reach, width = 0) {
    let [low, high] = reach || [60, 67];
    high = Math.max(high, low + 7);
    if (high > 127) { low -= high - 127; high = 127; }
    if (isBlack(low)) low -= 1;
    if (isBlack(high)) high += 1;
    let whites = 0;
    for (let key = low; key <= high; key++) if (!isBlack(key)) whites++;
    for (let up = true; width / whites > FAT && (low > 0 || high < 127); up = !up) {
      if (up ? high === 127 : low === 0) continue;
      if (up) high += isBlack(high + 1) ? 2 : 1;
      else low -= isBlack(low - 1) ? 2 : 1;
      whites++;
    }
    return [low, high];
  }

  // The lowest key the chosen lane should show (it shows `low` to `high`) so that the two octaves one plays
  // from `first` are in it, or null when they already are.
  function lowFor(first, low, high) {
    if (first < low) return first;
    return first + 23 > high ? Math.max(0, first - (OCTAVES - 2) * 12) : null;
  }

  // The keys the chosen lane shows: three octaves from `low` (or from the ones its notes begin in), and as
  // many more as it takes to show all of its notes.
  function wideKeys(reach, low = null) {
    const span = OCTAVES * 12, top = 132 - span, octave = (key) => Math.floor(key / 12) * 12;
    const wanted = Math.max(0, Math.min(top, octave(low !== null ? low : reach ? reach[0] : 48)));
    const from = reach ? Math.min(wanted, octave(reach[0])) : wanted;
    return [from, Math.min(127, Math.max(wanted + span, reach ? octave(reach[1]) + 12 : 0) - 1)];
  }

  // Where the keys from `low` to `high` are across `width`: [{ key, x, width, black }]. White keys are as
  // wide as each other, and a black one lies over the line between two of them, as on a piano. They begin
  // at `from`.
  function keys(low, high, width, from = 0) {
    let whites = 0;
    for (let key = low; key <= high; key++) if (!isBlack(key)) whites++;
    const each = width / Math.max(1, whites), out = [];
    let n = 0;
    for (let key = low; key <= high; key++) {
      out.push(isBlack(key) ? { key, x: from + n * each - each * 0.3, width: each * 0.6, black: true } : { key, x: from + n++ * each, width: each, black: false });
    }
    return out;
  }

  // Where the part of the lane that only key `i` of `all` has begins: a white key that a black one before it lies over begins
  // where that one ends. (The line at the scale's key is drawn there, not in the middle of the black key before it.)
  function ownX(all, i) {
    const key = all[i], before = all[i - 1];
    return !key.black && before && before.black ? before.x + before.width : key.x;
  }

  // The same for a drum kit: a column for each of these pads (their places in the kit), all as wide, and none wider
  // than `most`: a hit is no long note.
  function columns(places, width, from = 0, most = Infinity) {
    const each = Math.min(most, width / places.length);
    return places.map((key, i) => ({ key, x: from + i * each, width: each, black: false }));
  }

  // A name as it can be written in `room`, cut in its middle when it does not fit. A number at its end tells it from
  // others, so that is kept whole, with at least a letter before it. `widthOfText` gives how wide a text is.
  function cutTo(name, room, widthOfText) {
    if (widthOfText(name) <= room) return name;
    const [, words, number] = /^(.*\D)(\d{1,4})$/.exec(name) || [null, nameParts(name)[0], ''], last = number || name.slice(-2);
    for (let n = words.length - 1; n > (number ? 0 : 2); n--) {
      const cut = words.slice(0, n) + '…' + last;
      if (widthOfText(cut) <= room) return cut;
    }
    // With less room than that, only its start: T…gh is no word. A single letter would look as the key that plays it.
    for (let n = Math.min(name.length - 1, 12); n > 1; n--) if (widthOfText(name.slice(0, n) + '…') <= room) return name.slice(0, n) + '…';
    return '';
  }

  const MOST_WORDS = 8; // so that a strange name does not take long to fit
  // The same on one line, or on two when it has words: then the longest of them is as short as can be.
  function linesOf(name, room, widthOfText) {
    const words = name.split(' ', MOST_WORDS + 1).filter(Boolean), longest = (pair) => Math.max(...pair.map(widthOfText));
    if (words.length < 2 || words.length > MOST_WORDS || widthOfText(name) <= room) return [cutTo(name, room, widthOfText)];
    const pairs = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
    return pairs.reduce((best, pair) => (longest(pair) < longest(best) ? pair : best)).map((part) => cutTo(part, room, widthOfText));
  }

  // The keys at a place across them, the one on top (a black one) first. Past an edge, the last one there.
  function keysAt(all, x) {
    const inside = all.filter((k) => x >= k.x && x < k.x + k.width).sort((a, b) => b.black - a.black);
    return inside.length ? inside.map((k) => k.key) : [(x < all[0].x ? all[0] : all[all.length - 1]).key];
  }
  const keyAt = (all, x) => keysAt(all, x)[0];

  // Down the grid: the pixels of a tick, and the ticks of a row.
  const perTick = (rowsPerBeat, ppq) => (ROW * rowsPerBeat) / ppq;
  const stepOf = (rowsPerBeat, ppq) => ppq / rowsPerBeat;

  // The next number of rows for a beat: more (1) or fewer (-1).
  function rowsNext(rows, way) {
    const at = ROWS_PER_BEAT.indexOf(rows);
    return ROWS_PER_BEAT[Math.max(0, Math.min(ROWS_PER_BEAT.length - 1, (at < 0 ? 3 : at) + way))];
  }

  // Where a tick is, as people say it: bar and beat, from 1 (2.3).
  function placeName(tick, beatsPerBar, ppq) {
    const beat = Math.floor(tick / ppq + 1e-9);
    return Math.floor(beat / beatsPerBar) + 1 + '.' + ((beat % beatsPerBar) + 1);
  }

  // The same in full, for those who do not see the grid: also which row of the beat it is, or which one it
  // comes after.
  function spokenPlace(tick, beatsPerBar, ppq, step) {
    const rows = Math.round(ppq / step), part = tick - Math.floor(tick / ppq + 1e-9) * ppq;
    const row = Math.floor(part / step + 1e-6), on = Math.abs(part - row * step) < 0.5;
    return placeName(tick, beatsPerBar, ppq) + (on && rows === 1 ? '' : (on ? ', row ' : ', after row ') + (row + 1) + ' of ' + rows);
  }

  const api = { WIDE, NARROW, CURVE, GAP, EDGE, ROW, ROWS_PER_BEAT, isBlack, nameOf, layout, widthOf, narrowKeys, wideKeys, lowFor, keys, ownX, columns, cutTo, linesOf, keysAt, keyAt, perTick, stepOf, rowsNext, placeName, spokenPlace };
  root.WaveLanes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

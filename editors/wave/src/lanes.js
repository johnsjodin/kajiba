// Where everything is in Compose: how wide each track's lane is, which keys it shows, where each key is across
// it, and where each time is down the grid. No browser APIs.
(function (root) {
  'use strict';

  const WIDE = 560, NARROW = 72; // how wide the chosen lane is (three octaves), and the others at least (px)
  const GAP = 1; // between two lanes
  const ROW = 13; // the height of a row (px)
  const ROWS_PER_BEAT = [1, 2, 3, 4, 6, 8, 12, 16];
  const OCTAVES = 3; // in the chosen lane
  const BLACK = [1, 3, 6, 8, 10];
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  const isBlack = (key) => BLACK.includes(key % 12);
  const nameOf = (key) => NAMES[key % 12] + (Math.floor(key / 12) - 1);

  // The lanes of the visible tracks: [{ id, x, width, wide }]. The others share what the chosen one leaves,
  // and none is wider than it. When even the narrowest do not fit, they go on past `room` and the grid scrolls.
  function layout(tracks, chosen, room) {
    const shown = tracks.filter((track) => track.visible || track.id === chosen);
    const others = shown.filter((track) => track.id !== chosen).length, hasWide = others < shown.length;
    const space = room - GAP * Math.max(0, shown.length - 1);
    const wide = hasWide ? Math.min(WIDE, Math.max(WIDE / 2, room)) : 0;
    const narrow = others ? Math.max(NARROW, Math.min(WIDE, Math.floor((space - wide) / others))) : 0;
    let x = 0;
    return shown.map((track) => {
      const isWide = track.id === chosen, lane = { id: track.id, x, width: isWide ? wide : narrow, wide: isWide };
      x += lane.width + GAP;
      return lane;
    });
  }

  const widthOf = (lanes) => (lanes.length ? lanes[lanes.length - 1].x + lanes[lanes.length - 1].width : 0);

  // The keys a narrow lane shows: from its lowest note to its highest with no gaps, at least a fifth, and
  // white ones at both ends. `reach` is [lowest, highest], or null with no notes.
  function narrowKeys(reach) {
    if (!reach) return [60, 67];
    let [low, high] = reach;
    high = Math.max(high, low + 7);
    if (high > 127) { low -= high - 127; high = 127; }
    if (isBlack(low)) low -= 1;
    if (isBlack(high)) high += 1;
    return [low, high];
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
  // wide as each other, and a black one lies over the line between two of them, as on a piano.
  function keys(low, high, width) {
    let whites = 0;
    for (let key = low; key <= high; key++) if (!isBlack(key)) whites++;
    const each = width / Math.max(1, whites), out = [];
    let n = 0;
    for (let key = low; key <= high; key++) {
      out.push(isBlack(key) ? { key, x: n * each - each * 0.3, width: each * 0.6, black: true } : { key, x: n++ * each, width: each, black: false });
    }
    return out;
  }

  // The keys at a place across them, the one on top (a black one) first. Past an edge, the last one there.
  function keysAt(all, x) {
    const inside = all.filter((k) => x >= k.x && x < k.x + k.width).sort((a, b) => b.black - a.black);
    return inside.length ? inside.map((k) => k.key) : [(x < 0 ? all[0] : all[all.length - 1]).key];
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

  const api = { WIDE, NARROW, GAP, ROW, ROWS_PER_BEAT, isBlack, nameOf, layout, widthOf, narrowKeys, wideKeys, keys, keysAt, keyAt, perTick, stepOf, rowsNext, placeName };
  root.WaveLanes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

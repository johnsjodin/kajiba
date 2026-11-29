// Automation: curves that move a track's settings as the song plays. Which settings can have one (targetOf), how a
// value goes from its lowest to its highest (as its knob does: src/knobs.js), and the curves of a whole
// song as rows of numbers, so that the audio thread only reads them.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { RANGES, MOST, own, listOf } = need('EngineSong', './song.js');
  const { clamp } = need('EngineFilters', './filters.js');

  // From a place (0 to 1) to a value, and back.
  const SCALES = {
    even: [(p, low, high) => low + p * (high - low), (x, low, high) => (x - low) / (high - low)],
    level: [(p, low, high) => low + Math.pow(p, 1 / 1.7) * (high - low), (x, low, high) => Math.pow((x - low) / (high - low), 1.7)],
    times: [(p, low, high) => low + p * p * p * (high - low), (x, low, high) => Math.cbrt((x - low) / (high - low))],
    log: [(p, low, high) => low * Math.pow(high / low, p), (x, low, high) => Math.log(x / low) / Math.log(high / low)],
  };
  // A setting's scale goes by its name.
  const BY_NAME = {
    level: ['volume'],
    times: ['attack', 'hold', 'decay', 'release', 'glide', 'time', 'bodyDecay', 'noiseDecay', 'clickDecay', 'seconds', 'preDelay', 'lowCut'],
    log: ['cutoff', 'tone', 'bright', 'clickTone', 'midHz', 'rate', 'ratio', 'beats'],
  };
  const scaleOf = (name) => Object.keys(BY_NAME).find((scale) => BY_NAME[scale].includes(name)) || 'even';

  // Not these: what goes in whole steps, what a drum plays, and how fast the LFO is (it follows the song's
  // place, so it would jump to another part of its wave all the time).
  const NEVER = ['octave', 'unison', 'choke', 'clip', 'zones'];
  const LFO_NEVER = ['rate', 'beats'];
  // A hit sounds to its end, so a drum's release is never heard, and has no control.
  const isHeard = (part, key) => !(part === 'drums' && key === 'release');
  const LONGEST_ID = 100; // letters

  // The setting in a track that has been checked (song.js) with this id, which is the way to it: names, and for a
  // drum and an effect its own id. Gives { holder, key (where it is), range, scale, part (the kind of thing it
  // is in: an instrument's own name, formant, lfo, mix, sends or effects) and effect (its id, or null) }, or
  // null when there is none.
  function targetOf(track, id) {
    if (typeof id !== 'string' || id.length > LONGEST_ID) return null;
    const way = id.split('.'), key = way.pop(), [first, second] = way;
    let holder = own(track, first), ranges = null, part = first, effect = null, rest = way.slice(1);
    if (first === 'instrument') {
      if (!['formant', 'lfo', own(track, 'kind')].includes(second)) return null;
      holder = own(holder, second);
      ranges = own(RANGES, second);
      part = second;
      rest = way.slice(2);
    } else if (first === 'mix' || first === 'sends') {
      ranges = own(RANGES, first);
    } else if (first === 'effects') {
      const found = listOf(holder).find((one) => String(own(one, 'id')) === second);
      holder = own(found, 'settings');
      ranges = own(RANGES, own(found, 'type'));
      effect = own(found, 'id');
      rest = way.slice(2);
    } else {
      return null;
    }
    for (let i = 0; i < rest.length; i++) {
      const name = rest[i];
      if (NEVER.includes(name)) return null;
      if (name === 'oscillators' && part === 'synth') {
        holder = own(listOf(own(holder, name)), rest[++i]);
        ranges = RANGES.oscillator;
      } else if (name === 'pads' && part === 'drums') {
        const pad = rest[++i];
        holder = listOf(own(holder, name)).find((one) => String(own(one, 'id')) === pad);
        ranges = RANGES.pad;
      } else {
        holder = own(holder, name);
        ranges = own(ranges, name);
      }
    }
    const range = own(ranges, key);
    if (typeof own(holder, key) !== 'number' || !Array.isArray(range) || typeof range[0] !== 'number') return null;
    if (NEVER.includes(key) || (part === 'lfo' && LFO_NEVER.includes(key)) || !isHeard(part, key)) return null;
    return { holder, key, range, scale: scaleOf(key), part, effect };
  }

  const placeOf = ({ scale, range: [low, high] }, value) => clamp(SCALES[scale][1](clamp(value, low, high), low, high), 0, 1);
  const valueOf = ({ scale, range: [low, high] }, place) => clamp(SCALES[scale][0](clamp(place, 0, 1), low, high), low, high);

  // ---- the rows

  // Each row: from and to (ticks), and the place it goes evenly from and to.
  const ROW = 4;

  // One curve in one pattern, from `from` on, as rows. `points` are [{ tick, value, step }] by their ticks. Before the
  // first one and after the last one it is as they are, and after one with a step it stays there up to
  // the next one.
  function rowsOf(target, points, from, length) {
    const inside = points.filter(({ tick }) => tick < length);
    if (!inside.length) return [];
    const rows = [], place = (i) => placeOf(target, inside[i].value), add = (a, b, p, q) => { if (b > a) rows.push(from + a, from + b, p, q); };
    add(0, inside[0].tick, place(0), place(0));
    for (let i = 0; i < inside.length; i++) {
      const last = i === inside.length - 1, next = last ? length : inside[i + 1].tick;
      add(inside[i].tick, next, place(i), last || inside[i].step ? place(i) : place(i + 1));
    }
    return rows;
  }

  // The points in a file that can be used, by their ticks.
  const isPoint = (point) => Number.isFinite(own(point, 'tick')) && point.tick >= 0 && Number.isFinite(own(point, 'value'));
  const pointsOf = (given, length) => listOf(given).filter((point) => isPoint(point) && point.tick < length).sort((a, b) => a.tick - b.tick);

  // The curves of a list of patterns that are played one after the other, each { automation, length (ticks) }:
  // [{ track (its place), id, rows }]. What there is no such setting for is left out. Throws when there is
  // far too much.
  function curvesOf(tracks, patterns) {
    const found = new Map(), parts = new Map(); // what each curve in each pattern is, so that it is looked up once
    let from = 0, count = 0;
    for (const { automation, length } of patterns) {
      if (automation && !parts.has(automation)) parts.set(automation, new Map());
      const known = parts.get(automation);
      if (known && !known.has(length)) known.set(length, partsOf(tracks, automation, length));
      for (const { key, track, id, target, points } of known ? known.get(length) : []) {
        const rows = rowsOf(target, points, from, length);
        count += rows.length / ROW;
        if (count > MOST.curveRows) throw new Error('The song has too much automation to be played.');
        if (!rows.length) continue;
        if (!found.has(key)) found.set(key, { track, id, rows: [] });
        for (const x of rows) found.get(key).rows.push(x);
        if (found.size > MOST.curves) throw new Error('The song has more than ' + MOST.curves + ' automation curves.');
      }
      from += length;
    }
    return [...found.values()].map((curve) => ({ ...curve, rows: Float64Array.from(curve.rows) }));
  }

  function partsOf(tracks, automation, length) {
    const out = [];
    for (const [place, track] of tracks.entries()) {
      const given = own(automation, own(track, 'id'));
      if (!given || typeof given !== 'object') continue;
      for (const id of Object.keys(given)) {
        const target = targetOf(track, id), points = target ? pointsOf(given[id], length) : [];
        if (points.length) out.push({ key: place + ' ' + id, track: place, id, target, points });
      }
    }
    return out;
  }

  // Where a curve is at `tick` (0 to 1), or -1 where it has none. `curve` is { rows, at }, where `at` is the row it was
  // in last. It makes nothing, since it is asked before each block.
  function placeAt(curve, tick) {
    const { rows } = curve, count = rows.length;
    if (!count || !(tick >= rows[0]) || tick >= rows[count - ROW + 1]) return -1;
    const isBefore = (row) => row < count && tick >= rows[row];
    // The last row that has begun: mostly the same one as before, or the next.
    let { at } = curve;
    if (!isBefore(at) || isBefore(at + 2 * ROW)) {
      let low = 0, high = count / ROW - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (tick >= rows[middle * ROW]) low = middle;
        else high = middle - 1;
      }
      at = low * ROW;
    } else if (isBefore(at + ROW)) {
      at += ROW;
    }
    curve.at = at;
    if (tick >= rows[at + 1]) return -1; // it is between two patterns that have one
    const part = (tick - rows[at]) / (rows[at + 1] - rows[at]);
    return rows[at + 2] + (rows[at + 3] - rows[at + 2]) * part;
  }

  const api = { SCALES, ROW, scaleOf, targetOf, placeOf, valueOf, rowsOf, curvesOf, placeAt };
  root.EngineAutomation = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

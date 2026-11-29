// A song's automation as rules: what its file holds, what a pattern's curves are, and how their points are changed.
// A curve belongs to a track and one of its settings (by its id: engine/automation.js) in one pattern, as
// pattern.automation[track][id] = [{ tick, value, step }] by their ticks. From one point to the next the value goes
// evenly, as its knob turns, or with `step` it stays there. Nothing is changed in place. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST, own, listOf, number } = need('EngineSong', './engine/song.js');
  const { targetOf, placeOf, valueOf, rowsOf, placeAt } = need('EngineAutomation', './engine/automation.js');
  const { PPQ } = need('EngineScore', './engine/score.js');

  const TOO_MANY = {
    curves: 'A song can have automation curves for ' + MOST.curves + ' settings.',
    points: 'A song can have ' + MOST.points.toLocaleString('en') + ' automation points.',
  };

  const keyOf = (track, id) => track + ' ' + id;

  // How much there is in these patterns: the settings that have a curve in any of them, and the points in all.
  function counted(patterns) {
    const curves = new Set();
    let points = 0;
    for (const { automation } of patterns) {
      for (const [track, list] of Object.entries(automation)) {
        for (const [id, some] of Object.entries(list)) {
          curves.add(keyOf(track, id));
          points += some.length;
        }
      }
    }
    return { curves, points };
  }

  function check({ curves, points }) {
    if (curves.size > MOST.curves) throw new Error(TOO_MANY.curves);
    if (points > MOST.points) throw new Error(TOO_MANY.points);
  }

  // ---- the file

  // A point, or null when it has no place. `longest` is the longest a pattern can be (ticks).
  function readPoint(data, target, longest) {
    const tick = typeof own(data, 'tick') === 'number' ? Math.round(data.tick) : -1, value = own(data, 'value');
    if (!(tick >= 0 && tick < longest) || !Number.isFinite(value)) return null;
    const point = { tick, value: number(value, 0, target.range) };
    return own(data, 'step') === true ? { ...point, step: true } : point;
  }

  // A pattern's automation, checked, for these tracks (that have been checked). Of points at the same tick the last one
  // counts. What there is no setting for is left out. `count` is what the patterns before had (see counted), and
  // gets this one's too. Throws when there is too much, also of names that are no settings.
  const MOST_NAMES = 60000; // in a song: more than 256 settings in 200 patterns
  function readAutomation(data, tracks, longest, count) {
    const out = {};
    for (const track of tracks) {
      const given = own(data, track.id);
      if (!given || typeof given !== 'object' || Array.isArray(given)) continue;
      const names = Object.keys(given);
      count.names = (count.names || 0) + names.length;
      if (count.names > MOST_NAMES) throw new Error(TOO_MANY.curves);
      for (const id of names) {
        const target = targetOf(track, id), list = target ? listOf(given[id]) : [];
        if (count.points + list.length > MOST.points) throw new Error(TOO_MANY.points);
        const points = new Map(list.map((point) => readPoint(point, target, longest)).filter(Boolean).map((point) => [point.tick, point]));
        if (!points.size) continue;
        if (!out[track.id]) out[track.id] = {};
        out[track.id][id] = [...points.values()].sort((a, b) => a.tick - b.tick);
        count.points += points.size;
        count.curves.add(keyOf(track.id, id));
        check(count);
      }
    }
    return out;
  }

  // A track's curves, when its drums and its effects have other ids: `pads` and `effects` are the old ones to the new.
  function renamed(curves, pads, effects) {
    const name = (id) => id.replace(/^(instrument\.drums\.pads|effects)\.(\d+)\./, (whole, of, one) => {
      const now = (of === 'effects' ? effects : pads).get(Number(one));
      return of + '.' + now + '.';
    });
    return Object.fromEntries(Object.entries(curves).map(([id, points]) => [name(id), points]));
  }

  // ---- the song

  const patternOf = (song, pattern) => song.patterns.find((one) => one.id === pattern);
  const NONE = [];
  const curvesIn = ({ automation }, track) => automation[track] || {};
  const pointsOf = (song, pattern, track, id) => {
    const curves = curvesIn(patternOf(song, pattern), track);
    return Object.hasOwn(curves, id) ? curves[id] : NONE;
  };

  // Those of them that are played: the ones after the end of a pattern that has been made shorter are kept, but do nothing.
  function playedOf(song, pattern, track, id) {
    const all = pointsOf(song, pattern, track, id), one = patternOf(song, pattern), count = countBefore(all, one.bars * song.beatsPerBar * PPQ);
    return count === all.length ? all : all.slice(0, count);
  }
  // The settings of a track that have a curve that is played, in one pattern or in any, and the names of the patterns
  // where a setting has one.
  const idsIn = (song, pattern, track) => Object.keys(curvesIn(patternOf(song, pattern), track)).filter((id) => playedOf(song, pattern, track, id).length);
  const idsOf = (song, track) => [...new Set(song.patterns.flatMap(({ id }) => idsIn(song, id, track)))];
  const patternsWith = (song, track, id) => song.patterns.filter((pattern) => playedOf(song, pattern.id, track, id).length).map(({ name }) => name);

  const without = (list, key) => Object.fromEntries(Object.entries(list).filter(([name]) => name !== String(key)));
  function withCurves(pattern, track, curves) {
    const rest = without(pattern.automation, track);
    return { ...pattern, automation: Object.keys(curves).length ? { ...rest, [track]: curves } : rest };
  }

  // The song with these points in a curve, which is gone when there are none. Throws when there are too many.
  function setPoints(song, pattern, track, id, points) {
    const patterns = song.patterns.map((one) => {
      if (one.id !== pattern) return one;
      const rest = without(curvesIn(one, track), id);
      return withCurves(one, track, points.length ? { ...rest, [id]: points } : rest);
    });
    if (points.length > pointsOf(song, pattern, track, id).length) check(counted(patterns));
    return { ...song, patterns };
  }

  // The song without the curves of a track's settings that are not there any more, such as those of a drum or an
  // effect that has been taken away.
  function pruned(song, id) {
    const track = song.tracks.find((one) => one.id === id);
    let changed = false;
    const patterns = song.patterns.map((pattern) => {
      const curves = Object.entries(curvesIn(pattern, id)), left = curves.filter(([which]) => track && targetOf(track, which));
      if (left.length === curves.length) return pattern;
      changed = true;
      return withCurves(pattern, id, Object.fromEntries(left));
    });
    return changed ? { ...song, patterns } : song;
  }

  // ---- the points. Each gives { points, at }, where `at` is the place of the one it was about (or null).

  const same = (a, b) => a === b || (a.length === b.length && a.every(({ tick, value, step = false }, i) => tick === b[i].tick && value === b[i].value && step === !!b[i].step));
  const sameOr = (points, next) => (same(points, next) ? points : next);

  // With one more. Where there is one at that tick, it gets the value.
  function add(points, tick, value) {
    const there = points.findIndex((point) => point.tick === tick);
    if (there >= 0) return change(points, there, { value });
    const at = points.filter((point) => point.tick < tick).length;
    return { points: [...points.slice(0, at), { tick, value }, ...points.slice(at)], at };
  }

  function remove(points, at) {
    return { points: points.filter((_, i) => i !== at), at: null };
  }

  // Another value for one, or whether the value stays there (`step`).
  function change(points, at, { value = points[at].value, step = !!points[at].step }) {
    const { tick } = points[at], point = step ? { tick, value, step } : { tick, value };
    return { points: sameOr(points, points.map((one, i) => (i === at ? point : one))), at };
  }

  // Moves one to another time and value, inside the pattern. It never goes past those beside it.
  function move(points, at, tick, value, length) {
    const low = at > 0 ? points[at - 1].tick + 1 : 0, high = at < points.length - 1 ? points[at + 1].tick - 1 : Math.max(points[at].tick, length - 1);
    const { points: next } = change(points, at, { value });
    const to = Math.min(high, Math.max(low, Math.round(tick)));
    return { points: sameOr(points, next.map((one, i) => (i === at ? { ...one, tick: to } : one))), at };
  }

  // The curve's line in a pattern of `length` ticks, as [tick, place (0 to 1)]: what the engine plays. And the value it has at a tick, or
  // null when it has no points.
  function lineOf(target, points, length) {
    const rows = rowsOf(target, points, 0, length), out = [];
    for (let i = 0; i < rows.length; i += 4) out.push([rows[i], rows[i + 2]], [rows[i + 1], rows[i + 3]]);
    return out;
  }
  function valueAt(target, points, tick, length) {
    const rows = rowsOf(target, points, 0, length), place = placeAt({ rows, at: 0 }, tick);
    return place < 0 ? null : valueOf(target, place);
  }

  // How many of them come before a tick. They are in order, so few are looked at.
  function countBefore(list, tick, tickOf = (one) => one.tick) {
    let low = 0, high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tickOf(list[middle]) < tick) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // Part of a line (lineOf), `from` up to `to`, as [place, height], with no more of it than can be seen: a tick is at
  // `zero` and so many times `scale` down, and what lies in the same row of pixels goes from side to side once, and ends where
  // it did.
  function thinned(line, from, to, zero, scale) {
    const out = [], heightAt = (i) => zero + line[i][0] * scale;
    for (let i = from; i < to;) {
      const row = Math.floor(heightAt(i)), first = i;
      let low = line[i][1], high = low;
      for (; i < to && Math.floor(heightAt(i)) === row; i++) {
        const place = line[i][1];
        if (place < low) low = place;
        else if (place > high) high = place;
      }
      if (i - first <= 2) for (let k = first; k < i; k++) out.push([line[k][1], heightAt(k)]);
      else out.push([low, row + 0.5], [high, row + 0.5], [line[i - 1][1], row + 0.5]);
    }
    return out;
  }

  // The place of the point nearest to `x` and `y`, at most `reach` away, or -1. `spots` are [x, y].
  function hit(spots, x, y, reach) {
    const far = spots.map(([sx, sy]) => Math.hypot(sx - x, sy - y)), near = Math.min(Infinity, ...far);
    return near <= reach ? far.indexOf(near) : -1;
  }

  const api = { TOO_MANY, counted, check, readAutomation, renamed, pointsOf, playedOf, patternsWith, idsIn, idsOf, setPoints, pruned, same, add, remove, change, move, lineOf, valueAt, countBefore, thinned, hit, targetOf, placeOf, valueOf };
  root.WaveAutomation = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

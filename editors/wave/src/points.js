// When a recorded sound is edited, the places in it that the song has must follow: where each zone and pad starts
// and ends in it, and where its loop is. An edit is a list of changes, one after the other, each of them
//   { from, to, length }          that part became this long, evenly (0: it was removed)
//   { from, to, reversed: true }  that part was turned round
// in samples. A place that was in a removed part goes to the cut. What it played is not there any more, so it
// is marked (`moved`) until one has looked at it. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { zonesOf, everyZone, everyPadLayer, soundsIn } = need('WaveParts', './parts.js');

  // Where a place is after a part became another length. Beside what is put in, a start goes on after it and
  // an end stays before it, so that what is played is the same. But a start of 0 is the sound's own.
  function placeAfter(at, isEnd, { from, to, length }) {
    if (!isEnd && at === 0) return 0;
    if (at < from || (at === from && (isEnd || to > from))) return at;
    if (at >= to) return at + length - (to - from);
    return from + Math.round(((at - from) * length) / (to - from));
  }
  // Whether what it played just after a start, or just before an end, has been removed.
  const isLost = (at, isEnd, { from, to, length }) => length === 0 && (isEnd ? at > from && at <= to : at >= from && at < to && at > 0);

  // One change to a clip: { start, end (0: the sound's own end), loop }. `size` is how long the sound was.
  function clipAfter(clip, change, size) {
    const { from, to } = change, loop = clip.loop || { start: 0, end: 0 };
    const end = clip.end || size, loopEnd = loop.end || end;
    let places, lost = false;
    if (change.reversed) {
      const turned = (at) => from + to - at;
      if (clip.start >= from && end <= to) {
        places = [turned(end), turned(clip.start), turned(loopEnd), turned(loop.start)];
      } else {
        places = [clip.start, end, loop.start, loopEnd];
        // It is as it was when all of the part that was turned is in what it plays, and its loop too, or none of it.
        const across = (low, high) => from < high && to > low && (from < low || to > high);
        lost = across(clip.start, end) || (!!loop.on && across(loop.start, loopEnd));
      }
    } else {
      const given = [clip.start, end, loop.start, loopEnd];
      places = given.map((at, i) => placeAfter(at, i % 2 === 1, change));
      const own = [false, clip.end === 0, false, loop.end === 0]; // they are wherever the sound or the part ends
      lost = given.some((at, i) => !own[i] && isLost(at, i % 2 === 1, change) && (i < 2 || loop.on)) || places[1] <= places[0];
    }
    const after = size + (change.reversed ? 0 : change.length - (to - from));
    const [start, stop, loopStart, loopStop] = places;
    // An end of 0 is the sound's (or the part's) own. Turned round, it may not be there any more.
    const stays = (place, last) => !change.reversed || place >= last;
    return {
      clip: {
        ...clip,
        start: Math.min(start, Math.max(0, after - 1)),
        end: clip.end === 0 && stays(stop, after) ? 0 : Math.max(1, Math.min(stop, after)),
        ...(clip.loop ? { loop: { ...loop, start: Math.min(loopStart, after), end: loop.end === 0 && stays(loopStop, stop) ? 0 : Math.max(1, Math.min(loopStop, after)) } } : {}),
      },
      lost,
      size: after,
    };
  }

  // A clip after a whole edit, and whether any of its places was lost.
  function follow(clip, changes, size) {
    let now = { clip, size }, lost = false;
    for (const change of changes) {
      now = clipAfter(now.clip, change, now.size);
      lost = lost || now.lost;
    }
    return { clip: now.clip, lost };
  }

  const PLACES = ['start', 'end'];
  const same = (a, b) => PLACES.every((name) => a[name] === b[name]) && (!a.loop || PLACES.every((name) => a.loop[name] === b.loop[name]));

  function trackAfter(track, sound, changes, size) {
    let any = false;
    const part = (one, clipOf, withClip) => {
      const clip = clipOf(one);
      if (!soundsIn(clip).includes(sound)) return one;
      // Its own places, and its takes' that are in this sound (each has its own places). A take that lost one is marked: its own
      // take's mark is the holder's (`one`), and another's its own (parts.js, movedTakes).
      let changed = false, lostOwn = false;
      const followed = (each, isOwn) => {
        if (each.sound !== sound) return each;
        const out = follow(each, changes, size);
        if (!out.lost && same(out.clip, each)) return each;
        changed = true;
        if (isOwn) lostOwn = lostOwn || out.lost;
        return out.lost && !isOwn ? { ...out.clip, moved: true } : out.clip;
      };
      const own = followed(clip, true), next = clip.takes ? { ...own, takes: clip.takes.map((take) => followed(take, false)) } : own;
      if (!changed) return one;
      any = true;
      return { ...withClip(one, next), moved: one.moved || lostOwn };
    };
    // A zone is its own clip. A pad has one in each of its layers (parts.js).
    const zones = everyZone(track, (zone) => part(zone, (one) => one, (one, clip) => clip));
    const pads = everyPadLayer(track, (layer) => part(layer, (one) => one.clip, (one, clip) => ({ ...one, clip })));
    if (!any) return track;
    return { ...track, ...(zonesOf(track).length ? zones : pads) };
  }

  // The edit the other way: how the places go back when it is undone.
  const turned = (changes) => changes.slice().reverse().map((change) => (change.reversed ? change : { from: change.from, to: change.from + change.length, length: change.to - change.from }));

  // What one edit of a sound (its id, what was done and how long it was) does to songs: { forward, back }, each
  // given a song and giving the one it becomes. Undo keeps many songs, and what they share is still shared
  // afterwards. Going back gives the very songs and tracks one came from, unless they have been changed
  // since: then no place is lost, and a song that was saved is again.
  function link(sound, changes, size) {
    const after = changes.reduce((sum, change) => sum + (change.reversed ? 0 : change.length - (change.to - change.from)), size);
    const way = (how, from) => ({ how, from, tracks: new WeakMap(), songs: new WeakMap() });
    const there = way(changes, size), home = way(turned(changes), after);
    const turn = (mine, others) => (song) => {
      if (mine.songs.has(song)) return mine.songs.get(song);
      const after = (track) => {
        if (!mine.tracks.has(track)) {
          const out = trackAfter(track, sound, mine.how, mine.from);
          mine.tracks.set(track, out);
          if (out !== track) others.tracks.set(out, track);
        }
        return mine.tracks.get(track);
      };
      const each = (list) => {
        const out = list.map(after);
        return out.every((track, i) => track === list[i]) ? list : out;
      };
      const tracks = each(song.tracks), hidden = each(song.hidden);
      const out = tracks === song.tracks && hidden === song.hidden ? song : { ...song, tracks, hidden };
      mine.songs.set(song, out);
      if (out !== song) others.songs.set(out, song);
      return out;
    };
    return { forward: turn(there, home), back: turn(home, there) };
  }

  // What each edit did (a link), kept for undo and redo. A sound (a doc) does not keep the one it was made from: how
  // long that stays in memory is for undo to say.
  function links() {
    const made = new WeakMap(); // a doc to the one before it, weakly, and the link between them
    return {
      add: (from, to, done) => made.set(to, { from: new WeakRef(from), done }),
      // What a song becomes when the sound goes from one doc to another, or null when no edit did that.
      between(from, to) {
        const there = made.get(to), home = made.get(from);
        if (there && there.from.deref() === from) return there.done.forward;
        return home && home.from.deref() === to ? home.done.back : null;
      },
    };
  }

  // Where a clip's lines are, with its own ends and those of its loop as places.
  function placesOf(clip, size) {
    const end = clip.end ? Math.min(clip.end, size) : size, start = Math.min(clip.start, end), loop = clip.loop || { start: 0, end: 0 };
    const within = (at) => Math.max(start, Math.min(end, at));
    return { start, end, loopStart: within(loop.start), loopEnd: loop.end ? within(loop.end) : end };
  }

  // A clip with one of its lines at another place. It stops at the line before and after it, and the loop stays
  // inside what is played. At the sound's (or the part's) own end it is that end, wherever it will be.
  const SHORTEST = 16; // samples, of what is played and of a loop
  function setPlace(clip, name, to, size) {
    const { start, end, loopStart, loopEnd } = placesOf(clip, size), at = (low, high) => Math.round(Math.max(low, Math.min(high, to)));
    if (name === 'start') return { ...clip, start: at(0, Math.max(0, end - SHORTEST)) };
    if (name === 'end') {
      const place = at(Math.min(size, start + SHORTEST), size);
      return { ...clip, end: place === size ? 0 : place };
    }
    if (name === 'loopStart') return { ...clip, loop: { ...clip.loop, start: at(start, Math.max(start, loopEnd - SHORTEST)) } };
    const place = at(Math.min(end, loopStart + SHORTEST), end);
    return { ...clip, loop: { ...clip.loop, end: place === end ? 0 : place } };
  }

  // Which line a press at `x` takes: the nearest of `lines` ([[name, where it is]], as they come). Of those that lie on
  // each other it is the one on the pointer's side, or at an end of the picture (`width`) the one that can be
  // moved. Gives { name, x }, where it is now: one that is within `near` of the press stays where it was.
  function taken(lines, x, width, near) {
    const nearest = lines.reduce((best, line) => (Math.abs(line[1] - x) < Math.abs(best[1] - x) ? line : best));
    const together = lines.filter((line) => Math.abs(line[1] - nearest[1]) <= 1);
    const first = Math.abs(x - nearest[1]) > 1 ? x < nearest[1] : nearest[1] > width / 2;
    const [name, at] = together[first ? 0 : together.length - 1];
    return { name, x: Math.abs(at - x) <= near ? at : x };
  }

  // A sound's own loop points (`doc.loop`, docs/wave-loop.md): { start }, where it goes round from there to the sound's end,
  // or null. They were made to fit, the end ringing into the start (Render with Loop, Make seamless loop), so a change to
  // the loop's first or last sample, or after its end, breaks the seam, and they are lost; so does a part turned round that
  // has either in it. A change before the loop moves its start, one inside it leaves it where it is. An edit whose changes do
  // not make the sound as long as it became (`length`: a tail rung out past the end, a sound mixed in past it) changed its end,
  // and they are lost too. Gives { loop, lost }.
  function loopAfter(loop, changes, size, length) {
    if (!loop) return { loop: null, lost: false };
    let { start } = loop, n = size;
    for (const change of changes) {
      const { from, to } = change, has = (at) => from <= at && at < to;
      if (has(start) || has(n - 1) || from >= n) return { loop: null, lost: true };
      if (change.reversed) continue;
      const grows = change.length - (to - from);
      if (to <= start) start += grows;
      n += grows;
    }
    return n === length ? { loop: { start }, lost: false } : { loop: null, lost: true };
  }

  // What the tools in Edit do to a part of a sound that became another: `length` is how long it is now.
  const stretched = (from, to, length) => (length === to - from ? [] : [{ from, to, length }]);
  const removed = (from, to) => (to > from ? [{ from, to, length: 0 }] : []);
  const added = (at, length) => [{ from: at, to: at, length }];
  const reversed = (from, to) => [{ from, to, reversed: true }];
  // Only a part is kept, of a sound (or of a part from `first` to `last`).
  const kept = (from, to, first, last) => [...removed(to, last), ...removed(first, from)];

  const api = { follow, link, links, placesOf, setPlace, taken, loopAfter, stretched, removed, added, reversed, kept };
  root.WavePoints = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

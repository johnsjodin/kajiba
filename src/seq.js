// Pure sequence logic: a list of clips, each using a range of its source frames,
// forwards or backwards. No browser APIs, so the same file runs in the page
// (classic script) and in node tests. Functions never change their input.
//
// A clip is { frames, first, last, reverse, step, times }: `frames` is the
// source length, `first` and `last` are source frame indexes (0-based,
// inclusive). `step` takes every step-th frame of that range (2 is double
// speed) and `times` shows each taken frame that many times (2 is half speed;
// a single frame with times 8 is that frame held for 8 frames). Both are 1
// when left out.
(function (root) {
  'use strict';

  const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));

  const stepOf = (clip) => clip.step || 1;
  const timesOf = (clip) => clip.times || 1;

  // How many frames of the sequence the clip fills.
  function used(clip) {
    return Math.ceil((clip.last - clip.first + 1) / stepOf(clip)) * timesOf(clip);
  }

  function total(clips) {
    return clips.reduce((sum, clip) => sum + used(clip), 0);
  }

  // Sequence position of each clip's first frame.
  function starts(clips) {
    const out = [];
    let at = 0;
    for (const clip of clips) {
      out.push(at);
      at += used(clip);
    }
    return out;
  }

  // Which clip and which source frame a sequence position shows, or null.
  function locate(clips, pos) {
    if (!Number.isInteger(pos) || pos < 0) return null;
    let at = 0;
    for (let i = 0; i < clips.length; i++) {
      const n = used(clips[i]);
      if (pos < at + n) {
        const k = Math.floor((pos - at) / timesOf(clips[i])) * stepOf(clips[i]);
        return { clip: i, frame: clips[i].reverse ? clips[i].last - k : clips[i].first + k };
      }
      at += n;
    }
    return null;
  }

  // Sequence position of a source frame inside clip `index`, clamped to the used range.
  function positionOf(clips, index, frame) {
    const clip = clips[index];
    const f = clampInt(frame, clip.first, clip.last);
    // A frame that the step skips counts as the taken frame just before it.
    const taken = Math.floor((clip.reverse ? clip.last - f : f - clip.first) / stepOf(clip));
    return starts(clips)[index] + taken * timesOf(clip);
  }

  // Trim with either end; the other end gives way so that first <= last always holds.
  function trim(clip, first, last) {
    let f = clampInt(first, 0, clip.frames - 1);
    let l = clampInt(last, 0, clip.frames - 1);
    if (f > l) {
      if (f !== clip.first) l = f;
      else f = l;
    }
    // A held frame that is given more frames is an ordinary clip again: its
    // count was a length for one frame, not a speed for many.
    if (clip.hold && f !== l) return { ...clip, first: f, last: l, hold: false, times: 1 };
    return { ...clip, first: f, last: l };
  }

  // Make the frame shown now the first (or last) one shown from this clip. For a
  // reversed clip the first frame shown is the highest source frame.
  function startAt(clip, frame) {
    return clip.reverse ? trim(clip, clip.first, frame) : trim(clip, frame, clip.last);
  }

  function endAt(clip, frame) {
    return clip.reverse ? trim(clip, frame, clip.last) : trim(clip, clip.first, frame);
  }

  function move(clips, from, to) {
    if (from < 0 || from >= clips.length || to < 0 || to >= clips.length) return clips.slice();
    const out = clips.slice();
    const [clip] = out.splice(from, 1);
    out.splice(to, 0, clip);
    return out;
  }

  function remove(clips, index) {
    return clips.filter((_, i) => i !== index);
  }

  function duplicate(clips, index) {
    if (index < 0 || index >= clips.length) return clips.slice();
    const out = clips.slice();
    out.splice(index + 1, 0, { ...clips[index] });
    return out;
  }

  // Out and back: a copy of clip `index` right after it that plays the same
  // frames the other way, without the two end frames. The turning frame is then
  // not shown twice, and neither is the first frame when the pair loops. Null
  // when the clip uses fewer than three frames (there is no way back to show).
  function outAndBack(clips, index) {
    const clip = clips[index];
    if (!clip || clip.last - clip.first < 2) return null;
    const out = clips.slice();
    out.splice(index + 1, 0, { ...clip, first: clip.first + 1, last: clip.last - 1, reverse: !clip.reverse });
    return out;
  }

  // Layout of a sprite sheet: `count` frames of the given size in a grid that is
  // as square as it gets, filled row by row. Null when a side would pass `maxSide`.
  function grid(count, frameWidth, frameHeight, maxSide) {
    if (!(count > 0) || !(frameWidth > 0) || !(frameHeight > 0)) return null;
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const width = cols * frameWidth;
    const height = rows * frameHeight;
    if (width > maxSide || height > maxSide) return null;
    return { cols, rows, width, height };
  }

  // Trim from what was typed in the two frame boxes (numbers from 1). Null when a
  // box is empty or not a number: that is not a frame, and the trim must stay.
  function trimTyped(clip, firstText, lastText) {
    const texts = [String(firstText).trim(), String(lastText).trim()];
    if (texts.some((t) => t === '' || !Number.isFinite(Number(t)))) return null;
    return trim(clip, Number(texts[0]) - 1, Number(texts[1]) - 1);
  }

  // True when two clips show the same frames the same way.
  function sameUse(a, b) {
    return a.first === b.first && a.last === b.last && a.reverse === b.reverse
      && stepOf(a) === stepOf(b) && timesOf(a) === timesOf(b);
  }

  const SPEEDS = [0.25, 0.5, 1, 2, 4];

  // The clip's speed as a factor: 2 is double speed (every other frame), 0.5 is
  // half speed (every frame twice).
  const speedOf = (clip) => stepOf(clip) / timesOf(clip);

  // The clip at one of SPEEDS. Slower shows frames more than once, faster skips
  // frames; anything else is taken as normal speed.
  function withSpeed(clip, factor) {
    const speed = SPEEDS.includes(factor) ? factor : 1;
    return { ...clip, hold: false, step: speed > 1 ? speed : 1, times: speed < 1 ? 1 / speed : 1 };
  }

  // A clip that is one frame shown several times.
  // Made by holdAt, and marked as one: a slowed clip trimmed down to a single
  // frame is still a slowed clip.
  const isHold = (clip) => !!clip.hold;

  // Holds source frame `frame` of clip `index` for `count` frames: the clip is
  // cut in up to three (what plays before the frame, the frame held, what plays
  // after), so the rest of it keeps its speed and direction. On a clip that is
  // already a single frame this just sets how long it is held. Returns
  // { clips, index } with the index of the held frame's clip.
  function holdAt(clips, index, frame, count) {
    const clip = clips[index];
    const step = stepOf(clip);
    const f = clampInt(frame, clip.first, clip.last);
    const hold = { ...clip, first: f, last: f, step: 1, times: Math.max(1, Math.round(count) || 1), hold: true };
    // The frames the clip takes on each side of the held one, in source order.
    // (A clip that is already a hold is one frame, so there is nothing on either side.)
    const low = f - step >= clip.first ? { ...clip, last: f - step } : null;
    const high = f + step <= clip.last ? { ...clip, first: f + step } : null;
    const parts = (clip.reverse ? [high, hold, low] : [low, hold, high]).filter(Boolean);
    const out = clips.slice();
    out.splice(index, 1, ...parts);
    return { clips: out, index: index + parts.indexOf(hold) };
  }

  const MIN_RATE = 1;
  const MAX_RATE = 120;

  // The frame rate to use for a value from anywhere (a typed box, a file's
  // header): always within 1 to 120, two decimals. `adjusted` says what was done:
  // 'kept' (not a number, so `current` stays), 'limited' (brought into range) or
  // null (taken as it was, rounding aside).
  function rate(value, current) {
    const text = typeof value === 'string' ? value.trim() : value;
    const typed = Number(text);
    if (text === '' || text === null || !Number.isFinite(typed)) return { value: current, adjusted: 'kept' };
    const inRange = Math.min(MAX_RATE, Math.max(MIN_RATE, typed));
    return { value: Math.round(inRange * 100) / 100, adjusted: inRange !== typed ? 'limited' : null };
  }

  // The sources that no clip in any of the lists uses any more. `live` is every
  // source held in memory; `lists` is the sequence plus every undo step's clips.
  function unusedSources(live, lists) {
    const inUse = new Set();
    for (const clips of lists) for (const clip of clips) inUse.add(clip.source);
    return Array.from(live).filter((source) => !inUse.has(source));
  }

  // Whether a new clip of `incoming` bytes fits in memory. `held` is everything
  // in memory, `needed` the part the sequence itself uses (the rest is only kept
  // for undo). 'fits', 'drop-history' (fits once the undo steps are let go) or
  // 'too-large' (does not fit either way, so the undo steps are left alone).
  function room(held, needed, incoming, limit) {
    if (held + incoming <= limit) return 'fits';
    return needed + incoming <= limit ? 'drop-history' : 'too-large';
  }

  const api = {
    used, total, starts, locate, positionOf, trim, startAt, endAt, move, remove, duplicate, outAndBack, grid,
    trimTyped, sameUse, rate, unusedSources, room, SPEEDS, speedOf, withSpeed, isHold, holdAt,
  };
  root.Seq = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

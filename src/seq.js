// Pure sequence logic: a list of clips, each using a range of its source frames,
// forwards or backwards. No browser APIs, so the same file runs in the page
// (classic script) and in node tests. Functions never change their input.
//
// A clip is { frames, first, last, reverse }: `frames` is the source length,
// `first` and `last` are source frame indexes (0-based, inclusive).
(function (root) {
  'use strict';

  const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v)) || 0));

  function used(clip) {
    return clip.last - clip.first + 1;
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
        const k = pos - at;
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
    return starts(clips)[index] + (clip.reverse ? clip.last - f : f - clip.first);
  }

  // Trim with either end; the other end gives way so that first <= last always holds.
  function trim(clip, first, last) {
    let f = clampInt(first, 0, clip.frames - 1);
    let l = clampInt(last, 0, clip.frames - 1);
    if (f > l) {
      if (f !== clip.first) l = f;
      else f = l;
    }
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

  const api = { used, total, starts, locate, positionOf, trim, startAt, endAt, move, remove, duplicate, grid };
  root.Seq = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

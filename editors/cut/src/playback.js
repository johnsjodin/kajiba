// Where the playhead is: while playing, after a click in the strip, and when
// it is set from anywhere. No browser APIs, so the same file runs in the page
// and in node tests.
(function (root) {
  'use strict';

  // A position kept on a frame of a sequence of `count` frames (0 when it is empty).
  // Anything that is no number is the first frame.
  const clamp = (pos, count) => (count ? Math.min(count - 1, Math.max(0, Math.round(pos) || 0)) : 0);

  // Where playback starts: at the frame shown, or from the first frame when the
  // frame shown is the last.
  const startFrom = (pos, count) => (pos >= count - 1 ? 0 : pos);

  // The frame to show `elapsed` milliseconds after playback started at
  // `startPos`, at `fps`, in a sequence of `count` frames: { pos, ended }.
  // Past the end it starts again from the first frame with `loop`, and without
  // it stays on the last frame and has ended.
  function position(startPos, elapsed, fps, count, loop) {
    const pos = startPos + Math.floor((elapsed * fps) / 1000);
    if (pos < count) return { pos, ended: false };
    return loop ? { pos: pos % count, ended: false } : { pos: count - 1, ended: true };
  }

  // The position under a point `x` in the strip, which starts at `left` and is
  // `width` wide; not yet kept inside the sequence (see clamp).
  const stripPos = (x, left, width, count) => Math.floor(((x - left) / width) * count);

  const api = { clamp, startFrom, position, stripPos };
  root.Playback = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

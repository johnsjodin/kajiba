// What playback plays and where the playhead is, as plain numbers. Samples
// unless the name says seconds. No browser APIs, so the same file runs in the
// page (classic script) and in node tests.
(function (root) {
  'use strict';

  // What Play plays. With a selection: the selection, from its start. Without:
  // from the cursor to the end, or from the start when the cursor is at the
  // very end. With `loop` the part (ls to le) goes round until stopped. A sound
  // with loop points (`points`, { start }) and nothing selected goes round as the
  // game plays it: to the end, then round from the loop start.
  // The seconds are what an AudioBufferSourceNode is given: start at `offset`,
  // for `duration` (null when looping), looping between loopStart and loopEnd.
  function plan(sel, cursor, n, sampleRate, loop, points) {
    const ls = sel ? sel.s : (loop && points ? points.start : 0);
    const le = sel ? sel.e : n;
    const from = sel ? ls : (cursor >= n - 1 ? 0 : cursor);
    return {
      from, loop: !!loop, ls, le,
      offset: from / sampleRate,
      duration: loop ? null : (le - from) / sampleRate,
      loopStart: ls / sampleRate,
      loopEnd: le / sampleRate,
    };
  }

  // The sample under the playhead `elapsed` seconds after `playing` started
  // ({ from, loop, ls, le } from plan): past the end of a loop it is back at
  // its start; never past the end of the sound.
  function position(playing, elapsed, sampleRate, n) {
    let pos = playing.from + elapsed * sampleRate;
    if (playing.loop && pos >= playing.le) pos = playing.ls + ((pos - playing.ls) % (playing.le - playing.ls));
    return Math.min(pos, n);
  }

  // The part of s to e that Preview plays: at most `seconds` from s. `cut`
  // says that it is shorter than s to e.
  function previewPart(s, e, sampleRate, seconds) {
    const end = Math.min(e, s + seconds * sampleRate);
    return { s, e: end, cut: end < e };
  }

  // What is played of a channel: never over full level, and silence for what is not a number, as when the song is
  // played (engine/worklet.js). The listening volume comes after this, so it always turns down the loudest there
  // can be. The channel itself is not changed, and mostly it is what is played.
  const safe = (x) => (x > 1 ? 1 : x < -1 ? -1 : x === x ? x : 0);
  const heard = (ch) => (ch.every((x) => x <= 1 && x >= -1) ? ch : ch.map(safe));

  const api = { plan, position, previewPart, heard };
  root.Play = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Cursor and selection as plain data, in samples. No browser APIs, so the same
// file runs in the page (classic script) and in node tests. Functions never
// change their input.
//
// A place is { sel, head, cursor }: `sel` is { s, e } with s < e, or null when
// nothing is selected; `head` says which end of the selection moves with Shift
// ('s' or 'e'), the other end being the anchor; `cursor` is where playback
// starts when nothing is selected.
(function (root) {
  'use strict';

  const clamp = (sample, len) => Math.max(0, Math.min(len, Math.round(sample)));

  // The end that stays put, and the end that moves; both are the cursor when nothing is selected.
  const anchor = (place) => (place.sel ? (place.head === 's' ? place.sel.e : place.sel.s) : place.cursor);
  const moving = (place) => (place.sel ? (place.head === 's' ? place.sel.s : place.sel.e) : place.cursor);

  // The selection from an anchor to another sample; none when they meet.
  function between(from, to) {
    return {
      sel: to === from ? null : { s: Math.min(from, to), e: Math.max(from, to) },
      head: to < from ? 's' : 'e',
    };
  }

  // Shift + click, Shift + arrow: the moving end goes to `sample`, the anchor
  // stays. Crossing the anchor turns the selection around it.
  function extendTo(place, sample, len) {
    const from = anchor(place);
    const next = between(from, clamp(sample, len));
    return { sel: next.sel, head: next.head, cursor: next.sel ? next.sel.s : from };
  }

  // A plain click or arrow: nothing selected, the cursor at `sample`.
  function cursorTo(sample, len) {
    return { sel: null, head: 'e', cursor: clamp(sample, len) };
  }

  // An arrow key: dir is -1 or 1, step the distance in samples. With Shift the
  // selection grows or shrinks; without, a selection collapses to the edge on
  // that side (as in a text field) and a bare cursor takes one step.
  function arrow(place, dir, step, shift, len) {
    if (shift) return extendTo(place, moving(place) + dir * step, len);
    if (place.sel) return cursorTo(dir < 0 ? place.sel.s : place.sel.e, len);
    return cursorTo(place.cursor + dir * step, len);
  }

  // What a tool works on: the selection, or the whole sound of `len` samples.
  const range = (sel, len) => (sel ? { s: sel.s, e: sel.e } : { s: 0, e: len });

  // The place after an edit that made the sound `len` samples long. The edit
  // may give a new selection and cursor (`result.sel`, `result.cursor`); what
  // it leaves out stays, and the cursor is never past the new end.
  function afterEdit(place, result, len) {
    return {
      sel: result.sel === undefined ? place.sel : result.sel,
      head: 'e',
      cursor: Math.min(result.cursor === undefined ? place.cursor : result.cursor, len),
    };
  }

  const api = { anchor, moving, between, extendTo, cursorTo, arrow, range, afterEdit };
  root.Sel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

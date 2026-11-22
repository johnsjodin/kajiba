// The Length tool's numbers: a new length for the selection, given as a percent
// or as seconds. No browser APIs, so the same file runs in the page (classic
// script) and in node tests. Functions never change their input.
//
// Percent is shown with one decimal, so seconds worked out through it would be
// off. The seconds that were typed are therefore remembered as
// { seconds, base }: `base` is the length in seconds of the selection they were
// typed against, and `seconds` is null when Percent or the slider was used last.
(function (root) {
  'use strict';

  const MIN_FACTOR = 0.1;
  const MAX_FACTOR = 10;

  const none = (base) => ({ seconds: null, base });

  // What was typed in Seconds; not a length when it is empty, zero or negative.
  function typed(text, base) {
    const seconds = Number(text);
    return { seconds: seconds > 0 && base > 0 ? seconds : null, base };
  }

  // Typed seconds belong to the selection they were typed against: another
  // selection or another file drops them.
  function refresh(memory, base) {
    return memory.seconds !== null && memory.base !== base ? none(base) : memory;
  }

  // Whether a refresh (the selection may have changed) has to write the boxes
  // again: only when the length they were worked out for is another one. With
  // the same length they already agree, and Seconds may hold text being typed
  // ("0" on the way to "0.5") that a rewrite would replace.
  const stale = (memory, base) => memory.base !== base;

  // The factor to stretch by: from the typed seconds when there are any, exactly; else from Percent.
  function factor(memory, percentText, base) {
    return memory.seconds !== null ? memory.seconds / base : Number(percentText) / 100;
  }

  const allowed = (f) => f >= MIN_FACTOR && f <= MAX_FACTOR;

  // What the other box shows.
  const percentOf = (seconds, base) => Math.round((seconds / base) * 1000) / 10;
  const secondsOf = (percent, base) => ((base * percent) / 100).toFixed(3);

  // The shortest and longest length allowed for a selection, in seconds.
  const range = (base) => ({ min: (base * MIN_FACTOR).toFixed(3), max: (base * MAX_FACTOR).toFixed(3) });

  // The whole sound, in samples, once a selection of `span` samples out of
  // `total` has been given `factor` times its length.
  const lengthAfter = (total, span, factor) => total - span + Math.max(1, Math.round(span * factor));

  // The longest the sound gets while the selection's pitch is moved by
  // `semitones`: the selection is first stretched by the pitch ratio and then
  // resampled back to its own length.
  const pitchPeak = (total, span, semitones) => lengthAfter(total, span, Math.max(1, Math.pow(2, semitones / 12)));

  const api = { none, typed, refresh, stale, factor, allowed, percentOf, secondsOf, range, lengthAfter, pitchPeak };
  root.Len = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

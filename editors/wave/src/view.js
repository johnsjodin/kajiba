// The part of the sound that is in view, as plain data: { start, spp }, the
// sample at the left edge and the samples per CSS pixel. `n` is the length of
// the sound in samples and `width` the width of the wave in CSS pixels. No
// browser APIs, so the same file runs in the page (classic script) and in node
// tests. Functions never change their input: they give a new view.
(function (root) {
  'use strict';

  const MIN_SPP = 0.02; // the closest zoom: fifty pixels per sample
  const ZOOM_STEP = 1.25; // one press of + or -, as in Bloom
  const ARROW_PX = 8; // one press of an arrow, in pixels of the view
  const ZOOM_PAD = 0.05; // room on both sides when zooming to a selection
  const ZOOM_SHORTEST = 16; // samples: a shorter selection is zoomed to as if it were this long
  const SHOWS_ALL = 0.999; // a view this close to the whole sound counts as showing all of it
  const SCROLL_MOST = 2000; // the scrollbar is at most this many view widths long
  const RULER_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600];
  const RULER_GAP = 80; // pixels at least between two marks on the ruler

  // The view kept inside the sound: not closer than MIN_SPP, not further out
  // than the whole sound, and not scrolled past either end.
  function clamp(view, n, width) {
    const spp = Math.min(Math.max(view.spp, MIN_SPP), Math.max(n / width, MIN_SPP));
    const start = Math.max(0, Math.min(view.start, n - width * spp));
    return { start, spp };
  }

  // The whole sound in view.
  const fit = (n, width) => clamp({ start: 0, spp: n / width }, n, width);

  // Samples s to e in view, with a little room on both sides.
  function around(s, e, n, width) {
    const span = Math.max(e - s, ZOOM_SHORTEST);
    return clamp({ start: s - span * ZOOM_PAD, spp: (span * (1 + 2 * ZOOM_PAD)) / width }, n, width);
  }

  // The same view if the sample is in it; else one scrolled so that it is in the middle.
  function reveal(view, sample, n, width) {
    const span = width * view.spp;
    if (sample >= view.start && sample <= view.start + span) return view;
    return clamp({ start: sample - span / 2, spp: view.spp }, n, width);
  }

  // Whether the view shows the whole sound.
  const showsAll = (view, n, width) => view.start <= 0 && view.spp >= (n / width) * SHOWS_ALL;

  // The view after the sound changed to `n` samples. One that showed all of
  // the sound before (`wasAll`) still does, so that an echo ringing out past
  // the old end is not left out of view.
  const afterChange = (view, wasAll, n, width) => clamp(wasAll ? { start: view.start, spp: n / width } : view, n, width);

  // Zoomed by `factor` (above 1 is further out) around the pixel x, which
  // keeps showing the same sample.
  function zoomAt(view, x, factor, n, width) {
    const at = view.start + x * view.spp;
    const zoomed = clamp({ start: view.start, spp: view.spp * factor }, n, width);
    return clamp({ start: at - x * zoomed.spp, spp: zoomed.spp }, n, width);
  }

  // + (dir 1) and - (dir -1): one ZOOM_STEP around the sample `focus` (the
  // cursor, or the end of the selection that moves) when it is in view, else
  // around the middle of the view.
  function zoomStep(view, dir, focus, n, width) {
    const x = xOf(view, focus);
    const around = x >= 0 && x <= width ? x : width / 2;
    return zoomAt(view, around, dir > 0 ? 1 / ZOOM_STEP : ZOOM_STEP, n, width);
  }

  // The mouse wheel: deltaY pixels zoom around the pointer at x.
  const wheelZoom = (view, x, deltaY, n, width) => zoomAt(view, x, Math.pow(1.0015, deltaY), n, width);

  // Scrolled sideways by `px` pixels.
  const pan = (view, px, n, width) => clamp({ start: view.start + px * view.spp, spp: view.spp }, n, width);

  // Where a sample is drawn, and which whole sample (within the sound) is under a pixel.
  const xOf = (view, sample) => (sample - view.start) / view.spp;
  const sampleAt = (view, x, n) => Math.max(0, Math.min(n, Math.round(view.start + x * view.spp)));

  // How far an arrow key moves, in samples: eight pixels of the view, one with Ctrl (`fine`).
  const arrowStep = (spp, fine) => Math.max(1, Math.round(spp * (fine ? 1 : ARROW_PX)));

  // The scrollbar under the wave: how wide its content is and where it is scrolled to.
  function scrollbar(view, n, width) {
    const ratio = n ? Math.max(1, n / (width * view.spp)) : 1;
    const content = width * Math.min(ratio, SCROLL_MOST);
    const maxStart = n - width * view.spp;
    return { content, left: maxStart > 0 ? (view.start / maxStart) * (content - width) : 0 };
  }

  // The view the scrollbar asks for when it is dragged to `left` of `maxScroll`;
  // null when there is nothing to scroll.
  function fromScroll(view, left, maxScroll, n, width) {
    const maxStart = n - width * view.spp;
    if (maxScroll <= 0 || maxStart <= 0) return null;
    return { start: (left / maxScroll) * maxStart, spp: view.spp };
  }

  // The marks on the ruler: the step between them in seconds (the shortest
  // that leaves RULER_GAP pixels), and each mark's x and text.
  function ruler(view, sampleRate, width) {
    const secPerPx = view.spp / sampleRate;
    const step = RULER_STEPS.find((s) => s / secPerPx >= RULER_GAP) || RULER_STEPS[RULER_STEPS.length - 1];
    const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    const marks = [];
    const t0 = view.start / sampleRate;
    // A view that cannot be measured would never reach the right edge.
    if (!(secPerPx > 0) || !Number.isFinite(secPerPx) || !Number.isFinite(t0) || !(width >= 0)) return { step, marks };
    for (let t = Math.ceil(t0 / step) * step; ; t += step) {
      const x = (t - t0) / secPerPx;
      if (x > width) break;
      marks.push({ x, text: t.toFixed(decimals) + ' s' });
    }
    return { step, marks };
  }

  const api = {
    MIN_SPP, ZOOM_STEP, clamp, fit, around, reveal, showsAll, afterChange, zoomAt, zoomStep, wheelZoom, pan,
    xOf, sampleAt, arrowStep, scrollbar, fromScroll, ruler,
  };
  root.View = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

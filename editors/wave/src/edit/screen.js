// Edit: the waveform, what is in view, and the mouse on it.
/* global WaveApp, View, Sel */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, pieces, len, place, selectBetween } = App;

  const canvas = $('wave');
  const g = canvas.getContext('2d');
  const wrap = $('wave-wrap');
  const scrollEl = $('scroll');
  const spacerEl = $('scroll-spacer');

  const RULER = 22;
  const BLOCK = 256;
  const EDGE_PX = 6;

  const peakCache = new WeakMap();

  const width = () => canvas.clientWidth || 1;

  // ---------- view ----------

  // The rules are in view.js; this puts the view it gives in place.
  function setView(view) {
    state.view = view;
    syncScrollbar();
  }

  // Scrolls the view so that a sample is in it.
  function reveal(sample) {
    const next = View.reveal(state.view, sample, len(), width());
    if (next !== state.view) setView(next);
  }

  const clampView = () => setView(View.clamp(state.view || View.fit(len(), width()), len(), width()));

  function zoomFit() {
    setView(View.fit(len(), width()));
    draw();
  }

  function zoomTo(s, e) {
    setView(View.around(s, e, len(), width()));
    draw();
  }

  // + and -: dir 1 zooms in, -1 out, around the cursor or the moving end of the selection.
  function zoomStep(dir) {
    setView(View.zoomStep(state.view, dir, Sel.moving(place()), len(), width()));
    draw();
  }

  let syncingScroll = false;
  function syncScrollbar() {
    const bar = View.scrollbar(state.view, len(), width());
    spacerEl.style.width = bar.content + 'px';
    syncingScroll = true;
    scrollEl.scrollLeft = bar.left;
    requestAnimationFrame(() => { syncingScroll = false; });
  }

  scrollEl.addEventListener('scroll', () => {
    if (syncingScroll || !state.doc) return;
    const next = View.fromScroll(state.view, scrollEl.scrollLeft, scrollEl.scrollWidth - scrollEl.clientWidth, len(), width());
    if (!next) return;
    state.view = next;
    draw();
  });

  const sampleToX = (s) => View.xOf(state.view, s);
  const xToSample = (x) => View.sampleAt(state.view, x, len());

  // ---------- drawing ----------

  function peaksFor(ch) {
    let p = peakCache.get(ch);
    if (!p) {
      const nb = Math.ceil(ch.length / BLOCK);
      const lo = new Float32Array(nb);
      const hi = new Float32Array(nb);
      for (let b = 0; b < nb; b++) {
        let mn = Infinity;
        let mx = -Infinity;
        const end = Math.min(ch.length, (b + 1) * BLOCK);
        for (let i = b * BLOCK; i < end; i++) {
          const v = ch[i];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
        lo[b] = mn;
        hi[b] = mx;
      }
      p = { lo, hi };
      peakCache.set(ch, p);
    }
    return p;
  }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (state.doc) clampView();
    draw();
  }

  // The theme's colours that are drawn with, read at once for each drawing.
  // And the font, the suite's as in Compose's ruler.
  const COLOURS = { panel: '--panel', muted: '--muted', border: '--border', wave: '--wave', selection: '--selection', accent: '--accent', cursor: '--cursor', playhead: '--playhead', font: '--font' };
  function coloursNow() {
    const style = getComputedStyle(document.documentElement), out = {};
    for (const [name, property] of Object.entries(COLOURS)) out[name] = style.getPropertyValue(property).trim();
    return out;
  }

  function drawRuler(c, W, colours) {
    c.fillStyle = colours.panel;
    c.fillRect(0, 0, W, RULER);
    c.fillStyle = colours.muted;
    c.strokeStyle = colours.border;
    c.font = '11px ' + colours.font;
    c.textBaseline = 'middle';
    for (const { x, text } of View.ruler(state.view, state.doc.sr, W).marks) {
      c.beginPath();
      c.moveTo(Math.round(x) + 0.5, RULER - 6);
      c.lineTo(Math.round(x) + 0.5, RULER);
      c.stroke();
      c.fillText(text, x + 4, RULER / 2);
    }
  }

  function drawChannel(c, ch, top, h, W, colours) {
    const { start, spp } = state.view;
    const mid = top + h / 2;
    const amp = h / 2 - 3;
    c.strokeStyle = colours.border;
    c.beginPath();
    c.moveTo(0, Math.round(mid) + 0.5);
    c.lineTo(W, Math.round(mid) + 0.5);
    c.stroke();

    c.strokeStyle = colours.wave;
    c.fillStyle = colours.wave;
    const n = ch.length;

    if (spp < 1) {
      // Zoomed in past one sample per pixel: draw a line through the samples.
      const i0 = Math.max(0, Math.floor(start) - 1);
      const i1 = Math.min(n - 1, Math.ceil(start + W * spp) + 1);
      c.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = (i - start) / spp;
        const y = mid - ch[i] * amp;
        if (i === i0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
      if (spp < 0.2) {
        for (let i = i0; i <= i1; i++) c.fillRect((i - start) / spp - 1.5, mid - ch[i] * amp - 1.5, 3, 3);
      }
      return;
    }

    const pk = spp >= BLOCK ? peaksFor(ch) : null;
    for (let x = 0; x < W; x++) {
      const s0 = Math.floor(start + x * spp);
      const s1 = Math.min(n, Math.max(s0 + 1, Math.floor(start + (x + 1) * spp)));
      if (s0 >= n) break;
      let mn = Infinity;
      let mx = -Infinity;
      if (pk) {
        const b1 = Math.min(pk.lo.length, Math.ceil(s1 / BLOCK));
        for (let b = Math.floor(s0 / BLOCK); b < b1; b++) {
          if (pk.lo[b] < mn) mn = pk.lo[b];
          if (pk.hi[b] > mx) mx = pk.hi[b];
        }
      } else {
        for (let i = Math.max(0, s0); i < s1; i++) {
          const v = ch[i];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      if (mn > mx) continue;
      const y0 = mid - mx * amp;
      const y1 = mid - mn * amp;
      c.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }

  // The ruler and the wave stay as they are while the sound plays, so they are drawn into a canvas of their own when what
  // they show changes, and each frame only copies it (review 2026-12-06, 3.1: the whole wave was drawn on each frame).
  const layer = document.createElement('canvas');
  const lg = layer.getContext('2d');
  let drawn = null; // what the layer shows (and nothing when no sound is shown, so that a closed one is let go)
  function waveLayer(W, H, dpr, colours) {
    const shows = [state.doc, state.view.start, state.view.spp, canvas.width, canvas.height, W, H, dpr, colours.panel, colours.muted, colours.border, colours.wave, colours.font];
    if (drawn && shows.every((one, i) => one === drawn[i])) return layer;
    drawn = shows;
    layer.width = canvas.width;
    layer.height = canvas.height;
    lg.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawRuler(lg, W, colours);
    const { chs } = state.doc, h = (H - RULER) / chs.length;
    chs.forEach((ch, c) => drawChannel(lg, ch, RULER + c * h, h, W, colours));
    return layer;
  }

  function vline(x, color, H) {
    g.strokeStyle = color;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, 0);
    g.lineTo(Math.round(x) + 0.5, H);
    g.stroke();
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    // All of it, in its own pixels: W and H are whole CSS pixels, and the canvas can end in a part of one (633.33 at 150 %),
    // whose last row was left half cleared, with a trail of the cursor before in it (2026-12-06).
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!state.doc) {
      drawn = null;
      return;
    }
    const colours = coloursNow();

    // The selection under the wave (and below the ruler), then the wave, then the lines.
    if (state.sel) {
      const x0 = Math.max(0, sampleToX(state.sel.s));
      const x1 = Math.min(W, sampleToX(state.sel.e));
      if (x1 > x0) {
        g.fillStyle = colours.selection;
        g.fillRect(x0, RULER, x1 - x0, H - RULER);
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0); // pixel for pixel
    g.drawImage(waveLayer(W, H, dpr, colours), 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The loop points (docs/wave-loop.md): a bar along the foot of the ruler from where the sound goes round from to its end,
    // with a mark across the ruler at each end.
    const { loop } = state.doc;
    if (loop) {
      const from = sampleToX(loop.start), to = sampleToX(len()), x0 = Math.max(0, from), x1 = Math.min(W, to);
      g.fillStyle = colours.accent;
      if (x1 > x0) g.fillRect(x0, RULER - 3, x1 - x0, 3);
      for (const x of [from, to]) if (x >= -1 && x <= W + 1) g.fillRect(Math.min(W - 2, Math.max(0, Math.round(x) - 1)), 0, 2, RULER);
    }
    if (state.sel) {
      vline(sampleToX(state.sel.s), colours.accent, H);
      vline(sampleToX(state.sel.e), colours.accent, H);
    } else {
      vline(sampleToX(state.cursor), colours.cursor, H);
    }
    // The pieces Find pieces found: a bar under the ruler over each one.
    const found = pieces();
    if (found) {
      g.fillStyle = colours.cursor;
      for (const p of found) {
        const x0 = Math.max(0, sampleToX(p.s));
        const x1 = Math.min(W, sampleToX(p.e));
        if (x1 > x0) g.fillRect(x0, RULER, Math.max(2, x1 - x0), 4);
      }
    }
    const ph = App.playheadSample();
    if (ph !== null) vline(sampleToX(ph), colours.playhead, H);
  }

  // ---------- mouse ----------

  let drag = null; // { anchor, moved, x0 }

  // Shows a place worked out by sel.js, with the end that moved in view.
  function goTo(next) {
    Object.assign(state, next);
    reveal(Sel.moving(next));
    App.updateUi();
    draw();
  }

  const selectTo = (sample) => goTo(Sel.extendTo(place(), sample, len()));
  const moveCursor = (sample) => goTo(Sel.cursorTo(sample, len()));

  function edgeAt(x) {
    if (!state.sel) return null;
    if (Math.abs(x - sampleToX(state.sel.s)) <= EDGE_PX) return 's';
    if (Math.abs(x - sampleToX(state.sel.e)) <= EDGE_PX) return 'e';
    return null;
  }

  const localX = (ev) => ev.clientX - canvas.getBoundingClientRect().left;

  canvas.addEventListener('pointerdown', (ev) => {
    if (!state.doc || ev.button !== 0) return;
    // A mouse click takes the focus from a field, so the keys go to the sound
    // again, but does not put it on the waveform: only Tab shows its focus ring.
    ev.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const x = localX(ev);
    const edge = edgeAt(x);
    // Dragging an edge keeps the opposite edge as the anchor.
    const extend = ev.shiftKey && !edge; // Shift + click: from the anchor to here, no drag needed
    const anchor = edge === 's' ? state.sel.e : edge === 'e' ? state.sel.s : extend ? Sel.anchor(place()) : xToSample(x);
    drag = { anchor, moved: !!edge || extend, x0: x };
    canvas.setPointerCapture(ev.pointerId);
    if (extend) {
      selectBetween(anchor, xToSample(x));
      App.updateUi();
      draw();
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!state.doc) return;
    const x = localX(ev);
    if (!drag) {
      canvas.style.cursor = edgeAt(x) ? 'ew-resize' : 'crosshair';
      return;
    }
    if (!drag.moved && Math.abs(x - drag.x0) < 3) return;
    drag.moved = true;
    selectBetween(drag.anchor, xToSample(x));
    App.updateUi();
    draw();
  });

  // A drag the system took away (a dialog, Alt+Tab) ends where it was, so the
  // next hover does not go on selecting.
  const dropDrag = () => { drag = null; };
  canvas.addEventListener('pointercancel', dropDrag);
  // (After a pointerup the capture is let go too, but drag is already null then.)
  canvas.addEventListener('lostpointercapture', dropDrag);

  canvas.addEventListener('pointerup', (ev) => {
    if (!drag) return;
    const wasClick = !drag.moved;
    drag = null;
    if (wasClick) {
      state.sel = null;
      state.cursor = xToSample(localX(ev));
      const wasPlaying = !!state.playing;
      App.updateUi();
      draw();
      if (wasPlaying) App.play();
    } else if (state.sel) {
      state.cursor = state.sel.s;
      App.updateUi();
    }
  });

  canvas.addEventListener('dblclick', () => {
    if (!state.doc) return;
    selectBetween(0, len());
    App.updateUi();
    draw();
  });

  canvas.addEventListener('wheel', (ev) => {
    if (!state.doc) return;
    ev.preventDefault();
    const sideways = ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY);
    setView(sideways ? View.pan(state.view, ev.deltaX || ev.deltaY, len(), width())
      : View.wheelZoom(state.view, localX(ev), ev.deltaY, len(), width()));
    draw();
  }, { passive: false });

  Object.assign(App, {
    canvas, wrap, width, setView, clampView, zoomFit, zoomTo, zoomStep, resizeCanvas, draw, goTo, selectTo,
    moveCursor,
  });
})();

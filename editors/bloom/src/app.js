/* global Layers, Geom, Values, Undo, Adjust, Select, Matte, Filters, Work, Batch, Mask, Keys, BLOOM_KEYS, BloomKeys, BloomProject, BloomCopies, KajibaProject, KajibaLeave, KajibaRecover, KajibaPrints, Session, NumberBox */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const view = $('view');
  const g = view.getContext('2d');
  const wrap = $('view-wrap');

  const HISTORY_BYTES = 512 * 1024 * 1024; // pixel snapshots kept for undo
  const HISTORY_STEPS = 100;
  const FIT_MARGIN = 16;
  const WHEEL_STEP = 1.15;
  const BUTTON_STEP = 1.25;
  const BRUSH_STEP = 1.2;                  // [ and ], and Alt+wheel: about a fifth
  const STAMP_SPACING = 0.1;               // of the brush size
  // Also the names of the tools' actions in the shortcut table (src/keys.js).
  const TOOLS = ['brush', 'bucket', 'eraser', 'pipette', 'move', 'select', 'lasso', 'wand', 'spot', 'crop'];
  // The tool groups of the toolbar (John, 2026-11-22: tools that go together
  // in one drop-down): the group's button holds the tool last picked of it.
  // Spots (src/spots.js) is a selection that SAM 3 makes, with a line each.
  const TOOL_GROUPS = { paint: ['brush', 'bucket'], select: ['select', 'lasso', 'wand', 'spot'] };
  const groupLast = { paint: 'brush', select: 'select' };
  const TOOL_MORE = ['more-paint', 'more-select']; // the groups' drop-downs
  // A group button's hover text names the tool it shows and that tool's key (L3).
  const groupTitle = (group) => {
    const tool = groupLast[group];
    const others = TOOL_GROUPS[group].map((t) => $('tool-' + t).textContent).join(', ');
    return $('tool-' + tool).title + '. The arrow shows ' + others;
  };
  const arrowOf = (moreId) => $(moreId.replace('more-', 'arrow-')); // a drop-down's summary
  // A group button shows the icon of the tool it stands for (shared/icons.css).
  const TOOL_ICONS = { brush: 'ic-paint-brush', bucket: 'ic-paint-bucket', select: 'ic-selection', lasso: 'ic-lasso', wand: 'ic-magic-wand', spot: 'ic-cursor-click' };
  const groupOf = (tool) => Object.keys(TOOL_GROUPS).find((g) => TOOL_GROUPS[g].includes(tool)) || null;

  // The document is state.doc (see layers.js). Each layer's pixels are a canvas
  // of the document's size in state.pix, and state.snaps holds a copy of each as
  // of the last finished action; those copies are what the undo history shares.
  const state = {
    doc: null,
    pix: new Map(),
    snaps: new Map(),
    history: Undo.create(HISTORY_BYTES, HISTORY_STEPS),
    name: 'image',
    source: null,     // the file the picture was opened from, kept in the project (never copied in)
    tool: 'brush',
    color: '#000000',
    view: { zoom: 1, x: 0, y: 0 },
    crop: null,
    sel: null,        // the selection: { rings, feather } (see select.js; a rectangle or lasso is one ring), or null
    savedEntry: null, // the history entry that was last opened, saved or copied out
    outEntry: null,   // the one that was only exported or copied out: its layers are in no project, so a crash would take them
    pointer: null,   // where the pointer is over the view, in screen pixels
    busy: false,
  };

  let drag = null;        // the pointer action in progress; kept here, not in pointer capture
  let spaceDown = false;
  let peek = false;       // the view leaves the active layer out, for a look at what is under it
  let fitted = true;      // the view still shows the whole image, so it follows the window's size
  let compDirty = true;
  let renderQueued = false;
  let scaleShown = '';
  const comp = document.createElement('canvas');
  const strokeBuf = document.createElement('canvas');
  const strokeMask = document.createElement('canvas');
  let stampCache = { key: '', canvas: null };
  let checker = null;

  // Said first in the next status line, when shown light and colour changes
  // were applied on the way into another action.
  let statusPrefix = '';

  // An error is told by a word as well as by colour. The line is Edit's: while Generate shows, the bar has Generate's own, and
  // Edit's comes back with Edit (showStatus, from src/generate.js).
  let editLine = { text: $('status').textContent, isError: false };
  function setStatus(text, isError) {
    editLine = { text: statusPrefix + (isError ? 'Error: ' : '') + text, isError: !!isError };
    statusPrefix = '';
    if (!generating()) showStatus();
    // An error goes into Bloom's error log too (Help > Error log, shared/help-menu.js).
    if (isError && window.KajibaErrorLog) window.KajibaErrorLog.report('Edit: ' + text);
  }
  // Something a number box would not take (shared/number-box.js).
  NumberBox.hear(window, (text) => { if (!generating()) setStatus(text); }, () => $('status').textContent);
  function showStatus() {
    setText('status', editLine.text);
    $('status').title = editLine.text; // it is one line, so a long one is cut
    $('status').classList.toggle('error', editLine.isError);
  }

  function setBusy(busy) {
    state.busy = busy;
    renderAll();
  }

  // ---------- pixels ----------

  function makeCanvas(width, height) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }

  function copyCanvas(source) {
    const c = makeCanvas(source.width, source.height);
    c.getContext('2d').drawImage(source, 0, 0);
    return c;
  }

  const snapshot = (canvas) => ({ canvas: copyCanvas(canvas), bytes: canvas.width * canvas.height * 4 });
  const activeCanvas = () => state.pix.get(state.doc.active);

  // A layer called Mask is an inpainting mask (New mask layer makes one): what is painted on it is what Inpaint redoes, and it is
  // never part of the picture Refine sends.
  const isMaskLayer = (layer) => layer.name === 'Mask';

  // Every visible layer drawn in order, each with its opacity and blend mode.
  function drawLayers(ctx) {
    for (const layer of state.doc.layers) {
      if (!layer.visible || layer.opacity <= 0 || (peek && layer.id === state.doc.active)) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = layer.blend;
      ctx.drawImage(state.pix.get(layer.id), 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  const refineListeners = []; // src/refine.js's, told after anything changes in Edit (renderControls)
  const overlays = [];        // drawn over the picture by renderView (ImageEditor.spots.draw)
  let spotClick = null;       // what a click with the Spots tool does (ImageEditor.spots.onClick)
  // Which picture is open: one more for each picture opened (and for an undo back to another), so that a result made from one is
  // never put on the next of the same size (UX review 2026-12-09-2, M1).
  let pictureSerial = 0;
  // One more for every step, undo and redo: Image > Upscale (src/upscale.js) makes the image again from copies taken when it started,
  // so a change made meanwhile would be lost (code review 2026-12-10-code-hires, 1).
  let pictureChanges = 0;
  // The merged image, rebuilt only when something changed.
  function composite() {
    if (compDirty) {
      if (comp.width !== state.doc.width || comp.height !== state.doc.height) {
        comp.width = state.doc.width;
        comp.height = state.doc.height;
      }
      const ctx = comp.getContext('2d');
      ctx.clearRect(0, 0, comp.width, comp.height);
      drawLayers(ctx);
      compDirty = false;
    }
    return comp;
  }

  function touch() {
    compDirty = true;
    requestRender();
  }

  // ---------- history ----------

  // Records the state after an action. `changed` lists the layers whose pixels
  // changed, or is 'all'.
  function commit(label, changed, extra) {
    let ids = changed === 'all' ? state.doc.layers.map((layer) => layer.id) : changed;
    pictureChanges++;
    peek = false;
    droppedAdjust = null;
    // Light and colour changes that were still only shown become part of this
    // step, so that what is on screen and what is recorded never part ways.
    // The actions apply them as a step of their own first (begin()), so this
    // net should never catch anything. It cannot redraw them itself: the
    // caller may already have rebuilt the layer's canvas.
    if (adjust) {
      const { layerId: id, kind } = adjust;
      adjust = null;
      stopWorker();
      SHOWN[kind].reset();
      if (Layers.get(state.doc, id) && !ids.includes(id)) ids = ids.concat([id]);
    }
    if (xform) {
      const id = xform.layerId;
      xform = null;
      if (Layers.get(state.doc, id) && !ids.includes(id)) ids = ids.concat([id]);
    }
    for (const id of ids) state.snaps.set(id, snapshot(state.pix.get(id)));
    for (const id of Array.from(state.snaps.keys())) {
      if (!Layers.get(state.doc, id)) state.snaps.delete(id);
    }
    for (const id of Array.from(state.pix.keys())) {
      if (!Layers.get(state.doc, id)) state.pix.delete(id);
    }
    record(Undo.push, label, extra);
  }

  // The state as it is now in the history: a step of its own (Undo.push), or in place of the one shown now (Undo.amend).
  function record(how, label, extra) {
    const snaps = new Map(state.snaps);
    const before = state.history;
    state.history = how(before, {
      label,
      state: { doc: state.doc, snaps, name: state.name, source: state.source, ...(extra || {}) },
      items: Array.from(snaps.values()).map((snap) => ({ key: snap, bytes: snap.bytes })),
    });
    for (const snap of Undo.dropped(before, state.history)) snap.canvas.width = 0; // gives the memory back now
    compDirty = true;
    renderAll();
  }

  function restore(entry) {
    const was = state.doc;
    pictureChanges++;
    adjust = null;
    stopWorker();
    xform = null;
    peek = false;
    droppedAdjust = null;
    for (const kind of Object.values(SHOWN)) kind.reset();
    const s = entry.state;
    // Back on another image: the background colour is guessed from its border
    // again, not taken over from the image that was open.
    if (was && s.name !== state.name) {
      matteAuto = true;
      pictureSerial++; // and Refine's results are another picture's (src/refine.js)
    }
    // A selection belongs to an image of one size.
    if (was && (was.width !== s.doc.width || was.height !== s.doc.height)) state.sel = null;
    for (const layer of s.doc.layers) {
      const snap = s.snaps.get(layer.id);
      if (state.snaps.get(layer.id) !== snap || !state.pix.has(layer.id)) state.pix.set(layer.id, copyCanvas(snap.canvas));
    }
    for (const id of Array.from(state.pix.keys())) {
      if (!Layers.get(s.doc, id)) state.pix.delete(id);
    }
    // The layer being worked on stays the active one when the step has it too. One that the step brings back (Redo of a Refine, Undo
    // of a Delete) is the active one, as when it was added: H compares it, and a stroke goes on it (UX review 2026-12-13-5, L4).
    state.doc = was && Layers.get(was, s.doc.active) ? Layers.setActive(s.doc, was.active) : s.doc;
    state.name = s.name;
    state.source = s.source || null;
    state.snaps = new Map(s.snaps);
    state.crop = null;
    compDirty = true;
    if (!was || was.width !== s.doc.width || was.height !== s.doc.height) fit();
    renderAll();
  }

  function undo() {
    if (state.busy || drag) return;
    // Changes that are only shown so far are the latest thing done: undo drops them.
    if (adjust) {
      dropAdjust();
      return;
    }
    if (xformActive()) {
      dropTransform();
      return;
    }
    dropTransform(true);
    if (!Undo.canUndo(state.history)) return;
    const undone = Undo.current(state.history);
    state.history = Undo.undo(state.history);
    restore(Undo.current(state.history));
    if (outpainted.has(undone)) outpainted.get(undone).undo();
    // A step that moved the selection along puts it back where it was.
    if (undone.state.selBefore && state.doc.width === undone.state.doc.width && state.doc.height === undone.state.doc.height) {
      state.sel = undone.state.selBefore;
      renderAll();
    }
    setStatus(followProject('Undid: ' + undone.label, Session.projectUndone(undone.state, project())));
  }

  // After an undo or redo across Open project, the project goes with the
  // picture (shared/session.js); gives the status line, saying so when it moved.
  function followProject(label, after) {
    const before = project();
    if (after !== before) {
      KajibaProject.setCurrent(after);
      renderAll();
    }
    return Session.saidAfter(label, before, after);
  }

  function redo() {
    // Changes that were just dropped come back first, also beside those of the
    // other group that are still shown; no step is redone over shown changes.
    if (state.busy || drag || xformActive() || (adjust && !droppedAdjust)) return;
    dropTransform(true);
    if (droppedAdjust && bringBackAdjust()) return;
    if (adjust || !Undo.canRedo(state.history)) return;
    state.history = Undo.redo(state.history);
    const redone = Undo.current(state.history);
    restore(redone);
    if (outpainted.has(redone)) outpainted.get(redone).redo();
    if (redone.state.selAfter) {
      state.sel = redone.state.selAfter;
      renderAll();
    }
    setStatus(followProject('Redid: ' + redone.label, Session.projectRedone(redone.state, project())));
  }

  // ---------- view ----------

  function fit() {
    if (!state.doc) return;
    state.view = Geom.fitView(state.doc.width, state.doc.height, wrap.clientWidth, wrap.clientHeight, FIT_MARGIN);
    fitted = true;
    requestRender();
  }

  function zoomBy(factor, px, py) {
    if (!state.doc) return;
    fitted = false;
    const x = px === undefined ? wrap.clientWidth / 2 : px;
    const y = py === undefined ? wrap.clientHeight / 2 : py;
    state.view = Geom.zoomAt(state.view, factor, x, y);
    requestRender();
  }

  function zoomTo(zoom) {
    if (!state.doc) return;
    fitted = false;
    state.view = Geom.zoomTo(state.view, zoom, wrap.clientWidth / 2, wrap.clientHeight / 2);
    requestRender();
  }

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderView();
    });
  }

  // A colour of the editor's theme (shared/theme.css, Forge) for what is drawn on a
  // canvas, which CSS cannot reach. The stand-in browser of the tests has no styles
  // and gets the grey given.
  function themeColour(name, fallback) {
    const root = document.documentElement;
    const value = root && typeof getComputedStyle === 'function' ? getComputedStyle(root).getPropertyValue(name).trim() : '';
    return value || fallback;
  }

  function checkerPattern() {
    if (!checker) {
      const tile = makeCanvas(16, 16);
      const t = tile.getContext('2d');
      t.fillStyle = themeColour('--hover', '#3a3a3a');
      t.fillRect(0, 0, 16, 16);
      t.fillStyle = themeColour('--panel-2', '#2b2b2b');
      t.fillRect(0, 0, 8, 8);
      t.fillRect(8, 8, 8, 8);
      checker = g.createPattern(tile, 'repeat');
    }
    return checker;
  }

  const brushSize = () => Values.number($('brush-size').value, 1, 500, 24);
  const brushHardness = () => Values.number($('brush-hardness').value, 0, 100, 80) / 100;
  const brushOpacity = () => Values.number($('brush-opacity').value, 1, 100, 100) / 100;

  // What the pointer over the picture looks like with the Brush or the Eraser:
  // 'paint' (the system cursor hidden; renderView draws the ring and a cross
  // in its middle, so the two can never part, as Windows' own crosshair sat a
  // pixel off at 150 %), 'forbidden' where a stroke would change nothing
  // (Select.paints: outside the selection, a hidden layer), or '' for any other tool.
  function brushCursor() {
    const painting = (state.tool === 'brush' || state.tool === 'eraser' || state.tool === 'bucket') && !!state.doc;
    if (!painting || spaceDown || (drag && drag.kind === 'pan') || !state.pointer) return '';
    const paints = Select.paints(state.sel, imagePoint(state.pointer), Layers.activeLayer(state.doc).visible);
    // The Bucket keeps the crosshair where it fills, and is not-allowed where it would not (M4).
    if (state.tool === 'bucket') return paints ? '' : 'forbidden';
    return paints ? 'paint' : 'forbidden';
  }

  function showCursor() {
    view.className = [spaceDown ? 'pan' : '', drag && drag.kind === 'pan' ? 'panning' : '', 'tool-' + state.tool, brushCursor()].join(' ').trim();
  }

  function renderView() {
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (view.width !== pw || view.height !== ph) {
      view.width = pw;
      view.height = ph;
    }
    // All of it, in its own pixels: w and h are whole CSS pixels, and the canvas can end in a part of one (in a smaller
    // window Kajiba draws its pages smaller), which was otherwise left half cleared (2026-12-06).
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, view.width, view.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    $('ro-zoom').textContent = state.doc ? Math.round(state.view.zoom * 100) + '%' : '-';
    if (!state.doc) return;

    const { zoom, x, y } = state.view;
    const dw = state.doc.width * zoom;
    const dh = state.doc.height * zoom;
    g.fillStyle = checkerPattern();
    g.fillRect(x, y, dw, dh);
    g.imageSmoothingEnabled = zoom < 2;
    g.imageSmoothingQuality = 'high';
    g.drawImage(composite(), x, y, dw, dh);
    // A thin line around the image, so the edge of a transparent one can be seen.
    g.lineWidth = 1;
    g.strokeStyle = themeColour('--control-border', '#808080');
    g.strokeRect(Math.round(x) - 0.5, Math.round(y) - 0.5, Math.round(dw) + 1, Math.round(dh) + 1);

    if (state.crop) {
      const c = state.crop;
      const cx = x + c.x * zoom;
      const cy = y + c.y * zoom;
      const cw = c.width * zoom;
      const ch = c.height * zoom;
      g.fillStyle = 'color-mix(in srgb, ' + themeColour('--stage', '#000') + ' 70%, transparent)'; // a canvas takes color-mix
      g.beginPath();
      g.rect(x, y, dw, dh);
      g.rect(cx, cy, cw, ch);
      g.fill('evenodd');
      g.lineWidth = 1;
      g.strokeStyle = '#000';
      g.strokeRect(cx - 0.5, cy - 0.5, cw + 1, ch + 1);
      g.setLineDash([5, 5]);
      g.strokeStyle = '#fff';
      g.strokeRect(cx - 0.5, cy - 0.5, cw + 1, ch + 1);
      g.setLineDash([]);
    }

    if (state.sel) drawSelection(g);
    // What others draw over the picture (src/spots.js: the spots), in CSS pixels as the rest.
    for (const fn of overlays) fn(g, state.view);

    if (brushCursor() === 'paint') drawBrushCursor(dpr, Math.max(1, (brushSize() * zoom) / 2));
  }

  // The brush's ring and a small cross in its middle, in screen pixels and
  // both round one centre: the middle of the screen pixel under the pointer,
  // so the cross's lines are one pixel wide and sharp. White over black, to
  // show on any picture.
  function drawBrushCursor(dpr, radius) {
    const cx = Math.floor(state.pointer.x * dpr) + 0.5;
    const cy = Math.floor(state.pointer.y * dpr) + 0.5;
    const r = radius * dpr;
    const arm = Math.round(5 * dpr);
    const cross = (c) => {
      c.moveTo(cx - arm, cy);
      c.lineTo(cx + arm + 1, cy);
      c.moveTo(cx, cy - arm);
      c.lineTo(cx, cy + arm + 1);
    };
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    cross(g);
    g.stroke();
    g.lineWidth = 1;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    cross(g);
    g.stroke();
    g.restore();
  }

  // ---------- panels ----------

  const blendLabel = (mode) => {
    if (mode === 'source-over') return 'Normal';
    const words = mode.replace(/-/g, ' ').replace('color', 'colour');
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  const megabytes = (bytes) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB';

  function layerInfo(layer) {
    const parts = [Math.round(layer.opacity * 100) + '%'];
    if (layer.blend !== 'source-over') parts.push(blendLabel(layer.blend));
    if (!layer.visible) parts.push('hidden');
    if (peek && layer.id === state.doc.active) parts.push('left out while comparing');
    return parts.join(', ');
  }

  function renderLayerList() {
    const list = $('layer-list');
    // The list is rebuilt, so the focus is handed to the same layer's new element.
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const refocus = focused ? { id: String(focused.dataset.layer), tag: focused.tagName } : null;
    list.textContent = '';
    if (!state.doc) return;
    // Top of the stack first, the way it is seen.
    for (const layer of state.doc.layers.slice().reverse()) {
      const item = document.createElement('li');
      item.classList.toggle('hidden-layer', !layer.visible);
      const show = document.createElement('input');
      show.type = 'checkbox';
      show.checked = layer.visible;
      show.disabled = state.busy;
      show.title = 'Show or hide this layer';
      show.setAttribute('aria-label', 'Show ' + layer.name);
      show.addEventListener('change', () => {
        settlePending(true);
        state.doc = Layers.set(state.doc, layer.id, { visible: show.checked });
        commit(show.checked ? 'Show layer' : 'Hide layer', []);
        setStatus((show.checked ? 'Showing ' : 'Hid ') + layer.name);
      });
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = state.busy;
      if (layer.id === state.doc.active) button.setAttribute('aria-current', 'true');
      const name = document.createElement('span');
      name.className = 'layer-name';
      name.textContent = layer.name;
      const info = document.createElement('span');
      info.className = 'layer-info';
      info.textContent = layerInfo(layer);
      button.append(name, info);
      button.title = layer.name;
      button.addEventListener('click', () => {
        if (layer.id !== state.doc.active) {
          settlePending(true);
          droppedAdjust = null;
          peek = false;
          compDirty = true;
        }
        // Which layer is active is not an undo step of its own; it travels with the next one.
        state.doc = Layers.setActive(state.doc, layer.id);
        renderAll();
        setStatus('Active layer: ' + layer.name);
      });
      show.dataset.layer = layer.id;
      button.dataset.layer = layer.id;
      item.append(show, button);
      list.appendChild(item);
      if (refocus && refocus.id === String(layer.id)) (refocus.tag === 'INPUT' ? show : button).focus();
    }
  }

  function extendPlan() {
    if (!state.doc) return null;
    const add = {};
    for (const side of ['left', 'top', 'right', 'bottom']) add[side] = Values.int($('add-' + side).value, 0, Layers.MAX_SIDE, 0);
    return Geom.expand(state.doc.width, state.doc.height, add, Layers.MAX_SIDE);
  }

  function scaleTarget() {
    return {
      width: Values.int($('scale-w').value, 1, Layers.MAX_SIDE, state.doc.width),
      height: Values.int($('scale-h').value, 1, Layers.MAX_SIDE, state.doc.height),
    };
  }

  // Every control's disabled state in one place, run after every change, so
  // that no button is left behind when what it depends on moves.
  function renderControls() {
    for (const fn of refineListeners) fn();
    const doc = state.doc;
    const none = !doc || state.busy;
    const at = doc ? Layers.indexOf(doc, doc.active) : -1;
    const layer = doc ? Layers.activeLayer(doc) : null;
    const count = doc ? doc.layers.length : 0;

    $('btn-paste').disabled = state.busy;
    $('btn-undo').disabled = state.busy || !(adjust || xformActive() || Undo.canUndo(state.history));
    $('btn-redo').disabled = state.busy || xformActive() || !(droppedAdjust || (!adjust && Undo.canRedo(state.history)));
    let undoTitle = 'Undo (Ctrl+Z)';
    if (adjust) undoTitle = 'Undo: drop the ' + SHOWN[adjust.part].what + ' (Ctrl+Z)';
    else if (xformActive()) undoTitle = 'Undo: put what is selected back where it was (Ctrl+Z)';
    $('btn-undo').title = undoTitle;
    // The selection: what there is to act on, and whether the layer can take it.
    const hasSel = !none && !!state.sel;
    const selLayer = hasSel && Layers.activeLayer(doc).visible;
    $('sel-feather').disabled = none;
    $('btn-select-all').disabled = none;
    // PNG Info (src/generate.js) reads the open picture's file; with none open it asks for one.
    $('btn-png-info').disabled = state.busy || (!!doc && Values.imageType(state.source) !== 'image/png');
    $('btn-deselect').disabled = !hasSel;
    $('btn-sel-clear').disabled = !selLayer;
    $('btn-sel-layer').disabled = !hasSel;
    for (const id of TRANSFORM_BOXES) $(id).disabled = !selLayer;
    $('btn-xf-apply').disabled = state.busy || !xformActive();
    $('btn-xf-cancel').disabled = state.busy || !xformActive();
    $('btn-redo').title = droppedAdjust ? 'Redo: bring the ' + SHOWN[droppedAdjust.part].what + ' back (Ctrl+Y or Ctrl+Shift+Z)' : 'Redo (Ctrl+Y or Ctrl+Shift+Z)';
    // Light and colour work on a layer that shows; what is only shown so far can be applied, dropped or compared.
    const adjustable = !none && Layers.activeLayer(doc).visible;
    for (const key of ADJUST_SLIDERS) $('adj-' + key).disabled = !adjustable;
    $('curve-channel').disabled = !adjustable;
    $('btn-curve-reset').disabled = !adjustable || (curvePoints().length === 2 && Adjust.isIdentityCurve(curvePoints()));
    // The curve box follows the sliders: dimmed and out of the tab order when it cannot be used.
    $('curve').classList.toggle('off', !adjustable);
    $('curve').setAttribute('aria-disabled', String(!adjustable));
    $('curve').tabIndex = adjustable ? 0 : -1;
    for (const id of ['btn-adjust-apply', 'btn-adjust-reset', 'btn-adjust-compare']) $(id).disabled = state.busy || !shownIs('colour');
    // Background and Filters follow the same rule as Light and colour.
    for (const key of MATTE_SLIDERS) $('mat-' + key).disabled = !adjustable;
    for (const id of ['mat-mode', 'mat-clean', 'btn-mat-edge', 'btn-mat-brush']) $(id).disabled = !adjustable;
    for (const id of ['btn-mat-apply', 'btn-mat-reset', 'btn-mat-compare']) $(id).disabled = state.busy || !backgroundShown();
    $('btn-mat-all').disabled = none || count < 2;
    $('btn-save-layers').disabled = none;
    for (const key of FILTER_SLIDERS) $('fx-' + key).disabled = !adjustable;
    $('fx-gap').disabled = !adjustable || fxSettings.scanlines === 0; // nothing to space out without lines
    $('fx-edges').disabled = !adjustable || fxSettings.flatten === 0; // nothing to keep without flattening
    // Mask: the active layer is the mask; cutting needs a layer below it.
    for (const id of ['btn-mask-new', 'btn-mask-save', 'btn-mask-copy', 'mask-invert']) $(id).disabled = none;
    $('btn-mask-cut').disabled = none || at <= 0;
    $('btn-mask-keep').disabled = none || at <= 0;
    $('btn-peek').disabled = none || count < 2;
    $('btn-peek').setAttribute('aria-pressed', String(peek));
    // Many files works with or without an image open.
    $('btn-batch-pick').disabled = state.busy;
    $('batch-mode').disabled = state.busy;
    $('batch-value').disabled = state.busy || $('batch-mode').value === 'none';
    if (!state.crop) $('batch-crop').checked = false;
    $('batch-crop').disabled = state.busy || !state.crop;
    $('btn-batch-save').disabled = state.busy || batchFiles.length === 0;
    for (const id of ['btn-fx-apply', 'btn-fx-reset', 'btn-fx-compare']) $(id).disabled = state.busy || !shownIs('filter');
    $('btn-copy').disabled = none;
    for (const id of ['btn-invert', 'btn-fill', 'fill-keep']) $(id).disabled = none;
    // Opening needs nothing open; saving and exporting need a picture.
    for (const id of ['btn-file-open', 'btn-project-open']) $(id).disabled = state.busy;
    $('btn-close-project').disabled = state.busy || !project();
    for (const id of ['btn-project-save', 'btn-project-save-as', 'btn-picture-save', 'btn-file-export']) $(id).disabled = none;
    // The format and its quality can be chosen with no image open: Many files
    // saves in them and works without one. Only Export itself needs an image.
    $('export-format').disabled = state.busy;
    $('export-quality').disabled = state.busy || !Values.saveFormat($('export-format').value).lossy;

    for (const tool of TOOLS) {
      $('tool-' + tool).disabled = none;
      $('tool-' + tool).setAttribute('aria-pressed', String(tool === state.tool));
    }
    for (const group of Object.keys(TOOL_GROUPS)) {
      const main = $('tool-group-' + group);
      main.textContent = $('tool-' + groupLast[group]).textContent;
      for (const tool of TOOL_GROUPS[group]) main.classList.toggle(TOOL_ICONS[tool], tool === groupLast[group]);
      main.title = groupTitle(group);
      main.disabled = none;
      main.setAttribute('aria-pressed', String(TOOL_GROUPS[group].includes(state.tool)));
      // With no picture the arrow is off too, as the tools in it are (L1).
      const arrow = arrowOf('more-' + group);
      arrow.tabIndex = none ? -1 : 0;
      arrow.setAttribute('aria-disabled', String(none));
      $('more-' + group).classList.toggle('off', none);
      if (none) $('more-' + group).open = false;
    }
    // The toolbar shows the settings of the tool in use: the brush's, or the Wand's and the Bucket's.
    const filling = state.tool === 'wand' || state.tool === 'bucket';
    $('brush-options').hidden = filling;
    $('fill-options').hidden = !filling;
    for (const id of ['fill-tolerance', 'fill-contiguous']) $(id).disabled = none;
    showCursor();
    for (const id of ['btn-zoom-fit', 'btn-zoom-100', 'btn-zoom-out', 'btn-zoom-in']) $(id).disabled = !doc;

    $('btn-layer-add').disabled = none;
    $('btn-layer-duplicate').disabled = none;
    $('btn-layer-remove').disabled = none || count <= 1;
    $('btn-layer-up').disabled = none || at === count - 1;
    $('btn-layer-down').disabled = none || at <= 0;
    // A hidden layer is left out of Flatten, Save and Copy, so it is not merged
    // either: not from above, and not into below (the picture would vanish).
    $('btn-merge-down').disabled = none || !mergeable();
    const paints = state.tool === 'brush' || state.tool === 'eraser';
    for (const id of ['brush-size', 'brush-hardness', 'brush-opacity']) $(id).disabled = none || !paints;
    view.setAttribute('aria-label', doc
      ? 'Image, ' + doc.width + ' by ' + doc.height + ' pixels, ' + count + (count === 1 ? ' layer' : ' layers')
        + (state.sel ? ', ' + selectionSize().replace(' × ', ' by ') + ' selected' : '')
      : 'No image loaded');
    const plain = layer && layer.visible && layer.opacity === 1 && layer.blend === 'source-over';
    $('btn-flatten').disabled = none || (count === 1 && plain);
    for (const id of ['layer-name', 'layer-opacity', 'layer-blend']) $(id).disabled = none;

    for (const id of ['crop-x', 'crop-y', 'crop-w', 'crop-h']) $(id).disabled = none;
    $('btn-crop-apply').disabled = none || !state.crop;
    $('btn-crop-clear').disabled = none || !state.crop;

    for (const id of ['scale-w', 'scale-h', 'scale-keep', 'btn-rotate-left', 'btn-rotate-right', 'btn-flip-h', 'btn-flip-v']) $(id).disabled = none;
    const target = doc ? scaleTarget() : null;
    $('btn-scale').disabled = none || (target.width === doc.width && target.height === doc.height);

    for (const id of ['add-left', 'add-top', 'add-right', 'add-bottom', 'add-fill']) $(id).disabled = none;
    const plan = extendPlan();
    const grows = !!plan && (plan.width !== doc.width || plan.height !== doc.height);
    $('btn-extend').disabled = none || !grows;
    if (!doc) $('add-info').textContent = 'No change.';
    else if (!plan) $('add-info').textContent = 'Too large: a side can be at most ' + Layers.MAX_SIDE + ' pixels.';
    else $('add-info').textContent = grows ? 'New size: ' + plan.width + ' × ' + plan.height + '.' : 'No change.';
  }

  function renderCropFields() {
    const c = state.crop;
    $('crop-x').value = c ? c.x : '';
    $('crop-y').value = c ? c.y : '';
    $('crop-w').value = c ? c.width : '';
    $('crop-h').value = c ? c.height : '';
    $('crop-info').textContent = c
      ? 'Crop to ' + c.width + ' × ' + c.height + ' pixels.'
      : 'Drag a rectangle with the Crop tool, or type one.';
  }

  function renderAll() {
    const doc = state.doc;
    $('drop-hint').hidden = !!doc;
    const name = project();
    KajibaProject.showIn($('project-name'));
    $('project-info').textContent = name
      ? 'Save project and Export write into ' + name + '.'
      : 'No project: Save project asks for one, Export asks where.';
    $('file-name').textContent = doc
      ? state.name + ', ' + doc.width + ' × ' + doc.height + ', ' + doc.layers.length + (doc.layers.length === 1 ? ' layer' : ' layers')
      : 'No image loaded';
    $('ro-size').textContent = doc ? doc.width + ' × ' + doc.height : '-';
    $('ro-undo').textContent = doc ? state.history.index + ' (' + megabytes(Undo.bytes(state.history)) + ')' : '-';

    renderLayerList();
    const layer = doc ? Layers.activeLayer(doc) : null;
    if (document.activeElement !== $('layer-name')) $('layer-name').value = layer ? layer.name : '';
    $('layer-opacity').value = layer ? Math.round(layer.opacity * 100) : 100;
    $('layer-opacity-out').textContent = (layer ? Math.round(layer.opacity * 100) : 100) + '%';
    $('layer-blend').value = layer ? layer.blend : 'source-over';

    const key = doc ? doc.width + 'x' + doc.height : '';
    if (key !== scaleShown) {
      scaleShown = key;
      $('scale-w').value = doc ? doc.width : '';
      $('scale-h').value = doc ? doc.height : '';
    }
    renderCropFields();
    renderSelection();
    renderShown();
    renderMask();
    renderBatch();
    renderControls();
    requestRender();
  }

  // ---------- images in ----------

  // A new document in place of the open one, as one undo step (which brings
  // the old one back). `pix` holds each layer's canvas by id; `source` is the
  // file the picture came from, or null. `asSaved`: nothing in it is lost if
  // the page is left now (it is just as the file or project it came from).
  // `extra` goes into the undo step (Open project's `crossing`).
  function replaceDocument(doc, pix, name, source, label, asSaved, extra) {
    pictureSerial++;
    state.doc = doc;
    state.pix = pix;
    state.snaps = new Map();
    state.name = name;
    state.source = source || null;
    state.crop = null;
    state.sel = null;
    matteAuto = true;
    const hadWork = unsaved();
    commit(label, 'all', extra);
    // A freshly opened image has nothing to lose, unless it replaced unsaved work (which undo still holds).
    if (!hadWork && asSaved) state.savedEntry = Undo.current(state.history);
    fit();
  }

  function newDocument(bitmap, name, layerName, source) {
    const doc = Layers.add(Layers.create(bitmap.width, bitmap.height), { name: layerName });
    const canvas = makeCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const base = Values.baseName(name);
    replaceDocument(doc, new Map([[doc.active, canvas]]), base, source, 'Open ' + base, true);
  }

  // Whether the image has changed since it was opened, saved or copied out.
  // Undoing back to that point counts as unchanged.
  function unsaved() {
    return !!state.doc && (!!adjust || xformActive() || Undo.current(state.history) !== state.savedEntry);
  }

  // Centred at its own size; what does not fit on the canvas is cut off.
  function addImageLayer(bitmap, layerName) {
    const doc = Layers.add(state.doc, { name: layerName });
    const canvas = makeCanvas(doc.width, doc.height);
    canvas.getContext('2d').drawImage(bitmap, Math.round((doc.width - bitmap.width) / 2), Math.round((doc.height - bitmap.height) / 2));
    state.doc = doc;
    state.pix.set(doc.active, canvas);
    commit('Add image as layer', [doc.active]);
    return bitmap.width > doc.width || bitmap.height > doc.height;
  }

  // Reads image files. With `asLayers`, they go on top of the open image;
  // otherwise the first one replaces it (which undo brings back). `sourceOf`
  // gives the path a file came from (through Kajiba), or null.
  async function addImages(files, asLayers, pastedName, sourceOf) {
    if (state.busy || drag) {
      if (files.length) setStatus('Busy with something else. Try again in a moment', true);
      return;
    }
    const images = files.filter((file) => Values.looksLikeImage(file.name, file.type));
    if (!images.length) {
      // A video or a sound: the editor for it is named (Session.elsewhere).
      const other = files.length === 1 && Session.elsewhere(files[0].name, 'bloom');
      if (other) setStatus('Could not open ' + files[0].name + ': ' + other, true);
      else if (files.length) setStatus('That is not an image this app can read', true);
      return;
    }
    settlePending(true);
    setBusy(true);
    const notes = [];
    let added = 0;
    let failed = false;
    try {
      for (const file of images) {
        const shown = pastedName || Layers.shownName(file.name, 'image');
        let bitmap;
        try {
          bitmap = await createImageBitmap(file);
        } catch (err) {
          notes.push('Could not read ' + shown);
          failed = true;
          continue;
        }
        try {
          const layerName = pastedName || Values.baseName(file.name);
          if (!Layers.validSize(bitmap.width, bitmap.height)) {
            notes.push(shown + ' is too large (' + bitmap.width + ' × ' + bitmap.height + '; a side can be at most ' + Layers.MAX_SIDE + ')');
            failed = true;
            continue;
          }
          if (!state.doc || (!asLayers && added === 0)) {
            newDocument(bitmap, pastedName ? 'pasted' : file.name, layerName, sourceOf ? sourceOf(file) : null);
            notes.push('Opened ' + shown + ', ' + bitmap.width + ' × ' + bitmap.height);
          } else {
            const cut = addImageLayer(bitmap, layerName);
            notes.push('Added ' + shown + ' as a new layer' + (cut ? '; it is larger than the canvas and was cut off at the edges' : ''));
          }
          added++;
        } finally {
          bitmap.close();
        }
      }
    } finally {
      setBusy(false);
    }
    setStatus(notes.join('. '), failed);
  }

  async function pasteFromClipboard() {
    if (state.busy) return;
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (!type) continue;
        const blob = await item.getType(type);
        await addImages([new File([blob], 'pasted.png', { type })], true, 'Pasted image');
        return;
      }
      setStatus('There is no image on the clipboard', true);
    } catch (err) {
      setStatus('Could not read the clipboard: ' + err.message, true);
    }
  }

  // ---------- images out ----------

  // The whole image, all layers merged, as a file. JPEG has no transparency, so
  // it is laid on white.
  function buildImage(format, quality) {
    if (!state.doc) return Promise.reject(new Error('There is no image'));
    setPeek(false); // what is saved is the whole image
    const kind = Values.saveFormat(format);
    const out = makeCanvas(state.doc.width, state.doc.height);
    const ctx = out.getContext('2d');
    if (!kind.alpha) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(composite(), 0, 0);
    const q = Values.number(quality, 1, 100, 95) / 100;
    return new Promise((resolve, reject) => {
      out.toBlob((blob) => {
        if (!blob || blob.type !== kind.mime) reject(new Error('This browser cannot write ' + kind.label + ' images'));
        else resolve({ blob, name: state.name + '-edit.' + kind.ext, width: out.width, height: out.height, kind });
      }, kind.mime, kind.lossy ? q : undefined);
    });
  }

  // ---------- files and projects, through Kajiba (main/preload.js) ----------

  const EDITOR = 'bloom'; // the folder of the project that is Bloom's: image/
  const PICTURES = [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }];
  const project = () => KajibaProject.current();

  // A file's bytes, as Kajiba writes them.
  async function bytesOf(blob) {
    return new Uint8Array(await blob.arrayBuffer());
  }

  // What a file is: its size and SHA-256, as main/files.js fingerprints it.
  async function fingerprint(bytes) {
    return KajibaPrints.fingerprint(bytes, crypto.subtle);
  }

  // A canvas as a PNG file.
  function pngOf(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob || blob.type !== 'image/png') reject(new Error('This browser cannot write PNG images'));
        else resolve(blob);
      }, 'image/png');
    });
  }

  // Asks where to write a file (Kajiba's save dialog, which asks before it
  // replaces one) and writes it there: the path, or null when cancelled.
  function saveAs(title, name, kind, bytes) {
    return window.kajiba.files.saveAs({ title, suggestedName: name, filters: [{ name: kind.label + ' image', extensions: [kind.ext] }], data: bytes });
  }

  // Open file: pictures picked in Kajiba's dialog, the first as the picture
  // and the others as layers on it, each with the path it came from.
  async function openFile() {
    if (state.busy || drag) return;
    closeMenus();
    let picked;
    try {
      picked = await window.kajiba.files.open({ title: 'Open a picture', filters: PICTURES, multiple: true });
    } catch (err) {
      setStatus('Could not open the file: ' + err.message, true);
      return;
    }
    const sources = new Map();
    const files = picked.map((one) => {
      const file = new File([one.data], one.name, { type: Values.imageType(one.name) });
      sources.set(file, one.path);
      return file;
    });
    await addImages(files, false, undefined, (file) => sources.get(file) || null);
  }

  // The path of a file dropped on the page (and leave for Kajiba to read it), or null.
  async function droppedPath(file) {
    try {
      return await window.kajiba.files.dropped(file);
    } catch (err) {
      return null;
    }
  }

  // Whether to save over the picture another project already holds: asked
  // (the suite's rule, Session.asksBeforeReplace), since it cannot be undone.
  async function mayReplace(name) {
    const listed = await window.kajiba.projects.list().catch(() => []);
    if (!Session.asksBeforeReplace(EDITOR, name, project(), listed)) return true;
    // The suite's box (shared/project-ui.js), not a system dialog; the page is busy while it is open.
    setBusy(true);
    try {
      return await KajibaProject.askReplace({
        title: 'Replace the Bloom picture in ' + name + '?',
        text: name + ' already has a picture saved in it from Bloom. Saving replaces it, layers and all, with this one; its exports stay.',
        replaceTitle: 'Save this picture in ' + name + ' in place of the one there',
        cancelTitle: 'Save nothing: both pictures stay as they are (Escape)',
      });
    } finally {
      setBusy(false);
    }
  }

  // Save project: each layer's pixels as a PNG in the project's image/layers/
  // (replaced at each save), project.json with the layers' settings and each
  // file's fingerprint, and the files of layers that are gone removed. With no
  // project, or with `as` (Save project as), it asks for one first.
  async function saveProject(as) {
    if (state.busy || drag || !state.doc) return;
    closeMenus();
    settlePending(true);
    setBusy(true);
    try {
      let name = as ? null : project();
      if (!name) {
        name = await KajibaProject.choose({ title: as ? 'Save as which project?' : 'Save to which project?' });
        if (!name || !(await mayReplace(name))) {
          setStatus('Save cancelled');
          return;
        }
      }
      const entry = Undo.current(state.history);
      const doc = state.doc;
      const files = BloomProject.layerFiles(doc.layers);
      const prints = [];
      for (const [i, layer] of doc.layers.entries()) {
        const bytes = await bytesOf(await pngOf(state.pix.get(layer.id)));
        await window.kajiba.projects.writeFile(name, EDITOR, files[i], bytes);
        prints.push({ name: files[i], ...(await fingerprint(bytes)) });
      }
      await window.kajiba.projects.save(name, EDITOR, BloomProject.build(doc, prints, state.name, state.source));
      await window.kajiba.projects.prune(name, EDITOR, BloomProject.FOLDER, files.map((file) => file.slice(BloomProject.FOLDER.length + 1)));
      KajibaProject.setCurrent(name);
      state.savedEntry = entry;
      state.outEntry = null;
      setStatus('Saved the project ' + name + ': ' + doc.layers.length + (doc.layers.length === 1 ? ' layer' : ' layers') + ', ' + doc.width + ' × ' + doc.height);
    } catch (err) {
      setStatus('Could not save the project: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // Open project: asks which, then opens it.
  async function openProjectAsked() {
    if (state.busy || drag) return;
    closeMenus();
    // Busy while the box is open, so that keys pressed in it (a letter, Enter) do not reach the picture.
    setBusy(true);
    let name;
    try {
      name = await KajibaProject.choose({ title: 'Open which project?', allowNew: false });
    } finally {
      setBusy(false);
    }
    if (name) await openProject(name);
  }

  // The document of a saved project (BloomProject.read) and its layers' pixels, with what is wrong with their files
  // (BloomProject.note). `readFile(name)` gives a layer file's bytes.
  async function readLayers(saved, readFile) {
    let doc = Layers.create(saved.width, saved.height);
    const pix = new Map();
    const problems = [];
    for (const layer of saved.layers) {
      doc = Layers.add(doc, layer);
      const canvas = makeCanvas(saved.width, saved.height);
      pix.set(doc.active, canvas);
      const said = { file: layer.file.name, layer: Layers.activeLayer(doc).name };
      let bytes;
      try {
        bytes = await readFile(layer.file.name);
      } catch (err) {
        problems.push({ ...said, kind: 'missing' });
        continue;
      }
      if (!BloomProject.same(layer.file, await fingerprint(bytes))) problems.push({ ...said, kind: 'changed' });
      let bitmap;
      try {
        bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      } catch (err) {
        problems.push({ ...said, kind: 'unreadable' });
        continue;
      }
      try {
        if (bitmap.width !== saved.width || bitmap.height !== saved.height) problems.push({ ...said, kind: 'size', width: bitmap.width, height: bitmap.height });
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
      } finally {
        bitmap.close();
      }
    }
    return { doc: Layers.setActive(doc, doc.layers[saved.active].id), pix, problems };
  }

  // Rebuilds the picture from the project's project.json and layer files:
  // pixels, order and settings, as one undo step. A layer file that is
  // missing, no picture, of another size or changed since the save is said;
  // the rest opens. A project with no picture in it becomes the one Save
  // project writes to, and the status line says so.
  async function openProject(name) {
    if (state.busy || drag) return;
    settlePending(true);
    setBusy(true);
    try {
      const data = await KajibaProject.load(name, EDITOR);
      if (!data) {
        // As Cut and Wave say it; from the start page too, where the line said "Ready" (UX review 2026-11-22).
        KajibaProject.setCurrent(name);
        renderAll();
        setStatus(name + ' has no Bloom picture yet. Save project saves the picture there.');
        return;
      }
      const saved = BloomProject.read(data);
      const { doc, pix, problems } = await readLayers(saved, (file) => window.kajiba.projects.readFile(name, EDITOR, file));
      replaceDocument(doc, pix, saved.name, saved.source, 'Open project ' + name, problems.length === 0, { crossing: Session.crossing(project(), name) });
      KajibaProject.setCurrent(name);
      const opened = 'Opened the project ' + name + ': ' + doc.layers.length + (doc.layers.length === 1 ? ' layer' : ' layers') + ', ' + doc.width + ' × ' + doc.height;
      setStatus([opened].concat(problems.map(BloomProject.note)).join('. '), problems.length > 0);
    } catch (err) {
      setStatus('Could not open the project ' + name + ': ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // The copy of the picture kept in case of a crash (shared/recover.js, src/copies.js): of the step shown now. A change that is
  // only shown is not in a step, and so not in the copy.
  const bloomCopies = BloomCopies.create({ recovery: window.kajiba.recovery, fingerprint });
  const copies = KajibaRecover.attach({
    unsaved() {
      const entry = state.doc && Undo.current(state.history);
      return !!entry && (entry !== state.savedEntry || entry === state.outEntry);
    },
    busy: () => state.busy || !!drag,
    now: () => [Undo.current(state.history)],
    write: (fresh) => bloomCopies.write(Undo.current(state.history).state, project(), fresh),
    say: setStatus,
  });

  // Opens the copy the start page offered. It is not saved anywhere yet, so leaving asks.
  async function openCopy(id) {
    setBusy(true);
    try {
      await KajibaRecover.opening(id, async (got) => {
        const saved = BloomProject.read(JSON.parse(got.data));
        const { doc, pix, problems } = await readLayers(saved, (file) => window.kajiba.recovery.read(file));
        KajibaProject.setCurrent(got.project);
        replaceDocument(doc, pix, saved.name, saved.source, 'Open the copy', false);
        copies.adopted();
        setStatus([KajibaRecover.openedText(got)].concat(problems.map(BloomProject.note)).join('. '), problems.length > 0);
      });
    } catch (err) {
      setStatus('Could not open the copy: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // File > Close project (docs/first-run.md): the picture stays, with no project, and Create saves in Kajiba's Pictures folder
  // (main/ipc.js picturesFor). With a picture open it is an undo step carrying Open project's `crossing`, from the project to
  // none, so undo brings it back (the suite's rule). The step holds the same picture, so it changes nothing a running Refine or
  // Upscale is made from; what is only shown is applied first, as on the way into any other step.
  function closeProject() {
    const name = project();
    if (!name || state.busy || drag) return;
    // The menu bar closes the File menu and gives the focus back (shared/menubar.js): closed here, it was lost with the greyed command.
    if (state.doc) {
      settlePending(true);
      const saved = !unsaved(), out = saved && Undo.current(state.history) === state.outEntry;
      const { doc, snaps, name: picture, source } = Undo.current(state.history).state;
      state.history = Undo.push(state.history, {
        label: Session.CLOSE_LABEL,
        state: { doc, snaps, name: picture, source, crossing: Session.crossing(name, null) },
        items: Array.from(snaps.values()).map((snap) => ({ key: snap, bytes: snap.bytes })),
      });
      if (saved) state.savedEntry = Undo.current(state.history); // the picture is no less saved than it was
      if (out) state.outEntry = state.savedEntry;
    }
    KajibaProject.setCurrent(null);
    renderAll();
    // Both modes' lines: it counts in both, and Create's says where its pictures go now.
    setStatus(Session.closedSaid(name));
    if (window.BloomGenerate) window.BloomGenerate.say(Session.closedSaid(name) + ". Create saves in Kajiba's Pictures folder");
  }

  // Exported or copied out counts as saved: the picture has left the app. Its layers have not.
  function hasLeft(entry) {
    if (entry !== state.savedEntry) state.outEntry = entry;
    state.savedEntry = entry;
  }

  // Export: the finished picture, all layers merged, in the format beside
  // Export. Into the project's image/ folder (never over a file: a taken name
  // gets a number), or with no project where the save dialog says.
  async function exportImage() {
    if (state.busy || drag || !state.doc) return;
    closeMenus();
    settlePending(true);
    setBusy(true);
    try {
      const entry = Undo.current(state.history);
      const made = await buildImage($('export-format').value, $('export-quality').value);
      const bytes = await bytesOf(made.blob);
      const name = project();
      const where = name ? await window.kajiba.projects.export(name, EDITOR, made.name, bytes) : await saveAs('Export the picture', made.name, made.kind, bytes);
      if (!where) {
        setStatus('Export cancelled');
        return;
      }
      hasLeft(entry);
      setStatus('Exported ' + Values.lastPart(where) + (name ? ' into ' + name : '') + ' (' + made.width + ' × ' + made.height + ', ' + megabytes(made.blob.size) + ')');
    } catch (err) {
      setStatus('Could not export: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // Save picture: the picture as it shows, as a PNG among the ones Create made today, without a question (John, 2026-12-14).
  async function savePicture() {
    if (state.busy || drag || !state.doc) return;
    closeMenus();
    settlePending(true);
    setBusy(true);
    try {
      const entry = Undo.current(state.history);
      const made = await buildImage('png');
      const where = await window.kajiba.files.savePicture(await bytesOf(made.blob));
      hasLeft(entry);
      setStatus('Saved ' + where + ' (' + made.width + ' × ' + made.height + ')');
    } catch (err) {
      setStatus('Could not save the picture: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function copyImage() {
    if (state.busy || !state.doc) return;
    settlePending(true);
    try {
      const entry = Undo.current(state.history);
      const made = await buildImage('png');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': made.blob })]);
      hasLeft(entry);
      setStatus('Copied the image to the clipboard (' + made.width + ' × ' + made.height + ')');
    } catch (err) {
      setStatus('Could not copy the image: ' + err.message, true);
    }
  }

  // ---------- layers ----------

  const ready = () => !!state.doc && !state.busy && !drag;
  // The gate of every action that changes the image: light and colour changes
  // that are only shown so far are applied first, as a step of their own.
  const begin = () => ready() && (settlePending(true), true);

  function addLayer() {
    if (!begin()) return;
    state.doc = Layers.add(state.doc);
    state.pix.set(state.doc.active, makeCanvas(state.doc.width, state.doc.height));
    commit('Add layer', [state.doc.active]);
    setStatus('Added ' + Layers.activeLayer(state.doc).name);
  }

  function duplicateLayer() {
    if (!begin()) return;
    const source = state.doc.active;
    state.doc = Layers.duplicate(state.doc, source);
    state.pix.set(state.doc.active, copyCanvas(state.pix.get(source)));
    commit('Duplicate layer', [state.doc.active]);
    setStatus('Added ' + Layers.activeLayer(state.doc).name);
  }

  function removeLayer() {
    if (!ready() || state.doc.layers.length <= 1) return;
    settlePending(true);
    const name = Layers.activeLayer(state.doc).name;
    state.doc = Layers.remove(state.doc, state.doc.active);
    commit('Remove layer', []);
    setStatus('Removed ' + name);
  }

  function moveLayer(delta) {
    if (!ready() || Layers.move(state.doc, state.doc.active, delta) === state.doc) return;
    settlePending(true);
    const moved = Layers.move(state.doc, state.doc.active, delta);
    state.doc = moved;
    commit(delta > 0 ? 'Move layer up' : 'Move layer down', []);
    setStatus('Moved ' + Layers.activeLayer(state.doc).name + (delta > 0 ? ' up' : ' down'));
  }

  // The upper layer is painted into the lower one with its own opacity and
  // blend mode; the lower one keeps its settings.
  // Whether the active layer can be merged into the one below: both shown.
  function mergeable() {
    const at = Layers.indexOf(state.doc, state.doc.active);
    return at > 0 && state.doc.layers[at].visible && state.doc.layers[at - 1].visible;
  }

  function mergeDown() {
    if (!ready() || !mergeable()) return;
    const upper = Layers.activeLayer(state.doc);
    settlePending(true);
    const merged = Layers.mergeDown(state.doc, state.doc.active);
    const ctx = state.pix.get(merged.lower).getContext('2d');
    ctx.save();
    ctx.globalAlpha = upper.opacity;
    ctx.globalCompositeOperation = upper.blend;
    ctx.drawImage(state.pix.get(merged.upper), 0, 0);
    ctx.restore();
    state.doc = merged.doc;
    commit('Merge down', [merged.lower]);
    setStatus('Merged ' + upper.name + ' into ' + Layers.activeLayer(state.doc).name);
  }

  function flatten() {
    if (!begin()) return;
    const canvas = copyCanvas(composite());
    state.doc = Layers.flatten(state.doc, 'Flattened');
    state.pix = new Map([[state.doc.active, canvas]]);
    commit('Flatten', 'all');
    setStatus('Flattened the image to one layer');
  }

  // ---------- shape ----------

  // Rebuilds every layer at a new size; draw(ctx, oldCanvas, index) paints one.
  // `more` (Upscale's Refine in tiles) changes the resized document before the step is taken: it is given it and returns the new one.
  function reshape(width, height, draw, label, more = null) {
    if (!Layers.validSize(width, height)) {
      setStatus('That size does not work: a side must be 1 to ' + Layers.MAX_SIDE + ' pixels', true);
      return false;
    }
    const resized = width !== state.doc.width || height !== state.doc.height;
    const pix = new Map();
    for (const [index, layer] of state.doc.layers.entries()) {
      const canvas = makeCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        // The browser could not make the canvas: leave the image as it was.
        setStatus('Not enough memory for ' + width + ' × ' + height + ' with ' + state.doc.layers.length + ' layers', true);
        return false;
      }
      ctx.save();
      draw(ctx, state.pix.get(layer.id), index);
      ctx.restore();
      pix.set(layer.id, canvas);
    }
    state.doc = Layers.resize(state.doc, width, height);
    state.pix = pix;
    if (more) state.doc = more(state.doc);
    state.crop = null;
    state.sel = null;
    commit(label, 'all');
    if (resized) fit();
    return true;
  }

  function setCrop(rect) {
    state.crop = rect;
    renderCropFields();
    renderBatch();
    renderControls();
    requestRender();
  }

  function applyCrop() {
    if (!ready() || !state.crop) return;
    const c = state.crop;
    if (c.width === state.doc.width && c.height === state.doc.height) {
      setCrop(null);
      setStatus('The rectangle covers the whole image: nothing to crop');
      return;
    }
    settlePending(true);
    if (reshape(c.width, c.height, (ctx, old) => ctx.drawImage(old, -c.x, -c.y), 'Crop')) {
      setStatus('Cropped to ' + c.width + ' × ' + c.height);
    }
  }

  function scaleImage() {
    if (!ready()) return;
    const { width, height } = scaleTarget();
    if (width === state.doc.width && height === state.doc.height) return;
    settlePending(true);
    const draw = (ctx, old) => {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(old, 0, 0, width, height);
    };
    if (reshape(width, height, draw, 'Scale image')) setStatus('Scaled to ' + width + ' × ' + height);
  }

  function rotate(clockwise) {
    if (!begin()) return;
    const width = state.doc.height;
    const height = state.doc.width;
    const draw = (ctx, old) => {
      if (clockwise) ctx.setTransform(0, 1, -1, 0, width, 0);
      else ctx.setTransform(0, -1, 1, 0, 0, height);
      ctx.drawImage(old, 0, 0);
    };
    if (reshape(width, height, draw, clockwise ? 'Rotate right' : 'Rotate left')) {
      setStatus('Rotated the image ' + (clockwise ? 'right' : 'left'));
    }
  }

  function flip(horizontal) {
    if (!begin()) return;
    const { width, height } = state.doc;
    const draw = (ctx, old) => {
      if (horizontal) ctx.setTransform(-1, 0, 0, 1, width, 0);
      else ctx.setTransform(1, 0, 0, -1, 0, height);
      ctx.drawImage(old, 0, 0);
    };
    if (reshape(width, height, draw, horizontal ? 'Flip horizontal' : 'Flip vertical')) {
      setStatus('Flipped the image ' + (horizontal ? 'left to right' : 'top to bottom'));
    }
  }

  // The new area is transparent on every layer; with a fill colour, the bottom
  // layer gets the colour there (and only there).
  function extendCanvas() {
    if (!ready()) return;
    const plan = extendPlan();
    if (!plan) {
      setStatus('Too large: a side can be at most ' + Layers.MAX_SIDE + ' pixels', true);
      return;
    }
    if (plan.width === state.doc.width && plan.height === state.doc.height) return;
    settlePending(true);
    const old = { width: state.doc.width, height: state.doc.height };
    const fill = $('add-fill').value === 'color' ? state.color : null;
    const draw = (ctx, canvas, index) => {
      if (fill && index === 0) {
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, plan.width, plan.height);
        ctx.clearRect(plan.dx, plan.dy, old.width, old.height);
      }
      ctx.drawImage(canvas, plan.dx, plan.dy);
    };
    if (reshape(plan.width, plan.height, draw, 'Extend canvas')) {
      for (const side of ['left', 'top', 'right', 'bottom']) $('add-' + side).value = 0;
      renderControls();
      setStatus('Canvas extended to ' + plan.width + ' × ' + plan.height + (fill ? ', filled with ' + fill : ''));
      if ($('add-fill').value === 'outpaint') outpaint(old, plan);
    }
  }

  // Outpainting (etapp 5d): the new canvas selected, OUTPAINT.overlap pixels into the picture with a soft edge of OUTPAINT.feather
  // (Forge's outpainting mk2 blurs its mask by 8; more joins a photo better), and Refine and inpaint made ready to make it.
  const OUTPAINT = { overlap: 32, feather: 16 };
  const outpainted = new WeakMap(); // an outpainting's undo step: { undo, redo }, what gives the boxes it set back and sets them again
  function outpaint(old, plan) {
    const rings = Geom.outpaintRings(old, plan, OUTPAINT.overlap);
    if (!rings) return;
    const ready = (focus) => {
      const feather = $('sel-feather').value;
      $('sel-feather').value = String(OUTPAINT.feather);
      setSelection(null, rings);
      const boxes = window.BloomRefine ? window.BloomRefine.outpaint(focus) : () => {};
      return () => {
        if ($('sel-feather').value === String(OUTPAINT.feather)) $('sel-feather').value = feather;
        boxes();
      };
    };
    let back = ready(true);
    // What was set is said; Undo gives it back with the canvas (UX review of stage 5, L4; code review, 2), and Redo sets it again, but
    // leaves the focus where the keys are (UX review 2026-12-13, M3).
    outpainted.set(Undo.current(state.history), { undo: () => back(), redo: () => { back = ready(false); } });
    setStatus('Canvas extended to ' + plan.width + ' × ' + plan.height + ', the new part selected with Soft edge ' + OUTPAINT.feather
      + ', and Refine on Fill, Whole image, Strength 1: write what is there, and Inpaint');
  }

  // ---------- selection ----------

  // A selection is an outline on the image (see select.js) with a soft edge:
  // state.sel is { rings, feather } or null. It limits the brush, the eraser
  // and light and colour to what is inside it, and what is inside can be
  // rubbed out, copied to a layer of its own, moved, turned and scaled.
  const selMaskCanvas = document.createElement('canvas');
  const selHoleCanvas = document.createElement('canvas');
  const selTmp = document.createElement('canvas');
  let selMaskFor = null;   // the selection the mask canvas was last drawn for
  let selHoleFor = null;

  // Moving, turning or scaling what is selected is shown at once, and is part
  // of the layer when applied. While it is only shown, `xform` holds the layer
  // without the selected part (base), the selected part (float), the transform
  // so far (t) and the selection as it was (sel).
  let xform = null;

  const featherValue = () => Values.int($('sel-feather').value, 0, 200, 0);
  // A transform that changes nothing is as good as none: nothing to apply, undo or lose.
  const xformActive = () => !!xform && !Select.isIdentity(xform.t);

  // The rings as one path; filled even-odd, a ring inside another is a hole.
  function tracePath(ctx, rings) {
    ctx.beginPath();
    for (const points of rings) {
      points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
    }
  }

  // The selection as coverage: opaque inside, fading over the soft edge. Where
  // the outline runs along the image's edge it is drawn well past it, so that
  // the soft edge does not fade what is selected at the edge of the image.
  function selMask() {
    if (selMaskFor !== state.sel) {
      const { width, height } = state.doc;
      const feather = state.sel.feather;
      selMaskCanvas.width = width;   // also clears it
      selMaskCanvas.height = height;
      const ctx = selMaskCanvas.getContext('2d');
      const past = 3 * feather;
      const out = (v, max) => (v <= 0 ? -past : v >= max ? max + past : v);
      const rings = feather > 0 ? state.sel.rings.map((ring) => ring.map((p) => ({ x: out(p.x, width), y: out(p.y, height) }))) : state.sel.rings;
      ctx.filter = feather > 0 ? 'blur(' + feather / 2 + 'px)' : 'none';
      ctx.fillStyle = '#fff';
      tracePath(ctx, rings);
      ctx.fill('evenodd');
      ctx.filter = 'none';
      selMaskFor = state.sel;
    }
    return selMaskCanvas;
  }

  // What is taken out of the layer when the selected part is lifted. With a
  // soft edge that is only where the selection is (nearly) whole (Mask.hole).
  function selHole() {
    if (!state.sel.feather) return selMask();
    if (selHoleFor !== state.sel) {
      const mask = selMask();
      selHoleCanvas.width = mask.width;
      selHoleCanvas.height = mask.height;
      const image = mask.getContext('2d').getImageData(0, 0, mask.width, mask.height);
      Mask.hole(image.data, image.data);
      selHoleCanvas.getContext('2d').putImageData(image, 0, 0);
      selHoleFor = state.sel;
    }
    return selHoleCanvas;
  }

  // Keeps of a canvas only what is inside the selection, or (outside) only what is not.
  function maskCanvas(canvas, outside, hole) {
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.globalCompositeOperation = outside ? 'destination-out' : 'destination-in';
    ctx.drawImage(hole ? selHole() : selMask(), 0, 0);
    ctx.restore();
  }

  // A canvas of the image's size to work in, holding `source` cut to the selection.
  function selectedPart(source) {
    if (selTmp.width !== state.doc.width || selTmp.height !== state.doc.height) {
      selTmp.width = state.doc.width;
      selTmp.height = state.doc.height;
    }
    const ctx = selTmp.getContext('2d');
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(source, 0, 0);
    ctx.restore();
    maskCanvas(selTmp, false);
    return selTmp;
  }

  // Whether a box of pixels { x0, y0, x1, y1 } reaches into the selection (its soft edge counted).
  function touchesSelection(box) {
    if (!box) return false;
    const b = Select.bounds(Select.flat(state.sel.rings));
    const f = state.sel.feather;
    return box.x1 > b.x - f && box.x0 < b.x + b.width + f && box.y1 > b.y - f && box.y0 < b.y + b.height + f;
  }

  // A selection of one outline (a rectangle, a lasso), or rings (the Wand), or none.
  function setSelection(points, rings) {
    const all = rings || (points ? [points] : null);
    state.sel = all && all.length ? { rings: all, feather: featherValue() } : null;
    renderSelection();
    renderShown(); // the scope lines say whether a selection limits them
    renderControls();
    requestRender();
  }

  const fillTolerance = () => Values.number($('fill-tolerance').value, 0, 100, 10);

  // The Wand: the area like the pixel clicked, on the active layer, becomes the
  // selection; Shift+click adds it to the selection there is, Alt+click takes it away.
  function wandAt(p, mode) {
    const layer = Layers.activeLayer(state.doc);
    const { width, height } = state.doc;
    const data = state.pix.get(layer.id).getContext('2d').getImageData(0, 0, width, height).data;
    const area = Select.similar(data, width, height, p.x, p.y, fillTolerance(), $('fill-contiguous').checked);
    if (!area) {
      setStatus('Click on the picture to select with the Wand');
      return;
    }
    if (mode === 'take' && !state.sel) {
      setStatus('Nothing is selected to take away from');
      return;
    }
    const before = state.sel ? Select.rasterize(state.sel.rings, width, height) : null;
    const mask = mode === 'new' || !before ? area : Select.combine(before, area, mode);
    if (before && mode !== 'new' && mask.every((v, i) => v === before[i])) {
      setStatus(mode === 'take' ? 'Nothing to take away there: that part is not selected' : 'Nothing to add there: that part is selected already');
      return;
    }
    setSelection(null, Select.outline(mask, width, height));
    // Said as the rectangle says it, and from which layer when it does not show (L7, L8).
    const from = layer.visible ? '' : ' (from the hidden layer ' + layer.name + ')';
    if (!state.sel) setStatus('Nothing is selected now: the tools work on the whole layer');
    else if (mode === 'new') setStatus('Selected ' + selectionSize() + from + '. The brush, the eraser and light and colour now stay inside it');
    else setStatus((mode === 'add' ? 'Added to the selection' : 'Took away from the selection') + from + ': ' + selectionSize() + ' in all');
  }

  // The Bucket: the area like the pixel clicked, on the active layer, filled
  // with the brush colour, inside the selection if there is one; one undo step.
  function bucketAt(p) {
    const layer = Layers.activeLayer(state.doc);
    if (!layer.visible) {
      setStatus(layer.name + ' is hidden. Show it to fill it', true);
      return;
    }
    const { width, height } = state.doc;
    const canvas = state.pix.get(layer.id);
    const ctx = canvas.getContext('2d');
    const src = ctx.getImageData(0, 0, width, height);
    // Outside the selection, or where the area has the colour already, nothing
    // is filled and no step is added (M4); the Brush says the same.
    if (state.sel && !Select.paints(state.sel, p, true)) {
      setStatus('Nothing filled: the click was outside what is selected. Deselect (Ctrl+D) to work on the whole layer');
      return;
    }
    const area = Select.similar(src.data, width, height, p.x, p.y, fillTolerance(), $('fill-contiguous').checked);
    if (!area) return;
    const out = ctx.createImageData(width, height);
    Adjust.fillArea(src.data, out.data, area, state.color);
    if (out.data.every((v, i) => v === src.data[i])) {
      setStatus('Nothing filled: that area is ' + state.color + ' already');
      return;
    }
    putWithin(ctx, out, state.sel ? copyCanvas(canvas) : null);
    commit('Bucket fill', [layer.id]);
    setStatus('Filled with ' + state.color + (state.sel ? ' inside the selection' : '') + ' on ' + layer.name);
  }

  function selectionSize() {
    const b = Select.bounds(Select.flat(state.sel.rings));
    return Math.round(b.width) + ' × ' + Math.round(b.height);
  }

  function selectAll() {
    if (!ready()) return;
    settlePending(true);
    setSelection(Select.all(state.doc.width, state.doc.height));
    setStatus('Selected the whole image');
  }

  function deselect() {
    if (!ready() || !state.sel) return;
    settlePending(true);
    setSelection(null);
    setStatus('Nothing is selected: the tools work on the whole layer');
  }

  // Rubs out what is selected on the active layer.
  function clearSelected() {
    if (!ready() || !state.sel) return;
    const layer = Layers.activeLayer(state.doc);
    if (!layer.visible) {
      setStatus(layer.name + ' is hidden. Show it to clear what is selected', true);
      return;
    }
    settlePending(true);
    if (!state.sel) return; // the selection went off the image with what was moved
    maskCanvas(state.pix.get(layer.id), true);
    commit('Clear selection', [layer.id]);
    setStatus('Cleared what was selected on ' + layer.name);
  }

  // Copies what is selected on the active layer to a new layer above it.
  function selectionToLayer() {
    if (!ready() || !state.sel) return;
    settlePending(true);
    if (!state.sel) return;
    const source = Layers.activeLayer(state.doc);
    const canvas = copyCanvas(state.pix.get(source.id));
    maskCanvas(canvas, false);
    // Room for the ending in the name, and the ending only once.
    const base = source.name.replace(/( selection)+$/, '').slice(0, 50).trim();
    state.doc = Layers.add(state.doc, { name: base + ' selection' });
    state.pix.set(state.doc.active, canvas);
    commit('Selection to new layer', [state.doc.active]);
    setStatus('Copied what was selected on ' + source.name + ' to the new layer ' + Layers.activeLayer(state.doc).name);
  }

  // Lifts what is selected off the active layer, ready to be moved, turned or
  // scaled. True when a transform is in progress afterwards.
  function startTransform() {
    if (xform) return true;
    if (!ready() || !state.sel) return false;
    const layer = Layers.activeLayer(state.doc);
    if (!layer.visible) {
      setStatus(layer.name + ' is hidden. Show it to move what is selected', true);
      return false;
    }
    settleAdjust(true);
    const snap = state.snaps.get(layer.id).canvas;
    const float = copyCanvas(snap);
    maskCanvas(float, false);
    const base = copyCanvas(snap);
    maskCanvas(base, true, true);
    xform = { layerId: layer.id, base, float, t: Select.cleanTransform(null), sel: state.sel };
    return true;
  }

  // The layer without the selected part, and that part drawn where the transform puts it.
  function showTransform() {
    const ctx = state.pix.get(xform.layerId).getContext('2d');
    const c = Select.centre(Select.flat(xform.sel.rings));
    const m = Select.matrix(xform.t, c.x, c.y);
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(xform.base, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingQuality = 'high';
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(xform.float, 0, 0);
    ctx.restore();
    touch();
  }

  function describeTransform(t) {
    const parts = [];
    if (t.dx || t.dy) parts.push('moved by ' + t.dx + ', ' + t.dy);
    if (t.angle) parts.push('turned ' + t.angle + '°');
    if (t.scale !== 1) parts.push('scaled to ' + Math.round(t.scale * 1000) / 10 + '%');
    return parts.length ? parts.join(', ') : 'not changed';
  }

  // Whether an outline reaches past the image, where a layer has no pixels.
  function pastImage(points) {
    const b = Select.bounds(points);
    return b.x < -0.5 || b.y < -0.5 || b.x + b.width > state.doc.width + 0.5 || b.y + b.height > state.doc.height + 0.5;
  }

  // The transform changed (a drag, or the boxes): show it.
  function setTransform(t) {
    xform.t = Select.cleanTransform(t);
    showTransform();
    renderSelection();
    renderControls();
    if (xformActive()) {
      setStatus('What is selected is ' + describeTransform(xform.t) + '. Enter or Apply keeps it, Escape or Cancel puts it back'
        + (pastImage(Select.flat(Select.transformRings(xform.sel.rings, xform.t))) ? '. The part outside the image will be cut off' : ''));
    } else {
      setStatus('What is selected is where it was');
    }
  }

  // Makes the moved, turned or scaled part a part of the layer, as one undo
  // step, and lets the selection follow it. True when there was anything to apply.
  function settleTransform(onTheWay) {
    if (!xform) return false;
    if (!xformActive()) {
      dropTransform(true);
      return false;
    }
    showTransform();
    const { layerId, sel, t } = xform;
    const rings = Select.transformRings(sel.rings, t);
    const b = Select.bounds(Select.flat(rings));
    const inside = b.x < state.doc.width && b.y < state.doc.height && b.x + b.width > 0 && b.y + b.height > 0;
    // A selection that left the image altogether has nothing left to select.
    const after = inside ? { rings, feather: sel.feather } : null;
    xform = null;
    state.sel = after;
    commit('Transform selection', [layerId], { selBefore: sel, selAfter: after });
    const said = 'Applied to ' + Layers.get(state.doc, layerId).name + ': what was selected is ' + describeTransform(t);
    setStatus(said);
    if (onTheWay) {
      statusPrefix = said + '. ';
      Promise.resolve().then(() => { statusPrefix = ''; });
    }
    return true;
  }

  // Puts the selected part back where it was.
  function dropTransform(quiet) {
    if (!xform) return;
    showOriginal(xform.layerId);
    xform = null;
    renderSelection();
    renderControls();
    if (!quiet) setStatus('What is selected is back where it was');
  }

  function settlePending(onTheWay) {
    setPeek(false);
    const a = settleAdjust(onTheWay);
    const t = settleTransform(onTheWay);
    return a || t;
  }

  function renderSelection() {
    const sel = state.doc ? state.sel : null;
    let info = 'Nothing is selected: the tools work on the whole layer.';
    if (sel) {
      const b = Select.bounds(Select.flat(xform ? Select.transformRings(sel.rings, xform.t) : sel.rings));
      info = 'Selected: ' + Math.round(b.width) + ' × ' + Math.round(b.height) + ' at ' + Math.round(b.x) + ', ' + Math.round(b.y)
        + (sel.feather ? ', soft edge ' + sel.feather : '') + '.'
        + (Layers.activeLayer(state.doc).visible ? '' : ' The layer is hidden: show it to change what is selected.');
    }
    setText('sel-info', info);
    // A box that is being typed in is left alone.
    const t = xform ? xform.t : Select.cleanTransform(null);
    const show = { 'xf-dx': t.dx, 'xf-dy': t.dy, 'xf-angle': t.angle, 'xf-scale': Math.round(t.scale * 1000) / 10 };
    for (const id of Object.keys(show)) {
      if (document.activeElement !== $(id)) $(id).value = show[id];
    }
  }

  // The outline on the view: where the selection is, or where it is being moved to.
  function drawSelection(ctx) {
    const rings = xform ? Select.transformRings(xform.sel.rings, xform.t) : state.sel.rings;
    const { zoom, x, y } = state.view;
    const path = () => tracePath(ctx, rings.map((ring) => ring.map((p) => ({ x: x + p.x * zoom, y: y + p.y * zoom }))));
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeStyle = '#000';
    path();
    ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#fff';
    path();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  $('btn-select-all').addEventListener('click', selectAll);
  $('btn-deselect').addEventListener('click', () => keepFocus($('btn-deselect'), $('btn-select-all'), deselect));
  $('btn-sel-clear').addEventListener('click', clearSelected);
  $('btn-sel-layer').addEventListener('click', selectionToLayer);

  // The soft edge belongs to the selection: changing it changes the one there is.
  $('sel-feather').addEventListener('change', () => {
    const feather = featherValue();
    $('sel-feather').value = feather;
    if (!ready() || !state.sel || state.sel.feather === feather) return;
    settlePending(true);
    if (!state.sel) return;
    state.sel = { ...state.sel, feather };
    renderSelection();
    requestRender();
    setStatus('Soft edge ' + feather + ' pixels');
  });

  const TRANSFORM_BOXES = ['xf-dx', 'xf-dy', 'xf-angle', 'xf-scale'];

  function transformFromBoxes() {
    if (!xform && !startTransform()) {
      renderSelection();
      return;
    }
    setTransform({
      dx: Values.number($('xf-dx').value, -20000, 20000, 0),
      dy: Values.number($('xf-dy').value, -20000, 20000, 0),
      angle: Values.number($('xf-angle').value, -180, 180, 0),
      scale: Values.number($('xf-scale').value, Select.MIN_SCALE * 100, Select.MAX_SCALE * 100, 100) / 100,
    });
  }
  for (const id of TRANSFORM_BOXES) {
    $(id).addEventListener('input', transformFromBoxes);
    // Leaving a box shows the values that are used.
    $(id).addEventListener('change', () => {
      const had = document.activeElement;
      if (had === $(id)) $(id).blur();
      renderSelection();
      if (had === $(id)) $(id).focus();
    });
  }

  // Apply and Cancel turn themselves off; the focus goes to the tool in use,
  // so that the keys go on meaning the image.
  $('btn-xf-apply').addEventListener('click', () => {
    if (ready()) keepFocus($('btn-xf-apply'), $('tool-' + state.tool), () => settleTransform());
  });
  $('btn-xf-cancel').addEventListener('click', () => {
    if (ready()) keepFocus($('btn-xf-cancel'), $('tool-' + state.tool), () => dropTransform());
  });

  // ---------- light and colour ----------

  const ADJUST_SLIDERS = ['brightness', 'contrast', 'saturation', 'hue', 'red', 'green', 'blue'];
  // A channel's own colour; all three together are drawn in the theme's text colour.
  const CURVE_COLOURS = { rgb: null, r: '#ff6b6b', g: '#6bd58a', b: '#5fb3ff' };
  const CURVE_NAMES = { rgb: 'All', r: 'Red', g: 'Green', b: 'Blue' };
  const CURVE_PAD = 7;      // room inside the curve box, so the end points can be seen and grabbed
  const CURVE_REACH = 12;   // how near a click must be to take hold of a point, in screen pixels

  // The changes are shown on the active layer at once, but are not part of it
  // until they are applied. While they are only shown, `adjust` holds what is
  // needed to redraw them: { kind, part, layerId, source, out, compare }. The
  // kinds are further down (SHOWN). Light and colour and Filters are the two
  // parts of one kind, `look`: both are shown at once and worked out from
  // `source` together, so that a slider in the one group never touches those in
  // the other (John, 2026-12-14). `part` is the group changed last, which undo
  // and Escape drop first; a kind with one group is its own part.
  let adjust = null;
  let adjSettings = Adjust.defaults();   // what the sliders and the curves say
  let droppedAdjust = null;              // changes just dropped, which Redo brings back: { kind, part, layerId, settings, next (those dropped before them) }
  let curvePoint = 0;                    // the selected point of the curve shown
  let curveDrag = false;
  let adjustQueued = false;

  const curveChannel = () => (Adjust.CHANNELS.includes($('curve-channel').value) ? $('curve-channel').value : 'rgb');
  const curvePoints = () => adjSettings.curves[curveChannel()];
  const canAdjust = () => ready() && Layers.activeLayer(state.doc).visible;

  // The layer exactly as it was at the last step, drawn from its snapshot.
  function showOriginal(id) {
    const ctx = state.pix.get(id).getContext('2d');
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(state.snaps.get(id).canvas, 0, 0);
    ctx.restore();
    touch();
  }

  // Draws the layer with the changes, or (to compare) as it was. The changes
  // are worked out first if the settings have moved on: on their own thread
  // for the kinds that have one, unless `now` asks for them at once (Apply on
  // the way into another action); the layer is then drawn when the run is done.
  function showAdjust(compare, now) {
    if (!adjust) return;
    adjust.compare = compare;
    if (compare) {
      showOriginal(adjust.layerId);
      return;
    }
    if (adjust.doneFor !== settingsKey(adjust)) {
      if (!now && SHOWN[adjust.kind].offThread && runOffThread(adjust)) return;
      paintHere(adjust);
    } else {
      dropRun(adjust); // back at the settings worked out last, while newer ones were under way
    }
    drawAdjust();
  }

  // Stops the run under way for `a`: its answer is not needed now, and would be drawn over what is shown.
  function dropRun(a) {
    if (worker && worker.of === a && worker.job && worker.key !== settingsKey(a)) stopWorker();
  }

  // The changes worked out here, on the page's own thread.
  function paintHere(a) {
    if (worker && worker.of === a && worker.job) stopWorker(); // worked out here instead
    SHOWN[a.kind].paint(a.source, a.out);
    a.doneFor = settingsKey(a);
  }

  // The layer as the changes worked out last make it.
  function drawAdjust() {
    putWithin(state.pix.get(adjust.layerId).getContext('2d'), adjust.out, state.snaps.get(adjust.layerId).canvas);
    touch();
  }

  // Puts the changed pixels `image` (ImageData) on a layer (`ctx`). With a
  // selection: inside it the changed layer, outside it the layer as it was
  // (`before`, a canvas), and across a soft edge a mix of the two: the layer
  // with the selection cut out of it, plus the changed layer cut to the
  // selection. (Laying the one over the other would not do: a change that
  // makes pixels see-through would let the old ones show through.)
  function putWithin(ctx, image, before) {
    if (!state.sel) {
      ctx.putImageData(image, 0, 0);
      return;
    }
    if (selTmp.width !== state.doc.width || selTmp.height !== state.doc.height) {
      selTmp.width = state.doc.width;
      selTmp.height = state.doc.height;
    }
    selTmp.getContext('2d').putImageData(image, 0, 0);
    maskCanvas(selTmp, false);
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(before, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(selMask(), 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(selTmp, 0, 0);
    ctx.restore();
  }

  // Changes the active layer's pixels with `make(src, dst)` (a rule of
  // adjust.js), inside the selection if there is one, as one undo step:
  // Invert and Fill (Edit menu). `label` names the step and the status line.
  function changeLayer(label, make, done) {
    if (!begin()) return;
    const layer = Layers.activeLayer(state.doc);
    if (!layer.visible) {
      setStatus(layer.name + ' is hidden. Show it to change it', true);
      return;
    }
    const canvas = state.pix.get(layer.id);
    const ctx = canvas.getContext('2d');
    const { width, height } = state.doc;
    const src = ctx.getImageData(0, 0, width, height);
    const out = ctx.createImageData(width, height);
    make(src.data, out.data);
    putWithin(ctx, out, state.sel ? copyCanvas(canvas) : null);
    commit(label, [layer.id]);
    setStatus(done + (state.sel ? ' inside the selection' : '') + ' on ' + layer.name);
  }

  // The undo step's name, and what the status line says after it (L7: past tense, as the other actions).
  const invertLayer = () => changeLayer('Invert', (src, dst) => Adjust.invert(src, dst), 'Inverted');
  const fillLayer = () => changeLayer('Fill with ' + state.color, (src, dst) => Adjust.fill(src, dst, state.color, $('fill-keep').checked), 'Filled with ' + state.color);

  // One redraw per frame, however fast a slider is dragged.
  function queueAdjust() {
    if (adjustQueued) return;
    adjustQueued = true;
    requestAnimationFrame(() => {
      adjustQueued = false;
      if (adjust && !adjust.compare) showAdjust(false);
    });
  }

  // ----- the shown changes' own thread -----

  // The filters and the background removal run in a Worker
  // (src/filters-worker.js), so that the page never freezes while they work,
  // and the preview stays exact (the whole layer at full size). Light and
  // colour alone is quick and is worked out here. A newer setting throws away the
  // run under way: a run cannot be broken off, so the worker is stopped and a
  // new one started. Where no worker can be started, everything is worked out
  // here, as it was before.
  let worker = null;    // { thread, of: the `adjust` whose layer it holds, job: the run under way (0: none), key: its settings }
  let jobs = 0;
  let noWorker = typeof Worker !== 'function';

  // What the settings of a shown change are now, as a text to compare.
  const settingsKey = (a) => JSON.stringify(SHOWN[a.kind].take());

  function stopWorker() {
    if (!worker) return;
    worker.thread.terminate();
    worker = null;
  }

  // A worker that holds the layer of `a`, started if need be, or null.
  function workerFor(a) {
    if (worker && worker.of === a) return worker;
    stopWorker();
    if (noWorker) return null;
    let thread;
    try {
      thread = new Worker('src/filters-worker.js');
    } catch (err) {
      noWorker = true;
      return null;
    }
    const w = { thread, of: a, job: 0, key: '' };
    worker = w;
    thread.onmessage = (ev) => answered(w, ev.data);
    // The worker could not be loaded or broke down: from now on the changes are worked out here.
    thread.onerror = (ev) => {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (w !== worker) return;
      noWorker = true;
      stopWorker();
      if (a === adjust && (a.applying || !a.compare)) showAdjust(false, true);
      if (a === adjust && a.applying) finishApply(a);
    };
    const copy = a.source.data.slice();
    thread.postMessage({ type: 'source', width: a.source.width, height: a.source.height, data: copy }, [copy.buffer]);
    return w;
  }

  // Starts a run for the settings `a` has now, unless one is under way for
  // them already. False when there is no worker: the caller works it out here.
  function runOffThread(a) {
    const key = settingsKey(a);
    if (worker && worker.of === a && worker.job && worker.key === key) return true;
    if (worker && worker.of === a && worker.job && !roomForTwo(a)) {
      // A stopped worker gives its memory back only once its thread has wound
      // down, so a new run started now would sit beside the old one. When two
      // do not fit in Work.LIMIT, the run under way finishes, its answer is
      // dropped, and the newest settings run then, in the same worker
      // (security review 2026-11-22).
      worker.next = true;
      return true;
    }
    if (worker && worker.job) stopWorker(); // a run for older settings is thrown away
    const w = workerFor(a);
    if (!w) return false;
    w.job = ++jobs;
    w.key = key;
    w.thread.postMessage({ type: 'run', job: w.job, kind: a.kind, settings: SHOWN[a.kind].take() });
    return true;
  }

  // A run is done. Only the worker that is in use counts; it is never given a
  // second run while one is under way (runOffThread stops it instead), so its
  // answer is for its latest run.
  function answered(w, answer) {
    if (w !== worker) return;
    w.job = 0;
    const a = w.of;
    if (a !== adjust) return; // only a net: every end of a shown change stops its worker
    if (w.next) {
      // Newer settings came while this run was under way (runOffThread): this
      // answer is for older ones, so the newest run now instead.
      w.next = false;
      if (w.key !== settingsKey(a)) {
        runOffThread(a);
        return;
      }
    }
    if (answer.error) {
      if (a.applying) {
        a.applying = false;
        setBusy(false);
      }
      setStatus('Could not work out the ' + SHOWN[a.kind].what + ': ' + answer.error, true);
      return;
    }
    a.out.data.set(answer.data);
    a.doneFor = w.key;
    if (SHOWN[a.kind].after) SHOWN[a.kind].after(answer.extra);
    if (!a.compare) drawAdjust();
    // While Apply waits nothing can change the settings (the page is busy), so this is the newest run.
    if (a.applying) finishApply(a);
  }

  // Apply (the button or Enter): what is only shown becomes part of the layer.
  // While the run for it is still under way the page waits for it, busy,
  // rather than work it out once more here and freeze.
  function applyShown() {
    const a = adjust;
    if (!a) return;
    if (a.doneFor !== settingsKey(a) && SHOWN[a.kind].offThread && !noWorker && runOffThread(a) && a.doneFor !== settingsKey(a)) {
      a.applying = true;
      setBusy(true);
      setStatus('Working out the ' + SHOWN[a.kind].what + ', then applying');
      return;
    }
    settleAdjust();
  }

  function finishApply(a) {
    a.applying = false;
    setBusy(false);
    if (a === adjust) settleAdjust();
  }

  // Whether a run for `a`'s settings and one more of the same size fit in Work.LIMIT together.
  function roomForTwo(a) {
    return Work.bytes(a.kind, a.source.width, a.source.height, SHOWN[a.kind].take()) * 2 <= Work.LIMIT;
  }

  // A run that would need more memory than Work.LIMIT is refused before it
  // starts, with a word in the status line. True when it is refused.
  function overBudget(kind, settings, what = SHOWN[kind].what) {
    const { width, height } = state.doc;
    const need = Work.bytes(kind, width, height, settings);
    if (need <= Work.LIMIT) return false;
    const GIB = 1024 * 1024 * 1024;
    const amount = (bytes) => (bytes >= GIB ? (bytes / GIB).toFixed(1) + ' GB' : megabytes(bytes));
    setStatus('Not enough memory for the ' + what + ' at ' + width + ' × ' + height + ': about ' + amount(need)
      + ' would be needed, and Bloom stops at ' + amount(Work.LIMIT) + '. Scale the picture down first (Image, Scale)', true);
    return true;
  }

  // A control of one group (`part`) has changed; that group's settings already hold the new values.
  function adjustChanged(part = 'colour') {
    const kind = kindOf(part);
    droppedAdjust = null;
    // Changes of another kind that are only shown are applied first.
    if (adjust && adjust.kind !== kind) settleAdjust(true);
    const words = SHOWN[kind];
    if (!words.changes()) {
      if (adjust) {
        showOriginal(adjust.layerId);
        adjust = null;
        stopWorker();
        setStatus(SHOWN[part].nothing);
      }
    } else {
      if (!adjust) {
        // A selection that is being moved is put down first: the changes are for the layer as it then is.
        settleTransform(true);
        const id = state.doc.active;
        const snap = state.snaps.get(id).canvas;
        try {
          adjust = {
            kind,
            part,
            layerId: id,
            source: snap.getContext('2d').getImageData(0, 0, snap.width, snap.height),
            out: snap.getContext('2d').createImageData(snap.width, snap.height),
            compare: false,
          };
        } catch (err) {
          words.reset();
          setStatus('Could not read this layer to change it (' + err.message + ')', true);
        }
      }
      if (adjust) {
        adjust.part = partShown(part);
        adjust.compare = false;
        queueAdjust();
        setStatus(SHOWN[part].changes()
          ? words.shown((state.sel ? 'what is selected on ' : '') + Layers.get(state.doc, adjust.layerId).name)
          : SHOWN[part].nothing);
      }
    }
    renderShown();
    renderControls();
  }

  // Makes the changes part of the layer, as one undo step. True when there were
  // any. `onTheWay` says another action asked for it: the next status line then
  // starts by telling that it happened.
  function settleAdjust(onTheWay) {
    if (!adjust) return false;
    showAdjust(false, true);
    const { layerId: id, kind } = adjust;
    const { label, applied } = SHOWN[kind]; // read before the reset: what is shown decides the words
    adjust = null;
    stopWorker();
    SHOWN[kind].reset();
    commit(label, [id]);
    const said = applied + Layers.get(state.doc, id).name;
    setStatus(said);
    if (onTheWay) {
      statusPrefix = said + '. ';
      Promise.resolve().then(() => { statusPrefix = ''; });
    }
    return true;
  }

  // Drops the changes of one group: `group`, or the one changed last. Its
  // controls are back at zero, and what the other group shows stays; with
  // nothing left the layer is as it was. Redo brings them back, until something
  // else is done.
  function dropAdjust(group) {
    const part = group || (adjust ? adjust.part : 'colour');
    if (adjust) droppedAdjust = { kind: adjust.kind, part, layerId: adjust.layerId, settings: SHOWN[adjust.kind].take(), next: droppedAdjust };
    SHOWN[part].reset();
    if (adjust && SHOWN[adjust.kind].changes()) {
      adjust.part = partShown(part);
      adjust.compare = false;
      queueAdjust();
    } else if (adjust) {
      showOriginal(adjust.layerId);
      adjust = null;
      stopWorker();
    }
    renderShown();
    renderControls();
    setStatus(SHOWN[part].dropped + (droppedAdjust ? '. Redo brings the changes back' : ''));
  }

  // Redo after a drop: the same changes, shown again. False when there is nothing to bring back.
  function bringBackAdjust() {
    const dropped = droppedAdjust;
    droppedAdjust = null;
    if (!dropped || !canAdjust() || state.doc.active !== dropped.layerId) return false;
    SHOWN[dropped.kind].give(dropped.settings);
    adjustChanged(dropped.part);
    if (!adjust) return false;
    droppedAdjust = dropped.next; // what was dropped before it can come back too
    renderControls();
    setStatus(SHOWN[dropped.part].back);
    return true;
  }

  const signed = (v) => (v > 0 ? '+' : '') + v;

  // Writes a text only when it is new, so that a screen reader is not told the
  // same thing again. `target` is an element or an element's id.
  function setText(target, text) {
    const el = typeof target === 'string' ? $(target) : target;
    if (el.textContent !== text) el.textContent = text;
  }

  function renderAdjust() {
    for (const key of ADJUST_SLIDERS) {
      $('adj-' + key).value = adjSettings[key];
      setText('adj-' + key + '-out', signed(adjSettings[key]) + (key === 'hue' ? '°' : ''));
    }
    const layer = state.doc ? Layers.activeLayer(state.doc) : null;
    let scope = 'Applies to: no layer';
    if (layer && !layer.visible) scope = 'Hidden layer, show it first: ' + layer.name;
    else if (shownIs('colour') && adjust.compare) scope = 'Showing as it was: ' + layer.name;
    else if (layer) scope = 'Applies to: ' + (state.sel ? 'what is selected on ' : '') + layer.name;
    setText('adjust-scope', scope);

    const channel = curveChannel();
    for (const option of Array.from($('curve-channel').options)) {
      const changed = !Adjust.isIdentityCurve(adjSettings.curves[option.value] || Adjust.identityCurve());
      setText(option,(CURVE_NAMES[option.value] || option.value) + (changed ? ' (changed)' : ''));
    }
    const points = adjSettings.curves[channel];
    curvePoint = Math.max(0, Math.min(curvePoint, points.length - 1));
    const p = points[curvePoint];
    setText('curve-point', 'Point ' + (curvePoint + 1) + ' of ' + points.length + ': ' + p.x + ' gives ' + p.y);
    $('btn-adjust-compare').setAttribute('aria-pressed', String(shownIs('colour') && adjust.compare));
    drawCurve();
  }

  function drawCurve() {
    const el = $('curve');
    const dpr = window.devicePixelRatio || 1;
    const w = el.clientWidth || 256;
    const h = el.clientHeight || 180;
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
    }
    const c = el.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); // all of it, in its own pixels (renderView)
    c.clearRect(0, 0, el.width, el.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const iw = w - 2 * CURVE_PAD;
    const ih = h - 2 * CURVE_PAD;
    const sx = (x) => CURVE_PAD + (x / 255) * iw;
    const sy = (y) => CURVE_PAD + (1 - y / 255) * ih;

    // Dark to light along the bottom: which way the tones run.
    const tones = c.createLinearGradient(sx(0), 0, sx(255), 0);
    tones.addColorStop(0, '#000');
    tones.addColorStop(1, '#fff');
    c.fillStyle = tones;
    c.fillRect(sx(0), h - 4, iw, 3);

    c.lineWidth = 1;
    c.strokeStyle = themeColour('--border', '#333333');
    c.beginPath();
    for (let i = 0; i <= 4; i++) {
      c.moveTo(Math.round(sx(i * 63.75)) + 0.5, sy(255));
      c.lineTo(Math.round(sx(i * 63.75)) + 0.5, sy(0));
      c.moveTo(sx(0), Math.round(sy(i * 63.75)) + 0.5);
      c.lineTo(sx(255), Math.round(sy(i * 63.75)) + 0.5);
    }
    c.stroke();
    c.strokeStyle = themeColour('--control-border', '#808080');
    c.beginPath();
    c.moveTo(sx(0), sy(0));
    c.lineTo(sx(255), sy(255));
    c.stroke();

    const points = curvePoints();
    const lut = Adjust.curveLut(points);
    c.strokeStyle = CURVE_COLOURS[curveChannel()] || themeColour('--text', '#e8e8e8');
    c.lineWidth = 1.5;
    c.beginPath();
    for (let x = 0; x < 256; x++) {
      if (x === 0) c.moveTo(sx(x), sy(lut[x]));
      else c.lineTo(sx(x), sy(lut[x]));
    }
    c.stroke();
    points.forEach((p, i) => {
      c.beginPath();
      c.arc(sx(p.x), sy(p.y), i === curvePoint ? 5 : 4, 0, Math.PI * 2);
      c.fillStyle = i === curvePoint ? themeColour('--accent', '#ffffff') : themeColour('--stage', '#000');
      c.fill();
      c.stroke();
    });
  }

  // Where a pointer is on the curve, in curve units, and how far a point's reach is there.
  function curveValue(ev) {
    const box = $('curve').getBoundingClientRect();
    const iw = (box.width || 256) - 2 * CURVE_PAD;
    const ih = (box.height || 180) - 2 * CURVE_PAD;
    return {
      x: ((ev.clientX - box.left - CURVE_PAD) / iw) * 255,
      y: (1 - (ev.clientY - box.top - CURVE_PAD) / ih) * 255,
      rx: (CURVE_REACH / iw) * 255,
      ry: (CURVE_REACH / ih) * 255,
    };
  }

  function setCurve(points, index) {
    if (!beginShown('colour')) return;
    if (setColour({ ...adjSettings, curves: { ...adjSettings.curves, [curveChannel()]: points } }, index)) return;
    renderAdjust();
  }

  // New light and colour settings, and the curve point that is then selected. False when there is no room for them beside the filters.
  function setColour(next, point = curvePoint) {
    if (!lookFits(next, fxSettings)) return false;
    adjSettings = next;
    curvePoint = point;
    adjustChanged('colour');
    return true;
  }

  // The first and the last point hold the curve's ends: they move but do not go.
  function removeCurvePoint(index) {
    const points = curvePoints();
    if (index <= 0 || index >= points.length - 1) {
      setStatus('The first and last point stay. Move them instead', true);
      return;
    }
    setCurve(Adjust.removePoint(points, index), index - 1);
  }

  function addCurvePoint(x, y) {
    const points = curvePoints();
    if (points.length >= Adjust.MAX_POINTS) {
      setStatus('A curve can have at most ' + Adjust.MAX_POINTS + ' points', true);
      return false;
    }
    if (points.some((p) => p.x === Math.round(x))) {
      setStatus('There is a point there already', true);
      return false;
    }
    const added = Adjust.addPoint(points, x, y);
    setCurve(added.points, added.index);
    return true;
  }

  for (const key of ADJUST_SLIDERS) {
    $('adj-' + key).addEventListener('input', () => {
      // The value is read first: putting down another kind of change redraws the sliders.
      const value = $('adj-' + key).value;
      if (!beginShown('colour') || !setColour(Adjust.clean({ ...adjSettings, [key]: value }))) renderAdjust(); // puts the slider back
    });
  }

  $('curve-channel').addEventListener('change', () => {
    curvePoint = 0;
    renderAdjust();
    renderControls();
    setStatus('Curve for ' + (curveChannel() === 'rgb' ? 'all colours' : CURVE_NAMES[curveChannel()].toLowerCase()));
  });

  $('curve').addEventListener('pointerdown', (ev) => {
    if (!canAdjust() || ev.button !== 0) return;
    const v = curveValue(ev);
    const hit = Adjust.hitPoint(curvePoints(), v.x, v.y, v.rx, v.ry);
    if (hit >= 0) {
      curvePoint = hit;
      renderAdjust();
    } else if (!addCurvePoint(v.x, v.y)) {
      return;
    }
    curveDrag = true;
    try { $('curve').setPointerCapture(ev.pointerId); } catch (err) { /* not capturable */ }
  });

  $('curve').addEventListener('pointermove', (ev) => {
    if (!canAdjust()) return;
    const v = curveValue(ev);
    if (curveDrag) {
      setCurve(Adjust.movePoint(curvePoints(), curvePoint, v.x, v.y), curvePoint);
    } else {
      // A hand over a point that can be taken hold of.
      $('curve').classList.toggle('over-point', Adjust.hitPoint(curvePoints(), v.x, v.y, v.rx, v.ry) >= 0);
    }
  });

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    $('curve').addEventListener(type, () => { curveDrag = false; });
  }

  $('curve').addEventListener('dblclick', (ev) => {
    if (!canAdjust()) return;
    const v = curveValue(ev);
    const hit = Adjust.hitPoint(curvePoints(), v.x, v.y, v.rx, v.ry);
    if (hit >= 0) removeCurvePoint(hit);
  });

  // The curve from the keyboard: pick a point, move it, add one, remove one.
  $('curve').addEventListener('keydown', (ev) => {
    if (!canAdjust() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const points = curvePoints();
    const p = points[curvePoint];
    const step = ev.shiftKey ? 10 : 1;
    const pick = (index) => {
      curvePoint = Math.max(0, Math.min(points.length - 1, index));
      renderAdjust();
    };
    if (ev.key === 'PageDown') pick(curvePoint + 1);
    else if (ev.key === 'PageUp') pick(curvePoint - 1);
    else if (ev.key === 'Home') pick(0);
    else if (ev.key === 'End') pick(points.length - 1);
    else if (ev.key === 'ArrowLeft') setCurve(Adjust.movePoint(points, curvePoint, p.x - step, p.y), curvePoint);
    else if (ev.key === 'ArrowRight') setCurve(Adjust.movePoint(points, curvePoint, p.x + step, p.y), curvePoint);
    else if (ev.key === 'ArrowUp') setCurve(Adjust.movePoint(points, curvePoint, p.x, p.y + step), curvePoint);
    else if (ev.key === 'ArrowDown') setCurve(Adjust.movePoint(points, curvePoint, p.x, p.y - step), curvePoint);
    else if (ev.key === 'Insert') {
      // Halfway to the next point (or the one before), on the curve as it runs now.
      const other = points[curvePoint + 1] || points[curvePoint - 1];
      const x = Math.round((p.x + other.x) / 2);
      addCurvePoint(x, Adjust.curveLut(points)[x]);
    } else if (ev.key === 'Delete' || ev.key === 'Backspace') removeCurvePoint(curvePoint);
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  });

  // A button that turns itself off loses the focus to nowhere; these hand it on.
  function keepFocus(button, next, act) {
    const had = document.activeElement === button;
    act();
    if (had && button.disabled) next.focus();
  }

  $('btn-curve-reset').addEventListener('click', () => {
    if (!canAdjust()) return;
    const name = curveChannel() === 'rgb' ? 'all colours' : CURVE_NAMES[curveChannel()].toLowerCase();
    keepFocus($('btn-curve-reset'), $('curve'), () => setCurve(Adjust.identityCurve(), 0));
    setStatus('Straightened the curve for ' + name);
  });
  $('btn-adjust-apply').addEventListener('click', () => {
    if (ready() && shownIs('colour')) keepFocus($('btn-adjust-apply'), $('adj-brightness'), applyShown);
  });
  $('btn-adjust-reset').addEventListener('click', () => {
    if (ready() && (!adjust || shownIs('colour'))) keepFocus($('btn-adjust-reset'), $('adj-brightness'), () => dropAdjust('colour'));
  });
  $('btn-adjust-compare').addEventListener('click', () => toggleCompare('colour'));

  // ---------- background and filters ----------

  // Removing a background and the simple filters are shown before they are
  // applied in the same way as light and colour (see `adjust` above): each has
  // its own settings and its own words.

  const MATTE_SLIDERS = ['tolerance', 'softness'];
  const FILTER_SLIDERS = ['pixel', 'flatten', 'blur', 'sharpen', 'noise', 'scanlines', 'gap'];
  let matteSettings = Matte.defaults();
  let matteOn = false;       // the background is being removed (shown, or to be shown)
  let matteAuto = true;      // no colour has been chosen for this image yet: the first change takes it from the layer's border
  let matteCount = null;     // how see-through the result is: { clear, soft, solid }
  let fxSettings = Filters.defaults();
  // Background with a model (src/bg-model.js): the mask the model found, as a picture's RGBA at the layer's size (white: the figure),
  // while it is shown. Each mask has a number, so that a new one is worked out again (settingsKey) and Redo brings back the one dropped.
  let cut = null;            // { n, mask, model } shown, or null
  let cutKept = null;        // the last one, for Redo after Reset
  let cuts = 0;

  // The kinds (`look`, `matte`, `cutout`), and the two parts of `look`, `colour`
  // and `filter`, which have words and settings but are worked out by it.
  const LOOK = ['colour', 'filter'];
  const kindOf = (part) => (LOOK.includes(part) ? 'look' : part);
  const lookShown = () => LOOK.filter((part) => SHOWN[part].changes());
  // Whether these settings fit in memory together; the status line says it when they do not.
  const lookFits = (colour, filter) => !overBudget('look', { colour, filter },
    Adjust.isIdentity(colour) ? SHOWN.filter.what : SHOWN.colour.what + ' and ' + SHOWN.filter.what);
  // The group that counts as changed last: `part`, or the other one when `part` changes nothing any more.
  const partShown = (part) => (SHOWN[part].changes() ? part : lookShown()[0]);

  const SHOWN = {
    look: {
      get label() { return lookShown().length > 1 ? 'Light and colour, filters' : SHOWN[lookShown()[0]].label; },
      get what() { return lookShown().map((part) => SHOWN[part].what).join(' and '); },
      get applied() { return lookShown().length > 1 ? 'Applied light and colour and the filters to ' : SHOWN[lookShown()[0]].applied; },
      get offThread() { return SHOWN.filter.changes(); }, // light and colour alone is quick
      paint: (source, out) => { Work.run('look', source.data, source.width, source.height, SHOWN.look.take(), out.data); },
      changes: () => lookShown().length > 0,
      reset() { for (const part of LOOK) SHOWN[part].reset(); },
      take: () => ({ colour: SHOWN.colour.take(), filter: SHOWN.filter.take() }),
      give(settings) { for (const part of LOOK) SHOWN[part].give(settings[part]); },
      shown: (where) => (lookShown().length > 1
        ? 'Light and colour and the filters are shown on ' + where + '. Enter or Apply keeps both, Escape drops the ' + SHOWN[adjust.part].what
        : SHOWN[lookShown()[0]].shown(where)),
    },
    colour: {
      label: 'Light and colour',
      what: 'light and colour changes',
      changes: () => !Adjust.isIdentity(adjSettings),
      reset() {
        adjSettings = Adjust.defaults();
        curvePoint = 0;
        $('curve-channel').value = 'rgb';
      },
      take: () => adjSettings,
      give: (settings) => { adjSettings = settings; },
      shown: (where) => 'Light and colour changes are shown on ' + where + '. Enter or Apply keeps them, Escape or Reset all drops them',
      nothing: 'Light and colour: nothing is changed',
      applied: 'Applied light and colour to ',
      dropped: 'Light and colour set back to zero',
      back: 'Brought the light and colour changes back. Enter or Apply keeps them, Escape or Reset all drops them',
    },
    matte: {
      label: 'Remove background',
      what: 'background removal',
      offThread: true,
      paint: (source, out) => SHOWN.matte.after(Work.run('matte', source.data, source.width, source.height, matteSettings, out.data)),
      // What the run says beside the pixels: how see-through the result is.
      after(count) {
        matteCount = count;
        renderMatte();
      },
      changes: () => matteOn,
      // The colour and the sliders stay as they are: after Apply, the same
      // colour is what a further change goes on removing.
      reset() {
        matteOn = false;
        matteCount = null;
      },
      take: () => matteSettings,
      give: (settings) => {
        matteSettings = settings;
        matteOn = true;
      },
      shown: (where) => 'The background is removed on ' + where + '. Enter or Apply keeps it, Escape or Reset drops it',
      nothing: 'The background is as it was',
      applied: 'Removed the background on ',
      dropped: 'The background is back',
      back: 'Removed the background again. Enter or Apply keeps it, Escape or Reset drops it',
    },
    // Quick (one pass), so worked out here; the model's run in ComfyUI came before it.
    cutout: {
      label: 'Remove background with a model',
      what: 'background removal',
      paint: (source, out) => Matte.cutByGrey(source.data, cut && cut.mask, out.data),
      changes: () => !!cut,
      reset() { cut = null; },
      take: () => ({ n: cut ? cut.n : 0 }),
      give: (settings) => { cut = cutKept && cutKept.n === settings.n ? cutKept : null; },
      shown: (where) => 'The background ' + (cut ? cut.model + ' found ' : '') + 'is removed on ' + where + '. Enter or Apply keeps it, Escape or Reset drops it',
      nothing: 'The background is as it was',
      applied: 'Removed the background with a model on ',
      dropped: 'The background is back',
      back: 'Removed the background again. Enter or Apply keeps it, Escape or Reset drops it',
    },
    filter: {
      label: 'Filters',
      what: 'filters',
      changes: () => !Filters.isIdentity(fxSettings),
      reset() { fxSettings = Filters.defaults(); },
      take: () => fxSettings,
      give: (settings) => { fxSettings = settings; },
      shown: (where) => 'The filters are shown on ' + where + '. Enter or Apply keeps them, Escape or Reset drops them',
      nothing: 'Filters: nothing is changed',
      applied: 'Applied the filters to ',
      dropped: 'The filters are off',
      back: 'Brought the filters back. Enter or Apply keeps them, Escape or Reset drops them',
    },
  };

  const shownIs = (part) => !!adjust && adjust.kind === kindOf(part) && SHOWN[part].changes();
  // The Background group's Apply, Reset and Compare serve both its kinds: a colour taken away, and a model's mask.
  function backgroundShown() { return shownIs('matte') || shownIs('cutout'); }

  function renderShown() {
    renderAdjust();
    renderMatte();
    renderFilters();
  }

  // Compare for any kind: the layer as it was, and back.
  function toggleCompare(kind) {
    if (!ready() || !shownIs(kind)) return;
    showAdjust(!adjust.compare);
    renderShown();
    setStatus(adjust.compare ? 'Showing the layer as it was. Press Compare again for the changes' : 'Showing the changes');
  }

  // A change in one of these groups: changes of another kind that are only
  // shown, or a selection being moved, are put down first.
  function beginShown(part) {
    if (!canAdjust()) return false;
    setPeek(false);
    if (adjust && adjust.kind !== kindOf(part)) settleAdjust(true);
    settleTransform(true);
    return true;
  }

  // ----- background -----

  const hexOfKey = (key) => Values.rgbToHex(key.r, key.g, key.b);

  function scopeLine(kind, verb) {
    const layer = state.doc ? Layers.activeLayer(state.doc) : null;
    if (!layer) return verb + ': no layer';
    if (!layer.visible) return 'Hidden layer, show it first: ' + layer.name;
    if (shownIs(kind) && adjust.compare) return 'Showing as it was: ' + layer.name;
    return verb + ': ' + (state.sel ? 'what is selected on ' : '') + layer.name;
  }

  // scopeLine in a few words, for the end of a group's heading.
  function scopeWords(kind) {
    const layer = state.doc ? Layers.activeLayer(state.doc) : null;
    if (!layer) return '';
    if (!layer.visible) return 'Hidden layer';
    if (shownIs(kind) && adjust.compare) return 'As it was';
    return state.sel ? 'Selection' : layer.name;
  }

  // Background's two tabs (John, 2026-12-11: "Två flikar"): one colour, or a model. The tab shown is kept.
  const BG_TAB_KEY = 'bloom-background-tab';
  let backgroundTab = 'colour';
  function showBackgroundTab(tab, starting) {
    backgroundTab = tab === 'model' ? 'model' : 'colour';
    for (const [t, panel] of [['colour', 'mat-colour'], ['model', 'mat-by-model']]) {
      $('mat-tab-' + t).setAttribute('aria-selected', String(t === backgroundTab));
      $(panel).hidden = t !== backgroundTab;
    }
    try { window.localStorage.setItem(BG_TAB_KEY, backgroundTab); } catch (err) { /* full or off: shown this time */ }
    if (!starting) renderMatte(); // the line over the tabs says what the tab shown does
  }
  $('mat-tab-colour').addEventListener('click', () => showBackgroundTab('colour'));
  $('mat-tab-model').addEventListener('click', () => showBackgroundTab('model'));
  let storedTab = null;
  try { storedTab = window.localStorage.getItem(BG_TAB_KEY); } catch (err) { /* off: the Colour tab */ }
  showBackgroundTab(storedTab, true);

  function renderMatte() {
    for (const key of MATTE_SLIDERS) {
      $('mat-' + key).value = matteSettings[key];
      setText('mat-' + key + '-out', String(matteSettings[key]));
    }
    $('mat-mode').value = matteSettings.mode;
    $('mat-clean').checked = matteSettings.clean;
    // At the end of the group's heading, as Refine's: a word or the layer's name, and all of it in the hover text (the group and
    // Refine at its tallest fit without scrolling; 2026-12-11).
    // The kind shown, if it is Background's: Compare in Light and colour or Filters is not "As it was" here (code review 2026-12-11).
    const kind = backgroundShown() ? adjust.kind : 'matte';
    const scope = scopeLine(kind, 'Removes from');
    setText('mat-scope', scopeWords(kind));
    $('mat-scope').title = scope;
    const model = shownIs('cutout') && cut;
    // On the Model tab with nothing shown, the line says what the model does, not which colour would go.
    const waiting = backgroundTab === 'model' && !backgroundShown();
    const known = !matteAuto && !model && !waiting;
    // The swatch: the colour over its checkerboard, or the bare checkerboard while there is none.
    $('mat-key').style.backgroundColor = known ? hexOfKey(matteSettings.key) : '';
    $('mat-key').style.backgroundImage = known ? 'none' : '';
    const giver = state.doc ? Layers.activeLayer(state.doc).name : '';
    setText('mat-all-hint', state.doc && state.doc.layers.length > 1
      ? 'Cuts every other layer to the shape of ' + giver + '. Remove its background first.'
      : 'For pictures of one figure, one on each layer.');
    let info = model ? 'Removes what ' + model.model + ' found to be background' + (state.sel ? ' inside the selection.' : '.')
      : waiting ? 'A model finds the figure, and the rest is removed.'
        : 'The colour to remove is taken from the border of the layer.';
    if (known) {
      info = 'Removes ' + hexOfKey(matteSettings.key) + (state.sel ? ' inside the selection.' : '.');
      if (shownIs('matte') && matteCount && !state.sel) {
        const all = matteCount.clear + matteCount.soft + matteCount.solid;
        info += ' ' + (all ? Math.round(((matteCount.clear + matteCount.soft) / all) * 100) : 0) + '% of the layer is then see-through.';
      }
    }
    setText('mat-info', info);
    $('btn-mat-compare').setAttribute('aria-pressed', String(backgroundShown() && adjust.compare));
  }

  // A control of the group changed: the background is (still) being removed.
  // The colour comes with the change (the brush colour), or is taken from the
  // layer's border: when asked for, and the first time for an image.
  function matteChanged(change, fromBorder) {
    if (!beginShown('matte')) {
      renderMatte();
      return;
    }
    let key = change.key;
    if (fromBorder || (!key && matteAuto)) {
      const snap = state.snaps.get(state.doc.active).canvas;
      key = Matte.guessKey(snap.getContext('2d').getImageData(0, 0, snap.width, snap.height).data, snap.width, snap.height);
      if (!key) {
        // Guessing white here would remove something else than the user sees.
        setStatus('The border of this layer is see-through, so there is no colour to take from it. Pick the colour with the pipette, then press Brush colour', true);
        renderMatte();
        return;
      }
    }
    const next = Matte.clean({ ...matteSettings, ...change, ...(key ? { key } : {}) });
    if (overBudget('matte', next)) {
      renderMatte();
      return;
    }
    matteSettings = next;
    matteAuto = false;
    matteOn = true;
    adjustChanged('matte');
  }

  for (const key of MATTE_SLIDERS) {
    $('mat-' + key).addEventListener('input', () => matteChanged({ [key]: $('mat-' + key).value }));
  }
  $('mat-mode').addEventListener('change', () => matteChanged({ mode: $('mat-mode').value }));
  $('mat-clean').addEventListener('change', () => matteChanged({ clean: $('mat-clean').checked }));
  $('btn-mat-edge').addEventListener('click', () => matteChanged({}, true));
  $('btn-mat-brush').addEventListener('click', () => {
    matteChanged({ key: { r: parseInt(state.color.slice(1, 3), 16), g: parseInt(state.color.slice(3, 5), 16), b: parseInt(state.color.slice(5, 7), 16) } });
  });
  $('btn-mat-apply').addEventListener('click', () => {
    if (ready() && backgroundShown()) keepFocus($('btn-mat-apply'), $('mat-tolerance'), applyShown);
  });
  $('btn-mat-reset').addEventListener('click', () => {
    if (ready() && backgroundShown()) keepFocus($('btn-mat-reset'), $('mat-tolerance'), () => dropAdjust(adjust.kind));
  });
  $('btn-mat-compare').addEventListener('click', () => toggleCompare(adjust ? adjust.kind : 'matte'));

  // Background with a model (src/bg-model.js): the active layer is sent to ComfyUI as it is at the last step, and the mask that comes
  // back is shown on it, as the colour's removal is. Nothing is shown when the image or the active layer changed in between.
  const cutout = {
    // The active layer for the model: { id, png (a PNG data URL), since }, or null (the status line says why). Changes only shown of
    // another kind are applied first, as for any change; a mask already shown stays, and the new one takes its place.
    layer() {
      if (!beginShown('cutout')) {
        setStatus(state.doc ? 'The active layer is hidden. Show it first' : 'Open an image first', true);
        return null;
      }
      const id = state.doc.active;
      return { id, png: state.snaps.get(id).canvas.toDataURL('image/png'), since: pictureChanges };
    },
    // The mask (a loaded picture, any size) for the layer `from` (layer()'s answer), found by `model`: shown, and true. False when the
    // image changed after `from`, or another layer is active (the status line says so).
    show(picture, from, model) {
      if (!canAdjust() || pictureChanges !== from.since || state.doc.active !== from.id) {
        setStatus('The image changed while the model looked at it: nothing was done. Press With a model again', true);
        return false;
      }
      const c = makeCanvas(state.doc.width, state.doc.height), ctx = c && c.getContext('2d');
      if (!ctx) return false;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(picture, 0, 0, c.width, c.height);
      cut = cutKept = { n: ++cuts, mask: ctx.getImageData(0, 0, c.width, c.height).data, model };
      adjustChanged('cutout');
      return true;
    },
  };

  // Every other layer gets the active layer's transparency on top of its own,
  // so that pictures of one figure get one and the same outline.
  function sameOutline() {
    if (!ready() || state.doc.layers.length < 2) return;
    settlePending(true);
    const from = Layers.activeLayer(state.doc);
    const canvas = state.pix.get(from.id);
    const mask = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const shape = Matte.count(mask);
    if (shape.clear + shape.soft === 0) {
      setStatus(from.name + ' has no see-through part, so it has no outline to give. Remove its background first', true);
      return;
    }
    if (shape.solid + shape.soft === 0) {
      setStatus(from.name + ' is empty: giving its outline to the other layers would rub them out', true);
      return;
    }
    const others = state.doc.layers.filter((layer) => layer.id !== from.id).map((layer) => layer.id);
    for (const id of others) {
      const ctx = state.pix.get(id).getContext('2d');
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      Matte.copyAlpha(image.data.slice(), mask, image.data);
      ctx.putImageData(image, 0, 0);
    }
    commit('Same outline on every layer', others);
    setStatus('Gave ' + others.length + (others.length === 1 ? ' layer' : ' layers') + ' the outline of ' + from.name);
  }
  $('btn-mat-all').addEventListener('click', sameOutline);

  // Each layer as a PNG of its own: its pixels as they are, whatever its
  // opacity, blend mode or whether it shows.
  // `taken` holds names (in lower case) that must not be used, such as the
  // files already in the folder; each layer's name is added to it.
  function buildLayerImages(taken) {
    const used = taken || new Set();
    return Promise.all(state.doc.layers.map(async (layer) => {
      const name = Batch.name(Batch.layerBase(state.name, Values.baseName(layer.name + '.x')) + '.x', '', 'png', used);
      return { blob: await pngOf(state.pix.get(layer.id)), name };
    }));
  }

  // Into the project's image/ folder, or with no project into a folder the
  // user picks. A layer whose name is taken there gets a number: nothing is overwritten.
  async function saveLayers() {
    if (state.busy || !state.doc || drag) return;
    settlePending(true);
    setBusy(true);
    try {
      const name = project();
      const folder = name ? null : await window.kajiba.files.chooseFolder({ title: 'Save each layer into which folder?' });
      if (!name && !folder) {
        setStatus('Save cancelled');
        return;
      }
      const images = await buildLayerImages();
      const names = [];
      for (const image of images) {
        const bytes = await bytesOf(image.blob);
        names.push(name ? await window.kajiba.projects.export(name, EDITOR, image.name, bytes) : await window.kajiba.files.writeNew(folder, image.name, bytes));
      }
      setStatus('Saved ' + names.length + (names.length === 1 ? ' layer ' : ' layers ') + (name ? 'into ' + name : 'in ' + Values.lastPart(folder)) + ': ' + names.join(', '));
    } catch (err) {
      setStatus('Could not save the layers: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }
  $('btn-save-layers').addEventListener('click', saveLayers);

  // ----- filters -----

  function renderFilters() {
    for (const key of FILTER_SLIDERS) {
      $('fx-' + key).value = fxSettings[key];
      setText('fx-' + key + '-out', String(fxSettings[key]));
    }
    $('fx-edges').checked = fxSettings.edges;
    setText('fx-scope', scopeLine('filter', 'Applies to'));
    $('btn-fx-compare').setAttribute('aria-pressed', String(shownIs('filter') && adjust.compare));
  }

  for (const key of FILTER_SLIDERS) {
    $('fx-' + key).addEventListener('input', () => {
      const value = $('fx-' + key).value;
      if (!beginShown('filter')) {
        renderFilters();
        return;
      }
      const next = Filters.clean({ ...fxSettings, [key]: value });
      if (!lookFits(adjSettings, next)) {
        renderFilters();
        return;
      }
      fxSettings = next;
      adjustChanged('filter');
    });
  }
  // Keep the outlines smooth: a setting of Flatten colours, shown at once like the sliders.
  $('fx-edges').addEventListener('change', () => {
    if (!beginShown('filter')) {
      renderFilters();
      return;
    }
    fxSettings = Filters.clean({ ...fxSettings, edges: $('fx-edges').checked });
    adjustChanged('filter');
  });
  $('btn-fx-apply').addEventListener('click', () => {
    if (ready() && shownIs('filter')) keepFocus($('btn-fx-apply'), $('fx-pixel'), applyShown);
  });
  $('btn-fx-reset').addEventListener('click', () => {
    if (ready() && shownIs('filter')) keepFocus($('btn-fx-reset'), $('fx-pixel'), () => dropAdjust('filter'));
  });
  $('btn-fx-compare').addEventListener('click', () => toggleCompare('filter'));

  // ---------- mask, compare, many files ----------

  // ----- a mask for an inpainting tool -----

  // What is painted on the active layer is the mask: white where it is
  // painted, black where it is not (or the other way round), as a picture of
  // the image's size.
  function buildMask() {
    if (!state.doc) return Promise.reject(new Error('There is no image'));
    const layer = Layers.activeLayer(state.doc);
    const source = state.pix.get(layer.id);
    const out = makeCanvas(source.width, source.height);
    const image = source.getContext('2d').getImageData(0, 0, source.width, source.height);
    const painted = Mask.coverage(image.data);
    Mask.toImage(image.data.slice(), $('mask-invert').checked, image.data);
    out.getContext('2d').putImageData(image, 0, 0);
    return pngOf(out).then((blob) => ({ blob, name: state.name + '-mask.png', width: out.width, height: out.height, painted, layer: layer.name }));
  }

  const maskSaid = (made) => made.width + ' × ' + made.height + ', ' + (Math.round(made.painted * 10) / 10) + '% of ' + made.layer
    + ' is painted). Hide or remove ' + made.layer + ' before you save the picture itself';

  // A mask that is all black or all white is no mask: most likely the wrong layer is active.
  function maskTrouble(made) {
    if (made.painted === 0) return 'Nothing is painted on ' + made.layer + ', so the mask would be empty. Paint on a layer of its own what should be redone';
    if (made.painted >= 100) return 'Every pixel of ' + made.layer + ' is painted, so the mask would cover everything. Is the layer you painted the mask on the active one?';
    return '';
  }

  async function saveMask() {
    if (!ready()) return;
    settlePending(true);
    try {
      const made = await buildMask();
      if (maskTrouble(made)) {
        setStatus(maskTrouble(made), true);
        return;
      }
      // Into the project's image/ folder, as Export; with no project where the save dialog says.
      const bytes = await bytesOf(made.blob);
      const name = project();
      const where = name ? await window.kajiba.projects.export(name, EDITOR, made.name, bytes) : await saveAs('Save the mask', made.name, Values.saveFormat('png'), bytes);
      setStatus(where ? 'Saved the mask ' + Values.lastPart(where) + (name ? ' into ' + name : '') + ' (' + maskSaid(made) : 'Save cancelled');
    } catch (err) {
      setStatus('Could not save the mask: ' + err.message, true);
    }
  }

  async function copyMask() {
    if (!ready()) return;
    settlePending(true);
    try {
      const made = await buildMask();
      if (maskTrouble(made)) {
        setStatus(maskTrouble(made), true);
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': made.blob })]);
      setStatus('Copied the mask to the clipboard (' + maskSaid(made));
    } catch (err) {
      setStatus('Could not copy the mask: ' + err.message, true);
    }
  }

  // A layer to paint the mask on: on top of everything, see-through enough to
  // show the picture under the paint, with the brush in hand.
  function newMaskLayer() {
    if (!ready()) return;
    settlePending(true);
    const id = state.doc.nextId;
    state.doc = Layers.move(Layers.set(Layers.add(state.doc, { name: 'Mask' }), id, { opacity: 0.6 }), id, state.doc.layers.length);
    state.pix.set(id, makeCanvas(state.doc.width, state.doc.height));
    commit('Add mask layer', [id]);
    setTool('brush');
    setStatus('Added the layer Mask on top. Paint on it what should be redone, in a colour that shows against the picture, then Inpaint in Refine and inpaint, or save or copy the mask');
  }

  // What is painted on the active layer, cut out of the layer below it (or all but that).
  function cutWithMask(keep) {
    if (!ready()) return;
    const at = Layers.indexOf(state.doc, state.doc.active);
    if (at <= 0) return;
    settlePending(true);
    const mask = Layers.activeLayer(state.doc);
    const below = state.doc.layers[at - 1];
    const maskCanvasOf = state.pix.get(mask.id);
    const maskData = maskCanvasOf.getContext('2d').getImageData(0, 0, maskCanvasOf.width, maskCanvasOf.height).data;
    if (Mask.coverage(maskData) === 0) {
      setStatus('Nothing is painted on ' + mask.name + ', so there is nothing to cut with', true);
      return;
    }
    const ctx = state.pix.get(below.id).getContext('2d');
    const image = ctx.getImageData(0, 0, maskCanvasOf.width, maskCanvasOf.height);
    Mask.cut(image.data.slice(), maskData, keep, image.data);
    ctx.putImageData(image, 0, 0);
    commit(keep ? 'Keep only the masked part' : 'Cut out the masked part', [below.id]);
    setStatus(keep ? 'Kept only what ' + mask.name + ' covers of ' + below.name : 'Cut what ' + mask.name + ' covers out of ' + below.name);
  }

  // The group names the layer it reads and the layer it cuts.
  function renderMask() {
    const doc = state.doc;
    const layer = doc ? Layers.activeLayer(doc) : null;
    const at = doc ? Layers.indexOf(doc, doc.active) : -1;
    setText('mask-scope', layer ? 'The mask is what is painted on ' + layer.name + '.' : 'The mask is what is painted on the active layer.');
    let cut = 'Cuts the layer below the active one to the shape of what is painted on it.';
    if (layer && at > 0) cut = 'Cuts ' + doc.layers[at - 1].name + ' to the shape of what is painted on ' + layer.name + '.';
    else if (layer) cut = layer.name + ' has no layer below it to cut.';
    setText('mask-cut-hint', cut);
    // One line each, cut short with dots: the whole text is in the tooltip.
    $('mask-scope').title = $('mask-scope').textContent;
    $('mask-cut-hint').title = cut;
  }

  $('btn-mask-new').addEventListener('click', newMaskLayer);
  $('btn-mask-save').addEventListener('click', saveMask);
  $('btn-mask-copy').addEventListener('click', copyMask);
  $('btn-mask-cut').addEventListener('click', () => cutWithMask(false));
  $('btn-mask-keep').addEventListener('click', () => cutWithMask(true));

  // ----- compare -----

  // A look at the image without the active layer. Only the view changes: the
  // layer is not hidden and nothing is recorded. Anything that works on the
  // image ends the look first (settlePending, beginShown), so that no action
  // ever reads an image with a layer left out of it.
  function setPeek(on) {
    if (peek === on) return;
    peek = on;
    compDirty = true;
    renderAll();
  }

  function togglePeek() {
    if (!ready() || state.doc.layers.length < 2) return;
    setPeek(!peek);
    setStatus(peek
      ? 'Showing the image without ' + Layers.activeLayer(state.doc).name + '. Press H or Compare again to bring it back'
      : 'Showing ' + Layers.activeLayer(state.doc).name + ' again');
  }
  $('btn-peek').addEventListener('click', togglePeek);

  // ----- many files -----

  let batchFiles = [];
  let batchMode = 'none';

  function batchJob() {
    const mode = $('batch-mode').value;
    return Batch.clean({
      crop: $('batch-crop').checked && state.crop ? state.crop : null,
      scale: mode === 'none' ? null : { mode, value: $('batch-value').value },
    }, Layers.MAX_SIDE);
  }

  // One line that says what will be done, short enough for two lines of the panel.
  function renderBatch() {
    const n = batchFiles.length;
    const job = batchJob();
    const mode = $('batch-mode').value;
    const kind = Values.saveFormat($('export-format').value);
    const does = [];
    if (job.crop) does.push('crop to ' + job.crop.width + ' × ' + job.crop.height + ' at ' + job.crop.x + ', ' + job.crop.y);
    if (job.scale) does.push(job.scale.mode === 'percent' ? 'scale to ' + job.scale.value + '%' : (job.scale.mode === 'longest' ? 'longest side ' : job.scale.mode + ' ') + job.scale.value + ' px');
    else if (mode !== 'none') does.push('not scaled (the value must be above 0)');
    does.push('save as ' + kind.label);
    setText('batch-info', (n ? n + (n === 1 ? ' file' : ' files') : 'No files picked') + ': ' + does.join(', ') + '.');
    setText('batch-unit', mode === 'none' ? 'Value' : mode === 'percent' ? 'Percent' : 'Pixels');
  }

  // Does the job to every file. Without `sink` the new files come back:
  // { made: [{ name, blob, width, height }], notes: [what went wrong] }. With
  // it, each file is handed over as soon as it is made (`sink` saves it and
  // returns the name it got) and only its name and size are kept, so that a
  // long list of large files is never held in memory at once. `taken` holds
  // names (lower case) that must not be used.
  async function buildBatch(files, job, format, quality, taken, onProgress, sink) {
    const kind = Values.saveFormat(format);
    const q = Values.number(quality, 1, 100, 95) / 100;
    const used = taken || new Set();
    const made = [];
    const notes = [];
    for (const [index, file] of files.entries()) {
      const shown = Layers.cleanName(file.name, 'image');
      if (onProgress) onProgress(index + 1, files.length, shown);
      if (!Values.looksLikeImage(file.name, file.type)) {
        notes.push(shown + ' is not an image this app can read');
        continue;
      }
      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
      } catch (err) {
        notes.push('Could not read ' + shown);
        continue;
      }
      let canvas = null;
      try {
        const { plan, note } = Batch.fit(shown, bitmap.width, bitmap.height, job, Layers.MAX_SIDE);
        if (note) {
          notes.push(note);
          continue;
        }
        canvas = makeCanvas(plan.width, plan.height);
        const ctx = canvas.getContext('2d');
        if (!kind.alpha) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, plan.width, plan.height);
        }
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, plan.crop.x, plan.crop.y, plan.crop.width, plan.crop.height, 0, 0, plan.width, plan.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, kind.mime, kind.lossy ? q : undefined));
        if (!blob || blob.type !== kind.mime) {
          notes.push('Could not write ' + shown + ' as ' + kind.label + ' (' + plan.width + ' × ' + plan.height + ')');
          continue;
        }
        const name = Batch.name(file.name, '', kind.ext, used);
        if (!sink) {
          made.push({ name, blob, width: plan.width, height: plan.height });
        } else {
          try {
            const savedAs = await sink({ name, blob });
            used.add(savedAs.toLowerCase()); // the next name steers clear of the one this file really got
            made.push({ name: savedAs, width: plan.width, height: plan.height });
          } catch (err) {
            notes.push('Could not save ' + name + ': ' + err.message);
          }
        }
      } finally {
        bitmap.close();
        if (canvas) canvas.width = 0; // gives the memory back now
      }
    }
    return { made, notes };
  }

  // The folder is picked first; each file is saved as soon as it is made, and
  // nothing in the folder is overwritten.
  async function saveBatch() {
    if (state.busy || drag || !batchFiles.length) return;
    const files = batchFiles.slice();
    setBusy(true);
    try {
      const folder = await window.kajiba.files.chooseFolder({ title: 'Save the files into which folder?' });
      if (!folder) {
        setStatus('Save cancelled');
        return;
      }
      // Kajiba writes each under a free name: a taken one gets a number, nothing is overwritten.
      const sink = async (file) => window.kajiba.files.writeNew(folder, file.name, await bytesOf(file.blob));
      const { made, notes } = await buildBatch(files, batchJob(), $('export-format').value, $('export-quality').value, new Set(),
        (done, of, name) => setStatus('File ' + done + ' of ' + of + ': ' + name), sink);
      const said = Batch.summary(made.length, files.length, Values.lastPart(folder), notes);
      setStatus(said.text, said.error);
    } catch (err) {
      setStatus('Could not save the files: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  $('btn-batch-pick').addEventListener('click', () => $('batch-files').click());
  $('batch-files').addEventListener('change', (ev) => {
    batchFiles = Array.from(ev.target.files || []);
    ev.target.value = '';
    renderBatch();
    renderControls();
    setStatus(batchFiles.length + (batchFiles.length === 1 ? ' file' : ' files') + ' picked for Many files');
  });
  // The value means percent in one mode and pixels in the others: when the
  // meaning changes, the box starts from a value that makes sense for it.
  $('batch-mode').addEventListener('change', () => {
    const mode = $('batch-mode').value;
    const wasPercent = batchMode === 'percent' || batchMode === 'none';
    if (mode === 'percent' && batchMode !== 'percent') $('batch-value').value = 50;
    else if (mode !== 'none' && mode !== 'percent' && wasPercent) $('batch-value').value = 1024;
    batchMode = mode;
    renderBatch();
    renderControls();
  });
  $('batch-crop').addEventListener('change', () => {
    renderBatch();
    renderControls();
  });
  $('batch-value').addEventListener('input', renderBatch);
  $('btn-batch-save').addEventListener('click', saveBatch);

  // ---------- colour ----------

  function setColor(hex) {
    const color = Values.parseHex(hex);
    if (!color) return false;
    state.color = color;
    $('color').value = color;
    $('color-hex').value = color;
    return true;
  }

  function pickColor(p) {
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= state.doc.width || y >= state.doc.height) return;
    const d = composite().getContext('2d').getImageData(x, y, 1, 1).data;
    if (d[3] === 0) {
      setStatus('Nothing to pick there: the image is transparent at ' + x + ', ' + y);
      return;
    }
    setColor(Values.rgbToHex(d[0], d[1], d[2]));
    setStatus('Picked ' + state.color + ' at ' + x + ', ' + y);
  }

  // ---------- painting ----------

  // One dab of the brush as coverage, white on nothing: full out to `hardness`
  // of the radius, fading to black at the rim.
  function stamp(size, hardness) {
    const key = [size, hardness].join();
    if (stampCache.key === key) return stampCache.canvas;
    const d = Math.ceil(size) + 2;
    const c = makeCanvas(d, d);
    const ctx = c.getContext('2d');
    const r = size / 2;
    if (hardness >= 0.99) {
      ctx.fillStyle = '#fff';
    } else {
      const fade = ctx.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, r);
      fade.addColorStop(0, '#fff');
      fade.addColorStop(hardness, '#fff');
      fade.addColorStop(1, '#000');
      ctx.fillStyle = fade;
    }
    ctx.beginPath();
    ctx.arc(d / 2, d / 2, r, 0, Math.PI * 2);
    ctx.fill();
    stampCache = { key, canvas: c };
    return c;
  }

  // The stroke is collected on its own and laid on the layer as one piece, so
  // that the opacity holds for the whole stroke however it overlaps itself.
  // Dabs go into a grey coverage mask where the lightest one wins, which keeps
  // a soft edge as soft as one dab; the mask then becomes the stroke's alpha.
  function startStroke(p, erase) {
    const layer = Layers.activeLayer(state.doc);
    if (!layer.visible) {
      setStatus(layer.name + ' is hidden. Show it to paint on it', true);
      return null;
    }
    const { width, height } = state.doc;
    strokeBuf.width = width;   // also clears it
    strokeBuf.height = height;
    strokeMask.width = width;
    strokeMask.height = height;
    const mask = strokeMask.getContext('2d', { willReadFrequently: true });
    mask.fillStyle = '#000';
    mask.fillRect(0, 0, width, height);
    mask.globalCompositeOperation = 'lighten';
    const size = brushSize();
    const color = erase ? '#000000' : state.color;
    const s = {
      kind: 'stroke',
      erase,
      layerId: layer.id,
      mask,
      dab: stamp(size, brushHardness()),
      rgb: [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)),
      spacing: Math.max(0.5, size * STAMP_SPACING),
      alpha: brushOpacity(),
      last: p,
      carry: 0,
    };
    dabs(s, [p]);
    showStroke(s);
    return s;
  }

  // Puts dabs in the mask and brings the part of the stroke they touched up to date.
  function dabs(s, points) {
    if (!points.length) return;
    const half = s.dab.width / 2;
    for (const p of points) s.mask.drawImage(s.dab, p.x - half, p.y - half);
    const { part, box } = Geom.dabBox(points, half, strokeMask.width, strokeMask.height, s.box);
    if (!part) return;
    s.box = box;
    const image = s.mask.getImageData(part.x0, part.y0, part.x1 - part.x0, part.y1 - part.y0);
    Mask.tint(image.data, s.rgb, image.data);
    strokeBuf.getContext('2d').putImageData(image, part.x0, part.y0);
  }

  function extendStroke(s, p) {
    const out = Geom.stamps(s.last, p, s.spacing, s.carry);
    dabs(s, out.points);
    s.last = p;
    s.carry = out.carry;
    showStroke(s);
  }

  // The layer as it was before the stroke, with the stroke so far on top.
  function showStroke(s) {
    const ctx = state.pix.get(s.layerId).getContext('2d');
    ctx.save();
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(state.snaps.get(s.layerId).canvas, 0, 0);
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.globalAlpha = s.alpha;
    ctx.drawImage(state.sel ? selectedPart(strokeBuf) : strokeBuf, 0, 0);
    ctx.restore();
    touch();
  }

  // The layer as it was before the drag, shifted by whole pixels.
  function showMove(m, p) {
    m.dx = Math.round(p.x - m.start.x);
    m.dy = Math.round(p.y - m.start.y);
    const canvas = state.pix.get(m.layerId);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(state.snaps.get(m.layerId).canvas, m.dx, m.dy);
    touch();
  }

  // ---------- pointer ----------

  function screenPoint(ev) {
    const box = view.getBoundingClientRect();
    return { x: ev.clientX - box.left, y: ev.clientY - box.top };
  }

  const imagePoint = (s) => Geom.toImage(state.view, s.x, s.y);

  view.addEventListener('pointerdown', (ev) => {
    if (!state.doc || state.busy || drag) return;
    // A box being typed in takes its value first (its change event comes with
    // the blur), before a drag starts and would make it wait.
    // Working on the image also takes the focus off the controls, so that Enter,
    // Escape and Space then mean the image and not the button last clicked.
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
    const s = screenPoint(ev);
    const p = imagePoint(s);
    let next = null;
    if (ev.button === 1 || (ev.button === 0 && spaceDown)) {
      next = { kind: 'pan', from: s, view: state.view };
    } else if (ev.button !== 0) {
      return;
    } else if (state.tool === 'pipette' || (ev.altKey && (state.tool === 'brush' || state.tool === 'eraser'))) {
      pickColor(p);
      next = { kind: 'pick' };
    } else if (state.tool === 'brush' || state.tool === 'eraser') {
      settlePending(true);
      next = startStroke(p, state.tool === 'eraser');
    } else if (state.tool === 'move' && state.sel) {
      if (startTransform()) next = { kind: 'xmove', start: p, dx: xform.t.dx, dy: xform.t.dy };
    } else if (state.tool === 'wand') {
      settlePending(true);
      wandAt(p, ev.shiftKey ? 'add' : ev.altKey ? 'take' : 'new');
      next = { kind: 'pick' };
    } else if (state.tool === 'bucket') {
      settlePending(true);
      bucketAt(p);
      next = { kind: 'pick' };
    } else if (state.tool === 'spot') {
      settlePending(true);
      if (spotClick) spotClick(p, { shift: ev.shiftKey, alt: ev.altKey }, s);
      next = { kind: 'spot' };
    } else if (state.tool === 'select' || state.tool === 'lasso') {
      settlePending(true);
      next = state.tool === 'select' ? { kind: 'select', start: p } : { kind: 'lasso', points: [p] };
      setSelection(null);
    } else if (state.tool === 'move') {
      settlePending(true);
      const layer = Layers.activeLayer(state.doc);
      if (layer.visible) next = { kind: 'move', layerId: layer.id, start: p, dx: 0, dy: 0 };
      else setStatus(layer.name + ' is hidden. Show it to move it', true);
    } else if (state.tool === 'crop') {
      next = { kind: 'crop', start: p };
      setCrop(null);
    }
    if (!next) return;
    ev.preventDefault();
    drag = next;
    // Capture keeps the drag alive outside the view; a pointer that cannot be
    // captured still drags inside it.
    try { view.setPointerCapture(ev.pointerId); } catch (err) { /* not capturable */ }
    renderControls();
  });

  view.addEventListener('pointermove', (ev) => {
    const s = screenPoint(ev);
    state.pointer = s;
    showCursor(); // the ring and cross, or not-allowed, follow the pointer in and out of the selection
    if (state.doc) {
      const p = imagePoint(s);
      $('ro-pointer').textContent = Math.floor(p.x) + ', ' + Math.floor(p.y);
      if (drag && !state.busy) {
        if (drag.kind === 'pan') {
          state.view = { ...drag.view, x: drag.view.x + s.x - drag.from.x, y: drag.view.y + s.y - drag.from.y };
          fitted = false;
        }
        else if (drag.kind === 'pick') pickColor(p);
        else if (drag.kind === 'stroke') extendStroke(drag, p);
        else if (drag.kind === 'move') showMove(drag, p);
        else if (drag.kind === 'crop') setCrop(Geom.rectFromPoints(drag.start, p, state.doc.width, state.doc.height));
        else if (drag.kind === 'select') setSelection(Select.rect(drag.start, p, state.doc.width, state.doc.height));
        else if (drag.kind === 'lasso') {
          drag.points.push(p);
          setSelection(Select.lasso(drag.points, state.doc.width, state.doc.height));
        } else if (drag.kind === 'xmove' && xform) {
          setTransform({ ...xform.t, dx: drag.dx + Math.round(p.x - drag.start.x), dy: drag.dy + Math.round(p.y - drag.start.y) });
        }
      }
    }
    requestRender();
  });

  function endDrag() {
    if (!drag) return;
    const done = drag;
    drag = null;
    if (done.kind === 'stroke' && state.sel && !touchesSelection(done.box)) {
      showOriginal(done.layerId);
      setStatus('Nothing ' + (done.erase ? 'erased' : 'painted') + ': the stroke was outside what is selected. Deselect (Ctrl+D) to work on the whole layer');
    } else if (done.kind === 'stroke') {
      commit(done.erase ? 'Eraser stroke' : 'Brush stroke', [done.layerId]);
      setStatus((done.erase ? 'Erased on ' : 'Painted on ') + Layers.get(state.doc, done.layerId).name);
    } else if (done.kind === 'xmove' && xform && !xformActive()) {
      dropTransform(true);
      setStatus('What is selected is where it was');
    } else if (done.kind === 'move' && (done.dx || done.dy)) {
      commit('Move layer', [done.layerId]);
      setStatus('Moved ' + Layers.get(state.doc, done.layerId).name + ' by ' + done.dx + ', ' + done.dy);
    } else if (done.kind === 'select' || done.kind === 'lasso') {
      setStatus(state.sel ? 'Selected ' + selectionSize() + '. The brush, the eraser and light and colour now stay inside it' : 'Nothing is selected: the tools work on the whole layer');
    } else if (done.kind === 'crop' && state.crop) {
      setStatus('Crop rectangle ' + state.crop.width + ' × ' + state.crop.height + '. Press Enter or Crop to apply');
    }
    renderControls();
    requestRender();
  }

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) view.addEventListener(type, endDrag);

  view.addEventListener('pointerleave', () => {
    state.pointer = null;
    showCursor();
    $('ro-pointer').textContent = '-';
    requestRender();
  });

  // The wheel zooms around the pointer; with Alt it changes the brush size,
  // one step of [ or ] for each turn the wheel reports.
  view.addEventListener('wheel', (ev) => {
    if (!state.doc) return;
    ev.preventDefault();
    const act = BloomKeys.wheel(BLOOM_KEYS, ev);
    if (!ev.deltaY) return;
    if (act === 'brushSize') {
      nudgeBrush(ev.deltaY < 0 ? BRUSH_STEP : 1 / BRUSH_STEP);
    } else if (act === 'zoom') {
      const s = screenPoint(ev);
      zoomBy(ev.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, s.x, s.y);
    }
  }, { passive: false });

  // Stops the middle button's scroll mode over the view.
  view.addEventListener('mousedown', (ev) => { if (ev.button === 1) ev.preventDefault(); });

  // ---------- controls ----------

  let selectionOpenedByTool = false;

  function setTool(tool) {
    if (!TOOLS.includes(tool)) return;
    // The tool brings its own settings into view: the Crop menu opens with the
    // crop tool and closes when it is put down, and the selection tools open
    // the Selection group.
    if (tool === 'crop') openMenu('menu-crop');
    else if (state.tool === 'crop') $('menu-crop').open = false;
    // Selection opens for its tools and folds again when they are put down,
    // if the tool was what opened it.
    // Not the Wand: it is used with Background open, and a third group open
    // makes the right panel scroll (UX review, L11). Its selection shows on the picture.
    const selects = tool === 'select' || tool === 'lasso';
    // A tool of a group becomes the group's button, and its drop-down closes.
    const group = groupOf(tool);
    if (group) {
      groupLast[group] = tool;
      $('more-' + group).open = false;
    }
    if (selects && !$('grp-selection').open) {
      $('grp-selection').open = true;
      selectionOpenedByTool = true;
    } else if (!selects && selectionOpenedByTool) {
      $('grp-selection').open = false;
      selectionOpenedByTool = false;
    }
    state.tool = tool;
    renderControls();
    requestRender();
  }

  // A tool picked in a drop-down hands the focus to its group's button, which
  // now shows it, so the focus is not lost with the closed drop-down (M6).
  for (const tool of TOOLS) {
    $('tool-' + tool).addEventListener('click', () => {
      setTool(tool);
      if (groupOf(tool)) $('tool-group-' + groupOf(tool)).focus();
    });
  }
  // The Tolerance box shows the value the Wand and the Bucket use (L5).
  $('fill-tolerance').addEventListener('change', () => { $('fill-tolerance').value = fillTolerance(); });
  for (const group of Object.keys(TOOL_GROUPS)) $('tool-group-' + group).addEventListener('click', () => setTool(groupLast[group]));

  for (const mode of Layers.BLEND_MODES) {
    const option = document.createElement('option');
    option.value = mode;
    option.textContent = blendLabel(mode);
    $('layer-blend').appendChild(option);
  }

  // The File menu and the buttons in the top bar that do the same.
  $('btn-file-open').addEventListener('click', openFile);
  $('btn-project-open').addEventListener('click', openProjectAsked);
  $('btn-project-save').addEventListener('click', () => saveProject(false));
  $('btn-project-save-as').addEventListener('click', () => saveProject(true));
  $('btn-close-project').addEventListener('click', closeProject);
  $('btn-picture-save').addEventListener('click', savePicture);
  $('btn-file-export').addEventListener('click', exportImage);
  $('btn-paste').addEventListener('click', pasteFromClipboard);
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-copy').addEventListener('click', copyImage);
  $('btn-invert').addEventListener('click', invertLayer);
  $('btn-fill').addEventListener('click', fillLayer);
  // Export as and Quality are kept, as Settings says (UX review 2026-12-11-3, H2); Quality is made a whole 1 to 100 when it is left.
  const EXPORT_KEY = 'bloom-export';
  try {
    const kept = Values.exportKept(JSON.parse(window.localStorage.getItem(EXPORT_KEY)));
    $('export-format').value = kept.format;
    $('export-quality').value = kept.quality;
  } catch (err) { /* none kept, or off: PNG and 95 */ }
  function keepExport() {
    const kept = Values.exportKept({ format: $('export-format').value, quality: $('export-quality').value });
    $('export-quality').value = kept.quality;
    try { window.localStorage.setItem(EXPORT_KEY, JSON.stringify(kept)); } catch (err) { /* full or off: kept this time */ }
  }
  $('export-format').addEventListener('change', () => {
    keepExport();
    renderBatch();
    renderControls();
  });
  $('export-quality').addEventListener('change', keepExport);

  // The frame says the drop lands there, so it is not lit over a place that takes the picture itself (data-drop), which stops the
  // drop from coming here to put it out (UX review 2026-12-12, M3).
  window.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    wrap.classList.toggle('dragover', !(ev.target && ev.target.closest && ev.target.closest('[data-drop]')));
  });
  window.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  // A dropped file keeps the path it came from, as an opened one does.
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    wrap.classList.remove('dragover');
    if (generating() || behindBox()) return;
    const files = Array.from(ev.dataTransfer.files);
    const sources = new Map();
    for (const file of files) sources.set(file, await droppedPath(file));
    addImages(files, true, undefined, (file) => sources.get(file) || null);
  });

  window.addEventListener('paste', (ev) => {
    if (generating() || behindBox()) return;
    const files = Array.from((ev.clipboardData && ev.clipboardData.files) || []);
    if (!files.some((file) => Values.looksLikeImage(file.name, file.type))) return; // text goes where it was headed
    ev.preventDefault();
    addImages(files, true, 'Pasted image');
  });

  $('btn-zoom-fit').addEventListener('click', fit);
  $('btn-zoom-100').addEventListener('click', () => zoomTo(1));
  $('btn-zoom-out').addEventListener('click', () => zoomBy(1 / BUTTON_STEP));
  $('btn-zoom-in').addEventListener('click', () => zoomBy(BUTTON_STEP));

  $('btn-layer-add').addEventListener('click', addLayer);
  $('btn-layer-duplicate').addEventListener('click', duplicateLayer);
  $('btn-layer-remove').addEventListener('click', removeLayer);
  $('btn-layer-up').addEventListener('click', () => moveLayer(1));
  $('btn-layer-down').addEventListener('click', () => moveLayer(-1));
  $('btn-merge-down').addEventListener('click', mergeDown);
  $('btn-flatten').addEventListener('click', flatten);

  $('layer-name').addEventListener('change', () => {
    // The typed value is read first: applying shown light and colour changes redraws the boxes.
    const typed = $('layer-name').value;
    if (!begin()) return;
    const before = Layers.activeLayer(state.doc).name;
    state.doc = Layers.set(state.doc, state.doc.active, { name: typed });
    const after = Layers.activeLayer(state.doc).name;
    $('layer-name').value = after;
    if (after === before) return;
    commit('Rename layer', []);
    setStatus('Renamed ' + before + ' to ' + after);
  });

  // The slider shows the change while it is dragged; letting go makes it one undo step.
  $('layer-opacity').addEventListener('input', () => {
    if (!state.doc || state.busy) return;
    const percent = Values.int($('layer-opacity').value, 0, 100, 100);
    settlePending(true);
    $('layer-opacity').value = percent;
    state.doc = Layers.set(state.doc, state.doc.active, { opacity: percent / 100 });
    $('layer-opacity-out').textContent = percent + '%';
    touch();
  });
  $('layer-opacity').addEventListener('change', () => {
    if (!state.doc || state.busy) return;
    const percent = Values.int($('layer-opacity').value, 0, 100, 100);
    settlePending(true);
    state.doc = Layers.set(state.doc, state.doc.active, { opacity: percent / 100 });
    commit('Layer opacity', []);
    setStatus(Layers.activeLayer(state.doc).name + ' opacity ' + percent + '%');
  });

  $('layer-blend').addEventListener('change', () => {
    const picked = $('layer-blend').value;
    if (!begin()) return;
    state.doc = Layers.set(state.doc, state.doc.active, { blend: picked });
    commit('Blend mode', []);
    setStatus(Layers.activeLayer(state.doc).name + ' blend mode ' + blendLabel(Layers.activeLayer(state.doc).blend));
  });

  for (const id of ['crop-x', 'crop-y', 'crop-w', 'crop-h']) {
    $(id).addEventListener('change', () => {
      if (!ready()) return;
      const full = { x: 0, y: 0, width: state.doc.width, height: state.doc.height };
      const typed = { x: $('crop-x').value, y: $('crop-y').value, width: $('crop-w').value, height: $('crop-h').value };
      for (const key of Object.keys(typed)) if (typed[key] === '') typed[key] = full[key];
      setCrop(Geom.clampRect(typed, state.doc.width, state.doc.height));
    });
  }
  $('btn-crop-apply').addEventListener('click', applyCrop);
  function clearCrop() {
    setCrop(null);
    setStatus('Crop rectangle dropped');
  }
  $('btn-crop-clear').addEventListener('click', clearCrop);

  function scaleTyped(side) {
    if (!state.doc) return;
    if ($('scale-keep').checked) {
      const size = Geom.fitSize(state.doc.width, state.doc.height, side, $(side === 'width' ? 'scale-w' : 'scale-h').value, Layers.MAX_SIDE);
      if (side === 'width') $('scale-h').value = size.height;
      else $('scale-w').value = size.width;
    }
    renderControls();
  }
  $('scale-w').addEventListener('input', () => scaleTyped('width'));
  $('scale-h').addEventListener('input', () => scaleTyped('height'));
  $('scale-keep').addEventListener('change', () => scaleTyped('width'));
  $('btn-scale').addEventListener('click', scaleImage);
  $('btn-rotate-left').addEventListener('click', () => rotate(false));
  $('btn-rotate-right').addEventListener('click', () => rotate(true));
  $('btn-flip-h').addEventListener('click', () => flip(true));
  $('btn-flip-v').addEventListener('click', () => flip(false));

  for (const side of ['left', 'top', 'right', 'bottom']) $('add-' + side).addEventListener('input', renderControls);
  $('btn-extend').addEventListener('click', extendCanvas);

  $('color').addEventListener('input', () => {
    if (setColor($('color').value)) setStatus('Colour ' + state.color);
  });
  $('color-hex').addEventListener('change', () => {
    if (setColor($('color-hex').value)) {
      setStatus('Colour ' + state.color);
    } else {
      $('color-hex').value = state.color;
      setStatus('A colour is written as #rrggbb, for example #ff8800', true);
    }
  });
  $('brush-size').addEventListener('input', requestRender);
  // A value outside the range is put right in the box, so the box shows what the brush uses.
  $('brush-size').addEventListener('change', () => { $('brush-size').value = brushSize(); });
  $('brush-hardness').addEventListener('change', () => { $('brush-hardness').value = Math.round(brushHardness() * 100); });
  $('brush-opacity').addEventListener('change', () => { $('brush-opacity').value = Math.round(brushOpacity() * 100); });

  new ResizeObserver(() => (fitted ? fit() : requestRender())).observe(wrap);

  // ---------- keyboard ----------

  // Whether the key is headed for a box that takes text.
  function typing(ev) {
    const el = ev.target;
    // Number boxes are text boxes (NumberBox); Refine's prompt is a textarea (UX review 2026-12-09-2, H1: its keys reached Edit).
    return (el instanceof HTMLInputElement && el.type === 'text') || el instanceof HTMLSelectElement || (!!el && el.tagName === 'TEXTAREA');
  }

  // Ctrl+Z (and Ctrl+Y) in a box with nothing of its own to take back is the picture's: after outpainting the focus is in the empty
  // prompt, and the key did nothing (UX review 2026-12-13, L8). The browser says what it takes back with a beforeinput
  // event, before the next task. It has one history for the whole page: with nothing left in this box it went on with the one typed in
  // before it, out of sight, and moved the focus there (measured 2026-12-13: Strength, from the empty prompt), so that is stopped.
  // In a box that has words one has typed nothing happens then: its own steps lie behind the other box's (UX review 2026-12-13-6, M4).
  // A key held down stops at the box's own, so that it never runs on into the picture's steps.
  const typedIn = new WeakSet(); // the boxes one has written in
  window.addEventListener('input', (ev) => { if (ev.isTrusted) typedIn.add(ev.target); }, true);
  function orPicture(ev, fn) {
    const box = ev.target;
    let took = false;
    const heard = (e) => {
      if (e.target === box || (box.value && typedIn.has(box))) took = true;
      if (e.target !== box) e.preventDefault();
    };
    window.addEventListener('beforeinput', heard, true);
    setTimeout(() => {
      window.removeEventListener('beforeinput', heard, true);
      if (took || ev.repeat) return;
      fn();
      // The box of the layer's name is left alone while one is in it (renderLayers), and another layer may be the active one now.
      const layer = box.id === 'layer-name' && state.doc && Layers.activeLayer(state.doc);
      if (layer) box.value = layer.name;
    });
  }

  function nudgeBrush(factor) {
    const size = brushSize();
    const next = Math.round(Values.number(size * factor, 1, 500, size));
    $('brush-size').value = next === size ? Values.number(size + (factor > 1 ? 1 : -1), 1, 500, size) : next;
    requestRender();
  }

  // Which action of the table (src/keys.js) a key press is decides what it
  // does; where it is pressed decides whether it does it.
  window.addEventListener('keydown', (ev) => {
    const act = Keys.action(BLOOM_KEYS, ev);
    // F1 opens the help page in a window of its own: with or without an image, from any
    // box, and while the app is busy (it changes nothing here).
    if (act === 'help') {
      ev.preventDefault();
      $('btn-help').click();
      return;
    }
    if (state.busy || generating() || behindBox()) return;
    // Escape in an open tool drop-down closes it, and nothing else: the
    // selection and what is shown stay (UX review, M1).
    const dropped = TOOL_MORE.map($).find((d) => d.open);
    if (act === 'cancel' && dropped) {
      ev.preventDefault();
      dropped.open = false;
      arrowOf(dropped.id).focus();
      return;
    }
    // Escape closes an open header menu from a box or a list inside it, and
    // when no image is open (Many files works without one); the focus goes
    // back to the menu's button. Elsewhere Escape first drops what is pending.
    if (act === 'cancel') {
      const menu = MENUS.map($).find((m) => m.open);
      const inside = menu && ev.target instanceof Element && ev.target.closest('details') === menu;
      if (menu && (!state.doc || (inside && ev.target.closest('input, select')))) {
        ev.preventDefault();
        closeMenus();
        if (menu.firstElementChild) menu.firstElementChild.focus();
        return;
      }
    }
    // In a box that takes typing, Ctrl+Z belongs to the box: Refine's prompt too, a textarea (UX review of stage 5, M6: it undid
    // Extend canvas after outpainting, which puts the focus there).
    const text = (ev.target instanceof HTMLInputElement && ev.target.type === 'text') || (!!ev.target && ev.target.tagName === 'TEXTAREA');
    const go = (fn) => { ev.preventDefault(); fn(); };
    if (act === 'openFile') return go(openFile);
    if (act === 'openProject') return go(openProjectAsked);
    if (act === 'saveProject') return go(() => saveProject(false));
    if (act === 'saveProjectAs') return go(() => saveProject(true));
    if (act === 'savePicture') return go(savePicture);
    if (act === 'export') return go(exportImage);
    if (act === 'redo') return text ? orPicture(ev, redo) : go(redo);
    if (act === 'undo') return text ? orPicture(ev, undo) : go(undo);
    if (act === 'copy' && !typing(ev) && !String(window.getSelection())) return go(copyImage);
    if (act === 'selectAll' && !typing(ev)) return go(selectAll);
    if (act === 'invert' && !typing(ev)) return go(invertLayer);
    if (act === 'fill' && !typing(ev)) return go(fillLayer);
    if (act === 'deselect' && !typing(ev)) return go(deselect);
    if (act === 'fit') return go(fit);
    if (act === 'actualSize') return go(() => zoomTo(1));
    if (drag) return;
    // In the boxes of a move, turn or scale, Enter keeps it and Escape puts it back.
    if (xform && ev.target instanceof HTMLInputElement && TRANSFORM_BOXES.includes(ev.target.id)) {
      if (act === 'apply' || act === 'cancel') {
        ev.preventDefault();
        ev.target.blur();
        $('tool-' + state.tool).focus();
        if (act === 'apply') settleTransform();
        else dropTransform();
        return;
      }
    }
    if (act === 'peek' && ev.target instanceof HTMLSelectElement && state.doc) return go(togglePeek);
    if (!act || typing(ev) || !state.doc) return;
    if (TOOLS.includes(act)) setTool(act);
    else if (act === 'peek') togglePeek();
    else if (act === 'brushSmaller') nudgeBrush(1 / BRUSH_STEP);
    else if (act === 'brushLarger') nudgeBrush(BRUSH_STEP);
    else if (act === 'zoomIn') zoomBy(BUTTON_STEP);
    else if (act === 'zoomOut') zoomBy(1 / BUTTON_STEP);
    // Light and colour changes that are only shown are the latest thing done,
    // so Enter and Escape mean them first, and a crop rectangle after that.
    else if (act === 'cancel' && adjust) dropAdjust();
    else if (act === 'cancel' && xformActive()) dropTransform();
    else if (act === 'cancel' && state.crop) clearCrop();
    else if (act === 'cancel' && state.sel) deselect();
    // A slider, checkbox or button keeps the focus after a click; Delete there is not meant for the image.
    else if (act === 'clear' && state.sel && !onControl(ev)) go(clearSelected);
    else if (act === 'apply' && adjust && (!onControl(ev) || onAdjustSlider(ev))) go(applyShown);
    else if (act === 'apply' && xformActive() && !onControl(ev)) go(settleTransform);
    else if (act === 'apply' && state.crop && !onControl(ev)) go(applyCrop);
    else if (act === 'cancel') closeMenus();
  });

  const onControl = (ev) => ev.target instanceof Element && !!ev.target.closest('button, input, select, summary');
  // A slider dragged with the mouse keeps the focus, so Enter there applies what it changed.
  const onAdjustSlider = (ev) => ev.target instanceof HTMLInputElement && ev.target.type === 'range' && /^(adj|mat|fx)-/.test(ev.target.id);

  // Space held down means "move the view", when the pointer is over the image
  // or no control has the focus; both keydown and keyup are then swallowed, so
  // that a focused button is not also clicked. Otherwise Space belongs to the
  // control that has the focus (press a button, tick a box, open a list).
  function onSpace(ev) {
    if (ev.code !== 'Space' || (generating() && !spaceDown)) return;
    const down = ev.type === 'keydown';
    if (!spaceDown && (!down || (onControl(ev) && !state.pointer))) return;
    // A box one writes words in keeps its spaces, wherever the pointer is (Refine's prompt is a textarea: UX review 2026-12-09-2, H1).
    const writing = (ev.target instanceof HTMLInputElement && ev.target.type === 'text' && !NumberBox.is(ev.target)) || (!!ev.target && ev.target.tagName === 'TEXTAREA');
    if (!spaceDown && writing) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (down === spaceDown) return;
    spaceDown = down;
    renderControls();
    requestRender();
  }
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);
  window.addEventListener('blur', () => {
    if (!spaceDown) return;
    spaceDown = false;
    renderControls();
  });

  // For trying things from the console and in tests: load an image without the
  // file dialog (also a data: address), and build the exported file without the save dialog.
  async function fileFromUrl(url, name) {
    const blob = await (await fetch(url)).blob();
    return new File([blob], name || url.split('/').pop(), { type: blob.type });
  }

  // Leaving Bloom or closing Kajiba with changes that were neither saved in a
  // project, exported nor copied out asks first: Save, Don't save, Cancel (shared/leave.js).
  // Another projects folder was chosen (shared/session.js, MOVED): undo does not go into a project any more.
  window.addEventListener(Session.MOVED, () => Session.forgetProjects(state.history.entries.map((entry) => entry.state)));
  KajibaLeave.attach({ unsaved, save: () => saveProject(false), copies });

  // ---------- folding groups and header menus ----------

  // Which groups are open is remembered between visits, where the browser
  // lets the page keep anything; without that they open as the page has them.
  const GROUPS = ['grp-selection', 'grp-xf', 'grp-colour', 'grp-balance', 'grp-curve', 'grp-background', 'grp-outline', 'grp-filters', 'grp-mask'];
  // The header's menus, and the toolbar's two tool groups, which open and close the same way.
  const MENUS = ['menu-file', 'menu-edit', 'menu-image', 'menu-canvas', 'menu-crop', 'menu-batch', ...TOOL_MORE];
  const GROUPS_KEY = 'image-editor-groups';

  function readGroups() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(GROUPS_KEY));
      return saved && typeof saved === 'object' ? saved : {};
    } catch (err) {
      return {};
    }
  }

  function saveGroups() {
    const open = {};
    for (const id of GROUPS) open[id] = !!$(id).open;
    try {
      window.localStorage.setItem(GROUPS_KEY, JSON.stringify(open));
    } catch (err) {
      // Private window or blocked storage: the groups just open as the page has them.
    }
  }

  // One menu at a time. The browser does this for a click (the menus share a
  // name); a menu opened from here closes the others itself.
  function openMenu(id) {
    for (const other of MENUS) $(other).open = other === id;
  }

  // A tool group dropped down closes when anything outside it is clicked; a
  // header menu does too (shared/menubar.js), except the Crop menu for a click
  // on the picture (data-stay-for), where the crop is dragged. A click on the
  // picture that closes one does nothing else, as a Windows menu swallows the
  // click that closes it (M1).
  const HEADER_MENUS = MENUS.filter((id) => !TOOL_MORE.includes(id));
  window.addEventListener('pointerdown', (ev) => {
    let closed = false;
    for (const id of TOOL_MORE) {
      if (!$(id).open || (ev.target instanceof Element && ev.target.closest('.tool-group') === $(id).parentElement)) continue;
      $(id).open = false;
      closed = true;
    }
    if (ev.target === view) {
      for (const id of HEADER_MENUS) {
        const stays = $(id).dataset.stayFor && view.matches($(id).dataset.stayFor);
        if ($(id).open && !stays) { $(id).open = false; closed = true; }
      }
    }
    if (closed && ev.target === view) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  }, true);
  // One menu or drop-down open at a time, however it was opened (M3). The
  // click on a heading closes the others at once; `toggle` comes a little
  // later (a task of its own), and covers a menu opened from the code.
  const onlyOpen = (id) => { for (const other of MENUS) if (other !== id) $(other).open = false; };
  for (const id of MENUS) {
    $(id).addEventListener('toggle', () => { if ($(id).open) onlyOpen(id); });
    $(id).addEventListener('click', (ev) => {
      if (!$(id).open && ev.target instanceof Element && ev.target.closest('summary') && ev.target.closest('details') === $(id)) onlyOpen(id);
    });
  }

  function closeMenus() {
    for (const id of MENUS) $(id).open = false;
  }

  const savedGroups = readGroups();
  for (const id of GROUPS) {
    if (typeof savedGroups[id] === 'boolean') $(id).open = savedGroups[id];
    $(id).addEventListener('toggle', () => {
      saveGroups();
      // The curve is drawn to the size it has on screen, and has none while folded.
      if ($(id).open && (id === 'grp-curve' || id === 'grp-colour')) drawCurve();
    });
  }

  // Whether Generate shows (src/generate.js): Edit's keys, drops and pastes then do nothing, since its picture is not seen.
  function generating() {
    return !!(document.body && document.body.dataset && document.body.dataset.mode === 'generate');
  }

  // Whether a box (Settings, From pictures) lies over the page: what is pressed, dropped or pasted then is not for the picture behind
  // it (UX review 2026-12-13-3, H1: Delete cleared the layer there).
  const behindBox = () => !!document.querySelector('dialog[open]');

  // ----- what Refine and inpaint (src/refine.js) asks of Edit -----

  const refine = {
    // The picture that goes in, as a canvas of its own: the active layer, or (shown) every visible layer but the masks, merged.
    // Null with no picture, or when the active layer is a mask. `doc`: the document as it is, or as it was before Refine's result
    // became a layer (src/refine.js: a new attempt starts from the original), whose layers are all still there with the same pixels.
    picture(from, doc = state.doc) {
      if (!doc) return null;
      if (from === 'active') return isMaskLayer(Layers.activeLayer(doc)) ? null : copyCanvas(state.pix.get(doc.active));
      const c = makeCanvas(doc.width, doc.height);
      const ctx = c.getContext('2d');
      for (const layer of doc.layers) {
        if (!layer.visible || layer.opacity <= 0 || isMaskLayer(layer)) continue;
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blend;
        ctx.drawImage(state.pix.get(layer.id), 0, 0);
      }
      return c;
    },
    // What Inpaint redoes: the selection (its soft edge too), or else what is painted on the top visible layer called Mask. A canvas the
    // size of the picture whose alpha is the mask, or null for neither. Read it at once: the selection's canvas is reused. The
    // selection is drawn only when `canvas` is read (run), not each time the buttons are drawn (optimize review 2026-12-09, 1).
    mask(doc = state.doc) {
      if (!doc) return null;
      if (state.sel) return { get canvas() { return selMask(); }, from: 'selection', feather: state.sel.feather };
      // A hidden Mask layer is no mask: hiding it is how the whole picture is refined with a mask painted.
      const layer = doc.layers.slice().reverse().find((l) => isMaskLayer(l) && l.visible);
      return layer ? { canvas: state.pix.get(layer.id), from: 'layer', name: layer.name, feather: 0 } : null;
    },
    // Whether a layer is a Mask layer: the one rule, for src/refine.js too.
    isMask: isMaskLayer,
    // The picture as it stands, as far as it is recorded: what BloomRefineForm.same compares. Null with no picture.
    standing: () => state.doc && { serial: pictureSerial, width: state.doc.width, height: state.doc.height, layers: state.doc.layers, snaps: new Map(state.snaps) },
    // Whether nothing is under way and no change is only shown.
    free: () => ready() && !adjust && !xformActive(),
    // The changes only shown applied, as every action does first. False while something is under way.
    settle: begin,
    // A result as a new layer, as one undo step: over the layer `above`, or over the results already lying on it, or over the active
    // layer when `above` is gone. With hideMasks (an inpaint from a Mask layer) the Mask layers are hidden in the same step, so that
    // the paint does not cover the result; it is kept, to tick on again. The canvas is kept, not copied. Returns the layer's id.
    add(canvas, name, above, hideMasks = false) {
      const under = window.BloomRefineForm.overFor(state.doc.layers, above);
      const over = under === null ? state.doc.active : under;
      const id = state.doc.nextId;
      let doc = Layers.add({ ...state.doc, active: over }, { name });
      doc = { ...doc, layers: doc.layers.map((l) => (l.id === id ? { ...l, over } : l)) };
      if (hideMasks) for (const layer of doc.layers) if (isMaskLayer(layer)) doc = Layers.set(doc, layer.id, { visible: false });
      state.doc = doc;
      state.pix.set(id, canvas);
      commit(name + ' layer', [id]);
      return id;
    },
    // The layer `id` shown, when it is hidden.
    reveal(id) {
      if (Layers.get(state.doc, id).visible) return;
      state.doc = Layers.set(state.doc, id, { visible: true });
      commit('Show layer', []);
    },
    // Another result in the layer `id`, which is then shown: the undo step that put the layer there is the same one, with this in it.
    // Steps after that one have changed nothing that is still so (the layer hidden, and shown: BloomRefineForm.same), and go: with
    // them left, Undo went back to the older result instead of taking the layer away (code review 2026-12-13).
    swap(id, canvas, name) {
      setPeek(false);
      droppedAdjust = null;
      pictureChanges++;
      state.doc = Layers.set(state.doc, id, { name, visible: true });
      state.pix.set(id, canvas);
      state.snaps.set(id, snapshot(canvas));
      const { entries, index } = state.history;
      let at = index;
      while (at > 0 && Layers.get(entries[at - 1].state.doc, id)) at--;
      record((history, entry) => Undo.amend(history, entry, at), name + ' layer');
    },
    // Called after anything changes in Edit (the picture, the layers, the selection), so the group can say what Refine will do.
    onChange(fn) { refineListeners.push(fn); },
    serial: () => pictureSerial,
    busy: () => !ready(),
    // Whether Enter and Escape are Edit's first: a change only shown, a move, or a crop rectangle.
    pending: () => !!adjust || xformActive() || !!state.crop,
    // Edit's status line (and its error log).
    say: (text, isError) => setStatus(text, isError),
  };

  // ----- what Spots (src/spots.js) asks of Edit -----

  const spots = {
    // fn(p, { shift, alt }, screen): a click with the Spots tool at p (the picture's pixels; screen: in the view, CSS pixels).
    onClick(fn) { spotClick = fn; },
    // fn(ctx, view): drawn over the picture, after the selection; ctx is in CSS pixels, view is { zoom, x, y }.
    draw(fn) { overlays.push(fn); },
    redraw: () => requestRender(),
    // Spots and the selection are not used together (docs/bloom-spots.md): a spot takes the selection away.
    deselect() { if (state.sel) setSelection(null); },
    // Where the view sits in its wrap, for what is put over it at a click.
    offset: () => ({ x: view.offsetLeft, y: view.offsetTop }),
  };

  // Image > Upscale (src/upscale.js, Forge's Extras): each layer through an upscale model in ComfyUI, then the image at the new size
  // as one undo step, as Scale makes it.
  const upscale = {
    // The size the Image menu's Width and Height say, or null with no picture.
    target: () => (state.doc ? scaleTarget() : null),
    // Where the image's changes stand: Upscale applies only to the image as it was when it started (apply's `since`).
    changes: () => pictureChanges,
    // Each layer for the model as a PNG data URL, bottom first; null for a Mask layer or one with nothing on it, which are scaled as
    // Scale scales them (a model would make nothing of them). A change only shown is applied first, as Scale does.
    layers() {
      if (!ready()) return [];
      settlePending(true);
      return state.doc.layers.map((layer) => {
        const c = state.pix.get(layer.id);
        if (isMaskLayer(layer)) return null;
        const alpha = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < alpha.length; i += 4) if (alpha[i]) return c.toDataURL('image/png');
        return null;
      });
    },
    // What Refine takes (refine.picture's rule) at width × height, with the layers the model made: the active layer, or every visible
    // one but the masks, merged. Null when the active layer is a mask, or a canvas could not be made.
    picture(from, width, height, made) {
      const doc = state.doc;
      const sized = (index) => {
        const c = makeCanvas(width, height), ctx = c.getContext('2d');
        if (ctx) drawUpscaled(ctx, state.pix.get(doc.layers[index].id), index, width, height, made);
        return ctx ? c : null;
      };
      if (from === 'active') {
        const at = doc.layers.findIndex((l) => l.id === doc.active);
        return isMaskLayer(doc.layers[at]) ? null : sized(at);
      }
      const c = makeCanvas(width, height), ctx = c.getContext('2d');
      if (!ctx) return null;
      for (const [index, layer] of doc.layers.entries()) {
        if (!layer.visible || layer.opacity <= 0 || isMaskLayer(layer)) continue;
        const one = sized(index);
        if (!one) return null;
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blend;
        ctx.drawImage(one, 0, 0);
      }
      return c;
    },
    // The image at width × height with the layers the model made, one undo step; with `added` ({ canvas, name, above }) a new layer of
    // that canvas (kept, not copied) over the layer `above` in the same step. Nothing when the image changed after `since` (changes()),
    // also by a change only shown that is applied now. False when it could not be done (the status line says why).
    apply(width, height, made, added, since) {
      if (!ready()) return false;
      settlePending(true);
      if (pictureChanges !== since) {
        setStatus('The image changed while it was upscaled: nothing was done. Upscale again', true);
        return false;
      }
      const more = added && ((doc) => {
        const over = doc.layers.some((l) => l.id === added.above) ? added.above : doc.active;
        state.pix.set(doc.nextId, added.canvas);
        return Layers.add({ ...doc, active: over }, { name: added.name });
      });
      return reshape(width, height, (ctx, old, index) => drawUpscaled(ctx, old, index, width, height, made), 'Upscale', more);
    },
  };
  // A layer at width × height: one the model made (made[index], a picture of any size) drawn at the size, keeping the layer's own
  // alpha, scaled; another scaled.
  function drawUpscaled(ctx, old, index, width, height, made) {
    ctx.imageSmoothingQuality = 'high';
    if (made[index]) {
      ctx.drawImage(made[index], 0, 0, width, height);
      ctx.globalCompositeOperation = 'destination-in';
    }
    ctx.drawImage(old, 0, 0, width, height);
  }

  window.ImageEditor = {
    state,
    refine,
    spots,
    upscale,
    cutout,
    buildLayerImages,
    buildMask,
    buildBatch,
    unsaved,
    addImages,
    openProject,
    // `source`: the file the picture is in, kept as Open file keeps it (Create's Send to Edit gives the saved picture's, for PNG Info).
    openUrl: async (url, name, source) => addImages([await fileFromUrl(url, name)], false, undefined, () => source || null),
    addUrl: async (url, name) => addImages([await fileFromUrl(url, name)], true),
    buildImage,
    setColor,
    showStatus,
    setTool,
    undo,
    redo,
    // Whether a filter or background run is under way on its own thread.
    working: () => !!(worker && worker.job),
    copies,
    // Opened with a copy of unsaved work: Generate (src/generate.js) then starts in Edit, where it shows.
    recovering: false,
  };

  renderAll();
  // Opened from the start page with a copy of unsaved work, or with a project: its picture at once, when it has one.
  const asked = KajibaRecover.asked();
  window.ImageEditor.recovering = !!asked;
  if (asked) openCopy(asked);
  else if (project()) openProject(project());
})();

// Edit: the open sound and its history, and how an edit is made.
/* global WaveApp, WaveProject, Sel, History, DSP, View, Session, KajibaProject */
(function () {
  'use strict';

  const App = WaveApp;
  const { UNDO_LIMIT, state, project, setStatus } = App;

  // Sound that only undo steps still hold stays within this; past it the oldest
  // steps are let go. Ten minutes of stereo at 48 kHz is 230 MB.
  const UNDO_BYTES = 512 * 1024 * 1024;

  const unsaved = () => WaveProject.unsaved(state.doc, state.savedDoc);

  // The pieces found, as long as the sound they were found in is still the one open.
  const pieces = () => (state.pieces && state.pieces.doc === state.doc ? state.pieces.list : null);

  const len = () => (state.doc ? state.doc.chs[0].length : 0);

  const range = () => Sel.range(state.sel, len());

  // Where the cursor and the selection are, in the shape sel.js works on.
  const place = () => ({ sel: state.sel, head: state.head, cursor: state.cursor });

  // Selects from an anchor to a sample (a mouse drag); nothing selected when they meet.
  function selectBetween(anchor, to) {
    Object.assign(state, Sel.between(anchor, to));
  }

  // ---------- history ----------

  function snapshot() {
    return { doc: state.doc, name: state.name, sel: state.sel, cursor: state.cursor, source: state.source };
  }

  function restore(snap) {
    App.stop();
    const otherFile = snap.name !== state.name;
    state.doc = snap.doc;
    state.name = snap.name;
    state.source = snap.source;
    state.sel = snap.sel;
    state.cursor = snap.cursor;
    state.head = 'e';
    App.forgetBuffer();
    if (otherFile) App.zoomFit();
    else App.clampView();
    App.updateUi();
    App.draw();
  }

  // Lets go of the oldest undo steps while the sound only they hold passes
  // UNDO_BYTES. Run after a change, once the new sound is in place.
  function keepUndoInBudget() {
    state.history = History.fit(state.history, (steps) => DSP.heldBytes(steps.map((step) => step.doc.chs), state.doc.chs), UNDO_BYTES);
  }

  // Opens a new sound. The one that was open, with its edits, becomes an undo
  // step, so a file opened or dropped by mistake costs one Ctrl+Z.
  // `source` is where it came from (state.source); `opened` says it is a file or
  // a project as it is on disk, which counts as saved (a generated sound does not).
  // `fromProject` (Open project): the project current before it, which an undo
  // of this step brings back (Session.wayBack).
  function setDoc(chs, sr, name, { source = null, opened = false, fromProject } = {}) {
    App.stop();
    const hadWork = unsaved();
    const kept = fromProject === undefined ? snapshot() : { ...snapshot(), crosses: true, project: fromProject || null };
    state.history = state.doc ? History.push(state.history, kept) : History.create(UNDO_LIMIT);
    state.doc = { sr, chs };
    keepUndoInBudget();
    if (opened) state.savedDoc = WaveProject.markAfterOpen(hadWork, state.doc, state.savedDoc);
    state.name = name;
    state.source = source;
    state.sel = null;
    state.head = 'e';
    state.cursor = 0;
    App.forgetBuffer();
    App.zoomFit();
    App.updateUi();
  }

  // ---------- edits ----------

  // Run an edit. fn returns { chs, sel?, cursor? }; heavy work gets a repaint first.
  // Resolves to true when the edit was made, false when it was refused or failed.
  async function edit(label, fn) {
    if (!state.doc || state.busy) return false;
    App.stop();
    // The buttons are disabled while it runs, which drops the keyboard focus.
    const focused = document.activeElement;
    let done = false;
    state.busy = true;
    App.updateUi();
    setStatus(label + '...');
    await new Promise((r) => setTimeout(r, 20));
    try {
      const before = snapshot();
      // A view that shows the whole sound keeps showing all of it when the
      // sound gets longer (an echo ringing out would otherwise end up out of view).
      const showsAll = View.showsAll(state.view, len(), App.width());
      const res = fn();
      if (!res.chs[0].length) throw new Error('That would leave an empty file.');
      state.history = History.push(state.history, before);
      state.doc = { sr: state.doc.sr, chs: res.chs };
      keepUndoInBudget();
      Object.assign(state, Sel.afterEdit(place(), res, len()));
      App.forgetBuffer();
      App.setView(View.afterChange(state.view, showsAll, len(), App.width()));
      setStatus(label + ' done'); // the milliseconds meant nothing to the user (UX review 2026-11-22)
      done = true;
    } catch (err) {
      setStatus(label + ' failed: ' + err.message, true);
    }
    state.busy = false;
    App.updateUi();
    App.draw();
    if (focused && focused !== document.body && document.activeElement === document.body && !focused.disabled) focused.focus();
    return done;
  }

  // Apply fn to the selection (or the whole file) and keep the result selected.
  function editRange(label, fn) {
    return edit(label, () => {
      const { s, e } = range();
      const seg = fn(DSP.crop(state.doc.chs, s, e));
      const chs = DSP.replaceRange(state.doc.chs, s, e, seg);
      return { chs, sel: state.sel ? { s, e: s + seg[0].length } : null };
    });
  }

  // `target` is the step a move goes to: an undo or redo across Open project
  // brings that step's project back (Session.wayBack, the suite's rule).
  function step(move, target, label) {
    if (state.busy) return;
    const before = project();
    const moved = move(state.history, Session.wayBack(snapshot(), target, before));
    if (!moved) return;
    state.history = moved.history;
    const after = Session.projectAfter(moved.step, before);
    if (after !== before) KajibaProject.setCurrent(after);
    restore(moved.step);
    setStatus(Session.saidAfter(label, before, after));
  }

  const undo = () => step(History.back, state.history.undo[state.history.undo.length - 1], 'Undo');
  const redo = () => step(History.forward, state.history.redo[state.history.redo.length - 1], 'Redo');

  Object.assign(App, { unsaved, pieces, len, range, place, selectBetween, setDoc, edit, editRange, undo, redo });
})();

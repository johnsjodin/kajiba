// Edit: the open sound and its history, and how an edit is made.
/* global WaveApp, WaveSounds, WaveParts, WavePoints, Sel, DSP, History, View, KajibaProject, Session */
(function () {
  'use strict';

  const App = WaveApp;
  const { UNDO_LIMIT, state, project, setStatus } = App;

  // Sound that only undo steps still hold stays within this; past it the oldest
  // steps are let go. Ten minutes of stereo at 48 kHz is 230 MB.
  const UNDO_BYTES = 512 * 1024 * 1024;

  const unsaved = () => WaveSounds.unsaved(state.work, project());
  let turn = 0; // the steps are numbered in the order they are made, over all the sounds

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

  // ---------- the song ----------

  const links = WavePoints.links(); // what the edits that moved places in a sound did

  // The shown sound is another than it was (it was edited, or that was undone or redone). The places in it that
  // the song has follow, and the engine gets it as it is now.
  function soundChanged(from) {
    const how = links.between(from, state.doc);
    if (how) App.followSound(how);
    App.sendSounds();
  }

  // ---------- history ----------

  function snapshot() {
    return { doc: state.doc, sel: state.sel, cursor: state.cursor, turn: ++turn };
  }

  function restore(snap) {
    App.stop();
    const before = state.doc;
    state.doc = snap.doc;
    soundChanged(before);
    state.sel = snap.sel;
    state.cursor = snap.cursor;
    state.head = 'e';
    App.forgetBuffer();
    App.clampView();
    App.updateUi();
    App.draw();
  }

  // Lets go of the oldest undo steps, in any of the sounds, while what only they hold passes UNDO_BYTES.
  // What can be gone to with undo or redo over Open project goes first. Run after a change, once the new
  // sound is in place.
  function keepUndoInBudget() {
    const { work } = state;
    const shown = work.sounds.filter((s) => s.doc).flatMap((s) => s.doc.chs);
    const held = (steps) => DSP.heldBytes(steps.map((s) => s.doc.chs), shown);
    for (const way of ['after', 'before']) {
      // A set: after Close project the work before is this one, counted once, and what was open before Open project is its `then`.
      const then = work.before && work.before.then;
      const works = [...new Set([work, work.before && work.before.work, then && then.work, work.after && work.after.work].filter(Boolean))];
      const all = works.flatMap(({ sounds, brought }) => [...brought.values(), ...sounds.flatMap((s) => [s, ...History.steps(s.history)])]).filter((s) => s.doc);
      if (held(all) > UNDO_BYTES) work[way] = null;
    }
    for (const { sound, history } of WaveSounds.fitUndo(work.sounds, held, UNDO_BYTES)) sound.history = history;
  }

  // Something has been done in this work: undo does not leave it any more, and redo neither.
  function workChanged() {
    state.work.touched = true;
    state.work.after = null;
  }

  // Shows one of the sounds (one that is in no list when there are none). One that had no tab gets one (Edit sound), and is
  // one's own from then on (sounds.js).
  function showSound(sound) {
    App.stop();
    state.work.shown = sound;
    if (state.work.sounds.includes(sound)) sound.tab = true;
    settleSounds();
    App.forgetBuffer();
    if (sound.view) App.clampView();
    else App.zoomFit();
    App.updateUi();
    App.draw();
  }

  // The sounds with no tab come and go with the song (sounds.js).
  function settleSounds() {
    const { work } = state, before = work.sounds;
    if (!work.brought.size) return;
    const { sounds, brought, gone } = WaveSounds.settle(work, WaveParts.needed(work.song));
    work.brought = brought;
    work.gone = (work.gone || 0) + gone; // which is told where one can do something about it (sound/presets.js)
    if (sounds.length === before.length && sounds.every((sound, i) => sound === before[i])) return;
    for (const sound of sounds) {
      if (!before.includes(sound)) sound.name = WaveSounds.freeName(sound.name, sounds.filter((s) => s !== sound).map((s) => s.name)); // its name may have been given to another one
    }
    work.sounds = sounds;
    keepUndoInBudget();
    if (sounds.includes(work.shown)) App.updateUi();
    else showSound(WaveSounds.shownAfter(before, sounds, work.shown) || WaveSounds.sound({ limit: UNDO_LIMIT }));
  }

  // Adds a sound to the list, last, and shows it in Edit (but not with `show` false, unless there was none).
  // `source` is where it came from (state.source); `opened` says it is a file as it is on disk, which counts
  // as saved (a generated sound does not). One with `tab` false (the recordings of a preset, what Wave makes for the song)
  // is never shown, and has to be registered in `work.brought` (sounds.js).
  function setDoc(chs, sr, name, { source = null, opened = false, show = true, tab = true, loop = null } = {}) {
    const { work } = state;
    const refusal = WaveSounds.refusal(work, 1, WaveSounds.bytesOf(chs));
    if (refusal) throw new Error(refusal);
    const doc = { sr, chs, loop };
    const sound = WaveSounds.sound({
      id: work.nextId++, name: WaveSounds.freeName(name, work.sounds.map((s) => s.name)), doc, source, savedDoc: opened ? doc : null, tab, cameDoc: tab ? null : doc, limit: UNDO_LIMIT,
    });
    const shows = tab && (show || !isOpen(work.shown));
    work.sounds.push(sound);
    workChanged();
    App.sendSounds();
    keepUndoInBudget();
    if (show && tab) App.setMode('edit');
    if (shows) showSound(sound);
    else App.updateUi();
    return sound;
  }

  // Whether a sound is open, in a tab (and so is what Edit shows, when it is that one).
  const isOpen = (sound) => sound.tab && state.work.sounds.includes(sound);

  // Takes a sound out of the list. Its files stay where they are.
  function removeSound(sound) {
    const { work } = state;
    const next = WaveSounds.next(WaveSounds.tabbed(work.sounds), sound.id);
    work.sounds = work.sounds.filter((s) => s !== sound);
    workChanged();
    if (work.shown === sound) showSound(next || WaveSounds.sound({ limit: UNDO_LIMIT }));
    else App.updateUi();
  }

  // Takes away the tab of a sound that the song plays: the sound stays as long as the song plays it (sounds.js), and Edit
  // sound in Sound gives it a tab again (John, 2026-12-06: "Ja, bara fliken"). Like showing another sound, it is no change.
  function closeTab(sound) {
    const { work } = state;
    const next = WaveSounds.next(WaveSounds.tabbed(work.sounds), sound.id);
    sound.tab = false;
    work.brought = WaveSounds.untabbed(work.brought, sound);
    if (work.shown === sound) showSound(next || WaveSounds.sound({ limit: UNDO_LIMIT }));
    else App.updateUi();
  }

  // Shows other work (a project that was opened, or what was open before it).
  function showWork(work) {
    App.stop();
    App.leaveCompose();
    App.silence(); // nothing of the old song rings on in the new one
    App.forgetChop();
    state.work = work;
    keepUndoInBudget();
    showSound(work.shown);
    App.sendSong();
    App.showCompose();
  }

  // ---------- edits ----------

  // Run an edit. fn returns { chs, sel?, cursor?, moves? }, or a promise of it (one that is worked out on the Worker), where
  // `moves` is how the places in the sound move (points.js); heavy work gets a repaint first. One that is stopped
  // (App.away) changes nothing, and so does one whose sound is not shown any more when it is done.
  // Resolves to true when the edit was made, false when it was refused, failed or was stopped.
  async function edit(label, fn) {
    if (!state.doc || state.busy) return false;
    App.stop();
    return busyWith(label, async () => {
      try {
        const before = snapshot();
        // A view that shows the whole sound keeps showing all of it when the
        // sound gets longer (an echo ringing out would otherwise end up out of view).
        const showsAll = View.showsAll(state.view, len(), App.width());
        const res = await fn();
        if (state.doc !== before.doc) throw new Error('the sound was changed meanwhile.');
        if (!res.chs[0].length) throw new Error('That would leave an empty file.');
        const others = state.work.sounds.filter((s) => s !== state.work.shown), longer = res.chs[0].length * res.chs.length > len() * state.doc.chs.length;
        if (longer && !WaveSounds.hasRoom(others, res.chs)) throw new Error(WaveSounds.NO_ROOM);
        state.history = History.push(state.history, before);
        workChanged();
        // The loop points follow the edit, or are lost with their seam (docs/wave-loop.md); an edit may also give new ones.
        const { loop, lost } = 'loop' in res ? { loop: res.loop, lost: false } : WavePoints.loopAfter(state.doc.loop, res.moves || [], len(), res.chs[0].length);
        state.doc = { sr: state.doc.sr, chs: res.chs, loop };
        if (res.moves && res.moves.length) links.add(before.doc, state.doc, WavePoints.link(state.work.shown.id, res.moves, before.doc.chs[0].length));
        soundChanged(before.doc);
        keepUndoInBudget();
        Object.assign(state, Sel.afterEdit(place(), res, len()));
        App.forgetBuffer();
        App.setView(View.afterChange(state.view, showsAll, len(), App.width()));
        // (The milliseconds meant nothing to the user: UX review 2026-11-22.)
        setStatus(label + ' done' + (lost ? '. It changed where the loop meets itself, so the sound has no loop points now' : ''));
        return true;
      } catch (err) {
        if (err.name === 'AbortError') setStatus(label + ' cancelled. Nothing was changed.');
        else setStatus(label + ' failed: ' + err.message, true);
        return false;
      }
    });
  }

  // Something in Edit that takes a while (an edit, a preview): it is said in the status line, the page is drawn first, and
  // nothing else can be changed meanwhile. The buttons are disabled then, which drops the keyboard focus, so it is given
  // back. Gives what work() gives.
  async function busyWith(label, work) {
    const focused = document.activeElement;
    state.busy = true;
    App.updateUi();
    setStatus(label + '...');
    await new Promise((r) => setTimeout(r, 20));
    try {
      return await work();
    } finally {
      state.busy = false;
      App.updateUi();
      App.draw();
      if (focused && focused !== document.body && document.activeElement === document.body && !focused.disabled) focused.focus();
    }
  }

  // Apply fn to the selection (or the whole file) and keep the result selected. `moves` says how the places in
  // it move, from where it was and how long it is now: evenly, when it is left out.
  // (fn may give a promise, as edit's may. The range is the one there was when it began.)
  // `loops`, when given, says from the range and the sound's length the loop points the edit makes, or null: then the ones it
  // had follow the edit.
  function editRange(label, fn, moves = WavePoints.stretched, loops = () => null) {
    return edit(label, async () => {
      const { s, e } = range(), { doc, sel } = state;
      const seg = await fn(DSP.crop(doc.chs, s, e));
      const chs = DSP.replaceRange(doc.chs, s, e, seg);
      const out = { chs, sel: sel ? { s, e: s + seg[0].length } : null, moves: moves(s, e, seg[0].length) }, loop = loops(s, e, doc.chs[0].length);
      return loop ? { ...out, loop } : out;
    });
  }

  // Whether there is anything to save: sounds, a song, or a project that has had its last sound closed.
  const canSave = () => state.work.sounds.length > 0 || WaveSounds.hasSong(state.work) || unsaved();

  // Undo and redo are the shown sound's own in Edit, and the song's in the other modes. With nothing to
  // undo since Open project, undo goes back to what was open before, with its project, so that Save
  // project writes where it belongs (the suite's rule). Redo goes forward to the opened project again.
  const history = () => (state.mode === 'edit' ? state.history : state.work.songHistory);
  const canUndo = () => (App.isChopping() ? App.canStepChop('back') : canUndoWork());
  const canRedo = () => (App.isChopping() ? App.canStepChop('forward') : canRedoWork());
  const canUndoWork = () => history().undo.length > 0 || (!!state.work.before && WaveSounds.untouched(state.work));
  const canRedoWork = () => history().redo.length > 0 || !!state.work.after;

  function moveSound(way) {
    const moved = History[way](state.history, snapshot());
    if (!moved) return false;
    state.history = moved.history;
    restore(moved.step);
    return true;
  }

  function step(way, label) {
    if (state.busy) return;
    if (App.isChopping()) {
      App.stepChop(way, label);
      return;
    }
    if (way === 'back' && App.dropWanted()) return;
    const first = WaveSounds.projectFirst(state.work, way); // Close project's step, the newest
    if (!first && (state.mode === 'edit' ? moveSound(way) : App.moveSong(way))) {
      setStatus(label);
      return;
    }
    const before = project();
    const to = way === 'back' ? WaveSounds.goBack(state.work, before) : WaveSounds.goForward(state.work, before);
    if (!to) return;
    const same = to.work === state.work; // across Close project: the same sounds, only the project moved
    KajibaProject.setCurrent(to.project);
    showWork(to.work);
    setStatus(to.project || same ? Session.saidAfter(label, before, to.project) : label + ': back to what was open before ' + before);
  }

  const undo = () => step('back', 'Undo');
  const redo = () => step('forward', 'Redo');

  Object.assign(App, { unsaved, workChanged, pieces, len, range, place, selectBetween, showSound, settleSounds, setDoc, removeSound, closeTab, showWork, edit, busyWith, editRange, canSave, canUndo, canRedo, undo, redo });
})();

// Compose's shortcuts (what each action in keys.js does), the box with the chosen notes' strength, slide
// and repeat, and what is said to those who do not see the grid.
/* global WaveApp, EngineScore, WaveNotes, WaveCompose, WaveTyping, WaveLanes, WaveKeys */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, song, at, step, length, notes, visit, keepChange, changeNotes, tryNotes, nudgeNotes, toggleSong, playStart, silence, record, setRows, wideLane, setLow, numberBox,
    rowAt, headY, noteLength, cancelDrag } = App;
  const { PPQ } = EngineScore;

  let clip = []; // the notes that were copied last

  const some = (n) => n + (n === 1 ? ' note' : ' notes');

  const CHOOSE = 'Choose a note first: click it, or drag a box round several with Ctrl held.';

  // Moves the chosen notes. When the cursor is on the only one, it goes along (but not while it plays, where the
  // playhead has its own way).
  function moveChosen(ticks, semitones) {
    const { chosen } = at(), along = chosen.length === 1 && cursorNote() === chosen[0] && !App.isPlaying();
    nudgeNotes('Move notes', (list) => WaveNotes.move(list, chosen, ticks, semitones, length()));
    if (along) visit({ key: notes()[chosen[0]].key, tick: notes()[chosen[0]].start });
  }

  // The chosen notes move, or with none chosen the playhead or the cursor.
  function up(rows) {
    if (at().chosen.length) moveChosen(rows * step(), 0);
    else visit({ tick: WaveCompose.rowFrom(at().tick, rows, step(), length()) });
  }

  function across(semitones) {
    if (at().chosen.length) {
      moveChosen(0, semitones);
      return;
    }
    const key = Math.min(127, Math.max(0, at().key + semitones)), lane = wideLane();
    // The lane goes along when the cursor would leave it.
    const low = key < lane.low ? key : key > lane.high ? key - 24 : null;
    visit({ key, ...(low === null ? {} : { low: { ...at().low, [lane.id]: Math.floor(low / 12) * 12 } }) });
  }

  const bar = () => song().beatsPerBar * PPQ;
  const goBar = (by) => visit({ tick: by < 0 ? Math.max(0, Math.ceil(at().tick / bar()) - 1) * bar() : Math.min(length() / bar() - 1, Math.floor(at().tick / bar()) + 1) * bar() });

  // The next note is as long as these (the first of them).
  function stretch(rows) {
    nudgeNotes('Change length', (list) => WaveNotes.stretch(list, at().chosen, rows * step(), step()));
    visit({ noteLength: notes()[at().chosen[0]].length });
  }
  const cursorNote = () => WaveNotes.at(notes(), at().tick, at().key);

  // The key that moved them has come up, or another window has taken the keys: that was one undo step.
  window.addEventListener('keyup', (ev) => { if (ev.key.startsWith('Arrow') && !(ev.target instanceof HTMLInputElement)) keepChange(); });
  window.addEventListener('blur', () => keepChange());

  // Adds a note at the cursor, or removes the one that is there.
  function put() {
    const there = cursorNote(), { key } = at();
    if (there >= 0) changeNotes('Remove note', (list) => WaveNotes.remove(list, [there]));
    else if (changeNotes('Add note', (list) => ({ ...WaveNotes.add(list, { start: rowAt(), length: noteLength(), key, strength: WaveNotes.USUAL }), chosen: [] }))) App.tapKey(key);
  }

  // Chooses the note at the cursor too, or not any more.
  function chooseMore() {
    const there = cursorNote();
    if (there < 0) setStatus('There is no note at the cursor.');
    else visit({ chosen: WaveCompose.toggled(at().chosen, there) });
  }

  // The chosen notes, or with none chosen the one at the cursor when it is shown.
  function remove() {
    const there = App.cursorShown() ? cursorNote() : -1, gone = at().chosen.length ? at().chosen : there >= 0 ? [there] : [];
    if (gone.length) changeNotes('Remove notes', (list) => WaveNotes.remove(list, gone));
    else setStatus(CHOOSE);
  }

  function copy() {
    const { chosen } = at();
    if (!chosen.length) {
      setStatus(CHOOSE);
      return false;
    }
    clip = WaveNotes.copy(notes(), chosen);
    setStatus('Copied ' + some(clip.length));
    return true;
  }

  function cut() {
    if (!copy()) return;
    changeNotes('Cut', (list) => WaveNotes.remove(list, at().chosen));
    setStatus('Cut ' + some(clip.length));
  }

  function paste() {
    if (!clip.length) return;
    if (changeNotes('Paste', (list) => WaveNotes.paste(list, clip, rowAt(), length()))) setStatus('Pasted ' + some(at().chosen.length));
    else setStatus('There is no room for what was copied after the playhead.', true);
  }

  function setOctave(way) {
    App.releaseKeys();
    state.octave = WaveTyping.octaveNext(state.octave, way);
    setStatus('The keys from Z play octave ' + state.octave);
    // The lane goes along, so that one sees the keys one plays.
    const { low, high } = wideLane(), to = WaveLanes.lowFor(WaveTyping.keyFor('KeyZ', state.octave), low, high);
    if (to !== null) setLow(to);
    App.drawCompose();
  }

  const onChosen = (label, fn) => () => { if (at().chosen.length) changeNotes(label, fn); else setStatus(CHOOSE); };
  const longer = (rows) => () => { if (at().chosen.length) stretch(rows); else setStatus(CHOOSE); };

  // Lets go of one thing at a time, and at last of all that sounds.
  function escape() {
    if (closeNoteBox() || cancelDrag()) return;
    if (at().chosen.length) visit({ chosen: [] });
    else silence();
  }

  const DOES = {
    record,
    earlier: () => up(-1),
    later: () => up(1),
    lower: () => across(-1),
    higher: () => across(1),
    octaveLower: () => across(-12),
    octaveHigher: () => across(12),
    shorter: longer(-1),
    longer: longer(1),
    barUp: () => goBar(-1),
    barDown: () => goBar(1),
    start: () => visit({ tick: 0 }),
    end: () => visit({ tick: WaveCompose.rowFrom(length(), 0, step(), length()) }),
    put,
    chooseMore,
    delete: remove,
    noteBox: openNoteBox,
    selectAll: () => visit({ chosen: notes().map((_, i) => i) }),
    copy,
    cut,
    paste,
    duplicate: onChosen('Duplicate', (list) => WaveNotes.duplicate(list, at().chosen, step(), length())),
    quantize: onChosen('Quantize', (list) => WaveNotes.quantize(list, at().chosen, step(), length())),
    octaveDown: () => setOctave(-1),
    octaveUp: () => setOctave(1),
    nextTrack: () => visit({ track: WaveCompose.beside(song().tracks, at().track, 1) }),
    previousTrack: () => visit({ track: WaveCompose.beside(song().tracks, at().track, -1) }),
    moreRows: () => setRows(WaveLanes.rowsNext(state.rows, 1)),
    fewerRows: () => setRows(WaveLanes.rowsNext(state.rows, -1)),
    play: toggleSong,
    playStart,
    toGrid: () => $('grid').focus(),
  };

  // The same in the Edit menu. The menu has closed, and put the focus back, before the box opens.
  for (const [id, act] of Object.entries(WaveKeys.BUTTONS)) {
    if (id.startsWith('btn-note-')) $(id).addEventListener('click', () => setTimeout(() => { if (!state.busy) DOES[act](); }));
  }

  // ---------- the box ----------

  const box = $('note-box'), strength = $('note-strength');
  const WIDTH = 250;

  function openNoteBox() {
    if (!at().chosen.length) {
      const there = cursorNote();
      if (there < 0) {
        setStatus(CHOOSE);
        return;
      }
      visit({ chosen: [there] });
    }
    box.hidden = false;
    showNotes();
    strength.focus();
  }

  // Gives whether it was open.
  function closeNoteBox() {
    if (box.hidden) return false;
    const inside = box.contains(document.activeElement);
    box.hidden = true;
    keepChange();
    if (inside) $('grid').focus();
    return true;
  }

  // Beside the wide lane, below the playhead.
  function placeBox() {
    const lane = wideLane(), left = $('ruler').clientWidth + lane.x - $('lanes').scrollLeft;
    const right = left + lane.width + 8, room = $('lane-area').clientWidth;
    box.style.left = Math.max(8, right + WIDTH + 8 <= room ? right : left - WIDTH - 8) + 'px';
    box.style.top = $('grid').offsetTop + headY() + 18 + 'px';
  }

  const shared = () => WaveCompose.shared(notes(), at().chosen);

  // What is said about the chosen notes, or about the note or the place at the cursor: in the box, and to
  // those who do not see the grid.
  function showNotes() {
    const { chosen, key, tick } = at(), list = notes();
    if (!chosen.length) closeNoteBox();
    const { count, strength: hard } = shared();
    if (!box.hidden) {
      const percent = Math.round(hard * 100);
      $('note-count').textContent = some(count);
      strength.value = String(percent);
      $('note-strength-text').textContent = percent + ' %';
      placeBox();
    }
    for (const id of ['cut', 'copy', 'duplicate', 'delete', 'quantize', 'settings']) $('btn-note-' + id).disabled = !count || state.busy;
    $('btn-note-paste').disabled = !clip.length || state.busy;
    $('btn-note-all').disabled = !list.length || state.busy;
    if (document.activeElement !== $('grid')) return;
    const place = (t) => WaveLanes.spokenPlace(t, song().beatsPerBar, PPQ, step());
    const say = (note) => WaveCompose.said(note, WaveLanes.nameOf, place, step());
    const there = cursorNote();
    const text = count > 1 ? some(count) + ' chosen'
      : count ? say(list[chosen[0]]) + ', chosen'
        : there >= 0 ? say(list[there]) : WaveLanes.nameOf(key) + ' at ' + place(tick) + ', empty';
    if ($('grid-text').textContent !== text) $('grid-text').textContent = text;
  }

  const setNotes = (label, values) => { if (at().chosen.length) tryNotes(label, WaveNotes.set(notes(), at().chosen, values)); };
  strength.addEventListener('input', () => setNotes('Strength', { strength: Number(strength.value) / 100 }));
  strength.addEventListener('change', keepChange);
  const numbers = [
    ['note-length', 'Length', () => Number((shared().length / step()).toFixed(2)), (rows) => ({ length: Math.max(1, Math.round(rows * step())) })],
    ['note-slide', 'Slide', () => shared().slide, (slide) => ({ slide: Math.round(slide) })],
    ['note-repeat', 'Repeat', () => shared().repeat, (repeat) => ({ repeat: Math.round(repeat) })],
  ];
  for (const [id, label, read, values] of numbers) numberBox(id, label, () => String(read()), (value) => setNotes(label, values(value)), closeNoteBox);
  box.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.target === $('btn-note-done')) return;
    ev.preventDefault();
    closeNoteBox();
  });
  $('btn-note-done').addEventListener('click', closeNoteBox);

  // Leaving Compose, or the work that is open: nothing is left half done. The song goes on playing.
  function leaveCompose() {
    cancelDrag();
    closeNoteBox();
    App.endTake();
    keepChange();
    App.releaseAll();
  }

  Object.assign(App, { COMPOSE_DOES: DOES, escapeCompose: escape, openNoteBox, closeNoteBox, showNotes, leaveCompose });
})();

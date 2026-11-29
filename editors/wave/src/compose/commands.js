// Compose's shortcuts (what each action in keys.js does), the box with the chosen notes' strength, slide
// and repeat, and what is said to those who do not see the grid.
/* global WaveApp, EngineScore, WaveNotes, WaveCompose, WaveTyping, WaveLanes */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, song, at, step, length, notes, visit, keepChange, changeNotes, tryNotes, nudgeNotes, toggleSong, silence, record, setRows, wideLane,
    rowAt, headY, noteLength, cancelDrag, numberIn } = App;
  const { PPQ } = EngineScore;

  let clip = []; // the notes that were copied last

  const some = (n) => n + (n === 1 ? ' note' : ' notes');

  // The chosen notes move, or with none chosen the playhead or the cursor.
  function up(rows) {
    if (at().chosen.length) nudgeNotes('Move notes', (list) => WaveNotes.move(list, at().chosen, rows * step(), 0, length()));
    else visit({ tick: WaveCompose.rowFrom(at().tick, rows, step(), length()) });
  }

  function across(semitones) {
    if (at().chosen.length) {
      nudgeNotes('Move notes', (list) => WaveNotes.move(list, at().chosen, 0, semitones, length()));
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
  window.addEventListener('keyup', (ev) => { if (ev.key.startsWith('Arrow')) keepChange(); });
  window.addEventListener('blur', () => keepChange());

  // Adds a note at the cursor, or removes the one that is there.
  function put() {
    const there = cursorNote(), { key } = at();
    if (there >= 0) changeNotes('Remove note', (list) => WaveNotes.remove(list, [there]));
    else if (changeNotes('Add note', (list) => ({ ...WaveNotes.add(list, { start: rowAt(), length: noteLength(), key, strength: WaveNotes.USUAL }), chosen: [] }))) App.tapKey(key);
  }

  function copy() {
    const { chosen } = at();
    if (!chosen.length) return false;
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
    App.drawCompose();
  }

  const onChosen = (label, fn) => () => { if (at().chosen.length) changeNotes(label, fn); };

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
    shorter: () => { if (at().chosen.length) stretch(-1); },
    longer: () => { if (at().chosen.length) stretch(1); },
    barUp: () => goBar(-1),
    barDown: () => goBar(1),
    start: () => visit({ tick: 0 }),
    end: () => visit({ tick: WaveCompose.rowFrom(length(), 0, step(), length()) }),
    put,
    delete: onChosen('Remove notes', (list) => WaveNotes.remove(list, at().chosen)),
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
  };

  // ---------- the box ----------

  const box = $('note-box'), strength = $('note-strength'), slide = $('note-slide'), repeat = $('note-repeat');
  const WIDTH = 250;

  function openNoteBox() {
    if (!at().chosen.length) {
      const there = cursorNote();
      if (there < 0) {
        setStatus('Choose a note first: click it, or put the cursor on it with the arrows.');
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

  const value = (el, text) => { if (document.activeElement !== el) el.value = text; };

  // What is said about the chosen notes, or about the note or the place at the cursor: in the box, and to
  // those who do not see the grid.
  function showNotes() {
    const { chosen, key, tick } = at(), list = notes();
    if (!chosen.length) closeNoteBox();
    const { count, strength: hard, slide: slides, repeat: times } = WaveCompose.shared(list, chosen);
    if (!box.hidden) {
      const percent = Math.round(hard * 100);
      $('note-count').textContent = some(count);
      strength.value = String(percent);
      $('note-strength-text').textContent = percent + ' %';
      value(slide, String(slides));
      value(repeat, String(times));
      placeBox();
    }
    if (document.activeElement !== $('grid')) return;
    const place = (t) => WaveLanes.placeName(t, song().beatsPerBar, PPQ);
    const say = (note) => WaveCompose.said(note, WaveLanes.nameOf, place, step());
    const there = cursorNote();
    const text = count > 1 ? some(count) + ' chosen'
      : count ? say(list[chosen[0]]) + ', chosen'
        : there >= 0 ? say(list[there]) : WaveLanes.nameOf(key) + ' at ' + place(tick) + ', empty';
    if ($('grid-text').textContent !== text) $('grid-text').textContent = text;
  }

  const setNotes = (label, values) => { if (at().chosen.length) tryNotes(label, WaveNotes.set(notes(), at().chosen, values)); };
  strength.addEventListener('input', () => setNotes('Strength', { strength: Number(strength.value) / 100 }));
  for (const [el, what, label] of [[slide, 'slide', 'Slide'], [repeat, 'repeat', 'Repeat']]) {
    el.addEventListener('input', () => { if (numberIn(el) !== null) setNotes(label, { [what]: Math.round(numberIn(el)) }); });
    el.addEventListener('blur', () => {
      keepChange();
      App.showCompose();
    });
  }
  strength.addEventListener('change', keepChange);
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

  Object.assign(App, { COMPOSE_DOES: DOES, escapeCompose: escape, closeNoteBox, showNotes, leaveCompose });
})();

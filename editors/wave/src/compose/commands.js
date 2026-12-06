// Compose's shortcuts (what each action in keys.js does), the box with the chosen notes' strength, slide
// and repeat, and what is said to those who do not see the grid.
/* global WaveApp, EngineScore, WaveSong, WaveNotes, WaveCompose, WaveTyping, WaveLanes, WaveKeys, WaveScale */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, song, at, step, length, track, isKit, notes, drawnNotes, keyName, counted, visit, keepChange, changeNotes, tryNotes, nudgeNotes, onSlide, dropSlide, toggleSong, playStart, silence, record, setRows, wideLane, setLow, numberBox,
    rowAt, headY, cancelDrag } = App;
  const { PPQ } = EngineScore;

  // What was copied last: the notes, and the track they were in with its pads' ids when it is a kit.
  let clip = { notes: [], kit: false, track: 0, pads: [] };

  const padIds = () => WaveSong.padsOf(track()).map((pad) => pad.id);
  const choose = () => setStatus(isKit() ? 'Choose a hit first: click it with Ctrl held, or drag a box round several with Ctrl held.' : 'Choose a note first: click it, or drag a box round several with Ctrl held.');

  // Moves the chosen notes. When the cursor is on the only one, it goes along (but not while it plays, where the
  // playhead has its own way).
  function moveChosen(ticks, semitones) {
    const { chosen } = at(), along = chosen.length === 1 && cursorNote() === chosen[0] && !App.isPlaying();
    nudgeNotes('Move notes', (list) => WaveNotes.move(list, chosen, ticks, semitones, length(), WaveCompose.highestKey(track())));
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
    const key = Math.min(WaveCompose.highestKey(track()), Math.max(0, at().key + semitones)), lane = wideLane();
    // The lane goes along when the cursor would leave it.
    const low = key < lane.low ? key : key > lane.high ? key - 24 : null;
    visit({ key, ...(low === null || isKit() ? {} : { low: { ...at().low, [lane.id]: Math.floor(low / 12) * 12 } }) });
  }

  const bar = () => song().beatsPerBar * PPQ;
  const goBar = (by) => visit({ tick: by < 0 ? Math.max(0, Math.ceil(at().tick / bar()) - 1) * bar() : Math.min(length() / bar() - 1, Math.floor(at().tick / bar()) + 1) * bar() });

  function octave(way) {
    if (isKit()) setStatus('A drum kit has no octaves. Left and Right go to the sound beside.');
    else across(12 * way);
  }

  // A hit has no length, but its repeats take some time.
  function stretch(rows) {
    if (isKit() && !at().chosen.some((i) => notes()[i].repeat > 1)) {
      setStatus('A drum sounds to its end. Only repeated hits have a length: how long the repeats take (press Enter to repeat them).');
      return;
    }
    nudgeNotes('Change length', (list) => WaveNotes.stretch(list, at().chosen, rows * step(), step()));
  }
  const cursorNote = () => WaveNotes.at(drawnNotes(), at().tick, at().key);

  // The key that moved them has come up, or another window has taken the keys: that was one undo step. Not in a box or a list,
  // where the arrows go through what it has: there going on is one step (Key and Scale, keepSoon).
  window.addEventListener('keyup', (ev) => { if (state.mode === 'compose' && ev.key.startsWith('Arrow') && !(ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement)) keepChange(); });
  window.addEventListener('blur', () => keepChange());

  // Adds a note at the cursor, or removes the one that is there.
  function put() {
    const there = cursorNote(), { key } = at();
    if (there >= 0) changeNotes('Remove note', (list) => WaveNotes.remove(list, [there]));
    else if (changeNotes('Add note', (list) => ({ ...App.newNotes(list, rowAt(), key), chosen: [] }))) App.tapKey(key);
  }

  // Chooses the note at the cursor too, or not any more.
  function chooseMore() {
    const there = cursorNote();
    if (there < 0) setStatus('There is no ' + (isKit() ? 'hit' : 'note') + ' at the cursor.');
    else visit({ chosen: WaveCompose.toggled(at().chosen, there) });
  }

  // The chosen notes, or with none chosen the one at the cursor when it is shown.
  function remove() {
    const there = App.cursorShown() ? cursorNote() : -1, gone = at().chosen.length ? at().chosen : there >= 0 ? [there] : [];
    if (gone.length) changeNotes('Remove notes', (list) => WaveNotes.remove(list, gone));
    else choose();
  }

  function copy() {
    const { chosen } = at();
    if (!chosen.length) {
      choose();
      return false;
    }
    clip = { notes: WaveNotes.copy(notes(), chosen), kit: isKit(), track: at().track, pads: padIds() };
    setStatus('Copied ' + counted(clip.notes.length));
    return true;
  }

  function cut() {
    if (!copy()) return;
    changeNotes('Cut', (list) => WaveNotes.remove(list, at().chosen));
    setStatus('Cut ' + counted(clip.notes.length));
  }

  function paste() {
    if (!clip.notes.length) return;
    if (clip.kit !== isKit()) {
      setStatus(clip.kit ? 'Those are drum hits, so they can only be pasted in a drum kit.' : 'Those are notes, so they cannot be pasted in a drum kit.', true);
      return;
    }
    const copied = clip.kit ? WaveCompose.carried(clip.notes, clip.pads, padIds(), clip.track === at().track) : clip.notes;
    const left = clip.notes.length - copied.length;
    if (!copied.length) setStatus('This drum kit does not have those drums.', true);
    else if (changeNotes('Paste', (list) => WaveNotes.paste(list, copied, rowAt(), length()))) setStatus('Pasted ' + counted(at().chosen.length) + (left ? ', but not ' + counted(left) + ' on drums this kit does not have' : ''), left > 0);
    else setStatus('There is no room for what was copied after the playhead.', true);
  }

  function setOctave(way) {
    App.releaseKeys();
    if (App.chopPage(way)) return;
    if (isKit()) {
      const pads = padIds().length, { firstPad } = at(), next = WaveTyping.firstNext(firstPad, way, pads);
      setStatus(next === firstPad ? 'The keys from Z already play ' + (way > 0 ? 'the last' : 'the first') + ' drums of this kit' : 'Z now plays ' + keyName(next) + ', and the keys after it the drums after that');
      visit({ firstPad: next });
      return;
    }
    state.octave = WaveTyping.octaveNext(state.octave, way);
    setStatus('The keys from Z play octave ' + state.octave);
    // The lane goes along, so that one sees the keys one plays.
    const { low, high } = wideLane(), to = WaveLanes.lowFor(WaveTyping.keyFor('KeyZ', state.octave), low, high);
    if (to !== null) setLow(to);
    App.drawCompose();
  }

  const onChosen = (label, fn) => () => { if (at().chosen.length) changeNotes(label, fn); else choose(); };
  const longer = (rows) => () => { if (at().chosen.length) stretch(rows); else choose(); };

  // Lets go of one thing at a time, and at last of all that sounds.
  function escape() {
    if (dropSlide() || App.closeMergeBox() || closeNoteBox() || App.closePointBox() || cancelDrag() || App.endCurve(false)) return;
    if (at().point !== null) visit({ point: null });
    else if (at().chosen.length) visit({ chosen: [] });
    else silence();
  }

  const DOES = {
    record,
    earlier: () => up(-1),
    later: () => up(1),
    lower: () => across(-1),
    higher: () => across(1),
    octaveLower: () => octave(-1),
    octaveHigher: () => octave(1),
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
    // A beat ends where its last hit does not: a kit's hits go on by whole beats.
    duplicate: onChosen('Duplicate', (list) => WaveNotes.duplicate(list, at().chosen, isKit() ? PPQ : step(), length())),
    quantize: onChosen('Quantize', (list) => WaveNotes.quantize(list, at().chosen, step(), length())),
    sample: () => App.makeSample(),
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
        choose();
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
      $('note-count').textContent = counted(count);
      $('note-slide').closest('label').hidden = isKit(); // a drum does not slide
      strength.value = String(percent);
      $('note-strength-text').textContent = percent + ' %';
      placeBox();
    }
    for (const id of ['cut', 'copy', 'duplicate', 'delete', 'quantize', 'settings']) $('btn-note-' + id).disabled = !count || state.busy;
    $('btn-note-paste').disabled = !clip.notes.length || state.busy;
    $('btn-note-all').disabled = !list.length || state.busy;
    if (document.activeElement !== $('grid')) return;
    const place = (t) => WaveLanes.spokenPlace(t, song().beatsPerBar, PPQ, step());
    const say = (note) => WaveCompose.said(note, keyName, place, step(), isKit());
    const there = cursorNote(), outside = isKit() ? '' : WaveScale.outside(song(), key); // in words too (UX review 2026-12-06-7, L2)
    const text = count > 1 ? counted(count) + ' chosen'
      : count ? say(list[chosen[0]]) + ', chosen'
        : (there >= 0 ? say(list[there]) : keyName(key) + ' at ' + place(tick) + ', empty') + outside;
    if ($('grid-text').textContent !== text) $('grid-text').textContent = text;
  }

  const setNotes = (label, values) => { if (at().chosen.length) tryNotes(label, WaveNotes.set(notes(), at().chosen, values)); };
  onSlide(strength, () => setNotes('Strength', { strength: Number(strength.value) / 100 }));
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
    App.closePointBox();
    App.closeMergeBox();
    App.finish();
    App.releaseAll();
  }

  const SHARED = ['octaveDown', 'octaveUp', 'nextTrack', 'previousTrack', 'play', 'playStart']; // with Sound
  const SOUND_DOES = Object.fromEntries(SHARED.map((act) => [act, DOES[act]]));

  Object.assign(App, { COMPOSE_DOES: DOES, SOUND_DOES, escapeCompose: escape, openNoteBox, closeNoteBox, showNotes, leaveCompose });
})();

// The song: every change to it, its undo, and where one is in it. The rules are in song.js, notes.js and
// compose.js. Nothing else sets work.song or work.at.
/* global WaveApp, EngineScore, WaveCompose, WaveSong, History, WaveNotes, WaveLanes */
(function () {
  'use strict';

  const App = WaveApp;
  const { state, setStatus, clearError, workChanged } = App;
  const { PPQ } = EngineScore;
  const QUIET = 500; // a turn of the wheel, or a click that may be the first of two, is done when it has been still for this long (ms)

  let trying = null; // a change that is going on, such as a drag: { key, before }

  const song = () => state.work.song;
  const at = () => {
    const { work } = state;
    if (!work.at) work.at = WaveCompose.settle(work.song);
    return work.at;
  };
  const step = () => PPQ / state.rows; // the ticks of a row
  const pattern = () => WaveSong.patternOf(song(), at().pattern);
  const track = () => WaveSong.trackOf(song(), at().track);
  const length = () => WaveCompose.lengthOf(song(), at());
  // Whether the chosen track (or another one) is a drum kit. Its hits are changed as notes, whose key is a
  // pad's place (song.js).
  const isKit = (id = at().track) => WaveSong.isDrums(song(), id);
  // The box in the bar (fields.js): how many rows long a new note is, and in a drum kit how many rows apart a click puts
  // hits, to the end of the pattern. 0 is one hit. Not in the song.
  state.newNote = { notes: 1, hits: 0 };
  const noteLength = () => (isKit() ? step() : state.newNote.notes * step()); // of the next note that is added
  const hitsApart = () => (isKit() ? state.newNote.hits * step() : 0); // in ticks, 0 for one
  // A new note where it is clicked or put with Insert, and in a kit the hits after it (notes.js).
  const newNotes = (list, start, key) => WaveNotes.fill(list, { start, length: noteLength(), key, strength: WaveNotes.USUAL }, hitsApart(), length());
  const notes = () => WaveSong.notesOf(song(), at().pattern, at().track); // of the chosen track, in the chosen pattern
  // A track's notes as they are drawn and pointed at, in the same order (notes.js).
  function drawnNotes(id = at().track) {
    const list = WaveSong.notesOf(song(), at().pattern, id);
    return isKit(id) ? WaveNotes.asHits(list, step()) : list;
  }
  // What a key of the chosen track is called, and how many notes (or hits) there are, in words.
  const keyName = (key) => (isKit() ? WaveSong.padsOf(track())[key].name : WaveLanes.nameOf(key));
  const counted = (n) => WaveCompose.counted(n, isKit());

  // Whatever is going on ends, and is kept: a drag, a recording, typing, a key that is held down. It is about
  // the notes, the pattern and the track there were when it began, so it ends before any of them changes.
  // When the song goes on to another pattern by itself, a knob or a slider is turned on (`all` is false).
  let era = 0; // how many times everything has ended
  const isHeld = () => App.isTurning() || sliding; // a knob or a slider, with the mouse
  function finish(all = true) {
    App.endDrag(true);
    App.endCurve(true);
    App.endTake();
    if (!all && isHeld()) return;
    era++;
    App.endTurn(true);
    App.endTyped(true);
    keepChange();
  }

  // Uses a slider. `keep` is what is done when it is let go. Once something else has ended what it did, the mouse does
  // no more with it until it comes up.
  let sliding = false;
  // What lets go of the sliders the mouse holds, when it comes up anywhere. One listener for all of them, so that a slider
  // whose lane head is made again leaves nothing on the window (code review 2026-12-06: four more each time).
  const held = new Set();
  const letGo = () => { for (const end of [...held]) end(); };
  window.addEventListener('pointerup', letGo);
  window.addEventListener('pointercancel', letGo);
  function onSlide(box, use, keep = keepChange) {
    let began = null;
    const end = () => {
      held.delete(end);
      if (began !== null) keep();
      began = null;
      sliding = false;
    };
    box.addEventListener('pointerdown', () => { began = era; sliding = true; held.add(end); });
    box.addEventListener('input', () => {
      if (began === null || began === era) use();
      else App.showCompose(); // it shows what the value is
    });
    box.addEventListener('change', keep);
  }

  // Takes back what a slider has done since the mouse took it. Gives whether it had.
  function dropSlide() {
    if (!sliding) return false;
    sliding = false;
    era++;
    dropChange();
    App.showCompose();
    return true;
  }

  // Puts a song (and where one is in it) in place. This is no undo step.
  function put(next, change) {
    state.work.at = WaveCompose.settle(next, at(), change);
    state.work.song = next;
    App.settleSounds();
    App.sendSong();
    App.showCompose();
  }

  // The cursor goes along with a drag, which is not kept yet (mouse.js): nothing ends, and nothing is played or shown.
  function goAlong(change) { state.work.at = WaveCompose.settle(song(), at(), change); }

  // Goes somewhere in the song: any of what is in `at` (compose.js). What is going
  // on ends before one is in another pattern or on another track, and only then.
  function visit(change) {
    const { pattern: p, track: t } = WaveCompose.settle(song(), at(), change);
    if (p !== at().pattern || t !== at().track) finish();
    const before = at();
    state.work.at = WaveCompose.settle(song(), before, change);
    App.playFrom(before);
    App.showCompose();
  }

  function keepStep(before) {
    state.work.songHistory = History.push(state.work.songHistory, before);
    workChanged();
    App.updateUi();
  }

  const refused = (label, err) => setStatus(label + ' failed: ' + err.message, true);

  // Changes the song in one undo step. `fn` is given the song and gives the new one (or the same, when there
  // is nothing to do). Gives whether it was changed.
  function changeSong(label, fn, change) {
    if (state.busy) return false;
    finish();
    const before = { song: song(), at: at() };
    let next;
    try {
      next = fn(before.song);
    } catch (err) {
      refused(label, err);
      return false;
    }
    if (WaveSong.isSame(next, before.song)) return false;
    clearError(); // not one that this change leads to
    put(next, change);
    keepStep(before);
    return true;
  }

  // The same for a change that goes on for a while (a drag, a slider, a recording, typing a name): every
  // try with the same key is one undo step, which is made when keepChange() is called.
  function tryChange(label, fn, change, key = label) {
    if (state.busy) return;
    const first = !trying || trying.key !== key;
    if (first) {
      keepChange();
      trying = { key, before: { song: song(), at: at() } };
    }
    try {
      const next = fn(song(), trying.before.song);
      if (first && next !== song()) clearError();
      put(next, change);
    } catch (err) {
      refused(label, err);
    }
  }

  function keepChange() {
    if (!trying) return;
    const { before } = trying;
    trying = null;
    if (!WaveSong.isSame(song(), before.song)) keepStep(before);
    else if (song() !== before.song) put(before.song); // it has come back to what it was
  }

  // The same when nothing more has been done with it for a while. What the mouse still holds is kept when it lets go.
  let soon = 0;
  function keepSoon() {
    const mine = trying;
    clearTimeout(soon);
    soon = setTimeout(() => { if (trying === mine && !isHeld()) keepChange(); }, QUIET);
  }

  // Takes back what has been tried (with `key`, if that is given).
  function dropChange(key = null) {
    if (!trying || (key !== null && trying.key !== key)) return;
    const { before } = trying;
    trying = null;
    put(before.song, { chosen: before.at.chosen, point: before.at.point });
  }

  // `s` with other notes in the chosen track and pattern, or `usual` when they are the ones it has.
  function withNotes(s, usual, list) {
    const { pattern: p, track: t } = at();
    return WaveNotes.same(WaveSong.notesOf(usual, p, t), list) ? usual : WaveSong.setNotes(s, p, t, list);
  }

  // Changes the notes of the chosen track in the chosen pattern. `fn` is given them and gives
  // { notes, chosen } (notes.js).
  function changeNotes(label, fn) {
    finish();
    const out = fn(notes());
    const done = changeSong(label, (s) => withNotes(s, s, out.notes), { chosen: out.chosen });
    if (!done && out.notes.length === notes().length) visit({ chosen: out.chosen });
    return done;
  }

  // The same for a drag. `out` is worked out from what the notes were when it began.
  function tryNotes(label, out) {
    tryChange(label, (s, before) => withNotes(s, before, out.notes), { chosen: out.chosen });
  }

  // The same for a key that may be held down: all its repeats are one undo step, which is made when it
  // comes up (commands.js).
  function nudgeNotes(label, fn) {
    App.endDrag(true);
    App.endTake();
    tryNotes(label, fn(notes()));
  }

  // A sound has been edited, or that was undone: `how` gives what a song becomes (points.js). The song, and all
  // that undo and redo can go to, follow. It is no step in the song's history: undoing the edit undoes it.
  function followSound(how) {
    finish();
    const { work } = state, { limit, undo, redo } = work.songHistory;
    const each = (one) => ({ ...one, song: how(one.song) });
    work.songHistory = { limit, undo: undo.map(each), redo: redo.map(each) };
    const next = how(song());
    if (next !== song()) put(next);
  }

  // A change of something about the song that nobody hears, such as which preset a track has. It is no undo step.
  function markSong(fn) {
    finish();
    put(fn(song()));
    workChanged();
    App.updateUi();
  }

  // One step back or forward in the song's history. Gives whether there was one.
  function moveSong(way) {
    finish();
    const moved = History[way](state.work.songHistory, { song: song(), at: at() });
    if (!moved) return false;
    state.work.songHistory = moved.history;
    const { pattern: p, track: t, layer, zone, strip, effect } = moved.step.at;
    put(moved.step.song, { pattern: p, track: t, layer, zone, strip, effect, chosen: [], point: null });
    App.updateUi();
    return true;
  }

  Object.assign(App, { song, at, step, pattern, track, length, isKit, newNotes, notes, drawnNotes, keyName, counted, followSound, markSong, goAlong, visit, changeSong, tryChange, keepChange, keepSoon, dropChange, dropSlide, changeNotes, tryNotes, nudgeNotes, finish, isHeld, onSlide, moveSong });
})();

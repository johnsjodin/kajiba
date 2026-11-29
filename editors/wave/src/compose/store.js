// The song: every change to it, its undo, and where one is in it. The rules are in song.js, notes.js and
// compose.js. Nothing else sets work.song or work.at.
/* global WaveApp, EngineScore, WaveCompose, WaveSong, History, WaveNotes */
(function () {
  'use strict';

  const App = WaveApp;
  const { state, setStatus, workChanged } = App;
  const { PPQ } = EngineScore;

  let trying = null; // a change that is going on, such as a drag: { label, before }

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
  const noteLength = () => at().noteLength || step(); // of the next note that is added
  const notes = () => WaveSong.notesOf(song(), at().pattern, at().track); // of the chosen track, in the chosen pattern

  // Whatever is going on ends, and is kept: a drag, a recording, typing, a key that is held down. It is about
  // the notes, the pattern and the track there were when it began, so it ends before any of them changes.
  function finish() {
    App.endDrag(true);
    App.endTake();
    keepChange();
  }

  // Puts a song (and where one is in it) in place. This is no undo step.
  function put(next, change) {
    state.work.at = WaveCompose.settle(next, at(), change);
    state.work.song = next;
    App.sendSong();
    App.showCompose();
  }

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
    if (next === before.song) return false;
    put(next, change);
    keepStep(before);
    return true;
  }

  // The same for a change that goes on for a while (a drag, a slider, a recording, typing a name): every
  // try with the same label is one undo step, which is made when keepChange() is called.
  function tryChange(label, fn, change) {
    if (state.busy) return;
    if (!trying || trying.label !== label) {
      keepChange();
      trying = { label, before: { song: song(), at: at() } };
    }
    try {
      put(fn(song(), trying.before.song), change);
    } catch (err) {
      refused(label, err);
    }
  }

  function keepChange() {
    if (!trying) return;
    const { before } = trying;
    trying = null;
    if (song() !== before.song) keepStep(before);
  }

  // Takes back what has been tried.
  function dropChange() {
    if (!trying) return;
    const { before } = trying;
    trying = null;
    put(before.song, { chosen: before.at.chosen });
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

  // One step back or forward in the song's history. Gives whether there was one.
  function moveSong(way) {
    finish();
    const moved = History[way](state.work.songHistory, { song: song(), at: at() });
    if (!moved) return false;
    state.work.songHistory = moved.history;
    const { pattern: p, track: t } = moved.step.at;
    put(moved.step.song, { pattern: p, track: t, chosen: [] });
    App.updateUi();
    return true;
  }

  Object.assign(App, { song, at, step, pattern, track, length, noteLength, notes, visit, changeSong, tryChange, keepChange, dropChange, changeNotes, tryNotes, nudgeNotes, finish, moveSong });
})();

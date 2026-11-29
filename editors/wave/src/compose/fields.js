// Compose's boxes: what they say about the song, and what typing in them does to it. A name follows as one
// types. A number is used when Enter is pressed or the box is left, and at each step with Up and Down: what
// one types on the way to 165 is not a tempo. Either way it is one undo step.
/* global WaveApp, WaveSong, WaveParts, WaveLanes, EngineScore */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, write, titled, song, at, track, pattern, changeSong, tryChange, keepChange, dropChange, setStatus } = App;

  const shows = []; // what writes each box from the song

  // Where the focus goes when one is done with a box: out of the bar, or out of its menu, which is closed.
  function done(box) {
    const menu = box.closest('details.menu');
    if (menu) App.leaveMenu(menu);
    else box.blur();
  }

  // A number box. `read` gives its text, and `use` is given a number between its lowest and its highest. (Or what `parse`
  // gives for it, when that is not null.) Others are refused in words, as in Edit: its name (or what `name` gives), and what
  // `wrong` says. Escape takes back what has been typed.
  const boxes = [];
  const between = (box) => ' must be between ' + box.min + ' and ' + box.max + '.';
  function numberBox(id, name, read, use, finished = done, { parse = numberIn, wrong = between } = {}) {
    const box = $(id);
    let typed = false;
    const show = () => { if (document.activeElement !== box && box.value !== read()) box.value = read(); };
    // Gives whether what is typed (if anything) could be used.
    function take() {
      if (!typed) return true;
      const value = parse(box);
      if (value === null) {
        setStatus((typeof name === 'string' ? name : name()) + wrong(box), true);
        box.setAttribute('aria-invalid', 'true');
        return false;
      }
      typed = false;
      use(value);
      return true;
    }
    function reset() {
      typed = false;
      box.removeAttribute('aria-invalid');
      box.value = read();
    }
    box.addEventListener('input', () => { typed = true; });
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') take(); // it has been stepped already (number-box.js)
      else if (ev.key === 'Escape' && typed) reset();
      else if (ev.key === 'Enter') { if (take()) finished(box); }
      else return;
      if (ev.key === 'Enter' || ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
      }
    });
    box.addEventListener('blur', () => {
      take();
      keepChange();
      reset();
    });
    boxes.push(() => { if (document.activeElement === box) take(); });
    shows.push(show);
  }

  // Uses what has been typed but not left, before something that should have it (a save).
  function takeTyped() {
    for (const take of boxes) take();
    App.endTyped(true);
  }

  // A name box. Escape takes back what has been typed. `read` gives what it says, and `change` the song with what it says now (null when that is nothing
  // it can be). It is about the pattern and the track there were when it was written, also when the song has
  // gone on to another one since (`where`).
  function field(id, label, read, change, valueOf) {
    const box = $(id);
    let where = null;
    const mark = () => { where = { pattern: at().pattern, track: at().track, pad: App.isKit() ? App.pad().id : null }; };
    box.addEventListener('focus', mark);
    const show = () => { if (document.activeElement !== box && box.value !== read()) box.value = read(); };
    const left = () => {
      keepChange();
      box.value = read();
      mark();
    };
    box.addEventListener('input', () => {
      const value = valueOf(box);
      if (value !== null) tryChange(label, (s) => change(s, value, where || at()));
    });
    box.addEventListener('blur', left);
    box.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Escape') dropChange(label);
      done(box);
    });
    shows.push(show);
  }

  // A number between the box's lowest and highest. Others are on their way, or wrong, and change nothing.
  const numberIn = (box) => {
    const value = box.value.trim() === '' ? NaN : Number(box.value);
    return value >= Number(box.min) && value <= Number(box.max) ? value : null;
  };
  // One that changes the song, where one was when the box got the focus.
  function numberField(id, label, read, change) {
    let where = null;
    $(id).addEventListener('focus', () => { where = { pattern: at().pattern, track: at().track }; });
    numberBox(id, label, () => String(read()), (value) => tryChange(label, (s) => change(s, value, where || at())));
  }
  const nameField = (id, label, read, change) => field(id, label, read, change, (box) => WaveSong.text(box.value, null));
  const round = (x, digits = 2) => Number(x.toFixed(digits));

  numberField('song-tempo', 'Tempo', () => round(song().tempo), (s, tempo) => ({ ...s, tempo }));
  numberField('song-swing', 'Swing', () => round(song().swing * 100), (s, percent) => ({ ...s, swing: percent / 100 }));
  numberField('song-beats', 'Beats per bar', () => song().beatsPerBar, (s, beats) => ({ ...s, beatsPerBar: Math.round(beats) }));
  numberField('pattern-bars', 'Bars', () => pattern().bars, (s, bars, where) => WaveSong.changePattern(s, where.pattern, () => ({ bars: Math.round(bars) })));
  nameField('pattern-name', 'Pattern name', () => pattern().name, (s, name, where) => WaveSong.changePattern(s, where.pattern, () => ({ name })));
  nameField('track-name', 'Track name', () => track().name, (s, name, where) => WaveSong.changeTrack(s, where.track, () => ({ name })));

  $('track-colour').addEventListener('change', () => {
    changeSong('Colour', (s) => WaveSong.changeTrack(s, at().track, () => ({ colour: Number($('track-colour').value) })));
  });

  const placeOf = () => song().tracks.indexOf(track());
  for (const [id, by] of [['btn-track-left', -1], ['btn-track-right', 1]]) {
    $(id).addEventListener('click', () => changeSong('Move track', (s) => WaveSong.moveTrack(s, at().track, placeOf() + by)));
  }

  // Removes something, and says what. It can be undone.
  function remove(label, what, fn) {
    const { name } = what();
    if (changeSong(label, fn)) setStatus('Deleted ' + name + '. Undo brings it back (Ctrl+Z)');
  }
  $('btn-track-delete').addEventListener('click', () => remove('Delete track', track, (s) => WaveSong.removeTrack(s, at().track)));
  $('btn-pattern-delete').addEventListener('click', () => remove('Delete pattern', pattern, (s) => WaveSong.removePattern(s, at().pattern)));

  // Not in the song: how it is shown, and how late these headphones are.
  const rows = $('rows-per-beat');
  function setRows(n) {
    state.rows = n;
    rows.value = String(n);
    App.showCompose();
  }
  rows.addEventListener('change', () => setRows(Number(rows.value)));
  numberBox('extra-delay', 'Extra delay', () => String(App.extraDelay()), App.setExtraDelay);

  // Where the playhead is. What changes all the time comes first, so that it stays where it is and is never cut.
  function showPlace() {
    const { bars, name } = pattern();
    const where = WaveLanes.placeName(at().tick, song().beatsPerBar, EngineScore.PPQ) + ' of ' + bars + (bars === 1 ? ' bar' : ' bars');
    write($('song-place'), where + ', ' + name);
    titled($('song-place'), 'Where the playhead is: bar and beat ' + where + ' in ' + name);
  }

  function showFields() {
    const { tracks, patterns, order } = song(), here = placeOf();
    for (const show of shows) show();
    if (document.activeElement !== $('track-colour')) $('track-colour').value = String(track().colour);
    const set = (id, on) => { $(id).disabled = !on || state.busy; };
    set('btn-track-left', here > 0);
    set('btn-track-right', here < tracks.length - 1);
    set('btn-track-delete', tracks.length > 1);
    set('btn-pattern-delete', patterns.length > 1);
    set('btn-order-remove', at().place !== null);
    set('btn-order-earlier', at().place > 0);
    set('btn-order-later', at().place !== null && at().place < order.length - 1);
    set('btn-record', true);
    $('btn-record').setAttribute('aria-pressed', String(App.isRecording()));
    const silent = WaveSong.silent(song()), missing = WaveParts.missingInSong(song(), state.work.sounds);
    const notes = [silent.length ? 'Not heard (mute and solo): ' + WaveSong.fewNames(silent) : '', missing ? 'No sound: ' + missing : ''].filter(Boolean);
    write($('render-note'), notes.join('. ') || 'All tracks are heard.');
    titled($('render-note'), silent.join(', '));
    $('render-what').options[0].disabled = !order.length;
    if (!order.length) $('render-what').value = 'pattern';
  }

  Object.assign(App, { numberBox, nameField, takeTyped, showPlace, showFields, setRows });
})();

// Compose's boxes: what they say about the song, and what typing in them does to it. While one types, the
// song follows and the box is left alone. All of it is one undo step, made when the box is left.
/* global WaveApp, WaveSong, WaveLanes, EngineScore */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, write, titled, song, at, track, pattern, changeSong, tryChange, keepChange, setStatus } = App;

  const shows = []; // what writes each box from the song

  // `read` gives what the box says, and `change` the song with what it says now (null when that is nothing
  // it can be). It is about the pattern and the track there were when it was written, also when the song has
  // gone on to another one since (`where`).
  function field(id, label, read, change, valueOf) {
    const box = $(id);
    let where = null;
    const mark = () => { where = { pattern: at().pattern, track: at().track }; };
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
    box.addEventListener('change', left); // Enter
    box.addEventListener('blur', left);
    shows.push(show);
  }

  // A number between the box's lowest and highest. Others are on their way, or wrong, and change nothing.
  const numberIn = (box) => {
    const value = box.value.trim() === '' ? NaN : Number(box.value);
    return value >= Number(box.min) && value <= Number(box.max) ? value : null;
  };
  const numberField = (id, label, read, change) => field(id, label, () => String(read()), change, numberIn);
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
  const rows = $('rows-per-beat'), delay = $('extra-delay');
  function setRows(n) {
    state.rows = n;
    rows.value = String(n);
    App.showCompose();
  }
  rows.addEventListener('change', () => setRows(Number(rows.value)));
  delay.value = String(App.extraDelay());
  delay.addEventListener('input', () => { if (numberIn(delay) !== null) App.setExtraDelay(numberIn(delay)); });
  delay.addEventListener('blur', () => { delay.value = String(App.extraDelay()); });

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
    set('btn-record', true);
    $('btn-record').setAttribute('aria-pressed', String(App.isRecording()));
    const silent = WaveSong.silent(song());
    write($('render-note'), silent.length ? 'Not heard (mute and solo): ' + silent.join(', ') : 'All tracks are heard.');
    $('render-what').options[0].disabled = !order.length;
    if (!order.length) $('render-what').value = 'pattern';
  }

  Object.assign(App, { showPlace, showFields, setRows, numberIn });
})();

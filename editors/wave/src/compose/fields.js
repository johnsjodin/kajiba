// Compose's boxes: what they say about the song, and what typing in them does to it. A name follows as one
// types. A number is used when Enter is pressed or the box is left, and at each step with Up and Down (or its arrows): what
// one types on the way to 165 is not a tempo. Either way it is one undo step.
/* global WaveApp, WavePacking, WaveSong, WaveLanes, WaveScale, EngineScore */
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
    let typed = false, said = ''; // what it said about a wrong one (aria-invalid goes as soon as one types: edit/tools.js)
    const show = () => { if (document.activeElement !== box && box.value !== read()) box.value = read(); };
    // Gives whether what is typed (if anything) could be used.
    function take() {
      if (!typed) return true;
      const value = parse(box);
      if (value === null) {
        whyRefused = (typeof name === 'string' ? name : name()) + wrong(box);
        said = whyRefused;
        setStatus(said, true);
        box.setAttribute('aria-invalid', 'true');
        return false;
      }
      typed = false;
      // What it said about a wrong one goes, as with a change in the song (store.js), but not another error that came since.
      if (said && $('status').textContent === said) App.clearError();
      said = '';
      use(value);
      return true;
    }
    function reset() {
      typed = false;
      box.removeAttribute('aria-invalid');
      box.value = read();
    }
    box.addEventListener('input', () => { typed = true; });
    // With Up, Down or an arrow beside it or in its edge (number-box.js). An arrow clicked while the box has not got the focus
    // is never left, so what it changed is kept after a while, as the wheel's is (a quick row of clicks is one undo step).
    box.addEventListener('step', () => {
      take();
      if (document.activeElement !== box) App.keepSoon();
    });
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && typed) reset();
      else if (ev.key === 'Enter') { if (take()) finished(box); }
      else return;
      if (ev.key === 'Enter' || ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
      }
    });
    box.addEventListener('blur', () => {
      if (!take()) wasRefused = true;
      keepChange();
      reset();
    });
    boxes.push(() => document.activeElement !== box || take());
    shows.push(show);
  }

  // Whether what was typed was refused as its box was left, by the press that is going on now, and what was last said about it.
  let wasRefused = false, whyRefused = '';
  for (const what of ['pointerdown', 'keydown']) window.addEventListener(what, () => { wasRefused = false; }, true);

  // Uses what has been typed but not left, before something that should have it (a save). Gives whether all of it could be used.
  function takeTyped() {
    const taken = boxes.map((take) => take());
    App.endTyped(true);
    return !wasRefused && !taken.includes(false);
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

  // The box for new notes (state.newNote, store.js): their length in rows, or in a drum kit how many rows apart a click puts
  // hits. What is typed goes to the kind of track that was chosen when the box got the focus.
  const sortOf = () => (App.isKit() ? 'hits' : 'notes');
  let newSort = null;
  const newBox = $('new-note-rows');
  newBox.addEventListener('focus', () => { newSort = sortOf(); });
  const newName = () => ((newSort || sortOf()) === 'hits' ? 'Every' : 'Length');
  numberBox('new-note-rows', newName, () => String(state.newNote[sortOf()]), (rows) => { state.newNote[newSort || sortOf()] = Math.round(rows); });
  newBox.addEventListener('blur', () => { newSort = null; }); // after the box has used what was typed
  function showNewNote() {
    const kit = sortOf() === 'hits';
    if (!newSort) newBox.min = kit ? '0' : '1';
    const name = $('new-note').firstChild; // the label's text, before the box
    if (name.nodeValue !== newName() + ' ') name.nodeValue = newName() + ' ';
    titled($('new-note'), kit
      ? 'How many rows apart a click puts hits of the drum, from where you click to the end of the pattern. 0 is one hit'
      : 'How many rows long a note is when you click it in, or put it with Insert. Dragging the end of a note changes only that note');
  }

  numberField('song-tempo', 'Tempo', () => round(song().tempo), (s, tempo) => ({ ...s, tempo }));
  numberField('song-swing', 'Swing', () => round(song().swing * 100), (s, percent) => ({ ...s, swing: percent / 100 }));
  numberField('song-beats', 'Beats per bar', () => song().beatsPerBar, (s, beats) => ({ ...s, beatsPerBar: Math.round(beats) }));
  numberField('pattern-bars', 'Bars', () => pattern().bars, (s, bars, where) => WaveSong.changePattern(s, where.pattern, () => ({ bars: Math.round(bars) })));
  nameField('pattern-name', 'Pattern name', () => pattern().name, (s, name, where) => WaveSong.changePattern(s, where.pattern, () => ({ name })));
  nameField('track-name', 'Track name', () => track().name, (s, name, where) => WaveSong.changeTrack(s, where.track, () => ({ name })));

  $('track-colour').addEventListener('change', () => {
    changeSong('Colour', (s) => WaveSong.changeTrack(s, at().track, () => ({ colour: Number($('track-colour').value) })));
  });

  // The song's key and scale (Kajiba's docs/wave-scale.md): the keys out of the scale are only toned down (John, 2026-12-06:
  // "Bara tonas ned"). The arrows through a closed list are one undo step, as in Sound's Shape.
  const scaleLists = [['song-key', 'Key', WaveScale.NAMES.map((name, key) => [String(key), name]), (s, value) => ({ ...s, key: Number(value) }), () => String(song().key)],
    ['song-scale', 'Scale', WaveScale.SCALES.map(({ id, name }) => [id, name]), (s, value) => ({ ...s, scale: value }), () => song().scale]];
  for (const [id, label, options, change, read] of scaleLists) {
    const list = $(id);
    for (const [value, name] of options) list.add(new Option(name, value));
    list.addEventListener('change', () => {
      tryChange(label, (s) => change(s, list.value));
      App.keepSoon();
    });
    // Also while it has the keyboard: a list has nothing half typed, as a number box has, and Ctrl+Z there goes to the song
    // (UX review 2026-12-06-7, M1: after Ctrl+Z the list showed the old scale, and the next arrow went on from it).
    shows.push(() => { if (list.value !== read()) list.value = read(); });
  }
  // The scale in words, also outside the menu (UX review 2026-12-06-7, L2).
  const scaleLabel = $('song-scale').closest('label'), SCALE_TITLE = scaleLabel.title, KEYBOARD_TITLE = $('keyboard').title;
  shows.push(() => {
    const s = song(), name = WaveScale.said(s);
    titled(scaleLabel, SCALE_TITLE + (name ? '. Now ' + name + ': ' + WaveScale.notesOf(s) : ''));
    titled($('keyboard'), KEYBOARD_TITLE + WaveScale.toned(s));
  });

  const placeOf = () => song().tracks.indexOf(track());
  for (const [id, by] of [['btn-track-left', -1], ['btn-track-right', 1]]) {
    $(id).addEventListener('click', () => changeSong('Move track', (s) => WaveSong.moveTrack(s, at().track, placeOf() + by)));
  }

  // Removes something, and says what. It can be undone.
  function remove(label, what, fn) {
    const { name, packed } = what(), before = song(), from = packed ? ', and the ' + WavePacking.madeFrom(before, what()) + ' it was made from' : '';
    if (!changeSong(label, fn)) return;
    const taken = WaveSong.loopTaken(before, song());
    setStatus('Deleted ' + name + from + '. Undo brings ' + (from ? 'them' : 'it') + ' back (Ctrl+Z)' + (taken && '. ' + taken));
  }
  // From the menus, the lists' heads and Delete in the lists. The last one stays.
  const deleteTrack = () => { if (song().tracks.length > 1) remove('Delete track', track, (s) => WaveSong.removeTrack(s, at().track)); };
  const deletePattern = () => { if (song().patterns.length > 1) remove('Delete pattern', pattern, (s) => WaveSong.removePattern(s, at().pattern)); };
  for (const id of ['btn-track-delete', 'btn-tracks-delete']) $(id).addEventListener('click', deleteTrack);
  for (const id of ['btn-pattern-delete', 'btn-patterns-delete']) $(id).addEventListener('click', deletePattern);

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
    showNewNote();
    for (const show of shows) show();
    if ($('track-colour').value !== String(track().colour)) $('track-colour').value = String(track().colour); // as Key and Scale
    const set = (id, on) => { $(id).disabled = !on || state.busy; };
    set('btn-track-left', here > 0);
    set('btn-track-right', here < tracks.length - 1);
    const removes = track().packed ? 'Remove the track, and the ' + WavePacking.madeFrom(song(), track()) + ' it was made from. Unpack brings those back instead' : 'Remove the track and its notes in every pattern. The last track stays';
    for (const [id, more] of [['btn-track-delete', ''], ['btn-tracks-delete', '. Delete on a row does it too']]) {
      set(id, tracks.length > 1);
      titled($(id), removes + more);
    }
    const shown = patterns.indexOf(pattern());
    for (const [id, on] of [['btn-pattern-delete', patterns.length > 1], ['btn-patterns-delete', patterns.length > 1], ['btn-pattern-up', shown > 0], ['btn-pattern-down', shown < patterns.length - 1]]) set(id, on);
    set('btn-order-remove', at().place !== null);
    set('btn-order-earlier', at().place > 0);
    set('btn-order-later', at().place !== null && at().place < order.length - 1);
    // Pressed when the chosen place is the one the song goes round from: a click then takes it away (docs/wave-loop.md).
    const loops = at().place !== null && at().place === song().loopFrom;
    set('btn-order-loop', at().place !== null);
    $('btn-order-loop').setAttribute('aria-pressed', String(loops)); // a lone toggle, a Tab stop either way (App.press is for a row of choices)
    titled($('btn-order-loop'), loops ? 'The song goes round from the chosen place: after its last place it plays again from here, as a game plays it. Click to play it straight through'
      : 'Make the song go round from the chosen place, as a game plays it: what comes before is an intro, played once. Render with Loop then makes a sound with loop points');
    set('btn-record', true);
    $('btn-record').setAttribute('aria-pressed', String(App.isRecording()));
  }

  Object.assign(App, { numberBox, nameField, takeTyped, whyRefused: () => whyRefused, showPlace, showFields, setRows, deleteTrack, deletePattern });
})();

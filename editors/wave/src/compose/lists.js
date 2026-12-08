// Compose's left side: the tracks, the patterns and the song's order.
/* global WaveApp, WaveSong, WaveParts, WavePacking, WaveLoopFit */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, WAYS, state, choose, arrows, reveal, sortable, setStatus, showItems, write, titled, cutName, make, song, at, track, pattern, visit, changeSong } = App;

  const tracks = $('track-list'), patterns = $('pattern-list'), order = $('order-list');
  const ICONS = { synth: 'ic-wave-sawtooth', sampler: 'ic-piano-keys', drums: 'ic-metronome' };
  const iconOf = ({ kind, packed }) => 'ic ' + (packed ? 'ic-waveform' : ICONS[kind]);
  const barsOf = (p) => p.bars + (p.bars === 1 ? ' bar' : ' bars');

  for (const list of [tracks, patterns, order]) arrows(list);

  // ---------- tracks ----------

  function trackRow(id) {
    const li = make('li', ''), pick = make('button', 'pick', { type: 'button' }), name = make('span', 'name');
    const show = make('button', 'show ic-only', { type: 'button' }), update = make('button', 'show update ic-only ic-arrow-clockwise', { type: 'button' }), unpack = make('button', 'show ic-only ic-arrows-out', { type: 'button' });
    name.append(make('span', ''), make('small', ''));
    pick.append(make('span', 'ic'), name);
    li.append(pick, update, unpack, show);
    update.addEventListener('click', () => App.updateTrack(id));
    unpack.addEventListener('click', () => App.unpackTrack(id));
    pick.addEventListener('click', () => visit({ track: id }));
    show.addEventListener('click', () => changeSong('Show track', (s) => WaveSong.changeTrack(s, id, (t) => ({ visible: !t.visible }))));
    listKeys(pick, tracks, {
      remove: () => { visit({ track: id }); App.deleteTrack(); },
      move: (way) => moveTrack(id, way),
    });
    return li;
  }

  // As Move left and Move right in the Track menu do (fields.js), from the list's row.
  function moveTrack(id, way) {
    const from = song().tracks.findIndex((t) => t.id === id), to = from + way;
    if (to >= 0 && to < song().tracks.length) changeSong('Move track', (s) => WaveSong.moveTrack(s, id, to), { track: id });
  }

  function showTrack(li, t) {
    const [pick, update, unpack, show] = li.children, [icon, name] = pick.children, isChosen = t.id === at().track;
    const { packed } = t, isStale = App.isStale(t), from = packed ? 'made from ' + WavePacking.madeFrom(song(), t) : '';
    icon.className = iconOf(t);
    cutName(name.children[0], t.name);
    const lacking = WaveParts.silentIn(t, state.work.sounds), silent = WaveParts.missing(t, state.work.sounds, lacking);
    write(name.children[1], WaveParts.missingLabel(t, state.work.sounds, lacking) || (isStale ? 'Out of date' : from ? from[0].toUpperCase() + from.slice(1) : WaveSong.KINDS[t.kind]));
    li.classList.toggle('silent', !!silent || isStale);
    for (const [button, isThere] of [[update, isStale], [unpack, !!packed]]) {
      button.hidden = !isThere;
      button.disabled = state.busy;
      button.tabIndex = isChosen ? 0 : -1;
    }
    if (isStale) titled(update, 'Update: make ' + t.name + ' again. Something it was made with has changed, such as the tempo, the swing, the reverb or the delay');
    if (packed) titled(unpack, 'Unpack: bring back the ' + WavePacking.madeFrom(song(), t) + ' that ' + t.name + ' was made from');
    write(update, 'Update ' + t.name);
    write(unpack, 'Unpack ' + t.name);
    titled(pick, (silent ? silent + '. ' : '') + (isStale ? 'Out of date. ' : '') + t.name + ' (' + WaveSong.KINDS[t.kind].toLowerCase() + (from && ', ' + from) + '): click to choose it, play it and make its lane the wide one. Shift+Up or Shift+Down moves it, and Delete removes it');
    choose(li, pick, isChosen);
    li.style.setProperty('--track', `var(--track-${t.colour})`);
    li.classList.toggle('unshown', !t.visible);
    show.tabIndex = isChosen ? 0 : -1; // one stop for Tab, however many tracks there are
    show.classList.toggle('ic-eye', t.visible);
    show.classList.toggle('ic-eye-slash', !t.visible);
    write(show, (t.visible ? 'Hide ' : 'Show ') + t.name);
    titled(show, t.visible ? 'Hide its lane, except while it is chosen. It is still heard' : 'Show its lane again');
  }

  // ---------- patterns ----------

  // `to` is a place in what the list is without it. The song plays as before: only the list changes.
  function movePattern(from, to) {
    const list = song().patterns;
    if (from === to || to < 0 || to > list.length - 1) return;
    const { id, name } = list[from];
    if (changeSong('Move pattern', (s) => WaveSong.movePattern(s, id, to), { pattern: id })) setStatus('Moved ' + name + ' to place ' + (to + 1) + ' in the list');
  }
  const patternPlace = () => song().patterns.indexOf(pattern());

  // Delete removes the chosen one, and Shift with an arrow moves it. Focus stays in the list. A Delete that is held down
  // removes one, as only what moves is done again while its key is held (keys.js).
  function listKeys(pick, list, keys) {
    pick.addEventListener('keydown', (ev) => {
      const way = ev.shiftKey && !ev.ctrlKey && !ev.altKey ? WAYS[ev.key] : 0, does = ev.key === 'Delete' ? keys.remove : way && keys.move;
      if (!does || ev.ctrlKey || ev.altKey) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat && ev.key === 'Delete') return;
      const was = [...list.children].findIndex((li) => li.contains(pick));
      does(way);
      App.showNow();
      const all = list.querySelectorAll('.pick');
      (list.querySelector('[aria-current]') || all[Math.min(was, all.length - 1)]).focus();
    });
  }

  sortable(patterns, movePattern);
  function patternRow(id) {
    const li = make('li', '', { draggable: true }), pick = make('button', 'pick', { type: 'button' });
    pick.append(make('span', 'ic ic-grid-four'), make('span', 'name'), make('small', ''));
    li.append(pick);
    pick.addEventListener('click', () => visit({ pattern: id }));
    listKeys(pick, patterns, {
      remove: () => { visit({ pattern: id }); App.deletePattern(); },
      move: (way) => { const from = song().patterns.findIndex((p) => p.id === id); movePattern(from, from + way); },
    });
    return li;
  }

  function showPattern(li, p) {
    const [pick] = li.children, [, name, bars] = pick.children;
    cutName(name, p.name);
    write(bars, barsOf(p));
    titled(pick, p.name + ', ' + barsOf(p) + ': click to show its notes. Drag it, or press Shift+Up or Shift+Down, to move it in the list. Delete removes it');
    choose(li, pick, p.id === at().pattern);
  }

  // ---------- the song's order ----------

  const PLACE_KEYS = '. Drag it, or press Shift+Left or Shift+Right, to move it. Delete takes it out of the song';
  const nameAt = (place) => WaveSong.patternOf(song(), song().order[place]).name;

  // Each place of the order as it is (setOrder's `places`): the place the song goes round from goes with its place.
  const placesOf = (s) => [...s.order.keys()];

  // `to` is a place in what the order is without it.
  function movePlace(from, to) {
    const last = song().order.length - 1;
    if (from === to || to < 0 || to > last) return;
    if (changeSong('Move in the song', (s) => WaveSong.setOrder(s, WaveSong.moved(s.order, from, to), WaveSong.moved(placesOf(s), from, to)), { place: to })) setStatus('Moved ' + nameAt(to) + ' to place ' + (to + 1));
  }

  function removePlace(place) {
    if (place === null) return;
    const name = nameAt(place), before = song(), left = before.order.length - 1;
    // Then the one that is there now is chosen, or the last one.
    const without = (list) => list.filter((_, i) => i !== place);
    if (changeSong('Remove from song', (s) => WaveSong.setOrder(s, without(s.order), without(placesOf(s))), left ? { place: Math.min(place, left - 1) } : {})) {
      const taken = WaveSong.loopTaken(before, song());
      setStatus('Removed ' + name + ' from place ' + (place + 1) + '. The pattern itself is still there' + (taken && '. ' + taken));
    }
  }

  sortable(order, movePlace, true);
  function placeRow(place) {
    const li = make('li', '', { draggable: true }), pick = make('button', 'pick', { type: 'button' });
    pick.append(make('b', ''), make('span', 'name'), make('span', 'ic ic-repeat-once loop-mark')); // the song goes round from here
    li.append(pick);
    pick.addEventListener('click', () => visit({ place }));
    pick.addEventListener('keydown', (ev) => {
      const way = ev.shiftKey && !ev.ctrlKey && !ev.altKey ? WAYS[ev.key] : 0;
      if (!way && ev.key !== 'Delete') return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat && !way) return; // as in the other lists
      if (way) movePlace(place, place + way);
      else removePlace(place);
      App.showNow();
      const all = order.querySelectorAll('.pick');
      const next = order.querySelector('[aria-current]') || all[Math.min(place, all.length - 1)] || $('btn-order-add');
      next.focus();
    });
    return li;
  }

  function showPlace(li, { id: place, pattern: id }) {
    const [pick] = li.children, [number, name, mark] = pick.children, { name: called } = WaveSong.patternOf(song(), id), isChosen = place === at().place;
    const loops = place === song().loopFrom;
    write(number, String(place + 1).padStart(2, '0'));
    cutName(name, called);
    mark.hidden = !loops;
    titled(pick, 'Place ' + (place + 1) + ' in the song plays ' + called + (loops ? '. The song goes round from here' : '') + PLACE_KEYS);
    choose(li, pick, isChosen);
  }

  function showLists() {
    const s = song();
    showItems(tracks, s.tracks, trackRow, showTrack);
    showItems(patterns, s.patterns, patternRow, showPattern);
    // Nothing is chosen when the pattern is not in the song: then Tab goes to its first place.
    showItems(order, s.order.map((id, place) => ({ id: place, pattern: id })), placeRow, showPlace);
    reveal(tracks, at().track);
    reveal(patterns, at().pattern);
    reveal(order, at().place);
    if (at().place === null && order.firstChild) order.firstChild.firstChild.tabIndex = 0;
  }

  // ---------- buttons ----------

  // Adds something with an id, and goes to it.
  function add(label, what, fn) {
    let made;
    if (changeSong(label, (s) => (made = fn(s)).song)) {
      visit({ [what]: made.id });
      setStatus('Added ' + (what === 'track' ? track() : pattern()).name);
    }
  }

  for (const kind of Object.keys(WaveSong.KINDS)) $('btn-add-' + kind).addEventListener('click', () => add('Add track', 'track', (s) => WaveSong.addTrack(s, kind)));
  $('btn-pattern-add').addEventListener('click', () => add('Add pattern', 'pattern', (s) => WaveSong.addPattern(s, at().pattern)));
  $('btn-pattern-copy').addEventListener('click', () => add('Copy pattern', 'pattern', (s) => WaveSong.addPattern(s, at().pattern, true)));
  $('btn-order-add').addEventListener('click', () => {
    const last = song().order.length;
    if (changeSong('Add to song', (s) => WaveSong.setOrder(s, [...s.order, at().pattern], [...placesOf(s), -1]), { place: last })) setStatus('Added ' + nameAt(last) + ' as place ' + (last + 1));
  });

  // The place the song goes round from (docs/wave-loop.md): the chosen one, or none when it is that one already. What comes
  // before it is an intro, played once, as a game plays it; Render with Loop makes the same, with loop points.
  // A mouse click acts on the place that was chosen when the button went down: the chosen place follows Play song, and may be
  // the next one by the time the button comes up (UX review 2026-12-07). Enter and Space act at once, on the one chosen now.
  let downAt = null;
  $('btn-order-loop').addEventListener('pointerdown', () => { downAt = at().place; });
  $('btn-order-loop').addEventListener('click', (ev) => {
    const place = ev.detail ? downAt : at().place;
    if (place === null) return;
    const before = song(), off = before.loopFrom === place;
    if (changeSong(off ? 'No loop start' : 'Loop from here', (s) => WaveSong.setLoopFrom(s, off ? null : place), { place })) {
      const intro = place === 1 ? '. Place 1 is its intro, played once' : place ? '. Places 1 to ' + place + ' are its intro, played once' : ', all of it';
      // With Loop pattern pressed (as it is when Wave starts) Play song would only play the pattern, never the song going round. So a
      // loop that is made lets go of it; one taken away leaves it as it is (John, 2026-12-07; UX review 2026-12-07-2, H1).
      const letGo = !off && state.loop;
      if (letGo) {
        App.endTake();
        App.setLoop(false);
      }
      const clicks = off ? '' : WaveLoopFit.roundText(song());
      setStatus(off ? WaveSong.loopTaken(before, song()) : 'The song goes round from place ' + (place + 1) + intro + (letGo ? '. Loop pattern is not pressed any more, so Play song plays the song' : '') + (clicks && '. ' + clicks));
    }
  });
  $('btn-pattern-up').addEventListener('click', () => movePattern(patternPlace(), patternPlace() - 1));
  $('btn-pattern-down').addEventListener('click', () => movePattern(patternPlace(), patternPlace() + 1));
  $('btn-order-earlier').addEventListener('click', () => movePlace(at().place, at().place - 1));
  $('btn-order-later').addEventListener('click', () => movePlace(at().place, at().place + 1));
  $('btn-order-remove').addEventListener('click', () => removePlace(at().place));

  Object.assign(App, { showLists, iconOf });
})();

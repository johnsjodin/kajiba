// Compose's left side: the tracks, the patterns and the song's order.
/* global WaveApp, WaveSong, WaveParts */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, showItems, write, titled, cutName, make, song, at, track, pattern, visit, changeSong } = App;

  const tracks = $('track-list'), patterns = $('pattern-list'), order = $('order-list');
  const ICONS = { synth: 'ic-wave-sawtooth', sampler: 'ic-piano-keys', drums: 'ic-metronome' };
  const barsOf = (p) => p.bars + (p.bars === 1 ? ' bar' : ' bars');

  // A list is one stop for Tab: its chosen row. The arrows go from there to the others and choose them.
  function choose(li, pick, isChosen) {
    li.classList.toggle('chosen', isChosen);
    if (isChosen) pick.setAttribute('aria-current', 'true');
    else pick.removeAttribute('aria-current');
    pick.tabIndex = isChosen ? 0 : -1;
  }

  const WAYS = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
  for (const list of [tracks, patterns, order]) {
    list.addEventListener('keydown', (ev) => {
      if (!ev.target.classList.contains('pick') || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      const all = [...list.querySelectorAll('.pick')], here = all.indexOf(ev.target);
      const to = ev.key === 'Home' ? all[0] : ev.key === 'End' ? all[all.length - 1] : Object.hasOwn(WAYS, ev.key) ? all[here + WAYS[ev.key]] : null;
      if (!to && !Object.hasOwn(WAYS, ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (!to) return;
      to.click();
      to.focus();
    });
  }

  // ---------- tracks ----------

  function trackRow(id) {
    const li = make('li', ''), pick = make('button', 'pick', { type: 'button' }), name = make('span', 'name');
    const show = make('button', 'show ic-only', { type: 'button' });
    name.append(make('span', ''), make('small', ''));
    pick.append(make('span', 'ic'), name);
    li.append(pick, show);
    pick.addEventListener('click', () => visit({ track: id }));
    show.addEventListener('click', () => changeSong('Show track', (s) => WaveSong.changeTrack(s, id, (t) => ({ visible: !t.visible }))));
    return li;
  }

  function showTrack(li, t) {
    const [pick, show] = li.children, [icon, name] = pick.children, isChosen = t.id === at().track;
    icon.className = 'ic ' + ICONS[t.kind];
    cutName(name.children[0], t.name);
    const silent = WaveParts.missing(t, state.work.sounds);
    write(name.children[1], silent ? 'No sound' : WaveSong.KINDS[t.kind]);
    li.classList.toggle('silent', !!silent);
    titled(pick, (silent ? silent + '. ' : '') + t.name + ': click to choose it, play it and make its lane the wide one');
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

  function patternRow(id) {
    const li = make('li', ''), pick = make('button', 'pick', { type: 'button' });
    pick.append(make('span', 'ic ic-grid-four'), make('span', 'name'), make('small', ''));
    li.append(pick);
    pick.addEventListener('click', () => visit({ pattern: id }));
    return li;
  }

  function showPattern(li, p) {
    const [pick] = li.children, [, name, bars] = pick.children;
    cutName(name, p.name);
    write(bars, barsOf(p));
    titled(pick, p.name + ', ' + barsOf(p) + ': click to show its notes');
    choose(li, pick, p.id === at().pattern);
  }

  // ---------- the song's order ----------

  const PLACE_KEYS = '. Drag it, or press Shift+Left or Shift+Right, to move it. Delete takes it out of the song';
  const nameAt = (place) => WaveSong.patternOf(song(), song().order[place]).name;

  // `to` is a place in what the order is without it.
  function movePlace(from, to) {
    const last = song().order.length - 1;
    if (from === to || to < 0 || to > last) return;
    if (changeSong('Move in the song', (s) => WaveSong.setOrder(s, WaveSong.moved(s.order, from, to)), { place: to })) setStatus('Moved ' + nameAt(to) + ' to place ' + (to + 1));
  }

  function removePlace(place) {
    if (place === null) return;
    const name = nameAt(place), left = song().order.length - 1;
    // Then the one that is there now is chosen, or the last one.
    if (changeSong('Remove from song', (s) => WaveSong.setOrder(s, s.order.filter((_, i) => i !== place)), left ? { place: Math.min(place, left - 1) } : {})) {
      setStatus('Removed ' + name + ' from place ' + (place + 1) + '. The pattern itself is still there');
    }
  }

  let dragged = null;
  function placeRow(place) {
    const li = make('li', '', { draggable: true }), pick = make('button', 'pick', { type: 'button' });
    pick.append(make('b', ''), make('span', 'name'));
    li.append(pick);
    pick.addEventListener('click', () => visit({ place }));
    pick.addEventListener('keydown', (ev) => {
      const way = ev.shiftKey && !ev.ctrlKey && !ev.altKey ? WAYS[ev.key] : 0;
      if (!way && ev.key !== 'Delete') return;
      ev.preventDefault();
      ev.stopPropagation();
      if (way) movePlace(place, place + way);
      else removePlace(place);
      App.showNow();
      const all = order.querySelectorAll('.pick');
      const next = order.querySelector('[aria-current]') || all[Math.min(place, all.length - 1)] || $('btn-order-add');
      next.focus();
    });
    li.addEventListener('dragstart', (ev) => {
      dragged = place;
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', pick.textContent);
    });
    li.addEventListener('dragend', () => { dragged = null; });
    return li;
  }

  // Where it would be dropped: before or after the place the pointer is over, whichever half it is in, and
  // last when it is over the empty part of the list.
  function dropSpot(ev) {
    const li = ev.target.closest('#order-list > li') || order.lastElementChild;
    if (!li) return null;
    const { left, width } = li.getBoundingClientRect(), over = li.contains(ev.target);
    return { li, target: [...order.children].indexOf(li), after: !over || ev.clientX > left + width / 2 };
  }
  const unmark = () => { for (const li of order.querySelectorAll('.before, .after')) li.classList.remove('before', 'after'); };
  order.addEventListener('dragover', (ev) => {
    if (dragged === null) return;
    ev.preventDefault();
    const spot = dropSpot(ev);
    unmark();
    if (spot) spot.li.classList.add(spot.after ? 'after' : 'before');
  });
  order.addEventListener('dragleave', unmark);
  order.addEventListener('drop', (ev) => {
    unmark();
    if (dragged === null) return;
    ev.preventDefault();
    ev.stopPropagation(); // it is no file
    const spot = dropSpot(ev);
    if (spot) movePlace(dragged, WaveSong.droppedAt(dragged, spot.target, spot.after));
  });

  function showPlace(li, { id: place, pattern: id }) {
    const [pick] = li.children, [number, name] = pick.children, { name: called } = WaveSong.patternOf(song(), id), isChosen = place === at().place;
    write(number, String(place + 1).padStart(2, '0'));
    cutName(name, called);
    titled(pick, 'Place ' + (place + 1) + ' in the song plays ' + called + PLACE_KEYS);
    choose(li, pick, isChosen);
  }

  // Rolls a list to its chosen row, when another has been chosen. (Not each time: one may have rolled away.)
  const revealed = new Map();
  function reveal(list, id) {
    if (revealed.get(list) === id) return;
    revealed.set(list, id);
    const li = list.querySelector('.chosen');
    if (li) li.scrollIntoView({ block: 'nearest' });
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
    if (changeSong('Add to song', (s) => WaveSong.setOrder(s, [...s.order, at().pattern]), { place: last })) setStatus('Added ' + nameAt(last) + ' as place ' + (last + 1));
  });
  $('btn-order-earlier').addEventListener('click', () => movePlace(at().place, at().place - 1));
  $('btn-order-later').addEventListener('click', () => movePlace(at().place, at().place + 1));
  $('btn-order-remove').addEventListener('click', () => removePlace(at().place));

  Object.assign(App, { showLists, ICONS });
})();

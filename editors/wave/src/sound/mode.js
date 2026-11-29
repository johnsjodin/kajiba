// Sound: the chosen track's instrument, with the kit's drums to the left, and the keys to play it with below. What
// it all shows, and when.
/* global WaveApp, WaveSong, WaveParts, WaveTyping, WaveLanes, WaveNotes */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, WAYS, state, setStatus, showItems, write, titled, cutName, make, choose, arrows, reveal, sortable, colour, dpr, drawKeys, song, at, track, isKit, visit, changeSong, pad, chosen,
    endTurn, showCards, soundById, noteOn, noteOff, heldKeys, silence, ICONS, nameField } = App;

  const MOUSE = 1001; // the id of the note the mouse plays here (the grid's is 1000)

  // ---------- the kit's drums ----------

  const list = $('pad-list');
  arrows(list);

  const padsOf = () => WaveSong.padsOf(track());
  function movePad(from, to) {
    const { track: id } = chosen(), pads = padsOf();
    if (from === to || to < 0 || to >= pads.length) return;
    // The same drum is chosen, at its new place.
    const { id: kept } = pad(), moved = pads[from];
    if (changeSong('Move drum', (s) => WaveSong.movePad(s, id, moved.id, to), { chosen: [] })) {
      visit({ key: padsOf().findIndex((one) => one.id === kept) });
      setStatus('Moved ' + moved.name + ' to place ' + (to + 1));
    }
  }
  sortable(list, movePad, false);

  const placeOf = (id) => padsOf().findIndex((one) => one.id === id);
  function padRow(id) {
    const li = make('li', '', { draggable: true }), pick = make('button', 'pick', { type: 'button' });
    pick.append(make('span', 'ic'), make('span', 'name'), make('small', ''), make('kbd', ''));
    li.append(pick);
    pick.addEventListener('click', () => visit({ key: placeOf(id) }));
    pick.addEventListener('keydown', (ev) => {
      const way = ev.shiftKey && !ev.ctrlKey && !ev.altKey ? WAYS[ev.key] : 0;
      if (!way) return;
      ev.preventDefault();
      ev.stopPropagation();
      movePad(placeOf(id), placeOf(id) + way);
      App.showNow();
      pick.focus();
    });
    return li;
  }

  function showPad(li, one, place) {
    const [pick] = li.children, [icon, name, from, key] = pick.children, recorded = one.source === 'sound';
    const sound = recorded ? soundById(one.clip.sound) : null, what = !recorded ? 'Synth' : sound && sound.doc ? sound.name : 'No sound';
    icon.className = 'ic ic-' + (recorded ? 'waveform' : 'wave-sine');
    cutName(name, one.name);
    write(from, what);
    write(key, state.piano ? WaveTyping.labelOfPad(place, state.firstPad) : '');
    li.classList.toggle('silent', what === 'No sound');
    li.classList.toggle('moved', one.moved);
    titled(pick, one.name + ': ' + what + (one.moved ? '. An edit moved its lines: look at them' : '') + '. Drag it, or press Shift+Up or Shift+Down, to move it');
    choose(li, pick, place === at().key);
  }

  const onKit = (label, fn, said) => {
    const { track: id, pad: one } = chosen();
    let made = null;
    if (!changeSong(label, (s) => (made = fn(s, id, one)).song, { chosen: [] })) return;
    if (made.id) visit({ key: placeOf(made.id) });
    setStatus(said());
  };
  $('btn-pad-add').addEventListener('click', () => onKit('Add drum', (s, id, one) => WaveSong.addPad(s, id, one), () => 'Added ' + pad().name));
  $('btn-pad-copy').addEventListener('click', () => onKit('Copy drum', (s, id, one) => WaveSong.addPad(s, id, one, true), () => 'Made ' + pad().name));
  $('btn-pad-delete').addEventListener('click', () => {
    const { name } = pad();
    onKit('Delete drum', (s, id, one) => ({ song: WaveSong.removePad(s, id, one) }), () => 'Deleted ' + name + ', and its hits in every pattern. Undo brings it back (Ctrl+Z)');
  });
  nameField('pad-name', 'Drum name', () => (isKit() ? pad().name : ''), (s, name, where) => (where.pad ? WaveSong.changePad(s, where.track, where.pad, () => ({ name })) : s));

  // ---------- playing it ----------

  const keys = $('sound-keys'), k = keys.getContext('2d'), tiles = $('sound-tiles');
  const OCTAVES = 4;

  let heard = null;
  function hear(key) {
    if (key === heard) return;
    heard = key;
    if (key === null) noteOff(MOUSE);
    else noteOn(MOUSE, key, WaveNotes.USUAL);
  }

  // Four octaves, from the one below the keys one plays with.
  function keyLane() {
    const low = Math.max(0, Math.min(84, state.octave * 12)), high = Math.min(127, low + OCTAVES * 12 - 1);
    return { x: 0, wide: true, low, high, track: track(), keys: WaveLanes.keys(low, high, keys.clientWidth) };
  }

  function drawPiano() {
    const width = keys.clientWidth, height = keys.clientHeight, scale = dpr();
    if (!width) return;
    if (keys.width !== Math.round(width * scale) || keys.height !== Math.round(height * scale)) {
      keys.width = Math.round(width * scale);
      keys.height = Math.round(height * scale);
    }
    k.setTransform(scale, 0, 0, scale, 0, 0);
    k.fillStyle = colour('bg');
    k.fillRect(0, 0, width, height);
    drawKeys(k, keyLane(), new Set(heldKeys()), height, height * 0.6);
  }

  keys.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || state.busy) return;
    keys.setPointerCapture(ev.pointerId);
    const lane = keyLane(), there = ev.offsetY < keys.clientHeight * 0.6 ? lane.keys : lane.keys.filter((key) => !key.black);
    hear(WaveLanes.keyAt(there, ev.offsetX));
  });
  keys.addEventListener('pointermove', (ev) => {
    if (heard === null || isKit()) return;
    const lane = keyLane(), there = ev.offsetY < keys.clientHeight * 0.6 ? lane.keys : lane.keys.filter((key) => !key.black);
    hear(WaveLanes.keyAt(there, ev.offsetX));
  });
  for (const el of [keys, tiles]) for (const what of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(what, () => hear(null));

  // The drums the keys play, as many as there are keys for.
  function tile(id) {
    const el = make('button', 'tile', { type: 'button' });
    el.append(make('b', ''), make('span', ''));
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || state.busy) return;
      visit({ key: placeOf(id) });
      hear(null);
      hear(placeOf(id));
    });
    el.addEventListener('click', (ev) => {
      if (ev.detail > 0) return; // that was the mouse
      visit({ key: placeOf(id) });
      App.tapKey(placeOf(id));
    });
    return el;
  }

  function showTiles() {
    const lit = new Set(heldKeys()), all = padsOf().map((one, place) => ({ ...one, place })).filter(({ place }) => WaveTyping.labelOfPad(place, state.firstPad));
    tiles.style.gridTemplateColumns = `repeat(${all.length > 12 ? Math.ceil(all.length / 2) : Math.max(8, all.length)}, minmax(0, 1fr))`;
    tiles.classList.toggle('dense', all.length > 12);
    showItems(tiles, all, tile, (el, { name, place }) => {
      const key = WaveTyping.labelOfPad(place, state.firstPad);
      write(el.children[0], state.piano ? key : '');
      cutName(el.children[1], name);
      titled(el, name + (state.piano ? ', key ' + key : '') + ': click to hear it, and to change it');
      el.classList.toggle('chosen', place === at().key);
      el.classList.toggle('lit', lit.has(place));
      el.tabIndex = place === at().key ? 0 : -1;
    });
  }

  function showPlaying() {
    const kit = isKit();
    keys.hidden = kit;
    tiles.hidden = !kit;
    const many = padsOf().length > 29 ? '. Page Up and Page Down go on to the others' : '';
    write($('sound-keys-text'), !state.piano ? 'Play with the keyboard is off. Use the mouse here.'
      : kit ? 'The kit\'s drums, in order, on the same keys as the piano' + many : `Z to M play octave ${state.octave}, and Q to P the next one. Page Up and Page Down change octave`);
    if (kit) showTiles();
    else drawPiano();
  }
  new ResizeObserver(() => { if (state.mode === 'sound') drawPiano(); }).observe(keys);

  // ---------- the track ----------

  const tracks = $('sound-track');
  let listed = '';
  tracks.addEventListener('change', () => visit({ track: Number(tracks.value) }));
  for (const [id, way] of [['btn-previous-track', 'previousTrack'], ['btn-next-track', 'nextTrack']]) $(id).addEventListener('click', () => App.SOUND_DOES[way]());
  $('btn-sound-solo').addEventListener('click', () => {
    const { id } = track();
    changeSong('Solo', (s) => WaveSong.changeTrack(s, id, (one) => ({ mix: { ...one.mix, solo: !one.mix.solo } })));
  });

  function showTrack() {
    const now = JSON.stringify(song().tracks.map((one) => [one.id, one.name, one.kind])), { kind, colour: number, mix } = track();
    if (now !== listed) {
      listed = now;
      tracks.replaceChildren(...song().tracks.map((one) => new Option(one.name + ' (' + WaveSong.KINDS[one.kind] + ')', String(one.id))));
    }
    tracks.value = String(at().track);
    $('sound-track-icon').className = 'ic ' + ICONS[kind];
    $('btn-sound-solo').setAttribute('aria-pressed', String(!!mix.solo));
    for (const id of ['instrument', 'sound-tools']) $(id).style.setProperty('--track', `var(--track-${number})`);
    const silent = WaveParts.missing(track(), state.work.sounds);
    write($('sound-silent'), silent);
    titled($('sound-silent'), silent);
  }

  // ---------- showing it all ----------

  function showInstrument() {
    const { kind } = track(), kit = isKit();
    $('pads').hidden = !kit;
    showTrack();
    showCards(kind);
    if (kit) {
      showItems(list, padsOf(), padRow, showPad);
      reveal(list, pad().id);
      $('btn-pad-delete').disabled = padsOf().length < 2 || state.busy;
      for (const id of ['btn-pad-add', 'btn-pad-copy']) $(id).disabled = state.busy;
    }
    App.showFields();
    showPlaying();
  }

  // Takes back what is being turned, or else silences everything.
  function escapeSound() {
    if (!endTurn(false)) silence();
  }

  Object.assign(App, { showInstrument, escapeSound });
})();

// Sound: the chosen track's instrument, with the kit's drums to the left, and the keys to play it with below. What
// it all shows, and when.
/* global WaveApp, WaveSong, WaveParts, WaveTyping, WaveLanes, WaveNotes, WaveScale */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, WAYS, state, setStatus, showItems, write, titled, cutName, make, choose, arrows, reveal, sortable, colour, dpr, drawKeys, litKeys, song, at, track, isKit, visit, changeSong, pad, chosen,
    endTurn, showCards, soundById, noteOn, noteOff, dropSlide, silence, iconOf, nameField } = App;

  const MOUSE = 1001; // the id of the note the mouse plays here (the grid's is 1000)

  // ---------- the kit's drums ----------

  const list = $('pad-list');
  arrows(list);

  const padsOf = () => WaveSong.padsOf(track());
  function movePad(from, to) {
    const { track: id } = chosen(), pads = padsOf();
    if (App.isChopping() || from === to || to < 0 || to >= pads.length) return;
    // The same drum is chosen, at its new place, with the same layer (code review 2026-12-07-5, note 2).
    const { id: kept } = pad(), { layer } = at(), moved = pads[from];
    if (changeSong('Move drum', (s) => WaveSong.movePad(s, id, moved.id, to), { chosen: [] })) {
      visit({ key: padsOf().findIndex((one) => one.id === kept), layer });
      setStatus('Moved ' + moved.name + ' to place ' + (to + 1));
    }
  }
  sortable(list, movePad, false);

  const placeOf = (id) => padsOf().findIndex((one) => one.id === id);
  function padRow(id) {
    const li = make('li', '', { draggable: true }), pick = make('button', 'pick', { type: 'button' });
    pick.append(make('span', 'ic'), make('span', 'name'), make('small', ''), make('kbd', ''));
    li.append(pick);
    pick.addEventListener('click', () => {
      App.closeChop(); // to show the drum
      visit({ key: placeOf(id) });
    });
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

  // A drum with layers shows the sound that a usual hit plays, and that an edit moved the lines in any of them.
  function showPad(li, one, place) {
    const [pick] = li.children, [icon, name, from, key] = pick.children, recorded = one.source === 'sound', layers = WaveSong.padLayersOf(one);
    const marked = layers.map((layer) => WaveParts.movedTakes(layer, layer.clip));
    const { clip } = layers[WaveParts.layerFor(track(), WaveNotes.USUAL, one.id)], edited = layers.map((_, i) => i).filter((i) => marked[i].length), moved = edited.length > 0;
    // Which layer, when it has more than one (UX review 2026-12-07-4, L2), or which takes (UX review 2026-12-08, L2).
    const where = !moved ? '' : layers.length > 1 ? 'the lines in ' + WaveParts.layersCalled(layers, edited, 'its') : WaveParts.movedWords(layers[0].clip, marked[0]);
    const sound = recorded ? soundById(clip.sound) : null, what = !recorded ? 'Synth' : sound && sound.doc ? sound.name : 'No sound';
    icon.className = 'ic ic-' + (recorded ? 'waveform' : 'wave-sine');
    cutName(name, one.name);
    cutName(from, what);
    write(key, state.piano && !App.isChopping() ? WaveTyping.labelOfPad(place, at().firstPad) : ''); // in Chop the letters play its slices
    li.classList.toggle('silent', what === 'No sound');
    li.classList.toggle('moved', moved);
    const more = recorded && layers.length > 1 ? ', and ' + (layers.length - 1 === 1 ? 'one more layer' : layers.length - 1 + ' more layers') + ' by strength' : '';
    // How many takes a usual hit plays from, as the sampler's button says it (UX review 2026-12-08, L4).
    const takes = recorded ? WaveParts.soundsIn(clip).length : 1, many = takes > 1 ? ' (' + takes + ' takes)' : '';
    titled(pick, one.name + ': ' + what + many + more + (moved ? '. An edit moved ' + where + ': look at them' : '') + '. Drag it, or press Shift+Up or Shift+Down, to move it');
    choose(li, pick, place === at().key);
  }

  const onKit = (label, fn, said) => {
    const { track: id, pad: one } = chosen();
    let made = null;
    if (!changeSong(label, (s) => (made = fn(s, id, one)).song, { chosen: [] })) return;
    if (made.id) visit({ key: placeOf(made.id) });
    setStatus(said());
  };
  for (const [id, by] of [['btn-pad-up', -1], ['btn-pad-down', 1]]) $(id).addEventListener('click', () => movePad(at().key, at().key + by));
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
  const KEYS = WaveTyping.KEYS; // as many drums as one can play at a time

  let heard = null;
  function hear(key) {
    if (key === heard) return;
    heard = key;
    if (key === null) noteOff(MOUSE);
    else noteOn(MOUSE, key, App.handStrength(key));
  }

  // The keys (or drums) that are held, or that the song plays.
  const lit = () => litKeys({ wide: true, id: at().track });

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
    k.setTransform(1, 0, 0, 1, 0, 0); // all of it, also a part of a pixel past the last whole one (Compose's drawGrid)
    k.fillStyle = colour('bg');
    k.fillRect(0, 0, keys.width, keys.height);
    k.setTransform(scale, 0, 0, scale, 0, 0);
    const lane = keyLane();
    drawKeys(k, lane, lit(), height, height * 0.6);
    drawZone(lane);
  }

  // The keys that play a sampler's chosen sound: a line above them, with a mark at its root.
  function drawZone(lane) {
    const zone = WaveParts.zonesIn(track(), at().layer)[at().zone], mine = zone ? lane.keys.filter(({ key }) => key >= zone.low && key <= zone.high) : [];
    if (!mine.length) return;
    const from = Math.min(...mine.map((key) => key.x)), to = Math.max(...mine.map((key) => key.x + key.width)), root = mine.find(({ key }) => key === zone.root);
    for (const [name, edge] of [['bg', 1], ['track-' + track().colour, 0]]) { // a dark edge, to be seen on the white keys
      k.fillStyle = colour(name);
      k.fillRect(from, 0, to - from, 5 + edge);
      if (root) k.fillRect(root.x + root.width / 2 - 4 - edge, 0, 8 + 2 * edge, 12 + edge);
    }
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

  // The drums the keys play, as many as there are keys for: in one row, or in two, which are as wide until
  // there are too many for them.
  const ONE_ROW = 10;
  arrows(tiles, '.tile');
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
      App.showNow();
      App.tapKey(placeOf(id));
    });
    return el;
  }

  function showTiles() {
    const now = lit(), all = padsOf().map((one, place) => ({ ...one, place })).filter(({ place }) => WaveTyping.labelOfPad(place, at().firstPad));
    tiles.classList.toggle('dense', padsOf().length > ONE_ROW);
    tiles.classList.toggle('many', padsOf().length > 2 * ONE_ROW);
    const isShown = all.some(({ place }) => place === at().key);
    showItems(tiles, all, tile, (el, { name, place }, i) => {
      const key = WaveTyping.labelOfPad(place, at().firstPad);
      write(el.children[0], state.piano ? key : '');
      cutName(el.children[1], name);
      titled(el, name + (state.piano ? ', key ' + key : '') + ': click to hear it, and to change it');
      choose(el, el, place === at().key);
      if (!isShown && i === 0) el.tabIndex = 0;
      el.classList.toggle('lit', now.has(place));
    });
  }

  for (const [id, way] of [['btn-keys-lower', 'octaveDown'], ['btn-keys-higher', 'octaveUp']]) $(id).addEventListener('click', () => App.SOUND_DOES[way]());

  // While the song plays, only what sounds changes, and then this is all that is shown again, for each picture. What
  // is there now is kept by showPlaying, which everything that shows it goes through.
  let shown = '';
  function seen() {
    const { key, firstPad, zone } = at();
    return JSON.stringify([track().id, state.octave, state.piano, firstPad, key, zone, App.isChopping(), ...lit()]);
  }
  function showPlayed() {
    if (seen() !== shown) showPlaying();
  }

  function showPlaying() {
    shown = seen();
    const kit = isKit(), chopping = App.isChopping();
    keys.hidden = kit;
    tiles.hidden = !kit || chopping;
    $('chop-tiles').hidden = !chopping;
    const many = (chopping ? App.chopCount() : padsOf().length) > KEYS ? '. Page Up and Page Down go on to the others' : '', sampler = track().kind === 'sampler';
    titled($('btn-keys-lower'), kit ? 'The ' + (chopping ? 'slices' : 'drums') + ' before these (PageDown)' : 'One octave lower (PageDown)');
    titled($('btn-keys-higher'), kit ? 'The ' + (chopping ? 'slices' : 'drums') + ' after these (PageUp)' : 'One octave higher (PageUp)');
    for (const id of ['btn-keys-lower', 'btn-keys-higher']) $(id).disabled = state.busy || (kit && !many);
    titled(keys, 'Click a key to hear it, and drag over the others' + (sampler ? '. The line above the keys shows which of them play the chosen sound, and the mark on it is the root' : '') + (kit ? '' : WaveScale.toned(song())));
    write($('sound-keys-text'), !state.piano ? 'Play with the keyboard is off. Use the mouse here.'
      : kit ? (chopping ? 'The slices' : 'The kit\'s drums') + ', in order, on the same keys as the piano' + many : `Z to M play octave ${state.octave}, and Q to P the next one. Page Up and Page Down change octave`);
    if (kit && !chopping) showTiles();
    else if (!kit) drawPiano();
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
    const now = JSON.stringify(song().tracks.map((one) => [one.id, one.name, one.kind])), { name, colour: number, mix } = track();
    if (now !== listed) {
      listed = now;
      tracks.replaceChildren(...song().tracks.map((one) => new Option(WaveSong.nameWithKind(one), String(one.id))));
    }
    tracks.value = String(at().track);
    $('sound-track-icon').className = iconOf(track());
    $('btn-sound-solo').setAttribute('aria-pressed', String(!!mix.solo));
    titled(tracks, name + '. The track whose sound is shown. It is the one you play');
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
    App.showPresets();
    if (!App.showChop()) showCards(kind);
    if (kit) {
      showItems(list, padsOf(), padRow, showPad);
      reveal(list, pad().id);
      const isOff = state.busy || App.isChopping(); // in Chop the drums are not what one works on
      $('btn-pad-delete').disabled = padsOf().length < 2 || isOff;
      for (const id of ['btn-pad-add', 'btn-pad-copy', 'pad-name']) $(id).disabled = isOff;
      $('btn-pad-up').disabled = at().key === 0 || isOff;
      $('btn-pad-down').disabled = at().key === padsOf().length - 1 || isOff;
    }
    App.showFields();
    showPlaying();
  }

  // Takes back what is being turned, or else silences everything.
  function escapeSound() {
    if (!endTurn(false) && !dropSlide() && !App.dropCut() && !App.closeChop()) silence();
  }

  Object.assign(App, { showInstrument, showPlayed, escapeSound });
})();

// Compose's lanes: which there are and how wide, their heads, and when all of Compose is shown again.
/* global WaveApp, WaveLanes, WaveCompose, WaveSong, WaveParts, WaveKnobs */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, showItems, write, titled, cutName, make, iconOf, song, at, visit, changeSong, tryChange, keepChange, onSlide } = App;

  const area = $('lanes'), heads = $('heads');
  const PLACES = 1000; // of a slider
  const WIDEST = 90, WIDEST_NARROW = 56; // of a drum's column, in the wide lane and in the others (px)
  const TINY = 110; // a lane narrower than this has no room for a slider (px)

  // Each lane: { id, x, width, wide, kit, low, high, keys, places (key to which of them), track }. In a drum kit
  // (`kit`) the keys are its pads, which the others only show those of that are played. The same ones until something they are made
  // from changes. While a note is dragged they are held still, or the keys would move under the pointer.
  let made = null, held = null;
  function lanes() {
    if (held) return held;
    const s = song(), { track, low, automating } = at(), room = area.clientWidth;
    if (made && made.tracks === s.tracks && made.patterns === s.patterns && made.track === track && made.low === low && made.automating === automating && made.room === room) return made.lanes;
    const all = WaveLanes.layout(s.tracks, track, room, automating).map((lane) => {
      const its = WaveSong.trackOf(s, lane.id), kit = its.kind === 'drums', edge = lane.wide ? WaveLanes.EDGE : 0;
      const finish = (from, to, keys) => ({ ...lane, kit, low: from, high: to, keys, places: new Map(keys.map((key) => [key.key, key])), track: its });
      if (kit) {
        const all = WaveSong.padsOf(its).map((_, i) => i);
        return finish(0, all.length - 1, WaveLanes.columns(lane.wide ? all : WaveCompose.usedPads(s, lane.id), lane.width - 2 * edge, edge, lane.wide ? WIDEST : WIDEST_NARROW));
      }
      const reach = WaveCompose.reachOf(s, lane.id);
      const [from, to] = lane.wide ? WaveLanes.wideKeys(reach, Object.hasOwn(low, lane.id) ? low[lane.id] : null) : WaveLanes.narrowKeys(reach, lane.width);
      return finish(from, to, WaveLanes.keys(from, to, lane.width - 2 * edge, edge));
    });
    made = { tracks: s.tracks, patterns: s.patterns, track, low, automating, room, lanes: all };
    return all;
  }

  const holdLanes = () => { held = lanes(); };
  function letLanesGo() {
    if (!held) return;
    // The wide lane goes on showing the octaves it did, as far as it can.
    const wide = held.find((lane) => lane.wide);
    held = null;
    if (!wide.kit) visit({ low: { ...at().low, [wide.id]: wide.low } });
  }

  const wideLane = () => lanes().find((lane) => lane.wide);

  // Shows other octaves in the wide lane. A kit has none.
  function setLow(low) {
    const { id, kit } = wideLane();
    if (!kit) visit({ low: { ...at().low, [id]: Math.max(0, Math.min(96, low)) } });
  }

  // ---------- heads ----------

  const trackOf = (id) => WaveSong.trackOf(song(), id);

  // A thin slider for a value of a track. Its name, and the value as text, are beside it in the wide lane.
  function slider(id, className) {
    const label = make('label', className), name = make('span', 'said'), box = make('input', 'thin', { type: 'range', min: 0, max: PLACES, step: 1 });
    const text = make('span', 'said');
    label.append(name, box, text);
    const knob = { name, box, text, show: null };
    onSlide(box, () => {
      const { knob: which, path, label: called } = knob.now;
      const value = WaveKnobs.valueAt(which, Number(box.value) / PLACES);
      tryChange(called + ' of ' + id, (s) => WaveSong.changeTrack(s, id, (t) => WaveKnobs.set(t, path, value)));
    });
    // The steps of a slider are too small to use from the keyboard. All the repeats of a key are one undo step.
    box.addEventListener('keydown', (ev) => {
      const way = { ArrowUp: 1, ArrowRight: 1, PageUp: 1, ArrowDown: -1, ArrowLeft: -1, PageDown: -1 }[ev.key];
      if (!way || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
      ev.preventDefault();
      const { knob: which, path, label: called } = knob.now;
      const value = WaveKnobs.stepped(which, WaveKnobs.get(trackOf(id), path), way, ev.key.startsWith('Page'));
      tryChange(called + ' of ' + id, (s) => WaveSong.changeTrack(s, id, (t) => WaveKnobs.set(t, path, value)));
    });
    box.addEventListener('keyup', keepChange);
    label.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (!state.busy) App.automate(id, knob.now.path.join('.'));
    });
    knob.show = (track, now) => {
      const value = WaveKnobs.get(track, now.path), said = WaveKnobs.textOf(now.knob, value);
      knob.now = now;
      box.value = String(Math.round(WaveKnobs.placeOf(now.knob, value) * PLACES));
      name.textContent = now.label;
      text.textContent = said;
      box.setAttribute('aria-label', now.label + ' of ' + track.name);
      box.setAttribute('aria-valuetext', said);
      const curved = App.curvedIn(track.id, now.path.join('.'));
      label.classList.toggle('curved', !!curved);
      label.title = now.label + ' of ' + track.name + ': ' + said + (curved && '. ' + curved) + '. Right click: draw a curve for it';
    };
    return { label, knob };
  }

  const VOLUME = { knob: 'volume', path: ['mix', 'volume'], label: 'Volume' };
  const parts = new WeakMap();

  function head(id) {
    const el = make('div', 'lane-head');
    const top = make('div', 'top'), quick = make('div', 'quick');
    const icon = make('span', 'ic'), name = make('span', 'name'), keys = make('span', 'keys');
    const mute = make('button', 'ic-only', { type: 'button' }), solo = make('button', '', { type: 'button', textContent: 'S' });
    const volume = slider(id, 'volume'), main = slider(id, 'main');
    const octave = (way, title) => {
      const button = make('button', 'octave ic-only ' + (way < 0 ? 'ic-caret-left' : 'ic-caret-right'), { type: 'button', title, textContent: title });
      button.addEventListener('click', () => setLow(wideLane().low + way * 12));
      return button;
    };
    const sample = make('button', 'sample ic-only ic-waveform', { type: 'button', textContent: 'Make sample' });
    sample.addEventListener('click', () => App.makeSample());
    const curves = make('button', 'automate ic-only ic-chart-line', { type: 'button', textContent: 'Automation' });
    curves.addEventListener('click', () => visit({ automating: !at().automating }));
    top.append(icon, name, octave(-1, 'Show lower keys'), keys, octave(1, 'Show higher keys'), make('span', 'spacer'), sample, curves, mute, solo);
    quick.append(volume.label, main.label);
    el.append(top, quick);
    const flip = (label, what) => changeSong(label, (s) => WaveSong.changeTrack(s, id, (t) => ({ mix: { ...t.mix, [what]: !t.mix[what] } })));
    mute.addEventListener('click', () => flip('Mute', 'mute'));
    solo.addEventListener('click', () => flip('Solo', 'solo'));
    el.addEventListener('click', (ev) => { if (!ev.target.closest('button, label')) visit({ track: id }); });
    el.addEventListener('dblclick', (ev) => { if (!ev.target.closest('button, label')) App.setMode('sound'); });
    parts.set(el, { top, quick, icon, name, keys, sample, curves, mute, solo, volume: volume.knob, main: main.knob });
    return el;
  }

  function showHead(el, lane) {
    const { top, quick, icon, name, keys, sample, curves, mute, solo, volume, main } = parts.get(el), track = trackOf(lane.id);
    const { mix } = track;
    el.classList.toggle('wide', lane.wide);
    el.classList.toggle('tiny', lane.width < TINY);
    el.style.left = lane.x + 'px';
    el.style.width = lane.width + 'px';
    el.style.setProperty('--track', `var(--track-${track.colour})`);
    el.title = (lane.wide ? '' : track.name + ': click to make its lane the wide one. ') + 'Double-click to shape its sound (F4)';
    icon.className = iconOf(track);
    cutName(name, track.name);
    titled(name, track.name);
    // The other lanes' are not on Tab's way to the grid: Ctrl+Tab chooses another track.
    for (const part of el.querySelectorAll('button, input')) part.tabIndex = lane.wide ? 0 : -1;
    write(keys, lane.kit ? lane.keys.length + (lane.keys.length === 1 ? ' drum' : ' drums') : WaveLanes.nameOf(lane.low) + ' to ' + WaveLanes.nameOf(lane.high));
    el.classList.toggle('kit', lane.kit);
    sample.disabled = state.busy;
    titled(sample, 'Make sample: ' + (at().chosen.length ? 'the chosen ' + App.counted(at().chosen.length) + (at().chosen.length === 1 ? ' becomes' : ' become') : 'all of the track\'s notes in the pattern become') + ' one sound and one note, on a track of its own. Unpack brings them back (Ctrl+M)');
    curves.setAttribute('aria-pressed', String(at().automating));
    titled(curves, at().automating ? 'Close the automation lane' : 'Automation: draw a curve that changes a setting while the pattern plays');
    const silent = WaveParts.missing(track, state.work.sounds);
    el.classList.toggle('silent', !!silent);
    titled(icon, silent);
    // In a narrow lane the name has its row to itself.
    const row = lane.wide ? top : quick;
    if (mute.parentNode !== row) {
      if (lane.wide) row.append(mute, solo);
      else row.prepend(mute, solo);
    }
    mute.classList.toggle('ic-speaker-high', !mix.mute);
    mute.classList.toggle('ic-speaker-slash', mix.mute);
    mute.textContent = 'Mute ' + track.name;
    mute.title = mix.mute ? 'Muted. Press to hear ' + track.name : 'Mute ' + track.name;
    mute.setAttribute('aria-pressed', String(mix.mute));
    solo.title = mix.solo ? 'Only the tracks with solo are heard. Press to end it for ' + track.name : 'Solo: hear only ' + track.name;
    solo.setAttribute('aria-label', 'Solo ' + track.name);
    solo.setAttribute('aria-pressed', String(!!mix.solo));
    volume.show(track, VOLUME);
    const { knob, path, name: called } = WaveKnobs.MAIN[track.kind];
    main.show(track, { knob, path, label: called });
  }

  // ---------- showing it all ----------

  // Rolls the lanes sideways to the chosen one, when another has been chosen.
  let revealed = null;
  function reveal() {
    const { id, x, width: own, curve } = wideLane(), width = curve ? curve.x + curve.width - x : own, what = id + ' ' + !!curve;
    if (what === revealed) return;
    revealed = what;
    if (x < area.scrollLeft) area.scrollLeft = x;
    else if (x + width > area.scrollLeft + area.clientWidth) area.scrollLeft = x + width - area.clientWidth;
  }

  // Everything that has been asked to be shown is shown once, with the next picture. Sound and Mix have their own parts
  // of it (sound/mode.js and mix/strips.js).
  let asked = false, all = false;
  function ask() {
    if (asked || state.mode === 'edit') return;
    asked = true;
    requestAnimationFrame(showNow);
  }

  function showNow() {
    asked = false;
    if (state.mode === 'edit') return;
    if (state.mode === 'sound') {
      if (all) App.showInstrument();
      else App.showPlayed();
      all = false;
      return;
    }
    if (state.mode === 'mix') {
      if (all) App.showMix();
      App.showPlace();
      all = false;
      return;
    }
    if (all) {
      all = false;
      // From now on the wide lane shows these octaves, or they would change with its notes.
      const wide = wideLane();
      if (!wide.kit && !Object.hasOwn(at().low, wide.id)) setLow(wide.low);
      App.showLists();
      heads.style.width = WaveLanes.widthOf(lanes()) + 'px';
      showItems(heads, lanes(), head, showHead);
      reveal();
      App.sizeCanvases();
      App.showCurve();
      App.showNotes();
      App.showFields();
      App.showMerge();
    }
    App.showPlace();
    App.drawGrid();
    App.drawCurve();
  }

  function showCompose() { all = true; ask(); }
  function drawCompose() { ask(); }
  new ResizeObserver(showCompose).observe(area);

  Object.assign(App, { lanes, wideLane, holdLanes, letLanesGo, setLow, showNow, showCompose, drawCompose });
})();

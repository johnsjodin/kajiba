// Chop, in Sound: a sound with a beat is cut into slices that become drums of the kit. Its wave has a line where each slice
// starts and one where the last ends. Below it the slices are played, on the same keys as the kit's drums. The
// rules are in chop.js. None of it is in the song before the drums are made.
/* global WaveApp, WaveChop, WaveCurves, WaveSong, WaveTyping, Clock */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, showItems, write, titled, make, choose, arrows, press, attr, song, at, track, pattern, isKit, visit, changeSong, chosen, numberBox, getCtx, listenGain, bufferOf, soundById, openSound } = App;

  const START = { sound: 0, doc: null, cuts: [0], end: 1, bars: 1, how: 'hits', sense: 55, count: 8, chosen: 0, first: 0 };
  // What is chopped: { track (the kit's id, or null when nothing is), sound (its id), doc, cuts and end (chop.js), bars, how
  // ('hits' or 'parts'), sense (%) and count (how many parts), chosen (the slice) and first (the one the first key plays) }.
  let now = { track: null, ...START };
  const isChopping = () => state.mode === 'sound' && now.track !== null && now.track === at().track && isKit();
  const part = () => ({ cuts: now.cuts, end: now.end });
  const rate = () => (now.doc ? now.doc.sr : 44100);

  const area = $('chop'), wave = $('chop-plot'), svg = $('chop-svg'), shape = $('chop-shape'), tiles = $('chop-tiles');

  function change(values) {
    now = { ...now, ...values };
    now.chosen = Math.max(0, Math.min(now.cuts.length - 1, now.chosen));
    // The chosen one can be played with the keys.
    now.first = WaveTyping.firstFor(now.chosen, now.first < now.cuts.length ? now.first : 0, now.cuts.length);
    App.showCompose();
  }

  let buffer = { doc: null, made: null }; // what plays it, made once
  let kept = null; // which one it was when it was closed, as long as something else has it: a WeakRef to its doc

  // ---------- which sound, and where it is cut ----------

  function useSound(sound) {
    quiet();
    if (!sound || !sound.doc) {
      change({ ...START, how: now.how, sense: now.sense, count: now.count });
      return;
    }
    const { doc } = sound, end = doc.chs[0].length, cuts = WaveChop.atHits(doc, 0);
    change({ sound: sound.id, doc, end, cuts: cuts.slice(0, 1), chosen: 0, first: 0, bars: WaveChop.barsOf({ cuts, end }, song().beatsPerBar, doc.sr) });
    cut();
  }

  // Cuts it anew, from the first line to the last.
  function cut(values = {}) {
    now = { ...now, ...values };
    if (!now.doc) {
      change({});
      return;
    }
    const { doc, end, cuts: [from] } = now;
    now.count = Math.min(now.count, WaveChop.mostParts(from, end, doc.sr));
    change({ cuts: now.how === 'parts' ? WaveChop.inParts(now.count, from, end) : WaveChop.atHits(doc, now.sense / 100, end, from) });
  }

  const ADD = 'open';
  const list = $('chop-sound');
  list.addEventListener('change', async () => {
    const sound = list.value === ADD ? await openSound('Choose a sound to chop') : soundById(Number(list.value));
    if (sound) useSound(sound);
    else App.showCompose();
  });
  arrows($('chop-how'), 'button');
  for (const [id, how] of [['chop-hits', 'hits'], ['chop-parts', 'parts']]) $(id).addEventListener('click', () => cut({ how }));
  $('chop-sense').addEventListener('input', () => cut({ sense: Number($('chop-sense').value) }));
  numberBox('chop-count', 'Parts', () => String(now.count), (count) => cut({ count: Math.round(count) }));
  numberBox('chop-bars', 'Length (bars)', () => String(now.bars), (bars) => change({ bars }));
  $('btn-chop-edit').addEventListener('click', () => {
    const sound = soundById(now.sound);
    if (!sound) return;
    App.setMode('edit');
    App.showSound(sound);
  });

  // Opens it for the chosen kit, or closes it.
  function toggleChop() {
    if (isChopping()) {
      closeChop();
      return;
    }
    now.track = at().track;
    const pad = App.pad(), mine = pad.source === 'sound' ? soundById(pad.clip.sound) : null, { shown, sounds } = state.work;
    const before = soundById(now.sound);
    if (before && kept && kept.deref() === before.doc) now.doc = before.doc;
    if (!before || before.doc !== now.doc) useSound([mine, shown, ...sounds].find((one) => one && one.doc && sounds.includes(one)) || null);
    App.showCompose();
  }

  // Gives whether it was open.
  function closeChop() {
    const was = isChopping();
    leave();
    if (was) App.showCompose();
    return was;
  }
  function leave() {
    quiet();
    if (now.doc) kept = new WeakRef(now.doc);
    Object.assign(now, { track: null, doc: null });
    buffer = { doc: null, made: null };
  }
  $('btn-chop').addEventListener('click', toggleChop);
  // Other work is shown, with other sounds.
  function forgetChop() {
    quiet();
    now = { track: null, ...START };
    buffer = { doc: null, made: null };
  }

  // ---------- hearing the slices ----------

  const FADE = 0.003; // seconds, at each end
  let heard = null; // { source, gain }
  // Gives when it is silent.
  function quiet() {
    if (!heard) return getCtx().currentTime;
    const { source, gain } = heard, { currentTime } = getCtx(), silent = currentTime + FADE;
    heard = null;
    gain.gain.cancelAndHoldAtTime(currentTime);
    gain.gain.linearRampToValueAtTime(0, silent);
    source.stop(silent);
    return silent;
  }

  // Plays a slice by itself, through the listening volume. Each one stops the one before, as the drums will.
  function hear(place) {
    const from = quiet(), slice = WaveChop.slices(part())[place];
    if (!now.doc || !slice) return;
    if (buffer.doc !== now.doc) buffer = { doc: now.doc, made: bufferOf(now.doc.chs, now.doc.sr) };
    const ctx = getCtx(), source = ctx.createBufferSource(), gain = new GainNode(ctx, { gain: 0 }), length = (slice.end - slice.start) / rate();
    source.buffer = buffer.made;
    source.connect(gain).connect(listenGain());
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(1, from + FADE / 3);
    gain.gain.setValueAtTime(1, from + Math.max(FADE / 3, length - FADE));
    gain.gain.linearRampToValueAtTime(0, from + length);
    source.start(from, slice.start / rate(), length);
    heard = { source, gain };
    const mine = heard;
    source.onended = () => { if (heard === mine) heard = null; };
  }
  function play(place) {
    if (place < 0 || place >= now.cuts.length) return;
    change({ chosen: place });
    hear(place);
  }

  // What the piano's keys do here. Gives whether it was for this.
  function chopKey(step) {
    if (!isChopping()) return false;
    play(now.first + step);
    return true;
  }
  // The same for Page Up and Page Down, which go on to the slices that there are no keys for.
  function chopPage(way) {
    if (!isChopping()) return false;
    const next = WaveTyping.firstNext(now.first, way, now.cuts.length);
    setStatus(next === now.first ? 'The keys from Z already play the ' + (way > 0 ? 'last' : 'first') + ' slices' : 'Z now plays slice ' + (next + 1) + ', and the keys after it the slices after that');
    now.first = next;
    App.showCompose();
    return true;
  }

  // ---------- the lines ----------

  const placeAt = (clientX) => {
    const { left, width } = wave.getBoundingClientRect();
    return ((clientX - left) / width) * (now.doc ? now.doc.chs[0].length : 1);
  };
  const useCuts = ({ cuts, end }, at1 = now.chosen) => change({ cuts, end, chosen: at1 });

  function addCut(to) {
    const out = WaveChop.add(part(), to, now.doc);
    if (out) useCuts(out, out.at);
    else setStatus(now.cuts.length >= WaveChop.MOST_SLICES ? 'There can be ' + WaveChop.MOST_SLICES + ' slices.' : 'There is no room for another line there.');
  }
  function removeCut(place) {
    if (now.cuts.length < 2) setStatus('There is always one slice.');
    else useCuts(WaveChop.remove(part(), place), Math.max(0, place - 1));
  }
  // In two, where its strongest hit is, or else in its middle.
  function splitSlice() {
    if (!now.doc) return;
    const { start, end } = WaveChop.slices(part())[now.chosen];
    const inside = WaveChop.hits(now.doc).filter(({ at: there }) => WaveChop.add(part(), there, now.doc) && there > start && there < end);
    addCut(inside.length ? inside.reduce((best, one) => (one.strength > best.strength ? one : best)).at : (start + end) / 2);
  }
  $('btn-cut-add').addEventListener('click', splitSlice);
  $('btn-cut-remove').addEventListener('click', () => removeCut(now.chosen));

  // { which (a cut's place, or how many there are for the end), id (the pointer's), off (from the line), doc and count (of
  // cuts) } as it began: when there are others, it is over.
  let drag = null;
  const isDragged = (id) => drag && drag.id === id && drag.doc === now.doc && drag.count === now.cuts.length;
  function line(which) {
    const el = make('div', 'slice-line', { tabIndex: -1 });
    el.setAttribute('role', 'slider');
    el.addEventListener('pointerdown', (ev) => {
      if (state.busy || drag || !now.doc) return;
      if (ev.button === 2 && which() < now.cuts.length) removeCut(which());
      if (ev.button !== 0) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      drag = { which: which(), id: ev.pointerId, off: placeOf(which()) - placeAt(ev.clientX), doc: now.doc, count: now.cuts.length };
      if (which() < now.cuts.length) change({ chosen: which() });
    });
    el.addEventListener('pointermove', (ev) => { if (isDragged(ev.pointerId)) useCuts(WaveChop.move(part(), drag.which, placeAt(ev.clientX) + drag.off, now.doc)); });
    for (const what of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(what, () => { drag = null; });
    el.addEventListener('contextmenu', (ev) => ev.preventDefault());
    el.addEventListener('dblclick', (ev) => ev.stopPropagation());
    el.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey || !now.doc) return;
      const step = ev.shiftKey ? 1 : Math.max(1, Math.round(now.doc.chs[0].length / Math.max(1, wave.clientWidth)));
      const way = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -20 * step, PageUp: 20 * step }[ev.key];
      if (way) useCuts(WaveChop.move(part(), which(), placeOf(which()) + way, now.doc));
      else if (ev.key === 'Delete' && which() < now.cuts.length) removeCut(which());
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    return el;
  }
  const placeOf = (which) => (which < now.cuts.length ? now.cuts[which] : now.end);

  wave.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || state.busy || ev.target.closest('.slice-line')) return;
    play(WaveChop.sliceAt(part(), placeAt(ev.clientX)));
  });
  wave.addEventListener('dblclick', (ev) => { if (!state.busy && now.doc && !ev.target.closest('.slice-line')) addCut(placeAt(ev.clientX)); });

  // ---------- the drums ----------

  // The tempo it was played in, when it is as long as it says.
  const tempoNow = () => Math.round(WaveChop.tempoOf(part(), now.bars, song().beatsPerBar, rate()));

  // Makes the drums, and with `withBeat` writes the beat in the chosen pattern. Both are one undo step.
  function makeDrums(withBeat) {
    App.takeTyped();
    const { track: kit } = chosen(), where = at().pattern, sound = soundById(now.sound), had = pattern().bars;
    const tempo = now.doc ? tempoNow() : 0;
    if (!sound || !now.doc) {
      setStatus('Choose a sound first.', true);
      return;
    }
    let out = null;
    const done = changeSong(withBeat ? 'Write the beat' : 'Make drums', (s) => {
      out = withBeat ? WaveChop.writeBeat(s, kit, where, part(), now.bars, sound) : WaveChop.makePads(s, kit, part(), sound);
      return out.song;
    }, { chosen: [] });
    if (!done) return;
    closeChop();
    visit({ key: WaveSong.padsOf(track()).findIndex(({ id }) => id === out.ids[0]) });
    const { length } = out.ids, { name, bars } = pattern(), { tempo: mine } = song();
    setStatus('Made ' + length + (length === 1 ? ' drum' : ' drums')
      + (withBeat ? ' and wrote the beat in ' + name + (out.times > 1 ? ', ' + out.times + ' times' : '') + (bars > had ? ', which has ' + bars + ' bars now' : '') + '. '
        + (Math.abs(tempo - mine) < 1 ? '' : 'It was played at ' + tempo + ' BPM, and the song goes at ' + mine + '. ') + 'F3 shows it' : ' from ' + sound.name));
  }
  $('btn-make-drums').addEventListener('click', () => makeDrums(false));
  $('btn-write-beat').addEventListener('click', () => makeDrums(true));

  // ---------- showing it ----------

  function tile(id) {
    const el = make('button', 'tile', { type: 'button' });
    el.append(make('b', ''), make('span', ''));
    el.addEventListener('pointerdown', (ev) => { if (ev.button === 0 && !state.busy) play(id); });
    el.addEventListener('click', (ev) => { if (ev.detail === 0) play(id); });
    el.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey || (ev.key !== 'Insert' && ev.key !== 'Delete')) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Insert') splitSlice();
      else removeCut(id);
      App.showNow();
      const next = tiles.querySelector('.chosen');
      if (next) next.focus();
    });
    return el;
  }
  arrows(tiles, '.tile');

  let drawn = { doc: null, width: 0, height: 0 };
  function drawShape() {
    const { clientWidth: width, clientHeight: height } = wave;
    if (!width || (drawn.doc === now.doc && drawn.width === width && drawn.height === height)) return;
    drawn = { doc: now.doc, width, height };
    attr(svg, 'viewBox', `0 0 ${width} ${height}`);
    if (!now.doc) {
      attr(shape, 'd', '');
      return;
    }
    const middle = height / 2, tall = height / 2 - 24, outline = WaveCurves.outline(now.doc, width), top = Math.max(0.001, ...outline.flat().map(Math.abs));
    const edge = (pick) => outline.map((pair, x) => `${x} ${(middle - (pair[pick] / top) * tall).toFixed(1)}`);
    attr(shape, 'd', 'M' + [...edge(1), ...edge(0).reverse()].join('L') + 'Z');
  }
  new ResizeObserver(() => { if (isChopping()) App.showCompose(); }).observe(wave);

  let listed = '';
  function showSounds() {
    const { sounds } = state.work, names = JSON.stringify(sounds.map((one) => [one.id, one.name]));
    if (names !== listed) {
      listed = names;
      const none = new Option('Choose a sound', '');
      none.disabled = true;
      list.replaceChildren(none, ...sounds.map((one) => new Option(one.name, String(one.id))), new Option('Open a file...', ADD));
    }
    list.value = soundById(now.sound) ? String(now.sound) : '';
  }

  // Part of showInstrument(). Gives whether it is shown.
  function showChop() {
    const on = isChopping(), button = $('btn-chop');
    if (!on && now.track !== null && now.track !== at().track) leave(); // another track has been chosen
    button.hidden = !isKit();
    button.disabled = state.busy;
    attr(button, 'aria-pressed', String(on));
    area.hidden = !on;
    for (const id of ['path', 'movement']) $(id).hidden = on;
    if (!on) return false;
    // The sound has been edited, or is not there any more.
    const sound = soundById(now.sound);
    if (now.doc && (!sound || sound.doc !== now.doc)) useSound(sound);
    const { doc, cuts, end, how, sense } = now, whole = doc ? doc.chs[0].length : 1, slices = WaveChop.slices(part()), count = slices.length;
    showSounds();
    press($('chop-hits'), how === 'hits');
    press($('chop-parts'), how === 'parts');
    $('chop-sense-label').hidden = how !== 'hits';
    $('chop-count-label').hidden = how !== 'parts';
    $('chop-sense').value = String(sense);
    attr($('chop-sense'), 'aria-valuetext', sense + ' %');
    write($('chop-sense-text'), sense + ' %');
    write($('chop-slices'), doc ? count + (count === 1 ? ' slice' : ' slices') : '');
    write($('chop-tempo'), doc ? 'Played at ' + tempoNow() + ' BPM' : '');
    titled($('chop-tempo'), doc ? 'With this length it was played at ' + tempoNow() + ' BPM. The song goes at ' + song().tempo + ', and so will the beat. Another tempo is set in Compose' : '');
    for (const id of ['chop-sense', 'chop-count', 'chop-bars', 'chop-hits', 'chop-parts', 'btn-chop-edit', 'btn-cut-add', 'btn-make-drums', 'btn-write-beat']) $(id).disabled = !doc || state.busy;
    $('btn-cut-remove').disabled = !doc || count < 2 || state.busy;
    $('chop-none').hidden = !!doc;
    const left = (place) => (100 * place) / whole + '%';
    showItems($('chop-slots'), doc ? slices.map((slice, id) => ({ id, ...slice })) : [], () => make('div', 'slice'), (el, slice) => {
      const wide = ((slice.end - slice.start) / whole) * wave.clientWidth;
      el.style.left = left(slice.start);
      el.style.width = left(slice.end - slice.start);
      write(el, wide < 18 ? '' : String(slice.id + 1)); // there is no room for it
      el.classList.toggle('narrow', wide < 32);
      el.classList.toggle('chosen', slice.id === now.chosen);
      titled(el, 'Slice ' + (slice.id + 1) + ': click to hear it. Double-click to cut it there');
    });
    showItems($('chop-lines'), doc ? [...cuts, end].map((place, i) => ({ id: i === count ? 'end' : i, place, i })) : [], (id) => line(() => (id === 'end' ? now.cuts.length : id)), (el, { id, place, i }) => {
      const text = Clock.format(place, rate()), name = id === 'end' ? 'End' : 'Start of slice ' + (i + 1);
      el.style.left = left(place);
      el.classList.toggle('end', id === 'end');
      attr(el, 'aria-label', name);
      attr(el, 'aria-valuemin', '0');
      attr(el, 'aria-valuemax', String(whole));
      attr(el, 'aria-valuenow', String(place));
      attr(el, 'aria-valuetext', text);
      titled(el, name + ': ' + text + '. Drag it, or use the arrows (with Shift one sample at a time)' + (id === 'end' ? '' : '. A right click or Delete removes it'));
      el.tabIndex = id === 'end' || i === now.chosen ? 0 : -1;
    });
    write($('chop-which'), doc ? 'Slice ' + (now.chosen + 1) : '');
    write($('chop-said'), doc ? ' of ' + count + '. Every slice is a part of the same sound, so a change in Edit is heard in all of them. The slices stop each other.' : '');
    drawShape();
    showTiles();
    return true;
  }

  function showTiles() {
    const count = now.doc ? now.cuts.length : 0, all = Array.from({ length: count }, (_, id) => ({ id })).filter(({ id }) => WaveTyping.labelOfPad(id, now.first));
    const isShown = all.some(({ id }) => id === now.chosen);
    tiles.classList.toggle('dense', count > 10);
    tiles.classList.toggle('many', count > 20);
    showItems(tiles, all, tile, (el, { id }, i) => {
      const key = WaveTyping.labelOfPad(id, now.first);
      write(el.children[0], state.piano ? key : '');
      write(el.children[1], 'Slice ' + (id + 1));
      titled(el, 'Slice ' + (id + 1) + (state.piano ? ', key ' + key : '') + ': click to hear it. Insert cuts it in two, and Delete makes it a part of the one before');
      choose(el, el, id === now.chosen);
      if (!isShown && i === 0) el.tabIndex = 0;
    });
  }

  // How many slices there are when they are what is played, or 0.
  const chopCount = () => (isChopping() && now.doc ? now.cuts.length : 0);

  Object.assign(App, { isChopping, showChop, closeChop, chopKey, chopPage, chopCount, forgetChop, quietChop: quiet });
})();

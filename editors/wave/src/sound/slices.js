// Chop, in Sound: a sound with a beat is cut into slices that become drums of the kit. Its wave has a line where each slice
// starts and one where the last ends. Below it the slices are played, on the same keys as the kit's drums. The
// rules are in chop.js. None of it is in the song before the drums are made.
/* global WaveApp, WaveChop, WaveCurves, WavePacking, WaveParts, WaveSong, WaveTyping, Clock, EngineSong, History */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, showItems, write, titled, make, choose, arrows, press, attr, song, at, track, pattern, isKit, visit, changeSong, chosen, numberBox, getCtx, listenGain, bufferOf, soundById, openSound } = App;
  const { RANGES } = EngineSong;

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

  // ---------- undo

  // Chop has its own undo steps, as long as it is open, since nothing of it is in the song. A step is all that decides the
  // slices. A drag, or what one does with the keyboard or a slider until it is let go, is one.
  const SHAPE = ['sound', 'cuts', 'end', 'bars', 'how', 'sense', 'count'];
  const stepNow = () => ({ ...Object.fromEntries(SHAPE.map((name) => [name, now[name]])), of: now.doc && new WeakRef(now.doc), chosen: now.chosen });
  const isOther = (step) => SHAPE.some((name) => JSON.stringify(step[name]) !== JSON.stringify(now[name]));
  let steps = History.create(100);
  let begun = null; // how it was when what is going on began, as { what, step }
  function ended() {
    const was = begun;
    begun = null;
    if (!was || !isOther(was.step)) return;
    steps = History.push(steps, was.step);
    App.updateUi();
  }
  // Does something as one step, or as a part of one that is going on (the same `what`), which ended() ends.
  function asStep(fn, what = null) {
    if (!begun || begun.what !== what) ended();
    if (!begun) begun = { what, step: stepNow() };
    fn();
    if (!what) ended();
  }
  function forgetSteps() {
    begun = null;
    steps = History.create(100);
  }

  // Goes `way` (back or forward), and says so. The song is never changed from here.
  function stepChop(way, label) {
    drag = null;
    ended();
    const moved = History[way](steps, stepNow());
    if (!moved) {
      setStatus('There is nothing more to ' + label.toLowerCase() + ' in Chop. Close it to ' + label.toLowerCase() + ' in the song (Escape).');
      return;
    }
    const { of, ...step } = moved.step, sound = soundById(step.sound);
    if (of && (!sound || sound.doc !== of.deref())) {
      forgetSteps();
      setStatus('That cannot be done: the sound has been changed or closed.');
    } else {
      steps = moved.history;
      quiet();
      change({ ...step, doc: of ? sound.doc : null });
      setStatus(label + ' in Chop');
    }
    App.updateUi();
  }
  const canStepChop = (way) => (way === 'back' ? steps.undo.length > 0 || !!(begun && isOther(begun.step)) : steps.redo.length > 0);

  let buffer = { doc: null, made: null }; // what plays it, made once
  let kept = null; // which one it was when it was closed, as long as something else has it: a WeakRef to its doc

  // ---------- which sound, and where it is cut ----------

  function useSound(sound) {
    quiet();
    if (!sound || !sound.doc) {
      change({ ...START, how: now.how, sense: now.sense, count: now.count });
      return;
    }
    const { doc } = sound, end = now.how === 'hits' ? WaveChop.endFor(doc, now.sense / 100) : doc.chs[0].length, cuts = WaveChop.atHits(doc, 0, end);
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
    if (sound) asStep(() => useSound(sound));
    else App.showCompose();
  });
  arrows($('chop-how'), 'button');
  for (const [id, how] of [['chop-hits', 'hits'], ['chop-parts', 'parts']]) $(id).addEventListener('click', () => asStep(() => cut({ how })));
  $('chop-sense').addEventListener('input', () => asStep(() => cut({ sense: Number($('chop-sense').value) }), 'sense'));
  for (const what of ['pointerup', 'keyup', 'blur']) $('chop-sense').addEventListener(what, ended);
  numberBox('chop-count', 'Parts', () => String(now.count), (count) => asStep(() => cut({ count: Math.round(count) })));
  numberBox('chop-bars', 'Length (bars)', () => String(now.bars), (bars) => asStep(() => change({ bars })));
  $('btn-chop-edit').addEventListener('click', () => {
    const sound = soundById(now.sound);
    if (sound) App.editSound(sound);
  });

  // Opens it for the chosen kit, or closes it.
  function toggleChop() {
    if (isChopping()) {
      closeChop();
      return;
    }
    forgetSteps();
    now.track = at().track;
    // (Of a drum with layers, the sound of the chosen one.)
    const pad = App.pad(), layer = WaveParts.padLayerAt(track(), chosen()), mine = pad.source === 'sound' && layer ? soundById(layer.clip.sound) : null, { shown, sounds } = state.work;
    const before = soundById(now.sound);
    if (before && kept && kept.deref() === before.doc) now.doc = before.doc;
    if (!before || before.doc !== now.doc) useSound([mine, shown, ...sounds].find((one) => one && one.doc && sounds.includes(one)) || null);
    App.updateUi();
  }

  // Gives whether it was open.
  function closeChop() {
    const was = isChopping(), { activeElement: el } = document, isInside = area.contains(el) || tiles.contains(el);
    leave();
    if (was) App.updateUi();
    if (was && isInside) {
      App.showNow();
      App.giveFocus($('btn-chop'));
    }
    return was;
  }
  function leave() {
    quiet();
    drag = null;
    forgetSteps();
    if (now.doc) kept = new WeakRef(now.doc);
    Object.assign(now, { track: null, doc: null });
    buffer = { doc: null, made: null };
  }
  $('btn-chop').addEventListener('click', toggleChop);
  // Other work is shown, with other sounds.
  function forgetChop() {
    quiet();
    drag = null;
    forgetSteps();
    now = { track: null, ...START };
    buffer = { doc: null, made: null };
  }

  // ---------- hearing the slices ----------

  const FADE = 0.003; // seconds, at each end
  let heard = null; // { source, gain }
  // Gives when it is silent, or null when it was. (Then nothing is opened for sound.)
  function quiet() {
    if (!heard) return null;
    const { source, gain } = heard, { currentTime } = getCtx(), silent = currentTime + FADE;
    heard = null;
    gain.gain.cancelAndHoldAtTime(currentTime);
    gain.gain.linearRampToValueAtTime(0, silent);
    source.stop(silent);
    return silent;
  }

  // Plays a slice by itself, through the listening volume, as loud as its drum will be in this kit. Each one stops the one
  // before, as the drums will.
  function hear(place) {
    const silent = quiet(), slice = WaveChop.slices(part())[place];
    if (!now.doc || !slice) return;
    if (buffer.doc !== now.doc) buffer = { doc: now.doc, made: bufferOf(now.doc.chs, now.doc.sr) };
    const ctx = getCtx(), source = ctx.createBufferSource(), gain = new GainNode(ctx, { gain: 0 }), length = (slice.end - slice.start) / rate(), from = silent === null ? ctx.currentTime : silent;
    const level = Math.min(1, WavePacking.LOUDNESS * 10 ** (track().mix.volume / 20));
    source.buffer = buffer.made;
    source.connect(gain).connect(listenGain());
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(level, from + FADE / 3);
    gain.gain.setValueAtTime(level, from + Math.max(FADE / 3, length - FADE));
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
    if (out) asStep(() => useCuts(out, out.at));
    else setStatus(now.cuts.length >= WaveChop.MOST_SLICES ? 'There can be ' + WaveChop.MOST_SLICES + ' slices.' : 'There is no room for another line there.');
  }
  function removeCut(place) {
    if (now.cuts.length < 2) {
      setStatus('There is always one slice.');
      return;
    }
    asStep(() => useCuts(WaveChop.remove(part(), place), Math.max(0, place - 1)));
    if (place === 0) setStatus('Slice 1 is left out, and the beat starts at the next one. ' + tempoText() + '.');
  }
  // `of` are the lines as they were when a drag began: the first one and End take those they go past with them, and put them
  // back when they go back.
  const moveLine = (which, to, of = part()) => useCuts(WaveChop.move(of, which, to, now.doc));
  const chosenTile = () => tiles.querySelector('.chosen');
  // For the buttons, which can turn themselves off: the keyboard goes to the chosen slice then.
  const thenTile = (fn) => () => {
    fn();
    App.showNow();
    App.giveFocus(chosenTile());
  };
  // Where the chosen slice starts becomes where all of it starts.
  function startHere() {
    const { cuts, end, chosen: first } = now;
    if (!now.doc || !first) return;
    asStep(() => useCuts({ cuts: cuts.slice(first), end }, 0));
    setStatus('It starts with what was slice ' + (first + 1) + '. ' + tempoText() + '.');
  }
  $('btn-cut-start').addEventListener('click', thenTile(startHere));
  // Where the chosen slice ends becomes where all of it ends.
  function endHere() {
    const { cuts, chosen: last } = now;
    if (!now.doc || last === cuts.length - 1) return;
    asStep(() => useCuts({ cuts: cuts.slice(0, last + 1), end: cuts[last + 1] }));
    setStatus('It ends with slice ' + (last + 1) + '. ' + tempoText() + '.');
  }
  $('btn-cut-end').addEventListener('click', thenTile(endHere));
  // In two, where its strongest hit is, or else in its middle.
  function splitSlice() {
    if (!now.doc) return;
    const { start, end } = WaveChop.slices(part())[now.chosen];
    const inside = WaveChop.hits(now.doc).filter(({ at: there }) => WaveChop.add(part(), there, now.doc) && there > start && there < end);
    addCut(inside.length ? inside.reduce((best, one) => (one.strength > best.strength ? one : best)).at : (start + end) / 2);
  }
  $('btn-cut-add').addEventListener('click', splitSlice);
  $('btn-cut-remove').addEventListener('click', thenTile(() => removeCut(now.chosen)));

  // { which (a cut's place, or how many there are for the end), id (the pointer's), off (from the line), of (the lines as they
  // were), doc and cuts (as it left them) }: when something else has changed them, it is over.
  let drag = null;
  const isDragged = (id) => drag && drag.id === id && drag.doc === now.doc && drag.cuts === now.cuts;
  function line(which) {
    const el = make('div', 'slice-line', { tabIndex: -1 });
    el.setAttribute('role', 'slider');
    el.addEventListener('pointerdown', (ev) => {
      if (state.busy || drag || !now.doc) return;
      if (ev.button === 2 && which() < now.cuts.length) removeCut(which());
      if (ev.button !== 0) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      ended();
      begun = { what: 'drag', step: stepNow() };
      drag = { which: which(), id: ev.pointerId, off: placeOf(which()) - placeAt(ev.clientX), of: part(), doc: now.doc, cuts: now.cuts };
      if (which() < now.cuts.length) change({ chosen: which() });
    });
    el.addEventListener('pointermove', (ev) => { if (!isDragged(ev.pointerId)) return;
      asStep(() => moveLine(drag.which, placeAt(ev.clientX) + drag.off, drag.of), 'drag');
      drag.cuts = now.cuts;
    });
    for (const what of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(what, () => {
      if (!drag) return;
      drag = null;
      ended();
    });
    for (const what of ['keyup', 'blur']) el.addEventListener(what, () => { if (begun && begun.what === 'keys') ended(); });
    el.addEventListener('contextmenu', (ev) => ev.preventDefault());
    el.addEventListener('dblclick', (ev) => ev.stopPropagation());
    el.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey || !now.doc) return;
      const step = ev.shiftKey ? 1 : Math.max(1, Math.round(now.doc.chs[0].length / Math.max(1, wave.clientWidth)));
      const way = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -20 * step, PageUp: 20 * step }[ev.key];
      if (way && drag) return;
      if (way) asStep(() => moveLine(which(), placeOf(which()) + way), 'keys');
      else if (ev.key === 'Delete' && which() < now.cuts.length) { if (!ev.repeat) removeCut(which()); } // held down: once, as only what moves goes on (keys.js)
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
  wave.addEventListener('dblclick', (ev) => { if (state.busy || !now.doc || ev.target.closest('.slice-line')) return;
    const to = placeAt(ev.clientX);
    if (to > now.end) asStep(() => moveLine(now.cuts.length, to));
    else addCut(to);
  });

  // Puts what is dragged back where it was. Gives whether something was.
  function dropCut() {
    if (!drag || !begun) return false;
    const step = { ...begun.step, of: null }; // (the sound is the same)
    drag = begun = null;
    change(step);
    return true;
  }

  // ---------- the drums ----------

  // The tempo it was played in, when it is as long as it says.
  const tempoNow = () => Math.round(WaveChop.tempoOf(part(), now.bars, song().beatsPerBar, rate()));
  const [SLOWEST, FASTEST] = RANGES.song.tempo;
  function tempoText() {
    const tempo = tempoNow();
    const long = now.bars + (now.bars === 1 ? ' bar' : ' bars');
    return tempo > FASTEST ? 'Too short for ' + long : tempo < SLOWEST ? 'Too long for ' + long : 'Played at ' + tempo + ' BPM';
  }

  // Makes the drums, and with `withBeat` writes the beat in the chosen pattern. Both are one undo step.
  function makeDrums(withBeat) {
    if (!App.takeTyped()) return; // it says why
    ended();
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
    leave();
    App.updateUi();
    visit({ key: WaveSong.padsOf(track()).findIndex(({ id }) => id === out.ids[0]) });
    App.showNow();
    App.giveFocus($('pad-list').querySelector('.chosen .pick'));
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
      if (ev.repeat) return; // held down: once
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
    const mine = soundById(now.sound);
    list.value = mine ? String(now.sound) : '';
    titled(list, (mine ? mine.name + '. ' : '') + 'Which of the project\'s sounds to cut. Or open a file to add one');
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
    if (now.doc && (!sound || sound.doc !== now.doc)) {
      drag = null;
      forgetSteps();
      useSound(sound);
      queueMicrotask(App.updateUi); // there is nothing to undo any more
    }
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
    write($('chop-tempo'), doc ? tempoText() : '');
    titled($('chop-tempo'), doc ? 'With this length it was played at ' + tempoNow() + ' BPM. The song goes at ' + song().tempo + ', and so will the beat. Another tempo is set in Compose' : '');
    for (const id of ['chop-sense', 'chop-count', 'chop-bars', 'chop-hits', 'chop-parts', 'btn-chop-edit', 'btn-cut-add', 'btn-make-drums', 'btn-write-beat']) $(id).disabled = !doc || state.busy;
    $('btn-cut-remove').disabled = !doc || count < 2 || state.busy;
    $('btn-cut-start').disabled = !doc || !now.chosen || state.busy;
    $('btn-cut-end').disabled = !doc || now.chosen === count - 1 || state.busy;
    titled($('btn-cut-remove'), 'Remove the line where the chosen slice starts, so that ' + (now.chosen ? 'it becomes a part of the one before' : 'it is left out, and the beat starts at the next one'));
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
      const before = place - (i ? (i === count ? cuts[count - 1] : cuts[i - 1]) : -whole), after = (i === count ? 2 * whole : i + 1 === count ? end : cuts[i + 1]) - place;
      el.classList.toggle('end', id === 'end');
      el.classList.toggle('edge', id === 'end' || i === 0);
      el.classList.toggle('roomy', (Math.min(before, after) / whole) * wave.clientWidth > 72);
      attr(el, 'aria-label', name);
      attr(el, 'aria-valuemin', '0');
      attr(el, 'aria-valuemax', String(whole));
      attr(el, 'aria-valuenow', String(place));
      attr(el, 'aria-valuetext', text);
      titled(el, name + ': ' + text + '. Drag it, or use the arrows (with Shift one sample at a time)' + (id === 'end' ? '' : '. A right click or Delete removes it'));
      el.tabIndex = id === 'end' || i === now.chosen ? 0 : -1;
    });
    write($('chop-which'), doc ? 'Slice ' + (now.chosen + 1) : '');
    const isMore = doc && how === 'hits' && count === WaveChop.MOST_SLICES && WaveChop.isMore(doc, sense / 100, whole, cuts[0]);
    const isShort = doc && end < whole - rate() / 20; // what is after End is more than one would miss
    write($('chop-said'), !doc ? '' : ' of ' + count + (isMore ? '. There are more hits: move the first line and End to choose a part, and click At the hits.'
      : isShort ? '. What is after End is left out. The slices are parts of the same sound, and stop each other.'
      : '. Every slice is a part of the same sound, so a change in Edit is heard in all of them. The slices stop each other.'));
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
      titled(el, 'Slice ' + (id + 1) + (state.piano ? ', key ' + key : '') + ': click to hear it. Insert cuts it in two, and Delete ' + (id ? 'makes it a part of the one before' : 'leaves it out'));
      choose(el, el, id === now.chosen);
      if (!isShown && i === 0) el.tabIndex = 0;
    });
  }

  // How many slices there are when they are what is played, or 0.
  const chopCount = () => (isChopping() && now.doc ? now.cuts.length : 0);

  Object.assign(App, { isChopping, showChop, closeChop, chopKey, chopPage, chopCount, forgetChop, dropCut, stepChop, canStepChop, quietChop: quiet });
})();

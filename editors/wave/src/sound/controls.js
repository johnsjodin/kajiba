// Sound's controls: knobs, sliders, choices, ticks and pictures to drag in. Each is made once, from the tables in
// controls.js, and is about the chosen track, and in it the chosen drum or the chosen sound. In Mix it is about a strip or
// an effect (effects.js). What one does with it stays with what was chosen when it began.
/* global WaveApp, WaveSong, WaveAutomation, WaveCompose, WaveControls, WaveEffects, WaveKnobs, WaveCurves */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, make, write, titled, setStatus, arrows, usedMouse, song, at, track, isKit, changeSong, tryChange, keepChange, keepSoon, dropChange, onSlide } = App;

  const PLACES = 1000; // of a slider
  const FULL = 180, FINE = 900; // how far one drags from lowest to highest, and with Shift held (px)

  // ---------- values ----------

  const pad = () => (isKit() ? WaveSong.padsOf(track())[at().key] : null);
  // What is chosen: { track, pad (its id, or null), layer and zone (their places, parts.js), strip, effect (its id, or null) }.
  const chosen = () => ({ track: at().track, pad: isKit() ? pad().id : null, layer: at().layer, zone: at().zone, strip: WaveCompose.stripAt(at()), effect: at().effect });

  // The way to a value in the song, or null when that is not there (any more). The groups are the instruments'
  // (controls.js), and 'strip' and 'effect'.
  function wayTo(s, where, group, id) {
    if (group === 'strip') {
      const way = WaveEffects.wayOfStrip(s, where.strip);
      return way && [...way, ...WaveControls.wayOf(id)];
    }
    if (group === 'effect') {
      const way = WaveEffects.wayOfEffect(s, where.strip, where.effect);
      return way && [...way, id];
    }
    const place = s.tracks.findIndex((one) => one.id === where.track), base = place < 0 ? null : WaveControls.baseOf(s.tracks[place], group, where);
    return base && ['tracks', place, ...base, ...WaveControls.wayOf(id)];
  }

  // The value of what is chosen (or of something else), or undefined.
  function valueOf(group, id, where = chosen()) {
    const way = wayTo(song(), where, group, id);
    return way ? WaveKnobs.get(song(), way) : undefined;
  }

  // What it has in something new.
  function usualOf(group, id, { strip, effect }) {
    if (group === 'strip') return 0;
    if (group === 'effect') return WaveEffects.usual(WaveEffects.typeOf(song(), strip, effect), strip)[id];
    return WaveControls.usualOf(track().kind, group, id);
  }

  // Sets a value, with changeSong (one undo step) or tryChange (one when it is kept).
  function setValue(change, label, where, group, id, value) {
    change(label, (s) => {
      const way = wayTo(s, where, group, id);
      return !way || WaveKnobs.get(s, way) === value ? s : WaveKnobs.set(s, way, value);
    });
  }

  // Whose it is, in words: a drum's, a strip's, an effect's (with its strip), or else the track's.
  const nameOfStrip = (strip) => WaveEffects.stripsOf(song()).find((one) => one.strip === strip).name;
  function nameOfEffect({ strip, effect }) {
    return effect === WaveEffects.LIMITER ? WaveEffects.EFFECTS.limiter.name : WaveControls.effectName(WaveEffects.effectsOf(song(), strip), effect);
  }
  function ownerOf(group, where = chosen()) {
    if (group === 'strip') return nameOfStrip(where.strip);
    if (group === 'effect') return nameOfEffect(where) + ' on ' + nameOfStrip(where.strip);
    return group === 'pad' && isKit() ? pad().name : track().name;
  }
  // The id of the track a control is in, or null for the returns and Master, which have no curves.
  const trackIn = (group, where) => (group !== 'strip' && group !== 'effect' ? where.track : WaveSong.trackOf(song(), where.strip) ? where.strip : null);

  // ---------- what is shown ----------

  // The controls of the card that is being made: what shows each one's value again (cards.js).
  let shows = [];
  const onShow = (fn) => shows.push(fn);
  function collect(build) {
    const before = shows;
    shows = [];
    const made = build();
    const mine = shows;
    shows = before;
    return { made, show: () => { for (const fn of mine) fn(); } };
  }

  // ---------- dragging ----------

  // What is being dragged: a knob, or a handle in a picture. Escape takes it back.
  let drag = null; // { el, id (of the pointer), move }

  // `start` is given the pointer and what is chosen, and gives what each move does: move(dx, dy, ev), in px since the
  // last one. (Or nothing, when there is nothing to drag.) The keyboard stays where it was: the piano has Page Up.
  function draggable(el, start) {
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || state.busy || drag) return;
      keepChange();
      const move = start(ev, chosen());
      if (!move) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      drag = { el, id: ev.pointerId, move, x: ev.clientX, y: ev.clientY };
    });
    el.addEventListener('pointermove', (ev) => {
      if (!drag || drag.el !== el || drag.id !== ev.pointerId) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      drag.x = ev.clientX;
      drag.y = ev.clientY;
      if (dx || dy) drag.move(dx, dy, ev);
    });
    for (const what of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(what, () => { if (drag && drag.el === el) endTurn(true); });
  }

  const isTurning = () => !!drag;

  // Ends a drag, and keeps or takes back what it did. Gives whether there was one.
  function endTurn(keep) {
    if (!drag) return false;
    drag = null;
    if (keep) keepChange();
    else dropChange();
    return true;
  }

  // ---------- values that are typed ----------

  // One box, over the value it is for. Enter, or going somewhere else, uses what is typed. Escape does not.
  let typing = null; // { turn (see turns), where, said (what it said at first), back (what had the keyboard), mode (it was in) }
  const box = make('input', 'typed', { id: 'typed-value', type: 'text', maxLength: 40, autocomplete: 'off', spellcheck: false, hidden: true });
  document.body.append(box);

  function typeValue(turn, over, back) {
    endTyped(true);
    if (state.busy || turn.now() === undefined || (turn.isOff && turn.isOff())) return;
    typing = { turn, where: turn.where(), mode: state.mode, said: WaveKnobs.textOf(turn.knob, turn.now()), back: usedMouse() ? null : back };
    const { left, top, width, height } = over.getBoundingClientRect();
    box.style.left = Math.round(left + width / 2) + 'px';
    box.style.top = Math.round(top + height / 2) + 'px';
    box.value = typing.said;
    box.title = turn.name + ': type a value from ' + WaveKnobs.rangeText(turn.knob) + ', and press Enter';
    box.setAttribute('aria-label', turn.called());
    box.removeAttribute('aria-invalid');
    box.hidden = false;
    box.focus();
    box.select();
  }

  // The value that is typed, or null (and then it says what there can be).
  function typedValue({ turn, said }) {
    const value = WaveKnobs.parse(turn.knob, box.value), unclear = WaveKnobs.unclear(turn.knob, box.value);
    if (value === null && box.value !== said) {
      setStatus(unclear ? turn.name + ': type ' + unclear + '.' : turn.name + ' can be from ' + WaveKnobs.rangeText(turn.knob) + '.', true);
      box.setAttribute('aria-invalid', 'true');
    }
    return value;
  }

  function endTyped(keep) {
    if (!typing) return;
    const mine = typing, changed = box.value !== mine.said, value = keep && changed ? typedValue(mine) : null;
    typing = null;
    box.hidden = true;
    if (value !== null) mine.turn.put(changeSong, mine.where, value);
    if (mine.back && state.mode === mine.mode) mine.back.focus();
  }

  // What Tab stops at, `by` further on than `el`. The box is last, so from there Tab would go to the top of the page.
  function besides(el, by) {
    const all = [...document.querySelectorAll('a[href], button, input, select, summary, [tabindex]')]
      .filter((one) => one === el || (one.tabIndex >= 0 && one !== box && !one.disabled && one.checkVisibility() && !one.closest('[inert]')));
    return all[all.indexOf(el) + by] || null;
  }

  box.addEventListener('keydown', (ev) => {
    if (!['Enter', 'Escape', 'Tab'].includes(ev.key)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key !== 'Escape' && box.value !== typing.said && typedValue(typing) === null) return;
    const to = ev.key === 'Tab' ? besides($(typing.turn.id), ev.shiftKey ? -1 : 1) : null;
    if (to) typing.back = to;
    endTyped(ev.key !== 'Escape');
  });
  box.addEventListener('blur', () => {
    if (typing) typing.back = null; // one has gone somewhere else
    endTyped(true);
  });

  // A click on this types the value.
  function typesValue(el, turn) {
    el.title = 'Click to type a value';
    for (const what of ['pointerdown', 'dblclick']) el.addEventListener(what, (ev) => ev.stopPropagation()); // it is not turned here
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      typeValue(turn, el, null);
    });
  }

  // ---------- knobs and sliders ----------

  const SVG = 'http://www.w3.org/2000/svg';
  function shape(tag, attributes = {}) {
    const el = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    return el;
  }
  const attr = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };

  // Which way a key press turns a knob or a slider (1 is up), or undefined.
  const TURNS = { ArrowUp: 1, ArrowRight: 1, PageUp: 1, ArrowDown: -1, ArrowLeft: -1, PageDown: -1 };
  const stepOf = (ev) => (ev.ctrlKey || ev.altKey || ev.metaKey ? undefined : TURNS[ev.key]);

  // A control as something that can be turned: { id (its element's), name, knob, does, called() (its whole name), now()
  // (its value, or undefined), usual(), put(change, where, value) }, with changeSong or tryChange. And isOff(), when it can be off,
  // and curve(), its automation curve as { track, id } (or null when it can have none). where() gives what it is about: what is
  // chosen, unless something else is given, and inTrack() whether that is a track. One that is not in the table is given with its { name, knob, does,
  // full (see controlOf), element } too.
  function turnOf(group, id, { where = chosen, ...given } = {}) {
    const { name, knob, does, full, element } = given.name ? given : { ...WaveControls.controlOf(group, id), element: WaveControls.elementOf(group, id) };
    return {
      id: element, name, knob, does, where,
      called: () => full + ' of ' + ownerOf(group, where()),
      now: () => valueOf(group, id, where()),
      usual: () => usualOf(group, id, where()),
      put: (change, from, value) => setValue(change, name + ' of ' + ownerOf(group, from), from, group, id, value),
      inTrack: () => trackIn(group, where()) !== null,
      curve() {
        const in1 = trackIn(group, where()), which = in1 && WaveControls.curveId(WaveSong.trackOf(song(), in1), group, id, where());
        return which ? { track: in1, id: which } : null;
      },
    };
  }

  // What is said about a setting that has curves. '' when it has none.
  function curvedIn(id, which) {
    const names = WaveAutomation.patternsWith(song(), id, which);
    return names.length ? 'Its automation curve decides instead in ' + WaveSong.fewNames(names) : '';
  }

  // What knobs and sliders share: the keys, the wheel, and a double-click that goes back to the usual value.
  // What one does with one of them is one undo step, and nothing that is done with another is part of it.
  // Gives { set, say (what it is called now) }.
  function turns(el, turn) {
    const { id, name, knob, does, called, now, usual, put, curve = () => null, inTrack = () => true } = turn;
    const set = (value, where = turn.where()) => {
      if (!state.busy) put((label, fn) => tryChange(label, fn, {}, JSON.stringify([id, where])), where, value);
    };
    const step = (way, page) => { if (now() !== undefined) set(WaveKnobs.stepped(knob, now(), way, page)); };
    el.addEventListener('wheel', (ev) => {
      ev.stopPropagation();
      const strips = el.closest('#mix-tracks');
      if (ev.shiftKey && strips && strips.scrollWidth > strips.clientWidth) return; // it rolls the strips
      ev.preventDefault();
      step(ev.deltaY < 0 ? 1 : -1, ev.shiftKey);
      keepSoon();
    }, { passive: false });
    el.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const [low, high] = WaveKnobs.KNOBS[knob].range;
      if (ev.key === 'Home') set(low);
      else if (ev.key === 'End') set(high);
      else if (ev.key === 'Enter') typeValue(turn, el.querySelector('svg') || el, el);
      else if (stepOf(ev)) step(stepOf(ev), ev.key.startsWith('Page'));
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    el.addEventListener('keyup', keepChange);
    el.addEventListener('blur', keepSoon); // a click lets go of the keyboard, and may be the first of two
    el.addEventListener('dblclick', () => {
      set(usual());
      keepChange();
    });
    // A right click (or the menu key) goes to its curve in Compose.
    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const which = curve();
      if (state.busy || isTurning()) return;
      if (which) App.automate(which.track, which.id);
      else setStatus(inTrack() ? name + ' cannot be automated.' : 'The returns and Master have no automation curves.');
    });
    const say = (value) => {
      const text = WaveKnobs.textOf(knob, value), which = curve(), said = which ? curvedIn(which.track, which.id) : '';
      attr(el, 'aria-label', called() + (said ? ', automated' : ''));
      attr(el, 'aria-valuetext', text);
      titled(el, `${name}: ${text}. ${does}. A double-click: ${WaveKnobs.textOf(knob, usual())}` + (said && '. ' + said) + (which ? '. Right click: draw a curve for it' : ''));
      (el.closest('label') || el).classList.toggle('curved', !!said);
      return text;
    };
    return { set, say };
  }

  function knob(group, id, { small = false, ...given } = {}) {
    const spec = turnOf(group, id, given), size = small ? 52 : 62, { now } = spec;
    const el = make('div', 'knob', { id: spec.id, tabIndex: 0 }), called = make('span', '', { textContent: spec.name });
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-valuemin', '0');
    el.setAttribute('aria-valuemax', '100');
    const svg = shape('svg', { width: size, height: size, 'aria-hidden': 'true' });
    const way = shape('path', { class: 'way' }), dot = shape('circle', { class: 'dot', r: 4 }), text = shape('text', { x: size / 2, y: size / 2 + 4, 'text-anchor': 'middle' });
    svg.append(shape('path', { class: 'whole', d: WaveCurves.knobShape(size, 0).whole }), way, dot, text);
    el.append(svg, called);
    typesValue(called, spec);
    const { set, say } = turns(el, spec);
    draggable(el, () => {
      const where = spec.where();
      let place = WaveKnobs.placeOf(spec.knob, now());
      return (dx, dy, ev) => {
        place = Math.min(1, Math.max(0, place + (dx - dy) / (ev.shiftKey ? FINE : FULL)));
        set(WaveKnobs.valueAt(spec.knob, place), where);
      };
    });
    onShow(() => {
      const value = now();
      if (value === undefined) return;
      const place = WaveKnobs.placeOf(spec.knob, value), { way: path, dot: [x, y] } = WaveCurves.knobShape(size, place);
      attr(way, 'd', path);
      attr(dot, 'cx', String(x));
      attr(dot, 'cy', String(y));
      attr(el, 'aria-valuenow', String(Math.round(place * 100)));
      say(value);
      write(text, WaveKnobs.shortOf(spec.knob, value));
    });
    return el;
  }

  // A thin slider in a row, between its name and its value. What it turns is as turnOf gives it. A click may be the first
  // of a double-click, so it is kept a little later.
  function sliderOf(spec) {
    const label = make('label', 'setting'), { now } = spec;
    const range = make('input', 'thin', { id: spec.id, type: 'range', min: 0, max: PLACES, step: 1 }), text = make('span', 'value');
    label.append(make('span', 'setting-name', { textContent: spec.name }), range, text);
    typesValue(text, spec);
    const { set, say } = turns(range, spec);
    onSlide(range, () => set(WaveKnobs.valueAt(spec.knob, Number(range.value) / PLACES)), keepSoon);
    onShow(() => {
      const value = now();
      if (value === undefined) return;
      const place = String(Math.round(WaveKnobs.placeOf(spec.knob, value) * PLACES));
      if (range.value !== place) range.value = place;
      range.disabled = !!spec.isOff && spec.isOff();
      write(text, say(value));
    });
    return label;
  }
  const slider = (group, id) => sliderOf(turnOf(group, id));

  const row = (className, ...parts) => {
    const el = make('div', className);
    el.append(...parts);
    return el;
  };
  const knobs = (...list) => row('knobs', ...list);

  // ---------- choices and ticks ----------

  // Shows whether one of a row of buttons is the pressed one, which is the one Tab stops at.
  function press(button, isPressed) {
    attr(button, 'aria-pressed', String(isPressed));
    button.tabIndex = isPressed ? 0 : -1;
  }

  // A row of buttons where one is pressed: one stop for Tab, and the arrows choose another. `options` is { value: [name, what it does] }. `face` can put something
  // else than the name on a button.
  function buttons(className, name, options, now, pick, face) {
    const el = make('div', className), all = new Map();
    el.setAttribute('role', 'group');
    arrows(el, 'button');
    for (const [value, [called, does]] of Object.entries(options)) {
      const button = make('button', '', { type: 'button', title: called + ': ' + does[0].toLowerCase() + does.slice(1) });
      if (face) {
        button.append(face(value));
        button.setAttribute('aria-label', called);
      } else {
        button.textContent = called;
      }
      button.addEventListener('click', () => pick(value));
      all.set(value, button);
      el.append(button);
    }
    onShow(() => {
      const value = now();
      attr(el, 'aria-label', name());
      for (const [one, button] of all) press(button, one === value);
    });
    return el;
  }

  // `said` gives what the status line says when another one has been chosen.
  // The table, and what it is called, can be given, for what is not in controls.js.
  function choice(group, id, { face, said, table = WaveControls.CHOICES[group][id], full = WaveControls.fullName(group, id, table[0]), element = WaveControls.elementOf(group, id) } = {}) {
    const [name, options] = table;
    const el = buttons('choice', () => full + ' of ' + ownerOf(group), options, () => valueOf(group, id), (value) => {
      if (valueOf(group, id) === value) return;
      setValue(changeSong, name, chosen(), group, id, value);
      if (said) setStatus(said(value));
    }, face);
    el.id = element;
    return el;
  }

  // `why()` gives why it is not used now, or nothing.
  function tick(group, id, { table = WaveControls.SWITCHES[group][id], element = WaveControls.elementOf(group, id), why = () => '' } = {}) {
    const [name, does] = table;
    const label = make('label', 'check', { title: does }), box = make('input', '', { id: element, type: 'checkbox' });
    label.append(box, ' ' + name);
    box.addEventListener('change', () => setValue(changeSong, name, chosen(), group, id, box.checked));
    onShow(() => {
      const off = why();
      box.checked = valueOf(group, id) === true;
      box.disabled = !!off;
      titled(label, off || does);
    });
    return label;
  }

  // ---------- pictures ----------

  // A picture of a curve, as wide as its card. `marks` are [how far across (0 to 1), a text], `above` is a text at the top,
  // `guide` is a line to compare the curve with ([[x, y]]), and `isOff` gives whether it
  // is of something that is not heard now. `draw` gives { curve, handles: { name: [x, y] } (if any), low, area } (curves.js), and is
  // only asked when `from()`, what it depends on, has changed. `drags` is { handle: [its hover text,
  // start] }, where start(where, the width) gives what draggable's does.
  function picture(height, from, draw, { drags = {}, marks = [], above = '', guide = null, isOff = () => false } = {}) {
    let width = 0;
    const svg = shape('svg', { class: 'picture', height, 'aria-hidden': 'true' });
    const area = shape('path', { class: 'area' }), line = shape('path', { class: 'line' });
    const texts = marks.map(([, text]) => {
      const el = shape('text', { class: 'mark', y: height - 5, 'text-anchor': 'middle' });
      el.textContent = text;
      return el;
    });
    const beside = shape('path', { class: 'guide' }), top = shape('text', { class: 'mark', x: 10, y: 18 });
    top.textContent = above;
    svg.append(area, ...(guide ? [beside] : []), line, ...texts, ...(above ? [top] : []));
    const dots = new Map(Object.entries(drags).map(([name, [title, start]]) => {
      const dot = shape('circle', { class: 'handle', r: 7 }), said = shape('title');
      said.textContent = title;
      dot.append(said);
      draggable(dot, (_, where) => start(where, width));
      svg.append(dot);
      return [name, dot];
    }));
    let last = '';
    new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width === width || !contentRect.width) return;
      width = contentRect.width;
      last = '';
      App.showCompose();
    }).observe(svg);
    onShow(() => {
      svg.classList.toggle('dim', isOff());
      const now = JSON.stringify(from());
      if (now === last || now === undefined || !width) return;
      last = now;
      const { curve, handles = {}, low = 0, filled = true } = draw(), margin = 8; // as in cards.js
      const path = WaveCurves.pathOf(curve, width, height, { low, margin });
      line.setAttribute('d', path);
      if (guide) beside.setAttribute('d', WaveCurves.pathOf(guide, width, height, { low, margin }));
      area.setAttribute('d', filled ? WaveCurves.areaOf(path, width, height) : '');
      marks.forEach(([place], i) => texts[i].setAttribute('x', String(Math.round(place * width))));
      for (const [name, [x, y]] of Object.entries(handles)) {
        dots.get(name).setAttribute('cx', String(Math.min(width - margin, Math.max(margin, x * width))));
        dots.get(name).setAttribute('cy', String(height - margin - y * (height - 2 * margin)));
      }
    });
    return svg;
  }

  Object.assign(App, {
    pad, chosen, valueOf, setValue, ownerOf, nameOfStrip, nameOfEffect, curvedIn, turnOf, turns, typesValue, onShow, collect, draggable, isTurning, endTurn, endTyped, shape, attr, knob, slider, sliderOf, knobs, settingRow: row, press, buttons, choice, tick, picture,
  });
})();

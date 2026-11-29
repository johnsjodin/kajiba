// Sound's controls: knobs, sliders, choices, ticks and pictures to drag in. Each is made once, from the tables in
// controls.js, and is about the chosen track, and in it the chosen drum or the chosen sound. What one does
// with it stays with what was chosen when it began.
/* global WaveApp, WaveSong, WaveControls, WaveKnobs, WaveCurves */
(function () {
  'use strict';

  const App = WaveApp;
  const { state, make, write, titled, song, at, track, isKit, changeSong, tryChange, keepChange, dropChange } = App;

  const PLACES = 1000; // of a slider
  const FULL = 180, FINE = 900; // how far one drags from lowest to highest, and with Shift held (px)
  const QUIET = 500; // a turn of the wheel is done when it has been still for this long (ms)

  // ---------- values ----------

  const pad = () => (isKit() ? WaveSong.padsOf(track())[at().key] : null);
  // What is chosen: { track, pad (its id, or null), zone (its place) }.
  const chosen = () => ({ track: at().track, pad: isKit() ? pad().id : null, zone: at().zone });

  // The way to a value in its track, or null when that is not there (any more).
  function wayTo(s, where, group, id) {
    const one = WaveSong.trackOf(s, where.track), base = one && WaveControls.baseOf(one, group, where);
    return base && [...base, ...WaveControls.wayOf(id)];
  }

  // The value of what is chosen, or undefined.
  function valueOf(group, id) {
    const way = wayTo(song(), chosen(), group, id);
    return way ? WaveKnobs.get(track(), way) : undefined;
  }

  // Sets a value, with changeSong (one undo step) or tryChange (one when it is kept).
  function setValue(change, label, where, group, id, value) {
    change(label, (s) => {
      const way = wayTo(s, where, group, id);
      if (!way || WaveKnobs.get(WaveSong.trackOf(s, where.track), way) === value) return s;
      return WaveSong.changeTrack(s, where.track, (one) => WaveKnobs.set(one, way, value));
    });
  }

  // Whose it is, in words: a drum's, or else the track's.
  const ownerOf = (group) => (group === 'pad' && isKit() ? pad().name : track().name);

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
  // last one.
  function draggable(el, start) {
    el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || state.busy || drag) return;
      const move = start(ev, chosen());
      if (!move) return;
      ev.preventDefault();
      keepChange();
      el.setPointerCapture(ev.pointerId);
      if (el.tabIndex >= 0) el.focus();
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

  // Ends a drag, and keeps or takes back what it did. Gives whether there was one.
  function endTurn(keep) {
    if (!drag) return false;
    drag = null;
    if (keep) keepChange();
    else dropChange();
    return true;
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

  // What knobs and sliders share: the keys, the wheel, and a double-click that goes back to the usual value.
  // Gives { now (its value), set, say (what it is called now) }.
  function turns(el, { group, id, name, knob, does }) {
    const labelOf = (owner) => name + ' of ' + owner;
    const now = () => valueOf(group, id);
    const set = (value, where = chosen(), change = tryChange) => { if (!state.busy) setValue(change, labelOf(ownerOf(group)), where, group, id, value); };
    const usual = () => WaveControls.usualOf(track().kind, group, id);
    const step = (way, page) => { if (now() !== undefined) set(WaveKnobs.stepped(knob, now(), way, page)); };
    let still = 0;
    el.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      step(ev.deltaY < 0 ? 1 : -1, ev.shiftKey);
      clearTimeout(still);
      still = setTimeout(keepChange, QUIET);
    }, { passive: false });
    el.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const [low, high] = WaveKnobs.KNOBS[knob].range;
      if (ev.key === 'Home') set(low);
      else if (ev.key === 'End') set(high);
      else if (stepOf(ev)) step(stepOf(ev), ev.key.startsWith('Page'));
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    el.addEventListener('keyup', keepChange);
    el.addEventListener('blur', keepChange);
    el.addEventListener('dblclick', () => set(usual(), chosen(), changeSong));
    const say = (value) => {
      const text = WaveKnobs.textOf(knob, value);
      attr(el, 'aria-label', labelOf(ownerOf(group)));
      attr(el, 'aria-valuetext', text);
      titled(el, `${name}: ${text}. ${does}. A double-click: ${WaveKnobs.textOf(knob, usual())}`);
      return text;
    };
    return { now, set, say };
  }

  function knob(group, id, { small = false } = {}) {
    const spec = WaveControls.controlOf(group, id), size = small ? 52 : 62;
    const el = make('div', 'knob', { id: WaveControls.elementOf(group, id), tabIndex: 0 });
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-valuemin', '0');
    el.setAttribute('aria-valuemax', '100');
    const svg = shape('svg', { width: size, height: size, 'aria-hidden': 'true' });
    const way = shape('path', { class: 'way' }), dot = shape('circle', { class: 'dot', r: 4 }), text = shape('text', { x: size / 2, y: size / 2 + 4, 'text-anchor': 'middle' });
    svg.append(shape('path', { class: 'whole', d: WaveCurves.knobShape(size, 0).whole }), way, dot, text);
    el.append(svg, make('span', '', { textContent: spec.name }));
    const { now, set, say } = turns(el, spec);
    draggable(el, (_, where) => {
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

  // A thin slider in a row, between its name and its value.
  function slider(group, id) {
    const spec = WaveControls.controlOf(group, id), label = make('label', 'setting');
    const box = make('input', 'thin', { id: WaveControls.elementOf(group, id), type: 'range', min: 0, max: PLACES, step: 1 }), text = make('span', 'value');
    label.append(make('span', 'setting-name', { textContent: spec.name }), box, text);
    const { now, set, say } = turns(box, spec);
    box.addEventListener('input', () => set(WaveKnobs.valueAt(spec.knob, Number(box.value) / PLACES)));
    box.addEventListener('change', keepChange);
    onShow(() => {
      const value = now();
      if (value === undefined) return;
      const place = String(Math.round(WaveKnobs.placeOf(spec.knob, value) * PLACES));
      if (box.value !== place) box.value = place;
      write(text, say(value));
    });
    return label;
  }

  const row = (className, ...parts) => {
    const el = make('div', className);
    el.append(...parts);
    return el;
  };
  const knobs = (...list) => row('knobs', ...list);

  // ---------- choices and ticks ----------

  // A row of buttons where one is pressed. `options` is { value: [name, what it does] }. `face` can put something
  // else than the name on a button.
  function buttons(className, name, options, now, pick, face) {
    const el = make('div', className), all = new Map();
    el.setAttribute('role', 'group');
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
      for (const [one, button] of all) attr(button, 'aria-pressed', String(one === value));
    });
    return el;
  }

  function choice(group, id, face) {
    const [name, options] = WaveControls.CHOICES[group][id];
    const el = buttons('choice', () => name + ' of ' + ownerOf(group), options, () => valueOf(group, id), (value) => setValue(changeSong, name, chosen(), group, id, value), face);
    el.id = WaveControls.elementOf(group, id);
    return el;
  }

  function tick(group, id) {
    const [name, does] = WaveControls.SWITCHES[group][id];
    const label = make('label', 'check', { title: does }), box = make('input', '', { id: WaveControls.elementOf(group, id), type: 'checkbox' });
    label.append(box, ' ' + name);
    box.addEventListener('change', () => setValue(changeSong, name, chosen(), group, id, box.checked));
    onShow(() => { box.checked = valueOf(group, id) === true; });
    return label;
  }

  // ---------- pictures ----------

  // A picture of a curve, as wide as its card. `draw` gives { curve, handles: { name: [x, y] } (if any), low, area } (curves.js), and is
  // only asked when `from()`, what it depends on, has changed. `drags` is { handle: [its hover text,
  // start] }, where start(where, the width) gives what draggable's does.
  function picture(height, from, draw, drags = {}) {
    let width = 0;
    const svg = shape('svg', { class: 'picture', height, 'aria-hidden': 'true' });
    const area = shape('path', { class: 'area' }), line = shape('path', { class: 'line' });
    svg.append(area, line);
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
      const now = JSON.stringify(from());
      if (now === last || now === undefined || !width) return;
      last = now;
      const { curve, handles = {}, low = 0, filled = true } = draw(), margin = 8;
      const path = WaveCurves.pathOf(curve, width, height, { low, margin });
      line.setAttribute('d', path);
      area.setAttribute('d', filled ? WaveCurves.areaOf(path, width, height) : '');
      for (const [name, [x, y]] of Object.entries(handles)) {
        dots.get(name).setAttribute('cx', String(Math.min(width - margin, Math.max(margin, x * width))));
        dots.get(name).setAttribute('cy', String(height - margin - y * (height - 2 * margin)));
      }
    });
    return svg;
  }

  Object.assign(App, {
    pad, chosen, valueOf, setValue, ownerOf, onShow, collect, draggable, stepOf, endTurn, shape, attr, knob, slider, knobs, settingRow: row, buttons, choice, tick, picture,
  });
})();

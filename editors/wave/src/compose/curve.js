// Compose's automation lane, beside the chosen one: which setting it is about, its curve in this pattern, and what the mouse
// and the keys do to its points. Time goes down, as in the grid, and the value goes across. The rules are
// in automation.js.
/* global WaveApp, WaveAutomation, WaveControls, WaveKnobs, WaveLanes, WaveNotes, WaveSong, WaveCompose, EngineScore */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, write, titled, cutName, make, setStatus, song, at, step, length, track, isKit, pattern, visit, changeSong, tryChange, keepChange, dropChange, wideLane, colour, dpr, headY, perTickY, tickAtY, shownTick, rowAt,
    isRecording, numberBox } = App;
  const { targetOf, pointsOf } = WaveAutomation;
  const { PPQ } = EngineScore;

  const WIDTH = WaveLanes.CURVE, SIDE = 10; // how far from the edges the lowest and the highest value are (px)
  const DOT = 5, NEAR = 10; // how large a point is, and how near one is taken (px)
  const HINT = 'Click to add a point, and drag it: down for later, and right for higher. With Shift held only its value changes. Right click removes one. Double-click, or Enter: its settings';

  const canvas = $('curve'), head = $('curve-head'), list = $('curve-control'), box = $('point-box');
  const c = canvas.getContext('2d');

  // ---------- what it is about ----------

  // The setting whose curve is shown, and the places the curve is in: { pattern, track, id, control, target }.
  function subject() {
    const id = WaveCompose.curveOf(song(), at());
    return { pattern: at().pattern, track: at().track, id, control: WaveControls.controlOfCurve(track(), id), target: targetOf(track(), id) };
  }
  const points = ({ pattern: p, track: t, id } = subject()) => pointsOf(song(), p, t, id);
  const withPoints = (s, { pattern: p, track: t, id }, next) => WaveAutomation.setPoints(s, p, t, id, next);

  // Tries what `out` (automation.js) is. It is one undo step when it is kept, and none when it is as it was.
  function tryPoints(label, about, out) {
    tryChange(label, (s, before) => (WaveAutomation.same(pointsOf(before, about.pattern, about.track, about.id), out.points) ? before : withPoints(s, about, out.points)), { point: out.at });
  }
  function changePoints(label, about, out) {
    if (out.points === points(about)) visit({ point: out.at });
    else changeSong(label, (s) => withPoints(s, about, out.points), { point: out.at });
  }

  // Shows the lane, about this setting of a track. Where it has no curve, the setting itself counts.
  function automate(id, setting) {
    visit({ track: id, automating: true, curves: { ...at().curves, [id]: setting } });
    App.setMode('compose');
    App.showNow();
    canvas.focus();
  }

  const close = () => {
    closePointBox();
    visit({ automating: false });
  };
  $('btn-curve-close').addEventListener('click', close);
  list.addEventListener('change', () => visit({ curves: { ...at().curves, [at().track]: list.value } }));

  // ---------- the picture ----------

  const xOf = (place) => SIDE + place * (WIDTH - 2 * SIDE);
  const placeAt = (x) => Math.min(1, Math.max(0, (x - SIDE) / (WIDTH - 2 * SIDE)));
  const yOf = (tick) => headY() + (tick - shownTick()) * perTickY();
  const spotOf = ({ target }, { tick, value }) => [xOf(WaveAutomation.placeOf(target, value)), yOf(tick)];
  // Those that are played. One after the pattern's end, which has been made shorter, is not shown.
  const shownPoints = ({ pattern: p, track: t, id }) => WaveAutomation.playedOf(song(), p, t, id);
  const MOST_DRAWN = 1000; // points: more than that in view cannot be told apart, and only the line is seen

  // Which of them are between two heights: from the first up to the second.
  const inView = (shown, top, bottom) => [top, bottom].map((y) => WaveAutomation.countBefore(shown, tickAtY(y)));

  let drag = null; // what is being dragged: see pointerdown
  let mouse = null; // where the pointer is over it: { x, y }

  // The line, worked out once for each list of points.
  let line = { points: null, target: null, length: 0, list: [] };
  function lineOf({ target }, shown, whole) {
    if (line.points !== whole || line.length !== length() || line.key !== target.holder || line.name !== target.key) {
      line = { points: whole, length: length(), key: target.holder, name: target.key, list: WaveAutomation.lineOf(target, shown, length()) };
    }
    return line.list;
  }

  function drawCurve() {
    if (canvas.hidden) return;
    const about = subject(), { target, control } = about, whole = points(about), shown = shownPoints(about), height = canvas.clientHeight, tint = colour('track-' + track().colour);
    const wide = Math.round(WIDTH * dpr()), high = Math.max(1, Math.round(height * dpr()));
    if (canvas.width !== wide || canvas.height !== high) {
      canvas.width = wide;
      canvas.height = high;
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = colour('bg');
    c.fillRect(0, 0, wide, high);
    c.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    const top = Math.max(0, Math.round(yOf(0))), bottom = Math.min(height, Math.round(yOf(length())));
    c.fillStyle = colour('panel');
    c.fillRect(0, top, WIDTH, Math.max(0, bottom - top));
    for (const { y, what } of App.rowsInView()) {
      c.fillStyle = colour('grid-' + what);
      c.fillRect(0, y, WIDTH, 1);
    }
    c.strokeStyle = tint;
    c.lineWidth = 2;
    c.save();
    c.beginPath();
    c.rect(0, top, WIDTH, Math.max(0, bottom - top));
    c.clip();
    c.beginPath();
    if (shown.length) {
      // From the last of it above what is seen to the first of it below.
      const all = lineOf(about, shown, whole), tickOf = ([tick]) => tick;
      const from = Math.max(0, WaveAutomation.countBefore(all, tickAtY(-1), tickOf) - 1), to = Math.min(all.length, WaveAutomation.countBefore(all, tickAtY(height + 1), tickOf) + 1);
      for (const [place, y] of WaveAutomation.thinned(all, from, to, yOf(0), perTickY())) c.lineTo(xOf(place), y);
    } else {
      // There is no curve: what the setting is counts.
      const x = xOf(WaveAutomation.placeOf(target, target.holder[target.key]));
      c.setLineDash([3, 5]);
      c.moveTo(x, top);
      c.lineTo(x, bottom);
    }
    c.stroke();
    c.setLineDash([]);
    c.restore();
    const near = drag ? drag.at : mouse ? hitAt(mouse.x, mouse.y) : -1, { point } = at();
    const [from, to] = inView(shown, -DOT - 2, height + DOT + 2), all = to - from <= MOST_DRAWN;
    for (let i = from; i < to; i++) {
      const one = shown[i], [x, y] = spotOf(about, one);
      if (!all && i !== point) continue;
      c.fillStyle = colour('text');
      if (one.step) c.fillRect(x - DOT, y - DOT, 2 * DOT, 2 * DOT); // a square: the value stays
      else {
        c.beginPath();
        c.arc(x, y, DOT, 0, 2 * Math.PI);
        c.fill();
      }
      if (i !== point) continue;
      c.strokeStyle = colour('accent');
      c.strokeRect(x - DOT - 3, y - DOT - 3, 2 * DOT + 6, 2 * DOT + 6);
    }
    c.fillStyle = colour('playhead');
    c.fillRect(0, headY() - 1, WIDTH, isRecording() ? 4 : 2);
    const said = near >= 0 && near < shown.length ? near : point;
    if (said !== null && said < shown.length) drawValue(about, shown[said], WaveKnobs.textOf(control.knob, shown[said].value));
    if (isShown()) {
      c.strokeStyle = colour('accent');
      c.strokeRect(1, 1, WIDTH - 2, height - 2);
    }
  }

  // What a point's value is, beside it, on the side where there is more room.
  function drawValue(about, one, text) {
    const [x, y] = spotOf(about, one);
    c.font = '12px ' + colour('font');
    const width = c.measureText(text).width + 8, left = x > WIDTH / 2 ? x - DOT - 6 - width : x + DOT + 6, from = Math.max(1, Math.min(WIDTH - width - 1, left));
    c.fillStyle = colour('field');
    c.fillRect(from, y - 10, width, 20);
    c.fillStyle = colour('text');
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(text, from + 4, y + 1);
    c.textBaseline = 'alphabetic';
  }

  // ---------- the mouse ----------

  function hitAt(x, y, about = subject()) {
    const shown = shownPoints(about), [from, to] = inView(shown, y - NEAR, y + NEAR);
    const near = WaveAutomation.hit(shown.slice(from, to).map((one) => spotOf(about, one)), x, y, NEAR);
    return near < 0 ? -1 : from + near;
  }
  const valueAt = ({ control }, x) => WaveKnobs.valueAt(control.knob, placeAt(x));
  // The upper half of a point on the first row lies above the pattern.
  const isInside = (tick) => tick >= -step() / 2 && tick < length();
  // The nearest row (or with `free` the tick itself), which is never past the last one.
  const rowNear = (tick, free) => Math.max(0, Math.min(free ? length() - 1 : WaveCompose.rowFrom(length() - 1, 0, step(), length()), WaveNotes.roundTo(tick, step(), free)));

  canvas.addEventListener('pointerdown', (ev) => {
    if (state.busy || drag) return;
    const { offsetX: x, offsetY: y } = ev, pressed = hitAt(x, y); // as it is seen
    App.endTake();
    keepChange();
    closePointBox(); // what has been typed there is used, and from here on this is about the points as they are then
    setByKeys(false);
    const about = subject(), from = points(about), here = pressed >= 0 ? pressed : hitAt(x, y, about);
    if (ev.button === 2 && here >= 0) changePoints('Remove point', about, WaveAutomation.remove(from, here));
    if (ev.button !== 0) return;
    const tick = tickAtY(y);
    if (here < 0 && !isInside(tick)) return;
    canvas.setPointerCapture(ev.pointerId);
    if (here >= 0) {
      const [px, py] = spotOf(about, from[here]);
      drag = { id: ev.pointerId, about, label: 'Move point', base: from, at: here, dx: px - x, dy: py - y, x, y, moved: false };
      visit({ point: here });
      return;
    }
    const out = WaveAutomation.add(from, rowNear(tick, ev.altKey), valueAt(about, x));
    tryPoints('Add point', about, out);
    if (points(about).length !== out.points.length) return; // there are too many
    drag = { id: ev.pointerId, about, label: 'Add point', base: out.points, at: out.at, dx: 0, dy: 0, x, y, moved: false };
  });

  canvas.addEventListener('pointermove', (ev) => {
    const { offsetX: x, offsetY: y } = ev;
    if (!drag) {
      mouse = { x, y };
      const here = hitAt(x, y), cursor = here >= 0 ? 'move' : isInside(tickAtY(y)) ? 'crosshair' : 'default';
      if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
      App.drawCompose();
      return;
    }
    if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 4) return; // a hand is never quite still
    drag.moved = true;
    const { about, label, base, at: i, dx, dy } = drag, value = valueAt(about, x + dx);
    const tick = ev.shiftKey ? base[i].tick : WaveNotes.roundTo(tickAtY(y + dy), step(), ev.altKey);
    tryPoints(label, about, WaveAutomation.move(base, i, tick, value, length()));
  });

  // Ends a drag, and keeps or takes back what it did. Gives whether there was one.
  function endCurve(keep) {
    if (!drag) return false;
    drag = null;
    if (keep) keepChange();
    else dropChange();
    App.drawCompose();
    return true;
  }
  canvas.addEventListener('pointerup', (ev) => { if (drag && ev.pointerId === drag.id) endCurve(true); });
  canvas.addEventListener('pointercancel', () => endCurve(false));
  canvas.addEventListener('lostpointercapture', () => endCurve(true));
  canvas.addEventListener('pointerleave', () => {
    mouse = null;
    App.drawCompose();
  });
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
  // A double-click whose first click added the point is not for its settings.
  let added = null; // the click that did: { timeStamp, clientX, clientY }
  canvas.addEventListener('pointerdown', ({ timeStamp, clientX, clientY }) => { if (drag && drag.label === 'Add point') added = { timeStamp, clientX, clientY }; });
  canvas.addEventListener('dblclick', (ev) => {
    const isOfAdded = added && ev.timeStamp - added.timeStamp < 500 && Math.hypot(ev.clientX - added.clientX, ev.clientY - added.clientY) < 5;
    if (!isOfAdded && at().point !== null && hitAt(ev.offsetX, ev.offsetY) === at().point) openPointBox();
  });

  // ---------- the keys ----------

  // The keyboard works here when it came with Tab or with a key that is for it, as in the grid.
  let byKeys = false;
  function setByKeys(on) {
    byKeys = on;
    App.drawCompose();
  }
  const isHere = () => document.activeElement === canvas;
  const isShown = () => byKeys && isHere();
  canvas.addEventListener('focus', () => {
    setByKeys(canvas.matches(':focus-visible'));
    showCurve();
  });
  canvas.addEventListener('blur', () => setByKeys(false));

  const atPlayhead = () => points().findIndex(({ tick }) => tick === rowAt());
  const chosen = () => (at().point === null ? atPlayhead() : at().point);

  // The chosen point goes, or with none the playhead. All the repeats of a key are one undo step (commands.js).
  function moveBy(rows) {
    const { point } = at(), about = subject(), from = points(about);
    if (point === null) {
      visit({ tick: WaveCompose.rowFrom(at().tick, rows, step(), length()) });
      return;
    }
    const { tick, value } = from[point];
    tryPoints('Move point', about, WaveAutomation.move(from, point, tick + rows * step(), value, length()));
  }
  function valueBy(way, page) {
    const i = chosen(), about = subject(), from = points(about);
    if (i < 0) none();
    else tryPoints('Change value', about, WaveAutomation.change(from, i, { value: WaveKnobs.stepped(about.control.knob, from[i].value, way, page) }));
  }
  const none = () => setStatus('There is no point at the playhead. Press Insert to add one.');

  // What Compose's keys do here (keys.js).
  const CURVE_DOES = {
    earlier: () => moveBy(-1),
    later: () => moveBy(1),
    lower: () => valueBy(-1, false),
    higher: () => valueBy(1, false),
    octaveLower: () => valueBy(-1, true),
    octaveHigher: () => valueBy(1, true),
    put() {
      const about = subject(), from = points(about), there = atPlayhead(), { target } = about;
      if (there >= 0) {
        changePoints('Remove point', about, WaveAutomation.remove(from, there));
        return;
      }
      const value = WaveAutomation.valueAt(target, from, rowAt(), length());
      changePoints('Add point', about, WaveAutomation.add(from, rowAt(), value === null ? target.holder[target.key] : WaveKnobs.valueAt(about.control.knob, WaveAutomation.placeOf(target, value))));
    },
    chooseMore() {
      const there = atPlayhead();
      if (there < 0) none();
      else visit({ point: at().point === there ? null : there });
    },
    delete() {
      const i = chosen(), about = subject();
      if (i < 0) none();
      else changePoints('Remove point', about, WaveAutomation.remove(points(about), i));
    },
    noteBox() {
      const i = chosen();
      if (i < 0) {
        none();
        return;
      }
      visit({ point: i });
      openPointBox();
    },
  };
  for (const name of ['shorter', 'longer', 'selectAll', 'copy', 'cut', 'paste', 'duplicate', 'quantize', 'sample']) CURVE_DOES[name] = () => setStatus('That is for notes, and the keyboard is in the automation lane. F6 goes to the notes.');

  // Gives whether the key was for the curve.
  function curveKey(act) {
    if (!isHere() || !Object.hasOwn(CURVE_DOES, act)) return false;
    setByKeys(true);
    CURVE_DOES[act]();
    return true;
  }

  // ---------- a point's settings ----------

  const stays = $('point-step');
  function openPointBox() {
    box.hidden = false;
    App.showCompose();
    App.showNow(); // before it has the keyboard: then it keeps what is in it
    $('point-value').focus();
    $('point-value').select();
  }

  // Gives whether it was open.
  function closePointBox() {
    if (box.hidden) return false;
    const inside = box.contains(document.activeElement);
    if (inside) document.activeElement.blur(); // what has been typed is used
    box.hidden = true;
    keepChange();
    if (inside) canvas.focus();
    return true;
  }

  const pointNow = () => points()[at().point];
  const change = (label, values) => { if (pointNow()) changePoints(label, subject(), WaveAutomation.change(points(), at().point, values)); };
  const knobNow = () => subject().control.knob;
  numberBox('point-value', () => subject().control.name, () => (pointNow() ? WaveKnobs.textOf(knobNow(), pointNow().value) : ''), (value) => change('Change value', { value }), closePointBox, {
    parse: ({ value }) => WaveKnobs.parse(knobNow(), value),
    wrong: ({ value }) => (WaveKnobs.unclear(knobNow(), value) ? ': type ' + WaveKnobs.unclear(knobNow(), value) : ' can be from ' + WaveKnobs.rangeText(knobNow())) + '.',
  });
  stays.addEventListener('change', () => change('Stay', { step: stays.checked }));
  $('btn-point-delete').addEventListener('click', () => {
    const about = subject(), { point } = at();
    closePointBox();
    changePoints('Remove point', about, WaveAutomation.remove(points(about), point));
  });
  $('btn-curve-delete').addEventListener('click', () => {
    const about = subject(), { control, pattern: p, track: t, id } = about;
    closePointBox();
    if (changeSong('Remove curve', (s) => WaveAutomation.setPoints(s, p, t, id, []))) setStatus('Removed the curve for ' + control.name + ' in ' + pattern().name + '. Undo brings it back (Ctrl+Z)');
  });
  $('btn-point-done').addEventListener('click', closePointBox);

  function placeBox(lane) {
    const left = $('ruler').clientWidth + lane.curve.x - $('lanes').scrollLeft, right = left + WIDTH + 8, size = box.offsetWidth;
    box.style.left = Math.max(8, right + size + 8 <= $('lane-area').clientWidth ? right : left - size - 8) + 'px';
    box.style.top = $('grid').offsetTop + headY() + 18 + 'px';
  }

  // ---------- showing it ----------

  // The settings to choose from, with a mark where there is a curve: a full one when it is in this pattern.
  let listed = '';
  function showChoices({ id }) {
    const curves = WaveAutomation.idsOf(song(), at().track), here = new Set(WaveAutomation.idsIn(song(), at().pattern, at().track));
    const pad = isKit() ? WaveSong.padsOf(track())[at().key].id : null;
    const groups = WaveControls.automatable(track(), { pad, curves: [...curves, id] });
    const now = JSON.stringify(groups.map(({ of, controls }) => [of, ...controls.map((one) => [one.id, one.name, here.has(one.id), curves.includes(one.id)])]));
    if (now !== listed) {
      listed = now;
      list.replaceChildren(...groups.map(({ of, controls }) => {
        const group = make('optgroup', '', { label: of });
        group.append(...controls.map((one) => new Option((here.has(one.id) ? '● ' : curves.includes(one.id) ? '○ ' : '') + one.name, one.id)));
        return group;
      }));
    }
    list.value = id;
    // Which part of the sound, which drum or which effect it is in: many have settings with the same name.
    cutName($('curve-of'), groups.find(({ controls }) => controls.some((one) => one.id === id)).of);
  }

  function showCurve() {
    const lane = wideLane(), { curve } = lane;
    for (const el of [canvas, head]) {
      el.hidden = !curve;
      if (curve) el.style.left = curve.x + 'px';
    }
    if (!curve) {
      closePointBox();
      return;
    }
    const about = subject(), { control, target } = about, [low, high] = target.range, names = WaveAutomation.patternsWith(song(), about.track, about.id);
    head.style.setProperty('--track', `var(--track-${track().colour})`);
    showChoices(about);
    list.disabled = state.busy;
    titled(list, control.full + '. ' + (names.length ? 'It has a curve in ' + WaveSong.fewNames(names) : 'It has no curve yet') + '. Choose what the curve changes. ● has a curve in this pattern, and ○ in another one');
    write($('curve-low'), WaveKnobs.shortOf(control.knob, low));
    write($('curve-high'), WaveKnobs.shortOf(control.knob, high));
    titled(canvas, control.full + '. ' + (points(about).length ? '' : 'There is no curve here, so it stays as it is set. ') + HINT);
    canvas.setAttribute('aria-label', 'Automation of ' + control.full + ' in ' + track().name);
    const one = pointNow();
    if (!one) closePointBox();
    if (!box.hidden) {
      write($('point-name'), control.full);
      stays.checked = !!one.step;
      placeBox(lane);
    }
    sayPoint(about);
  }

  // The chosen point, or what is at the playhead, for those who do not see the curve.
  function sayPoint({ control, target }) {
    if (!isHere()) return;
    const i = chosen(), all = points(), place = (tick) => WaveLanes.spokenPlace(tick, song().beatsPerBar, PPQ, step()), text = (value) => WaveKnobs.textOf(control.knob, value);
    const value = i < 0 ? WaveAutomation.valueAt(target, all, rowAt(), length()) : all[i].value;
    write($('curve-text'), i < 0 ? place(rowAt()) + ', no point' + (value === null ? '' : ', the curve is at ' + text(value))
      : text(value) + ' at ' + place(all[i].tick) + (all[i].step ? ', stays until the next point' : '') + (i === at().point ? ', chosen' : ''));
  }

  Object.assign(App, { automate, drawCurve, showCurve, endCurve, curveKey, closePointBox });
})();

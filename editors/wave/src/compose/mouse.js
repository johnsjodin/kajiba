// The mouse in Compose: drawing, moving and choosing notes, the wheel, and the keyboard above the lanes.
/* global WaveApp, WaveLanes, WaveNotes, WaveCompose, WaveTyping */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, titled, song, at, step, length, track, isKit, notes, drawnNotes, visit, keepChange, dropChange, changeNotes, tryNotes, endTake, noteOn, noteOff, lanes, holdLanes,
    letLanesGo, setLow, setRows, drawCompose, perTickY, tickAtY, isPlaying } = App;

  const MOUSE = 1000; // the id of the note that is heard, after those of the keys (typing.js)
  const EDGE = 6; // how near a note's end is its end (px), at most a third of it
  const FULL = 120; // how far one drags from silent to full strength (px)
  const DOUBLE = 500; // the second click of a double-click comes within this (ms)
  const KIT_HINT = 'Click: add a hit, or remove it. Drag one to move it, or up and down with Shift held to change its strength. Choose it with Ctrl and a click, then press Enter for its settings';
  const HINT = 'Click: add a note. Drag one to move it, or its lower edge to change its length. Right click: remove it. Double-click, or Enter: its settings';

  const grid = $('grid'), keyboard = $('keyboard');
  let drag = null; // what is being dragged: see the parts of pointerdown
  let mouse = null; // where the pointer is over the grid, and the keys that are held: { offsetX, offsetY, ctrlKey, altKey, shiftKey }
  let cameTo = null; // the click that chose the lane: { timeStamp, clientX, clientY }
  let added = -Infinity; // when a click last added a note (ms)
  let heard = null; // the key that is heard

  function hear(key, strength) {
    if (key === heard) return;
    heard = key;
    if (key === null) noteOff(MOUSE);
    else noteOn(MOUSE, key, strength);
  }

  // What is under the pointer: the lane, and in the wide one the keys, the tick and the note.
  function under(ev) {
    const { offsetX: x, offsetY: y } = ev;
    const lane = lanes().find((one) => x >= one.x && x < one.x + one.width);
    if (!lane) return null;
    const keys = WaveLanes.keysAt(lane.keys, x - lane.x), tick = tickAtY(y);
    const hit = lane.wide ? WaveNotes.hit(drawnNotes(), tick, keys) : -1;
    const { x: at1, width } = lane.keys[lane.keys.length - 1];
    const inside = tick >= 0 && tick < length() && (!lane.kit || x - lane.x < at1 + width); // a small kit's columns do not take all of its lane
    if (hit < 0) return { lane, x, y, tick, key: keys[0], hit, inside, atEnd: false };
    const note = drawnNotes()[hit], size = note.length * perTickY();
    const left = (WaveNotes.endOf(note) - tick) * perTickY();
    return { lane, x, y, tick, key: note.key, hit, inside, atEnd: left <= Math.min(EDGE, size / 3) && (!lane.kit || note.repeat > 1) };
  }

  // A drum of the chosen kit, with the key that plays it.
  function drumName(place) {
    const letter = state.piano ? WaveTyping.labelOfPad(place, at().firstPad) : '';
    return App.keyName(place) + (letter && ', key ' + letter);
  }

  // Where a click would put a note, as the grid is now (or null), and the pointer that says what it would
  // do. Worked out each time the grid is drawn, since it also rolls under a mouse that stands still.
  function pointedAt() {
    if (drag || !mouse) return null;
    const where = under(mouse), { ctrlKey, altKey, shiftKey } = mouse;
    const cursor = !where || (where.lane.wide && !where.inside && where.hit < 0) ? 'default'
      : !where.lane.wide ? 'pointer' : where.hit < 0 || ctrlKey ? 'crosshair' : shiftKey ? 'ns-resize' : where.atEnd ? 'row-resize' : 'move';
    if (grid.style.cursor !== cursor) grid.style.cursor = cursor;
    const drum = where && where.lane.wide && where.lane.kit && (where.inside || where.hit >= 0) ? drumName(where.key) + '. ' : '';
    titled(grid, !where || where.lane.wide ? (isKit() ? drum + KIT_HINT : HINT) : where.lane.track.name + ': click to make its lane the wide one');
    const free = !!where && where.lane.wide && where.hit < 0 && where.inside && !ctrlKey;
    return free ? { key: where.key, start: WaveNotes.floorTo(where.tick, step(), altKey) } : null;
  }

  // The key (or pad) of the wide lane's column under the pointer, also over a note and while it drags. Null elsewhere.
  function pointedKey() {
    const where = mouse && under(mouse);
    return where && where.lane.wide ? where.key : null;
  }

  function point(ev) {
    mouse = ev && { offsetX: ev.offsetX, offsetY: ev.offsetY, ctrlKey: ev.ctrlKey, altKey: ev.altKey, shiftKey: ev.shiftKey };
    drawCompose();
  }

  // ---------- the grid ----------

  grid.addEventListener('pointerdown', (ev) => {
    const where = under(ev);
    if (!where || state.busy || drag) return;
    endTake();
    keepChange();
    App.closeNoteBox();
    App.closePointBox();
    if (!where.lane.wide) {
      if (ev.button !== 0) return;
      visit({ track: where.lane.id });
      cameTo = { timeStamp: ev.timeStamp, clientX: ev.clientX, clientY: ev.clientY };
      return;
    }
    // The second click of a double-click on a narrow lane, which is the wide one now, adds nothing.
    if (cameTo && ev.timeStamp - cameTo.timeStamp < DOUBLE && Math.hypot(ev.clientX - cameTo.clientX, ev.clientY - cameTo.clientY) < 5) return;
    if (ev.button === 2 && where.hit >= 0) changeNotes('Remove note', (list) => WaveNotes.remove(list, [where.hit]));
    if (ev.button !== 0 || (where.hit < 0 && !where.inside && !ev.ctrlKey)) return;
    grid.setPointerCapture(ev.pointerId);
    holdLanes();
    drag = { x: where.x, y: where.y, id: ev.pointerId, hit: where.hit, moved: false, removes: where.lane.kit && where.hit >= 0 && !ev.ctrlKey && !ev.shiftKey };
    if (ev.ctrlKey) {
      Object.assign(drag, { kind: 'choose', tick: where.tick, key: where.key, tick1: where.tick, x1: where.x });
    } else if (where.hit < 0) {
      draw(where, ev);
      added = ev.timeStamp;
    } else {
      const { chosen } = at(), note = notes()[where.hit];
      Object.assign(drag, { kind: ev.shiftKey ? 'strength' : where.atEnd ? 'length' : 'move', list: notes(), chosen: chosen.includes(where.hit) ? chosen : [where.hit] });
      visit({ chosen: drag.chosen, key: note.key, ...(isKit() ? {} : { noteLength: note.length }) });
      hear(note.key, note.strength);
    }
  });

  // A new note, as long as the last one. It can be moved at once.
  function draw(where, ev) {
    const start = WaveNotes.floorTo(where.tick, step(), ev.altKey);
    const out = WaveNotes.add(notes(), { start, length: App.noteLength(), key: where.key, strength: WaveNotes.USUAL });
    tryNotes('Add note', out);
    if (notes().length === out.notes.length) {
      Object.assign(drag, { kind: 'move', label: 'Add note', hit: out.chosen[0], list: out.notes, chosen: out.chosen });
      goAlong({ key: where.key });
      hear(where.key, WaveNotes.USUAL);
    } else {
      drag.kind = 'none'; // there are too many
    }
  }

  // The cursor goes along with a drag, which is not kept yet.
  function goAlong(change) { state.work.at = WaveCompose.settle(song(), at(), change); }

  // Each part of the drag is worked out from what the notes were when it began.
  const DRAGS = {
    move(ev, ticks) {
      const key = WaveLanes.keyAt(App.wideLane().keys, ev.offsetX - App.wideLane().x), from = drag.list[drag.hit];
      const out = WaveNotes.move(drag.list, drag.chosen, WaveNotes.roundTo(ticks, step(), ev.altKey), drag.overKey ? key - from.key : 0, length(), WaveCompose.highestKey(track()));
      tryNotes(drag.label || 'Move notes', out);
      const { key: now, strength } = out.notes[drag.hit];
      goAlong({ key: now });
      hear(now, strength);
    },
    length(ev, ticks) {
      const end = WaveNotes.endOf(drag.list[drag.hit]);
      const out = WaveNotes.stretch(drag.list, drag.chosen, WaveNotes.roundTo(end + ticks, step(), ev.altKey) - end, ev.altKey ? 1 : Math.min(step(), drag.list[drag.hit].length));
      tryNotes('Change length', out);
      if (!isKit()) goAlong({ noteLength: out.notes[drag.hit].length });
    },
    strength(ev) {
      tryNotes('Change strength', WaveNotes.stronger(drag.list, drag.chosen, (drag.y - ev.offsetY) / FULL));
    },
    choose(ev) {
      drag.x1 = ev.offsetX;
      drag.tick1 = tickAtY(ev.offsetY);
      const { keys, x } = App.wideLane(), ends = [drag.key, WaveLanes.keyAt(keys, ev.offsetX - x)];
      goAlong({ chosen: WaveNotes.within(drawnNotes(), Math.min(drag.tick, drag.tick1), Math.max(drag.tick, drag.tick1), Math.min(...ends), Math.max(...ends)) });
      drawCompose();
    },
    none() {},
  };

  grid.addEventListener('pointermove', (ev) => {
    if (!drag) {
      point(ev);
      return;
    }
    const dx = ev.offsetX - drag.x, dy = ev.offsetY - drag.y;
    // A hand is never quite still: a click is not a drag, and a note is not moved to another key by one.
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    const key = WaveLanes.keysAt(App.wideLane().keys, drag.x - App.wideLane().x), here = WaveLanes.keysAt(App.wideLane().keys, ev.offsetX - App.wideLane().x);
    drag.overKey = drag.overKey || key[0] !== here[0];
    DRAGS[drag.kind](ev, dy / perTickY());
  });

  // Ends a drag, and keeps or takes back what it did. `clicked`: the button came up.
  function endDrag(keep, clicked = false) {
    if (!drag) return;
    const { kind, hit, moved, removes } = drag;
    drag = null;
    hear(null);
    if (keep) keepChange();
    else dropChange();
    letLanesGo();
    if (!clicked || moved) return;
    // A click turns a hit off, as it turns it on.
    if (removes) {
      changeNotes('Remove hit', (list) => WaveNotes.remove(list, [hit]));
      return;
    }
    // A click: on one of the chosen notes it chooses only that one, and with Ctrl it adds it or takes it away.
    const { chosen } = at();
    if (kind === 'choose') visit({ chosen: hit < 0 ? [] : chosen.includes(hit) ? chosen.filter((i) => i !== hit) : [...chosen, hit] });
    else if (hit >= 0) visit({ chosen: isKit() ? [] : [hit] });
  }

  grid.addEventListener('pointerup', (ev) => { if (drag && ev.pointerId === drag.id) endDrag(true, true); });
  grid.addEventListener('pointercancel', () => endDrag(false));
  grid.addEventListener('lostpointercapture', () => endDrag(true));
  grid.addEventListener('pointerleave', (ev) => { if (!drag) point(null); });
  grid.addEventListener('contextmenu', (ev) => ev.preventDefault());
  // Not for a note that the first of the two clicks added.
  grid.addEventListener('dblclick', (ev) => {
    const where = under(ev);
    if (where && where.lane.wide && !where.lane.kit && where.hit >= 0 && ev.timeStamp - added > DOUBLE) App.openNoteBox();
  });

  // Stops a drag, and takes back what it did. Gives whether there was one.
  function cancelDrag() {
    if (!drag) return false;
    endDrag(false);
    return true;
  }

  // ---------- the wheel ----------

  $('lane-area').addEventListener('wheel', (ev) => {
    if (ev.target.closest('.small-box') || state.busy) return;
    ev.preventDefault();
    const delta = ev.deltaY || ev.deltaX;
    if (ev.ctrlKey) setRows(WaveLanes.rowsNext(state.rows, delta > 0 ? -1 : 1));
    else if (ev.target === keyboard) setLow(App.wideLane().low + (delta > 0 ? 12 : -12));
    else if (ev.shiftKey) $('lanes').scrollLeft += delta;
    else if (!isPlaying()) visit({ tick: WaveCompose.rowFrom(at().tick, WaveCompose.rowsOfWheel(delta), step(), length()) });
  }, { passive: false });

  // ---------- the keyboard ----------

  let keys = null; // what is held there: { x, low, width (of an octave) }

  keyboard.addEventListener('pointerdown', (ev) => {
    const lane = lanes().find((one) => ev.offsetX >= one.x && ev.offsetX < one.x + one.width);
    if (!lane || ev.button !== 0 || state.busy) return;
    if (!lane.wide) {
      visit({ track: lane.id });
      return;
    }
    keyboard.setPointerCapture(ev.pointerId);
    // Below the black keys there are only white ones. A kit has no octaves to drag to.
    const there = ev.offsetY < keyboard.clientHeight * 0.6 ? lane.keys : lane.keys.filter((key) => !key.black);
    const white = lane.keys.find((key) => !key.black).width;
    keys = { x: ev.offsetX, low: lane.low, width: lane.kit ? Infinity : white * 7 };
    const key = WaveLanes.keyAt(there, ev.offsetX - lane.x);
    visit({ key });
    hear(key, WaveNotes.USUAL);
  });
  const KEYS_HINT = 'The keys of each lane, with the letters that play them. Click one to hear it. Drag sideways, or use the wheel, for other octaves';
  keyboard.addEventListener('pointermove', (ev) => {
    const lane = lanes().find((one) => ev.offsetX >= one.x && ev.offsetX < one.x + one.width);
    titled(keyboard, !lane || (lane.wide && !lane.kit) ? KEYS_HINT : !lane.wide ? lane.track.name + ': click to make its lane the wide one'
      : drumName(WaveLanes.keyAt(lane.keys, ev.offsetX - lane.x)) + ': click to hear it');
    if (!keys) return;
    const octaves = Math.round((keys.x - ev.offsetX) / keys.width);
    if (octaves || heard === null) {
      hear(null);
      setLow(keys.low + octaves * 12);
    }
  });
  for (const what of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    keyboard.addEventListener(what, () => {
      keys = null;
      if (!drag) hear(null);
    });
  }

  // For the grid's picture: the box that is drawn to choose notes.
  const drawnBox = () => (drag && drag.kind === 'choose' && drag.moved ? { x0: drag.x, x1: drag.x1, tick0: drag.tick, tick1: drag.tick1 } : null);

  Object.assign(App, { pointedAt, pointedKey, drawnBox, endDrag, cancelDrag });
})();

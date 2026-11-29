// The mouse in Compose: drawing, moving and choosing notes, the wheel, and the keyboard above the lanes.
/* global WaveApp, WaveLanes, WaveNotes, WaveCompose */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, song, at, step, length, notes, visit, keepChange, dropChange, changeNotes, tryNotes, endTake, noteOn, noteOff, lanes, holdLanes,
    letLanesGo, setLow, setRows, drawCompose, perTickY, tickAtY, isPlaying } = App;

  const MOUSE = 1000; // the id of the note that is heard, after those of the keys (typing.js)
  const EDGE = 6; // how near a note's end is its end (px), at most a third of it
  const FULL = 120; // how far one drags from silent to full strength (px)

  const grid = $('grid'), keyboard = $('keyboard');
  let drag = null; // what is being dragged: see the parts of pointerdown
  let pointed = null; // where a click would put a note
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
    const hit = lane.wide ? WaveNotes.hit(notes(), tick, keys) : -1;
    const inside = tick >= 0 && tick < length();
    if (hit < 0) return { lane, x, y, tick, key: keys[0], hit, inside, atEnd: false };
    const note = notes()[hit], size = note.length * perTickY();
    const left = (WaveNotes.endOf(note) - tick) * perTickY();
    return { lane, x, y, tick, key: note.key, hit, inside, atEnd: left <= Math.min(EDGE, size / 3) };
  }

  function point(where, ev) {
    const free = !!where && where.lane.wide && where.hit < 0 && where.inside && !ev.ctrlKey;
    pointed = free ? { key: where.key, start: WaveNotes.floorTo(where.tick, step(), ev.altKey) } : null;
    grid.style.cursor = !where || (where.lane.wide && !where.inside && where.hit < 0) ? 'default'
      : !where.lane.wide ? 'pointer' : where.hit < 0 || ev.ctrlKey ? 'crosshair' : ev.shiftKey ? 'ns-resize' : where.atEnd ? 'row-resize' : 'move';
    grid.title = where && !where.lane.wide ? where.lane.track.name + ': click to make its lane the wide one' : '';
    drawCompose();
  }

  // ---------- the grid ----------

  grid.addEventListener('pointerdown', (ev) => {
    const where = under(ev);
    if (!where || state.busy || drag) return;
    endTake();
    keepChange();
    App.closeNoteBox();
    if (!where.lane.wide) {
      if (ev.button === 0) visit({ track: where.lane.id });
      return;
    }
    if (ev.button === 2 && where.hit >= 0) changeNotes('Remove note', (list) => WaveNotes.remove(list, [where.hit]));
    if (ev.button !== 0 || (where.hit < 0 && !where.inside && !ev.ctrlKey)) return;
    grid.setPointerCapture(ev.pointerId);
    holdLanes();
    drag = { x: where.x, y: where.y, id: ev.pointerId, hit: where.hit, moved: false };
    if (ev.ctrlKey) {
      Object.assign(drag, { kind: 'choose', tick: where.tick, key: where.key, tick1: where.tick, x1: where.x });
    } else if (where.hit < 0) {
      draw(where, ev);
    } else {
      const { chosen } = at(), note = notes()[where.hit];
      Object.assign(drag, { kind: ev.shiftKey ? 'strength' : where.atEnd ? 'length' : 'move', list: notes(), chosen: chosen.includes(where.hit) ? chosen : [where.hit] });
      visit({ chosen: drag.chosen, key: note.key, noteLength: note.length });
      hear(note.key, note.strength);
    }
    point(null, ev);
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
      const out = WaveNotes.move(drag.list, drag.chosen, WaveNotes.roundTo(ticks, step(), ev.altKey), drag.overKey ? key - from.key : 0, length());
      tryNotes(drag.label || 'Move notes', out);
      const { key: now, strength } = out.notes[drag.hit];
      goAlong({ key: now });
      hear(now, strength);
    },
    length(ev, ticks) {
      const end = WaveNotes.endOf(drag.list[drag.hit]);
      const out = WaveNotes.stretch(drag.list, drag.chosen, WaveNotes.roundTo(end + ticks, step(), ev.altKey) - end, ev.altKey ? 1 : Math.min(step(), drag.list[drag.hit].length));
      tryNotes('Change length', out);
      goAlong({ noteLength: out.notes[drag.hit].length });
    },
    strength(ev) {
      tryNotes('Change strength', WaveNotes.stronger(drag.list, drag.chosen, (drag.y - ev.offsetY) / FULL));
    },
    choose(ev) {
      drag.x1 = ev.offsetX;
      drag.tick1 = tickAtY(ev.offsetY);
      const { keys, x } = App.wideLane(), ends = [drag.key, WaveLanes.keyAt(keys, ev.offsetX - x)];
      goAlong({ chosen: WaveNotes.within(notes(), Math.min(drag.tick, drag.tick1), Math.max(drag.tick, drag.tick1), Math.min(...ends), Math.max(...ends)) });
      drawCompose();
    },
    none() {},
  };

  grid.addEventListener('pointermove', (ev) => {
    if (!drag) {
      point(under(ev), ev);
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
    const { kind, hit, moved } = drag;
    drag = null;
    hear(null);
    if (keep) keepChange();
    else dropChange();
    letLanesGo();
    if (!clicked || moved) return;
    // A click: on one of the chosen notes it chooses only that one, and with Ctrl it adds it or takes it away.
    const { chosen } = at();
    if (kind === 'choose') visit({ chosen: hit < 0 ? [] : chosen.includes(hit) ? chosen.filter((i) => i !== hit) : [...chosen, hit] });
    else if (hit >= 0) visit({ chosen: [hit] });
  }

  grid.addEventListener('pointerup', (ev) => { if (drag && ev.pointerId === drag.id) endDrag(true, true); });
  grid.addEventListener('pointercancel', () => endDrag(false));
  grid.addEventListener('lostpointercapture', () => endDrag(true));
  grid.addEventListener('pointerleave', (ev) => { if (!drag) point(null, ev); });
  grid.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // Stops a drag, and takes back what it did. Gives whether there was one.
  function cancelDrag() {
    if (!drag) return false;
    endDrag(false);
    return true;
  }

  // ---------- the wheel ----------

  $('lane-area').addEventListener('wheel', (ev) => {
    if (ev.target.closest('#note-box') || state.busy) return;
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
    // Below the black keys there are only white ones.
    const there = ev.offsetY < keyboard.clientHeight * 0.6 ? lane.keys : lane.keys.filter((key) => !key.black);
    const white = lane.keys.find((key) => !key.black).width;
    keys = { x: ev.offsetX, low: lane.low, width: white * 7 };
    const key = WaveLanes.keyAt(there, ev.offsetX - lane.x);
    visit({ key });
    hear(key, WaveNotes.USUAL);
  });
  keyboard.addEventListener('pointermove', (ev) => {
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

  // For the grid's picture: where a click would put a note, and the box that is drawn to choose notes.
  const pointedAt = () => pointed;
  const drawnBox = () => (drag && drag.kind === 'choose' && drag.moved ? { x0: drag.x, x1: drag.x1, tick0: drag.tick, tick1: drag.tick1 } : null);

  Object.assign(App, { pointedAt, drawnBox, endDrag, cancelDrag });
})();

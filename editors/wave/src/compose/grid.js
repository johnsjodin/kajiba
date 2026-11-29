// Compose's pictures: the notes in their lanes, the keyboard above them, and the bars and beats beside
// them. The playhead stands still, and everything else rolls past it.
/* global WaveApp, EngineScore, WaveLanes, WaveSong, WaveNotes, WaveTyping */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, song, at, step, length, lanes, shownTick, heldKeys, isPlaying, isRecording } = App;
  const { PPQ } = EngineScore;

  const HEAD = 0.32; // how far down the playhead is
  const EDGE = 4; // beside the wide lane (px)
  const WEAK = 0.52; // how solid the weakest note is: 3:1 against the grid in every colour (tests/styles.test.js)

  const MOST_DRAWN = 2000; // notes, with the lines of their repeats, in one lane: far more than can be told apart
  const LINE = 3; // the lines of a repeated note are drawn when they are at least this far apart (px)

  const grid = $('grid'), keyboard = $('keyboard'), ruler = $('ruler');
  const g = grid.getContext('2d'), k = keyboard.getContext('2d'), r = ruler.getContext('2d');

  // The theme's colours, read once. (The page has one theme.)
  const colours = new Map();
  function colour(name) {
    if (!colours.has(name)) colours.set(name, getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim());
    return colours.get(name);
  }
  const trackColour = (track) => colour('track-' + track.colour);

  const dpr = () => window.devicePixelRatio || 1;
  function size(canvas, width, height) {
    const w = Math.max(1, Math.round(width * dpr())), h = Math.max(1, Math.round(height * dpr()));
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    keyboardNow = ''; // what was on it is gone
  }

  // As wide as the lanes. The grid is as high as there is room for.
  function sizeCanvases() {
    const width = Math.max($('lanes').clientWidth, WaveLanes.widthOf(lanes()));
    for (const canvas of [grid, keyboard]) canvas.style.width = width + 'px';
    size(keyboard, width, keyboard.clientHeight);
    size(grid, width, grid.clientHeight);
    size(ruler, ruler.clientWidth, ruler.clientHeight);
  }

  // ---------- where things are ----------

  const headY = () => Math.round(grid.clientHeight * HEAD);
  const perTick = () => WaveLanes.perTick(state.rows, PPQ);
  const yOf = (tick) => headY() + (tick - shownTick()) * perTick();
  const tickAt = (y) => shownTick() + (y - headY()) / perTick();

  // ---------- the grid ----------

  // The rows in view: each one's y, and what it is (a bar, a beat or a row).
  function rowsInView() {
    const last = length(), out = [], height = grid.clientHeight, bar = song().beatsPerBar * PPQ;
    for (let n = Math.max(0, Math.floor(tickAt(0) / step())); n * step() <= last; n++) {
      const tick = n * step(), y = Math.round(yOf(tick));
      if (y > height) break;
      out.push({ tick, y, what: tick % bar === 0 ? 'bar' : tick % PPQ === 0 ? 'beat' : 'row' });
    }
    return out;
  }

  function drawLane(lane, top, bottom) {
    g.fillStyle = colour('grid-black');
    for (const key of lane.keys) if (key.black) g.fillRect(lane.x + key.x, top, key.width, bottom - top);
    g.fillStyle = colour('grid-octave');
    for (const key of lane.keys) if (key.key % 12 === 0 && key.key !== lane.low) g.fillRect(Math.round(lane.x + key.x), top, 1, bottom - top);
  }

  // How solid a note is shows its strength. The line across one that slides goes the way it slides, and
  // one that is repeated is cut in as many. One after the pattern's end, which is not played, is empty.
  function drawNotes(lane, list, chosen) {
    const end = length(), height = grid.clientHeight, mine = new Set(chosen);
    const scale = perTick(), zero = yOf(0), seen = [];
    let budget = MOST_DRAWN;
    g.lineWidth = 1;
    for (let i = 0; i < list.length && budget > 0; i++) {
      const y = zero + list[i].start * scale;
      if (y > height || y + list[i].length * scale < 0) continue;
      seen.push(i);
      budget--;
    }
    const drawNote = (note, i, black) => {
      const key = lane.places.get(note.key);
      if (!key || key.black !== black) return;
      const y = zero + note.start * scale + 1, h = Math.max(3, note.length * scale - 2);
      const x = lane.x + key.x + 1, w = Math.max(2, key.width - 2);
      g.fillStyle = g.strokeStyle = trackColour(lane.track);
      if (note.start < end) {
        g.globalAlpha = WEAK + (1 - WEAK) * note.strength;
        g.fillRect(x, y, w, h);
        g.globalAlpha = 1;
      } else {
        g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      }
      g.fillStyle = g.strokeStyle = colour('stage');
      const apart = h / (note.repeat || 1);
      if (apart >= LINE) {
        for (let line = y + apart * Math.max(1, Math.ceil(-y / apart)); line < Math.min(height, y + h - 1) && budget > 0; line += apart, budget--) g.fillRect(x, line, w, 1);
      }
      if (note.slide) {
        const [from, to] = note.slide > 0 ? [x + 2, x + w - 2] : [x + w - 2, x + 2];
        g.beginPath();
        g.moveTo(from, y + 2);
        g.lineTo(to, y + h - 2);
        g.stroke();
      }
      if (mine.has(i)) {
        g.strokeStyle = colour('text');
        g.lineWidth = 2;
        g.strokeRect(x, y, w, h);
        g.lineWidth = 1;
      }
    };
    // The black keys' notes lie over the white ones'.
    for (const black of [false, true]) for (const i of seen) drawNote(list[i], i, black);
  }

  // A place in the wide lane: the one under the pointer, or the keyboard's cursor.
  function drawPlace(lane, keyNumber, tick, dashed) {
    const key = lane.places.get(keyNumber);
    if (!key) return;
    g.strokeStyle = colour(dashed ? 'accent' : 'control-border');
    g.lineWidth = dashed ? 2 : 1;
    g.strokeRect(lane.x + key.x + 1.5, Math.round(yOf(tick)) + 1.5, key.width - 3, Math.max(4, step() * perTick() - 3));
    g.lineWidth = 1;
  }

  function drawGrid() {
    const s = song(), here = at(), width = grid.clientWidth, height = grid.clientHeight, all = lanes();
    g.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    g.fillStyle = colour('bg');
    g.fillRect(0, 0, width, height);
    const top = Math.max(0, Math.round(yOf(0))), bottom = Math.min(height, Math.round(yOf(length())));
    for (const lane of all) {
      g.fillStyle = colour('stage');
      g.fillRect(lane.x, 0, lane.width, height);
      if (bottom > top) drawLane(lane, top, bottom);
    }
    const rows = rowsInView(), to = WaveLanes.widthOf(all);
    for (const { y, what } of rows) {
      g.fillStyle = colour('grid-' + what);
      g.fillRect(0, y, to, 1);
    }
    for (const lane of all) {
      g.save();
      g.beginPath();
      g.rect(lane.x, 0, lane.width, height);
      g.clip();
      drawNotes(lane, WaveSong.notesOf(s, here.pattern, lane.id), lane.wide ? here.chosen : []);
      const pointed = lane.wide ? App.pointedAt() : null;
      if (pointed) drawPlace(lane, pointed.key, pointed.start, false);
      if (lane.wide && document.activeElement === grid && grid.matches(':focus-visible') && !isPlaying()) drawPlace(lane, here.key, rowAt(), true);
      g.restore();
      g.fillStyle = colour('seam');
      g.fillRect(lane.x + lane.width, 0, WaveLanes.GAP, height);
      if (!lane.wide) continue;
      g.fillStyle = trackColour(lane.track);
      g.fillRect(lane.x, 0, EDGE, height);
      g.fillRect(lane.x + lane.width - EDGE, 0, EDGE, height);
    }
    drawBox();
    g.fillStyle = colour('playhead');
    g.fillRect(0, headY() - 1, width, isRecording() ? 4 : 2);
    drawRuler(rows);
    drawKeyboard(all);
  }

  // The row the playhead is in.
  const rowAt = () => WaveNotes.floorTo(at().tick, step());

  function drawBox() {
    const box = App.drawnBox();
    if (!box) return;
    g.strokeStyle = colour('accent');
    g.setLineDash([4, 3]);
    g.strokeRect(Math.min(box.x0, box.x1) + 0.5, Math.min(yOf(box.tick0), yOf(box.tick1)) + 0.5, Math.abs(box.x1 - box.x0), Math.abs(yOf(box.tick1) - yOf(box.tick0)));
    g.setLineDash([]);
  }

  function drawRuler(rows) {
    const width = ruler.clientWidth, height = ruler.clientHeight;
    r.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    r.fillStyle = colour('bg');
    r.fillRect(0, 0, width, height);
    r.save();
    r.beginPath();
    r.rect(0, rulerTop(), width, height);
    r.clip();
    r.textAlign = 'right';
    r.textBaseline = 'middle';
    for (const { tick, y, what } of rows) {
      if (what === 'row' || tick >= length()) continue;
      r.font = (what === 'bar' ? '600 ' : '') + '11px ' + colour('font');
      r.fillStyle = colour(what === 'bar' ? 'text' : 'muted');
      r.fillText(WaveLanes.placeName(tick, song().beatsPerBar, PPQ), width - 7, rulerTop() + y + WaveLanes.ROW / 2 + 1);
    }
    r.fillStyle = colour('playhead');
    r.fillRect(0, rulerTop() + headY() - 1, width, isRecording() ? 4 : 2);
    r.restore();
  }

  // The grid starts below the heads and the keyboard.
  const rulerTop = () => grid.offsetTop;

  // ---------- the keyboard ----------

  // The keys that sound: the ones held by hand, and what the song plays at the playhead.
  function litKeys(lane) {
    const lit = new Set(lane.wide ? heldKeys() : []);
    if (isPlaying()) {
      const tick = shownTick();
      for (const note of WaveSong.notesOf(song(), at().pattern, lane.id)) if (tick >= note.start && tick < note.start + note.length) lit.add(note.key);
    }
    return lit;
  }

  const ROOMY = 15; // how wide the white keys are when there is room for letters on them all (px)
  let keyboardNow = '';
  function drawKeyboard(all) {
    const lit = all.map(litKeys);
    const now = JSON.stringify([state.octave, all.map((lane, i) => [lane.x, lane.width, lane.low, lane.high, lane.wide, lane.track.colour, ...lit[i]])]);
    if (now === keyboardNow) return;
    keyboardNow = now;
    const height = keyboard.clientHeight, short = height * 0.6;
    k.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    k.fillStyle = colour('bg');
    k.fillRect(0, 0, keyboard.clientWidth, height);
    k.textAlign = 'center';
    all.forEach((lane, i) => {
      const roomy = lane.wide && lane.keys[0].width >= ROOMY;
      for (const black of [false, true]) {
        for (const key of lane.keys) {
          if (key.black !== black) continue;
          const on = lit[i].has(key.key), x = lane.x + key.x;
          k.fillStyle = on ? trackColour(lane.track) : colour(black ? 'key-black' : 'key-white');
          if (black) k.fillRect(x, 0, key.width, short);
          else k.fillRect(x + 0.5, 0, key.width - 1, height);
          if (!roomy) continue;
          k.fillStyle = colour(on ? 'on-track' : black ? 'on-key-black' : 'on-key-white');
          const typed = WaveTyping.labelFor(key.key, state.octave), isC = key.key % 12 === 0;
          if (isC && key.width > 18) {
            k.font = '600 11px ' + colour('font');
            k.fillText(WaveLanes.nameOf(key.key), x + key.width / 2, height - 5);
          }
          if (!typed) continue;
          k.font = '11px ' + colour('font');
          k.fillText(typed, x + key.width / 2, black ? short - 6 : height - (isC ? 18 : 5));
        }
      }
    });
  }

  grid.addEventListener('focus', App.drawCompose);
  grid.addEventListener('blur', App.drawCompose);

  Object.assign(App, { sizeCanvases, drawGrid, headY, perTickY: perTick, tickAtY: tickAt, rowAt });
})();

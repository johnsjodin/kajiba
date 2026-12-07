// Compose's pictures: the notes in their lanes, the keyboard above them, and the bars and beats beside
// them. The playhead stands still, and everything else rolls past it.
/* global WaveApp, EngineScore, WaveLanes, WaveSong, WaveNotes, WaveParts, WavePoints, WaveCurves, WaveTyping, WaveScale */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, song, at, step, length, lanes, drawnNotes, shownTick, heldKeys, isPlaying, isRecording, growing } = App;
  const { PPQ } = EngineScore;

  const HEAD = 0.32; // how far down the playhead is
  const { EDGE } = WaveLanes;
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

  const ROOT_LINE = 2; // px: the line at each note of the scale's key in the wide lane, wider than the one at each C
  function drawLane(lane, top, bottom) {
    if (lane.kit) {
      // Every other column is darker.
      lane.keys.forEach((key, i) => {
        g.fillStyle = colour(i % 2 ? 'grid-black' : 'stage');
        g.fillRect(lane.x + key.x, top, key.width, bottom - top);
      });
      return;
    }
    // Without a scale the black keys are the dark columns. With one its notes are the light ones, lighter than the stage so that
    // the scale is seen (--grid-in), and the others dark, each in its own part: a black key lies over the line between two white
    // ones, so it is drawn after them, light or dark. The key's notes have a line of their own, where their own part begins
    // (WaveLanes.ownX).
    const s = song(), tinted = WaveScale.hasScale(s);
    for (const black of [false, true]) {
      for (const key of lane.keys) {
        if (key.black !== black) continue;
        const dark = tinted ? !WaveScale.isIn(s, key.key) : black;
        if (!dark && !tinted) continue; // a white key's column without a scale: the stage is already there
        g.fillStyle = colour(dark ? 'grid-black' : 'grid-in');
        g.fillRect(lane.x + key.x, top, key.width, bottom - top);
      }
    }
    g.fillStyle = colour('grid-octave');
    for (const key of lane.keys) if (key.key % 12 === 0 && key.key !== lane.low) g.fillRect(Math.round(lane.x + key.x), top, 1, bottom - top);
    // In a narrow lane the key's line is as thin as a bar's, in its grey: wider, it read as the edge between two lanes (UX review
    // 2026-12-06-7, L3; John chose it from docs/mockups/grid-narrow-line.html).
    const [rootColour, rootWidth] = lane.wide ? ['grid-root', ROOT_LINE] : ['grid-bar', 1];
    g.fillStyle = colour(rootColour);
    lane.keys.forEach((key, i) => { if (WaveScale.isRoot(s, key.key) && key.key !== lane.low) g.fillRect(Math.round(lane.x + WaveLanes.ownX(lane.keys, i)), top, rootWidth, bottom - top); });
  }

  // How solid a note is shows its strength. The line across one that slides goes the way it slides, and
  // one that is repeated is cut in as many. One after the pattern's end, which is not played, is empty.
  // A note that plays a sound made from others has the wave of what it plays in it, with time going down as in the grid. It
  // is as wide as the note where the sound is loudest, and narrower for a weak note.
  const PARTS = 2000; // of a sound's outline
  const THIN = 0.25; // how wide the weakest note's wave is
  const MOST_ROWS = 20000; // of waves in one picture. Each is as a note to draw, and more the more parts of the outline it is of
  const PER_ROW = 50; // parts that take as long as a row
  let rowsLeft = MOST_ROWS;
  const FAINT = 0.3; // how solid such a note is behind the wave: its edge shows where it is
  const highest = new WeakMap(); // an outline to its highest
  function loudest(list) {
    if (!highest.has(list)) highest.set(list, Math.max(0.001, ...list.flat().map(Math.abs)));
    return highest.get(list);
  }
  // What a note plays, as { zone, sound }, or null. It is looked up once for each key in each layer of strength in `known`.
  function playedBy(track, { key, strength }, known) {
    const at = WaveParts.layerFor(track, strength) * 128 + key;
    if (!known.has(at)) {
      const zone = WaveParts.zoneFor(track, key, strength), sound = zone && state.work.sounds.find(({ id }) => id === zone.sound);
      known.set(at, sound && sound.doc ? { zone, sound } : null);
    }
    return known.get(at);
  }
  function drawWave(track, note, x, y, w, h, known) {
    const played = playedBy(track, note, known);
    if (!played) return;
    const { zone, sound } = played;
    const { sr, chs: [{ length: whole }] } = sound.doc, list = WaveCurves.outline(sound.doc, PARTS), middle = x + w / 2;
    const half = ((w / 2 - 2) * (THIN + (1 - THIN) * note.strength)) / loudest(list);
    const { start: from, end: to } = WavePoints.placesOf(zone, whole);
    // How many samples there are in each pixel.
    const each = (60 / song().tempo / PPQ / perTick()) * sr * 2 ** ((note.key - zone.root + zone.tune / 100) / 12);
    g.fillStyle = trackColour(track);
    for (let row = Math.max(0, Math.floor(-y)); row < Math.min(h, grid.clientHeight - y) && rowsLeft > 0; row++) {
      const played = row * each;
      if (played >= to - from) break;
      const at0 = zone.reverse ? Math.max(from, to - played - each) : from + played;
      const first = Math.floor((at0 * PARTS) / whole), last = Math.max(first + 1, Math.floor(((at0 + each) * PARTS) / whole));
      rowsLeft -= 1 + (Math.min(PARTS, last) - first) / PER_ROW;
      let low = 0, high = 0;
      for (let i = first; i < last && i < PARTS; i++) {
        low = Math.min(low, list[i][0]);
        high = Math.max(high, list[i][1]);
      }
      g.fillRect(middle + low * half, Math.round(y) + row, Math.max(1, (high - low) * half), 1 + 1 / dpr()); // a little over the next row, or there would be a line between them
    }
  }

  // Only the lanes that are seen have their notes drawn.
  $('lanes').addEventListener('scroll', () => App.drawCompose());

  function drawNotes(lane, list, chosen) {
    const end = length(), height = grid.clientHeight, mine = new Set(chosen);
    const scale = perTick(), zero = yOf(0), seen = [], known = new Map();
    const { scrollLeft, clientWidth } = $('lanes');
    if (lane.x > scrollLeft + clientWidth || lane.x + lane.width < scrollLeft - 60) return; // (the ruler is over its left part)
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
        const played = Math.min(h, zero + end * scale - y); // the part before the pattern's end; the rest is not played
        g.globalAlpha = lane.track.packed ? FAINT : WEAK + (1 - WEAK) * note.strength;
        g.fillRect(x, y, w, played);
        g.globalAlpha = 1;
        if (lane.track.packed) {
          g.strokeRect(x + 0.5, y + 0.5, w - 1, played - 1);
          drawWave(lane.track, note, x, y, w, played, known);
        }
        if (played < h) g.strokeRect(x + 0.5, y + played + 0.5, w - 1, h - played - 1);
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
  function drawPlace(lane, { key: number, start }, isCursor) {
    const key = lane.places.get(number);
    if (!key) return;
    const frame = (inset, name, width) => {
      g.strokeStyle = colour(name);
      g.lineWidth = width;
      g.strokeRect(lane.x + key.x + inset, Math.round(yOf(start)) + inset, key.width - 2 * inset, Math.max(3, step() * perTick() - 2 * inset));
    };
    if (isCursor) {
      // A light line with a dark one round it is seen on every colour, and inside the edge of a chosen note.
      frame(3, 'stage', 4);
      frame(3, 'accent', 2);
    } else {
      frame(1.5, 'control-border', 1);
    }
    g.lineWidth = 1;
  }

  // The notes that are being recorded, as they grow.
  function drawGrowing(lane) {
    g.strokeStyle = trackColour(lane.track);
    g.lineWidth = 2;
    for (const { key: number, start, length: ticks } of growing()) {
      const key = lane.places.get(number);
      if (key) g.strokeRect(lane.x + key.x + 2, yOf(start) + 1, key.width - 4, Math.max(3, ticks * perTick() - 2));
    }
    g.lineWidth = 1;
  }

  // The keyboard works on the grid when it got here by Tab, or by a key that is for the notes or the cursor. The
  // ones that play do not count: nearly every click is followed by one of them.
  const NAVIGATES = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Insert', 'Enter', 'F6'];
  let byKeys = false;
  function setByKeys(on) {
    byKeys = on;
    App.drawCompose();
  }
  const cursorShown = () => byKeys && document.activeElement === grid;

  // The key (or pad) whose column the pointer is in, or else the keyboard's cursor's: it is framed on the keys
  // and its column is tinted, so that one can see which key a place is.
  const COLUMN = 0.12; // how much of the track's colour the column has
  function markedKey() {
    const pointed = App.pointedKey();
    if (pointed !== null) return pointed;
    return cursorShown() && !isPlaying() ? at().key : null;
  }

  function drawGrid() {
    const here = at(), width = grid.clientWidth, height = grid.clientHeight, all = lanes();
    // All of it, also the part of a pixel that is below the last whole one.
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = colour('bg');
    g.fillRect(0, 0, grid.width, grid.height);
    g.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    const pointed = App.pointedAt(), marked = markedKey();
    rowsLeft = MOST_ROWS;
    const top = Math.max(0, Math.round(yOf(0))), bottom = Math.min(height, Math.round(yOf(length())));
    for (const lane of all) {
      g.fillStyle = colour('stage');
      g.fillRect(lane.x, 0, lane.width, height);
      if (bottom > top) drawLane(lane, top, bottom);
      const column = lane.wide && marked !== null && lane.places.get(marked);
      if (column) {
        g.globalAlpha = COLUMN;
        g.fillStyle = trackColour(lane.track);
        g.fillRect(lane.x + column.x, top, column.width, bottom - top); // only the pattern, as the rows
        g.globalAlpha = 1;
      }
    }
    // In a scale the lines between rows are lighter too, or they would be lost in its lighter columns.
    const rows = rowsInView(), to = WaveLanes.widthOf(all), rowLine = WaveScale.hasScale(song()) ? 'grid-row-in' : 'grid-row';
    for (const { y, what } of rows) {
      g.fillStyle = colour(what === 'row' ? rowLine : 'grid-' + what);
      g.fillRect(0, y, to, 1);
    }
    for (const lane of all) {
      g.save();
      g.beginPath();
      g.rect(lane.x, 0, lane.width, height);
      g.clip();
      drawNotes(lane, drawnNotes(lane.id), lane.wide ? here.chosen : []);
      if (lane.wide) drawGrowing(lane);
      if (lane.wide && pointed) drawPlace(lane, pointed, false);
      if (lane.wide && cursorShown() && !isPlaying()) drawPlace(lane, { key: here.key, start: rowAt() }, true);
      g.restore();
      g.fillStyle = colour('seam');
      g.fillRect(lane.x + lane.width, 0, WaveLanes.GAP, height);
      if (!lane.wide) continue;
      g.fillStyle = trackColour(lane.track);
      g.fillRect(lane.x, 0, EDGE, height);
      g.fillRect(lane.x + lane.width - EDGE, 0, EDGE, height);
      if (cursorShown()) {
        g.strokeStyle = colour('accent');
        g.lineWidth = 2;
        g.strokeRect(lane.x + EDGE + 1, 1, lane.width - 2 * EDGE - 2, height - 2);
        g.lineWidth = 1;
      }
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
    r.setTransform(1, 0, 0, 1, 0, 0); // all of it (drawGrid)
    r.fillStyle = colour('bg');
    r.fillRect(0, 0, ruler.width, ruler.height);
    r.setTransform(dpr(), 0, 0, dpr(), 0, 0);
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

  // The keys that sound in a lane ({ id, wide }): the ones held by hand, and what the song plays at the playhead.
  function litKeys(lane) {
    const lit = new Set(lane.wide ? heldKeys() : []);
    if (isPlaying()) {
      const tick = shownTick();
      for (const note of drawnNotes(lane.id)) if (tick >= note.start && tick < note.start + note.length) lit.add(note.key);
    }
    return lit;
  }

  const ROOMY = 13; // how wide the white keys are when there is room for letters on them all (px)
  let keyboardNow = '';
  function drawKeyboard(all) {
    const lit = all.map(litKeys), marked = markedKey();
    const now = JSON.stringify([state.octave, at().firstPad, state.piano, marked, song().key, song().scale,
      all.map((lane, i) => [lane.x, lane.width, lane.low, lane.high, lane.wide, lane.track.colour, lane.kit ? lane.keys.map((key) => padName(lane, key)) : 0, ...lit[i]])]);
    if (now === keyboardNow) return;
    keyboardNow = now;
    const height = keyboard.clientHeight, short = height * 0.6;
    k.setTransform(1, 0, 0, 1, 0, 0); // all of it (drawGrid)
    k.fillStyle = colour('bg');
    k.fillRect(0, 0, keyboard.width, keyboard.height);
    k.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    k.textAlign = 'center';
    all.forEach((lane, i) => {
      const mark = lane.wide ? marked : null;
      if (lane.kit) drawPads(lane, lit[i], height, mark);
      else drawKeys(k, lane, lit[i], height, short, mark);
      if (!lane.wide) return;
      k.fillStyle = trackColour(lane.track);
      k.fillRect(lane.x, 0, EDGE, height);
      k.fillRect(lane.x + lane.width - EDGE, 0, EDGE, height);
    });
  }

  // A frame inside a key or pad, in the colour of what is written on it, so that it is as easy to see.
  const FRAME = 2; // px
  function frameKey(k, name, x, width, height) {
    k.strokeStyle = colour(name);
    k.lineWidth = FRAME;
    k.strokeRect(x + FRAME / 2 + 1, FRAME / 2 + 1, width - FRAME - 2, height - FRAME - 2);
    k.lineWidth = 1;
  }

  // The keys of a lane on a canvas (`k`), and what is printed on them when it is a wide one. The `marked` key is framed. With a
  // scale the keys outside it are toned down, and its key's notes have a line along their foot (Kajiba's docs/wave-scale.md).
  const ROOT_FOOT = 2; // px
  function drawKeys(k, lane, lit, height, short, marked = null) {
    k.textAlign = 'center';
    const white = lane.keys[0].width, roomy = lane.wide && white >= ROOMY, small = Math.max(9, Math.min(11, Math.floor(white * 0.7))), s = song();
    for (const black of [false, true]) {
      for (const key of lane.keys) {
        if (key.black !== black) continue;
        const on = lit.has(key.key), x = lane.x + key.x, out = !WaveScale.isIn(s, key.key);
        const ink = on ? 'on-track' : black ? 'on-key-black' : out ? 'on-key-white-out' : 'on-key-white';
        k.fillStyle = on ? trackColour(lane.track) : colour((black ? 'key-black' : 'key-white') + (out ? '-out' : ''));
        if (black) k.fillRect(x, 0, key.width, short);
        else k.fillRect(x + 0.5, 0, key.width - 1, height);
        if (key.key === marked) frameKey(k, ink, black ? x : x + 0.5, black ? key.width : key.width - 1, black ? short : height);
        if (WaveScale.isRoot(s, key.key)) {
          k.fillStyle = colour(ink);
          k.fillRect(black ? x : x + 0.5, (black ? short : height) - ROOT_FOOT, black ? key.width : key.width - 1, ROOT_FOOT);
        }
        if (!lane.wide) continue;
        k.fillStyle = colour(ink);
        const typed = roomy && state.piano ? WaveTyping.labelFor(key.key, state.octave) : '', isC = key.key % 12 === 0;
        if (isC) {
          k.font = '600 ' + small + 'px ' + colour('font');
          k.fillText(WaveLanes.nameOf(key.key), x + key.width / 2, height - 5);
        }
        if (!typed) continue;
        k.font = small + 'px ' + colour('font');
        k.fillText(typed, x + key.width / 2, black ? short - 6 : height - (isC ? 18 : 5));
      }
    }
  }

  // The pads of a kit: each one's name on one or two lines, or down when the columns are narrow, and in the wide lane
  // the letter that plays it below. (The hover text has all of the name.)
  const padName = (lane, { key }) => WaveSong.padsOf(lane.track)[key].name;
  const PAD_FONT = 11, SMALL = 9; // px
  const ACROSS = 34, DOWN = 13, LEAST = 8; // how wide a column is at least for a name across, for one down, and for a letter (px)
  const widthOfText = (text) => k.measureText(text).width;
  function drawPads(lane, lit, height, marked = null) {
    const { width } = lane.keys[0], typed = lane.wide && state.piano, font = colour('font'), seam = width > 4 ? 0.5 : 0;
    for (const key of lane.keys) {
      const on = lit.has(key.key), x = lane.x + key.x, name = padName(lane, key), middle = x + width / 2;
      const label = typed && width >= LEAST ? WaveTyping.labelOfPad(key.key, at().firstPad) : '';
      k.fillStyle = on ? trackColour(lane.track) : colour('panel-2');
      k.fillRect(x + seam, 0, width - 2 * seam, height);
      if (key.key === marked) frameKey(k, on ? 'on-track' : 'text', x + seam, width - 2 * seam, height);
      k.font = (width < DOWN ? SMALL : PAD_FONT) + 'px ' + font;
      k.fillStyle = colour(on ? 'on-track' : 'muted');
      if (label) k.fillText(label, middle, height - 4);
      k.fillStyle = colour(on ? 'on-track' : 'text');
      const below = label ? 15 : 3;
      if (width >= ACROSS) {
        const lines = WaveLanes.linesOf(name, width - 4, widthOfText), first = (height - below) / 2 + 5 - (lines.length - 1) * 6;
        lines.forEach((line, i) => k.fillText(line, middle, first + i * 12));
      } else if (width >= DOWN) {
        k.save();
        k.translate(middle + PAD_FONT / 2 - 2, height - below);
        k.rotate(-Math.PI / 2);
        k.textAlign = 'left';
        k.fillText(WaveLanes.cutTo(name, height - below - 2, widthOfText), 0, 0);
        k.restore();
      }
    }
  }

  grid.addEventListener('focus', () => {
    setByKeys(grid.matches(':focus-visible'));
    App.showNotes(); // what is at the cursor is said at once
  });
  grid.addEventListener('blur', () => setByKeys(false));
  grid.addEventListener('pointerdown', () => setByKeys(false));
  window.addEventListener('keydown', (ev) => { if (document.activeElement === grid && NAVIGATES.includes(ev.key)) setByKeys(true); }, true);

  Object.assign(App, { colour, dpr, drawKeys, litKeys, sizeCanvases, drawGrid, rowsInView, headY, perTickY: perTick, tickAtY: tickAt, rowAt, cursorShown });
})();

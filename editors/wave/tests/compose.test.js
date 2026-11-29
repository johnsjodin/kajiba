'use strict';
// The rules of Compose: notes.js, lanes.js and typing.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const Notes = require('../src/notes.js');
const Lanes = require('../src/lanes.js');
const Typing = require('../src/typing.js');

const PPQ = 960, STEP = 240, LENGTH = 3840;
const note = (start, key, length = STEP, strength = 0.8, more = {}) => Object.freeze({ start, length, key, strength, ...more });
const NOTES = Object.freeze([note(0, 60, 480), note(480, 64), note(480, 67), note(1440, 60, 960)]);
const short = ({ notes }) => notes.map((n) => [n.start, n.key, n.length]);

// ---- notes

test('the note at a place is the one on top, up to but not at its end', () => {
  assert.equal(Notes.at(NOTES, 0, 60), 0);
  assert.equal(Notes.at(NOTES, 479, 60), 0);
  assert.equal(Notes.at(NOTES, 480, 60), -1);
  assert.equal(Notes.at(NOTES, 10, 61), -1);
  assert.equal(Notes.at([...NOTES, note(100, 60)], 120, 60), 4);
});

test('a drawn box takes every note it touches', () => {
  assert.deepEqual(Notes.within(NOTES, 400, 500, 60, 64), [0, 1]);
  assert.deepEqual(Notes.within(NOTES, 0, 9999, 67, 67), [2]);
  assert.deepEqual(Notes.within(NOTES, 480, 720, 60, 60), []);
});

test('notes are added and removed', () => {
  const added = Notes.add(NOTES, note(5, 5));
  assert.deepEqual([added.notes.length, added.chosen], [5, [4]]);
  assert.deepEqual(short(Notes.remove(NOTES, [0, 2])), [[480, 64, 240], [1440, 60, 960]]);
  assert.deepEqual(Notes.remove(NOTES, [0]).chosen, []);
});

test('chosen notes move together, and the first to come to an edge stops them all', () => {
  assert.deepEqual(short(Notes.move(NOTES, [0, 1], 240, 2, LENGTH)).slice(0, 2), [[240, 62, 480], [720, 66, 240]]);
  assert.deepEqual(short(Notes.move(NOTES, [0, 1], -240, 2, LENGTH)).slice(0, 2), [[0, 62, 480], [480, 66, 240]], 'one is at the start, so neither moves in time');
  assert.deepEqual(short(Notes.move(NOTES, [1, 2], 0, 100, LENGTH)).slice(1, 3), [[480, 124, 240], [480, 127, 240]]);
  assert.deepEqual(short(Notes.move(NOTES, [0, 2], 0, -100, LENGTH)).map((n) => n[1]), [0, 64, 7, 60]);
  assert.equal(Notes.move(NOTES, [3], 9999, 0, LENGTH).notes[3].start, LENGTH - 1);
  assert.deepEqual(Notes.move(NOTES, [], 1, 1, LENGTH), { notes: NOTES, chosen: [] });
  // A note that already starts after the pattern's end (it has been made shorter) is not made to jump.
  assert.deepEqual(short(Notes.move([note(0, 60), note(5000, 60)], [0, 1], 240, 0, LENGTH)).map((n) => n[0]), [0, 5000]);
});

test('lengths change by as much, and no note gets shorter than a step', () => {
  assert.deepEqual(short(Notes.stretch(NOTES, [0, 1], 240, STEP)).slice(0, 2), [[0, 60, 720], [480, 64, 480]]);
  assert.deepEqual(short(Notes.stretch(NOTES, [0, 1], -400, STEP)).slice(0, 2), [[0, 60, 240], [480, 64, 240]]);
  assert.equal(Notes.stretch([note(0, 60, 100)], [0], -50, STEP).notes[0].length, 100, 'one that already is keeps its length');
  assert.equal(Notes.stretch(NOTES, [0], 1e9, STEP, 5000).notes[0].length, 5000);
});

test('strength, slide and repeat', () => {
  assert.ok(Math.abs(Notes.stronger(NOTES, [0], 0.1).notes[0].strength - 0.9) < 1e-9);
  assert.equal(Notes.stronger(NOTES, [0], 5).notes[0].strength, 1);
  assert.equal(Notes.stronger(NOTES, [0], -5).notes[0].strength, Notes.WEAKEST);
  const set = Notes.set(NOTES, [0, 1], { slide: 5, repeat: 3 }).notes;
  assert.deepEqual([set[0].slide, set[1].repeat, set[2].slide], [5, 3, undefined]);
  const back = Notes.set(set, [0, 1], { slide: 0, repeat: 1 }).notes;
  assert.deepEqual(back, [...NOTES]);
});

test('quantize moves starts to the nearest step, inside the pattern, and keeps lengths', () => {
  const off = [note(100, 60, 333), note(130, 60), note(LENGTH - 10, 60)];
  assert.deepEqual(short(Notes.quantize(off, [0, 1, 2], STEP, LENGTH)), [[0, 60, 333], [240, 60, 240], [LENGTH - STEP, 60, 240]]);
  assert.deepEqual(short(Notes.quantize(off, [1], STEP, LENGTH))[0], [100, 60, 333]);
});

test('copy, paste and duplicate', () => {
  const copied = Notes.copy(NOTES, [1, 3]);
  assert.deepEqual(copied.map((n) => n.start), [0, 960]);
  const pasted = Notes.paste(NOTES, copied, 3000, LENGTH);
  assert.deepEqual([pasted.notes.length, pasted.chosen], [5, [4]], 'what would start after the end is left out');
  assert.equal(pasted.notes[4].start, 3000);
  const twice = Notes.duplicate(NOTES, [0, 1], STEP, LENGTH);
  assert.deepEqual(short(twice).slice(4), [[720, 60, 480], [1200, 64, 240]]);
  assert.deepEqual(twice.chosen, [4, 5]);
  assert.equal(Notes.duplicate([note(100, 60, 50)], [0], STEP, LENGTH).notes[1].start, 100 + STEP, 'at least a step on');
  assert.deepEqual(Notes.duplicate(NOTES, [], STEP, LENGTH), { notes: NOTES, chosen: [] });
});

test('the reach of the notes, and where the mouse puts things', () => {
  assert.deepEqual(Notes.reach(NOTES), [60, 67]);
  assert.equal(Notes.reach([]), null);
  assert.deepEqual([Notes.floorTo(479, STEP), Notes.floorTo(480, STEP), Notes.floorTo(-5, STEP), Notes.floorTo(479.4, STEP, true)], [240, 480, 0, 479]);
  assert.deepEqual([Notes.roundTo(359, STEP), Notes.roundTo(361, STEP), Notes.roundTo(-130, STEP), Notes.roundTo(361.2, STEP, true)], [240, 480, -240, 361]);
  assert.equal(Notes.floorTo(PPQ / 3 * 2, PPQ / 3), PPQ / 3 * 2, 'a third of a beat is not rounded below itself');
});

// ---- lanes

const tracks = (n, hidden = []) => Array.from({ length: n }, (_, i) => ({ id: i + 1, visible: !hidden.includes(i + 1) }));

test('the chosen lane is wide, up to its limit, and the others share the rest', () => {
  for (const [count, room] of [[1, 1400], [2, 1400], [5, 1400], [8, 1400], [12, 1400], [3, 700]]) {
    const lanes = Lanes.layout(tracks(count), 2 <= count ? 2 : 1, room), wide = lanes.find((l) => l.wide);
    assert.equal(lanes.length, count);
    assert.ok(wide.width <= Lanes.WIDE && lanes.every((l) => l.wide || l.width >= Lanes.NARROW));
    assert.equal(new Set(lanes.filter((l) => !l.wide).map((l) => l.width)).size <= 1, true);
    lanes.forEach((lane, i) => { if (i) assert.equal(lane.x, lanes[i - 1].x + lanes[i - 1].width + Lanes.GAP); });
    assert.ok(Lanes.widthOf(lanes) <= room, `${count} in ${room}: ${Lanes.widthOf(lanes)}`);
  }
  assert.deepEqual(Lanes.layout(tracks(5), 1, 1400).map((l) => l.width), [560, 209, 209, 209, 209]);
  assert.ok(Lanes.widthOf(Lanes.layout(tracks(30), 1, 1400)) > 1400, 'too many scroll');
  assert.deepEqual(Lanes.layout(tracks(3), 1, 99999).map((l) => l.width), [560, 560, 560], 'and none is wider than the chosen one');
});

test('a hidden track has no lane, unless it is chosen', () => {
  assert.deepEqual(Lanes.layout(tracks(4, [2, 3]), 3, 1400).map((l) => l.id), [1, 3, 4]);
  assert.deepEqual(Lanes.layout(tracks(2, [1, 2]), null, 1400), []);
  assert.equal(Lanes.widthOf([]), 0);
});

test('a narrow lane shows its notes with no gaps, the chosen one three octaves from a C', () => {
  assert.deepEqual(Lanes.narrowKeys([60, 72]), [60, 72]);
  assert.deepEqual(Lanes.narrowKeys([61, 61]), [60, 69], 'at least a fifth, and white at both ends');
  assert.deepEqual(Lanes.narrowKeys(null), [60, 67]);
  for (let low = 0; low < 128; low++) {
    for (const reach of [[low, low], [low, 127]]) {
      const [a, b] = Lanes.narrowKeys(reach);
      assert.ok(a >= 0 && b <= 127 && a <= reach[0] && b >= reach[1] && !Lanes.isBlack(a) && !Lanes.isBlack(b) && b - a >= 7, String(reach));
      const [c, d] = Lanes.wideKeys(reach);
      assert.ok(c >= 0 && d <= 127 && c % 12 === 0 && d - c >= 31, `${reach}: ${c}-${d}`);
      if (reach[0] === reach[1]) assert.ok(c <= low && d >= low, `${reach}: ${c}-${d}`);
    }
  }
  assert.deepEqual([Lanes.wideKeys(null), Lanes.wideKeys([62, 70]), Lanes.wideKeys([40, 100]), Lanes.wideKeys([62, 70], 37)], [[48, 83], [60, 95], [36, 71], [36, 71]]);
});

test('keys are laid out as on a piano, and the one under the mouse is found', () => {
  const all = Lanes.keys(48, 83, 560);
  assert.equal(all.length, 36);
  const whites = all.filter((k) => !k.black);
  assert.deepEqual([whites.length, whites[0].x], [21, 0]);
  assert.ok(Math.abs(whites[20].x + whites[20].width - 560) < 1e-9);
  for (const k of all) {
    assert.equal(Lanes.keyAt(all, k.x + k.width / 2), k.black || !all.some((b) => b.black && b.x <= k.x + k.width / 2 && b.x + b.width > k.x + k.width / 2) ? k.key : null, Lanes.nameOf(k.key));
  }
  assert.deepEqual([Lanes.keyAt(all, -5), Lanes.keyAt(all, 9999)], [48, 83]);
  assert.deepEqual([60, 61, 69, 0, 127].map(Lanes.nameOf), ['C4', 'C#4', 'A4', 'C-1', 'G9']);
});

test('rows, steps and the name of a place', () => {
  assert.equal(Lanes.perTick(4, PPQ) * PPQ, 4 * Lanes.ROW);
  for (const rows of Lanes.ROWS_PER_BEAT) assert.ok(Number.isInteger(Lanes.stepOf(rows, PPQ)), `${rows} rows`);
  assert.deepEqual([Lanes.rowsNext(4, 1), Lanes.rowsNext(4, -1), Lanes.rowsNext(16, 1), Lanes.rowsNext(1, -1), Lanes.rowsNext(5, 0)], [6, 3, 16, 1, 4]);
  assert.deepEqual([0, 959, 960, 3840, 3840 + 2880].map((t) => Lanes.placeName(t, 4, PPQ)), ['1.1', '1.1', '1.2', '2.1', '2.4']);
  assert.equal(Lanes.placeName(2880, 3, PPQ), '2.1');
});

// ---- the keyboard

test('the keyboard is a piano by where its keys are', () => {
  assert.deepEqual(['KeyZ', 'KeyS', 'KeyM', 'KeyQ', 'KeyI', 'KeyP'].map((c) => Typing.keyFor(c, 4)), [60, 61, 71, 72, 84, 88]);
  for (const code of ['KeyA', 'KeyF', 'Digit1', 'Digit4', 'Space', 'Enter', 'constructor', undefined]) assert.equal(Typing.keyFor(code, 4), null, String(code));
  assert.equal(Typing.keyFor('KeyP', 8), null, 'above the highest note');
  assert.deepEqual([Typing.octaveNext(4, 1), Typing.octaveNext(8, 1), Typing.octaveNext(0, -1)], [5, 8, 0]);
  assert.deepEqual([60, 61, 72, 73, 88, 59, 89].map((k) => Typing.labelFor(k, 4)), ['Z', 'S', 'Q', '2', 'P', '', '']);
  assert.equal(Typing.stepOf('KeyX'), 2);
});

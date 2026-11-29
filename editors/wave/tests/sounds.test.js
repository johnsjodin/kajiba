'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Sounds = require('../src/sounds.js');

const doc = (name) => ({ name });
const step = (turn, bytes = 1) => ({ turn, bytes });
const withUndo = (undo, redo = []) => ({ ...Sounds.sound(), history: { limit: 50, undo, redo } });

test('a new work has no sounds, shows one with nothing in it, and has nothing to save', () => {
  const w = Sounds.work(7);
  assert.deepEqual(w.sounds, []);
  assert.equal(w.shown.doc, null);
  assert.equal(w.shown.history.limit, 7);
  assert.equal(Sounds.unsaved(w, null), false);
  assert.equal(Sounds.unsaved(w, 'Ada'), false);
  assert.equal(Sounds.untouched(w), true);
});

test('a name the list has gets a number before its extension, in any case', () => {
  assert.equal(Sounds.freeName('step.wav', []), 'step.wav');
  assert.equal(Sounds.freeName('step.wav', ['Step.WAV']), 'step_2.wav');
  assert.equal(Sounds.freeName('step.wav', ['step.wav', 'step_2.wav']), 'step_3.wav');
  assert.equal(Sounds.freeName('audio', ['audio']), 'audio_2');
  assert.equal(Sounds.freeName('a.b.wav', ['a.b.wav']), 'a.b_2.wav');
});

test('closing a sound shows the one after it, or the one before the last', () => {
  const list = [1, 2, 3].map((id) => Sounds.sound({ id }));
  assert.equal(Sounds.next(list, 1).id, 2);
  assert.equal(Sounds.next(list, 2).id, 3);
  assert.equal(Sounds.next(list, 3).id, 2);
  assert.equal(Sounds.next(list.slice(0, 1), 1), null);
});

test('unsaved: a changed or new sound, and in a project a sound added or closed', () => {
  const a = doc('a'), opened = Sounds.sound({ id: 1, doc: a, savedDoc: a });
  const w = { sounds: [opened], marked: Sounds.mark([]) };
  assert.equal(Sounds.unsaved(w, null), false, 'a file that is only opened, with no project');
  assert.equal(Sounds.unsaved(w, 'Ada'), true, 'but a project has one sound more');
  w.marked = Sounds.mark(w.sounds);
  assert.equal(Sounds.unsaved(w, 'Ada'), false);
  assert.equal(Sounds.unsaved({ ...w, sounds: [] }, 'Ada'), true, 'one was closed');
  opened.doc = doc('b');
  assert.equal(Sounds.unsaved(w, null), true);
  opened.doc = a; // undone
  assert.equal(Sounds.unsaved(w, null), false);
  assert.equal(Sounds.unsaved({ sounds: [Sounds.sound({ id: 2, doc: a })], marked: '' }, null), true, 'a generated sound');
});

test('a work is untouched until a sound is changed, added or closed', () => {
  const list = [withUndo([]), withUndo([])].map((s, i) => ({ ...s, id: i + 1 }));
  const w = { sounds: list, marked: Sounds.mark(list) };
  assert.equal(Sounds.untouched(w), true);
  assert.equal(Sounds.untouched({ ...w, sounds: list.slice(1) }), false);
  assert.equal(Sounds.untouched({ ...w, sounds: [list[0], { ...list[1], history: { undo: [step(1)], redo: [] } }] }), false);
});

test('undo is kept within its limit over all the sounds, and the oldest steps go first', () => {
  const cost = (steps) => steps.reduce((n, s) => n + s.bytes, 0);
  const a = withUndo([step(1, 10), step(4, 10)]), b = withUndo([step(2, 10), step(3, 10)]);
  const fit = (sounds, limit) => new Map(Sounds.fitUndo(sounds, cost, limit).map((r) => [r.sound, r.history.undo.map((s) => s.turn)]));
  assert.equal(fit([a, b], 40).size, 0);
  assert.deepEqual([...fit([a, b], 25).entries()], [[a, [4]], [b, [3]]]);
  assert.deepEqual([...fit([a, b], 10).entries()], [[a, [4]], [b, []]]);
  assert.equal(a.history.undo.length, 2, 'the sounds themselves are not changed');
  // One with something to redo is left alone, also when that means going over.
  const redo = withUndo([step(1, 10)], [step(9, 10)]);
  assert.deepEqual([...fit([redo, b], 5).entries()], [[b, []]]);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Sounds = require('../src/sounds.js');

const doc = (name) => ({ name });
const step = (turn, bytes = 1) => ({ turn, bytes });
const withUndo = (undo, redo = []) => ({ ...Sounds.sound(), history: { limit: 50, undo, redo } });

test('copies count in full, since each of them has a file and is opened on its own', () => {
  const chs = [{ byteLength: 600 }, { byteLength: 600 }], sound = (one) => ({ doc: one });
  const list = [sound({ chs }), sound({ chs }), sound(null)];
  assert.equal(Sounds.hasRoom(list, chs, 3600), true);
  assert.equal(Sounds.hasRoom(list, chs, 3599), false);
  assert.equal(Sounds.hasRoom([], chs), true);
});

test('a new work has no sounds, shows one with nothing in it, and has nothing to save', () => {
  const w = Sounds.work(7);
  assert.deepEqual(w.sounds, []);
  assert.equal(w.shown.doc, null);
  assert.equal(w.shown.history.limit, 7);
  assert.equal(Sounds.unsaved(w, null), false);
  assert.equal(Sounds.unsaved(w, 'Ada'), false);
  assert.equal(Sounds.untouched(w), true);
});

test('the song every work has is nothing to save until something is done in it', () => {
  const blank = { tempo: 120 }, other = { tempo: 99 };
  const w = Sounds.work(7, blank);
  assert.deepEqual([w.song, Sounds.hasSong(w), Sounds.unsaved(w, null), Sounds.unsaved(w, 'Ada')], [blank, false, false, false]);
  w.song = other;
  assert.deepEqual([Sounds.hasSong(w), Sounds.unsaved(w, null)], [true, true]);
  w.savedSong = other;
  assert.deepEqual([Sounds.hasSong(w), Sounds.unsaved(w, null)], [true, false]);
  w.song = blank; // everything undone after it was saved
  assert.equal(Sounds.unsaved(w, null), true);
  // One that was opened is a song, whatever it has.
  const opened = { ...Sounds.work(7, blank), blank: null };
  assert.deepEqual([Sounds.hasSong(opened), Sounds.unsaved(opened, 'Ada')], [true, false]);
});

test('a project opened over a song alone can be gone back from, over nothing it cannot', () => {
  const opened = Sounds.work(7), song = { ...Sounds.work(7, {}), song: {} };
  Sounds.openOver(opened, song, 'Ada');
  assert.equal(Sounds.goBack(opened, 'Bea').work, song);
  const other = Sounds.work(7);
  Sounds.openOver(other, Sounds.work(7, {}), 'Ada');
  assert.equal(Sounds.goBack(other, 'Bea'), null);
});

test('Close project: undo takes the same work back to its project and redo away again, once each, and not after a change', () => {
  const work = Sounds.work(7);
  work.touched = true; // something was done in the project before it was closed
  Sounds.closeOver(work, 'Ada');
  const back = Sounds.goBack(work, null);
  assert.deepEqual([back.work === work, back.project], [true, 'Ada']);
  assert.equal(Sounds.goBack(work, 'Ada'), null, 'it is not linked to itself: a second undo goes nowhere');
  const forward = Sounds.goForward(work, 'Ada');
  assert.deepEqual([forward.work === work, forward.project], [true, null]);
  assert.equal(Sounds.goForward(work, null), null);
  assert.equal(Sounds.goBack(work, null).project, 'Ada', 'undo again after redo');
  Sounds.goForward(work, 'Ada');
  work.touched = true; // a change after Close project
  assert.equal(Sounds.goBack(work, null), null);
});

// Code review 2026-12-11 (first-run, 1): Close project right after Open project took the way back to what was open before it.
test('Open project, then Close project: undo goes back into the project, and then to what was open before it, and redo comes back', () => {
  const old = { ...Sounds.work(7, {}), song: {} }, work = Sounds.work(7);
  Sounds.openOver(work, old, 'Bea');
  Sounds.closeOver(work, 'Ada');
  const ways = [];
  const say = (to) => ways.push(to && [to.work === work ? 'work' : 'old', to.project]);
  say(Sounds.goBack(work, null));
  say(Sounds.goBack(work, 'Ada'));
  say(Sounds.goForward(old, 'Bea'));
  say(Sounds.goForward(work, 'Ada'));
  say(Sounds.goBack(work, null));
  say(Sounds.goBack(work, 'Ada'));
  assert.deepEqual(ways, [['work', 'Ada'], ['old', 'Bea'], ['work', 'Ada'], ['work', null], ['work', 'Ada'], ['old', 'Bea']]);
});

test('forgetProjects: with another projects folder, undo and redo still go to the works, with no project', () => {
  const old = { ...Sounds.work(7, {}), song: {} }, work = Sounds.work(7);
  Sounds.openOver(work, old, 'Bea');
  Sounds.closeOver(work, 'Ada');
  Sounds.forgetProjects(work);
  const back = [Sounds.goBack(work, null), Sounds.goBack(work, null)];
  assert.deepEqual(back.map((to) => [to.work === old ? 'old' : 'work', to.project]), [['work', null], ['old', null]]);
  // And from the work gone back to: its redo, and what that one's own links say.
  old.after.project = 'Ada';
  work.after.project = 'Ada';
  Sounds.forgetProjects(old);
  assert.deepEqual([old.after.project, work.after.project], [null, null]);
});

test('Close project is the newest step: undo and redo go to the project before the sounds\' own steps, Open project\'s do not', () => {
  const work = Sounds.work(7);
  assert.deepEqual([Sounds.projectFirst(work, 'back'), Sounds.projectFirst(work, 'forward')], [false, false]);
  Sounds.closeOver(work, 'Ada');
  assert.deepEqual([Sounds.projectFirst(work, 'back'), Sounds.projectFirst(work, 'forward')], [true, false]);
  Sounds.goBack(work, null);
  assert.deepEqual([Sounds.projectFirst(work, 'back'), Sounds.projectFirst(work, 'forward')], [false, true]);
  Sounds.goForward(work, 'Ada');
  work.touched = true;
  assert.equal(Sounds.projectFirst(work, 'back'), false, 'after a change the sound\'s own steps are undone');
  const opened = Sounds.work(7), song = { ...Sounds.work(7, {}), song: {} };
  Sounds.openOver(opened, song, 'Ada');
  assert.equal(Sounds.projectFirst(opened, 'back'), false);
});

test('a name the list has gets a number before its extension, in any case', () => {
  assert.equal(Sounds.freeName('step.wav', []), 'step.wav');
  assert.equal(Sounds.freeName('step.wav', ['Step.WAV']), 'step_2.wav');
  assert.equal(Sounds.freeName('step.wav', ['step.wav', 'step_2.wav']), 'step_3.wav');
  assert.equal(Sounds.freeName('audio', ['audio']), 'audio_2');
  assert.equal(Sounds.freeName('a.b.wav', ['a.b.wav']), 'a.b_2.wav');
  assert.equal(Sounds.freeName('a_2.wav', ['a.wav', 'a_2.wav']), 'a_3.wav', 'a copy of a copy');
  assert.equal(Sounds.freeName('step_04.wav', ['step_04.wav']), 'step_04_2.wav', 'a name with a number of its own');
});

test('a name is cut in its middle: its end and extension are kept', () => {
  assert.deepEqual(Sounds.nameParts('footstep_gravel_30.wav'), ['footstep_grave', 'l_30.wav']);
  assert.deepEqual(Sounds.nameParts('a.wav'), ['a.w', 'av']);
  assert.deepEqual(Sounds.nameParts('generated'), ['gener', 'ated']);
  for (const name of ['', 'x', 'a.b.c.flac', 'n'.repeat(80) + '.wav', 'ends.with.a.very_long_extension']) assert.equal(Sounds.nameParts(name).join(''), name);
});

test('a name that does not fit is cut in its middle, as long as fits, for a list that cannot cut it itself (UX review 2026-12-08, L8)', () => {
  const upTo = (n) => (text) => text.length <= n; // a character for each unit of width
  const name = 'Snare_top-mic_close_rr1.wav';
  assert.equal(Sounds.middleCut(name, upTo(40)), name, 'one that fits is as it is');
  assert.equal(Sounds.middleCut(name, upTo(20)), 'Snare_top-m…_rr1.wav');
  assert.equal(Sounds.middleCut('Snare_top-mic_close_rr2.wav', upTo(20)), 'Snare_top-m…_rr2.wav', 'takes with the same start are told apart');
  assert.equal(Sounds.middleCut(name, upTo(10)), 'S…_rr1.wav');
  assert.equal(Sounds.middleCut(name, upTo(3)), '…_rr1.wav', 'its end is kept when nothing more fits');
  for (let n = 9; n <= 27; n++) assert.equal(Sounds.middleCut(name, upTo(n)).length, n === 27 ? 27 : n, 'as long as fits: ' + n);
  assert.equal(Sounds.middleCut(name, upTo(26)), 'Snare_top-mic_clo…_rr1.wav');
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

test('a work is untouched until something is done, and stays touched when that is undone or saved', () => {
  const w = Sounds.work(50);
  assert.equal(Sounds.untouched(w), true);
  w.touched = true;
  w.marked = Sounds.mark(w.sounds);
  assert.equal(Sounds.untouched(w), false);
});

test('only one work before and one after are kept, however many projects are opened', () => {
  // As they are when they have been opened: with a sound, and nothing done.
  const opened = () => { const w = Sounds.work(50); w.sounds.push(Sounds.sound({ id: 1 })); w.marked = Sounds.mark(w.sounds); return w; };
  const [a, b, c] = [opened(), opened(), opened()];
  Sounds.openOver(b, a, 'A');
  Sounds.openOver(c, b, 'B');
  assert.deepEqual([c.before.work, c.before.project], [b, 'B']);
  assert.equal(b.before, null, 'what was before that is let go');
  const back = Sounds.goBack(c, 'C');
  assert.deepEqual([back.work, back.project, b.after.work, b.after.project], [b, 'B', c, 'C']);
  const forward = Sounds.goForward(b, 'B');
  assert.deepEqual([forward.work, forward.project, c.before.work, c.before.project], [c, 'C', b, 'B']);
  assert.equal(Sounds.goBack(a, 'A'), null);
  assert.equal(Sounds.goForward(a, 'A'), null);
  Sounds.openOver(Sounds.work(50), b, 'B');
  assert.equal(b.after, null, 'and so is what could be redone');
  const empty = Sounds.work(50);
  Sounds.openOver(empty, Sounds.work(50), null);
  assert.equal(empty.before, null, 'there is nothing to go back to when nothing was open');
});

test('a work that something has been done in is not gone back from', () => {
  const a = Sounds.work(50), b = Sounds.work(50);
  a.sounds.push(Sounds.sound({ id: 1 }));
  Sounds.openOver(b, a, 'A');
  assert.equal(b.before.work, a);
  assert.equal(Sounds.untouched(b), true);
  b.touched = true;
  assert.equal(Sounds.goBack(b, 'B'), null);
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

test('why more sounds cannot be opened is said before any is, or \'\' when they can', () => {
  const one = { doc: { chs: [new Float32Array(10)] } }, work = (count, nextId = 5) => ({ sounds: Array.from({ length: count }, () => one), nextId });
  assert.equal(Sounds.refusal(work(3), 1, 40), '');
  assert.equal(Sounds.refusal(work(Sounds.MOST - 2), 2, 0), '');
  assert.match(Sounds.refusal(work(Sounds.MOST - 1), 2, 0), new RegExp('already ' + (Sounds.MOST - 1) + ' sounds here, and there can be ' + Sounds.MOST));
  assert.equal(Sounds.refusal(work(1, Sounds.LAST_ID), 1, 0), '');
  assert.match(Sounds.refusal(work(1, Sounds.LAST_ID), 2, 0), /no numbers left/);
  assert.equal(Sounds.refusal(work(2), 1, Sounds.MOST_BYTES - 80), '');
  assert.equal(Sounds.refusal(work(2), 1, Sounds.MOST_BYTES - 79), Sounds.NO_ROOM);
});

// A sound with a tab exists until the tab is closed, also one that Wave made (John, 2026-12-06: "Ja, samma regel"; code review
// 2026-12-06-6, finding 2).
test('a sound that was made from the song goes when it is made again, also when it has been saved, but not when it has a tab or has been changed', () => {
  const make = (id, tab) => Sounds.sound({ id, name: id + '.wav', tab, doc: { sr: 44100, chs: [new Float32Array(10)] } });
  const one = make(1, true), two = make(2, false), three = make(3, false), four = make(4, false);
  for (const sound of [one, two, three, four]) sound.stored = { project: 'x', doc: sound.doc };
  const made = (sound) => [sound.id, { sound, doc: sound.doc, made: true }];
  const work = { sounds: [one, two, three, four], brought: new Map([made(one), made(two), [3, { sound: three, doc: three.doc }], made(four)]) };
  two.doc = { ...two.doc };
  const after = Sounds.settle(work, new Set());
  assert.deepEqual([after.sounds, [...after.brought.keys()], after.brought.get(4).made], [[one, two], [3, 4], true]);
  assert.deepEqual(Sounds.settle(after, new Set([3, 4])).sounds, [one, two, three, four]);
});

test('the sounds that came with a preset are open as long as the song has them, and come back when that is undone', () => {
  const make = (id, tab = false, size = 10) => Sounds.sound({ id, name: 's' + id, tab, doc: { sr: 44100, chs: [new Float32Array(size)] } });
  const own = make(1, true), a = make(2), b = make(3), brought = new Map([a, b].map((sound) => [sound.id, { sound, doc: sound.doc }]));
  const ids = (...list) => new Set(list), of = ({ sounds }) => sounds.map((sound) => sound.id);
  let work = { sounds: [own, a, b], brought };
  const step = (...args) => { work = Sounds.settle(work, ...args); return of(work); };
  assert.deepEqual([step(ids(2, 3)), step(ids(3)), step(ids()), step(ids(2)), step(ids(1, 2, 3))], [[1, 2, 3], [1, 3], [1], [1, 2], [1, 2, 3]]);
  assert.equal(work.sounds[1], a, 'the very same');
  // What has been given a tab (Edit sound), or has been changed, is one's own.
  a.tab = true;
  assert.deepEqual([step(ids(2, 3)), step(ids())], [[1, 2, 3], [1, 2]]);
  step(ids(3));
  b.doc = { ...b.doc };
  assert.deepEqual([step(ids(3)), step(ids()), work.brought.size], [[1, 2, 3], [1, 2, 3], 0]);
  // One that a project has, with no tab, still follows the song: saving it does not make it one's own (John, 2026-12-06).
  const e = make(6), ofProject = { sounds: [own, e], brought: new Map([[6, { sound: e, doc: e.doc }]]) };
  e.stored = { project: 'x' };
  assert.deepEqual([of(Sounds.settle(ofProject, ids())), [...Sounds.settle(ofProject, ids()).brought.keys()]], [[1], [6]]);
  // There are never more than there can be, also when one comes back.
  const c = make(4), d = make(5), away = { sounds: [own], brought: new Map([c, d].map((sound) => [sound.id, { sound, doc: sound.doc }])) };
  const full = Array.from({ length: Sounds.MOST - 1 }, (_, i) => make(i + 10, true));
  assert.equal(Sounds.settle({ sounds: full, brought: away.brought }, ids(4, 5)).sounds.length, Sounds.MOST);
  // Those that are away do not take too much room: the oldest goes first.
  const kept = Sounds.settle(away, ids(), 40);
  assert.deepEqual([...kept.brought.keys()], [5]);
  assert.deepEqual([of(Sounds.settle(kept, ids(4, 5))), [...Sounds.settle(away, ids(4, 5), 0).brought.keys()]], [[1, 5], [4, 5]]);
});

test('a sound whose tab is closed while the song plays it follows the song from then on, as one that came with a preset', () => {
  const make = (id, tab = true) => Sounds.sound({ id, name: 's' + id, tab, doc: { sr: 44100, chs: [new Float32Array(10)] } });
  const ids = (...list) => new Set(list), of = ({ sounds }) => sounds.map((one) => one.id);
  const own = make(1), played = make(2), quiet = make(3, false);
  assert.deepEqual(Sounds.tabbed([own, quiet, played]), [own, played]);
  assert.equal(Sounds.sound().tab, true, 'a sound has a tab unless it is told otherwise');
  played.tab = false;
  let work = { sounds: [own, played], brought: Sounds.untabbed(new Map(), played) };
  assert.deepEqual([...work.brought], [[2, { sound: played, doc: played.doc, made: false }]]);
  assert.deepEqual(of(work = Sounds.settle(work, ids(2))), [1, 2], 'it stays while the song plays it');
  assert.deepEqual(of(work = Sounds.settle(work, ids())), [1], 'and goes when it does not');
  assert.deepEqual(of(Sounds.settle(work, ids(2))), [1, 2], 'and comes back with undo');
  // One that Wave made stays one that Wave made, unless it has been changed: then it is held to what it is now.
  const made = make(4), byWave = new Map([[4, { sound: made, doc: made.doc, made: true }]]);
  assert.equal(Sounds.untabbed(byWave, made).get(4).made, true);
  made.doc = { ...made.doc };
  assert.deepEqual([Sounds.untabbed(byWave, made).get(4).made, Sounds.untabbed(byWave, made).get(4).doc], [false, made.doc]);
  assert.equal(byWave.get(4).doc !== made.doc, true, 'the map it was given is not changed');
});

test('a sound has what is kept nowhere else when it is changed since it was opened or saved, and since it came with the song', () => {
  const doc = { sr: 44100, chs: [new Float32Array(10)] }, edited = { ...doc };
  const of = (fields) => Sounds.unkept(Sounds.sound({ doc, ...fields }));
  assert.deepEqual([of({ savedDoc: doc }), of({ tab: false, cameDoc: doc }), of({}), of({ tab: false, cameDoc: edited })], [false, false, true, true]);
  const recording = Sounds.sound({ doc, tab: false, cameDoc: doc });
  assert.deepEqual([Sounds.changed(recording), Sounds.unkept(recording)], [true, false], 'a preset\'s recording is not saved in the project, and nothing of it is lost');
  recording.doc = edited;
  assert.equal(Sounds.unkept(recording), true);
  recording.savedDoc = edited;
  assert.equal(Sounds.unkept(recording), false);
});

test('with no sound shown, Edit says how many of the song\'s sounds have no tab and where they are opened', () => {
  const plain = 'Drop sounds here, or use Open file';
  const make = (tab) => Sounds.sound({ tab });
  assert.deepEqual(Sounds.emptyWords([], plain), { hint: plain, name: 'No sound open' });
  assert.deepEqual(Sounds.emptyWords([make(false)], plain), { hint: 'The song has a sound that has no tab. Edit sound in Sound (F4) opens one here. Or drop sounds here, or use Open file', name: 'No sound shown' });
  assert.match(Sounds.emptyWords([make(false), make(true), make(false)], plain).hint, /^The song has 2 sounds that have no tab\. /);
});

test('when the sound shown goes, the one shown instead has a tab, at its place among those that had one', () => {
  const make = (id, tab = true) => Sounds.sound({ id, tab });
  const [a, b, c, d] = [make(1), make(2, false), make(3), make(4)];
  assert.equal(Sounds.shownAfter([a, b, c, d], [a, b, d], c), d);
  assert.equal(Sounds.shownAfter([a, b, c, d], [a, b, c], d), c, 'the last goes: the one before it');
  assert.equal(Sounds.shownAfter([a, b, c, d], [a, b, c, d], Sounds.sound()), a, 'none was shown: the first');
  assert.equal(Sounds.shownAfter([a, b], [b], a), null, 'none has a tab');
});

test('a changed sound that is exported counts as saved, and is still in no project until that is saved or it is changed again', () => {
  const opened = {}, changed = {}, sound = { doc: opened, savedDoc: opened };
  const work = { sounds: [sound] };
  Sounds.exported(sound, opened);
  assert.equal(Sounds.onlyOut(work), false, 'opened and exported as it was: the file is there');
  sound.doc = changed;
  Sounds.exported(sound, changed);
  Sounds.exported(sound, changed); // and once more
  assert.deepEqual([Sounds.changed(sound), Sounds.onlyOut(work)], [false, true]);
  sound.doc = opened;
  assert.equal(Sounds.onlyOut(work), false);
});

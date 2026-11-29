'use strict';
// src/project.js: how a file is opened, the project's own WAV, project.json,
// and what opening a project does with files that are missing or changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/project.js');

const sha = (c) => c.repeat(64);
const f = (name, size = 10, c = 'a') => ({ name, size, sha256: sha(c) });

test('a video goes to FFmpeg first, other sound to the browser engine and then FFmpeg', () => {
  assert.deepEqual(P.steps('clip.mp4', true), ['ffmpeg']);
  assert.deepEqual(P.steps('CLIP.MOV', true), ['ffmpeg']);
  assert.deepEqual(P.steps('take.webm', true), ['ffmpeg']);
  assert.deepEqual(P.steps('laugh.wav', true), ['browser', 'ffmpeg']);
  assert.deepEqual(P.steps('old.aiff', true), ['browser', 'ffmpeg']);
  assert.deepEqual(P.steps('noext', true), ['browser', 'ffmpeg']);
  assert.deepEqual(P.steps('clip.mp4', false), ['browser']);
  assert.deepEqual(P.steps('laugh.wav', false), ['browser']);
  assert.equal(P.isVideo('a.b.mkv'), true);
  assert.equal(P.isVideo('mkv'), false);
  assert.equal(P.ext('C:\\x.y\\file'), '');
});

test('the open dialog takes video and FFmpeg sound only when FFmpeg is there', () => {
  const without = P.filters(false);
  assert.deepEqual(without[0], { name: 'Sound', extensions: ['wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'weba'] });
  assert.deepEqual(without[1], { name: 'All files', extensions: ['*'] });
  const withIt = P.filters(true);
  assert.equal(withIt[0].name, 'Sound and video');
  for (const e of ['wav', 'aiff', 'wma', 'mp4', 'mov', 'mkv', 'webm']) assert.ok(withIt[0].extensions.includes(e), e);
  assert.deepEqual(withIt[1], { name: 'All files', extensions: ['*'] });
  // The list handed out is a copy: changing it does not change the next one.
  without[0].extensions.push('x');
  assert.equal(P.filters(false)[0].extensions.includes('x'), false);
});

test('why a file could not be opened: no sound, or FFmpeg missing', () => {
  assert.equal(P.openError('Stream map \'0:a:0\' matches no streams.', true), 'there is no sound in it.');
  assert.equal(P.openError('Unable to decode audio data', true), 'Unable to decode audio data.');
  assert.equal(P.openError('Unable to decode audio data', false),
    'Unable to decode audio data. FFmpeg is not there, so Wave opens only what the browser engine plays itself: WAV, MP3, OGG, FLAC, M4A and Opus.');
  assert.equal(P.openError('', true), 'it could not be read.');
});

test('the stem a file is named after', () => {
  assert.equal(P.stem('laughing.wav'), 'laughing');
  assert.equal(P.stem('a.b.mp4'), 'a.b');
  assert.equal(P.stem('.wav'), 'audio');
  assert.equal(P.stem(''), 'audio');
  assert.equal(P.stem('x'.repeat(130) + '.wav'), 'x'.repeat(100));
});

test('the project\'s own WAV: its old name again, else the first free one', () => {
  assert.equal(P.editName('laughing', null, [], []), 'laughing-project.wav');
  assert.equal(P.editName('laughing', 'laughing-project.wav', ['laughing-project.wav', 'project.json'], ['laughing.wav']), 'laughing-project.wav');
  assert.equal(P.editName('laughing', 'Laughing-Project-3.wav', ['Laughing-Project-3.wav'], []), 'Laughing-Project-3.wav');
  // A file of that name that is not the project's own is never replaced.
  assert.equal(P.editName('laughing', null, ['LAUGHING-project.wav'], []), 'laughing-project-2.wav');
  assert.equal(P.editName('laughing', 'other-project.wav', ['laughing-project.wav', 'laughing-project-2.wav'], []), 'laughing-project-3.wav');
  // Nor the source copied in, even when project.json named it.
  assert.equal(P.editName('laughing', 'laughing-project.wav', [], ['laughing-project.wav']), 'laughing-project-2.wav');
  // A name like it but not its own: laughing-projects.wav, laughing-project-x.wav.
  assert.equal(P.editName('laughing', 'laughing-projects.wav', [], []), 'laughing-project.wav');
  assert.equal(P.editName('laughing', 'laughing-project-x.wav', [], []), 'laughing-project.wav');
  // The stem is taken as text, not as a pattern.
  assert.equal(P.editName('a.b', 'aXb-project.wav', [], []), 'a.b-project.wav');
});

const aPrint = (name, k = 1) => ({ name, size: k, sha256: String(k % 10).repeat(64) });
const one = (id, more = {}) => ({ id, name: 's' + id + '.wav', sampleRate: 44100, channels: 1, samples: 10, source: null, edit: aPrint('s' + id + '-project.wav', id), ...more });

test('several WAVs at one save: each its own name, also when the sounds are called the same', () => {
  const names = (sounds, listing = [], keep = [], earlier) => WaveProject.editNames(sounds, listing, keep, earlier);
  assert.deepEqual(names([{ stem: 'a' }, { stem: 'a' }, { stem: 'b' }]), ['a-project.wav', 'a-project-2.wav', 'b-project.wav']);
  // A sound's own WAV again, also when another one with its name comes before it.
  assert.deepEqual(names([{ stem: 'a' }, { stem: 'a', previous: 'a-project.wav' }], ['a-project.wav']), ['a-project-2.wav', 'a-project.wav']);
  assert.deepEqual(names([{ stem: 'a' }], [], ['A-project.wav']), ['a-project-2.wav'], 'one that is kept');
  // What an earlier sound had is used again, once; another file never is.
  assert.deepEqual(names([{ stem: 'a' }, { stem: 'a' }], ['a-project.wav', 'a-project-2.wav'], [], ['a-project.wav']), ['a-project.wav', 'a-project-3.wav']);
  assert.deepEqual(names([{ stem: 'b' }], ['a-project.wav'], [], ['a-project.wav']), ['b-project.wav']);
});

test('project.json: what is written, and what is read back', () => {
  const sounds = [one(3, { source: { ...aPrint('click.wav', 7), copied: true } }), one(8)];
  const data = JSON.parse(JSON.stringify(WaveProject.record({ nextId: 12, shown: 8, sounds })));
  assert.deepEqual(data, { app: 'wave', version: 2, nextId: 12, shown: 8, sounds: [one(3, { source: aPrint('click.wav', 7) }), one(8)] });
  assert.deepEqual(WaveProject.read(data), { nextId: 12, shown: 8, sounds: data.sounds });
  assert.deepEqual(WaveProject.read(JSON.parse(JSON.stringify(WaveProject.record({ nextId: 5, shown: null, sounds: [] })))), { nextId: 5, shown: null, sounds: [] });
});

test('a project of version 1 is read as a list with its one sound', () => {
  const { id, ...old } = one(1, { source: aPrint('click.wav', 7) });
  assert.deepEqual(WaveProject.read({ app: 'wave', version: 1, ...old }), { nextId: 2, shown: 1, sounds: [{ id, ...old }] });
  assert.equal(WaveProject.read({ app: 'wave', version: 1, edit: aPrint('x-project.wav') }).sounds[0].name, 'x-project.wav');
});

test('ids are never used again, and what is shown is there', () => {
  const read = (more) => WaveProject.read({ app: 'wave', version: 2, sounds: [one(4), one(9)], ...more });
  assert.equal(read({ nextId: 2 }).nextId, 10);
  assert.equal(read({ nextId: 'x' }).nextId, 10);
  assert.equal(read({ nextId: 30, shown: 5 }).nextId, 30);
  assert.equal(read({ shown: 5 }).shown, 4);
  assert.equal(read({ shown: 9 }).shown, 9);
});

test('project.json that is not a Wave project, is from a newer Wave, or has wrong sounds is refused with a sentence', () => {
  const refuse = (data, why) => assert.throws(() => WaveProject.read(data), why);
  const v2 = (sounds) => ({ app: 'wave', version: 2, nextId: 1, sounds });
  for (const bad of [null, 5, {}, { app: 'cut' }]) refuse(bad, /not a Wave project/);
  refuse({ app: 'wave', version: 3, sounds: [] }, /newer version of Wave/);
  refuse({ app: 'wave', version: 1 }, /which file holds the edited sound/);
  refuse(v2([null]), /which file holds the edited sound/);
  refuse(v2([one(1, { edit: { name: 'a', size: 1, sha256: 'no' } })]), /which file holds the edited sound/);
  refuse(v2([one(1, { source: { name: '' } })]), /source sound wrongly/);
  for (const ids of [[1, 1], [0], [-1], [1.5], ['1'], [undefined]]) refuse(v2(ids.map((id) => one(1, { id }))), /numbers its sounds wrongly/);
  refuse(v2(Array.from({ length: 501 }, (_, i) => one(i + 1))), /more than 500 sounds/);
});

test('what Save project says: the file of a single sound, else how many and which were written', () => {
  const say = (files, written, copied = [], notes = []) => WaveProject.savedText('Ada', { files, written, copied, notes });
  assert.equal(say(['a.wav'], []), 'Saved the project Ada: a.wav.');
  assert.equal(say(['a.wav'], ['a.wav'], ['x.mp3']), 'Saved the project Ada: a.wav, and x.mp3 copied in.');
  assert.equal(say([], []), 'Saved the project Ada: no sounds.');
  assert.equal(say(['a', 'b'], []), 'Saved the project Ada: 2 sounds, none of them changed.');
  assert.equal(say(['a', 'b', 'c'], ['a', 'c'], ['x', 'y', 'z'], ['One note.', 'Two.']), 'Saved the project Ada: 3 sounds, a and c written, and x, y and z copied in. One note. Two.');
  assert.equal(say(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']), 'Saved the project Ada: 4 sounds, 4 of them written.');
});

test('a file is ok, changed (there, but not what was saved) or missing', () => {
  const checks = [{ name: 'a.wav', ok: true }, { name: 'b.wav', ok: false }, { name: 'c.wav', ok: false }];
  assert.equal(P.fileState(f('a.wav'), checks, []), 'ok');
  assert.equal(P.fileState(f('b.wav'), checks, ['B.WAV']), 'changed');
  assert.equal(P.fileState(f('c.wav'), checks, ['b.wav']), 'missing');
  assert.equal(P.fileState(f('d.wav'), checks, []), 'missing');
});

test('opening a project: the edited sound, else the source, and a word about what is wrong', () => {
  const project = { name: 'l.wav', source: f('l.wav'), edit: f('l-project.wav') };
  const ok = (...names) => names.map((name) => ({ name, ok: true }));
  const bad = (...names) => names.map((name) => ({ name, ok: false }));
  assert.deepEqual(P.plan(project, ok('l.wav', 'l-project.wav'), ['l.wav', 'l-project.wav']), { open: 'edit', problems: [], sourceThere: true });
  assert.deepEqual(P.plan(project, [...ok('l.wav'), ...bad('l-project.wav')], ['l.wav', 'l-project.wav']),
    { open: 'edit', problems: ['l-project.wav has changed since the project was saved'], sourceThere: true });
  assert.deepEqual(P.plan(project, [...ok('l.wav'), ...bad('l-project.wav')], ['l.wav']),
    { open: 'source', problems: ['the edited sound l-project.wav is missing, so the source l.wav was opened instead'], sourceThere: true });
  assert.deepEqual(P.plan(project, bad('l.wav', 'l-project.wav'), ['l.wav']), {
    open: 'source',
    problems: ['the edited sound l-project.wav is missing, so the source l.wav was opened instead', 'the source sound l.wav has changed since the project was saved'],
    sourceThere: true,
  });
  assert.deepEqual(P.plan(project, bad('l.wav', 'l-project.wav'), []),
    { open: null, problems: ['the edited sound l-project.wav is missing', 'the source sound l.wav is missing'], sourceThere: false });
  assert.deepEqual(P.plan(project, [...bad('l.wav'), ...ok('l-project.wav')], ['l-project.wav']),
    { open: 'edit', problems: ['the source sound l.wav is missing'], sourceThere: false });
  const generated = { name: 'g.wav', source: null, edit: f('g-project.wav') };
  assert.deepEqual(P.plan(generated, bad('g-project.wav'), []), { open: null, problems: ['the edited sound g-project.wav is missing'], sourceThere: false });
  assert.deepEqual(P.plan(generated, ok('g-project.wav'), ['g-project.wav']), { open: 'edit', problems: [], sourceThere: false });
});

test('which names a folder already has, in any case', () => {
  assert.deepEqual(P.clashes(['a_1.wav', 'a_2.wav', 'a_3.wav'], ['A_2.WAV', 'a_3.wav', 'x']), ['a_2.wav', 'a_3.wav']);
  assert.deepEqual(P.clashes(['a_1.wav'], []), []);
});

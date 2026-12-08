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
  assert.deepEqual(['Vol. 2', ' .. ', '', null, 'a/b:c', 'con', 'PROJEC~1', 'dots...', '\u00a0.\ufeffodd\u00a0.\u00a0', 'x'.repeat(70)].map((name) => P.fileName(name, 60)), ['Vol. 2', '', '', '', 'a-b-c', '_con', 'PROJEC-1', 'dots', 'odd', 'x'.repeat(60)]);
});

test('an export is named as the sound is, and -edit only when that is the name of the file it came from', () => {
  const file = (where) => ({ path: where, entry: null });
  assert.equal(P.exportName('Tone', 'wav', null), 'Tone.wav', 'a made sound');
  assert.equal(P.exportName('coin_pickup', 'ogg', file('C:\\sfx\\laugh.wav')), 'coin_pickup.ogg', 'a renamed sound');
  assert.equal(P.exportName('laugh.wav', 'wav', file('C:\\sfx\\laugh.wav')), 'laugh-edit.wav', 'its source');
  assert.equal(P.exportName('laugh.wav', 'wav', file('C:/sfx/LAUGH.WAV')), 'laugh-edit.wav', 'in any case, after either slash');
  assert.equal(P.exportName('laugh.wav', 'ogg', file('C:\\sfx\\laugh.wav')), 'laugh.ogg', 'another kind is another file');
  assert.equal(P.exportName('laugh.wav', 'mp3', file('C:\\sfx\\laugh.mp3')), 'laugh-edit.mp3');
  assert.equal(P.exportName('laugh_2.wav', 'wav', file('C:\\sfx\\laugh.wav')), 'laugh_2.wav', 'a second copy');
  assert.equal(P.exportName('laugh.wav', 'wav', { path: null, entry: { name: 'laugh.wav' } }), 'laugh-edit.wav', 'a source missing in a project');
  assert.equal(P.exportName('a/b:c', 'wav', null), 'a-b-c.wav', 'always a name a file can have');
  assert.equal(P.exportName('', 'wav', null), 'audio.wav');
});

test('Rename: what is typed is the name, a file\'s name, and the extension stays', () => {
  assert.deepEqual(P.nameParts('laugh.wav'), ['laugh', '.wav']);
  assert.deepEqual(P.nameParts('Vol. 2'), ['Vol. 2', '']);
  assert.deepEqual(P.nameParts('a.b.mp3'), ['a.b', '.mp3']);
  assert.equal(P.renamed('laugh.wav', 'coin_pickup'), 'coin_pickup.wav');
  assert.equal(P.renamed('laugh.wav', '  coin.WAV '), 'coin.wav', 'its own extension typed');
  // An ending Wave opens is left out, so that the exports are coin.wav and coin.ogg (UX review 2026-12-06-4, L5).
  for (const typed of ['coin.ogg', 'coin.MP3', 'coin.aiff', 'coin.mp4']) assert.equal(P.renamed('laugh.wav', typed), 'coin.wav', typed);
  assert.equal(P.renamed('laugh.wav', 'coin.ogg.wav'), 'coin.ogg.wav', 'one ending is left out');
  assert.equal(P.renamed('laugh.wav', 'v1.2'), 'v1.2.wav', 'what is not an ending is part of the name');
  assert.equal(P.renamed('Vol. 2', 'coin.ogg'), 'coin.ogg', 'a sound with no ending of its own keeps what is typed');
  assert.equal(P.renamed('Vol. 2', 'Vol. 3'), 'Vol. 3');
  assert.equal(P.renamed('laugh.wav', 'a/b:c'), 'a-b-c.wav');
  assert.equal(P.renamed('laugh.wav', 'con'), '_con.wav');
  assert.equal(P.renamed('laugh.wav', 'x'.repeat(130)), 'x'.repeat(100) + '.wav');
  for (const empty of ['', '   ', '.wav', '...', null]) assert.equal(P.renamed('laugh.wav', empty), '', JSON.stringify(empty));
  // Whatever it is called, its exports are named after it.
  for (const typed of ['coin', 'a.b', 'Vol. 2', 'x'.repeat(130)]) {
    const name = P.renamed('laugh.wav', typed);
    assert.equal(P.exportName(name, 'wav', null), P.stem(name) + '.wav');
    assert.ok(P.stem(name).length <= 100);
  }
});

// The status line is one row, so it says what one would not guess and nothing more (UX review 2026-12-06-4, L6).
test('what Rename says: the old name and the new, why there is a number, an ending left out, and -edit', () => {
  const said = (typed, more = {}) => P.renamedText({ old: 'take3.wav', name: P.renamed('take3.wav', typed), clash: '', typed, source: null, ...more });
  assert.equal(said('coin'), 'Renamed take3.wav to coin.wav.');
  assert.equal(said('coin.WAV'), 'Renamed take3.wav to coin.wav.', 'its own ending is no news');
  assert.equal(said('coin.ogg'), 'Renamed take3.wav to coin.wav. The ending stays .wav.');
  assert.equal(said('coin', { name: 'coin_2.wav', clash: 'coin.mp3' }), 'Renamed take3.wav to coin_2.wav, since another sound is called coin.mp3.');
  assert.equal(said('laugh', { source: { path: 'C:\\sfx\\laugh.wav', entry: null } }),
    'Renamed take3.wav to laugh.wav. Its exports are called laugh-edit.wav and so on, so as not to take the name of the file it came from.');
});

// Exports are named after the stem, so coin.wav and coin.mp3 would both be coin.ogg (code review 2026-12-06).
test('Rename: a name whose exports another sound has gets a number, also with another extension', () => {
  assert.deepEqual(P.unclashed('coin.wav', ['laugh.wav']), { name: 'coin.wav', clash: '' });
  assert.deepEqual(P.unclashed('coin.wav', ['COIN.mp3']), { name: 'coin_2.wav', clash: 'COIN.mp3' }, 'both would be coin.ogg');
  assert.deepEqual(P.unclashed('coin.wav', ['coin.wav', 'coin_2.ogg']), { name: 'coin_3.wav', clash: 'coin.wav' });
  assert.deepEqual(P.unclashed('step_2.wav', ['step.wav', 'step_2.ogg']), { name: 'step_3.wav', clash: 'step_2.ogg' }, 'numbered on from step');
  assert.deepEqual(P.unclashed('step_04.wav', ['step_04.mp3']), { name: 'step_04_2.wav', clash: 'step_04.mp3' }, 'with no step, step_04 is a name of its own');
  // However long the name or wherever its dot, the number is part of what its exports are called, and there is one.
  const long = 'x'.repeat(100) + '.wav';
  assert.equal(P.unclashed(long, [long, 'x'.repeat(98) + '_2.mp3']).name, 'x'.repeat(98) + '_3.wav');
  for (const [wanted, others] of [['Vol. 2', ['Vol.wav']], ['a.b', ['a.c', 'a_2']], [long, [long]]]) {
    const { name } = P.unclashed(wanted, others);
    assert.ok(others.every((one) => P.stem(one).toLowerCase() !== P.stem(name).toLowerCase()), wanted + ' became ' + name);
  }
});

test('what exporting every sound says', () => {
  assert.equal(P.exportedText({ count: 1, kind: 'ogg', where: 'C:\\game' }), 'Exported 1 sound as OGG in C:\\game.');
  assert.equal(P.exportedText({ count: 3, kind: 'wav', where: 'the project A', numbered: 1, left: 2 }),
    'Exported 3 sounds as WAV in the project A. 1 name was taken, so it got a number. 2 sounds have no files and were left out.');
  assert.equal(P.exportedText({ count: 4, kind: 'mp3', where: 'D:\\x', numbered: 4, left: 1 }),
    'Exported 4 sounds as MP3 in D:\\x. 4 names were taken, so they got a number. 1 sound has no files and was left out.');
  // Loop points (docs/wave-loop.md): an Ogg Vorbis says the offset to type into Godot, an MP3 that it loops with a gap there,
  // and a WAV nothing, since it carries them.
  const loops = 'Song.ogg 0.600 s, Song_2.ogg 0.000 s';
  assert.equal(P.exportedText({ count: 2, kind: 'ogg', where: 'C:\\game', loops }),
    'Exported 2 sounds as OGG in C:\\game. Loop offset for Godot: Song.ogg 0.600 s, Song_2.ogg 0.000 s.');
  assert.equal(P.exportedText({ count: 2, kind: 'mp3', where: 'C:\\game', loops }),
    'Exported 2 sounds as MP3 in C:\\game. An MP3 loops with a gap in Godot: export OGG or WAV for a loop.');
  assert.equal(P.exportedText({ count: 2, kind: 'wav', where: 'C:\\game', loops }), 'Exported 2 sounds as WAV in C:\\game.');
});

test('what an export says about a sound\'s loop points', () => {
  assert.deepEqual([P.offsetOf({ start: 26460 }, 44100), P.offsetOf({ start: 0 }, 44100), P.offsetOf({ start: 1 }, 48000)], ['0.600 s', '0.000 s', '0.000 s']);
  assert.deepEqual(['ogg', 'mp3', 'wav'].map((kind) => P.loopNote(kind, '0.600 s')),
    ['Loop offset for Godot: 0.600 s', 'An MP3 loops with a gap in Godot: export OGG or WAV for a loop', '']);
  assert.deepEqual(['ogg', 'mp3', 'wav'].map((kind) => P.loopNote(kind, '')), ['', '', ''], 'nothing without loop points');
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

test('the stem is always one the main process takes as a file name, whatever the sound is called', () => {
  const fsx = require('node:fs'), os = require('node:os'), path = require('node:path');
  const Projects = require('../../../main/projects.js');
  const dir = fsx.mkdtempSync(path.join(os.tmpdir(), 'kajiba-stem-'));
  Projects.create(dir, 'A');
  const names = ['loop~120bpm.wav', 'a:b.wav', 'CON.wav', 'con.x.wav', 'nul', 'LPT1 .wav', '...', '   ', '', null, 'a/b\\c.wav', '<>|?*"', 'x\u0000\u001f.wav', 'x'.repeat(300), ' a. .wav',
    'a'.repeat(99) + '😀.wav', 'a'.repeat(99) + '😎.wav', '\ud83d.wav', '~1~2', 'å ä ö (1).wav'];
  for (const name of names) {
    const stem = P.stem(name);
    for (const end of ['-project.wav', '-project-9999.wav']) assert.doesNotThrow(() => Projects.fileIn(dir, 'A', 'wave', stem + end), JSON.stringify(name));
    assert.doesNotThrow(() => Projects.fileIn(dir, 'A', 'wave', 'song-9999.json'));
    assert.ok(stem.length <= 100 && stem.isWellFormed() && stem === P.stem(stem + '.wav'), JSON.stringify(name));
  }
  fsx.rmSync(dir, { recursive: true });
  assert.deepEqual(['laughing.wav', 'loop~120bpm.wav', 'con.x.wav', 'a.b.wav'].map(P.stem), ['laughing', 'loop-120bpm', '_con.x', 'a.b']);
});

test('before a save in a project: it may be other work, or changed by something else, and a newer one is refused', () => {
  const raw = { app: 'wave', version: 2, sounds: [] }, seen = JSON.stringify(raw);
  assert.equal(P.beforeSave(null, false, null), 'go');
  assert.equal(P.beforeSave(raw, true, seen), 'go');
  assert.equal(P.beforeSave(raw, false, seen), 'replace', 'also when it looks the same: it was not opened from there');
  assert.equal(P.beforeSave({ ...raw, nextId: 5 }, true, seen), 'changed');
  assert.equal(P.beforeSave(raw, true, null), 'changed');
  for (const home of [true, false]) assert.throws(() => P.beforeSave({ version: 3 }, home, null), /newer version/);
});

test('each fingerprint is checked once, and the answers are put to the right ones', () => {
  const a = f('a.wav'), other = f('a.wav', 11), b = f('b.wav');
  const prints = P.toCheck([a, null, b, { ...a, copied: true }, other, undefined]);
  assert.deepEqual(prints, [a, b, other]);
  const checks = P.checked(prints, [{ name: 'a.wav', ok: true, missing: false }, { name: 'b.wav', ok: false, missing: true }, { name: 'a.wav', ok: false, missing: false }]);
  assert.deepEqual([a, b, other].map((one) => P.fileState(one, checks, ['a.wav'])), ['ok', 'missing', 'changed'], 'two with the same name are told apart');
  assert.deepEqual(P.checked([a], []), [{ ...a, ok: false, missing: true }]);
});

test('several WAVs at one save: each its own name, also when the sounds are called the same', () => {
  const names = (sounds, listing = [], keep = []) => P.editNames(sounds, listing, keep);
  assert.deepEqual(names([{ stem: 'a' }, { stem: 'a' }, { stem: 'b' }]), ['a-project.wav', 'a-project-2.wav', 'b-project.wav']);
  // A sound's own WAV again, also when another one with its name comes before it.
  assert.deepEqual(names([{ stem: 'a' }, { stem: 'a', previous: 'a-project.wav' }], ['a-project.wav']), ['a-project-2.wav', 'a-project.wav']);
  assert.deepEqual(names([{ stem: 'a' }], [], ['A-project.wav']), ['a-project-2.wav'], 'one that is kept');
  // Any other file that is there is left alone, also one that another sound had and lost.
  assert.deepEqual(names([{ stem: 'a' }, { stem: 'a' }], ['a-project.wav', 'a-project-2.wav']), ['a-project-3.wav', 'a-project-4.wav']);
  assert.deepEqual(names([{ stem: 'b', previous: 'a-project.wav' }], ['a-project.wav']), ['b-project.wav'], 'a sound that has another name now');
});

test('what a save does with the song', () => {
  const song = {}, other = {}, file = aPrint('song-2.json'), stored = { song, file };
  const ok = { ok: true, missing: false }, missing = { ok: false, missing: true }, changed = { ok: false, missing: false };
  const fate = (now, has, found) => P.songFate(now, has, found);
  assert.deepEqual(fate(null, null, null), { does: 'none' });
  assert.deepEqual(fate(null, stored, ok), { does: 'none' }, 'undone to nothing');
  assert.deepEqual(fate(null, { song: null, file }, changed), { does: 'keep' }, 'one that could not be opened');
  assert.deepEqual(fate(song, stored, ok), { does: 'keep' });
  assert.deepEqual(fate(other, stored, ok), { does: 'write', over: 'song-2.json' });
  assert.deepEqual(fate(song, stored, missing), { does: 'write', over: 'song-2.json' }, 'gone, so nothing is written over');
  assert.deepEqual([fate(song, stored, changed), fate(other, stored, changed)], Array(2).fill({ does: 'write', over: null }), 'changed by something else');
  assert.deepEqual(fate(other, { song: null, file }, ok), { does: 'write', over: null }, 'what could not be opened is not its own');
  assert.deepEqual(fate(song, null, null), { does: 'write', over: null });
});

test('the song keeps its own file, and never takes another one', () => {
  assert.equal(P.songName(null, []), 'song.json');
  assert.equal(P.songName('song.json', ['song.json']), 'song.json');
  assert.equal(P.songName('song-3.json', ['song-3.json']), 'song-3.json');
  assert.equal(P.songName(null, ['Song.json', 'song-2.JSON']), 'song-3.json');
  // Whatever project.json says its name is, nothing but a song's file is written over.
  for (const bad of ['project.json', 'a-project.wav', 'song.json.wav', 'song-.json', '', 5, undefined]) assert.equal(P.songName(bad, ['song.json']), 'song-2.json');
});

test('project.json: what is written, and what is read back', () => {
  const sounds = [one(3, { source: { ...aPrint('click.wav', 7), copied: true } }), one(8)];
  const data = JSON.parse(JSON.stringify(P.record({ nextId: 12, shown: 8, sounds })));
  assert.deepEqual(data, { app: 'wave', version: 2, nextId: 12, shown: 8, song: null, sounds: [one(3, { source: aPrint('click.wav', 7) }), one(8)] });
  assert.deepEqual(P.read(data), { nextId: 12, shown: 8, song: null, sounds: data.sounds.map((s) => ({ ...s, tab: true, loop: null })) });
  const song = aPrint('song-2.json', 90);
  assert.deepEqual(P.read(JSON.parse(JSON.stringify(P.record({ nextId: 5, shown: null, song: { ...song, extra: 1 }, sounds: [] })))).song, song);
  const { song: none, ...before } = data; // one saved before there were songs
  assert.equal(P.read(before).song, none);
  for (const bad of [5, 'song.json', {}, { ...song, name: '../song.json' }, { ...song, sha256: 'x' }]) assert.throws(() => P.read({ ...data, song: bad }), /names its song wrongly/);
  assert.deepEqual(P.read(JSON.parse(JSON.stringify(P.record({ nextId: 5, shown: null, sounds: [] })))), { nextId: 5, shown: null, song: null, sounds: [] });
});

// A sound with no tab follows the song (sounds.js). Only that is written, so a project from before has every sound in a tab, as an
// older Wave shows them all.
test('project.json says which sounds have no tab, and the one shown has one', () => {
  const sounds = [one(3, { tab: false }), one(8), one(9, { tab: false })];
  const data = JSON.parse(JSON.stringify(P.record({ nextId: 12, shown: 8, sounds })));
  assert.deepEqual(data.sounds.map((s) => s.tab), [false, undefined, false]);
  assert.deepEqual(P.read(data).sounds.map((s) => s.tab), [false, true, false]);
  assert.equal(P.read({ ...data, shown: 3 }).shown, 8, 'one with no tab is not shown');
  assert.equal(P.read({ ...data, sounds: [data.sounds[0], data.sounds[2]] }).shown, null, 'with none in a tab, none is');
  for (const odd of [0, null, 'false', true]) assert.equal(P.read({ ...data, sounds: [{ ...data.sounds[0], tab: odd }] }).sounds[0].tab, true, 'only false is no tab: ' + odd);
});

// docs/wave-loop.md: a sound's loop points are saved with it, and only when it has them, so an older Wave still opens the project.
test('project.json keeps a sound\'s loop points, and one that is not loop points is read as none', () => {
  const sounds = [one(3, { loop: { start: 100, more: 1 } }), one(8, { loop: null }), one(9, { loop: { start: 0 } })];
  const data = JSON.parse(JSON.stringify(P.record({ nextId: 12, shown: 8, sounds })));
  assert.equal(data.version, 2, 'not a newer project');
  assert.deepEqual(data.sounds.map((s) => s.loop), [{ start: 100 }, undefined, { start: 0 }]);
  assert.deepEqual(P.read(data).sounds.map((s) => s.loop), [{ start: 100 }, null, { start: 0 }]);
  for (const bad of [5, 'x', {}, { start: -1 }, { start: 1.5 }, { start: '100' }, [100]]) assert.equal(P.read({ ...data, sounds: [{ ...data.sounds[0], loop: bad }] }).sounds[0].loop, null, JSON.stringify(bad));
  // Opened, they are the sound's when it is long enough for them: a WAV changed since may not be.
  assert.deepEqual([P.loopIn({ start: 99 }, 100), P.loopIn({ start: 100 }, 100), P.loopIn(null, 100)], [{ start: 99 }, null, null]);
});

test('a project of version 1 is read as a list with its one sound', () => {
  const { id, ...old } = one(1, { source: aPrint('click.wav', 7) });
  assert.deepEqual(P.read({ app: 'wave', version: 1, ...old }), { nextId: 2, shown: 1, song: null, sounds: [{ id, ...old, tab: true, loop: null }] });
  assert.equal(P.read({ app: 'wave', version: 1, edit: aPrint('x-project.wav') }).sounds[0].name, 'x-project.wav');
});

test('ids are never used again, and what is shown is there', () => {
  const read = (more) => P.read({ app: 'wave', version: 2, sounds: [one(4), one(9)], ...more });
  assert.equal(read({ nextId: 2 }).nextId, 10);
  assert.equal(read({ nextId: 'x' }).nextId, 10);
  assert.equal(read({ nextId: 30, shown: 5 }).nextId, 30);
  assert.equal(read({ nextId: 9007199254740991 }).nextId, 10, 'one that is far too high is not one');
  assert.equal(read({ nextId: 1e9 }).nextId, 1e9);
  assert.equal(read({ sounds: [one(1, { name: 'n'.repeat(5000) })] }).sounds[0].name.length, 255);
  assert.equal(read({ shown: 5 }).shown, 4);
  assert.equal(read({ shown: 9 }).shown, 9);
});

test('project.json that is not a Wave project, is from a newer Wave, or has wrong sounds is refused with a sentence', () => {
  const refuse = (data, why) => assert.throws(() => P.read(data), why);
  const v2 = (sounds) => ({ app: 'wave', version: 2, nextId: 1, sounds });
  for (const bad of [null, 5, {}, { app: 'cut' }]) refuse(bad, /not a Wave project/);
  refuse({ app: 'wave', version: 3, sounds: [] }, /newer version of Wave/);
  refuse({ app: 'wave', version: 1 }, /which file holds the edited sound/);
  refuse(v2([null]), /which file holds the edited sound/);
  refuse(v2([one(1, { edit: { name: 'a', size: 1, sha256: 'no' } })]), /which file holds the edited sound/);
  refuse(v2([one(1, { source: { name: '' } })]), /source sound wrongly/);
  for (const ids of [[1, 1], [0], [-1], [1.5], ['1'], [undefined]]) refuse(v2(ids.map((id) => one(1, { id }))), /numbers its sounds wrongly/);
  refuse(v2([one(1), one(2, { edit: aPrint('S1-PROJECT.wav') })]), /same file for two sounds/);
  refuse(v2([one(1, { edit: aPrint('sub/x-project.wav') })]), /which file holds/);
  refuse(v2([one(1, { edit: aPrint('x'.repeat(256)) })]), /which file holds/);
  refuse(v2([one(1e9 + 1)]), /numbers its sounds wrongly/);
  refuse(v2(Array.from({ length: 501 }, (_, i) => one(i + 1))), /more than 500 sounds/);
});

test('what Save project says: the file of a single sound, else how many and which were written', () => {
  const say = (files, written, copied = [], notes = []) => P.savedText('Ada', { files, written, copied, notes });
  assert.equal(say(['a.wav'], []), 'Saved the project Ada: a.wav.');
  assert.equal(say(['a.wav'], ['a.wav'], ['x.mp3']), 'Saved the project Ada: a.wav, and x.mp3 copied in.');
  assert.equal(say([], []), 'Saved the project Ada: no sounds.');
  assert.equal(say(['a', 'b'], []), 'Saved the project Ada: 2 sounds, none of them changed.');
  assert.equal(say(['a', 'b', 'c'], ['a', 'c'], ['x', 'y', 'z'], ['One note.', 'Two.']), 'Saved the project Ada: 3 sounds, a and c written, and x, y and z copied in. One note. Two.');
  assert.equal(say(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']), 'Saved the project Ada: 4 sounds, 4 of them written.');
  assert.equal(say(['a', 'b'], [], Array(30).fill('x')), 'Saved the project Ada: 2 sounds, none of them changed, and 30 source sounds copied in.');
  assert.equal(say(['a'], ['a'], [], Array(24).fill('Gone.')), 'Saved the project Ada: a. Gone. Gone. And 22 more like this.');
  const song = (files) => P.savedText('Ada', { files, written: [], copied: [], song: 'song.json', notes: [] });
  assert.equal(song([]), 'Saved the project Ada: the song (song.json).');
  assert.equal(song(['a.wav']), 'Saved the project Ada: the song (song.json), and a.wav.');
  for (const [removed, words] of [[1, '1 sound'], [2, '2 sounds']]) assert.equal(P.savedText('Ada', { files: ['a'], written: [], copied: [], removed, notes: [] }), 'Saved the project Ada: a, and ' + words + ' taken out.');
});

test('what Open project says about missing files is short', () => {
  assert.equal(P.openedText('Ada', []), 'Opened the project Ada.');
  assert.equal(P.openedText('Ada', ['a is missing', 'b is missing']), 'Opened the project Ada: a is missing; b is missing.');
  assert.equal(P.openedText('Ada', Array(25).fill('x is missing')), 'Opened the project Ada: x is missing; x is missing; and 23 more (a name that is struck through is missing).');
});

test('at a save a sound is written, kept as it is, or left out', () => {
  const doc = {}, other = {}, stored = { doc }, gone = { doc: null };
  assert.equal(P.fate(doc, null, false), 'write', 'a new one');
  assert.equal(P.fate(doc, { doc: other }, true), 'write', 'one that has changed');
  assert.equal(P.fate(doc, stored, true), 'keep');
  assert.equal(P.fate(doc, stored, false), 'write', 'its file is not as it was');
  assert.equal(P.fate(null, gone, false), 'keep', 'a missing one, in its own project');
  assert.equal(P.fate(null, null, false), 'leave out', 'and in another one');
});

test('a file is ok, changed (there, but not what was saved) or missing', () => {
  const checks = [{ ...f('a.wav'), ok: true }, { ...f('b.wav'), ok: false }, { ...f('c.wav'), ok: false }];
  assert.equal(P.fileState(f('a.wav'), checks, []), 'ok');
  assert.equal(P.fileState(f('b.wav'), checks, ['B.WAV']), 'changed');
  assert.equal(P.fileState(f('c.wav'), checks, ['b.wav']), 'missing');
  assert.equal(P.fileState(f('d.wav'), checks, []), 'missing');
});

test('opening a project: the edited sound, else the source, and a word about what is wrong', () => {
  const project = { name: 'l.wav', source: f('l.wav'), edit: f('l-project.wav') };
  const ok = (...names) => names.map((name) => ({ ...f(name), ok: true }));
  const bad = (...names) => names.map((name) => ({ ...f(name), ok: false }));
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

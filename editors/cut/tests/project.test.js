'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Project = require('../src/project.js');
const Seq = require('../src/seq.js');
const Colour = require('../src/colour.js');

const source = (name, frames) => ({ name, frames: new Array(frames).fill(null), width: 480, height: 480 });
const clipOf = (src, extra = {}) => ({ source: src, frames: src.frames.length, first: 0, last: src.frames.length - 1, reverse: false, ...extra });

// A file's fingerprint as projects.copyIn gives it: the name in the project folder, size, SHA-256.
const hash = (name) => Array.from({ length: 64 }, (_, i) => '0123456789abcdef'[(name.charCodeAt(i % name.length) + i) % 16]).join('');
const printOf = (src) => ({ name: src.name, size: src.frames.length * 1000, sha256: hash(src.name) });
const make = (options) => Project.make({ printFor: printOf, ...options });
const roundTrip = (options) => Project.parse(JSON.parse(JSON.stringify(make(options))));

function sample() {
  const smile = source('smile.mp4', 49);
  const wave = source('wave.mp4', 33);
  const held = Seq.holdAt([clipOf(smile)], 0, 20, 8).clips;
  const clips = held.concat(Seq.withFade(Seq.withSpeed(clipOf(wave, { first: 3, last: 30, reverse: true }), 0.5), 6));
  return { smile, wave, clips };
}

// What every position of a sequence shows, to compare two sequences.
const shown = (list) => Array.from({ length: Seq.total(list) }, (_, pos) => {
  const at = Seq.locate(list, pos);
  const under = at.under ? ' over ' + list[at.under.clip].source.name + ':' + at.under.frame + ' at ' + at.mix.toFixed(3) : '';
  return list[at.clip].source.name + ':' + at.frame + under;
});

test('a saved project opens to the same sequence', () => {
  const { smile, wave, clips } = sample();
  const project = roundTrip({ clips, fps: 16, crop: { x: 100, y: 60, w: 200, h: 120 } });
  assert.strictEqual(project.version, 2);
  assert.strictEqual(project.fps, 16);
  assert.deepStrictEqual(project.crop, { x: 100, y: 60, w: 200, h: 120 });
  for (const built of [Project.build(project, [wave, smile]), { ...Project.buildSome(project, [wave, smile]), missing: [] }]) {
    assert.deepStrictEqual(built.missing, []);
    assert.deepStrictEqual(built.wrong, []);
    assert.strictEqual(built.clips.length, clips.length);
    assert.deepStrictEqual(shown(built.clips), shown(clips));
    assert.strictEqual(built.clips[1].source, smile, 'the clips use the sources at hand');
    assert.strictEqual(Seq.isHold(built.clips[1]), true);
  }
});

test('the file holds no pictures and no paths: per clip the file in the project folder, its fingerprint, and numbers', () => {
  const { clips } = sample();
  const made = make({ clips, fps: 24, crop: null });
  assert.deepStrictEqual(Object.keys(made), ['app', 'version', 'fps', 'crop', 'clips']);
  assert.deepStrictEqual([made.app, made.version], ['cut', 2]);
  const smile = { name: 'smile.mp4', size: 49000, sha256: hash('smile.mp4') };
  assert.deepStrictEqual(made.clips[0], { file: smile, frames: 49, first: 0, last: 19, reverse: false, step: 1, times: 1, hold: false, fade: 0 });
  assert.deepStrictEqual(made.clips[3], { file: { name: 'wave.mp4', size: 33000, sha256: hash('wave.mp4') }, frames: 33, first: 3, last: 30, reverse: true, step: 1, times: 2, hold: false, fade: 6 });
  assert.strictEqual(made.crop, null);
});

test('make takes the name the file has in the project folder, not the name it was opened under', () => {
  const out = source('out.mp4', 10);
  const made = Project.make({ clips: [clipOf(out)], fps: 16, crop: null, printFor: () => ({ name: 'out-2.mp4', size: 5, sha256: 'f'.repeat(64), copied: true }) });
  assert.deepStrictEqual(made.clips[0].file, { name: 'out-2.mp4', size: 5, sha256: 'f'.repeat(64) });
  assert.throws(() => Project.make({ clips: [clipOf(out)], fps: 16, printFor: () => undefined }), /^Error: out\.mp4 has no file in the project$/);
});

test('files and prints list each file once', () => {
  const { clips } = sample();
  const project = roundTrip({ clips, fps: 16 });
  assert.deepStrictEqual(Project.files(project), ['smile.mp4', 'wave.mp4']);
  assert.deepStrictEqual(Project.prints(project), [
    { name: 'smile.mp4', size: 49000, sha256: hash('smile.mp4') },
    { name: 'wave.mp4', size: 33000, sha256: hash('wave.mp4') },
  ]);
});

test('sortFiles tells a missing file from a changed one, in project order', () => {
  const a = source('a.mp4', 4);
  const b = source('b.mp4', 4);
  const c = source('c.mp4', 4);
  const project = roundTrip({ clips: [clipOf(c), clipOf(a), clipOf(b), clipOf(c)], fps: 16 });
  const checks = [{ name: 'c.mp4', ok: false }, { name: 'a.mp4', ok: true }, { name: 'b.mp4', ok: false }];
  assert.deepStrictEqual(Project.sortFiles(project, checks, ['a.mp4', 'project.json', 'b.mp4']), { ok: ['a.mp4'], missing: ['c.mp4'], changed: ['b.mp4'] });
  // Windows: one file, any case. A changed B.MP4 is there, not missing.
  assert.deepStrictEqual(Project.sortFiles(project, checks, ['B.MP4']), { ok: ['a.mp4'], missing: ['c.mp4'], changed: ['b.mp4'] });
  const upper = roundTrip({ clips: [clipOf(source('Out.MP4', 4))], fps: 16 });
  assert.deepStrictEqual(Project.sortFiles(upper, [{ name: 'Out.MP4', ok: false }], ['out.mp4']), { ok: [], missing: [], changed: ['Out.MP4'] });
  assert.deepStrictEqual(Project.sortFiles(project, checks.map((x) => ({ ...x, ok: true })), []), { ok: ['c.mp4', 'a.mp4', 'b.mp4'], missing: [], changed: [] });
});

test('leftOut says which files were left out and why, in one sentence', () => {
  assert.strictEqual(Project.leftOut({ missing: [], changed: [] }, []), '');
  assert.strictEqual(Project.leftOut({ missing: ['a.mp4'], changed: [] }, []), 'a.mp4 is missing from the project folder. Clips of that file were left out');
  assert.strictEqual(Project.leftOut({ missing: ['a.mp4', 'b.mp4'], changed: ['c.mp4'] }, []),
    'a.mp4, b.mp4 are missing from the project folder; c.mp4 has changed since the project was saved. Clips of those files were left out');
  assert.strictEqual(Project.leftOut({ missing: [], changed: ['c.mp4', 'd.mp4'] }, ['e.mp4 has 3 frames, the project was made with 4']),
    'c.mp4, d.mp4 have changed since the project was saved; e.mp4 has 3 frames, the project was made with 4. Clips of those files were left out');
});

test('buildSome opens the clips whose files are there, and leaves out the rest', () => {
  const { smile, wave, clips } = sample();
  const project = roundTrip({ clips, fps: 16 });
  const some = Project.buildSome(project, [wave]);
  assert.deepStrictEqual(some.wrong, []);
  assert.deepStrictEqual(some.clips.map((c) => c.source.name + ' ' + c.first + '-' + c.last + ' fade ' + c.fade), ['wave.mp4 3-30 fade 6']);
  assert.strictEqual(Seq.total(some.clips), 56, 'the first clip has nothing to fade from');
  const wrong = Project.buildSome(project, [smile, source('wave.mp4', 81)]);
  assert.deepStrictEqual(wrong.wrong, ['wave.mp4 has 81 frames, the project was made with 33']);
  assert.deepStrictEqual(wrong.clips.map((c) => c.source.name), ['smile.mp4', 'smile.mp4', 'smile.mp4']);
  assert.deepStrictEqual(Project.buildSome(project, []).clips, []);
});

test('build says which files are missing, and gives no clips until all are there', () => {
  const { smile, clips } = sample();
  const project = roundTrip({ clips, fps: 16 });
  assert.deepStrictEqual(Project.build(project, []), { clips: null, missing: ['smile.mp4', 'wave.mp4'], wrong: [] });
  assert.deepStrictEqual(Project.build(project, [smile]), { clips: null, missing: ['wave.mp4'], wrong: [] });
});

test('build refuses a file with another frame count than the project was made with', () => {
  const { smile, clips } = sample();
  const project = roundTrip({ clips, fps: 16 });
  const built = Project.build(project, [smile, source('wave.mp4', 81)]);
  assert.strictEqual(built.clips, null);
  assert.deepStrictEqual(built.wrong, ['wave.mp4 has 81 frames, the project was made with 33']);
});

test('build checks every clip against its file, not only the first that names it', () => {
  const text = JSON.stringify({ app: 'video-editor', version: 1, fps: 16, clips: [
    { file: 'a.mp4', frames: 10, first: 0, last: 9 },
    { file: 'a.mp4', frames: 200, first: 150, last: 199 },
  ] });
  const built = Project.build(Project.parse(text), [source('a.mp4', 10)]);
  assert.strictEqual(built.clips, null);
  assert.deepStrictEqual(built.wrong, ['a.mp4 has 10 frames, the project was made with 200']);
});

test('whatever the app can make, it can open again', () => {
  const smile = source('smile.mp4', 49);
  const clips = [clipOf(smile), Seq.withFade(Seq.withSpeed(clipOf(smile), 0.25), 100000)];
  const project = roundTrip({ clips, fps: 16, crop: null });
  assert.strictEqual(Project.build(project, [smile]).clips.length, 2);
});

test('a Video Editor project (version 1) still opens by file name, with the same sequence', () => {
  const { smile, wave, clips } = sample();
  const made = make({ clips, fps: 16, crop: { x: 100, y: 60, w: 200, h: 120 } });
  const old = { ...made, app: 'video-editor', version: 1, clips: made.clips.map((c) => ({ ...c, file: c.file.name })) };
  const project = Project.parse(JSON.stringify(old));
  assert.strictEqual(project.version, 1);
  assert.deepStrictEqual(project.crop, { x: 100, y: 60, w: 200, h: 120 });
  assert.deepStrictEqual(Project.prints(project), [], 'no fingerprints in an old file');
  assert.strictEqual('print' in project.clips[0], false);
  assert.deepStrictEqual(shown(Project.build(project, [wave, smile]).clips), shown(clips));
});

test('parse takes the text of a file and the object projects.load gives alike', () => {
  const made = make({ clips: sample().clips, fps: 16 });
  assert.deepStrictEqual(Project.parse(JSON.stringify(made)), Project.parse(made));
});

test('parse turns away what is not a project', () => {
  const good = make({ clips: sample().clips, fps: 16 });
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy);
    return JSON.stringify(copy);
  };
  assert.throws(() => Project.parse('not json'), /not JSON/);
  assert.throws(() => Project.parse('null'), /not a Cut project/);
  assert.throws(() => Project.parse(null), /not a Cut project/);
  assert.throws(() => Project.parse('{"clips":[]}'), /not a Cut project/);
  assert.throws(() => Project.parse(broken((p) => { p.app = 'audio-editor'; })), /not a Cut project/);
  assert.throws(() => Project.parse(broken((p) => { p.app = 'bloom'; })), /not a Cut project/);
  assert.throws(() => Project.parse(broken((p) => { p.version = 1; })), /another version/);
  assert.throws(() => Project.parse(broken((p) => { p.version = 3; })), /another version/);
  assert.throws(() => Project.parse(broken((p) => { p.app = 'video-editor'; })), /another version/, 'a version 1 file has file names, not fingerprints');
  assert.throws(() => Project.parse(broken((p) => { p.clips = []; })), /no clips/);
});

test('parse turns away a clip that could not be played', () => {
  const good = make({ clips: sample().clips, fps: 16 });
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy.clips[0]);
    return JSON.stringify(copy);
  };
  assert.throws(() => Project.parse(broken((c) => { c.frames = 0; })), /no frame count/);
  assert.throws(() => Project.parse(broken((c) => { c.last = 49; })), /frames that are not in its file/);
  assert.throws(() => Project.parse(broken((c) => { c.first = -1; })), /frames that are not in its file/);
  assert.throws(() => Project.parse(broken((c) => { c.first = 30; c.last = 10; })), /frames that are not in its file/);
  assert.throws(() => Project.parse(broken((c) => { c.first = 1.5; })), /frames that are not in its file/);
  assert.throws(() => Project.parse(broken((c) => { c.step = 3; })), /speed/);
  assert.throws(() => Project.parse(broken((c) => { c.times = 0; })), /speed/);
  assert.throws(() => Project.parse(broken((c) => { c.times = 1e9; })), /speed/);
  assert.throws(() => Project.parse(broken((c) => { c.hold = true; })), /holds more than one frame/);
  assert.throws(() => Project.parse(broken((c) => { c.fade = -1; })), /fade/);
  assert.throws(() => Project.parse(broken((c) => { c.fade = 2.5; })), /fade/);
  assert.throws(() => Project.parse(broken((c) => { c.fade = 100000; })), /fade/);
});

test('parse turns away a clip whose file is not a fingerprinted file in the project folder', () => {
  const good = make({ clips: sample().clips, fps: 16 });
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy.clips[0]);
    return JSON.stringify(copy);
  };
  assert.ok(Project.parse(JSON.stringify(good)));
  for (const change of [
    (c) => { c.file = 'smile.mp4'; },
    (c) => { c.file = null; },
    (c) => { c.file.name = ''; },
    (c) => { c.file.name = 7; },
    (c) => { c.file.name = '..\\smile.mp4'; },
    (c) => { c.file.name = 'sub/smile.mp4'; },
    (c) => { c.file.name = 'x'.repeat(121); },
    (c) => { c.file.size = -1; },
    (c) => { c.file.size = 1.5; },
    (c) => { delete c.file.size; },
    (c) => { c.file.sha256 = 'abc'; },
    (c) => { c.file.sha256 = 'A'.repeat(64); },
    (c) => { delete c.file.sha256; },
  ]) {
    assert.throws(() => Project.parse(broken(change)), /^Error: Clip 1 in the project names no file in the project$/, change.toString());
  }
  // A file name the fingerprint check cannot reach never leaves the parse, so
  // projects.check is never handed it.
  const two = JSON.parse(JSON.stringify(good));
  two.clips[3].file = { ...two.clips[3].file, name: 'smile.mp4' };
  assert.throws(() => Project.parse(JSON.stringify(two)), /^Error: The project names two different files smile\.mp4$/);
  // the same size, other content: still two files
  two.clips[3].file = { ...good.clips[0].file, sha256: 'f'.repeat(64) };
  assert.throws(() => Project.parse(JSON.stringify(two)), /^Error: The project names two different files smile\.mp4$/);
  two.clips[3].file = { ...good.clips[0].file };
  assert.strictEqual(Project.parse(JSON.stringify(two)).clips[3].file, 'smile.mp4', 'the same file twice is fine');
});

test('a version 1 clip still needs a file name', () => {
  const old = (file) => JSON.stringify({ app: 'video-editor', version: 1, clips: [{ file, frames: 10, first: 0, last: 9 }] });
  assert.throws(() => Project.parse(old('')), /Clip 1 in the project names no file/);
  assert.throws(() => Project.parse(old(7)), /names no file/);
  assert.strictEqual(Project.parse(old('a.mp4')).clips[0].file, 'a.mp4');
});

test('a project takes holds and fades up to the editor own limits, and no further', () => {
  const good = make({ clips: sample().clips, fps: 16 });
  const withClip = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy.clips[0]);
    return JSON.stringify(copy);
  };
  assert.strictEqual(Project.parse(withClip((c) => { c.first = 3; c.last = 3; c.hold = true; c.times = Seq.MAX_HOLD; })).clips[0].times, 600);
  assert.throws(() => Project.parse(withClip((c) => { c.times = Seq.MAX_HOLD + 1; })), /speed/);
  assert.strictEqual(Project.parse(withClip((c) => { c.fade = Seq.MAX_FADE; })).clips[0].fade, 600);
  assert.throws(() => Project.parse(withClip((c) => { c.fade = Seq.MAX_FADE + 1; })), /fade/);
});

test('make never writes a fade longer than a project file may hold', () => {
  const a = source('a.mp4', 10);
  const made = make({ clips: [clipOf(a), clipOf(a, { fade: 5000 })], fps: 16 });
  assert.strictEqual(made.clips[1].fade, Seq.MAX_FADE);
  assert.strictEqual(Project.parse(JSON.stringify(made)).clips[1].fade, 600);
});

test('a project takes the speeds and colour corrections the editor makes, up to their limits and no further', () => {
  const colour = { gain: [1, 1, 1], offset: [0, 0, 0] };
  const good = make({ clips: [clipOf(source('a.mp4', 10), { colour })], fps: 16 });
  const withClip = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy.clips[0]);
    return JSON.stringify(copy);
  };
  for (const step of Seq.STEPS) assert.strictEqual(Project.parse(withClip((c) => { c.step = step; })).clips[0].step, step);
  for (const step of [0, 3, 8, 0.5]) assert.throws(() => Project.parse(withClip((c) => { c.step = step; })), /speed/, String(step));
  const limits = [[Colour.MIN_GAIN, 'gain'], [Colour.MAX_GAIN, 'gain'], [-Colour.MAX_OFFSET, 'offset'], [Colour.MAX_OFFSET, 'offset']];
  for (const [value, key] of limits) {
    assert.deepStrictEqual(Project.parse(withClip((c) => { c.colour[key] = [value, value, value]; })).clips[0].colour[key], [value, value, value]);
  }
  for (const [value, key] of [[Colour.MIN_GAIN - 0.01, 'gain'], [Colour.MAX_GAIN + 0.01, 'gain'], [-Colour.MAX_OFFSET - 0.1, 'offset'], [Colour.MAX_OFFSET + 0.1, 'offset']]) {
    assert.throws(() => Project.parse(withClip((c) => { c.colour[key] = [1, value, 1].map((v) => (key === 'offset' && v === 1 ? 0 : v)); })), /colour correction/, key + ' ' + value);
  }
});

test('parse turns away a crop that is not a rectangle, and lives without a frame rate', () => {
  const good = make({ clips: sample().clips, fps: 16, crop: { x: 0, y: 0, w: 10, h: 10 } });
  const text = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy);
    return JSON.stringify(copy);
  };
  assert.throws(() => Project.parse(text((p) => { p.crop.w = 0; })), /crop/);
  assert.throws(() => Project.parse(text((p) => { p.crop.x = -4; })), /crop/);
  assert.throws(() => Project.parse(text((p) => { p.crop = 'all'; })), /crop/);
  assert.strictEqual(Project.parse(text((p) => { delete p.crop; })).crop, null);
  assert.strictEqual(Project.parse(text((p) => { p.fps = 'fast'; })).fps, null);
});

test('a clip keeps its colour correction through a saved project, and only that clip carries one', () => {
  const { smile, wave } = sample();
  const colour = { gain: [1.05, 1, 0.95], offset: [3, -1.5, 6] };
  const clips = [clipOf(smile), clipOf(wave, { colour })];
  const made = make({ clips, fps: 16, crop: null });
  assert.strictEqual('colour' in made.clips[0], false);
  assert.deepStrictEqual(made.clips[1].colour, colour);
  assert.notStrictEqual(made.clips[1].colour.gain, colour.gain, 'the file gets its own copy');
  const project = Project.parse(JSON.stringify(made));
  assert.strictEqual('colour' in project.clips[0], false);
  assert.deepStrictEqual(project.clips[1].colour, colour);
  const built = Project.build(project, [smile, wave]).clips;
  assert.strictEqual('colour' in built[0], false);
  assert.deepStrictEqual(built[1].colour, colour);
});

test('parse turns away a colour correction that is not three gains and three offsets in range', () => {
  const good = make({ clips: [clipOf(source('a.mp4', 10), { colour: { gain: [1, 1, 1.2], offset: [0, 4, 0] } })], fps: 16 });
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy.clips[0]);
    return JSON.stringify(copy);
  };
  assert.deepStrictEqual(Project.parse(JSON.stringify(good)).clips[0].colour, { gain: [1, 1, 1.2], offset: [0, 4, 0] });
  assert.strictEqual('colour' in Project.parse(broken((c) => { c.colour = null; })).clips[0], false);
  for (const change of [
    (c) => { c.colour = 'warm'; },
    (c) => { c.colour = []; },
    (c) => { c.colour = { gain: [1, 1, 1] }; },
    (c) => { c.colour.gain = [1, 1]; },
    (c) => { c.colour.gain = [1, 1, 99]; },
    (c) => { c.colour.gain = [1, 1, '1']; },
    (c) => { c.colour.gain = [1, 1, null]; },
    (c) => { c.colour.offset = [0, 0, 1e9]; },
    (c) => { c.colour.offset = { 0: 0, 1: 0, 2: 0 }; },
  ]) {
    assert.throws(() => Project.parse(broken(change)), /Clip 1 in the project has a colour correction this app does not know/);
  }
});

test('a project from before speeds and holds opens at normal speed', () => {
  const old = { app: 'video-editor', version: 1, fps: 16, clips: [{ file: 'a.mp4', frames: 10, first: 2, last: 5, reverse: true }] };
  assert.deepStrictEqual(Project.parse(JSON.stringify(old)).clips, [{ file: 'a.mp4', frames: 10, first: 2, last: 5, reverse: true, step: 1, times: 1, hold: false, fade: 0 }]);
});

test('asksBeforeReplace: only a project that has a Cut sequence, and not the current one', () => {
  const listed = [{ name: 'Ada laughing', editors: ['cut', 'bloom'] }, { name: 'Ada blinks', editors: ['bloom'] }, { name: 'Empty', editors: [] }];
  assert.strictEqual(Project.asksBeforeReplace('Ada laughing', null, listed), true);
  assert.strictEqual(Project.asksBeforeReplace('Ada laughing', 'Ada blinks', listed), true);
  assert.strictEqual(Project.asksBeforeReplace('Ada laughing', 'Ada laughing', listed), false, 'saving where it already goes');
  assert.strictEqual(Project.asksBeforeReplace('Ada blinks', null, listed), false, 'only Bloom has something there');
  assert.strictEqual(Project.asksBeforeReplace('Empty', 'Ada laughing', listed), false);
  assert.strictEqual(Project.asksBeforeReplace('New one', null, listed), false, 'a project made in the box');
  assert.strictEqual(Project.asksBeforeReplace(null, null, listed), false);
});

test('wayBack and projectAfter: undo and redo across Open project bring the project back, other steps leave it', () => {
  const plain = { clips: ['x'], pos: 0, crop: null };
  const opened = { clips: ['old'], pos: 3, crop: null, crosses: true, project: 'Ada blinks' }; // kept by Open project
  // An ordinary step: the project stays.
  assert.strictEqual(Project.wayBack(plain, { clips: [] }, 'Ada laughing'), plain);
  assert.strictEqual(Project.projectAfter({ clips: [] }, 'Ada laughing'), 'Ada laughing');
  // Undo to the step before Open project: its project comes back, and the way back remembers the opened one.
  const back = Project.wayBack(plain, opened, 'Ada laughing');
  assert.deepStrictEqual(back, { clips: ['x'], pos: 0, crop: null, crosses: true, project: 'Ada laughing' });
  assert.strictEqual(Project.projectAfter(opened, 'Ada laughing'), 'Ada blinks');
  // Redo: the opened project again.
  assert.strictEqual(Project.projectAfter(back, 'Ada blinks'), 'Ada laughing');
  // No project before the opening: none after the undo.
  assert.strictEqual(Project.projectAfter({ ...opened, project: null }, 'Ada laughing'), null);
  assert.deepStrictEqual(Project.wayBack(plain, opened, null).project, null);
});

test('changed: a sequence is unsaved from its first change until it is saved, opened or exported again', () => {
  const a = source('a.mp4', 4);
  const one = [clipOf(a)];
  const two = one.concat(clipOf(a));
  const at = (clips, fps = 16, crop = null) => ({ clips, fps, crop });
  assert.strictEqual(Project.changed(null, at([])), false, 'no clips, nothing to lose');
  assert.strictEqual(Project.changed(at(one), at([])), false);
  assert.strictEqual(Project.changed(null, at(one)), true, 'never saved');
  assert.strictEqual(Project.changed(at(one), at(one)), false);
  assert.strictEqual(Project.changed(at(one), at(two)), true);
  assert.strictEqual(Project.changed(at(one), at(one.slice())), true, 'another list is another sequence');
  assert.strictEqual(Project.changed(at(one), at(one, 24)), true, 'the frame rate');
  assert.strictEqual(Project.changed(at(one), at(one, 16, { x: 0, y: 0, w: 2, h: 2 })), true, 'the crop');
  assert.strictEqual(Project.changed(at(one, 16, { x: 0, y: 0, w: 2, h: 2 }), at(one, 16, { x: 0, y: 0, w: 2, h: 2 })), false, 'the same crop');
});

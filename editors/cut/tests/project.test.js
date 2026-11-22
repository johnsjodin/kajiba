'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Project = require('../src/project.js');
const Seq = require('../src/seq.js');
const Colour = require('../src/colour.js');

const source = (name, frames) => ({ name, frames: new Array(frames).fill(null), width: 480, height: 480 });
const clipOf = (src, extra = {}) => ({ source: src, frames: src.frames.length, first: 0, last: src.frames.length - 1, reverse: false, ...extra });

function sample() {
  const smile = source('smile.mp4', 49);
  const wave = source('wave.mp4', 33);
  const held = Seq.holdAt([clipOf(smile)], 0, 20, 8).clips;
  const clips = held.concat(Seq.withFade(Seq.withSpeed(clipOf(wave, { first: 3, last: 30, reverse: true }), 0.5), 6));
  return { smile, wave, clips };
}

test('a saved project opens to the same sequence', () => {
  const { smile, wave, clips } = sample();
  const text = JSON.stringify(Project.make({ clips, fps: 16, crop: { x: 100, y: 60, w: 200, h: 120 } }));
  const project = Project.parse(text);
  assert.strictEqual(project.fps, 16);
  assert.deepStrictEqual(project.crop, { x: 100, y: 60, w: 200, h: 120 });
  const built = Project.build(project, [wave, smile]);
  assert.deepStrictEqual(built.missing, []);
  assert.deepStrictEqual(built.wrong, []);
  assert.strictEqual(built.clips.length, clips.length);
  const shown = (list) => Array.from({ length: Seq.total(list) }, (_, pos) => {
    const at = Seq.locate(list, pos);
    const under = at.under ? ' over ' + list[at.under.clip].source.name + ':' + at.under.frame + ' at ' + at.mix.toFixed(3) : '';
    return list[at.clip].source.name + ':' + at.frame + under;
  });
  assert.deepStrictEqual(shown(built.clips), shown(clips));
  assert.strictEqual(built.clips[1].source, smile, 'the clips use the sources at hand');
  assert.strictEqual(Seq.isHold(built.clips[1]), true);
});

test('the file holds no pictures and no paths, only names and numbers', () => {
  const { clips } = sample();
  const made = Project.make({ clips, fps: 24, crop: null });
  assert.deepStrictEqual(Object.keys(made), ['app', 'version', 'fps', 'crop', 'clips']);
  assert.deepStrictEqual(made.clips[0], { file: 'smile.mp4', frames: 49, first: 0, last: 19, reverse: false, step: 1, times: 1, hold: false, fade: 0 });
  assert.deepStrictEqual(made.clips[3], { file: 'wave.mp4', frames: 33, first: 3, last: 30, reverse: true, step: 1, times: 2, hold: false, fade: 6 });
  assert.strictEqual(made.crop, null);
});

test('files lists each name once', () => {
  const { clips } = sample();
  assert.deepStrictEqual(Project.files(Project.parse(JSON.stringify(Project.make({ clips, fps: 16 })))), ['smile.mp4', 'wave.mp4']);
});

test('build says which files are missing, and gives no clips until all are there', () => {
  const { smile, clips } = sample();
  const project = Project.parse(JSON.stringify(Project.make({ clips, fps: 16 })));
  assert.deepStrictEqual(Project.build(project, []), { clips: null, missing: ['smile.mp4', 'wave.mp4'], wrong: [] });
  assert.deepStrictEqual(Project.build(project, [smile]), { clips: null, missing: ['wave.mp4'], wrong: [] });
});

test('build refuses a file with another frame count than the project was made with', () => {
  const { smile, clips } = sample();
  const project = Project.parse(JSON.stringify(Project.make({ clips, fps: 16 })));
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
  const project = Project.parse(JSON.stringify(Project.make({ clips, fps: 16, crop: null })));
  assert.strictEqual(Project.build(project, [smile]).clips.length, 2);
});

test('parse turns away what is not a project', () => {
  const good = Project.make({ clips: sample().clips, fps: 16 });
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy);
    return JSON.stringify(copy);
  };
  assert.throws(() => Project.parse('not json'), /not JSON/);
  assert.throws(() => Project.parse('null'), /not a Video Editor project/);
  assert.throws(() => Project.parse('{"clips":[]}'), /not a Video Editor project/);
  assert.throws(() => Project.parse(broken((p) => { p.app = 'audio-editor'; })), /not a Video Editor project/);
  assert.throws(() => Project.parse(broken((p) => { p.version = 2; })), /another version/);
  assert.throws(() => Project.parse(broken((p) => { p.clips = []; })), /no clips/);
});

test('parse turns away a clip that could not be played', () => {
  const good = Project.make({ clips: sample().clips, fps: 16 });
  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy.clips[0]);
    return JSON.stringify(copy);
  };
  assert.throws(() => Project.parse(broken((c) => { c.file = ''; })), /Clip 1 in the project names no file/);
  assert.throws(() => Project.parse(broken((c) => { c.file = 7; })), /names no file/);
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

test('a project takes holds and fades up to the editor own limits, and no further', () => {
  const good = Project.make({ clips: sample().clips, fps: 16 });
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
  const made = Project.make({ clips: [clipOf(a), clipOf(a, { fade: 5000 })], fps: 16 });
  assert.strictEqual(made.clips[1].fade, Seq.MAX_FADE);
  assert.strictEqual(Project.parse(JSON.stringify(made)).clips[1].fade, 600);
});

test('a project takes the speeds and colour corrections the editor makes, up to their limits and no further', () => {
  const colour = { gain: [1, 1, 1], offset: [0, 0, 0] };
  const good = Project.make({ clips: [clipOf(source('a.mp4', 10), { colour })], fps: 16 });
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
  const good = Project.make({ clips: sample().clips, fps: 16, crop: { x: 0, y: 0, w: 10, h: 10 } });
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
  const made = Project.make({ clips, fps: 16, crop: null });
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
  const good = Project.make({ clips: [clipOf(source('a.mp4', 10), { colour: { gain: [1, 1, 1.2], offset: [0, 4, 0] } })], fps: 16 });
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

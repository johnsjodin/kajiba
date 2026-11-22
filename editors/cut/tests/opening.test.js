'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Opening = require('../src/opening.js');

test('a file that is not an MP4 goes through FFmpeg when FFmpeg is there and the file is on disk', () => {
  assert.strictEqual(Opening.plan({ mp4: false, ffmpeg: true, path: true }), 'convert');
  assert.strictEqual(Opening.plan({ mp4: true, ffmpeg: true, path: true }), 'read');
  assert.strictEqual(Opening.plan({ mp4: false, ffmpeg: false, path: true }), 'read', 'without FFmpeg, as before');
  assert.strictEqual(Opening.plan({ mp4: false, ffmpeg: true, path: false }), 'read', 'a file with no path cannot be handed to FFmpeg');
});

test('an MP4 the browser engine cannot play is tried once more through FFmpeg', () => {
  assert.strictEqual(Opening.retry({ converted: false, ffmpeg: true, path: true }), true);
  assert.strictEqual(Opening.retry({ converted: true, ffmpeg: true, path: true }), false, 'once');
  assert.strictEqual(Opening.retry({ converted: false, ffmpeg: false, path: true }), false);
  assert.strictEqual(Opening.retry({ converted: false, ffmpeg: true, path: false }), false);
});

test('the header comes from what FFmpeg counted, or is null', () => {
  assert.deepStrictEqual(Opening.header({ frames: 81, fps: 16, width: 832, height: 480, seconds: 5.06, audio: false }), { frames: 81, fps: 16 });
  assert.deepStrictEqual(Opening.header({ frames: 12, fps: 30000 / 1001 }), { frames: 12, fps: 30000 / 1001 });
  for (const probe of [null, {}, { frames: null, fps: 16 }, { frames: 0, fps: 16 }, { frames: 2.5, fps: 16 }, { frames: 10, fps: null }, { frames: 10, fps: 0 }]) {
    assert.strictEqual(Opening.header(probe), null, JSON.stringify(probe));
  }
});

test('the sentences say what FFmpeg would have done when it is not there', () => {
  assert.strictEqual(Opening.failure('The browser could not read this video', { ffmpeg: false, converted: false }),
    'The browser could not read this video. FFmpeg is not there to turn it into an MP4');
  assert.strictEqual(Opening.failure('The browser could not read this video', { ffmpeg: true, converted: true }), 'The browser could not read this video');
  assert.strictEqual(Opening.guessNote('a.webm', false), 'a.webm: frame count worked out from the frame rate box (FFmpeg is not there to count the frames)');
  assert.strictEqual(Opening.guessNote('a.webm', true), 'a.webm: frame count worked out from the frame rate box');
});

test('which files are projects, and the dialog offers videos and projects', () => {
  assert.strictEqual(Opening.isProjectFile('smile-project.JSON'), true);
  assert.strictEqual(Opening.isProjectFile('smile.mp4'), false);
  assert.deepStrictEqual(Opening.FILTERS[0], { name: 'Videos and Cut projects', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'ogv', 'json'] });
});

test('join keeps the folder\'s own separator', () => {
  assert.strictEqual(Opening.join('C:\\projects\\Ada\\video', 'out.mp4'), 'C:\\projects\\Ada\\video\\out.mp4');
  assert.strictEqual(Opening.join('C:\\projects\\Ada\\video\\', 'out.mp4'), 'C:\\projects\\Ada\\video\\out.mp4');
  assert.strictEqual(Opening.join('/home/j/projects/Ada/video', 'out.mp4'), '/home/j/projects/Ada/video/out.mp4');
});

test('projectOf finds the project a Cut project.json in the projects folder belongs to', () => {
  const rootDir = 'C:\\Users\\j\\Documents\\projects';
  assert.strictEqual(Opening.projectOf('C:\\Users\\j\\Documents\\projects\\Ada laughing\\video\\project.json', rootDir), 'Ada laughing');
  assert.strictEqual(Opening.projectOf('c:\\users\\J\\documents\\Projects\\Ada\\Video\\Project.json', rootDir), 'Ada', 'Windows paths in any case');
  assert.strictEqual(Opening.projectOf('/home/j/projects/Ada/video/project.json', '/home/j/projects/'), 'Ada');
  for (const file of [
    'C:\\Users\\j\\Documents\\projects\\Ada\\image\\project.json',
    'C:\\Users\\j\\Documents\\projects\\Ada\\video\\smile-project.json',
    'C:\\Users\\j\\Documents\\projects\\Ada\\video\\old\\project.json',
    'C:\\Users\\j\\Documents\\other\\Ada\\video\\project.json',
    'D:\\forge\\project.json',
  ]) assert.strictEqual(Opening.projectOf(file, rootDir), null, file);
  assert.strictEqual(Opening.projectOf('C:\\projects\\Ada\\video\\project.json', null), null, 'no projects folder yet');
});

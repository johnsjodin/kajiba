'use strict';
// The rules of Cut's Create (src/clip-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Form = require('../src/clip-form.js');
const Wan = require('../../../main/wan.js');

test('the form\'s bounds are the main process\'s', () => {
  assert.equal(Form.FPS, Wan.FPS);
  assert.equal(Form.STEPS, Wan.STEPS);
  assert.equal(Form.SIDE, Wan.SIDE);
  assert.equal(Form.MIN_SIDE, Wan.MIN_SIDE);
  assert.equal(Form.MAX_SIDE, Wan.MAX_SIDE);
  assert.equal(Form.framesOf(Form.MAX_SECONDS), Wan.MAX_FRAMES);
  assert.ok(Form.framesOf(Form.MIN_SECONDS) >= Wan.MIN_FRAMES);
});

test('the sizes that were tried, and their standing twins', () => {
  assert.deepEqual(Form.sizeOf('small', '16:9'), [512, 288]);
  assert.deepEqual(Form.sizeOf('medium', '16:9'), [640, 368]);
  assert.deepEqual(Form.sizeOf('large', '9:16'), [480, 832]);
  assert.deepEqual(Form.sizeOf('hd', '1:1'), [960, 960]);
});

test('every size is one the main process takes, has about the area\'s pixels, and is found again as chosen', () => {
  for (const area of Object.keys(Form.AREAS)) {
    const [w, h] = Form.sizeOf(area, '16:9');
    for (const shape of Form.SHAPES) {
      const [width, height] = Form.sizeOf(area, shape);
      assert.equal(width % 16 + height % 16, 0, area + ' ' + shape);
      assert.equal(Form.tooLarge(width, height), '', area + ' ' + shape);
      assert.ok(Math.abs((width * height) / (w * h) - 1) < 0.08, area + ' ' + shape + ': ' + width + ' × ' + height);
      assert.deepEqual(Form.chosen(width, height), { area, shape });
    }
  }
  assert.equal(Form.chosen(640, 384), null, 'typed by hand');
});

test('the shape nearest the picture\'s own', () => {
  assert.equal(Form.shapeOf(1920, 1080), '16:9');
  assert.equal(Form.shapeOf(1024, 1024), '1:1');
  assert.equal(Form.shapeOf(832, 1216), '2:3');
  assert.equal(Form.shapeOf(300, 3000), '9:16');
});

test('a typed side becomes the nearest multiple of 16 Wan takes; a word is no number', () => {
  assert.equal(Form.side('650'), 656);
  assert.equal(Form.side('1'), 128);
  assert.equal(Form.side('9999'), 1664);
  assert.equal(Form.side(''), null);
  assert.equal(Form.side('-'), null);
  assert.match(Form.tooLarge(1280, 960), /^1280 × 960 is larger than Wan makes/);
});

test('seconds to frames: a multiple of four and one more', () => {
  assert.equal(Form.framesOf(5), 81);
  assert.equal(Form.framesOf(1), 17);
  for (let s = 1; s <= 5; s += 0.5) assert.equal(Form.framesOf(s) % 4, 1);
});

test('the picture fills the clip\'s shape with its middle, and the note says which edges go', () => {
  assert.deepEqual(Form.cover(1000, 1000, 640, 320), { x: 0, y: 250, w: 1000, h: 500 });
  assert.equal(Form.sizeNote(null, 640, 368), 'The shape follows the picture you choose.');
  assert.equal(Form.sizeNote({ width: 1280, height: 720 }, 640, 368), 'The picture’s own shape.');
  assert.equal(Form.sizeNote({ width: 1000, height: 1000 }, 640, 320), 'The picture’s top and bottom edges are cut off to fit.');
  assert.equal(Form.sizeNote({ width: 1600, height: 900 }, 480, 480), 'The picture’s left and right edges are cut off to fit.');
});

test('the time: what the trial measured, less for a shorter clip, between the sizes in between, and by this computer\'s pace', () => {
  for (const a of Object.values(Form.AREAS)) assert.ok(Math.abs(Form.secondsFor(...a['16:9'], 81) - a.seconds) < 0.01, a.name);
  assert.ok(Math.abs(Form.secondsFor(640, 368, 41) - (44 + (106 * 41) / 81)) < 0.01);
  const between = Form.secondsFor(736, 416, 81);
  assert.ok(between > 150 && between < 260);
  assert.ok(Form.secondsFor(128, 128, 81) > 44, 'smaller than any that was tried: never below the loading');
  assert.equal(Form.secondsFor(640, 368, 81, 2), 300);
  assert.equal(Form.paceOf(75, 640, 368, 81), 0.5);
  assert.equal(Form.paceOf(1e6, 640, 368, 81), 20, 'a computer that slept');
});

test('the time in words', () => {
  assert.equal(Form.about(3), '10 s');
  assert.equal(Form.about(80), '80 s');
  assert.equal(Form.about(120), '2 min');
  assert.equal(Form.about(150), '2 min 30 s');
  assert.equal(Form.about(5400), '1.5 h');
  assert.equal(Form.timeNote(150, 1, false), 'About 2 min 30 s on the graphics card it was tried on.');
  assert.equal(Form.timeNote(150, 4, true), 'About 2 min 30 s each, 10 min for 4, as the last one went.');
  assert.equal(Form.timeNote(106, 3, true), 'About 1 min 50 s each, 5 min 30 s for 3, as the last one went.', 'the sum is of what is said');
});

test('the progress says which clip and which step', () => {
  assert.equal(Form.doing({ type: 'queued', position: 1 }, 1), 'Starting');
  assert.equal(Form.doing({ type: 'queued', position: 3 }, 1), 'Waiting, 2 before it');
  assert.equal(Form.doing({ type: 'start', run: 1 }, 1), 'Making the clip: loading Wan');
  assert.equal(Form.doing({ type: 'progress', value: 2, max: 4, run: 3 }, 4), 'Making clip 3 of 4: step 2 of 4');
  assert.equal(Form.doing({ type: 'progress', value: 4, max: 4, run: 1 }, 1), 'Making the clip: step 4 of 4, then its frames');
  assert.equal(Form.doing({ type: 'saving', run: 2 }, 2), 'Making clip 2 of 2: saving it');
  assert.equal(Form.doing({ type: 'result', run: 1 }, 2), 'Making clip 2 of 2: loading Wan');
  assert.equal(Form.doing({ type: 'result', run: 2 }, 2), null);
});

test('the bar follows the time and never says done before it is; overdue, it says no time left', () => {
  assert.deepEqual(Form.clockOf(50, 100, 2), { done: 0.25, left: 150 });
  assert.deepEqual(Form.clockOf(500, 100, 2), { done: 0.97, left: null });
});

test('what stands in the way of Generate, the thing to do first', () => {
  const fine = { engine: 'ready', missing: [], picture: {}, width: 640, height: 368 };
  assert.equal(Form.blocked(fine), '');
  assert.match(Form.blocked({ ...fine, engine: 'missing' }), /not running/);
  assert.match(Form.blocked({ ...fine, missing: ['Wan 2.2 (high noise)', 'its VAE'] }), /has not got Wan 2\.2 \(high noise\), its VAE\./);
  assert.match(Form.blocked({ ...fine, engine: 'starting', missing: null, picture: null }), /Choose the picture/, 'it can be chosen while ComfyUI starts');
  assert.equal(Form.blocked({ ...fine, engine: 'starting', missing: null }), '', 'it waits for ComfyUI');
  assert.equal(Form.blocked({ ...fine, width: 1280, height: 960 }), 'Make the size smaller.');
});

test('what the sequence does to a clip of another size, rate or under a crop', () => {
  assert.equal(Form.fitNote(null, 640, 368), '');
  assert.equal(Form.fitNote({ width: 640, height: 368, fps: 16, cropped: false }, 640, 368), '');
  assert.equal(Form.fitNote({ width: 64, height: 48, fps: 24, cropped: false }, 640, 368), 'In the sequence: fitted to 64 × 48, 24 fps');
  assert.equal(Form.fitNote({ width: 160, height: 464, fps: 16, cropped: true }, 288, 512), 'In the sequence: cropped to 160 × 464');
});

test('a full graphics card is said in words one can do something about', () => {
  assert.match(Form.failure('ComfyUI: Allocation on device'), /^The graphics card ran out of memory\. Try a smaller size/);
  assert.match(Form.failure('CUDA out of memory. Tried to allocate 2 GiB'), /smaller size/);
  assert.equal(Form.failure('x'), 'Could not make the clip: x');
});

test('another try takes the place of the one there, with its trim and fade, without its colour match', () => {
  const a = {}, b = {}, other = {};
  const clips = [{ source: other, first: 0, last: 9 }, { source: a, first: 2, last: 5, fade: 3, colour: { gain: [1, 1, 1] } }];
  const next = Form.swap(clips, [a, b], b);
  assert.deepEqual(next, [{ source: other, first: 0, last: 9 }, { source: b, first: 2, last: 5, fade: 3 }]);
  assert.equal(next[1].source, b);
  assert.equal(clips[1].source, a, 'the list it was given is as it was (undo keeps it)');
  assert.equal(Form.swap([{ source: other }], [a, b], b), null, 'none of the tries is there any more');
});

test('the seed a clip\'s settings say', () => {
  assert.equal(Form.seedOf({ params: [{ key: 'Steps', value: '4' }, { key: 'Seed', value: '123' }] }), 123);
  assert.equal(Form.seedOf({ params: [] }), null);
  assert.equal(Form.seedOf(null), null);
});

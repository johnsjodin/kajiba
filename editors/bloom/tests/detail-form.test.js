'use strict';
// The rules of Create's Detailer (src/detail-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/detail-form.js');

test('a mask packed to its box comes back the same, also one that reaches the picture\'s edges', () => {
  const W = 9, H = 7;
  for (const [x0, y0, x1, y1] of [[2, 3, 5, 4], [0, 0, 8, 6], [8, 6, 8, 6], [0, 2, 3, 6]]) {
    const m = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = (i - x) / W, inside = x >= x0 && x <= x1 && y >= y0 && y <= y1 && !(x === x0 + 1 && y === y0 + 1); // a hole in it
      m.set(inside ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
    }
    const box = D.measure(m, W, H), kept = D.pack(m, W, box);
    assert.equal(kept.data.length, (x1 - x0 + 1) * (y1 - y0 + 1), 'a byte a pixel of the box');
    assert.deepEqual(D.unpack(kept, W, H), m);
  }
});

// A w × h mask, white where fn(x, y).
const mask = (w, h, fn) => {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(fn(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * w + x) * 4);
  return out;
};
const white = (rgba, w, h) => {
  const rows = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) row += rgba[(y * w + x) * 4] > 127 ? '#' : '.';
    rows.push(row);
  }
  return rows;
};

test('off by default, with a pass for faces and one for hands; kept settings are made usable whatever they hold', () => {
  const d = D.defaults();
  assert.equal(d.on, false);
  assert.deepEqual(d.passes.map((p) => [p.words, p.on]), [['face', true], ['hand', false]]);
  assert.equal(d.passes[0].confidence, '0.3');
  assert.equal(d.passes[0].denoise, '0.4');
  assert.equal(d.passes[0].padding, '32');
  assert.deepEqual(D.clean(null), d);
  assert.deepEqual(D.clean({ passes: [] }), d);
  const kept = D.clean({ on: true, at: 9, passes: [{ words: 'eyes', denoise: 5, order: 'sideways', evil: 1 }, null, {}, {}, {}, {}] });
  assert.equal(kept.on, true);
  assert.equal(kept.at, 0, 'a pass that is not there');
  assert.equal(kept.passes.length, D.MAX_PASSES);
  assert.equal(kept.passes[0].words, 'eyes');
  assert.equal(kept.passes[0].denoise, '0.4', 'not text: the default');
  assert.equal(kept.passes[0].order, 'found');
  assert.equal('evil' in kept.passes[0], false);
});

test('the Detailer is never on with no pass on: the last pass off takes its tick out, and ticking it turns on the pass shown', () => {
  const of = (on, at, ...passes) => ({ on, at, passes: passes.map((p) => D.pass('face', p)) });
  const ons = (s) => [s.on, s.passes.map((p) => p.on)];
  assert.deepEqual(ons(D.settled(of(true, 0, false, false))), [false, [false, false]]);
  assert.deepEqual(ons(D.settled(of(true, 0, false, true))), [true, [false, true]]);
  assert.deepEqual(ons(D.switchedOn(of(false, 1, false, false))), [true, [false, true]], 'the pass shown');
  assert.deepEqual(ons(D.switchedOn(of(false, 0, false, true))), [true, [false, true]], 'a pass is on: none is changed');
  assert.deepEqual(ons(D.clean(of(true, 0, false, false))), [false, [false, false]], 'kept from before, or from a picture');
});

test('every pass uses one SAM 3 model: the first a pass has, else ComfyUI\'s first, else none', () => {
  const passes = (...models) => models.map((model) => ({ ...D.pass('face', true), model }));
  assert.equal(D.oneModel(passes('', 'sam3.safetensors', 'sam3.1.safetensors'), 'sam3.1.safetensors'), 'sam3.safetensors', 'kept from before Settings, each its own: the first that has one');
  assert.equal(D.oneModel(passes('', ''), 'sam3.1.safetensors'), 'sam3.1.safetensors', 'a new pass with none');
  assert.equal(D.oneModel(passes(''), undefined), '', 'ComfyUI has none');
});

test('a pass\'s boxes are numbers in their bounds; Make at, Steps and CFG may be empty, and the first wrong box is named', () => {
  const p = { ...D.pass('face', true), model: 'sam3.1.safetensors' };
  const ok = D.check(p).pass;
  assert.equal(ok.confidence, 0.3);
  assert.equal(ok.padding, 32);
  assert.equal(ok.size, null);
  assert.equal(ok.steps, null);
  assert.deepEqual(D.check({ ...p, words: '  ' }), { error: 'Words must say what to find, such as face or hand', field: 'words' });
  assert.equal(D.check({ ...p, model: '' }).field, 'model');
  assert.deepEqual(D.check({ ...p, denoise: '1.5' }), { error: 'Denoise must be from 0 to 1', field: 'denoise' });
  assert.deepEqual(D.check({ ...p, padding: '8.5' }), { error: 'Padding must be a whole number', field: 'padding' });
  assert.deepEqual(D.check({ ...p, confidence: '' }), { error: 'Confidence must be a number', field: 'confidence' });
  assert.equal(D.check({ ...p, grow: '-8' }).pass.grow, -8, 'a mask can be shrunk');
  assert.equal(D.check({ ...p, size: '32' }).error, 'Make at must be from 64 to 2048');
});

test('the words say how many of each to find; a word with its own number keeps it', () => {
  assert.equal(D.samWords('face'), 'face:' + D.MOST_FOUND);
  assert.equal(D.samWords(' face , hand:2,, eyes '), 'face:20, hand:2, eyes:20');
});

test('a mask\'s bounds and its white area; an empty mask has none', () => {
  const m = mask(8, 6, (x, y) => x >= 2 && x <= 4 && y >= 1 && y <= 2);
  assert.deepEqual(D.measure(m, 8, 6), { x: 2, y: 1, width: 3, height: 2, area: 6 });
  assert.equal(D.measure(mask(8, 6, () => false), 8, 6), null);
});

test('Keep top keeps the largest, in the order chosen: as found, left to right, or largest first', () => {
  const found = [
    { index: 0, box: { x: 50, area: 10 } },
    { index: 1, box: { x: 10, area: 30 } },
    { index: 2, box: { x: 30, area: 20 } },
  ];
  const ids = (list) => list.map((f) => f.index);
  assert.deepEqual(ids(D.choose(found, 'found', 0)), [0, 1, 2]);
  assert.deepEqual(ids(D.choose(found, 'left', 0)), [1, 2, 0]);
  assert.deepEqual(ids(D.choose(found, 'largest', 0)), [1, 2, 0]);
  assert.deepEqual(ids(D.choose(found, 'found', 2)), [1, 2], 'the two largest, as found');
  assert.deepEqual(ids(D.choose(found, 'left', 1)), [1]);
  assert.deepEqual(ids(found), [0, 1, 2], 'what was found is not changed');
});

test('Grow makes a mask larger by a square reach, and a negative number makes it smaller', () => {
  const dot = () => mask(7, 7, (x, y) => x === 3 && y === 3);
  assert.deepEqual(white(D.grow(dot(), 7, 7, 2), 7, 7), ['.......', '.#####.', '.#####.', '.#####.', '.#####.', '.#####.', '.......']);
  assert.deepEqual(white(D.grow(dot(), 7, 7, 0), 7, 7), white(dot(), 7, 7), '0 leaves it');
  const block = () => mask(7, 7, (x, y) => x >= 1 && x <= 5 && y >= 1 && y <= 5);
  assert.deepEqual(white(D.grow(block(), 7, 7, -2), 7, 7), ['.......', '.......', '.......', '...#...', '.......', '.......', '.......']);
  assert.equal(D.measure(D.grow(block(), 7, 7, -3), 7, 7), null, 'shrunk to nothing');
  assert.deepEqual(white(D.grow(dot(), 7, 7, 9), 7, 7), Array(7).fill('#######'), 'grown past the edge');
});

// The Detailer and Spots grow only the mask's box (optimizer 2026-12-11): the same bytes as the whole picture, for growing and
// shrinking, a thing in the middle and one at the edge, and grey that is not the thing.
test('Grow within the box gives the same mask as grow on the whole picture', () => {
  const W = 61, H = 47;
  const things = {
    middle: (x, y) => (x - 30) ** 2 + (y - 20) ** 2 < 60 || (x > 36 && x < 40 && y > 10 && y < 30),
    edge: (x, y) => x < 6 && y > 30,
    grey: (x, y) => x > 20 && x < 30 && y > 5 && y < 15,
    none: () => false,
  };
  for (const [name, fn] of Object.entries(things)) {
    for (const by of [-3, -1, 0, 1, 4, 9]) {
      const m = mask(W, H, fn);
      if (name === 'grey') for (let i = 0; i < W * H; i++) if (!m[i * 4]) m[i * 4] = m[i * 4 + 1] = m[i * 4 + 2] = 90; // dim, not the thing
      const whole = D.grow(new Uint8ClampedArray(m), W, H, by);
      const within = D.growWithin(m, W, H, by);
      assert.deepEqual(white(within, W, H), white(whole, W, H), name + ' by ' + by);
      if (by) assert.deepEqual([...within], [...whole], name + ' by ' + by + ': every byte');
    }
  }
});

test('a grey mask becomes the alpha of white', () => {
  const m = new Uint8ClampedArray([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  assert.deepEqual([...D.greyToAlpha(m)], [255, 255, 255, 0, 255, 255, 255, 128, 255, 255, 255, 255]);
});

test('the record of a pass has its own settings only, as the infotext keeps them', () => {
  const p = D.check({ ...D.pass('face', true), model: 'sam3.1.safetensors', steps: '12' }).pass;
  assert.deepEqual(D.record([p]), [{ model: 'sam3.1.safetensors', words: 'face:20', confidence: 0.3, denoise: 0.4, padding: 32, blur: 4, grow: 4, top: 0, steps: 12 }]);
  const own = D.check({ ...D.pass('hand', true), model: 'm', prompt: 'a hand', negative: ' ', cfg: '3', sampler: 'euler', checkpoint: 'other.safetensors' }).pass;
  assert.deepEqual(D.record([own])[0], { model: 'm', words: 'hand:20', confidence: 0.3, denoise: 0.4, padding: 32, blur: 4, grow: 4, top: 0, prompt: 'a hand', cfg: 3, sampler: 'euler', checkpoint: 'other.safetensors' });
});

test('a pass\'s name on its button is its first word', () => {
  assert.equal(D.label({ words: 'face:4, hand' }), 'face');
  assert.equal(D.label({ words: '  person : 2 ' }), 'person');
  assert.equal(D.label({ words: '' }), 'new');
  // A long run of spaces from a PNG (security review 2026-12-11: 200 000 took 11.7 s, at every start).
  const t0 = Date.now();
  assert.equal(D.label({ words: 'face' + ' '.repeat(200000) + 'x' }), 'face' + ' '.repeat(200000) + 'x');
  assert.ok(Date.now() - t0 < 50, 'in ' + (Date.now() - t0) + ' ms');
  assert.equal(D.clean({ passes: [{ words: 'a'.repeat(9000), prompt: 'b'.repeat(9000) }] }).passes[0].words.length, 5000, 'a kept text is capped');
});

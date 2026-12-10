'use strict';
// The rules of Edit's Refine and inpaint (src/refine-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/refine-form.js');

// RGBA bytes w × h, every pixel [r, g, b, a] from fn(x, y).
const pixels = (w, h, fn) => {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(fn(x, y), (y * w + x) * 4);
  return out;
};
const at = (rgba, w, x, y) => [...rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

test('the boxes are numbers in their bounds, and say what is wrong', () => {
  assert.deepEqual(R.number('strength', '0.45'), { value: 0.45 });
  assert.equal(R.number('strength', '1.5').error, 'Strength must be from 0 to 1');
  assert.equal(R.number('padding', '8.5').error, 'Padding must be a whole number');
  assert.equal(R.number('count', '').error, 'Count must be a number');
});

test('a picture is made at its size times Scale, each side a multiple of 16 (Flux.2\'s VAE); a small part at the model\'s number of pixels', () => {
  assert.deepEqual(R.scaled(1000, 667, 1), { width: 1008, height: 672 });
  assert.deepEqual(R.scaled(1024, 1024, 1.5), { width: 1536, height: 1536 });
  assert.deepEqual(R.scaled(20, 20, 1), { width: 64, height: 64 }, 'never under 64');
  // A 128 × 64 part with a 1024 × 1024 model: as many pixels as the model's, in the part's shape.
  const f = R.fitted(128, 64, 1024 * 1024, 1);
  assert.deepEqual(f, { width: 1456, height: 720 });
  assert.ok(Math.abs(f.width * f.height - 1024 * 1024) / (1024 * 1024) < 0.01);
  // A part already larger than the model's size is not made smaller.
  assert.deepEqual(R.fitted(2000, 1000, 1024 * 1024, 1), { width: 2000, height: 1008 });
});

test('the mask\'s bounds, and the area with its padding stays inside the picture', () => {
  const m = pixels(10, 8, (x, y) => [0, 0, 0, x >= 3 && x <= 5 && y >= 2 && y <= 6 ? 200 : 0]);
  assert.deepEqual(R.bounds(m, 10, 8), { x: 3, y: 2, width: 3, height: 5 });
  assert.equal(R.bounds(pixels(4, 4, () => [255, 255, 255, 0]), 4, 4), null);
  assert.deepEqual(R.area({ x: 3, y: 2, width: 3, height: 5 }, 2, 10, 8), { x: 1, y: 0, width: 7, height: 8 });
});

test('Start from: original leaves the picture; fill takes the colours around the mask; noise and empty put their own; half a mask mixes', () => {
  const w = 8, h = 1;
  const picture = () => pixels(w, h, (x) => (x < 4 ? [200, 0, 0, 255] : [0, 0, 200, 255]));
  const mask = pixels(w, h, (x) => [0, 0, 0, x === 3 || x === 4 ? 255 : 0]);
  assert.deepEqual([...R.startFrom(picture(), mask, w, h, 'original')], [...picture()]);
  const filled = R.startFrom(picture(), mask, w, h, 'fill');
  // The masked two take the colour nearest them, red on the red side and blue on the blue; the rest is as it was.
  assert.deepEqual(at(filled, w, 0, 0), [200, 0, 0, 255]);
  assert.deepEqual(at(filled, w, 3, 0), [200, 0, 0, 255]);
  assert.deepEqual(at(filled, w, 4, 0), [0, 0, 200, 255]);
  // A wide hole takes the colours of a larger part around it, never the black that was under it.
  const wide = R.startFrom(pixels(8, 1, (x) => (x === 0 ? [200, 0, 0, 255] : x === 7 ? [0, 0, 200, 255] : [0, 0, 0, 255])), pixels(8, 1, (x) => [0, 0, 0, x > 0 && x < 7 ? 255 : 0]), 8, 1, 'fill');
  for (let x = 1; x < 7; x++) assert.ok(['200,0,0,255', '0,0,200,255'].includes(at(wide, 8, x, 0).join()), 'pixel ' + x + ': ' + at(wide, 8, x, 0));
  const empty = R.startFrom(picture(), mask, w, h, 'empty');
  assert.deepEqual(at(empty, w, 3, 0), [128, 128, 128, 255]);
  const noise = R.startFrom(picture(), mask, w, h, 'noise', () => 0.5);
  assert.deepEqual(at(noise, w, 4, 0), [128, 128, 128, 255]);
  const half = R.startFrom(picture(), pixels(w, h, () => [0, 0, 0, 128]), w, h, 'empty');
  assert.deepEqual(at(half, w, 0, 0), [164, 64, 64, 255]);
  // Every pixel masked: fill has nothing around it and gives grey.
  const all = R.startFrom(picture(), pixels(w, h, () => [0, 0, 0, 255]), w, h, 'fill');
  assert.deepEqual(at(all, w, 0, 0), [128, 128, 128, 255]);
});

test('the job is Generate\'s with Refine\'s prompt, Strength, size, kind and pictures; no styles; soft only when it is on', () => {
  // Create's Batch 3 does not follow: one result a run, Count says how many.
  const generate = { workflow: 'SDXL: text to image', values: { prompt: 'a fox', negative: 'blurry', steps: 20, cfg: 5, seed: -1, batch: 3, width: 1024, height: 1024, model: 'm' }, loras: [{ name: 'l', weight: 0.5 }], styles: ['IL base'], count: 4 };
  const { request } = R.request(generate, { kind: 'refine', prompt: 'a fox, golden hour', strength: '0.45', count: '2', image: 'data:image/png;base64,A', width: 832, height: 1216 });
  assert.deepEqual(request, {
    workflow: 'SDXL: text to image', kind: 'refine', images: { image: 'data:image/png;base64,A' },
    values: { prompt: 'a fox, golden hour', negative: 'blurry', steps: 20, cfg: 5, seed: -1, batch: 1, width: 832, height: 1216, model: 'm', denoise: 0.45 },
    loras: [{ name: 'l', weight: 0.5 }], styles: [], count: 2,
  });
  const inpaint = R.request(generate, { kind: 'inpaint', prompt: 'an apple', strength: '1', count: '1', image: 'i', mask: 'm', width: 64, height: 64, maskBlur: 12, softOn: true, soft: '0.7' }).request;
  assert.deepEqual([inpaint.images, inpaint.soft, inpaint.values.mask_blur], [{ image: 'i', mask: 'm' }, 0.7, 12]);
  assert.equal(R.request(generate, { kind: 'inpaint', prompt: '', strength: '1', count: '1', image: 'i', mask: 'm', softOn: false, soft: 'x' }).request.soft, undefined);
  assert.deepEqual(R.request(generate, { kind: 'refine', strength: '2', count: '1' }), { error: 'Strength must be from 0 to 1', field: 'strength' });
  assert.deepEqual(R.request(generate, { kind: 'inpaint', strength: '1', count: '1', softOn: true, soft: '' }), { error: 'Soft strength must be a number', field: 'soft' });
});

test("Edit's Model box lists each workflow that generates, with its family's models, or with those of no known family when there are none", () => {
  const workflows = [
    { name: 'Krea', kind: 'generate', family: 'krea2', values: { model: 'a' } },
    { name: 'Klein', kind: 'generate', family: 'klein', values: { model: 'b' } },
    { name: 'Upscale', kind: 'upscale', family: 'krea2', values: { model: 'a' } },
    { name: 'No model', kind: 'generate', family: 'krea2', values: {} },
    { name: 'Not listed', kind: 'generate', family: 'sdxl', values: { model: 'c' } },
  ];
  const lists = {
    Krea: { model: ['k1', 'ill', 'nine', 'k2'], modelFamilies: { k1: 'krea2', k2: 'krea2', ill: 'illustrious', nine: null } },
    Klein: { model: ['k1', 'nine'], modelFamilies: { k1: 'krea2', nine: null } },
    Upscale: { model: ['k1'], modelFamilies: { k1: 'krea2' } },
    'No model': { model: ['k1'], modelFamilies: { k1: 'krea2' } },
    'Not listed': null,
  };
  assert.deepEqual(R.modelChoices(workflows, lists, null), [{ workflow: 'Krea', models: ['k1', 'k2'] }, { workflow: 'Klein', models: ['nine'] }]);
  // The one chosen before stays in its group, also when ComfyUI's lists have not got it, or are not there yet.
  assert.deepEqual(R.modelChoices(workflows, lists, { workflow: 'Not listed', model: 'gone' }).at(-1), { workflow: 'Not listed', models: ['gone'] });
  assert.deepEqual(R.modelChoices(workflows, lists, { workflow: 'Krea', model: 'k2' })[0].models, ['k1', 'k2']);
  assert.deepEqual(R.modelChoices(workflows, {}, null), []);
});

test("a choice in Edit's Model box is its workflow and model, and anything else is Same as Create", () => {
  assert.deepEqual(R.choiceOf(R.choiceValue('Krea: text to image', 'a "b".safetensors')), { workflow: 'Krea: text to image', model: 'a "b".safetensors' });
  for (const v of ['', 'x', '[1, 2]', '["a"]', 'null']) assert.equal(R.choiceOf(v), null, v);
});

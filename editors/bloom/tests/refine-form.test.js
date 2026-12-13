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
  // Outpainting (etapp 5d): the new canvas is transparent, its colour lost (black). Masked, it becomes opaque and takes the picture's
  // colours; a transparent pixel outside the mask gives none of its black to the fill.
  const edge = () => pixels(w, h, (x) => (x < 2 ? [0, 0, 0, 0] : [200, 0, 0, 255]));
  const out = R.startFrom(edge(), pixels(w, h, (x) => [0, 0, 0, x < 3 ? 255 : 0]), w, h, 'fill');
  for (let x = 0; x < 3; x++) assert.deepEqual(at(out, w, x, 0), [200, 0, 0, 255], 'pixel ' + x);
  const apart = R.startFrom(edge(), pixels(w, h, (x) => [0, 0, 0, x === 3 ? 255 : 0]), w, h, 'fill');
  assert.deepEqual(at(apart, w, 3, 0), [200, 0, 0, 255], 'not darkened by the transparent black beside it');
  assert.deepEqual(at(apart, w, 0, 0), [0, 0, 0, 0], 'unmasked, still transparent');
  assert.deepEqual(at(R.startFrom(edge(), pixels(w, h, (x) => [0, 0, 0, x < 2 ? 255 : 0]), w, h, 'empty'), w, 0, 0), [128, 128, 128, 255]);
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
  // Create's references go with it, as a copy (etapp 5b); none, none.
  const refs = ['data:a', 'data:b'];
  const withRefs = R.request({ ...generate, references: refs }, { kind: 'refine', prompt: 'x', strength: '0.5', count: '1', image: 'i' }).request;
  assert.deepEqual(withRefs.references, refs);
  assert.notEqual(withRefs.references, refs);
  assert.equal('references' in R.request({ ...generate, references: [] }, { kind: 'refine', prompt: 'x', strength: '0.5', count: '1', image: 'i' }).request, false);
  // From pictures without Use the same LoRAs: the Detailer's parts are made from such a request, and go without too.
  const part = (more) => R.request({ ...generate, ...more }, { kind: 'detailer', prompt: 'x <lora:a:1>', strength: '0.5', count: '1', image: 'i' }).request;
  assert.deepEqual([part({ noLoras: true }).noLoras, 'noLoras' in part({})], [true, false]);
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

// Etapp 3d: Forge's split_grid (modules/images.py), worked by hand: cols = ceil((W - overlap) / (tile - overlap)), spread evenly,
// the last against the edge.
test('Refine in tiles lays its tiles as Forge\'s SD upscale', () => {
  const at = (t) => t.tiles.map(({ x, y }) => [x, y]);
  // 2048 × 1536 in 1024 tiles, 64 over: 3 × 2, 512 apart.
  const big = R.tiles(2048, 1536, 1024, 1024, 64);
  assert.deepEqual([big.width, big.height, big.overlap], [1024, 1024, 64]);
  assert.deepEqual(at(big), [[0, 0], [512, 0], [1024, 0], [0, 512], [512, 512], [1024, 512]]);
  assert.deepEqual(big.tiles.map((t) => [t.row, t.col]), [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]);
  // 1600 × 1200: 2 × 2, 576 and 176 apart.
  assert.deepEqual(at(R.tiles(1600, 1200, 1024, 1024, 64)), [[0, 0], [576, 0], [0, 176], [576, 176]]);
  // Two tiles that just cover it overlap by the overlap.
  assert.deepEqual(at(R.tiles(1984, 1024, 1024, 1024, 64)), [[0, 0], [960, 0]]);
  // A picture no larger than a tile is one tile of its own size; a tile is never larger than the picture.
  assert.deepEqual(R.tiles(1024, 1024, 1024, 1024, 64).tiles.length, 1);
  const small = R.tiles(800, 600, 1024, 1024, 64);
  assert.deepEqual([small.width, small.height, at(small)], [800, 600, [[0, 0]]]);
  const wide = R.tiles(3000, 600, 1024, 1024, 64);
  assert.equal(wide.height, 600);
  assert.ok(wide.tiles.every((t) => t.x + wide.width <= 3000 && t.y === 0));
  assert.equal(wide.tiles.at(-1).x, 3000 - 1024);
  // The overlap is at most half a tile, and none is none.
  assert.equal(R.tiles(2048, 2048, 1024, 768, 600).overlap, 384);
  assert.deepEqual(at(R.tiles(2048, 1024, 1024, 1024, 0)), [[0, 0], [1024, 0]]);
  // Every pixel is in a tile.
  for (const [W, H, tw, th, o] of [[2048, 1536, 1024, 1024, 64], [1600, 1200, 1024, 768, 128], [4096, 300, 832, 1216, 32], [5000, 5000, 1024, 1024, 0]]) {
    const t = R.tiles(W, H, tw, th, o);
    const covers = (x, y) => t.tiles.some((p) => x >= p.x && x < p.x + t.width && y >= p.y && y < p.y + t.height);
    for (const [x, y] of [[0, 0], [W - 1, H - 1], [W - 1, 0], [0, H - 1], [W >> 1, H >> 1]]) assert.ok(covers(x, y), [W, H, x, y].join(' '));
  }
  assert.deepEqual(R.number('overlap', '64'), { value: 64 });
  assert.match(R.number('overlap', '8.5').error, /Overlap must be a whole number/);
});

// A result is a layer at once, and the next run starts from the original until the picture is changed (John, 2026-12-13).
const layer = (id, props = {}) => ({ id, name: 'Layer ' + id, visible: true, opacity: 1, blend: 'source-over', ...props });
const standing = (layers, snaps = layers.map((l) => [l.id, 'pixels ' + l.id]), more = {}) => ({ serial: 1, width: 64, height: 48, layers, snaps: new Map(snaps), ...more });

test('a picture is the same until a layer, its pixels, the size or the picture itself is another, and again when that is undone', () => {
  const was = standing([layer(1), layer(2)]);
  assert.equal(R.same(standing([layer(1), layer(2)]), was), true, 'other objects with the same in them');
  for (const [what, now] of [
    ['a stroke', standing([layer(1), layer(2)], [[1, 'pixels 1'], [2, 'painted']])],
    ['one more layer', standing([layer(1), layer(2), layer(3)])],
    ['one less', standing([layer(1)])],
    ['another order', standing([layer(2), layer(1)])],
    ['hidden', standing([layer(1), layer(2, { visible: false })])],
    ['opacity', standing([layer(1), layer(2, { opacity: 0.5 })])],
    ['blend', standing([layer(1), layer(2, { blend: 'multiply' })])],
    ['name', standing([layer(1), layer(2, { name: 'Mask' })])],
    ['size', standing([layer(1), layer(2)], undefined, { width: 65 })],
    ['another picture', standing([layer(1), layer(2)], undefined, { serial: 2 })],
  ]) assert.equal(R.same(now, was), false, what);
  // The result's own layer may be hidden, to compare before and after; not another one.
  const hidden = standing([layer(1), layer(2, { visible: false })]);
  assert.equal(R.same(hidden, was, 2), true);
  assert.equal(R.same(hidden, was, 1), false);
});

test('a result goes over the layer it was made from, or over the results already lying on that one', () => {
  assert.equal(R.overFor([layer(1), layer(2)], 1), 1);
  assert.equal(R.overFor([layer(1), layer(3, { over: 1 }), layer(2)], 1), 3, 'over the older result, under the next layer');
  assert.equal(R.overFor([layer(1), layer(3, { over: 1 }), layer(4, { over: 3 }), layer(2)], 1), 4, 'a result made from a result');
  assert.equal(R.overFor([layer(1), layer(2), layer(3, { over: 2 })], 1), 1, 'a result on another layer is not in its way');
  assert.equal(R.overFor([layer(2)], 1), null, 'the layer is gone');
});

test("a choice in Edit's Model box is its workflow and model, and anything else is Same as Create", () => {
  assert.deepEqual(R.choiceOf(R.choiceValue('Krea: text to image', 'a "b".safetensors')), { workflow: 'Krea: text to image', model: 'a "b".safetensors' });
  for (const v of ['', 'x', '[1, 2]', '["a"]', 'null']) assert.equal(R.choiceOf(v), null, v);
});

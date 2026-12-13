'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/control-form.js');
const Output = require('../../../main/output.js');

const FORM = { on: true, model: 'union.safetensors', module: 'canny', type: 'auto', weight: '0.8', start: '0', end: '0.6', low: '0.4', high: '0.8' };
const one = (more) => C.request([{ ...FORM, ...more }], ['data:p']);

test('the form is a job\'s control: numbers, Canny\'s thresholds only with Canny', () => {
  assert.deepEqual(one(), {
    control: [{ place: 0, image: 'data:p', model: 'union.safetensors', module: 'canny', type: 'auto', strength: 0.8, start: 0, end: 0.6, low: 0.4, high: 0.8 }],
  });
  const [none] = one({ module: 'none', type: 'depth', low: 'x' }).control;
  assert.deepEqual([none.module, none.type, 'low' in none], ['none', 'depth', false]);
  assert.equal(one({ module: 'lineart' }).control[0].module, 'none', 'a preprocessor Bloom has not got is none');
  assert.equal(one({ module: 'depth' }).control[0].module, 'depth');
  assert.equal(one({ module: 'depth' }).control[0].low, undefined, 'no thresholds with Depth');
});

test('the pictures that are ticked go, in order; a place without one, and one not ticked, says nothing even when it is wrong', () => {
  const wrong = { ...FORM, weight: 'x' };
  assert.deepEqual(C.going([FORM, FORM, FORM], ['a', null, 'c']), [0, 2]);
  assert.deepEqual(C.request([{ ...wrong, on: false }, wrong, { ...FORM, weight: '0.5' }], ['a', null, 'c']).control.map((c) => [c.place, c.image, c.strength]), [[2, 'c', 0.5]]);
  assert.deepEqual(C.request([FORM, FORM, FORM], ['a', 'b', 'c']).control.map((c) => c.image), ['a', 'b', 'c']);
});

test('what is wrong is said, with the picture and the box to mark', () => {
  assert.deepEqual([one({ model: '' }).field, one({ model: '' }).unit], ['model', 0]);
  assert.deepEqual(one({ weight: '3' }), { error: 'Picture 1\'s Weight must be from 0 to 2', field: 'weight', unit: 0 });
  assert.deepEqual(C.request([FORM, FORM, { ...FORM, end: '' }], ['a', null, 'c']), { error: 'Picture 3\'s End must be a number', field: 'end', unit: 2 });
  assert.deepEqual(one({ start: '0.6' }), { error: 'Picture 1\'s Start must be before its End', field: 'start', unit: 0 });
  assert.deepEqual(one({ high: '1' }), { error: 'Picture 1\'s High must be from 0.01 to 0.99', field: 'high', unit: 0 });
  assert.deepEqual(one({ low: '0.8' }), { error: 'Picture 1\'s Low must be under its High', field: 'low', unit: 0 });
});

test('what is kept is read back as three units; the one unit the version before kept is the first; anything else is the default', () => {
  const blank = { on: true, ...C.DEFAULTS };
  for (const bad of [null, 'x', 3, [], [null, 7]]) assert.deepEqual(C.clean(bad), [blank, blank, blank]);
  const { on, ...before } = FORM;
  assert.equal(on, true);
  assert.deepEqual(C.clean(before), [FORM, blank, blank]);
  const kept = [FORM, { ...FORM, on: false, module: 'depth' }, blank];
  assert.deepEqual(C.clean(JSON.parse(JSON.stringify(kept))), kept);
  assert.deepEqual(C.clean([{ weight: 2, module: 'depth', end: null, other: 1 }, blank, blank, FORM]), [{ ...blank, module: 'depth' }, blank, blank]);
});

test('a unit is read back from a picture\'s infotext as it was written, and Forge\'s as near as Bloom has it', () => {
  const offered = { models: ['sdxl/union-sdxl-1.0-promax.safetensors', 'canny.safetensors'], types: ['auto', 'depth', 'canny/lineart/anime_lineart/mlsd'] };
  for (const unit of [
    { model: offered.models[0], module: 'canny', type: 'canny/lineart/anime_lineart/mlsd', strength: 0.8, start: 0, end: 0.6, low: 0.3, high: 0.75 },
    { model: offered.models[1], module: 'depth', type: 'depth', strength: 0.35, start: 0.1, end: 1 },
    { model: offered.models[1], module: 'none', type: 'auto', strength: 2, start: 0, end: 1 },
  ]) {
    const text = /ControlNet 0: "([^"]*)"/.exec(Output.infotext({ workflow: 'x', values: {}, control: [{ place: 0, ...unit }] }, 1))[1];
    const got = C.fromInfo(text, offered);
    assert.deepEqual(got.notes, []);
    const { image, place, ...back } = C.request([{ ...got.form, on: true }], ['p']).control[0];
    assert.deepEqual([image, place], ['p', 0]);
    assert.deepEqual(back, unit);
  }
  const forge = C.fromInfo('Module: depth_anything_v2, Model: canny [2b69fca4], Weight: 1.1, Resize Mode: Crop and Resize, Processor Res: 512, Threshold A: 0.5, Guidance Start: 0.0, Guidance End: 5', offered);
  assert.deepEqual(forge.form, { ...C.DEFAULTS, model: 'canny.safetensors', module: 'depth', weight: '1.1', start: '0' }, 'a number out of its bounds is left as it starts');
  assert.deepEqual(C.fromInfo('Module: None, Model: gone', offered).notes, ['gone is not on this computer']);
  assert.deepEqual(C.fromInfo('Module: None, Model: gone', null).notes, [], 'not known until ComfyUI is ready');
  assert.deepEqual(C.fromInfo('Module: openpose_full', offered), { error: 'Bloom has no preprocessor openpose_full' });
  for (const odd of ['', ',,:', 'x'.repeat(1 << 20), 'Weight: __proto__, constructor: 1']) assert.equal(C.fromInfo(odd, offered).form.weight, '1');
});

test('the model kept while ComfyUI has it, else the first Union model, else the first', () => {
  const models = ['canny-sdxl.safetensors', 'xinsir-controlnet-union-sdxl-1.0-promax.safetensors'];
  assert.equal(C.model(models, 'canny-sdxl.safetensors'), 'canny-sdxl.safetensors');
  assert.equal(C.model(models, 'gone.safetensors'), models[1]);
  assert.equal(C.model(['a', 'b'], ''), 'a');
  assert.equal(C.model([], 'a'), '');
});

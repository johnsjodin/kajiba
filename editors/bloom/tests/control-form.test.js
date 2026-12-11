'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/control-form.js');

const FORM = { model: 'union.safetensors', module: 'canny', type: 'auto', weight: '0.8', start: '0', end: '0.6', low: '0.4', high: '0.8' };

test('the form is a job\'s control: numbers, Canny\'s thresholds only with Canny', () => {
  assert.deepEqual(C.request(FORM, 'data:p'), {
    control: { image: 'data:p', model: 'union.safetensors', module: 'canny', type: 'auto', strength: 0.8, start: 0, end: 0.6, low: 0.4, high: 0.8 },
  });
  const none = C.request({ ...FORM, module: 'none', type: 'depth', low: 'x' }, 'data:p').control;
  assert.deepEqual([none.module, none.type, 'low' in none], ['none', 'depth', false]);
  assert.equal(C.request({ ...FORM, module: 'lineart' }, 'data:p').control.module, 'none', 'a preprocessor Bloom has not got is none');
  assert.deepEqual(C.request({ ...FORM, module: 'depth' }, 'data:p').control.module, 'depth');
  assert.equal(C.request({ ...FORM, module: 'depth' }, 'data:p').control.low, undefined, 'no thresholds with Depth');
  assert.equal(C.what(true, { ...FORM, module: 'depth' }, 'p'), 'Depth 0.8');
});

test('what is wrong is said, with the box to mark', () => {
  assert.deepEqual(C.request(FORM, null), { error: 'ControlNet is on but has no picture: pick one, or take From Edit', field: 'picture' });
  assert.equal(C.request({ ...FORM, model: '' }, 'p').field, 'model');
  assert.deepEqual(C.request({ ...FORM, weight: '3' }, 'p'), { error: 'ControlNet\'s Weight must be from 0 to 2', field: 'weight' });
  assert.deepEqual(C.request({ ...FORM, end: '' }, 'p'), { error: 'ControlNet\'s End must be a number', field: 'end' });
  assert.deepEqual(C.request({ ...FORM, start: '0.6' }, 'p'), { error: 'ControlNet\'s Start must be before its End', field: 'start' });
  assert.deepEqual(C.request({ ...FORM, high: '1' }, 'p'), { error: 'Canny\'s High must be from 0.01 to 0.99', field: 'high' });
  assert.deepEqual(C.request({ ...FORM, low: '0.8' }, 'p'), { error: 'Canny\'s Low must be under its High', field: 'low' });
});

test('the heading says the preprocessor and weight while it is on, or that the picture is missing', () => {
  assert.equal(C.what(false, FORM, 'p'), '');
  assert.equal(C.what(true, FORM, null), 'no picture');
  assert.equal(C.what(true, FORM, 'p'), 'Canny 0.8');
  assert.equal(C.what(true, { ...FORM, module: 'none', weight: 'x' }, 'p'), 'None');
});

test('the model kept while ComfyUI has it, else the first Union model, else the first', () => {
  const models = ['canny-sdxl.safetensors', 'xinsir-controlnet-union-sdxl-1.0-promax.safetensors'];
  assert.equal(C.model(models, 'canny-sdxl.safetensors'), 'canny-sdxl.safetensors');
  assert.equal(C.model(models, 'gone.safetensors'), models[1]);
  assert.equal(C.model(['a', 'b'], ''), 'a');
  assert.equal(C.model([], 'a'), '');
});

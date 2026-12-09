'use strict';
// What a workflow file is (main/convert.js kindOf): the API form, ComfyUI's own form, or a PNG carrying one.
const test = require('node:test');
const assert = require('node:assert/strict');
const Convert = require('../main/convert.js');
const Png = require('../main/png.js');
const { tinyPng } = require('./helpers/tiny-png.js');

const API = { 3: { class_type: 'KSampler', inputs: { seed: 1 } }, 9: { class_type: 'SaveImage', inputs: { images: ['3', 0] } } };
const UI = { nodes: [{ id: 3, type: 'KSampler' }], links: [] };
const PNG = tinyPng();

test('a file in the API form is taken as it is, also as graphToPrompt writes it; ComfyUI\'s own form goes to its page', () => {
  assert.deepEqual(Convert.kindOf(Buffer.from(JSON.stringify(API))), { api: API });
  assert.deepEqual(Convert.kindOf(Buffer.from('﻿' + JSON.stringify({ output: API, workflow: UI }))), { api: API });
  assert.deepEqual(Convert.kindOf(Buffer.from(JSON.stringify(UI))), { ui: JSON.stringify(UI) });
});

test('a PNG from ComfyUI gives its API graph, or its own form when it has only that; anything else is said', () => {
  const both = Png.withText(PNG, { prompt: JSON.stringify(API), workflow: JSON.stringify(UI) });
  assert.deepEqual(Convert.kindOf(both), { api: API });
  assert.deepEqual(Convert.kindOf(Png.withText(PNG, { workflow: JSON.stringify(UI) })), { ui: JSON.stringify(UI) });
  assert.throws(() => Convert.kindOf(Png.withText(PNG, { parameters: 'a fox' }), 'x.png'), /x\.png is a picture with no ComfyUI workflow/);
  assert.throws(() => Convert.kindOf(Buffer.from('{nope'), 'a.json'), /a\.json is not a workflow: it is not JSON/);
  assert.throws(() => Convert.kindOf(Buffer.from('{"a": 1}'), 'a.json'), /a\.json is not a ComfyUI workflow/);
});

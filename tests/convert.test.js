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

// As ComfyUI's page gave it (2026-12-11, its SDXL template with a node of a pack that is not installed): no class_type, fields "UNKNOWN".
test('the nodes ComfyUI\'s page has no definition of are named, with their pack; a subgraph\'s by its own id', () => {
  const ui = JSON.stringify({
    nodes: [{ id: 12, type: 'KSampler' }, { id: 17, type: 'FancyLatentSharpen', properties: { cnr_id: 'comfyui-fancy-pack' } }],
    definitions: { subgraphs: [{ nodes: [{ id: 3, type: 'GitOnlyNode', properties: { aux_id: 'someone/git-only-nodes' } }] }] },
  });
  const api = {
    12: { class_type: 'KSampler', inputs: {} },
    17: { inputs: { UNKNOWN: 0.5, latent: ['12', 0] }, _meta: { title: '', cnr_id: 'comfyui-fancy-pack' } },
    18: { inputs: { UNKNOWN: 1 }, _meta: { title: '' } },
    '5:3': { inputs: {}, _meta: { title: '' } },
  };
  assert.deepEqual(Convert.unknownNodes(api, ui), [
    { type: 'FancyLatentSharpen', pack: 'comfyui-fancy-pack' }, { type: 'node 18', pack: '' }, { type: 'GitOnlyNode', pack: 'someone/git-only-nodes' },
  ]);
  assert.deepEqual(Convert.unknownNodes({ 12: { class_type: 'KSampler', inputs: {} } }, ui), []);
});

// Security review 2026-12-11-flows, 2: ComfyUI's page, with a stranger's workflow in it, reaches only ComfyUI, and only reads.
test('the conversion page may only read from ComfyUI on its port', () => {
  assert.equal(Convert.allowed('http://127.0.0.1:8188/', 'GET', 8188), true);
  assert.equal(Convert.allowed('ws://127.0.0.1:8188/ws?clientId=1', 'GET', 8188), true);
  assert.equal(Convert.allowed('data:image/png;base64,AA', 'GET', 8188), true);
  for (const [url, method] of [['http://127.0.0.1:8188/prompt', 'POST'], ['http://127.0.0.1:9000/', 'GET'], ['https://example.com/x.js', 'GET'],
    ['http://localhost:8188/', 'GET'], ['file:///C:/x', 'GET'], ['not a url', 'GET']]) {
    assert.equal(Convert.allowed(url, method, 8188), false, method + ' ' + url);
  }
});

// 2026-12-12: in a ComfyUI whose page was never opened, the page first saves which version it is and waits for it. Refused, it never
// started, and Load workflow said that it took too long for every file in ComfyUI's own form.
test('the conversion page may save its version, which it does once in a new ComfyUI, and no other setting', () => {
  const at = 'http://127.0.0.1:8188/api/settings';
  assert.equal(Convert.allowed(at + '/Comfy.InstalledVersion', 'POST', 8188), true);
  for (const [url, method] of [[at, 'POST'], [at + '/Comfy.TutorialCompleted', 'POST'], [at + '/Comfy.InstalledVersion/../x', 'POST'],
    [at + '/Comfy.InstalledVersion', 'DELETE'], ['http://127.0.0.1:9000/api/settings/Comfy.InstalledVersion', 'POST'],
    ['http://example.com:8188/api/settings/Comfy.InstalledVersion', 'POST']]) {
    assert.equal(Convert.allowed(url, method, 8188), false, method + ' ' + url);
  }
});

test('a PNG from ComfyUI gives its API graph, or its own form when it has only that; anything else is said', () => {
  const both = Png.withText(PNG, { prompt: JSON.stringify(API), workflow: JSON.stringify(UI) });
  assert.deepEqual(Convert.kindOf(both), { api: API, ui: JSON.stringify(UI) });
  assert.deepEqual(Convert.kindOf(Png.withText(PNG, { prompt: JSON.stringify(API) })), { api: API });
  assert.deepEqual(Convert.kindOf(Png.withText(PNG, { workflow: JSON.stringify(UI) })), { ui: JSON.stringify(UI) });
  assert.throws(() => Convert.kindOf(Png.withText(PNG, { parameters: 'a fox' }), 'x.png'), /x\.png is a picture with no ComfyUI workflow/);
  assert.throws(() => Convert.kindOf(Buffer.from('{nope'), 'a.json'), /a\.json is not a workflow: it is not JSON/);
  assert.throws(() => Convert.kindOf(Buffer.from('{"a": 1}'), 'a.json'), /a\.json is not a ComfyUI workflow/);
});

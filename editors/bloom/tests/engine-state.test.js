'use strict';
// What the header says about ComfyUI (src/engine.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const BloomEngine = require('../src/engine.js');

test('each state has its words, its hover text and its dot; a test app\'s engine shows nothing', () => {
  const ready = BloomEngine.describe({ state: 'ready', version: '0.44.0', port: 8189, ours: true, seconds: 17.6 });
  assert.equal(ready.text, 'ComfyUI ready');
  assert.equal(ready.look, 'ready');
  assert.match(ready.title, /0\.44\.0, started by Bloom in 17\.6 s, on port 8189/);
  assert.match(BloomEngine.describe({ state: 'ready', version: '0.44.0', port: 8189, ours: false }).title, /already running/);
  assert.equal(BloomEngine.describe({ state: 'starting' }).look, 'starting');
  const missing = BloomEngine.describe({ state: 'missing', message: 'ComfyUI was not found in D:\\x: there is no ComfyUI\\main.py.' });
  assert.equal(missing.text, 'ComfyUI not found');
  assert.equal(missing.look, 'off');
  assert.match(missing.title, /D:\\x/);
  const failed = BloomEngine.describe({ state: 'failed', message: 'ComfyUI stopped (exit code 1).' });
  assert.match(failed.title, /exit code 1\)\. Start again beside it tries once more$/);
  assert.equal(failed.again, true, 'Start again shows (L11)');
  assert.equal(!!BloomEngine.describe({ state: 'missing', message: 'x' }).again, false, 'not found: starting again would not find it either');
  assert.equal(!!BloomEngine.describe({ state: 'ready', port: 1 }).again, false);
  assert.equal(BloomEngine.describe({ state: 'off' }), null);
  assert.equal(BloomEngine.describe(null), null);
});

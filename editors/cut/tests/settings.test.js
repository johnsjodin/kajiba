'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Settings = require('../src/settings.js');

const FORGE = [
  'Her smile slowly fades and she opens her eyes. Static camera, the background stays still.',
  '<lora:wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise:1>',
  'Steps: 4, Sampler: Euler, Schedule type: Simple, CFG scale: 1, Shift: 5, Seed: 1398030795, Size: 480x480, '
    + 'Model: Wan2.2-I2V-A14B-HighNoise-Q5_K_M, Model hash: 163e9e5ae7, Module 1: wan_2.1_vae, Denoising strength: 1, '
    + 'Lora hashes: "wan2.2_low_noise: 024f21de095b, other: abc", Refiner: Wan2.2-I2V-A14B-LowNoise-Q5_K_M [c5affcba15], '
    + 'Refiner switch at: 0.9, Version: neo-2.32',
].join('\n');

const valueOf = (parsed, key) => (parsed.params.find((p) => p.key === key) || {}).value;

test('the prompt is everything before the settings line', () => {
  const parsed = Settings.parse(FORGE);
  assert.strictEqual(parsed.prompt, 'Her smile slowly fades and she opens her eyes. Static camera, the background stays still.\n'
    + '<lora:wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise:1>');
  assert.strictEqual(parsed.negative, '');
});

test('the settings line is split into keys and values', () => {
  const parsed = Settings.parse(FORGE);
  assert.strictEqual(valueOf(parsed, 'Steps'), '4');
  assert.strictEqual(valueOf(parsed, 'Seed'), '1398030795');
  assert.strictEqual(valueOf(parsed, 'Size'), '480x480');
  assert.strictEqual(valueOf(parsed, 'Model'), 'Wan2.2-I2V-A14B-HighNoise-Q5_K_M');
  assert.strictEqual(valueOf(parsed, 'Module 1'), 'wan_2.1_vae');
  assert.strictEqual(valueOf(parsed, 'Refiner'), 'Wan2.2-I2V-A14B-LowNoise-Q5_K_M [c5affcba15]');
  assert.strictEqual(valueOf(parsed, 'Refiner switch at'), '0.9');
  assert.strictEqual(valueOf(parsed, 'Version'), 'neo-2.32');
  assert.strictEqual(parsed.params.length, 15);
});

test('a comma inside quotes stays in the value', () => {
  assert.strictEqual(valueOf(Settings.parse(FORGE), 'Lora hashes'), '"wan2.2_low_noise: 024f21de095b, other: abc"');
});

test('a comma that does not start a new key stays in the value', () => {
  const parsed = Settings.parse('x\nSteps: 4, Note: one, two, three, Seed: 7');
  assert.strictEqual(valueOf(parsed, 'Note'), 'one, two, three');
  assert.strictEqual(valueOf(parsed, 'Seed'), '7');
});

test('a negative prompt is read apart from the prompt', () => {
  const parsed = Settings.parse('a cat\non a keyboard\nNegative prompt: blurry,\nextra paws\nSteps: 20, Seed: 1');
  assert.strictEqual(parsed.prompt, 'a cat\non a keyboard');
  assert.strictEqual(parsed.negative, 'blurry,\nextra paws');
  assert.deepStrictEqual(parsed.params, [{ key: 'Steps', value: '20' }, { key: 'Seed', value: '1' }]);
});

test('text without a settings line is all prompt', () => {
  assert.deepStrictEqual(Settings.parse('only a comment'), { prompt: 'only a comment', negative: '', params: [] });
});

test('a prompt that mentions steps does not start the settings early', () => {
  const parsed = Settings.parse('She takes two steps.\nSteps: this line is in the prompt too\nSteps: 4, Seed: 9');
  assert.strictEqual(parsed.prompt, 'She takes two steps.\nSteps: this line is in the prompt too');
  assert.strictEqual(valueOf(parsed, 'Seed'), '9');
});

test('nothing in, nothing out', () => {
  for (const nothing of ['', null, undefined]) {
    assert.deepStrictEqual(Settings.parse(nothing), { prompt: '', negative: '', params: [] });
  }
});

test('Windows line ends are read like any other', () => {
  const parsed = Settings.parse('a cat\r\nSteps: 4, Seed: 1\r\n');
  assert.strictEqual(parsed.prompt, 'a cat');
  assert.strictEqual(valueOf(parsed, 'Seed'), '1');
});

'use strict';
// Which LoRAs belong with a workflow (main/families.js): LoRA Info's families.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../main/families.js');

test('a LoRA\'s family is Civitai\'s base model first, then Forge\'s sd version; xl alone says nothing', () => {
  assert.equal(F.ofLora({ 'sd version': 'krea', civitai_lookup: { base_model: 'Krea 2 Turbo' } }), 'krea2');
  assert.equal(F.ofLora({ 'sd version': 'xl', civitai_lookup: { base_model: 'NoobAI' } }), 'illustrious');
  assert.equal(F.ofLora({ 'sd version': 'krea' }), 'krea2');
  assert.equal(F.ofLora({ 'sd version': 'xl' }), null);
  assert.equal(F.ofLora({ civitai_lookup: { base_model: 'Wan Video 14B t2v' } }), 'wan');
  assert.equal(F.ofLora({ civitai_lookup: { base_model: 'Flux.1 D' } }), null);
  assert.equal(F.ofLora({ lora_info: { base_model: 'Illustrious' } }), 'illustrious', 'LoRA Info\'s old record key');
  assert.equal(F.ofLora({ civitai_lookup: { base_model: 'Pony' }, lora_info: { base_model: 'Illustrious' } }), 'pony', 'the new key first');
  assert.equal(F.ofLora(null), null);
});

test('a LoRA belongs with its family, the family it was trained on from, and anything unknown', () => {
  assert.equal(F.matches('krea2', 'krea2'), true);
  assert.equal(F.matches('illustrious', 'krea2'), false);
  assert.equal(F.matches('sdxl', 'illustrious'), true, 'an SDXL LoRA on Illustrious');
  assert.equal(F.matches('illustrious', 'sdxl'), false, 'not the other way');
  assert.equal(F.matches(null, 'krea2'), true);
  assert.equal(F.matches('krea2', ''), true);
  assert.equal(F.label('krea2'), 'Krea 2');
  assert.equal(F.label('other'), 'other');
});

test('Forge\'s preset says its family; one Forge has that Bloom has not says none', () => {
  assert.equal(F.ofPreset('moss'), 'moss');
  assert.equal(F.ofPreset('krea'), 'krea2');
  assert.equal(F.ofPreset('xl'), 'sdxl');
  assert.equal(F.ofPreset('wan'), null);
  assert.equal(F.ofPreset('toString'), null);
  assert.equal(F.ofPreset(undefined), null);
});

test('the gallery\'s Family filter: the families a LoRA belongs with, none when its own is not known', () => {
  assert.deepEqual(F.fitting('sdxl'), ['illustrious', 'pony', 'sdxl']);
  assert.deepEqual(F.fitting('illustrious'), ['illustrious']);
  assert.deepEqual(F.fitting('krea2'), ['krea2']);
  assert.equal(F.fitting(null), null);
  assert.deepEqual(F.fitting('xl'), ['illustrious', 'pony', 'sdxl'], 'SDXL, of a kind not known');
  assert.deepEqual(F.fitting('nopicture'), [], 'only under All families');
});

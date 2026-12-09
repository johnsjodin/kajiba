'use strict';
// PNG Info (src/png-info.js): Forge's infotext read part by part, and what each part becomes in Bloom.
const test = require('node:test');
const assert = require('node:assert/strict');
const Info = require('../src/png-info.js');
const Output = require('../../../main/output.js');

// As Forge writes it: a prompt over two lines with a LoRA tag, the negative, the settings with a quoted value.
const FORGE = 'a fox <lora:Detailer-KREA2:0.7>\nin the grass\nNegative prompt: blurry\n'
  + 'Steps: 8, Sampler: Euler a, Schedule type: Karras, CFG scale: 1, Seed: 42, Size: 832x1216, Model hash: 1234abcd, '
  + 'Model: JANK2_v1.0_INT8_CONVROT, Lora hashes: "Detailer-KREA2: 99aa", Spectrum: on, Version: f2.0.1';
const WORKFLOWS = [
  { name: 'Krea', values: { prompt: '', seed: 0, steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple', width: 1024, height: 1024, batch: 1, model: '', vae: '' } },
  { name: 'Illustrious', values: { prompt: '', negative: '', seed: 0, steps: 20, cfg: 5, sampler: 'euler', scheduler: 'normal', width: 1024, height: 1024, model: '' } },
];
const LISTS = {
  Krea: { model: ['JANK2_v1.0_INT8_CONVROT.safetensors'], vae: ['qwen_image_vae.safetensors'], sampler: ['euler', 'euler_ancestral'], scheduler: ['simple', 'karras'] },
  Illustrious: { model: ['wai.safetensors'], sampler: ['euler'], scheduler: ['normal'] },
};

test('Forge\'s infotext is read as Forge reads it: the prompt\'s lines, the negative, the settings with a quoted value', () => {
  const p = Info.parse(FORGE);
  assert.equal(p.prompt, 'a fox <lora:Detailer-KREA2:0.7>\nin the grass');
  assert.equal(p.negative, 'blurry');
  assert.deepEqual(p.params.find(([k]) => k === 'Lora hashes'), ['Lora hashes', 'Detailer-KREA2: 99aa']);
  assert.deepEqual(p.params.map(([k]) => k), ['Steps', 'Sampler', 'Schedule type', 'CFG scale', 'Seed', 'Size', 'Model hash', 'Model', 'Lora hashes', 'Spectrum', 'Version']);
  // A last line with fewer than three settings is the prompt's.
  assert.deepEqual(Info.parse('a cat\nSteps: 3, Seed: 1'), { prompt: 'a cat\nSteps: 3, Seed: 1', negative: '', params: [] });
});

test('each part says what it becomes; what Bloom has no box for says so, and the seed warns', () => {
  const got = Info.plan({ parameters: FORGE }, { current: 'Krea', workflows: WORKFLOWS, lists: LISTS });
  assert.equal(got.target, 'Krea');
  const becomes = Object.fromEntries(got.rows.map((r) => [r.part, r.becomes]));
  assert.equal(becomes.Prompt, 'Prompt, its LoRA tags as rows');
  assert.equal(becomes['Negative prompt'], 'Not in this workflow');
  assert.equal(becomes.Sampler, 'Sampler euler_ancestral');
  assert.equal(becomes['Schedule type'], 'Scheduler karras');
  assert.equal(becomes.Model, 'Model JANK2_v1.0_INT8_CONVROT');
  assert.match(becomes.Seed, /will not be the same/);
  assert.deepEqual([becomes.Spectrum, becomes['Model hash'], becomes.Version], ['Not in Bloom', 'Not in Bloom', 'Not in Bloom']);
  const { values } = Info.picked(got.rows);
  assert.deepEqual(values, { prompt: 'a fox <lora:Detailer-KREA2:0.7>\nin the grass', steps: 8, sampler: 'euler_ancestral', scheduler: 'karras', cfg: 1, seed: 42, width: 832, height: 1216, model: 'JANK2_v1.0_INT8_CONVROT.safetensors' });
  assert.deepEqual(Info.picked(got.rows, true).values, { prompt: 'a fox <lora:Detailer-KREA2:0.7>\nin the grass' }, 'Prompt only');
  // An unticked row gives nothing.
  got.rows.find((r) => r.part === 'Steps').on = false;
  assert.equal('steps' in Info.picked(got.rows).values, false);
});

test('a model another workflow has picks that workflow; a sampler ComfyUI has not got is said', () => {
  const text = 'a cat\nSteps: 20, Sampler: DPM++ 2M, CFG scale: 5, Seed: 1, Model: wai';
  const got = Info.plan({ parameters: text }, { current: 'Krea', workflows: WORKFLOWS, lists: LISTS });
  assert.equal(got.target, 'Illustrious');
  const becomes = Object.fromEntries(got.rows.map((r) => [r.part, r.becomes]));
  assert.equal(becomes.Model, 'Model wai, in Illustrious (the workflow that has its model)');
  assert.equal(becomes.Sampler, 'Not in ComfyUI');
  assert.deepEqual(Info.plan({}, { current: 'Krea', workflows: WORKFLOWS }), { error: 'This picture has no settings in it: no infotext from Forge, ComfyUI or Bloom' });
});

test('Bloom\'s own picture gives back its workflow, template, styles and LoRA rows, and its seed makes the same picture', () => {
  const job = {
    workflow: 'Illustrious', values: { prompt: 'a red fox, sharp', negative: 'blurry', steps: 20, cfg: 5, sampler: 'euler', scheduler: 'normal', width: 832, height: 1216, model: 'wai.safetensors' },
    loras: [{ name: 'x.safetensors', weight: 0.5 }], styles: ['Photo sharp'],
    template: { prompt: 'a __colour__ fox', negative: 'blurry', styles: ['Photo sharp'], loras: [{ name: 'x.safetensors', weight: 0.5, on: true }] },
  };
  const texts = { parameters: Output.infotext(job, 77, '0.44'), kajiba: JSON.stringify({ ...job, seed: 77 }) };
  const got = Info.plan(texts, { current: 'Krea', workflows: WORKFLOWS, lists: LISTS });
  assert.equal(got.target, 'Illustrious');
  const becomes = Object.fromEntries(got.rows.map((r) => [r.part, r.becomes]));
  assert.deepEqual([becomes.Seed, becomes.Workflow, becomes.Template], ['Seed', 'Workflow Illustrious', 'The prompt above']);
  const picked = Info.picked(got.rows);
  assert.deepEqual([picked.values.prompt, picked.values.negative, picked.values.seed, picked.styles, picked.loras],
    ['a __colour__ fox', 'blurry', 77, ['Photo sharp'], job.template.loras]);
});

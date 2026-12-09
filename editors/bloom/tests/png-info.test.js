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

// codecheck 2026-12-09 (security 2): a long last line without a colon took four times as long at each doubling (40 000 characters,
// 0.6 s), so a picture with a few hundred KB of text froze the page. Now each try is bounded: a megabyte reads in well under a second.
test('a last line of a megabyte reads at once, with or without settings in it', () => {
  for (const last of ['x'.repeat(1 << 20), 'Steps: 8, Seed: 1, ' + 'a'.repeat(1 << 20) + ': b']) {
    const t0 = Date.now();
    Info.parse('a fox\n' + last);
    assert.ok(Date.now() - t0 < 1000, 'took ' + (Date.now() - t0) + ' ms');
  }
  assert.deepEqual(Info.parse(FORGE).params.map(([k]) => k).length, 11, 'Forge\'s keys still read');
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

test('when several workflows list the model (ComfyUI lists all of diffusion_models for each), the one with it as its default wins', () => {
  const unets = ['anima-turbo-v1.1.safetensors', 'JANK2_v1.0_INT8_CONVROT.safetensors', 'mossImage_sft_pruned_int8.safetensors'];
  const workflows = [
    { name: 'Anima', values: { prompt: '', model: 'anima-turbo-v1.1.safetensors' } },
    { name: 'Krea', values: { prompt: '', model: 'JANK2_v1.0_INT8_CONVROT.safetensors' } },
    { name: 'MOSS', values: { prompt: '', model: 'mossImage_sft_pruned_int8.safetensors' } },
    { name: 'SDXL', values: { prompt: '', model: 'cyber.safetensors' } },
  ];
  const lists = { Anima: { model: unets }, Krea: { model: unets }, MOSS: { model: unets }, SDXL: { model: ['cyber.safetensors'] } };
  assert.equal(Info.plan({ parameters: FORGE }, { current: 'SDXL', workflows, lists }).target, 'Krea');
  // No workflow has it as its default: the first that lists it.
  const other = 'a cat\nSteps: 8, Sampler: Euler, CFG scale: 1, Seed: 1, Model: mossImage_sft_pruned_int8';
  assert.equal(Info.plan({ parameters: other }, { current: 'SDXL', workflows: workflows.map((w) => (w.name === 'MOSS' ? { ...w, values: { prompt: '', model: 'x' } } : w)), lists }).target, 'Anima');
  // A current workflow that only lists the model gives way to the one whose model it is; one with it as its default keeps it.
  assert.equal(Info.plan({ parameters: FORGE }, { current: 'Anima', workflows, lists }).target, 'Krea');
  const two = [...workflows, { name: 'Krea 2', values: { prompt: '', model: 'JANK2_v1.0_INT8_CONVROT.safetensors' } }];
  assert.equal(Info.plan({ parameters: FORGE }, { current: 'Krea 2', workflows: two, lists: { ...lists, 'Krea 2': { model: unets } } }).target, 'Krea 2');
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

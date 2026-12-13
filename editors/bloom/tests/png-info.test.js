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
  const made = Info.plan({ parameters: 'a coat\nSteps: 8, ControlNet 0: "Module: canny", Workflow: MOSS Image: edit' }, { current: '', workflows: [], elsewhere: ['MOSS Image: edit'] });
  assert.deepEqual(made.rows.filter((r) => /^(ControlNet|Workflow)/.test(r.part)).map((r) => r.becomes), ['From pictures, ControlNet, Picture 1, without the picture', 'Made in From pictures, where this workflow is']);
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

test('ControlNet\'s units are the settings of the pictures in their places, those that are ticked', () => {
  const text = 'a fox\nSteps: 8, ControlNet 0: "Module: canny, Model: union, Weight: 0.8", ControlNet 1: "Module: openpose, Model: union", ControlNet 2: "Module: None, Model: gone, Weight: 0.5", ControlNet 3: "Module: None", Version: x';
  const lists = { Illustrious: { ...LISTS.Illustrious, control: { models: ['union.safetensors'], types: ['auto'] } } };
  const { rows } = Info.plan({ parameters: text }, { current: 'Illustrious', workflows: WORKFLOWS, lists });
  const units = rows.filter((r) => /^ControlNet/.test(r.part));
  assert.deepEqual(units.map((r) => [r.becomes, r.on]), [
    ['From pictures, ControlNet, Picture 1, without the picture', true], ['Bloom has no preprocessor openpose', false],
    ['From pictures, ControlNet, Picture 3, without the picture. gone is not on this computer', true], ['From pictures has room for 3', false],
  ]);
  assert.deepEqual(Object.entries(Info.picked(rows).control).map(([i, u]) => [i, u.model, u.weight]), [['0', 'union.safetensors', '0.8'], ['2', '', '0.5']]);
  units[0].on = false;
  assert.deepEqual(Object.keys(Info.picked(rows).control), ['2']);
  assert.equal(Info.picked(rows, true).control, null, 'Prompt only');
});

test('the ticked rows of a workflow\'s own controls are put together', () => {
  const rows = [{ set: { own: { a: true } }, on: true }, { set: { own: { b: 'x' } }, on: true }, { set: { own: { c: 'y' } }, on: false }];
  assert.deepEqual(Info.picked(rows).own, { a: true, b: 'x' });
});

test('Bloom\'s own picture gives back its workflow, template, styles and LoRA rows, and its seed makes the same picture', () => {
  const job = {
    workflow: 'Illustrious', values: { prompt: 'a red fox, sharp', negative: 'blurry', steps: 20, cfg: 5, sampler: 'euler', scheduler: 'normal', width: 832, height: 1216, model: 'wai.safetensors' },
    loras: [{ name: 'x.safetensors', weight: 0.5 }], styles: ['Photo sharp'],
    template: { prompt: 'a __colour__ fox', negative: 'blurry', styles: ['Photo sharp'], loras: [{ name: 'x.safetensors', weight: 0.5, on: true }, { name: 'Eve.safetensors', weight: 1, on: true, words: ['eve', 'armour'] }] },
  };
  const texts = { parameters: Output.infotext(job, 77, '0.44'), kajiba: JSON.stringify({ ...job, seed: 77 }) };
  const got = Info.plan(texts, { current: 'Krea', workflows: WORKFLOWS, lists: LISTS });
  assert.equal(got.target, 'Illustrious');
  // A row's chosen trigger words come back with it, and the line says them.
  assert.equal(got.rows.find((r) => r.part === 'LoRAs').value, 'x 0.5, Eve 1 (eve, armour)');
  // A picture's text with a great many words gives a row at most 200 (security review 2026-12-11, S1).
  const crafted = { ...job, template: { ...job.template, loras: [{ name: 'Eve.safetensors', weight: 1, on: true, words: Array.from({ length: 50000 }, (_, i) => 'w' + i) }] } };
  const back = Info.picked(Info.plan({ parameters: texts.parameters, kajiba: JSON.stringify({ ...crafted, seed: 77 }) }, { current: 'Krea', workflows: WORKFLOWS, lists: LISTS }).rows);
  assert.equal(back.loras[0].words.length, 200);
  const becomes = Object.fromEntries(got.rows.map((r) => [r.part, r.becomes]));
  assert.deepEqual([becomes.Seed, becomes.Workflow, becomes.Template], ['Seed', 'Workflow Illustrious', 'The prompt above']);
  const picked = Info.picked(got.rows);
  assert.deepEqual([picked.values.prompt, picked.values.negative, picked.values.seed, picked.styles, picked.loras],
    ['a __colour__ fox', 'blurry', 77, ['Photo sharp'], job.template.loras]);
});

// Hires fix (etapp 3b): Forge's keys written, and read back into Hires fix's boxes.
const FITS = (w) => w.name === 'Krea';
const HR_LISTS = { Krea: { ...LISTS.Krea, sampler: [...LISTS.Krea.sampler, 'dpmpp_2m'], hires: { latent: ['bilinear', 'bislerp'], models: ['4x-UltraSharp.pth'] } } };
const HR_VALUES = { prompt: 'a fox', steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple', width: 1024, height: 768, model: 'JANK2_v1.0_INT8_CONVROT.safetensors' };

test('Hires fix is written in Forge\'s words, and PNG Info gives it back to the boxes', () => {
  const values = { ...HR_VALUES, hr_upscaler: '4x-UltraSharp.pth', hr_width: 2048, hr_height: 1536, hr_scale: 2, hr_denoise: 0.35, hr_steps: 12, hr_cfg: 2, hr_sampler: 'dpmpp_2m', hr_scheduler: 'simple', hr_prompt: 'a fox, sharp fur' };
  const text = Output.infotext({ workflow: 'Krea', values, loras: [] }, 7, '0.44');
  assert.match(text, /, Denoising strength: 0\.35, Hires prompt: "a fox, sharp fur", Hires CFG Scale: 2, Hires upscale: 2, Hires steps: 12, Hires upscaler: 4x-UltraSharp, Hires sampler: DPM\+\+ 2M, Workflow: Krea, /);
  assert.doesNotMatch(text, /Hires schedule type|Hires resize|Hires negative/, 'the same scheduler, no size given, no negative of its own');
  const got = Info.plan({ parameters: text }, { current: 'Krea', workflows: WORKFLOWS, lists: HR_LISTS, hiresFits: FITS });
  const v = Info.picked(got.rows).values;
  assert.deepEqual([v.hr_on, v.hr_upscaler, v.hr_scale, v.hr_width, v.hr_height, v.hr_denoise, v.hr_steps, v.hr_cfg, v.hr_sampler, v.hr_scheduler, v.hr_prompt, v.hr_negative],
    [true, 'model:4x-UltraSharp.pth', 2, 0, 0, 0.35, 12, 2, 'dpmpp_2m', '', 'a fox, sharp fur', '']);
  assert.equal(v.denoise, undefined, 'Denoising strength is Hires fix\'s here');

  // A size given, a latent upscaler: Hires resize and Forge's name for bilinear.
  const resized = Output.infotext({ workflow: 'Krea', values: { ...HR_VALUES, hr_upscaler: 'bilinear', hr_width: 1600, hr_height: 1200, hr_denoise: 0.6, hr_steps: 8, hr_cfg: 1, hr_sampler: 'euler', hr_scheduler: 'simple' }, loras: [] }, 7, '0.44');
  assert.match(resized, /Hires resize: 1600x1200, Hires steps: 8, Hires upscaler: Latent, /);
  const r = Info.picked(Info.plan({ parameters: resized }, { current: 'Krea', workflows: WORKFLOWS, lists: HR_LISTS, hiresFits: FITS }).rows).values;
  assert.deepEqual([r.hr_upscaler, r.hr_width, r.hr_height, r.hr_scale], ['latent:bilinear', 1600, 1200, undefined]);
});

// The Detailer (etapp 4c): ADetailer's keys, as Bloom writes them and as Forge's ADetailer does with its YOLO models.
test('ADetailer\'s keys give the Detailer its passes in one row; a picture without them turns it off', () => {
  const lists = { Krea: { ...LISTS.Krea, detect: ['sam3.1_multiplex_fp16.safetensors'] } };
  const passes = Output.detailPasses([
    { model: 'sam3.1_multiplex_fp16.safetensors', words: 'face:20', confidence: 0.3, prompt: 'freckles, smiling', denoise: 0.4, padding: 32, blur: 4, grow: 4, top: 0 },
    { model: 'sam3.1_multiplex_fp16.safetensors', words: 'hand:20', confidence: 0.5, denoise: 0.5, padding: 48, blur: 6, grow: -8, top: 2, steps: 12, sampler: 'euler_ancestral', checkpoint: 'JANK2_v1.0_INT8_CONVROT.safetensors' },
  ]);
  const text = Output.infotext({ workflow: 'Krea', values: { ...HR_VALUES }, loras: [], detail: passes }, 7, '0.44');
  const rows = Info.plan({ parameters: text }, { current: 'Krea', workflows: WORKFLOWS, lists }).rows;
  assert.equal(rows.filter((x) => /ADetailer/.test(x.part)).length, 1, 'one row, not one a key');
  const row = rows.find((x) => x.part === 'ADetailer');
  assert.equal(row.value, 'face:20, hand:20');
  assert.equal(row.becomes, 'Detailer on: face:20, hand:20');
  const d = Info.picked(rows).detailer;
  assert.deepEqual(d.passes, [
    { on: true, model: 'sam3.1_multiplex_fp16.safetensors', words: 'face:20', prompt: 'freckles, smiling', confidence: '0.3', grow: '4', blur: '4', denoise: '0.4', padding: '32' },
    { on: true, model: 'sam3.1_multiplex_fp16.safetensors', words: 'hand:20', confidence: '0.5', grow: '-8', blur: '6', denoise: '0.5', padding: '48', top: '2', steps: '12', sampler: 'euler_ancestral', checkpoint: 'JANK2_v1.0_INT8_CONVROT.safetensors' },
  ]);
  assert.equal(d.on, true);
  // Forge's ADetailer with its YOLO models: SAM 3 finds the same with the model's word.
  const forge = 'a fox\nSteps: 20, Seed: 1, Size: 1024x1024, ADetailer model: face_yolov8n.pt, ADetailer confidence: 0.3, ADetailer dilate erode: 4, ADetailer mask blur: 4, ADetailer denoising strength: 0.4, ADetailer inpaint only masked: True, ADetailer inpaint padding: 32, ADetailer model 2nd: hand_yolov8n.pt, ADetailer denoising strength 2nd: 0.5, ADetailer version: 25.3.0, Version: f2';
  const fr = Info.plan({ parameters: forge }, { current: 'Krea', workflows: WORKFLOWS, lists }).rows;
  const f = fr.find((x) => x.part === 'ADetailer');
  assert.equal(f.becomes, 'Detailer on: face (face_yolov8n.pt found by sam3.1_multiplex_fp16), hand (hand_yolov8n.pt found by sam3.1_multiplex_fp16)');
  assert.deepEqual(Info.picked(fr).detailer.passes.map((p) => [p.model, p.words, p.denoise]), [['sam3.1_multiplex_fp16.safetensors', 'face', '0.4'], ['sam3.1_multiplex_fp16.safetensors', 'hand', '0.5']]);
  assert.ok(!fr.some((x) => x.becomes === 'Not in Bloom' && /ADetailer/.test(x.part)));
  // Without the keys it is turned off; Prompt only leaves it.
  const plain = Info.plan({ parameters: FORGE }, { current: 'Krea', workflows: WORKFLOWS, lists });
  assert.deepEqual(plain.rows.find((x) => x.part === 'ADetailer').set, { detailer: { on: false } });
  assert.equal(Info.picked(plain.rows, true).detailer, null);
});

test('a picture with a lot of odd text is read at once, not in seconds', () => {
  for (const text of ['a fox\nSteps: 8, Seed: 1,' + ' '.repeat(200000) + 'x', '<lora:'.repeat(50000) + '\nSteps: 8, Seed: 1, Size: 64x64']) {
    const t0 = process.hrtime.bigint();
    Info.plan({ parameters: text }, { current: 'Krea', workflows: WORKFLOWS, lists: LISTS });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 1000, ms + ' ms');
  }
});

test('a picture without Hires fix turns it off; a model not on this computer, or a workflow it cannot go in, is said', () => {
  const plain = Info.plan({ parameters: FORGE }, { current: 'Krea', workflows: WORKFLOWS, lists: HR_LISTS, hiresFits: FITS });
  assert.deepEqual(plain.rows.find((x) => x.part === 'Hires fix').set, { hr_on: false });
  const forge = 'a fox\nSteps: 8, Seed: 1, Size: 1024x1024, Denoising strength: 0.4, Hires upscale: 1.5, Hires upscaler: 4x_foolhardy_Remacri, Version: f2';
  const rows = Info.plan({ parameters: forge }, { current: 'Krea', workflows: WORKFLOWS, lists: HR_LISTS, hiresFits: FITS }).rows;
  const by = Object.fromEntries(rows.map((x) => [x.part, x]));
  assert.equal(by['Hires upscaler'].becomes, 'Not on this computer');
  assert.deepEqual(by['Denoising strength'].set, { hr_denoise: 0.4 });
  const elsewhere = Info.plan({ parameters: forge }, { current: 'Illustrious', workflows: WORKFLOWS, lists: HR_LISTS, hiresFits: FITS }).rows;
  assert.ok(elsewhere.filter((x) => x.part.startsWith('Hires')).every((x) => x.becomes === 'Not in this workflow' && !x.set));
});

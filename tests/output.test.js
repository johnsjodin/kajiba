'use strict';
// Bloom's saved pictures (main/output.js) and the text in them (main/png.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Png = require('../main/png.js');
const Output = require('../main/output.js');

// A 1 x 1 PNG with one tEXt chunk as ComfyUI writes its own ("prompt").
const tinyPng = () => require('./helpers/tiny-png.js').tinyPng({ prompt: '{"3":{}}' });

const JOB = {
  workflow: 'Krea 2 Turbo: text to image',
  values: { prompt: 'a red fox, “quiet” evening', negative: 'blurry, text', steps: 8, sampler: 'euler', scheduler: 'simple', cfg: 1, width: 1024, height: 768, model: 'JANK2_v1.0_INT8_CONVROT.safetensors', vae: 'qwen_image_vae.safetensors' },
  loras: [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }, { name: 'sub\\Off.safetensors', weight: 0 }, { name: 'WarmLightSlider-KREA2_v1.safetensors', weight: -0.4 }],
};

test('the CRC is PNG\'s (the one of "IEND" with no data)', () => {
  assert.equal(Png.crc32(Buffer.from('IEND', 'latin1')), 0xae426082);
});

test('the infotext is Forge\'s: prompt with the LoRA tags, the negative, then the settings in Forge\'s words', () => {
  const text = Output.infotext(JOB, 1849203311, '0.44.0');
  const [prompt, negative, settings] = text.split('\n');
  assert.equal(prompt, 'a red fox, “quiet” evening <lora:Detailer-KREA2:0.6> <lora:WarmLightSlider-KREA2_v1:-0.4>');
  assert.equal(negative, 'Negative prompt: blurry, text');
  assert.equal(settings, 'Steps: 8, Sampler: Euler, Schedule type: Simple, CFG scale: 1, Seed: 1849203311, Size: 1024x768, Model: JANK2_v1.0_INT8_CONVROT, VAE: qwen_image_vae, Workflow: "Krea 2 Turbo: text to image", Version: Kajiba Bloom with ComfyUI 0.44.0');
  assert.equal(Output.infotext({ values: { prompt: 'x' } }, 5).split('\n').length, 2, 'no negative, no line for it');
  const made = Output.infotext({ values: { prompt: 'a red fox', negative: 'n' }, template: { prompt: 'a __colour__ fox', negative: 'n' } }, 5);
  assert.match(made, /, Template: a __colour__ fox, Version: /, 'made from a template: it is written, as Dynamic Prompts does');
  assert.doesNotMatch(made, /Negative Template/, 'the negative was not changed');
  assert.match(Output.infotext({ values: { prompt: 'x' }, template: { prompt: 'x, {a|b}' } }, 5), /Template: "x, \{a\|b\}"/);
});

test('the Detailer\'s passes are in ADetailer\'s keys, the second and on with ADetailer\'s ordinals, and only their own fields kept', () => {
  const passes = Output.detailPasses([
    { model: 'sam3.1_multiplex_fp16.safetensors', words: 'face:4', confidence: 0.3, prompt: 'smiling, freckles', denoise: 0.4, padding: 32, blur: 4, grow: 4, top: 0, evil: 'x' },
    { model: 'sam3.1_multiplex_fp16.safetensors', words: 'hand:4', confidence: 0.5, prompt: '', denoise: 0.5, padding: 32, blur: 4, grow: 8, top: 2, steps: 12, cfg: 'no', sampler: 'euler' },
    null,
  ]);
  assert.deepEqual(passes.map((p) => Object.keys(p).sort()), [
    ['blur', 'confidence', 'denoise', 'grow', 'model', 'padding', 'prompt', 'top', 'words'],
    ['blur', 'confidence', 'denoise', 'grow', 'model', 'padding', 'sampler', 'steps', 'top', 'words'],
  ]);
  const settings = Output.infotext({ ...JOB, detail: passes }, 5, '0.44.0').split('\n')[2];
  assert.match(settings, /, Model: JANK2_v1\.0_INT8_CONVROT, ADetailer model: sam3\.1_multiplex_fp16, ADetailer model classes: "face:4", ADetailer prompt: "smiling, freckles", ADetailer confidence: 0\.3, ADetailer dilate erode: 4, ADetailer mask blur: 4, ADetailer denoising strength: 0\.4, ADetailer inpaint only masked: True, ADetailer inpaint padding: 32, ADetailer model 2nd: sam3\.1_multiplex_fp16, /);
  assert.match(settings, /ADetailer model classes 2nd: "hand:4", ADetailer confidence 2nd: 0\.5, ADetailer method to decide top k masks 2nd: Area, ADetailer mask only top k 2nd: 2, ADetailer dilate erode 2nd: 8, /);
  assert.match(settings, /ADetailer use separate steps 2nd: True, ADetailer steps 2nd: 12, ADetailer use separate sampler 2nd: True, ADetailer sampler 2nd: Euler, VAE: /);
  assert.doesNotMatch(settings, /ADetailer prompt 2nd|CFG scale 2nd/, 'an empty prompt and a CFG that is not a number are left out');
});

test('ControlNet is a unit for each picture in Forge\'s ControlNet keys, Canny\'s thresholds on Forge\'s 0 to 255', () => {
  const control = { place: 0, model: 'controlnet/union-promax.safetensors', type: 'auto', module: 'canny', strength: 0.8, start: 0, end: 0.6, low: 0.4, high: 0.8 };
  const settings = Output.infotext({ ...JOB, control: [control] }, 5, '0.44.0').split('\n')[2];
  assert.match(settings, /ControlNet 0: "Module: canny, Model: union-promax, Weight: 0\.8, Threshold A: 102, Threshold B: 204, Guidance Start: 0, Guidance End: 0\.6"/);
  const none = Output.infotext({ ...JOB, control: [{ ...control, module: 'none', type: 'depth' }] }, 5).split('\n')[2];
  assert.match(none, /ControlNet 0: "Module: None, Model: union-promax, Weight: 0\.8, Guidance Start: 0, Guidance End: 0\.6, Union type: depth"/);
  const depth = Output.infotext({ ...JOB, control: [control, { ...control, place: 2, module: 'depth', type: 'depth' }] }, 5).split('\n')[2];
  assert.match(depth, /ControlNet 0: "Module: canny, .*ControlNet 2: "Module: depth_anything_3, Model: union-promax, Weight: 0\.8, Guidance Start: 0, Guidance End: 0\.6, Union type: depth"/);
  assert.doesNotMatch(Output.infotext(JOB, 5), /ControlNet/);
});

test('names go on from the largest number in the day\'s folder, as in Forge', () => {
  assert.equal(Output.nextNumber([]), 0);
  assert.equal(Output.nextNumber(['00034-1.png', '00007-2.png', 'notes.txt', '12-x.png']), 35);
  assert.equal(Output.fileName(35, 3495800397), '00035-3495800397.png');
  assert.equal(Output.dayFolder('R', new Date(2026, 11, 9, 0, 30)), path.join('R', '2026-12-09'));
});

test('a saved picture lands in the day\'s folder with the next number, its infotext and its job, and never over another file', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-output-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const when = new Date(2026, 11, 9, 14, 0);
  const day = Output.dayFolder(root, when);
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, '00041-7.png'), 'x');
  const file = Output.save(root, tinyPng(), JOB, 1849203311, '0.44.0', when);
  assert.equal(file, path.join(day, '00042-1849203311.png'));
  const texts = Png.texts(fs.readFileSync(file));
  assert.equal(texts.parameters, Output.infotext(JOB, 1849203311, '0.44.0'));
  assert.deepEqual(JSON.parse(texts.kajiba), { ...JOB, seed: 1849203311 });
  assert.equal(texts.prompt, '{"3":{}}', 'ComfyUI\'s own text stays');
  assert.equal(Output.save(root, tinyPng(), JOB, 1849203311, '0.44.0', when), path.join(day, '00043-1849203311.png'));
  assert.equal(fs.readFileSync(path.join(day, '00041-7.png'), 'utf8'), 'x');
});

test('a picture saved from Edit takes the next number among Create\'s, as it is, and only a PNG is taken', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-output-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const when = new Date(2026, 11, 14, 22, 0);
  const day = Output.dayFolder(root, when);
  const first = Output.save(root, tinyPng(), JOB, 5, '0.44.0', when);
  const file = Output.saveEdited(root, new Uint8Array(tinyPng()), when);
  assert.deepEqual([first, file], [path.join(day, '00000-5.png'), path.join(day, '00001-edit.png')]);
  assert.ok(fs.readFileSync(file).equals(tinyPng()));
  assert.equal(Output.saveEdited(root, tinyPng(), when), path.join(day, '00002-edit.png'), 'never over a file');
  assert.equal(path.basename(Output.save(root, tinyPng(), JOB, 5, '0.44.0', when)), '00003-5.png', 'and Create goes on after it');
  for (const bad of [Buffer.from('<html>'), null, 'x']) assert.throws(() => Output.saveEdited(root, bad, when), /Not a PNG/);
  assert.equal(fs.readdirSync(day).length, 4);
});

test('writing a text twice leaves one, and a file that is not a PNG is refused', () => {
  const once = Png.withText(tinyPng(), { parameters: 'a' });
  const twice = Png.withText(once, { parameters: 'b' });
  assert.equal(Png.chunks(twice).filter((c) => c.type === 'iTXt').length, 1);
  assert.equal(Png.texts(twice).parameters, 'b');
  assert.throws(() => Png.withText(Buffer.from('GIF89a'), { parameters: 'a' }), /Not a PNG/);
  assert.throws(() => Png.chunks(tinyPng().subarray(0, 40)), /cut short/);
});

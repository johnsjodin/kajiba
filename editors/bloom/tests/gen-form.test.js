'use strict';
// The rules of Bloom's Generate form (src/gen-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Form = require('../src/gen-form.js');

const KREA = {
  name: 'Krea 2 Turbo: text to image', family: 'Krea 2', kind: 'generate', loras: true,
  values: { prompt: '', negative: '', seed: 0, steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple', width: 1024, height: 1024, batch: 1, model: 'JANK2.safetensors', text_encoders: ['qwen3vl_4b_fp8_scaled.safetensors'], vae: 'qwen_image_vae.safetensors' },
};
const form = (more = {}) => ({
  values: { prompt: 'a fox', negative: 'blurry', width: '1024', height: '768', steps: '8', cfg: '1', seed: '-1', batch: '2', sampler: 'euler', scheduler: 'simple', model: 'JANK2.safetensors', vae: 'qwen_image_vae.safetensors', text_encoders: ['qwen3vl_4b_fp8_scaled.safetensors'], ...(more.values || {}) },
  loras: more.loras || [{ name: 'Detailer.safetensors', on: true, weight: '0.6' }, { name: 'Off.safetensors', on: false, weight: '1' }, { name: '', on: true, weight: '1' }],
  count: more.count === undefined ? '3' : more.count,
});

// John 2026-12-10: Krea 2's workflow lists Krea 2's models.
test('the Model box lists the workflow\'s family\'s models, then those of no known family; another family\'s only when chosen', () => {
  const names = ['krea.safetensors', 'wai.safetensors', 'klein-9b.gguf', 'jank.safetensors'];
  const families = { 'krea.safetensors': 'krea2', 'wai.safetensors': 'illustrious', 'klein-9b.gguf': null, 'jank.safetensors': 'krea2' };
  assert.deepEqual(Form.modelGroups(names, families, 'krea2', 'krea.safetensors'),
    [{ label: null, names: ['krea.safetensors', 'jank.safetensors'] }, { label: 'Family not known', names: ['klein-9b.gguf'] }]);
  assert.deepEqual(Form.modelGroups(names, families, 'krea2', 'wai.safetensors').at(-1), { label: 'Other family', names: ['wai.safetensors'] }, 'the chosen one stays');
  assert.deepEqual(Form.modelGroups(names, families, 'klein', 'klein-9b.gguf'), [{ label: null, names: ['klein-9b.gguf'] }], 'klein keeps its model with no info');
  assert.deepEqual(Form.modelGroups(names, families, null, ''), [{ label: null, names }], 'a workflow of no family lists all');
  assert.deepEqual(Form.modelGroups(['wai.safetensors'], families, 'krea2', ''), [{ label: null, names: ['wai.safetensors'] }], 'nothing of its own: all');
  assert.deepEqual(Form.modelGroups(names, undefined, 'krea2', ''), [{ label: null, names }], 'no families known yet: all, as before');
});

test('the LoRA list shows the family\'s and the unknown ones, all with Show all, others last; a search finds words too', () => {
  const e = (stem, fits, activation = '') => ({ stem, fits, activation, title: '' });
  const entries = [e('b-krea', true), e('A-krea', true, 'warmlight'), e('xl-one', false, 'warmlight'), e('unknown', true)];
  const names = (list) => list.map((x) => x.entry.stem + (x.other ? '*' : ''));
  assert.deepEqual(names(Form.loraShown(entries, '', false)), ['A-krea', 'b-krea', 'unknown']);
  assert.deepEqual(names(Form.loraShown(entries, '', true)), ['A-krea', 'b-krea', 'unknown', 'xl-one*']);
  assert.deepEqual(names(Form.loraShown(entries, 'WARM', true)), ['A-krea', 'xl-one*']);
});

test('styles come in groups by a first word they share, Other last; a search finds the text', () => {
  const s = (name, prompt = '') => ({ name, prompt, negative: '' });
  const list = [s('Photo cinematic', 'film'), s('IL quality'), s('Lonely'), s('Photo soft'), s('IL negative'), s('Odd one')];
  assert.deepEqual(Form.styleGroups(list).map((g) => [g.group, g.styles.map((x) => x.name)]),
    [['Photo', ['Photo cinematic', 'Photo soft']], ['IL', ['IL quality', 'IL negative']], ['Other', ['Lonely', 'Odd one']]]);
  assert.deepEqual(Form.styleGroups(list, 'FILM').map((g) => g.group), ['Photo']);
});

test('the boxes become a job for the queue: numbers as numbers, only the LoRAs that are on and chosen', () => {
  const { request, error } = Form.request({ ...form(), styles: ['IL quality'] }, KREA);
  assert.equal(error, undefined);
  assert.deepEqual(request, {
    workflow: 'Krea 2 Turbo: text to image', count: 3, loras: [{ name: 'Detailer.safetensors', weight: 0.6 }], styles: ['IL quality'],
    values: { prompt: 'a fox', negative: 'blurry', width: 1024, height: 768, steps: 8, cfg: 1, seed: -1, batch: 2, sampler: 'euler', scheduler: 'simple', model: 'JANK2.safetensors', vae: 'qwen_image_vae.safetensors', text_encoders: ['qwen3vl_4b_fp8_scaled.safetensors'] },
  });
  const noNegative = { ...KREA, values: { ...KREA.values } };
  delete noNegative.values.negative;
  assert.equal('negative' in Form.request(form(), noNegative).request.values, false, 'a key the workflow has not got is not sent');
});

test('a box out of bounds, or a LoRA twice, says what is wrong and which box, and sends nothing', () => {
  assert.deepEqual(Form.request(form({ values: { steps: '0' } }), KREA), { error: 'Steps must be from 1 to 1000', field: 'steps' });
  assert.deepEqual(Form.request(form({ values: { width: '1024.5' } }), KREA), { error: 'Width must be a whole number', field: 'width' });
  assert.deepEqual(Form.request(form({ values: { cfg: 'x' } }), KREA), { error: 'CFG must be a number', field: 'cfg' });
  assert.deepEqual(Form.request(form({ count: '0' }), KREA), { error: 'Count must be from 1 to 100', field: 'count' });
  // The weight's bounds are ComfyUI's LoRA loader's, not the slider's (L9; John: "Det finns ingen anledning att förbjuda 12").
  assert.deepEqual(Form.request(form({ loras: [{ name: 'a/Det.safetensors', on: true, weight: '101' }] }), KREA), { error: 'A LoRA weight must be from -100 to 100 (Det)', field: 'lora', lora: 'a/Det.safetensors' });
  assert.deepEqual(Form.request(form({ loras: [{ name: 'a/Det.safetensors', on: true, weight: '12' }] }), KREA).request.loras, [{ name: 'a/Det.safetensors', weight: 12 }]);
  assert.deepEqual(Form.request(form({ loras: [{ name: 'a/Det.safetensors', on: true, weight: '-100' }] }), KREA).request.loras, [{ name: 'a/Det.safetensors', weight: -100 }]);
  assert.deepEqual(Form.request(form({ loras: [{ name: 'D.safetensors', on: true, weight: '1' }, { name: 'D.safetensors', on: true, weight: '2' }] }), KREA), { error: 'D is in the LoRA rows twice', field: 'lora', lora: 'D.safetensors' });
  // The trigger words a row was given in the gallery go with it, as text, each once; none: the row sends none (all are added).
  const sent = (words) => Form.request(form({ loras: [{ name: 'Eve.safetensors', on: true, weight: '1', words }] }), KREA).request.loras[0];
  assert.deepEqual(sent(['eve', ' armour ', 'eve', '', 7]), { name: 'Eve.safetensors', weight: 1, words: ['eve', 'armour', '7'] });
  assert.deepEqual(sent([]), { name: 'Eve.safetensors', weight: 1 });
  assert.deepEqual(sent(undefined), { name: 'Eve.safetensors', weight: 1 });
  assert.equal(sent(Array.from({ length: 300 }, (_, i) => 'w' + i)).words.length, 200, 'a few hundred at most');
  assert.equal(sent(['x'.repeat(500)]).words[0].length, 200);
});

test('a shape keeps about as many pixels, each side a multiple of 64', () => {
  assert.deepEqual(Form.sizeFor('1:1', 1024, 1024), { width: 1024, height: 1024 });
  assert.deepEqual(Form.sizeFor('16:9', 1024, 1024), { width: 1344, height: 768 });
  assert.deepEqual(Form.sizeFor('3:4', 1024, 1024), { width: 896, height: 1152 });
  assert.deepEqual(Form.sizeFor('9:16', 64, 64), { width: 64, height: 64 }, 'never below the smallest side');
  assert.equal(Form.ratioOf(1344, 768), '16:9');
  assert.equal(Form.ratioOf(1000, 1000), null);
});

// uicheck 2026-12-09, L17 (John: "Ja, senaste giltiga"): a half-typed box counted as 1024, so a Size button gave other sizes for "10" and "".
test('a Size button reckons with the box, or the last number it held, or the workflow\'s', () => {
  assert.equal(Form.sideOf('width', '832', 1024, 1024), 832);
  assert.equal(Form.sideOf('width', '10', 832, 1024), 832);
  assert.equal(Form.sideOf('width', '', 832, 1024), 832);
  assert.equal(Form.sideOf('width', '83.5', 832, 1024), 832, 'not whole');
  assert.equal(Form.sideOf('width', '10', null, 1216), 1216, 'nothing held yet: the workflow\'s own');
  assert.equal(Form.sideOf('height', 'x', null, null), 1024, 'nothing at all: 1024');
});

test('the files are one row per loader place, the text encoders numbered when there are more', () => {
  assert.deepEqual(Form.fileRows(KREA).map((r) => r.label), ['Model', 'Text encoder', 'VAE']);
  const two = { values: { model: 'm', text_encoders: ['a', 'b'] } };
  assert.deepEqual(Form.fileRows(two).map((r) => [r.label, r.slot]), [['Model', undefined], ['Text encoder 1', 0], ['Text encoder 2', 1]]);
  // An SDXL or Illustrious checkpoint (L12; design, varv 7): its text encoders are a row that is not picked, its VAE may be.
  const xl = Form.fileRows({ values: { model: 'w.safetensors', vae: '' }, builtin: ['text_encoders', 'vae'] });
  assert.deepEqual(xl.map((r) => [r.label, !!r.fixed, !!r.builtin]), [['Model', false, false], ['Text encoders', true, false], ['VAE', false, true]]);
  assert.equal(Form.IN_CHECKPOINT, 'In the checkpoint');
  // A missing file: a VAE that is the checkpoint's is never missing.
  assert.equal(Form.gone(['a'], 'b', false), true);
  assert.equal(Form.gone(['a'], '', true), false);
  assert.equal(Form.gone(['a'], '', false), true);
  assert.equal(Form.gone(null, 'b', false), false, 'no list yet: not known');
});

test('the timer and the time left: from the steps heard in this run, none before two, and anew when a run or a pass starts', () => {
  assert.equal(Form.clock(0), '0:00');
  assert.equal(Form.clock(7999), '0:07');
  assert.equal(Form.clock(75000), '1:15');
  const step = (value, at, run = 1, max = 8) => ({ type: 'progress', value, max, run, runs: 2 });
  let seen = Form.heardStep(null, step(1), 1000);
  assert.equal(Form.timeLeft(seen, 1000), null, 'one step says nothing about the pace');
  seen = Form.heardStep(seen, step(3), 3000); // a second a step, 5 left
  assert.equal(Form.timeLeft(seen, 3000), 5000);
  assert.equal(Form.timeLeft(seen, 4500), 3500, 'it counts down between steps');
  assert.equal(Form.timeLeft(seen, 12000), 0, 'never below nothing');
  assert.equal(Form.timeLine(7000, 5000), '0:07, about 0:05 left');
  assert.equal(Form.timeLine(7000, 4200), '0:07, about 0:05 left', 'rounded up: it never says 0:00 left while it runs');
  assert.equal(Form.timeLine(7000, null), '0:07');
  seen = Form.heardStep(seen, step(1, 9000, 2), 9000);
  assert.equal(Form.timeLeft(seen, 9000), null, 'the next run starts anew');
  seen = Form.heardStep(seen, step(2, 10000, 2), 10000);
  seen = Form.heardStep(seen, step(1, 11000, 2, 4), 11000);
  assert.equal(Form.timeLeft(seen, 11000), null, 'a second sampler in the same run starts anew');
});

test('the progress line, the header line, names and groups', () => {
  assert.equal(Form.progress({ type: 'queued', position: 1 }), 'Starting');
  assert.equal(Form.progress({ type: 'queued', position: 3 }), 'Waiting, 2 before it');
  assert.equal(Form.progress({ type: 'progress', value: 5, max: 8, run: 2, runs: 3 }), 'Step 5 of 8, run 2 of 3');
  assert.equal(Form.progress({ type: 'progress', value: 5, max: 8, run: 1, runs: 1 }), 'Step 5 of 8');
  // The row under the picture: the latest, and the one on the stage when it is older (UX review 2026-12-12, L10).
  assert.deepEqual(Form.resultsShown([1, 2, 3, 4], 4, 3), [2, 3, 4]);
  assert.deepEqual(Form.resultsShown([1, 2, 3, 4], 1, 3), [1, 3, 4]);
  assert.deepEqual([Form.resultsShown([1, 2], null, 3), Form.resultsShown([1, 2], 9, 2), Form.resultsShown([], null, 0)], [[1, 2], [1, 2], []]);
  assert.equal(Form.resultLine({ file: 'C:\\p\\output\\2026-12-09\\00036-18.png', width: 1024, height: 768, seed: 18 }), '00036-18.png, 1024 × 768, seed 18');
  assert.equal(Form.stem('sub\\JANK2_v1.0_INT8.safetensors'), 'JANK2_v1.0_INT8');
  assert.equal(Form.modelLine('4x-UltraSharp.pth'), 'Model: 4x-UltraSharp (File > Settings)');
  assert.equal(Form.modelLine(''), 'No model yet (File > Settings)');
  // A file that is not there is marked first, so a narrow list cut at the end still shows it (uicheck 2026-12-09, L4; John: "Ja, märket först").
  assert.equal(Form.fileName('sub\\JANK2_v1.0_INT8.safetensors', false), 'JANK2_v1.0_INT8');
  assert.equal(Form.fileName('sub\\JANK2_v1.0_INT8.safetensors', true), 'Missing: JANK2_v1.0_INT8');
  // Why Generate waits, first reason first: the same words on the button and on the empty stage (L5; John: "Ja, båda").
  assert.equal(Form.blocked({ workflow: false, missing: 1, engine: 'failed' }), 'There is no workflow to run');
  assert.equal(Form.blocked({ workflow: true, missing: 2, engine: 'off' }), 'Something the workflow needs is not on this computer: see the line under the files');
  assert.equal(Form.blocked({ workflow: true, missing: 0, engine: 'off' }), 'ComfyUI does not run in this app');
  assert.equal(Form.blocked({ workflow: true, missing: 0, engine: 'missing' }), 'ComfyUI does not run: see the header');
  assert.equal(Form.blocked({ workflow: true, missing: 0, engine: 'failed' }), 'ComfyUI does not run: see the header');
  assert.equal(Form.blocked({ workflow: true, missing: 0, engine: 'starting' }), null, 'Generate waits for it by itself');
  assert.equal(Form.blocked({ workflow: true, missing: 0, engine: 'ready' }), null);
  assert.equal(Form.hint('ComfyUI does not run: see the header'), 'Generate waits. ComfyUI does not run: see the header.');
  assert.equal(Form.hint(null), 'Write a prompt and press Generate (Ctrl+Enter). The pictures come here, and are saved in the output folder');
  assert.equal(Form.negativeUsed('1'), false);
  assert.equal(Form.negativeUsed(4.5), true);
  assert.deepEqual(Form.groups([{ name: 'a', family: 'k', label: 'K' }, { name: 'b', family: 'S' }, { name: 'c', family: 'k', label: 'K' }]).map((g) => [g.label, g.workflows.map((w) => w.name)]), [['K', ['a', 'c']], ['S', ['b']]]);
});

test('a renamed style keeps its place among the chosen; a deleted one goes, and a name is never there twice', () => {
  assert.deepEqual(Form.stylesRenamed(['A', 'Cold', 'B'], 'Cold', 'Icy'), ['A', 'Icy', 'B']);
  assert.deepEqual(Form.stylesRenamed(['A', 'Cold'], 'Cold', null), ['A']);
  assert.deepEqual(Form.stylesRenamed(['Icy', 'Cold'], 'Cold', 'Icy'), ['Icy']);
  assert.deepEqual(Form.stylesRenamed(undefined, 'x', 'y'), []);
});

test('Load workflow names each node that does more than ComfyUI\'s own: its title, type and why', () => {
  assert.equal(Form.foreignLine({ type: 'Text Save', title: 'Save the prompt', pack: 'was-node-suite-comfyui', output: true, missing: false }),
    'Save the prompt (Text Save), from the node pack was-node-suite-comfyui, writes or sends something of its own');
  assert.equal(Form.foreignLine({ type: 'UnetLoaderGGUF', title: 'UnetLoaderGGUF', pack: 'ComfyUI-GGUF', output: false, missing: false }),
    'UnetLoaderGGUF, from the node pack ComfyUI-GGUF');
  assert.equal(Form.foreignLine({ type: 'SaveLatent', title: 'SaveLatent', pack: '', output: true, missing: false }), 'SaveLatent, writes or sends something of its own');
  assert.equal(Form.foreignLine({ type: 'RunPython', title: 'RunPython', pack: '', output: false, missing: true }),
    'RunPython, not in ComfyUI yet: a node pack\'s once it is installed');
  assert.equal(Form.foreignLine({ type: 'OpenAIDalle3', title: 'OpenAI DALL·E 3', pack: '', output: false, online: true, missing: false }),
    'OpenAI DALL·E 3 (OpenAIDalle3), calls a service online');
});

test('Load workflow shows a row per control the workflow has fields for, in Bloom\'s order, the guess chosen', () => {
  const field = (title, input, value) => ({ title, input, value });
  const rows = Form.loadRows({
    seed: { list: [field('KSampler', 'seed', '5')], guess: 0 },
    prompt: { list: [field('User Prompt', 'value', '"a fox"'), field('System Prompt', 'value', '"You are"')], guess: 0 },
    negative: { list: [], guess: -1 },
    text_encoders: { list: [field('Load CLIP', 'clip_name', '"c"')], guess: [0] },
  });
  assert.deepEqual(rows.map((r) => [r.label, r.chosen, r.many]), [['Prompt', 0, false], ['Text encoders', [0], true], ['Seed', 0, false]]);
  assert.equal(rows[0].options[1].text, 'System Prompt: value = "You are"');
});

// Hires fix (etapp 3b).
const HIRES_KREA = { ...KREA, family: 'krea2', refine: null };
const hiresForm = (more = {}) => form({ values: { ...Form.hiresDefaults('krea2'), hr_on: true, ...more } });

test('Hires fix starts as Forge\'s: Latent, Upscale by 2, Denoise 0.6, and the family\'s steps and CFG', () => {
  assert.deepEqual(Form.hiresDefaults('sdxl'), { ...Form.HIRES, hr_steps: 24, hr_cfg: 4.5 });
  assert.deepEqual([Form.HIRES.hr_on, Form.HIRES.hr_upscaler, Form.HIRES.hr_scale, Form.HIRES.hr_denoise], [false, 'latent:bilinear', 2, 0.6]);
  assert.deepEqual([Form.hiresDefaults('qwen21').hr_steps, Form.hiresDefaults('qwen21').hr_cfg], [32, 2.5]);
  const turbo = Form.hiresDefaults('qwen21', { cfg: 1, sampler: 'euler' });
  assert.deepEqual([turbo.hr_steps, turbo.hr_cfg, Form.hiresDefaults('qwen21', { steps: 25, cfg: 1 }).hr_cfg], [0, 1, 2.5], 'a schedule of its own: its own CFG');
  assert.deepEqual([Form.hiresDefaults('nobody').hr_steps, Form.hiresDefaults('nobody').hr_cfg], [0, ''], 'another family: the first pass\'s');
  // MOSS breaks with a bilinear latent (measured 2026-12-10): nearest-exact, as John chose.
  assert.deepEqual([Form.hiresDefaults('moss').hr_upscaler, Form.hiresDefaults('moss').hr_steps], ['latent:nearest-exact', 50]);
  assert.equal(Form.hiresDefaults('klein').hr_upscaler, 'latent:bilinear');
});

test('Hires fix\'s size is Forge\'s: times Upscale by, or Width to and Height to, one alone keeping the shape, rounded to 16', () => {
  assert.deepEqual(Form.hiresSize(1024, 768, 2, 0, 0), { width: 2048, height: 1536 });
  assert.deepEqual(Form.hiresSize(832, 1216, 1.5, 0, 0), { width: 1248, height: 1824 });
  assert.deepEqual(Form.hiresSize(1024, 768, 1.33, 0, 0), { width: 1360, height: 1024 }, '1361.92 and 1021.44 to the nearest 16');
  assert.deepEqual(Form.hiresSize(1024, 768, 2, 1600, 0), { width: 1600, height: 1200 });
  assert.deepEqual(Form.hiresSize(1024, 768, 2, 0, 1000), { width: 1328, height: 1008 }, '1333.33 and 1000 to the nearest 16');
  assert.deepEqual(Form.hiresSize(1024, 768, 2, 1920, 1080), { width: 1920, height: 1088 });
  assert.deepEqual(Form.hiresSize(4096, 4096, 4, 0, 0), { width: 8192, height: 8192 }, 'no larger than 8192');
});

test('with Hires fix ticked the job has its second pass; Steps 0, CFG empty and Same are the first pass\'s; off, or for Refine, nothing', () => {
  const { request } = Form.request(hiresForm({ hr_steps: '0', hr_cfg: '' }), HIRES_KREA);
  assert.deepEqual(request.hires, { upscaler: 'latent', prompt: false, negative: false });
  const v = request.values;
  assert.deepEqual([v.hr_upscaler, v.hr_width, v.hr_height, v.hr_scale, v.hr_denoise, v.hr_steps, v.hr_cfg, v.hr_sampler, v.hr_scheduler],
    ['bilinear', 2048, 1536, 2, 0.6, 8, 1, 'euler', 'simple']);
  assert.equal(v.hr_prompt, undefined);

  const own = Form.request(hiresForm({ hr_upscaler: 'model:4x-UltraSharp.pth', hr_width: '1600', hr_steps: '12', hr_cfg: '2', hr_sampler: 'dpmpp_2m', hr_scheduler: 'karras', hr_prompt: 'sharp fur', hr_negative: ' ' }), HIRES_KREA).request;
  assert.deepEqual(own.hires, { upscaler: 'model', prompt: true, negative: false }, 'a negative of spaces is none');
  assert.deepEqual([own.values.hr_upscaler, own.values.hr_width, own.values.hr_height, own.values.hr_scale, own.values.hr_steps, own.values.hr_cfg, own.values.hr_sampler, own.values.hr_scheduler, own.values.hr_prompt],
    ['4x-UltraSharp.pth', 1600, 1200, undefined, 12, 2, 'dpmpp_2m', 'karras', 'sharp fur'], 'a size given: Forge writes Hires resize, not Hires upscale');

  const off = Form.request(form({ values: { ...Form.hiresDefaults('krea2'), hr_on: false } }), HIRES_KREA).request;
  assert.equal(off.hires, undefined);
  assert.ok(!Object.keys(off.values).some((k) => k.startsWith('hr_')));
  const refine = Form.request(hiresForm({ hr_scale: 'x' }), HIRES_KREA, { hires: false });
  assert.equal(refine.error, undefined, 'Refine reads no Hires box');
  assert.equal(refine.request.hires, undefined);
  // A workflow Bloom cannot put a second pass after (two samplers): no Hires fix, as Refine.
  assert.equal(Form.request(hiresForm(), { ...HIRES_KREA, refine: 'It has two samplers' }).request.hires, undefined);
});

test('a Hires box out of bounds says which, and sends nothing', () => {
  for (const [key, text, said] of [['hr_scale', '5', /Upscale by must be from 1 to 4/], ['hr_denoise', '1.2', /Hires denoise/], ['hr_steps', '2.5', /Hires steps must be a whole number/],
    ['hr_width', '-16', /Hires width/], ['hr_cfg', 'a', /Hires CFG must be a number/], ['hr_upscaler', '', /Choose an upscaler/]]) {
    const got = Form.request(hiresForm({ [key]: text }), HIRES_KREA);
    assert.equal(got.field, key);
    assert.match(got.error, said);
  }
});

// The section with the prompt over the foot of the picture (John, 2026-12-14; src/prompt-line.js).
test('promptHeight: the height wanted, never so tall that the picture has less than its least, never lower than the section needs', () => {
  const { least, picture, high } = Form.PROMPT;
  assert.equal(Form.promptHeight(high, 691), high, "in John's window, the first time");
  assert.equal(Form.promptHeight(300.4, 691), 300);
  assert.equal(Form.promptHeight(Infinity, 691), 691 - picture);
  assert.equal(Form.promptHeight(20, 691), least);
  assert.equal(Form.promptHeight(400, 200), least, 'a window with no room for both: the section keeps its least');
});

test('promptLine: the prompt on one line, how many styles, and the whole prompt in the hover text', () => {
  assert.deepEqual(Form.promptLine('  a fox,\n\n at  dusk ', 0), { text: 'a fox, at dusk', styles: '', title: 'Show the prompt, the negative and the styles (P). The prompt: a fox, at dusk' });
  assert.equal(Form.promptLine('a', 1).styles, '1 style');
  assert.equal(Form.promptLine('a', 5).styles, '5 styles');
  assert.deepEqual(Form.promptLine(' \n ', 2), { text: 'Write a prompt', styles: '2 styles', title: 'Show the prompt, the negative and the styles (P)' });
  const long = Form.promptLine('word '.repeat(2000), 0);
  assert.ok(long.title.length < 700 && long.text.length < 610, 'a long prompt is cut, on the line and in the hover text');
});

// John, 2026-12-16: MOSS and Kromoss take different turbo LoRAs, in the same workflow.
test('the LoRAs and the sampling go with the model; the rest stays the workflow\'s', () => {
  const rows = [{ name: 'turbo-a.safetensors', on: true, weight: 1 }];
  const kept = Form.modelPart(form().values, rows);
  assert.deepEqual(kept, { values: { steps: '8', cfg: '1', sampler: 'euler', scheduler: 'simple' }, loras: rows });
  rows[0].weight = 0.5;
  assert.equal(kept.loras[0].weight, 1, 'a copy: a row changed later is not the one kept');

  const now = { ...form().values, steps: '20', cfg: '4', sampler: 'dpmpp_2m', prompt: 'a cat' };
  const other = [{ name: 'turbo-b.safetensors', on: true, weight: 0.8 }];
  const back = Form.withModel(now, other, kept);
  assert.deepEqual([back.values.steps, back.values.cfg, back.values.sampler, back.values.scheduler], ['8', '1', 'euler', 'simple']);
  assert.equal(back.values.prompt, 'a cat', 'the prompt is the workflow\'s');
  assert.equal(back.values.width, '1024', 'and the size');
  assert.deepEqual(back.loras, [{ name: 'turbo-a.safetensors', on: true, weight: 1 }]);
  assert.deepEqual(Form.withModel(now, other, null), { values: now, loras: other }, 'a model never used takes the form as it is');
  assert.deepEqual(Form.withModel(now, other, { values: {}, loras: [] }).loras, [], 'one kept with no LoRAs has none');
});

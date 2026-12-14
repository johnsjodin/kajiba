'use strict';
// Bloom's queue (main/runner.js) against a stand-in ComfyUI (tests/helpers/fake-comfy.js) on a port of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const Comfy = require('../main/comfy.js');
const Workflow = require('../main/workflow.js');
const Runner = require('../main/runner.js');
const Png = require('../main/png.js');
const Library = require('../main/library.js');
const Prompt = require('../editors/bloom/src/prompt.js');

const Pack = require('./helpers/pack-workflow.js');

const FAKE = path.join(__dirname, 'helpers', 'fake-comfy.js');
const KREA = Workflow.read(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'krea2-turbo-t2i.json'), 'utf8'));

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// A stand-in on its own port, a folder for the pictures, and a runner that collects its events. An object first: { library }.
async function setUp(t, ...more) {
  const own = more.length && typeof more[0] === 'object' ? more.shift() : {};
  const port = await freePort(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-runner-')), log = path.join(root, 'asked.log');
  const fake = spawn(process.execPath, [FAKE, '--port', String(port), '--log', log, ...more], { stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await Comfy.probe(port, 200)); i++) await new Promise((r) => setTimeout(r, 30));
  const events = [], logged = [];
  const runner = Runner.create({
    port, root: () => path.join(root, 'output'), version: () => '0.44.0-fake', send: (e, owner) => { events.push({ ...e, owner }); if (own.heard) own.heard(e); }, random: () => 0.5, log: (text) => logged.push(text),
    workflow: own.workflow || ((name) => { if (name !== KREA.name) throw new Error('No workflow called ' + name); return KREA; }), library: own.library, mostHeld: own.mostHeld,
  });
  t.after(() => { runner.close(); fake.kill(); fs.rmSync(root, { recursive: true, force: true }); });
  const until = async (fn, ms = 5000) => {
    const t0 = Date.now();
    while (!fn()) {
      if (Date.now() - t0 > ms) throw new Error('waited in vain; events: ' + JSON.stringify(events.map((e) => e.type)));
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return { port, root, log, events, logged, runner, until, asked: () => fs.readFileSync(log, 'utf8') };
}

test('the names ComfyUI offers are read for each choice, in both of its forms', () => {
  const info = {
    UNETLoader: { input: { required: { unet_name: [['a.safetensors']] } } },
    VAELoader: { input: { required: { vae_name: ['COMBO', { options: ['v.safetensors'] }] } } },
    CLIPLoader: { input: { required: { clip_name: [['c.safetensors']] } } },
    KSampler: { input: { required: { sampler_name: [['euler']], scheduler: [['simple']] } } },
    LoraLoaderModelOnly: { input: { required: { lora_name: [['l.safetensors']] } } },
  };
  const lists = Runner.listsFor(info, KREA);
  assert.deepEqual(lists, { sampler: ['euler'], scheduler: ['simple'], model: ['a.safetensors'], text_encoders: ['c.safetensors'], vae: ['v.safetensors'], loras: ['l.safetensors'] });
  assert.deepEqual(Runner.missingNodes(info, KREA).sort(), ['CLIPTextEncode', 'EmptyLatentImage', 'LoraLoader', 'PreviewImage', 'VAEDecode']);
});

test('seeds go on by the batch after each run; -1 is a new one', () => {
  assert.deepEqual(Runner.seedsFor(100, 3, 2), [100, 102, 104]);
  assert.deepEqual(Runner.seedsFor(-1, 2, 1, () => 0.25), [2 ** 30, 2 ** 30 + 1]);
  assert.throws(() => Runner.seedsFor(-2, 1, 1), /The seed/);
});

test('a LoRA row from the page keeps at most 200 chosen words, as text, here too (security review 2026-12-11, S3)', () => {
  const words = Array.from({ length: 50000 }, (_, i) => i);
  assert.equal(Runner.rowOf({ name: 'a.safetensors', weight: 1, words }).words.length, 200);
  assert.deepEqual(Runner.rowOf({ name: 'a.safetensors', weight: 1, words: [' eve ', 'eve', 3] }), { name: 'a.safetensors', weight: 1, words: ['eve', '3'] });
  assert.deepEqual(Runner.rowOf({ name: 'a.safetensors', weight: 1, words: 'eve' }), { name: 'a.safetensors', weight: 1 });
});

test('a job runs in ComfyUI: progress, a preview, each picture saved with its seed and handed on, then done', async (t) => {
  const { root, events, runner, until, asked } = await setUp(t);
  const id = runner.run({ workflow: KREA.name, count: 2, values: { prompt: 'a fox', seed: 500, steps: 3, batch: 2 }, loras: [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }] });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  const types = events.map((e) => e.type);
  assert.equal(types[0], 'queued');
  assert.equal(types[1], 'start');
  assert.ok(types.includes('progress') && types.includes('preview'));
  assert.ok(events.find((e) => e.type === 'preview').picture.startsWith('data:image/png;base64,'));
  const results = events.filter((e) => e.type === 'result');
  assert.deepEqual(results.map((e) => e.seed), [500, 501, 502, 503], 'two runs of two, each picture its own seed');
  assert.ok(results.every((e) => e.id === id && e.picture.startsWith('data:image/png;base64,')));
  const day = path.dirname(results[0].file);
  assert.equal(path.basename(path.dirname(day)), 'output');
  assert.deepEqual(fs.readdirSync(day).sort(), ['00000-500.png', '00001-501.png', '00002-502.png', '00003-503.png']);
  assert.match(Png.texts(fs.readFileSync(path.join(day, '00002-502.png'))).parameters, /^a fox <lora:Detailer-KREA2:0\.6>\n.*Seed: 502, /);
  assert.equal(path.relative(root, day).split(path.sep)[0], 'output');
  const graphs = asked().split('\n').filter((l) => l.startsWith('GRAPH '));
  assert.equal(graphs.length, 2);
  assert.match(graphs[0], /"seed":500/);
  assert.match(graphs[1], /"seed":502/);
  assert.match(graphs[0], /"class_type":"LoraLoaderModelOnly"/);
  assert.match(graphs[0], /EXTRA \{"preview_method":"auto"\}/);
  // What it saved, and only that, may be shown in File Explorer (Saved in; John, 2026-12-09).
  assert.ok(results.every((e) => runner.saved(e.file)));
  assert.equal(runner.saved(path.join(day, 'other.png')), false);
  assert.equal(runner.saved(path.join(root, 'output')), false);
  assert.equal(runner.saved(undefined), false);
});

test('each run\'s prompt is made before it is sent: styles, a tag into the chain, trigger words, wildcards by its seed, embeddings', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-runner-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const loras = path.join(dir, 'loras'), bloom = path.join(dir, 'bloom');
  fs.mkdirSync(loras);
  fs.writeFileSync(path.join(loras, 'Detailer-KREA2.safetensors'), 'x');
  fs.writeFileSync(path.join(loras, 'Detailer-KREA2.json'), JSON.stringify({ 'activation text': 'detailtrig' }));
  fs.mkdirSync(path.join(bloom, 'wildcards'), { recursive: true });
  fs.writeFileSync(path.join(bloom, 'styles.csv'), 'name,prompt,negative_prompt\r\nSharp,"{prompt}, sharp focus",lazyneg\r\n');
  fs.writeFileSync(path.join(bloom, 'wildcards', 'colour.txt'), 'red\nblue\ngreen\nwhite\n');
  const library = Library.create({ dir: bloom });
  const { events, runner, until, asked } = await setUp(t, { library }, '--loras', loras);
  runner.run({
    workflow: KREA.name, count: 2, styles: ['Sharp'],
    values: { prompt: 'a __colour__ fox <lora:WarmLightSlider-KREA2_v1:0.4>', negative: 'blurry', seed: 10, cfg: 3 },
    loras: [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }],
  });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.deepEqual(events.filter((e) => e.type === 'error'), []);
  const graphs = asked().split('\n').filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]));
  const texts = graphs.map((g) => Object.values(g).filter((n) => n.class_type === 'CLIPTextEncode').map((n) => n.inputs.text));
  for (const [i, seed] of [10, 11].entries()) {
    const colour = Prompt.expand('__colour__', (n) => library.wildcard(n), Prompt.seeded(seed));
    assert.deepEqual(texts[i], ['a ' + colour + ' fox, sharp focus, detailtrig', 'blurry, embedding:lazyneg'], 'run ' + (i + 1) + ': the wildcard by its own seed');
  }
  const chain = Object.values(graphs[0]).filter((n) => /^Lora/.test(n.class_type)).map((n) => [n.inputs.lora_name, n.inputs.strength_model]);
  assert.deepEqual(chain, [['Detailer-KREA2.safetensors', 0.6], ['WarmLightSlider-KREA2_v1.safetensors', 0.4]]);
  const saved = Png.texts(fs.readFileSync(events.find((e) => e.type === 'result').file));
  assert.match(saved.parameters, /^a \w+ fox, sharp focus, detailtrig <lora:Detailer-KREA2:0\.6> <lora:WarmLightSlider-KREA2_v1:0\.4>\nNegative prompt: blurry, embedding:lazyneg\n/);
  assert.match(saved.parameters, /Template: "a __colour__ fox <lora:WarmLightSlider-KREA2_v1:0\.4>"/);
  assert.deepEqual(JSON.parse(saved.kajiba).template.styles, ['Sharp']);
  // From pictures without Use the same LoRAs: none from the row, the prompt or a style, and no trigger words.
  fs.writeFileSync(path.join(bloom, 'styles.csv'), 'name,prompt,negative_prompt\r\nSharp,"{prompt}, sharp focus <lora:Detailer-KREA2:0.3>",lazyneg\r\n');
  runner.run({
    workflow: KREA.name, styles: ['Sharp'], noLoras: true, loras: [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }],
    values: { prompt: 'a fox <lora:WarmLightSlider-KREA2_v1:0.4>', seed: 10 },
  });
  await until(() => events.filter((e) => e.type === 'done' || e.type === 'error').length === 2);
  const bare = Object.values(JSON.parse(asked().split('\n').filter((l) => l.startsWith('GRAPH ')).pop().slice(6).split(' EXTRA ')[0]));
  assert.deepEqual([bare.filter((n) => /^Lora/.test(n.class_type)), bare.find((n) => n.class_type === 'CLIPTextEncode').inputs.text], [[], 'a fox, sharp focus']);
  // A wildcard that is not there is refused before anything is sent.
  const before = asked().split('\n').filter((l) => l.startsWith('GRAPH ')).length;
  runner.run({ workflow: KREA.name, values: { prompt: '__nope__' } });
  await until(() => events.filter((e) => e.type === 'error').length === 1);
  assert.match(events.find((e) => e.type === 'error').message, /no wildcard called nope/);
  assert.equal(asked().split('\n').filter((l) => l.startsWith('GRAPH ')).length, before);
});

test('a job asks for a name ComfyUI has not got, and is refused before anything is sent', async (t) => {
  const { events, runner, until, asked } = await setUp(t);
  runner.run({ workflow: KREA.name, values: { prompt: 'x', model: 'C:\\elsewhere\\x.safetensors' } });
  await until(() => events.some((e) => e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /ComfyUI has no model called C:\\elsewhere/);
  assert.doesNotMatch(asked(), /POST \/prompt/);
  assert.throws(() => runner.run({ workflow: 'Nope' }), /No workflow called Nope/);
  assert.throws(() => runner.run({ workflow: KREA.name, count: 0 }), /Count must be/);
});

test('Cancel stops the running prompt and the runs after it; a waiting job is taken out of the queue', async (t) => {
  const { events, runner, until, asked } = await setUp(t, '--step', '200');
  const first = runner.run({ workflow: KREA.name, count: 3, values: { prompt: 'a', seed: 1, steps: 20 } });
  const second = runner.run({ workflow: KREA.name, values: { prompt: 'b', seed: 9 } });
  await until(() => events.some((e) => e.id === first && e.type === 'progress'));
  assert.equal(await runner.cancel(second), true);
  assert.ok(events.some((e) => e.id === second && e.type === 'cancelled'));
  assert.equal(await runner.cancel(first), true);
  await until(() => events.some((e) => e.id === first && e.type === 'cancelled'));
  assert.equal(events.filter((e) => e.type === 'result').length, 0);
  assert.match(asked(), /POST \/interrupt/);
  assert.equal(asked().split('\n').filter((l) => l.startsWith('GRAPH ')).length, 1, 'no second run was sent');
  assert.equal(await runner.cancel(first), false, 'done is done');
});

test('each event goes with its job\'s owner, and an owner stops only its own jobs', async (t) => {
  const { events, runner, until } = await setUp(t, '--step', '200');
  const pageA = { name: 'A' }, pageB = { name: 'B' };
  const a = runner.run({ workflow: KREA.name, values: { prompt: 'a', seed: 1, steps: 20 } }, pageA);
  const b = runner.run({ workflow: KREA.name, values: { prompt: 'b', seed: 2 } }, pageB);
  await until(() => events.some((e) => e.id === a && e.type === 'progress'));
  assert.equal(await runner.cancel(a, pageB), false, 'B cannot stop A\'s job');
  assert.equal(await runner.cancel(b, pageA), false, 'nor A B\'s waiting one');
  runner.cancelAll(pageA);
  await until(() => events.some((e) => e.id === a && e.type === 'cancelled'));
  await until(() => events.some((e) => e.id === b && e.type === 'done'));
  assert.ok(events.filter((e) => e.id === a).every((e) => e.owner === pageA));
  assert.ok(events.filter((e) => e.id === b).every((e) => e.owner === pageB));
  assert.equal(events.filter((e) => e.id === b && e.type === 'result').length, 1);
});

test('a value in the graph that ComfyUI has not got stops the job before it is sent, also one no control sets', async (t) => {
  const odd = JSON.parse(JSON.stringify(KREA));
  Object.values(odd.graph).find((n) => n.class_type === 'UNETLoader').inputs.weight_dtype = 'fp8_odd';
  const { events, runner, until, asked } = await setUp(t, { workflow: () => odd });
  runner.run({ workflow: 'Odd', values: { prompt: 'x', seed: 1 } });
  await until(() => events.some((e) => e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error').message, 'ComfyUI has not got fp8_odd (UNETLoader)');
  assert.doesNotMatch(asked(), /POST \/prompt/);
});

test('a prompt ComfyUI refused part of, and a run that gave no picture, end the job with a sentence and not in silence', async (t) => {
  const refused = await setUp(t, '--refuse');
  refused.runner.run({ workflow: KREA.name, values: { prompt: 'x', seed: 1 } });
  await refused.until(() => refused.events.some((e) => e.type === 'error'));
  assert.equal(refused.events.find((e) => e.type === 'error').message, "ComfyUI refused the workflow: lora_name: 'gone.safetensors' not in (list of length 2)");
  // The error log (main/log.js) gets the workflow, the run and ComfyUI's whole answer, for whoever has to find out why.
  assert.equal(refused.logged.length, 1);
  assert.match(refused.logged[0], /^Krea 2 Turbo: text to image, run 1 of 1: ComfyUI refused the workflow: lora_name: 'gone\.safetensors'.*\nWhat ComfyUI said:\n\{\n/);
  assert.match(refused.logged[0], /"class_type": "PreviewImage"/);
  await refused.until(() => /POST \/interrupt/.test(refused.asked()));
  const none = await setUp(t, '--nopicture');
  none.runner.run({ workflow: KREA.name, values: { prompt: 'x', seed: 1 } });
  await none.until(() => none.events.some((e) => e.type === 'error'));
  assert.equal(none.events.find((e) => e.type === 'error').message, 'ComfyUI made no picture: the workflow\'s picture nodes did not run');
  assert.equal(none.events.some((e) => e.type === 'done'), false);
});

test('an error in ComfyUI ends the job with ComfyUI\'s words', async (t) => {
  const { events, logged, runner, until } = await setUp(t, '--error');
  runner.run({ workflow: KREA.name, values: { prompt: 'x', seed: 1 } });
  await until(() => events.some((e) => e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error').message, 'ComfyUI: Allocation on device');
  // The log has the node, the exception and ComfyUI's traceback, which the page does not show.
  assert.deepEqual(logged, ['Krea 2 Turbo: text to image, run 1 of 1: ComfyUI: Allocation on device\n'
    + 'Node 3 (KSampler), torch.OutOfMemoryError:\n  File "nodes.py", line 1, in sample\n    raise\n']);
});

// codecheck 2026-12-09 (code main 1): ComfyUI's lists were asked once a session, so a model or LoRA put in a folder since never showed.
test('the lists are asked of ComfyUI again each time a page asks for them', async (t) => {
  const { runner, asked } = await setUp(t);
  await runner.lists(KREA.name);
  await runner.lists(KREA.name);
  assert.equal(asked().split('\n').filter((l) => l === 'GET /object_info').length, 2);
});

// John 2026-12-10: the model list shows the workflow's family's models; the family comes from the .json beside each in ComfyUI's
// folders for models.
test('the lists say each model\'s family, read beside it in ComfyUI\'s folder for models', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'Krea2_Turbo_convrot_int8mixed.safetensors'), 'x');
  fs.writeFileSync(path.join(dir, 'Krea2_Turbo_convrot_int8mixed.json'), JSON.stringify({ civitai_lookup: { base_model: 'Krea 2 Turbo' } }));
  const { runner } = await setUp(t, '--models', dir);
  const got = await runner.lists(KREA.name);
  assert.deepEqual(got.modelFamilies, { 'JANK2_v1.0_INT8_CONVROT.safetensors': null, 'Krea2_Turbo_convrot_int8mixed.safetensors': 'krea2' });
});

// codecheck 2026-12-09 (code main 3): a Cancel that came when ComfyUI had finished anyway threw that run's pictures away.
test('a run that finishes in spite of Cancel keeps its pictures, and the job ends as cancelled', async (t) => {
  const { events, runner, until, root } = await setUp(t, '--late', '--step', '150');
  const id = runner.run({ workflow: KREA.name, count: 3, values: { prompt: 'a', seed: 1, steps: 3 } });
  await until(() => events.some((e) => e.id === id && e.type === 'progress'));
  await runner.cancel(id);
  await until(() => events.some((e) => e.id === id && e.type === 'cancelled'));
  assert.equal(events.filter((e) => e.type === 'result').length, 1, 'the picture made is kept');
  assert.equal(fs.readdirSync(path.join(root, 'output', fs.readdirSync(path.join(root, 'output'))[0])).length, 1);
  assert.equal(events.filter((e) => e.type === 'start').length, 1);
});

// codecheck 2026-12-09 (code main 4): ComfyUI's words that came before its answer to /prompt were dropped, and the job waited forever.
test('a prompt that runs before ComfyUI has answered its sending is heard all the same, also its second run', async (t) => {
  const { events, runner, until } = await setUp(t, '--early', '--step', '5');
  const id = runner.run({ workflow: KREA.name, count: 2, values: { prompt: 'a', seed: 1, steps: 2 } });
  await until(() => events.some((e) => e.id === id && (e.type === 'done' || e.type === 'error')));
  assert.equal(events.find((e) => e.id === id && (e.type === 'done' || e.type === 'error')).type, 'done');
  assert.equal(events.filter((e) => e.type === 'result').length, 2);
});

// codecheck 2026-12-09 (code editors 4): the page took a result's size from its form, which a workflow without Width has not got.
test('a result says the picture\'s own size', async (t) => {
  const { events, runner, until } = await setUp(t);
  runner.run({ workflow: KREA.name, values: { prompt: 'a', seed: 1, steps: 1 } });
  await until(() => events.some((e) => e.type === 'done'));
  const r = events.find((e) => e.type === 'result');
  const png = Buffer.from(r.picture.split(',')[1], 'base64');
  assert.deepEqual([r.width, r.height], [png.readUInt32BE(16), png.readUInt32BE(20)]);
  assert.ok(r.width > 0 && r.height > 0);
});

// A grey PNG of w × h as a data URL, as the page sends a picture or a mask.
function pngUrl(w, h) {
  const zlib = require('zlib');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 0;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w, 128)])));
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(Png.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return 'data:image/png;base64,' + Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

test('Refine and Inpaint upload the picture and the mask to ComfyUI\'s temp folder, load them in the graph, and give pictures of their size', async (t) => {
  const { events, runner, until, asked } = await setUp(t);
  runner.run({ workflow: KREA.name, kind: 'refine', images: { image: pngUrl(96, 64) }, values: { prompt: 'a fox', seed: 3, steps: 2, denoise: 0.45, batch: 2 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  const log = asked();
  assert.match(log, /UPLOAD kajiba-\w+_image\.png temp 96x64/);
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(log)[1]);
  assert.match(graph.kajiba_image.inputs.image, /^kajiba-\w+_image\.png \[temp\]$/);
  assert.equal(Object.values(graph).find((n) => n.class_type === 'KSampler').inputs.denoise, 0.45);
  const results = events.filter((e) => e.type === 'result');
  assert.deepEqual(results.map((r) => [r.width, r.height]), [[96, 64], [96, 64]], 'two pictures, the batch, at the picture\'s size');
  // Forge's infotext has img2img's strength.
  assert.match(Png.texts(fs.readFileSync(results[0].file)).parameters, /, Denoising strength: 0\.45, /);

  events.length = 0;
  runner.run({ workflow: KREA.name, kind: 'inpaint', soft: 0.5, images: { image: pngUrl(64, 64), mask: pngUrl(64, 64) }, values: { prompt: 'a face', seed: 3, steps: 2, denoise: 1, mask_blur: 12 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  const second = asked();
  assert.match(second, /UPLOAD kajiba-\w+_mask\.png temp 64x64/);
  const g2 = JSON.parse([...second.matchAll(/GRAPH (.*) EXTRA/g)].pop()[1]);
  assert.equal(g2.kajiba_mask.inputs.channel, 'red');
  assert.equal(g2.kajiba_soft.inputs.strength, 0.5);
  assert.match(Png.texts(fs.readFileSync(events.find((e) => e.type === 'result').file)).parameters, /, Denoising strength: 1, Mask blur: 12, /);

  // A tile of Upscale's Refine in tiles is a part of Edit's image: given to the page, not saved in output (optimize review 2026-12-10, 1).
  events.length = 0;
  runner.run({ workflow: KREA.name, kind: 'refine', layer: true, images: { image: pngUrl(64, 64) }, values: { prompt: 'a fox', seed: 3, steps: 2, denoise: 0.3 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  const tile = events.find((e) => e.type === 'result');
  assert.deepEqual([tile.kind, tile.file, tile.width], ['refine', null, 64]);
});

test('a picture ComfyUI has in temp is not sent again, another is, and a new connection starts over', async (t) => {
  const { events, runner, until, asked } = await setUp(t);
  const spot = async (url, x) => {
    events.length = 0;
    runner.run({ kind: 'spot', images: { image: url }, values: { detect_model: 'sam3.1_multiplex_fp16.safetensors', spot_plus: [{ x, y: 4 }], spot_minus: [] } });
    await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
    assert.equal(events.find((e) => e.type === 'error'), undefined);
  };
  const sent = () => asked().split('\n').filter((l) => l.startsWith('UPLOAD ')).map((l) => l.split(' '));
  await spot(pngUrl(96, 64), 4);
  await spot(pngUrl(96, 64), 9);
  assert.deepEqual(sent().map((l) => l[3]), ['96x64'], 'the same picture, two clicks: sent once');
  await spot(pngUrl(48, 64), 4);
  await spot(pngUrl(96, 64), 5);
  assert.deepEqual(sent().map((l) => l[3]), ['96x64', '48x64']);
  assert.notEqual(sent()[0][1], sent()[1][1], 'each under a name of its own');
  const plain = crypto.createHash('sha256').update(Buffer.from(pngUrl(96, 64).split(',')[1], 'base64')).digest('hex').slice(0, 32);
  assert.equal(asked().includes(plain), false, 'and the name is no fingerprint of the picture: it is kept in the picture made');
  // As when ComfyUI starts anew, with an empty temp folder: the connection closes.
  runner.close();
  await spot(pngUrl(96, 64), 4);
  assert.deepEqual(sent().map((l) => l[3]), ['96x64', '48x64', '96x64']);
});

test('Upscale sends the picture through the upscale model to the size, with no workflow, and its events say layer', async (t) => {
  const { events, runner, until, asked } = await setUp(t);
  runner.run({ kind: 'upscale', images: { image: pngUrl(48, 32) }, values: { hr_upscaler: 'OmniSR_X2_DIV2K.safetensors', width: 96, height: 64 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.ok(events.every((e) => e.kind === 'layer'), 'Edit\'s events, a kind no workflow file has');
  const log = asked();
  assert.match(log, /UPLOAD kajiba-\w+_image\.png temp 48x32/);
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(log)[1]);
  assert.deepEqual(graph.kajiba_upscale.inputs, { upscale_model: ['kajiba_hr_model', 0], image: ['kajiba_image', 0] });
  assert.deepEqual([graph.kajiba_hr_model.inputs.model_name, graph.kajiba_scale.inputs.width, graph.kajiba_scale.inputs.height], ['OmniSR_X2_DIV2K.safetensors', 96, 64]);
  assert.equal(graph.kajiba_out.class_type, 'PreviewImage');
  const r = events.find((e) => e.type === 'result');
  assert.deepEqual([r.width, r.height], [96, 64], 'the picture at the size asked for');
  assert.equal(r.file, null, 'a layer of Edit\'s image, not saved in output');
  assert.match(r.picture, /^data:image\/png;base64,/);
  // A model ComfyUI has not got stops it before anything runs.
  events.length = 0;
  runner.run({ kind: 'upscale', images: { image: pngUrl(48, 32) }, values: { hr_upscaler: 'nothing.pth', width: 96, height: 64 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /ComfyUI has no hr_upscaler called nothing\.pth/);
});

test('Background with a model sends the picture through the background removal model, and its events say mask', async (t) => {
  const { events, runner, until, asked } = await setUp(t);
  runner.run({ kind: 'background', images: { image: pngUrl(48, 32) }, values: { bg_model: 'birefnet.safetensors' } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.ok(events.every((e) => e.kind === 'mask'), 'the Background group\'s events, a kind no workflow file has');
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(asked())[1]);
  assert.equal(graph.kajiba_bg_model.inputs.bg_removal_name, 'birefnet.safetensors');
  assert.deepEqual(graph.kajiba_bg.inputs, { bg_removal_model: ['kajiba_bg_model', 0], image: ['kajiba_image', 0] });
  assert.deepEqual(graph.kajiba_mask.inputs, { mask: ['kajiba_bg', 0] });
  const r = events.find((e) => e.type === 'result');
  assert.deepEqual([r.width, r.height, r.file], [48, 32, null], 'the mask in the picture\'s size, not saved in output');
  // A model ComfyUI has not got stops it before anything runs, and so does no picture.
  events.length = 0;
  runner.run({ kind: 'background', images: { image: pngUrl(48, 32) }, values: { bg_model: 'nothing.safetensors' } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /ComfyUI has no bg_model called nothing\.safetensors/);
  assert.throws(() => runner.run({ kind: 'background', values: { bg_model: 'birefnet.safetensors' } }), /The picture must be a PNG/);
});

test('the Detailer\'s finder sends the words to SAM 3 and gives a black mask, then one for each thing found; none found is no error', async (t) => {
  const SDXL = Workflow.read(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'sdxl-t2i.json'), 'utf8'));
  const { events, runner, until, asked } = await setUp(t, { workflow: () => SDXL });
  // SAM 3 is a checkpoint, but a finder: the Detailer's list has it, the Model list not.
  const lists = await runner.lists(SDXL.name);
  assert.deepEqual(lists.detect, ['sam3.1_multiplex_fp16.safetensors']);
  assert.deepEqual(lists.model, ['waiIllustriousSDXL_v170.safetensors']);
  const values = { detect_model: 'sam3.1_multiplex_fp16.safetensors', detect_words: 'face:4', detect_threshold: 0.3 };
  runner.run({ kind: 'detect', images: { image: pngUrl(64, 48) }, values });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.ok(events.every((e) => e.kind === 'detect'));
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(asked())[1]);
  assert.equal(graph.kajiba_sam.inputs.ckpt_name, 'sam3.1_multiplex_fp16.safetensors');
  assert.equal(graph.kajiba_words.inputs.text, 'face:4');
  assert.deepEqual([graph.kajiba_detect.inputs.threshold, graph.kajiba_detect.inputs.individual_masks], [0.3, true]);
  // ComfyUI's PreviewImage fails on an empty batch: a black mask of the picture's size always comes first.
  assert.deepEqual(graph.kajiba_none.inputs, { value: 0, width: 64, height: 48 });
  assert.deepEqual(graph.kajiba_masks.inputs, { image1: ['kajiba_none_image', 0], image2: ['kajiba_mask', 0] });
  const results = events.filter((e) => e.type === 'result');
  assert.deepEqual(results.map((r) => [r.width, r.height, r.file]), [[64, 48, null], [64, 48, null], [64, 48, null]], 'the black mask and two found, not saved');
  // Nothing found: the black mask alone, and no error.
  events.length = 0;
  runner.run({ kind: 'detect', images: { image: pngUrl(64, 48) }, values: { ...values, detect_words: 'nothing' } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.equal(events.filter((e) => e.type === 'result').length, 1);
  // A checkpoint that makes pictures is not a finder, and a Confidence out of bounds stops it.
  events.length = 0;
  runner.run({ kind: 'detect', images: { image: pngUrl(64, 48) }, values: { ...values, detect_model: 'waiIllustriousSDXL_v170.safetensors' } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /ComfyUI has no detect_model called waiIllustriousSDXL/);
  events.length = 0;
  runner.run({ kind: 'detect', images: { image: pngUrl(64, 48) }, values: { ...values, detect_threshold: 2 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /Confidence must be a number from 0 to 1/);
});

test('a spot sends its clicks to SAM 3 without words and gets one mask, not saved; it needs a click on the thing', async (t) => {
  const SDXL = Workflow.read(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'sdxl-t2i.json'), 'utf8'));
  const { events, runner, until, asked } = await setUp(t, { workflow: () => SDXL });
  const values = { detect_model: 'sam3.1_multiplex_fp16.safetensors', spot_plus: [{ x: 20, y: 10 }], spot_minus: [{ x: 3, y: 4 }] };
  runner.run({ kind: 'spot', images: { image: pngUrl(64, 48) }, values });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.ok(events.every((e) => e.kind === 'spot'));
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(asked())[1]);
  assert.equal(graph.kajiba_sam.inputs.ckpt_name, 'sam3.1_multiplex_fp16.safetensors');
  assert.equal(graph.kajiba_detect.inputs.positive_coords, '[{"x":20,"y":10}]');
  assert.equal(graph.kajiba_detect.inputs.negative_coords, '[{"x":3,"y":4}]');
  assert.equal(graph.kajiba_detect.inputs.individual_masks, false);
  assert.ok(!Object.values(graph).some((n) => n.class_type === 'CLIPTextEncode'), 'no words');
  const results = events.filter((e) => e.type === 'result');
  assert.deepEqual(results.map((r) => [r.width, r.height, r.file]), [[64, 48, null]]);
  // With no minus clicks SAM 3 gets an empty list; with no click on the thing nothing is sent.
  events.length = 0;
  runner.run({ kind: 'spot', images: { image: pngUrl(64, 48) }, values: { ...values, spot_minus: [] } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  const last = asked().split('\n').filter((l) => l.startsWith('GRAPH ')).pop();
  assert.equal(JSON.parse(last.slice(6).split(' EXTRA ')[0]).kajiba_detect.inputs.negative_coords, '[]');
  assert.throws(() => runner.run({ kind: 'spot', images: { image: pngUrl(64, 48) }, values: { ...values, spot_plus: [] } }), /A spot takes from 1 to 32 clicks/);
  // A checkpoint that makes pictures is no finder.
  events.length = 0;
  runner.run({ kind: 'spot', images: { image: pngUrl(64, 48) }, values: { ...values, detect_model: 'waiIllustriousSDXL_v170.safetensors' } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /ComfyUI has no detect_model called waiIllustriousSDXL/);
});

// docs/first-run.md: a job's pictures go in the folder it was asked for (the page's project then), also one held for the Detailer
// and kept after the project was closed.
test('a job saves in the folder it was asked for, and a held picture there too when it is kept', async (t) => {
  const { events, runner, until, root } = await setUp(t);
  const owner = { name: 'page' }, project = path.join(root, 'Ada', 'image', 'output');
  const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).flatMap((d) => fs.readdirSync(path.join(dir, d))) : []);
  runner.run({ workflow: KREA.name, values: { prompt: 'a fox', seed: 1, steps: 2, width: 64, height: 48 } }, owner, () => project);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.deepEqual([files(project), files(path.join(root, 'output'))], [['00000-1.png'], []]);
  // A job that saves nothing (Upscale's layers, the Detailer's parts) does not ask where pictures go: a project gone does not stop it
  // (code review 2026-12-11, first-run 2).
  const gone = () => { throw new Error('The project is not there any more'); };
  assert.throws(() => runner.run({ workflow: KREA.name, values: { prompt: 'x', seed: 1 } }, owner, gone), /not there any more/);
  events.length = 0;
  runner.run({ workflow: KREA.name, layer: true, values: { prompt: 'a layer', seed: 1, steps: 2, width: 64, height: 48 } }, owner, gone);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  events.length = 0;
  runner.run({ workflow: KREA.name, hold: true, values: { prompt: 'a fox', seed: 2, steps: 2, width: 64, height: 48 } }, owner, () => project);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  runner.keep(events.find((e) => e.type === 'result').held, null, [], owner);
  assert.deepEqual([files(project).sort(), files(path.join(root, 'output'))], [['00000-1.png', '00001-2.png'], []]);
});

test('with the Detailer Create\'s picture is held, its parts are not saved, and keep saves the picture the page made, once', async (t) => {
  const heard = {}; // what the page does at an event, in the same moment
  const { events, runner, until, root } = await setUp(t, { heard: (e) => heard.now && heard.now(e) });
  const owner = { name: 'page' };
  const files = () => (fs.existsSync(path.join(root, 'output')) ? fs.readdirSync(path.join(root, 'output')).flatMap((d) => fs.readdirSync(path.join(root, 'output', d))) : []);
  runner.run({ workflow: KREA.name, hold: true, values: { prompt: 'two women at a cafe', seed: 3, steps: 2, width: 64, height: 48 } }, owner);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  const r = events.find((e) => e.type === 'result');
  assert.equal(r.file, null, 'held, not saved yet');
  assert.equal(typeof r.held, 'number');
  assert.deepEqual(files(), []);
  // A part through the Detailer's inpaint: its own kind, and not saved.
  events.length = 0;
  runner.run({ workflow: KREA.name, kind: 'detailer', images: { image: pngUrl(64, 64), mask: pngUrl(64, 64) }, values: { prompt: 'a face', seed: 3, steps: 2, denoise: 0.4, width: 64, height: 64 } }, owner);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.ok(events.every((e) => e.kind === 'detailer'));
  assert.equal(events.find((e) => e.type === 'result').file, null);
  assert.deepEqual(files(), []);
  // A spot made again in Edit likewise, with its own kind (src/spots.js).
  events.length = 0;
  runner.run({ workflow: KREA.name, kind: 'spotpart', images: { image: pngUrl(64, 64), mask: pngUrl(64, 64) }, values: { prompt: 'a cup', seed: 3, steps: 2, denoise: 0.4, width: 64, height: 64 } }, owner);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.ok(events.every((e) => e.kind === 'spotpart'));
  assert.equal(events.find((e) => e.type === 'result').file, null);
  assert.deepEqual(files(), []);
  // Only its page keeps it, only at its size, and once; the passes go into the infotext in ADetailer's keys.
  assert.throws(() => runner.keep(r.held, null, [], { name: 'other' }), /Bloom holds no such picture/);
  assert.throws(() => runner.keep(r.held, pngUrl(32, 32), [], owner), /must be the size it was made at/);
  // A write that fails leaves the picture held, to be kept again (a file where the output folder goes stands for a full disk).
  fs.rmSync(path.join(root, 'output'), { recursive: true, force: true });
  fs.writeFileSync(path.join(root, 'output'), 'in the way');
  assert.throws(() => runner.keep(r.held, null, [], owner));
  fs.rmSync(path.join(root, 'output'));
  const file = runner.keep(r.held, pngUrl(64, 48), [{ model: 'sam3.1_multiplex_fp16.safetensors', words: 'face:4', confidence: 0.3, denoise: 0.4, padding: 32, blur: 4, grow: 4 }], owner);
  assert.deepEqual(files(), [path.basename(file)]);
  assert.equal(runner.saved(file), true);
  assert.match(Png.texts(fs.readFileSync(file)).parameters, /, Seed: 3, .*ADetailer model: sam3\.1_multiplex_fp16, ADetailer model classes: "face:4", /);
  assert.throws(() => runner.keep(r.held, null, [], owner), /Bloom holds no such picture/, 'once');
  // A page that goes away lets go of what it held.
  events.length = 0;
  runner.run({ workflow: KREA.name, hold: true, values: { prompt: 'x', seed: 4, steps: 2, width: 64, height: 48 } }, owner);
  await until(() => events.some((e) => e.type === 'done'));
  const again = events.find((e) => e.type === 'result').held;
  runner.cancelAll(owner);
  assert.throws(() => runner.keep(again, null, [], owner), /Bloom holds no such picture/);
  // One that is done just as the page goes is not held either: nobody is left to give it back (code review 2026-12-13). The page
  // goes at the last step itself: looked for every 10 ms, the picture had come first on GitHub's machine.
  events.length = 0;
  let went = false;
  heard.now = (e) => {
    if (went || e.type !== 'progress' || e.value !== e.max) return;
    went = true;
    runner.cancelAll(owner);
  };
  runner.run({ workflow: KREA.name, hold: true, values: { prompt: 'x', seed: 5, steps: 2, width: 64, height: 48 } }, owner);
  await until(() => events.some((e) => e.type === 'done' || e.type === 'cancelled'));
  assert.equal(went, true);
  assert.deepEqual(events.filter((e) => e.type === 'result' && e.held !== undefined), []);
});

test('the Detailer and the Model list have the checkpoints by what the files are, not by their names', async (t) => {
  const SDXL = Workflow.read(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'sdxl-t2i.json'), 'utf8'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-ckpt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, tensor] of [['sam1_dreamy.safetensors', 'model.diffusion_model.x'], ['finder.safetensors', 'detector.backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight']]) {
    const head = Buffer.from(JSON.stringify({ [tensor]: {} })), len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(head.length));
    fs.writeFileSync(path.join(dir, name), Buffer.concat([len, head]));
  }
  const { events, runner, until } = await setUp(t, { workflow: () => SDXL }, '--checkpoints', dir);
  const lists = await runner.lists(SDXL.name);
  assert.deepEqual([lists.model, lists.detect], [['sam1_dreamy.safetensors'], ['finder.safetensors']]);
  runner.run({ kind: 'detect', images: { image: pngUrl(64, 48) }, values: { detect_model: 'finder.safetensors', detect_words: 'face:4', detect_threshold: 0.3 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined, 'a job takes it too');
});

// Count 100 with Batch 16 was 1 600 pictures in memory before the Detailer began (John's list, 2026-12-11).
test('a long Create stands back while many of its pictures are held, lets the Detailer\'s jobs by, and goes on when they are saved', async (t) => {
  const { events, runner, until } = await setUp(t, { mostHeld: 1 });
  const owner = { name: 'page' }, of = (id, type) => events.filter((e) => e.id === id && e.type === type);
  const values = { prompt: 'a fox', seed: 3, steps: 2, width: 64, height: 48, batch: 2 };
  const part = { workflow: KREA.name, kind: 'detailer', images: { image: pngUrl(64, 64), mask: pngUrl(64, 64) }, values: { prompt: 'a face', seed: 3, steps: 2, denoise: 0.4, width: 64, height: 64 } };
  const id = runner.run({ workflow: KREA.name, hold: true, values, count: 3 }, owner);
  const other = runner.run(part, owner);
  await until(() => of(other, 'done').length);
  assert.deepEqual([of(id, 'result').length, of(id, 'done').length], [2, 0], 'one run of two, and the part made before the next');
  runner.keep(of(id, 'result')[0].held, null, [], owner);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(of(id, 'result').length, 2, 'one of them is still held');
  // A save that fails is not waited for: nobody may come to try it again.
  assert.throws(() => runner.keep(of(id, 'result')[1].held, pngUrl(32, 32), [], owner), /must be the size/);
  await until(() => of(id, 'result').length === 4);
  for (const r of of(id, 'result').slice(1)) runner.keep(r.held, null, [], owner);
  await until(() => of(id, 'done').length);
  assert.deepEqual(of(id, 'result').map((r) => r.seed), [3, 4, 5, 6, 7, 8], 'the seeds go on');
  assert.equal(of(id, 'start').length, 1);
  // Cancel while it stands back ends it at once, and a page that goes away ends it and lets go of what is held.
  const two = runner.run({ workflow: KREA.name, hold: true, values, count: 3 }, owner);
  await until(() => of(two, 'result').length === 2);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await runner.cancel(two, owner), true);
  assert.equal(of(two, 'cancelled').length, 1);
  for (const r of of(two, 'result')) runner.keep(r.held, null, [], owner);
  const three = runner.run({ workflow: KREA.name, hold: true, values, count: 3 }, owner);
  await until(() => of(three, 'result').length === 2);
  await new Promise((r) => setTimeout(r, 50));
  runner.cancelAll(owner);
  assert.equal(of(three, 'cancelled').length, 1);
  assert.throws(() => runner.keep(of(three, 'result')[0].held, null, [], owner), /holds no such picture/);
  assert.deepEqual([of(two, 'result').length, events.filter((e) => e.type === 'error').length], [2, 0]);
});

test('Generate with Hires fix sends a second pass whose upscale model ComfyUI has, and refuses one it has not got before anything is sent', async (t) => {
  const { events, runner, until, asked } = await setUp(t);
  const values = { prompt: 'a fox', seed: 3, steps: 2, hr_upscaler: '4x_NMKD-Superscale-SP_178000_G.pth', hr_width: 64, hr_height: 48, hr_denoise: 0.4, hr_steps: 3 };
  runner.run({ workflow: KREA.name, hires: { upscaler: 'model' }, values });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(asked())[1]);
  assert.equal(graph.kajiba_hr_model.inputs.model_name, '4x_NMKD-Superscale-SP_178000_G.pth');
  assert.deepEqual([graph.kajiba_hr_sampler.inputs.denoise, graph.kajiba_hr_sampler.inputs.steps, graph.kajiba_hr_sampler.inputs.seed], [0.4, 3, 3]);

  events.length = 0;
  runner.run({ workflow: KREA.name, hires: { upscaler: 'model' }, values: { ...values, hr_upscaler: '4x-UltraSharp.pth' } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /ComfyUI has no hr_upscaler called 4x-UltraSharp\.pth/);
  assert.equal(asked().split('\n').filter((l) => l.startsWith('GRAPH ')).length, 1, 'the second job sent nothing');
  assert.throws(() => runner.run({ workflow: KREA.name, hires: { upscaler: 'magic' }, values }), /latent method or a model/);
});

test('MOSS edit changes a picture it is given: Create without one is refused; Refine and a Detailer part without one change their own picture (code review 5e)', async (t) => {
  const file = Workflow.read(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'moss-edit.json'), 'utf8'));
  // The file with models the stand-in ComfyUI has, so that a job runs through.
  const MOSS = JSON.parse(JSON.stringify(file));
  MOSS.graph['1'].inputs.unet_name = 'Krea2_Turbo_convrot_int8mixed.safetensors';
  MOSS.graph['2'].inputs = { ...MOSS.graph['2'].inputs, clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'krea2' };
  MOSS.graph['11'].inputs.lora_name = 'Detailer-KREA2.safetensors';
  const { events, runner, until, asked } = await setUp(t, { workflow: (name) => { if (name === MOSS.name) return MOSS; throw new Error('No workflow called ' + name); } });
  const before = asked();
  assert.throws(() => runner.run({ workflow: MOSS.name, values: { prompt: 'x' } }), /changes a picture: put it in From pictures, under References, as image 1/);
  assert.equal(asked(), before, 'nothing is sent');
  const texts = (graph) => Object.values(graph).filter((n) => n.class_type === 'TextEncodeMOSSImageEdit');
  const last = () => JSON.parse([...asked().matchAll(/GRAPH (.*) EXTRA/g)].pop()[1]);
  // Create with image 1: the reference, scaled, in both text nodes.
  runner.run({ workflow: MOSS.name, references: [pngUrl(40, 30)], values: { prompt: 'Change only the coat', seed: 3, steps: 2, width: 64, height: 48 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.match(asked(), /UPLOAD kajiba-\w+_ref1\.png temp 40x30/);
  let graph = last();
  assert.deepEqual(texts(graph).map((n) => n.inputs['images.image_0']), [['kajiba_ref1_scale', 0], ['kajiba_ref1_scale', 0]]);
  assert.match(graph.kajiba_ref1.inputs.image, /_ref1\.png \[temp\]$/);
  // Refine and a Detailer part with none: their own picture is image 1, and nothing more is uploaded for it.
  for (const kind of ['refine', 'detailer']) {
    events.length = 0;
    const images = { image: pngUrl(48, 48), ...(kind === 'detailer' ? { mask: pngUrl(48, 48) } : {}) };
    runner.run({ workflow: MOSS.name, kind, images, values: { prompt: 'x', seed: 3, steps: 2, denoise: 0.5 } });
    await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
    assert.equal(events.find((e) => e.type === 'error'), undefined, kind);
    graph = last();
    assert.equal(graph.kajiba_ref1.inputs.image, graph.kajiba_image.inputs.image, kind + ': its own picture');
    assert.deepEqual(texts(graph).map((n) => n.inputs['images.image_0']), [['kajiba_ref1_scale', 0], ['kajiba_ref1_scale', 0]], kind);
  }
  assert.doesNotMatch(asked().split('\n').filter((l) => /_ref\d\.png/.test(l) && l.startsWith('UPLOAD')).slice(1).join('\n'), /ref/, 'only Create\'s reference went up');
});

test('references go up to ComfyUI\'s temp folder and onto the conditioning, with Create and with Refine; a workflow that takes none refuses them', async (t) => {
  const KLEIN = { ...KREA, name: 'Klein stand-in', family: 'klein' }; // KSampler's own positive and negative take them
  const { events, runner, until, asked } = await setUp(t, { workflow: (name) => { if (name === KREA.name) return KREA; if (name === KLEIN.name) return KLEIN; throw new Error('No workflow called ' + name); } });
  runner.run({ workflow: KLEIN.name, references: [pngUrl(40, 30), pngUrl(32, 32)], values: { prompt: 'image 1 wearing image 2', seed: 3, steps: 2, width: 64, height: 48 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  let log = asked();
  assert.match(log, /UPLOAD kajiba-\w+_ref1\.png temp 40x30/);
  assert.match(log, /UPLOAD kajiba-\w+_ref2\.png temp 32x32/);
  let graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(log)[1]);
  const sampler = Object.values(graph).find((n) => n.class_type === 'KSampler');
  assert.deepEqual([sampler.inputs.positive, sampler.inputs.negative], [['kajiba_ref2_positive', 0], ['kajiba_ref2_negative', 0]]);
  assert.match(graph.kajiba_ref1.inputs.image, /_ref1\.png \[temp\]$/);
  // The picture is the latent's size, not a reference's.
  assert.deepEqual(events.filter((e) => e.type === 'result').map((r) => [r.width, r.height]), [[64, 48]]);

  events.length = 0;
  runner.run({ workflow: KLEIN.name, kind: 'refine', images: { image: pngUrl(48, 48) }, references: [pngUrl(32, 32)], values: { prompt: 'x', seed: 3, steps: 2, denoise: 0.5 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  log = asked();
  assert.match(log, /UPLOAD kajiba-\w+_ref1\.png temp 32x32/);
  graph = JSON.parse([...log.matchAll(/GRAPH (.*) EXTRA/g)].pop()[1]);
  assert.deepEqual(Object.values(graph).find((n) => n.class_type === 'KSampler').inputs.positive, ['kajiba_ref1_positive', 0]);
  assert.deepEqual(events.filter((e) => e.type === 'result').map((r) => [r.width, r.height]), [[48, 48]], 'the picture\'s size');

  const before = asked();
  assert.throws(() => runner.run({ workflow: KREA.name, references: [pngUrl(32, 32)], values: { prompt: 'x' } }), /takes no references/);
  assert.throws(() => runner.run({ workflow: KLEIN.name, references: Array(5).fill(pngUrl(32, 32)), values: { prompt: 'x' } }), /takes at most 4 references/);
  assert.throws(() => runner.run({ workflow: KLEIN.name, references: 'a', values: { prompt: 'x' } }), /must be a list/);
  assert.throws(() => runner.run({ workflow: KLEIN.name, references: ['data:image/jpeg;base64,AA'], values: { prompt: 'x' } }), /Reference 1 must be a PNG/);
  // A reference larger than the page ever sends, and an unknown kind, are refused before a reference is read (security review 5).
  const huge = 'data:image/png;base64,' + 'A'.repeat(48 * 1024 * 1024);
  assert.throws(() => runner.run({ workflow: KLEIN.name, references: [huge], values: { prompt: 'x' } }), /Reference 1 is larger than 32 MB/);
  assert.throws(() => runner.run({ workflow: KLEIN.name, kind: 'nonsense', references: ['not even a picture'], values: { prompt: 'x' } }), /does not know the kind nonsense/);
  assert.equal(asked(), before, 'nothing is sent');
  // The page knows it from the workflow's description.
  assert.equal(Workflow.describe(KLEIN).references, 4);
  assert.equal(Workflow.describe(KREA).references, 0);
});

test('a workflow\'s own controls: values and pictures go in their nodes, a LoRA that is not here is left out, and the record keeps the values', async (t) => {
  const { draft } = require('../main/draft.js').make({ api: Pack.API, ui: JSON.stringify(Pack.UI) }, 'Swap', Pack.INFO);
  const file = require('../main/guess.js').finish(draft, { own: draft.own.map((c, i) => i) });
  // The stand-in's own model names.
  Object.assign(file.graph[1].inputs, { unet_name: 'JANK2_v1.0_INT8_CONVROT.safetensors' });
  Object.assign(file.graph[3].inputs, { clip_name: 'qwen3vl_4b_fp8_scaled.safetensors', type: 'krea2' });
  file.graph[7].inputs.vae_name = 'qwen_image_vae.safetensors';
  const SWAP = Workflow.read(JSON.stringify(file));
  const { root, events, runner, until, asked } = await setUp(t, { workflow: () => SWAP });
  const lists = await runner.lists(SWAP.name);
  assert.deepEqual([lists.own['2.fill'], lists.leftOut], [['grey', 'black'], ['not-here.safetensors']]);

  const own = { '2.feather': 8, '2.fill': 'black', '5.value': false, '20:21.switch': true, 'no.such': 'x' };
  runner.run({ workflow: SWAP.name, own, pictures: { '2.image': pngUrl(40, 30) }, values: { prompt: 'a fox', seed: 3, steps: 4 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(asked())[1]);
  assert.match(asked(), /UPLOAD kajiba-\w+_own1\.png temp 40x30/);
  assert.match(graph[2].inputs.image, /_own1\.png \[temp\]$/);
  assert.deepEqual([graph[2].inputs.feather, graph[2].inputs.fill, graph[5].inputs.value, graph['20:21'].inputs.switch, graph['20:22'].inputs.keep, graph[6].inputs.value], [8, 'black', false, true, true, 4]);
  assert.match(graph[8].inputs.loras, /"enabled":false/);
  assert.deepEqual([graph[12].class_type, events.find((e) => e.type === 'result').kind], ['PreviewImage', 'other']);
  const made = events.find((e) => e.type === 'result').file;
  assert.ok(made.startsWith(root));
  assert.deepEqual(JSON.parse(Png.texts(fs.readFileSync(made), ['kajiba']).kajiba).own, { '2.feather': 8, '2.fill': 'black', '5.value': false, '20:21.switch': true });

  const before = asked(), run = (more) => () => runner.run({ workflow: SWAP.name, values: { prompt: 'x' }, pictures: { '2.image': pngUrl(40, 30) }, ...more });
  assert.throws(run({ pictures: {} }), /Choose a picture for Your picture/);
  assert.throws(run({ pictures: { '2.image': 'C:\\secret.png' } }), /Your picture must be a PNG/);
  assert.throws(run({ own: { '2.feather': 9999 } }), /Feather must be a whole number from 0 to 512/);
  assert.equal(asked(), before, 'nothing is sent');
  // A name ComfyUI does not offer is said when the job runs, as for Bloom's own lists.
  events.length = 0;
  run({ own: { '2.fill': 'pink' } })();
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.match(events.find((e) => e.type === 'error').message, /no Fill called pink/);
});

test('a picture the workflow\'s switches leave out needs none: ComfyUI gets a blank one', async (t) => {
  const graph = {
    ...KREA.graph, 90: { class_type: 'LoadImage', inputs: { image: '' } }, 91: { class_type: 'PrimitiveBoolean', inputs: { value: false } },
    92: { class_type: 'ComfySwitchNode', inputs: { switch: ['91', 0], on_false: KREA.graph[KREA.outputs[0]].inputs.images, on_true: ['90', 0] } },
    [KREA.outputs[0]]: { class_type: 'SaveImage', inputs: { images: ['92', 0] } },
  };
  const flow = Workflow.read(JSON.stringify({ ...KREA, graph, own: [{ at: [{ node: '90', input: 'image' }], type: 'picture', label: 'Scene' }, { at: [{ node: '91', input: 'value' }], type: 'bool', label: 'Edit' }] }));
  const { events, runner, until, asked } = await setUp(t, { workflow: () => flow });
  assert.throws(() => runner.run({ workflow: flow.name, own: { '91.value': true }, values: { prompt: 'x' } }), /Choose a picture for Scene/);
  runner.run({ workflow: flow.name, own: { '91.value': false }, values: { prompt: 'x', seed: 1, steps: 2 } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  assert.match(asked(), /UPLOAD kajiba-\w+_own1\.png temp 64x64/);
});

test('ControlNet: its pictures go up and onto the sampler, their settings into the infotext; anything wrong is refused before anything is sent', async (t) => {
  const SDXL = Workflow.read(fs.readFileSync(path.join(__dirname, '..', 'main', 'workflows', 'sdxl-t2i.json'), 'utf8'));
  const { events, runner, until, asked } = await setUp(t, { workflow: (name) => { if (name === SDXL.name) return SDXL; if (name === KREA.name) return KREA; throw new Error('No workflow called ' + name); } });
  const lists = await runner.lists(SDXL.name);
  assert.deepEqual(lists.control.models, ['xinsir-controlnet-union-sdxl-1.0-promax.safetensors']);
  assert.deepEqual(lists.control.modules, ['none', 'canny', 'depth']);
  assert.equal(lists.control.types[0], 'auto');
  assert.equal(Workflow.describe(SDXL).control, true);
  assert.equal(Workflow.describe(KREA).control, false);
  const control = { image: pngUrl(40, 30), model: lists.control.models[0], module: 'canny', type: 'canny/lineart/anime_lineart/mlsd', strength: 0.8, end: 0.6 };
  const second = { ...control, place: 2, image: pngUrl(50, 20), module: 'none', type: 'depth', strength: 0.5 };
  runner.run({ workflow: SDXL.name, control: [control, second], values: { prompt: 'a fox', seed: 3, steps: 2, width: 64, height: 48, model: lists.model[0] } });
  await until(() => events.some((e) => e.type === 'done' || e.type === 'error'));
  assert.equal(events.find((e) => e.type === 'error'), undefined);
  const log = asked();
  assert.match(log, /UPLOAD kajiba-\w+_control1\.png temp 40x30/);
  assert.match(log, /UPLOAD kajiba-\w+_control2\.png temp 50x20/);
  const graph = JSON.parse(/GRAPH (.*) EXTRA/.exec(log)[1]);
  assert.deepEqual(Object.values(graph).find((n) => n.class_type === 'KSampler').inputs.positive, ['kajiba_cn_2_apply', 0]);
  assert.deepEqual([graph.kajiba_cn_1_canny.inputs.low_threshold, graph.kajiba_cn_1_canny.inputs.high_threshold, graph.kajiba_cn_1_apply.inputs.start_percent], [0.4, 0.8, 0], 'the defaults');
  const file = events.find((e) => e.type === 'result').file, texts = Png.texts(fs.readFileSync(file));
  assert.match(texts.parameters, /ControlNet 0: "Module: canny, Model: xinsir-controlnet-union-sdxl-1\.0-promax, Weight: 0\.8, Threshold A: 102, Threshold B: 204, Guidance Start: 0, Guidance End: 0\.6, Union type: canny[^"]*", ControlNet 2: "Module: None, [^"]*Weight: 0\.5/, 'under the number of its place');
  assert.equal(/data:image|base64/.test(texts.kajiba), false, 'the pictures themselves are not kept');

  const before = asked();
  const bad = (c, what, request = {}) => assert.throws(() => runner.run({ workflow: SDXL.name, control: [control, { ...control, ...c }], values: { prompt: 'x' }, ...request }), what);
  bad({}, /takes no ControlNet/, { workflow: KREA.name });
  bad({}, /with Create only/, { kind: 'refine', images: { image: pngUrl(32, 32) } });
  bad({ model: '' }, /needs a model/);
  bad({ module: 'lineart' }, /none, canny or depth, not lineart/);
  bad({ strength: 3 }, /Weight must be a number from 0 to 2/);
  bad({ start: 0.6, end: 0.6 }, /Start must be before its End/);
  bad({ low: 0.9, high: 0.5 }, /low threshold must be under its high/);
  bad({ image: 'data:image/jpeg;base64,AA' }, /Control picture 2 must be a PNG/);
  for (const hole of [[control, 'x'], [, control], [control, null]]) bad({}, /must say its model and picture/, { control: hole });
  bad({}, /at most 3 pictures/, { control: [control, control, control, control] });
  for (const c of ['x', control, []]) bad({}, /must be a list of its pictures/, { control: c });
  for (const place of [-1, 3, 0.5, '1', null, 0]) bad({ place }, /needs a place of its own/);
  assert.equal(asked(), before, 'nothing is sent');
});

test('a picture that is not a PNG, a mask that is missing, or a kind Bloom does not know is refused before anything is sent', async (t) => {
  const { runner, asked } = await setUp(t);
  const run = (request) => () => runner.run({ workflow: KREA.name, values: { prompt: 'x' }, ...request });
  assert.throws(run({ kind: 'refine', images: { image: 'data:image/jpeg;base64,AAAA' } }), /The picture must be a PNG/);
  assert.throws(run({ kind: 'refine', images: { image: 'data:image/png;base64,' + Buffer.alloc(32).toString('base64') } }), /The picture is not a PNG/);
  assert.throws(run({ kind: 'refine', images: { image: pngUrl(8, 8) } }), /from 16 to 8192 pixels/);
  assert.throws(run({ kind: 'inpaint', images: { image: pngUrl(32, 32) } }), /The mask must be a PNG/);
  assert.throws(run({ kind: 'detail' }), /does not know the kind detail/);
  assert.throws(run({ kind: 'upscale' }), /The picture must be a PNG/);
  assert.throws(run({ kind: 'inpaint', soft: 2, images: { image: pngUrl(32, 32), mask: pngUrl(32, 32) } }), /Soft strength/);
  assert.throws(run({ kind: 'refine', images: { image: pngUrl(32, 32) }, values: { prompt: 'x', mask_blur: 'a, b' } }), /Mask blur/);
  assert.doesNotMatch(asked(), /UPLOAD|GRAPH/);
});

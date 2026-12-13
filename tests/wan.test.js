'use strict';
// Cut's Create in the main process: Wan's graph and files (main/wan.js), the clip it ends as (main/ffmpeg.js fromFrames, main/output.js
// clipText) and the job from the page to the file (main/runner.js), against a stand-in ComfyUI (tests/helpers/fake-comfy.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const Comfy = require('../main/comfy.js');
const FF = require('../main/ffmpeg.js');
const Output = require('../main/output.js');
const Png = require('../main/png.js');
const Runner = require('../main/runner.js');
const Wan = require('../main/wan.js');
const MP4 = require('../editors/cut/src/mp4.js');
const Settings = require('../editors/cut/src/settings.js');

const FAKE = path.join(__dirname, 'helpers', 'fake-comfy.js');
const tools = FF.locate(null);
const combo = (...names) => ({ input: { required: { unet_name: [names] } } });
const info = (more = {}) => ({
  UnetLoaderGGUF: combo('Wan2.2-I2V-A14B-HighNoise-Q4_K_S.gguf', 'Wan2.2-I2V-A14B-LowNoise-Q4_K_S.gguf', 'Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', 'Wan2.2-I2V-A14B-LowNoise-Q5_K_M.gguf', 'flux1-dev-Q8.gguf'),
  UNETLoader: combo('Krea2.safetensors'),
  LoraLoaderModelOnly: { input: { required: { lora_name: [['anime.safetensors', 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors']] } } },
  CLIPLoader: { input: { required: { clip_name: [['qwen3vl.safetensors', 'umt5_xxl_fp8_e4m3fn_scaled.safetensors']], type: [['wan']] } } },
  VAELoader: { input: { required: { vae_name: [['ae.safetensors', 'wan_2.1_vae.safetensors']] } } },
  ...more,
});

test('Wan\'s files are found in what ComfyUI lists, the high and the low noise model as a pair', () => {
  const found = Wan.filesIn(info());
  assert.deepEqual(found, {
    loader: 'UnetLoaderGGUF', models: { high: 'Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', low: 'Wan2.2-I2V-A14B-LowNoise-Q5_K_M.gguf' },
    loras: { high: 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', low: 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors' },
    encoder: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', vae: 'wan_2.1_vae.safetensors', missing: [],
  });
  // Comfy's own names, in a folder, from the other loader.
  const own = Wan.filesIn(info({ UnetLoaderGGUF: undefined, UNETLoader: combo('wan/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors', 'wan/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors', 'wan2.2_t2v_high_noise_14B.safetensors') }));
  assert.equal(own.loader, 'UNETLoader');
  assert.equal(own.models.low, 'wan/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors');
  // Half a pair is no pair.
  const half = Wan.filesIn(info({ UnetLoaderGGUF: combo('Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf') }));
  assert.deepEqual([half.models, half.missing], [null, ['Wan 2.2 I2V A14B, high and low noise']]);
  assert.equal(Wan.filesIn({}).missing.length, 4);
});

test('the page\'s values are checked: the sides, the area, the frames and the text', () => {
  const ok = { prompt: 'She turns', width: 640, height: 368, frames: 81 };
  assert.deepEqual(Wan.valuesOf({ ...ok, seed: 3, lora: 'x' }), ok, 'and nothing else is kept');
  for (const [wrong, says] of [[{ width: 641 }, /Width must be/], [{ height: 64 }, /Height must be/], [{ width: '640x' }, /Width/], [{ width: 1600, height: 1600 }, /larger than Wan makes/],
    [{ frames: 80 }, /length/], [{ frames: 85 }, /length/], [{ frames: 1 }, /length/], [{ prompt: 'x'.repeat(8001) }, /8000/]]) {
    assert.throws(() => Wan.valuesOf({ ...ok, ...wrong }), says, JSON.stringify(wrong).slice(0, 60));
  }
  assert.throws(() => Wan.valuesOf(null), /Width/);
});

test('the graph: a picture alone starts the clip, and a last one ends it; the noisy model hands over to the other', () => {
  const size = { width: 640, height: 368, frames: 49 }, one = Wan.clip(Wan.filesIn(info()), size, 'a.png'), two = Wan.clip(Wan.filesIn(info()), size, 'a.png', 'b.png');
  assert.equal(one.graph.kajiba_start.class_type, 'WanImageToVideo');
  assert.deepEqual([one.graph.kajiba_start.inputs.length, one.graph.kajiba_first.inputs.image], [49, 'a.png [temp]']);
  assert.equal(one.graph.kajiba_last, undefined);
  assert.equal(two.graph.kajiba_start.class_type, 'WanFirstLastFrameToVideo');
  assert.deepEqual([two.graph.kajiba_start.inputs.end_image, two.graph.kajiba_last.inputs.image], [['kajiba_last', 0], 'b.png [temp]']);
  const { kajiba_high: high, kajiba_low: low } = one.graph;
  assert.deepEqual([high.inputs.start_at_step, high.inputs.end_at_step, high.inputs.add_noise, high.inputs.return_with_leftover_noise], [0, 2, 'enable', 'enable']);
  assert.deepEqual([low.inputs.start_at_step, low.inputs.end_at_step, low.inputs.add_noise, low.inputs.return_with_leftover_noise], [2, 4, 'disable', 'disable']);
  assert.deepEqual(low.inputs.latent_image, ['kajiba_high', 0]);
  assert.match(one.graph.kajiba_model_low.inputs.unet_name, /LowNoise/);
  assert.match(one.graph.kajiba_lora_low.inputs.lora_name, /low_noise/);
  // Every link goes to a node that is there.
  for (const w of [one, two]) for (const node of Object.values(w.graph)) for (const v of Object.values(node.inputs)) if (Array.isArray(v)) assert.ok(w.graph[v[0]], v[0]);
  assert.throws(() => Wan.clip(Wan.filesIn({}), size, 'a.png'), /ComfyUI has not got Wan 2\.2/);
});

test('the two samplers\' steps are counted as one clip\'s, whichever way ComfyUI counts them', () => {
  const w = { passes: ['h', 'l'] }, at = (node, value, max) => { const s = Wan.stepOf(w, { node, value, max }); return s && s.value + '/' + s.max; };
  assert.deepEqual([at('h', 1, 2), at('h', 2, 2), at('l', 1, 2), at('l', 2, 2)], ['1/4', '2/4', '3/4', '4/4']);
  assert.deepEqual([at('l', 3, 4), at('l', 4, 4)], ['3/4', '4/4']);
  assert.equal(at('vae', 1, 9), null);
});

test('a clip says how it was made in the words Cut\'s Clip settings read', () => {
  const text = Output.clipText({ prompt: 'She turns,\nand smiles', seed: 7, width: 640, height: 368, frames: 81, steps: 4, model: 'w/Wan2.2-High.gguf', from: 'a, b.png', to: null, loop: true }, '0.44.0');
  const read = Settings.parse(text), of = (key) => (read.params.find((p) => p.key === key) || {}).value;
  assert.equal(read.prompt, 'She turns,\nand smiles');
  assert.deepEqual([of('Seed'), of('Size'), of('Model'), of('Frames'), of('Last frame')], ['7', '640x368', 'Wan2.2-High', '81', 'The same (loop)']);
  assert.match(of('First frame'), /a, b\.png/);
});

// A PNG of one colour.
function png(width, height, colour = [120, 60, 200]) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8), crc = Buffer.alloc(4);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    crc.writeUInt32BE(Png.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => colour).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const url = (bytes) => 'data:image/png;base64,' + bytes.toString('base64');

test('frames become an MP4 that Cut reads: every frame, the rate, the text and the colours', { skip: !tools && 'no FFmpeg' }, async (t) => {
  const text = 'A "quoted" prompt, \\ åäö\nSteps: 4, Seed: 7', colours = [[200, 40, 40], [40, 200, 40], [40, 40, 200], [128, 128, 128], [10, 10, 10]];
  const mp4 = await FF.fromFrames(tools, colours.map((c) => png(128, 128, c)), { fps: 16, text });
  const bytes = mp4.buffer.slice(mp4.byteOffset, mp4.byteOffset + mp4.length), read = MP4.info(bytes);
  assert.deepEqual([read.frames, read.fps], [5, 16]);
  assert.equal(MP4.description(bytes), text);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-wan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.mp4');
  fs.writeFileSync(file, mp4);
  // Read back as the player reads it (the colours the file names), within two levels.
  const { stdout } = await FF.run(tools.ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-f', 'rawvideo', '-']);
  colours.forEach((c, i) => {
    const at = i * 128 * 128 * 3 + (64 * 128 + 64) * 3;
    c.forEach((v, k) => assert.ok(Math.abs(stdout[at + k] - v) <= 2, 'frame ' + i + ': ' + [...stdout.subarray(at, at + 3)] + ' for ' + c));
  });
});

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
async function setUp(t, { clip, args = ['--wan'] } = {}) {
  const port = await freePort(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-wan-')), log = path.join(root, 'asked.log');
  const fake = spawn(process.execPath, [FAKE, '--port', String(port), '--log', log, ...args], { stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await Comfy.probe(port, 200)); i++) await new Promise((r) => setTimeout(r, 30));
  const events = [], made = [], given = [];
  const runner = Runner.create({
    port, root: () => path.join(root, 'output'), version: () => '0.44.0', random: () => 0.5, send: (e) => events.push(e), workflow: () => { throw new Error('not asked'); },
    clip: clip === undefined ? async (frames, how) => { given.push({ frames, how }); return Buffer.from('mp4 ' + frames.length); } : clip, made: (file) => made.push(file),
  });
  t.after(() => { runner.close(); fake.kill(); fs.rmSync(root, { recursive: true, force: true }); });
  const until = async (type) => {
    for (const t0 = Date.now(); !events.some((e) => e.type === type);) {
      if (Date.now() - t0 > 8000) throw new Error('waited in vain for ' + type + ': ' + JSON.stringify(events));
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return { runner, events, made, given, until, asked: () => fs.readFileSync(log, 'utf8') };
}
const request = (more = {}) => ({ kind: 'video', values: { prompt: 'She turns', seed: 5, width: 128, height: 128, frames: 9 }, images: { first: url(png(128, 128)) }, from: 'girl.png', ...more });

test('a job from the page ends as clips, each one file with its seed, and the page hears the steps as one clip\'s', async (t) => {
  const s = await setUp(t);
  assert.deepEqual(await s.runner.clipFiles(), { missing: [] });
  s.runner.run(request({ count: 2 }));
  await s.until('done');
  const results = s.events.filter((e) => e.type === 'result');
  assert.deepEqual(results.map((r) => [path.basename(r.file), r.seed, r.frames, r.run, r.runs]), [['00000-5.mp4', 5, 9, 1, 2], ['00001-6.mp4', 6, 9, 2, 2]]);
  assert.deepEqual(s.made, results.map((r) => r.file), 'the page is handed each of them');
  assert.ok(s.runner.saved(results[0].file));
  assert.equal(fs.readFileSync(results[0].file, 'utf8'), 'mp4 9');
  assert.deepEqual(s.events.filter((e) => e.type === 'progress' && e.run === 1).map((e) => e.value + '/' + e.max), ['1/4', '2/4', '3/4', '4/4']);
  assert.deepEqual(s.events.filter((e) => e.run === 1 && e.type !== 'progress').map((e) => e.type), ['saving', 'result']);
  assert.ok(s.events.every((e) => e.kind === 'video'));
  assert.equal(s.given[1].how.fps, 16);
  assert.match(s.given[1].how.text, /^She turns\nSteps: 4, .*Seed: 6, Size: 128x128, Model: Wan2\.2-I2V-A14B-HighNoise-Q5_K_M, Frames: 9, First frame: girl\.png, Version/);
  const graphs = s.asked().split('\n').filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]));
  assert.deepEqual([graphs[1].kajiba_high.inputs.noise_seed, graphs[1].kajiba_low.inputs.noise_seed, graphs[1].kajiba_words.inputs.text], [6, 6, 'She turns']);
  assert.ok(s.asked().indexOf('POST /free') < s.asked().indexOf('GRAPH'), 'what was in memory goes first');
});

test('Loop ends the clip on its own first picture, and a last picture goes along under its name', async (t) => {
  const s = await setUp(t);
  await s.runner.clipFiles();
  s.runner.run(request({ loop: true, images: { first: url(png(128, 128)), last: url(png(128, 128, [1, 2, 3])) }, to: 'other.png' }));
  await s.until('done');
  s.events.length = 0;
  s.runner.run(request({ images: { first: url(png(128, 128)), last: url(png(128, 128, [1, 2, 3])) }, to: 'other.png' }));
  await s.until('done');
  const graphs = s.asked().split('\n').filter((l) => l.startsWith('GRAPH ')).map((l) => JSON.parse(l.slice(6).split(' EXTRA ')[0]));
  assert.equal(graphs[0].kajiba_last.inputs.image, graphs[0].kajiba_first.inputs.image);
  assert.notEqual(graphs[1].kajiba_last.inputs.image, graphs[1].kajiba_first.inputs.image);
  assert.match(s.given[0].how.text, /Last frame: The same \(loop\)/);
  assert.match(s.given[1].how.text, /Last frame: other\.png/);
});

test('what cannot be made is refused before anything is queued, and Cancel keeps the clips that were done', async (t) => {
  const s = await setUp(t, { args: ['--wan', '--step', '60'] });
  assert.throws(() => s.runner.run(request()), /Ask for Wan's files first/);
  await s.runner.clipFiles();
  assert.throws(() => s.runner.run(request({ images: {} })), /The first frame must be a PNG/);
  assert.throws(() => s.runner.run(request({ images: { first: url(png(64, 128)) } })), /The first frame must be 128 × 128/);
  assert.equal(s.events.length, 0);
  const id = s.runner.run(request({ count: 3 }));
  await s.until('result');
  await s.runner.cancel(id);
  await s.until('cancelled');
  assert.equal(s.events.filter((e) => e.type === 'result').length, 1);
  assert.equal(s.made.length, 1);
});

test('a computer without Wan or without FFmpeg says what is missing', async (t) => {
  const none = await setUp(t, { args: [] });
  const { missing } = await none.runner.clipFiles();
  assert.equal(missing.length, 4);
  assert.throws(() => none.runner.run(request()), /ComfyUI has not got Wan 2\.2 I2V A14B/);
  const bare = await setUp(t, { clip: null });
  assert.deepEqual(await bare.runner.clipFiles(), { missing: ['FFmpeg, which writes the clips'] });
  assert.throws(() => bare.runner.run(request()), /FFmpeg is not there/);
});

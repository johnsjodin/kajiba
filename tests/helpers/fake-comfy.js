// A stand-in for ComfyUI, so that no test starts the real one (18 s, a gigabyte, and absent on GitHub's runner). It answers the
// routes Kajiba uses as ComfyUI 0.44 does: /system_stats, /object_info, /prompt (and runs it: progress, a preview picture,
// the pictures, done, all on the websocket to the client that asked), /view, /upload/image, /interrupt, /queue, /free, /internal/folder_paths
// (the LoRA folder is --loras, if given) and /embeddings (lazyneg and lazypos).
// Started as a program: node fake-comfy.js --port 8189 [--delay ms] [--die] [--log file] [--step ms] [--error] [--loras dir] [--models dir]
// [--refuse] [--nopicture] [--late] [--early] [--nowan] [--cache-none]. With --log it writes one line per request, so a test can see what Kajiba asked. --error makes every
// prompt fail. --refuse answers a prompt as ComfyUI does when a value in a picture node's branch is not in its list: node_errors for
// that node, and the rest run (2026-12-09, ComfyUI's Krea 2 template with a LoRA that was not there). --nopicture runs and gives none.
'use strict';
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const zlib = require('zlib');
const Png = require(path.join(__dirname, '..', '..', 'main', 'png.js'));
const Workflow = require(path.join(__dirname, '..', '..', 'main', 'workflow.js'));

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? fallback : args[i + 1] === undefined || args[i + 1].startsWith('--') ? true : args[i + 1];
};
const port = Number(opt('port', 8189)), delay = Number(opt('delay', 0)), log = opt('log', null), step = Number(opt('step', 20));
const failing = !!opt('error', false), loraDir = opt('loras', null), modelDir = opt('models', null), checkpointDir = opt('checkpoints', null), refuse = !!opt('refuse', false), noPicture = !!opt('nopicture', false);
// --late: an interrupt comes too late, and the run ends as if none came (Cancel at the last step). --early: the prompt runs before
// the answer to POST /prompt goes out, as a prompt ComfyUI has all of cached can (codecheck 2026-12-09). It has Wan's nodes and
// files (main/wan.js) unless --nowan; --cache-none is ComfyUI's own option, only noted in the log.
const late = !!opt('late', false), early = !!opt('early', false);

if (log && args.includes('--cache-none')) fs.appendFileSync(log, 'LEAN\n');

const combo = (names) => [names];
// The LoRA lists with any other .safetensors that is in --loras now (one downloaded from the gallery, stage 8b), as ComfyUI reads
// its folders again.
function withLoras() {
  // With --checkpoints the checkpoints are the files in that folder, whatever they are called.
  if (checkpointDir) INFO.CheckpointLoaderSimple = { input: { required: { ckpt_name: combo(fs.readdirSync(checkpointDir)) } } };
  if (!loraDir) return INFO;
  const names = [...new Set(INFO.LoraLoader.input.required.lora_name[0].concat(fs.readdirSync(loraDir).filter((n) => /\.safetensors$/i.test(n))))];
  return { ...INFO, LoraLoaderModelOnly: { input: { required: { lora_name: combo(names) } } }, LoraLoader: { input: { required: { lora_name: combo(names) } } } };
}
const INFO = {
  UNETLoader: { input: { required: { unet_name: combo(['JANK2_v1.0_INT8_CONVROT.safetensors', 'Krea2_Turbo_convrot_int8mixed.safetensors']), weight_dtype: combo(['default']) } } },
  CLIPLoader: { input: { required: { clip_name: combo(['qwen3vl_4b_fp8_scaled.safetensors', 'qwen3vl_8b_int8_convrot.safetensors']), type: combo(['krea2']) } } },
  // The newer form of a list, as ComfyUI gives some: ["COMBO", { options }].
  VAELoader: { input: { required: { vae_name: ['COMBO', { options: ['qwen_image_vae.safetensors', 'flux2-vae.safetensors'] }] } } },
  KSampler: { input: { required: { sampler_name: combo(['euler', 'euler_ancestral', 'dpmpp_2m']), scheduler: combo(['simple', 'normal', 'karras']) } } },
  LoraLoaderModelOnly: { input: { required: { lora_name: combo(['Detailer-KREA2.safetensors', 'WarmLightSlider-KREA2_v1.safetensors']) } } },
  LoraLoader: { input: { required: { lora_name: combo(['Detailer-KREA2.safetensors', 'WarmLightSlider-KREA2_v1.safetensors']) } } },
  CLIPTextEncode: { input: { required: {} } }, ConditioningZeroOut: { input: { required: {} } }, EmptyLatentImage: { input: { required: {} } },
  VAEDecode: { input: { required: {} } }, PreviewImage: { input: { required: {} } }, SaveImage: { input: { required: {} } },
  CheckpointLoaderSimple: { input: { required: { ckpt_name: combo(['waiIllustriousSDXL_v170.safetensors', 'sam3.1_multiplex_fp16.safetensors']) } } },
  // What Refine and Inpaint add (main/derive.js). LoadImage's list is the input folder; an upload to temp is not in it.
  LoadImage: { input: { required: { image: combo(['example.png']) } } }, LoadImageMask: { input: { required: { image: combo(['example.png']), channel: combo(['alpha', 'red', 'green', 'blue']) } } },
  VAEEncode: { input: { required: {} } }, RepeatLatentBatch: { input: { required: {} } }, SetLatentNoiseMask: { input: { required: {} } },
  SplitSigmasDenoise: { input: { required: {} } }, DifferentialDiffusion: { input: { required: {} } },
  // References (main/derive.js references).
  ImageScaleToTotalPixels: { input: { required: { upscale_method: combo(['nearest-exact', 'bilinear', 'area', 'bicubic', 'lanczos']) } } },
  ReferenceLatent: { input: { required: {} } },
  // ControlNet (main/derive.js control): John's Union promax, its types, and the core's Canny.
  ControlNetLoader: { input: { required: { control_net_name: combo(['xinsir-controlnet-union-sdxl-1.0-promax.safetensors']) } } },
  SetUnionControlNetType: { input: { required: { type: combo(['auto', 'openpose', 'depth', 'hed/pidi/scribble/ted', 'canny/lineart/anime_lineart/mlsd', 'normal', 'segment', 'tile', 'repaint']) } } },
  ControlNetApplyAdvanced: { input: { required: {} } },
  Canny: { input: { required: {} } },
  // Depth (etapp 5e): Depth Anything 3's nodes and its model in geometry_estimation.
  LoadDA3Model: { input: { required: { model_name: combo(['depth_anything_3_mono_large.safetensors']), weight_dtype: combo(['default', 'fp16', 'bf16', 'fp32']) } } },
  DA3Inference: { input: { required: {} } }, DA3Render: { input: { required: {} } },
  // Qwen-Image 2.1 and MOSS edit (etapp 5e): the text nodes that take the references themselves, and MOSS edit's own nodes.
  TextEncodeQwenImage21: { input: { required: {} } }, TextEncodeMOSSImageEdit: { input: { required: { edit_format: combo(['ai-toolkit', 'ai-toolkit (kv_cache off)', 'Moss-Image-Edit']) } } },
  SkipLayerGuidanceDiTSimple: { input: { required: {} } }, EmptyFlux2LatentImage: { input: { required: {} } },
  // What Hires fix adds (main/derive.js hires): the latent upscale's methods, and the upscale models in their folder.
  PrimitiveInt: { input: { required: {} } }, ImageUpscaleWithModel: { input: { required: {} } },
  LatentUpscale: { input: { required: { upscale_method: combo(['nearest-exact', 'bilinear', 'area', 'bicubic', 'bislerp']), crop: combo(['disabled', 'center']) } } },
  ImageScale: { input: { required: { upscale_method: combo(['nearest-exact', 'bilinear', 'area', 'bicubic', 'lanczos']), crop: combo(['disabled', 'center']) } } },
  UpscaleModelLoader: { input: { required: { model_name: combo(['4x_NMKD-Superscale-SP_178000_G.pth', 'OmniSR_X2_DIV2K.safetensors']) } } },
  // Background with a model (main/derive.js background): its models, and the mask as a picture.
  LoadBackgroundRemovalModel: { input: { required: { bg_removal_name: combo(['birefnet.safetensors']) } } },
  RemoveBackground: { input: { required: {} } }, MaskToImage: { input: { required: {} } },
  // The Detailer's finder (main/derive.js detect): the black mask first, then two things found as masks of two boxes, or none when
  // the words say "nothing".
  SAM3_Detect: { input: { required: {} } }, SolidMask: { input: { required: {} } }, ImageBatch: { input: { required: {} } },
  // A small workflow with a node pack's nodes (tests/helpers/pack-workflow.js).
  ...require('./pack-workflow.js').NODES,
  // A node from a pack, as ComfyUI says it (python_module: the folder it was loaded from), which writes a file of its own.
  'Text Save': { input: { required: {} }, output_node: true, python_module: 'custom_nodes.was-node-suite-comfyui' },
};

// Wan 2.2 for Cut's Create (main/wan.js), under the names the files have where they come from.
if (!opt('nowan', false)) {
  const add = (cls, input, ...names) => { INFO[cls].input.required[input] = combo(Workflow.optionsOf(INFO, cls, input).concat(names)); };
  add('CLIPLoader', 'clip_name', 'umt5_xxl_fp8_e4m3fn_scaled.safetensors');
  add('CLIPLoader', 'type', 'wan');
  add('VAELoader', 'vae_name', 'wan_2.1_vae.safetensors');
  add('LoraLoaderModelOnly', 'lora_name', 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors');
  INFO.UnetLoaderGGUF = { input: { required: { unet_name: combo(['Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', 'Wan2.2-I2V-A14B-LowNoise-Q5_K_M.gguf']) } } };
  INFO.KSamplerAdvanced = { input: { required: { sampler_name: combo(['euler']), scheduler: combo(['simple']), add_noise: combo(['enable', 'disable']), return_with_leftover_noise: combo(['disable', 'enable']) } } };
  for (const cls of ['WanImageToVideo', 'WanFirstLastFrameToVideo', 'ModelSamplingSD3']) INFO[cls] = { input: { required: {} } };
}

// A PNG in one colour, so that each picture is a real one: 2 × 2, or the size the graph's latent has, as ComfyUI's are. With a
// shape, a mask through MaskToImage: white in the box [x0, y0, x1, y1] (parts of the width and height) and black elsewhere.
// RemoveBackground's is the left half; SAM3_Detect's two are SHAPES.
const SHAPES = { half: [0, 0, 0.5, 1], none: [0, 0, 0, 0], first: [0.125, 0.125, 0.375, 0.375], second: [0.5, 0.5, 0.875, 0.75] };
function picture(colour, width = 2, height = 2, shape = null) {
  const box = shape && SHAPES[shape];
  const white = (x, y) => x >= box[0] * width && x < box[2] * width && y >= box[1] * height && y < box[3] * height;
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(Png.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const row = (y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, (_, x) => (box ? (white(x, y) ? [255, 255, 255] : [0, 0, 0]) : colour)).flat())]);
  const rows = Buffer.concat(Array.from({ length: height }, (_, y) => row(y)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// The websocket, by hand: the handshake and frames from the server, unmasked. What the client sends is not read.
const sockets = new Map();
function frame(opcode, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : (() => {
    const h = Buffer.alloc(10);
    h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2);
    return h;
  })();
  return Buffer.concat([head, payload]);
}
const sendJson = (client, type, data) => { const s = sockets.get(client); if (s) s.write(frame(1, Buffer.from(JSON.stringify({ type, data })))); };
const sendBytes = (client, bytes) => { const s = sockets.get(client); if (s) s.write(frame(2, bytes)); };

const prompts = [];
const sizes = new Map(); // a picture's name: its [width, height]
const masks = new Map(); // a picture that is a mask (RemoveBackground's, SAM3_Detect's): its shape in SHAPES
const uploads = new Map(); // an uploaded picture, as a LoadImage names it ("name [temp]"): its [width, height]
let running = null, interrupted = false, number = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runAll() {
  if (running) return;
  while (prompts.length) {
    const p = (running = prompts.shift());
    interrupted = false;
    const id = p.id, client = p.client;
    sendJson(client, 'execution_start', { prompt_id: id });
    const sampler = Object.values(p.graph).find((n) => n.class_type === 'KSampler');
    const latent = Object.values(p.graph).find((n) => /^Empty\w*LatentImage$/.test(n.class_type));
    // Refine and Inpaint: the picture loaded gives the size, and the batch is RepeatLatentBatch's.
    const loaded = p.graph.kajiba_image; // Bloom's picture, never a reference (kajiba_ref1 and on)
    const ownPicture = Object.values(p.graph).find((n) => uploads.has(n.inputs.image)); // a workflow's own picture
    const repeat = Object.values(p.graph).find((n) => n.class_type === 'RepeatLatentBatch');
    // The steps may come from a value node beside the sampler.
    const stepsIn = sampler && sampler.inputs.steps, steps = Number(Array.isArray(stepsIn) ? p.graph[stepsIn[0]].inputs.value : sampler ? stepsIn : 3);
    // SAM3_Detect: the black mask, then a mask for each of two things found, none when the words say "nothing".
    // With clicks and no words (a spot in Edit, main/derive.js spot): one mask, by where the first click on the thing is: in the
    // picture's left half the first shape, in its right half the second, and in its top four rows nothing (a black mask).
    const sam = Object.values(p.graph).find((n) => n.class_type === 'SAM3_Detect');
    const words = sam && Object.values(p.graph).find((n) => n.class_type === 'CLIPTextEncode');
    const clicked = sam && !words && (JSON.parse(sam.inputs.positive_coords || '[]')[0] || { x: 0, y: 0 });
    const across = loaded ? (uploads.get(loaded.inputs.image) || [2, 2])[0] : 2;
    const found = words ? (/nothing/.test(words.inputs.text) ? ['none'] : ['none', 'first', 'second'])
      : clicked ? [clicked.y < 4 ? 'none' : clicked.x < across / 2 ? 'first' : 'second'] : null;
    // A clip (main/wan.js): two samplers, each counting its own two steps, and then the decoder, which counts too; a picture per frame.
    const video = Object.values(p.graph).find((n) => /^Wan\w*ToVideo$/.test(n.class_type));
    const halves = Object.keys(p.graph).filter((k) => p.graph[k].class_type === 'KSamplerAdvanced').sort((a, b) => p.graph[a].inputs.start_at_step - p.graph[b].inputs.start_at_step);
    const beats = video ? halves.flatMap((node) => [[node, 1, 2], [node, 2, 2]]).concat([['kajiba_decode', 1, 1]]) : Array.from({ length: steps }, (_, i) => ['3', i + 1, steps]);
    const batch = video ? video.inputs.length : found ? found.length : repeat ? Number(repeat.inputs.amount) : latent ? Number(latent.inputs.batch_size) : 1;
    let stopped = false;
    for (const [i, [node, value, max]] of beats.entries()) {
      await sleep(step);
      if (interrupted) { stopped = true; break; }
      sendJson(client, 'progress', { value, max, prompt_id: id, node });
      if (i === 0) sendBytes(client, Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 0, 0, 2]), picture([40, 40, 200])]));
    }
    if (stopped) sendJson(client, 'execution_interrupted', { prompt_id: id, node_id: '3' });
    else if (failing) {
      sendJson(client, 'execution_error', { prompt_id: id, node_id: '3', node_type: 'KSampler', exception_type: 'torch.OutOfMemoryError',
        exception_message: 'Allocation on device \n', traceback: ['  File "nodes.py", line 1, in sample\n', '    raise\n'] });
    }
    else {
      const out = refuse || noPicture ? [] : Object.entries(p.graph).filter(([, n]) => n.class_type === 'PreviewImage' || n.class_type === 'SaveImage');
      for (const [node] of out) {
        const images = Array.from({ length: batch }, () => ({ filename: 'fake_' + String(++number).padStart(5, '0') + '_.png', subfolder: '', type: 'temp' }));
        // Hires fix (main/derive.js hires): its second pass's size.
        const hr = p.graph.kajiba_hr_width && p.graph.kajiba_hr_height && [Number(p.graph.kajiba_hr_width.inputs.value), Number(p.graph.kajiba_hr_height.inputs.value)];
        // Upscale (main/derive.js upscale): the size ImageScale ends at.
        const scale = Object.values(p.graph).find((n) => n.class_type === 'ImageScale' && typeof n.inputs.width === 'number');
        const [w, h] = (video && [video.inputs.width, video.inputs.height]) || hr || (scale && [scale.inputs.width, scale.inputs.height])
          || (loaded || (!latent && ownPicture) ? uploads.get((loaded || ownPicture).inputs.image) || [0, 0] : [latent && Number(latent.inputs.width), latent && Number(latent.inputs.height)]);
        for (const image of images) sizes.set(image.filename, w > 0 && h > 0 ? [w, h] : [2, 2]);
        if (Object.values(p.graph).some((n) => n.class_type === 'RemoveBackground')) for (const image of images) masks.set(image.filename, 'half');
        if (found) images.forEach((image, i) => masks.set(image.filename, found[i]));
        sendJson(client, 'executed', { node, display_node: node, output: { images }, prompt_id: id });
      }
      sendJson(client, 'execution_success', { prompt_id: id });
    }
    sendJson(client, 'executing', { node: null, prompt_id: id });
    running = null;
  }
}

// --die-once <file>: dies the first time (and leaves the file), runs the next time: a ComfyUI that starts on a second try.
const dieOnce = opt('die-once', null);
const diesNow = !!opt('die', false) || (typeof dieOnce === 'string' && !fs.existsSync(dieOnce) && (fs.writeFileSync(dieOnce, 'died'), true));
if (diesNow) {
  setTimeout(() => process.exit(3), delay);
} else {
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(parts), body = raw.toString('utf8');
      const uploading = req.method === 'POST' && req.url === '/upload/image';
      if (log && !uploading) fs.appendFileSync(log, req.method + ' ' + req.url + (body && req.url !== '/prompt' ? ' ' + body : '') + '\n');
      const send = (status, json, type = 'application/json') => {
        res.writeHead(status, { 'Content-Type': type });
        res.end(Buffer.isBuffer(json) ? json : JSON.stringify(json));
      };
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/system_stats') send(200, { system: { comfyui_version: '0.44.0-fake', os: 'nt' }, devices: [] });
      else if (req.method === 'GET' && url.pathname === '/object_info') send(200, withLoras());
      else if (req.method === 'GET' && url.pathname === '/internal/folder_paths') send(200, { loras: loraDir ? [loraDir] : [], checkpoints: checkpointDir ? [checkpointDir] : [], diffusion_models: modelDir ? [modelDir] : [] });
      else if (req.method === 'GET' && url.pathname === '/embeddings') send(200, ['lazyneg', 'lazypos']);
      else if (req.method === 'POST' && url.pathname === '/prompt') {
        const asked = JSON.parse(body);
        if (log) fs.appendFileSync(log, 'GRAPH ' + JSON.stringify(asked.prompt) + ' EXTRA ' + JSON.stringify(asked.extra_data) + '\n');
        const id = crypto.randomUUID();
        prompts.push({ id, client: asked.client_id, graph: asked.prompt });
        const pictureNode = Object.keys(asked.prompt).find((k) => /^(PreviewImage|SaveImage)$/.test(asked.prompt[k].class_type));
        const errors = refuse ? { [pictureNode]: { errors: [{ type: 'value_not_in_list', message: 'Value not in list', details: "lora_name: 'gone.safetensors' not in (list of length 2)" }], dependent_outputs: [pictureNode], class_type: 'PreviewImage' } } : {};
        const answer = { prompt_id: id, number: prompts.length, node_errors: errors };
        if (early) runAll().then(() => send(200, answer));
        else {
          send(200, answer);
          setImmediate(runAll);
        }
      } else if (req.method === 'GET' && url.pathname === '/view') {
        const name = url.searchParams.get('filename'), n = Number((/(\d+)/.exec(name) || [0, 0])[1]);
        send(200, picture([n * 40 % 256, 120, 60], ...(sizes.get(name) || [2, 2]), masks.get(name) || null), 'image/png');
      } else if (req.method === 'POST' && url.pathname === '/interrupt') { if (!late) interrupted = true; send(200, {}); }
      else if (req.method === 'POST' && url.pathname === '/queue') {
        const del = (JSON.parse(body || '{}').delete) || [];
        for (const id of del) { const i = prompts.findIndex((p) => p.id === id); if (i >= 0) prompts.splice(i, 1); }
        send(200, {});
      } else if (uploading) {
        // A picture for Refine or Inpaint: kept as its size (from its IHDR), for the pictures a graph that loads it makes.
        const text = raw.toString('latin1');
        const name = (/filename="([^"]+)"/.exec(text) || [])[1], type = (/name="type"\r\n\r\n([^\r]*)/.exec(text) || [])[1];
        const at = raw.indexOf(Buffer.from([137, 80, 78, 71]));
        if (!name || at < 0) return send(400, { error: 'no image' });
        uploads.set(name + ' [' + type + ']', [raw.readUInt32BE(at + 16), raw.readUInt32BE(at + 20)]);
        if (log) fs.appendFileSync(log, 'UPLOAD ' + name + ' ' + type + ' ' + raw.readUInt32BE(at + 16) + 'x' + raw.readUInt32BE(at + 20) + '\n');
        send(200, { name, subfolder: '', type });
      } else if (req.method === 'POST' && url.pathname === '/free') send(200, {});
      else send(404, { error: 'not in the stand-in: ' + req.url });
    });
  });
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') return socket.destroy();
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    const client = url.searchParams.get('clientId');
    sockets.set(client, socket);
    socket.on('error', () => {});
    socket.on('close', () => { if (sockets.get(client) === socket) sockets.delete(client); });
    sendJson(client, 'status', { status: { exec_info: { queue_remaining: 0 } }, sid: client });
  });
  setTimeout(() => server.listen(port, '127.0.0.1'), delay);
}

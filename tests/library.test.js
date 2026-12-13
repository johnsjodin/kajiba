'use strict';
// Bloom's prompt library (main/library.js): the import from Forge, styles, wildcards and the LoRA info beside each LoRA.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Library = require('../main/library.js');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('Forge\'s styles and wildcard files come over once, and only the .txt files', async (t) => {
  const root = tmp(t), forge = path.join(root, 'forge'), dir = path.join(root, 'settings', 'bloom');
  put(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\nA,"x, {prompt}",\r\nB,,y\r\n');
  const wc = path.join(forge, Library.FORGE_WILDCARDS);
  put(path.join(wc, 'colors.txt'), 'red\nblue\n');
  put(path.join(wc, 'aio', 'pack', 'hair.txt'), '# hair\nlong\n');
  put(path.join(wc, 'aio', 'pack', 'tool.py'), 'print(1)');
  put(path.join(wc, '__MACOSX', 'colors.txt'), 'junk');
  put(path.join(wc, 'aio', '._colors.txt'), 'junk');
  const lib = Library.create({ dir, forge });
  assert.deepEqual(await lib.importForge().then((r) => [r.styles, r.wildcards]), [2, 2]);
  assert.deepEqual(lib.styles().map((s) => s.name), ['A', 'B']);
  assert.deepEqual(lib.wildcard('colors'), ['red', 'blue']);
  assert.deepEqual(lib.wildcard('aio/pack/hair'), ['long']);
  assert.ok(lib.wildcardNames().includes('aio/pack/hair') && lib.wildcardNames().includes('colors'), lib.wildcardNames().join());
  assert.equal(fs.existsSync(path.join(dir, 'wildcards', 'aio', 'pack', 'tool.py')), false);
  assert.equal(fs.existsSync(path.join(dir, 'wildcards', '__MACOSX')), false);
  for (const bad of ['nope', '../styles', 'aio/../colors', 'C:/x', 'a\\b', '']) assert.equal(lib.wildcard(bad), null, bad);
  // Once: a style removed in Forge afterwards is still Bloom's, and a second import does nothing.
  fs.writeFileSync(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\n');
  assert.equal(await lib.importForge(), null);
  assert.equal(lib.styles().length, 2);
});

// codecheck 2026-12-09 (code main 6): a copy that stopped half way left styles.csv, and since it was there every later start took
// the import as done, with some wildcards or none.
test('an import that stopped half way leaves no half folder, and the next start brings what is missing', async (t) => {
  const root = tmp(t), forge = path.join(root, 'forge'), dir = path.join(root, 'settings', 'bloom');
  put(path.join(forge, 'styles.csv'), 'name,prompt,negative_prompt\r\nA,x,\r\n');
  put(path.join(forge, Library.FORGE_WILDCARDS, 'colors.txt'), 'red\n');
  put(path.join(dir, 'wildcards.importing'), 'in the way'); // the wildcards' copy cannot be made
  const lib = Library.create({ dir, forge });
  await assert.rejects(() => lib.importForge());
  assert.equal(fs.existsSync(path.join(dir, 'wildcards')), false, 'no half folder');
  assert.equal(fs.existsSync(path.join(dir, 'imported.json')), false);
  fs.rmSync(path.join(dir, 'wildcards.importing'));
  // Styles made in Bloom since stay as they are; the wildcards come.
  fs.writeFileSync(path.join(dir, 'styles.csv'), 'name,prompt,negative_prompt\r\nMine,y,\r\n');
  assert.deepEqual(await lib.importForge().then((r) => [r.styles, r.wildcards]), [0, 1]);
  assert.deepEqual(lib.styles().map((s) => s.name), ['Mine']);
  assert.deepEqual(lib.wildcard('colors'), ['red']);
  assert.equal(await lib.importForge(), null, 'done is done');
});

test('a new style goes at the end; a taken name, no name or no text is refused', (t) => {
  const dir = path.join(tmp(t), 'bloom');
  const lib = Library.create({ dir, forge: null });
  assert.deepEqual(lib.styles(), []);
  assert.deepEqual(lib.addStyle({ name: 'Warm', prompt: '{prompt}, warm "golden" light', negative: '' }).map((s) => s.prompt), ['{prompt}, warm "golden" light']);
  assert.match(fs.readFileSync(path.join(dir, 'styles.csv'), 'utf8'), /^name,prompt,negative_prompt\r\nWarm,"\{prompt\}, warm ""golden"" light",\r\n$/);
  assert.throws(() => lib.addStyle({ name: 'Warm', prompt: 'x' }), /already a style called Warm/);
  assert.throws(() => lib.addStyle({ name: ' ', prompt: 'x' }), /needs a name/);
  assert.throws(() => lib.addStyle({ name: 'Empty' }), /no text/);

  // Edit styles: changed in its place, renamed, a taken name refused, taken out; the file stays Forge's form.
  lib.addStyle({ name: 'Cold', prompt: 'blue light', negative: 'warm' });
  lib.addStyle({ name: 'Grain', prompt: 'film grain' });
  assert.deepEqual(lib.changeStyle('Cold', { name: 'Icy', prompt: 'icy, blue light', negative: 'warm' }).map((s) => s.name), ['Warm', 'Icy', 'Grain']);
  assert.throws(() => lib.changeStyle('Icy', { name: 'Grain', prompt: 'x' }), /already a style called Grain/);
  assert.throws(() => lib.changeStyle('Gone', { name: 'x', prompt: 'x' }), /no style called Gone/);
  assert.throws(() => lib.changeStyle('Icy', { name: 'Icy' }), /no text/);
  assert.deepEqual(lib.removeStyle('Warm').map((s) => s.name), ['Icy', 'Grain']);
  assert.throws(() => lib.removeStyle('Warm'), /no style called Warm/);
  assert.equal(fs.readFileSync(path.join(dir, 'styles.csv'), 'utf8'), 'name,prompt,negative_prompt\r\nIcy,"icy, blue light",warm\r\nGrain,film grain,\r\n');
  assert.equal(fs.existsSync(path.join(dir, 'styles.csv.new')), false);
});

test('Forge\'s preset as it is now gives the family Bloom starts with; no Forge, no config or a broken one gives none', (t) => {
  const root = tmp(t), forge = path.join(root, 'forge');
  const lib = (f) => Library.create({ dir: path.join(root, 'bloom'), forge: f });
  assert.equal(lib(forge).forgeFamily(), null, 'no config.json');
  put(path.join(forge, 'config.json'), JSON.stringify({ forge_preset: 'moss' }));
  assert.equal(lib(forge).forgeFamily(), 'moss');
  put(path.join(forge, 'config.json'), '{ broken');
  assert.equal(lib(forge).forgeFamily(), null);
  assert.equal(lib(null).forgeFamily(), null);
});

test('a LoRA\'s info is read beside it, in any of ComfyUI\'s LoRA folders; without one it has weight 1 and no family', (t) => {
  const a = tmp(t), b = tmp(t);
  put(path.join(b, 'sub', 'Warm.safetensors'), 'x');
  put(path.join(b, 'sub', 'Warm.json'), JSON.stringify({
    'sd version': 'krea', 'activation text': 'warmlight', 'negative text': 'cold', 'preferred weight': 0.7, notes: 'n',
    civitai_lookup: { base_model: 'Krea 2', model_name: 'Warm Light', model_id: 5, version_id: 6, trained_words: ['warm light', 7, ' '] },
    lora_info: { trained_words: ['golden'] },
  }));
  put(path.join(b, 'sub', 'Warm.preview.jpg'), 'jpg');
  put(path.join(a, 'Bare.safetensors'), 'x');
  put(path.join(a, 'Xl.safetensors'), 'x');
  put(path.join(a, 'Xl.json'), JSON.stringify({ civitai_lookup: { base_model: 'Illustrious' } }));
  put(path.join(a, 'Odd.safetensors'), 'x');
  put(path.join(a, 'Odd.json'), JSON.stringify({ civitai_lookup: { model_id: '5/../x' } }));
  const list = Library.loraList([a, b], ['sub\\Warm.safetensors', 'Bare.safetensors', 'Xl.safetensors', 'Odd.safetensors'], 'krea2');
  const { added, ...rest } = list[0];
  assert.deepEqual(rest, {
    name: 'sub\\Warm.safetensors', stem: 'Warm', title: 'Warm Light', base: 'Krea 2', family: 'krea2', trained: ['warm light', 'golden'], activation: 'warmlight',
    negative: 'cold', weight: 0.7, notes: 'n', label: 'Krea 2', fits: true, civitai: 'https://civitai.com/models/5?modelVersionId=6',
    looked: '', due: true, families: ['krea2'],
  });
  assert.deepEqual([list[1].families, list[2].families], [null, ['illustrious']], 'not known: never hidden');
  assert.equal(added, fs.statSync(path.join(b, 'sub', 'Warm.safetensors')).mtimeMs, 'when its file came, for Newest');
  assert.equal(list[3].civitai, '', 'only whole numbers make the address');
  assert.deepEqual([list[1].weight, list[1].family, list[1].fits], [1, null, true]);
  assert.deepEqual([list[2].label, list[2].fits], ['Illustrious and NoobAI', false]);
  assert.equal(Library.loraPicture([a, b], 'sub\\Warm.safetensors'), 'data:image/jpeg;base64,' + Buffer.from('jpg').toString('base64'));
  assert.equal(Library.loraPicture([a, b], 'Bare.safetensors'), null);
  assert.equal(Library.loraInfo([a], '..\\x.safetensors').weight, 1, 'no way out of the folder');
  // A very long trigger text is read only as far as a row could choose from it (security review 2026-12-11, S2).
  fs.writeFileSync(path.join(a, 'Long.safetensors'), 'x');
  fs.writeFileSync(path.join(a, 'Long.json'), JSON.stringify({ 'activation text': 'w, '.repeat(100000), 'negative text': 'n'.repeat(100000) }));
  const long = Library.loraInfo([a], 'Long.safetensors');
  assert.deepEqual([long.activation.length, long.negative.length], [200 * 202, 200 * 202]);
  // Find on Civitai: one without a .json is due; one whose .json does not read, or is not fields, is never looked up over.
  put(path.join(a, 'Broken.safetensors'), 'x');
  put(path.join(a, 'Broken.json'), '{ not json');
  put(path.join(a, 'List.safetensors'), 'x');
  put(path.join(a, 'List.json'), '[1]');
  const due = Library.loraList([a], ['Bare.safetensors', 'Broken.safetensors', 'List.safetensors'], 'krea2').map((e) => [e.due, e.weight]);
  assert.deepEqual(due, [[true, 1], [false, 1], [false, 1]]);
});

// John 2026-12-10: Krea 2's workflow lists Krea 2's models. A model's .json is LoRA Info's, as a LoRA's is.
test('each model file ComfyUI lists has the family its info file says, or null', (t) => {
  const a = tmp(t);
  put(path.join(a, 'Krea2_Turbo.safetensors'), 'x');
  put(path.join(a, 'Krea2_Turbo.json'), JSON.stringify({ civitai_lookup: { base_model: 'Krea 2 Turbo' } }));
  put(path.join(a, 'noob.safetensors'), 'x');
  put(path.join(a, 'noob.json'), JSON.stringify({ civitai_lookup: { base_model: 'NoobAI' } }));
  put(path.join(a, 'klein-9b.gguf'), 'x');
  assert.deepEqual(Library.modelFamilies([a], ['Krea2_Turbo.safetensors', 'noob.safetensors', 'klein-9b.gguf', '..\\x.safetensors']),
    { 'Krea2_Turbo.safetensors': 'krea2', 'noob.safetensors': 'illustrious', 'klein-9b.gguf': null, '..\\x.safetensors': null });
});

// John 2026-12-13: the two Wan 2.2 models, which Civitai does not know, stood under Flux.2 Klein.
test('a checkpoint is a finder by what its file holds, as ComfyUI knows SAM 3; one that cannot be read goes by its name', (t) => {
  const dir = tmp(t);
  const model = (name, tensor, cut = 0) => {
    const head = Buffer.from(JSON.stringify({ __metadata__: {}, [tensor]: { dtype: 'F16', shape: [1], data_offsets: [0, 2] } })), len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(head.length));
    put(path.join(dir, name), Buffer.concat([len, head, Buffer.alloc(2)]).subarray(0, 8 + head.length + 2 - cut));
  };
  const SAM = 'detector.backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight', UNET = 'model.diffusion_model.input_blocks.0.0.weight';
  model('sam1_dreamy.safetensors', UNET);
  model('finder.safetensors', SAM);
  model('sam3_cut.safetensors', SAM, 40);
  put(path.join(dir, 'sam3.pt'), 'x');
  const is = (name) => Library.isFinder([dir], name);
  assert.deepEqual(['sam1_dreamy.safetensors', 'finder.safetensors'].map(is), [false, true], 'the file, not the name');
  assert.deepEqual(['sam3_cut.safetensors', 'sam3.pt', 'sam3.1_gone.safetensors', 'sdxl_gone.safetensors'].map(is), [true, true, true, false], 'the name');
  // Another file put under the name is read anew.
  model('finder.safetensors', UNET + '.longer');
  assert.equal(is('finder.safetensors'), false);
});

// John 2026-12-13: the int8 file of Qwen-Image 2.1, which Civitai calls "Qwen 2", stood in every workflow's Model list.
test('a .safetensors file says its family by its tensors when its info file says none that is known', (t) => {
  const a = tmp(t);
  const model = (name, tensors, base) => {
    const head = Buffer.from(JSON.stringify({ __metadata__: { format: 'pt' }, ...tensors })), len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(head.length));
    put(path.join(a, name + '.safetensors'), Buffer.concat([len, head]));
    if (base) put(path.join(a, name + '.json'), JSON.stringify({ civitai_lookup: { base_model: base } }));
  };
  const XL = { 'model.diffusion_model.label_emb.0.0.weight': { shape: [1280, 2816] } };
  model('qwen', { 'transformer_blocks.0.img_mlp.gate_up.weight': { shape: [12288, 4096] } }, 'Qwen 2');
  model('merge', XL);
  model('wai', XL, 'Illustrious');
  model('sound', { 'transformer.rotary_pos_emb.inv_freq': { shape: [16] } });
  model('odd', { broken: null });
  put(path.join(a, 'cut.safetensors'), 'x');
  const names = ['qwen', 'merge', 'wai', 'sound', 'odd', 'cut', 'gone'].map((n) => n + '.safetensors');
  const families = (workflow) => Object.values(Library.modelFamilies([a], names, workflow));
  assert.deepEqual(families('krea2'), ['qwen21', 'xl', 'illustrious', 'nopicture', null, null, null]);
  // Which of SDXL's kinds it is cannot be read, so it is in the list of each as one that is not known.
  for (const kind of ['sdxl', 'illustrious', 'pony']) assert.equal(families(kind)[1], null, kind);
  assert.deepEqual(Library.modelList([a], names.slice(0, 4)).map((e) => [e.label, e.families]),
    [['Qwen 2.1', ['qwen21']], ['SDXL (any kind)', ['illustrious', 'pony', 'sdxl']], ['Illustrious and NoobAI', ['illustrious']], ['Sound or 3D', []]]);
  assert.deepEqual(Library.loraList([a], names.slice(0, 2), 'pony').map((e) => e.fits), [false, true]);
});

test('a GGUF file says its family itself when its info file does not: its architecture, or its tensors where that is more than one', (t) => {
  const a = tmp(t);
  const text = (s) => { const n = Buffer.alloc(8); n.writeBigUInt64LE(BigInt(s.length)); return Buffer.concat([n, Buffer.from(s)]); };
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const file = (keys, tensors = []) => Buffer.concat([Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(keys.length), ...keys, ...tensors]);
  const gguf = (...keys) => file(keys);
  const tensor = (name, ...shape) => Buffer.concat([text(name), u32(shape.length), ...shape.map(u64), u32(0), u64(0)]);
  const KLEIN = tensor('double_stream_modulation_img.lin.weight', 4096, 24576);
  const arch = (name) => Buffer.concat([text('general.architecture'), u32(8), text(name)]);
  const files = {
    'Wan.gguf': gguf(arch('wan')), 'later.gguf': gguf(Buffer.concat([text('general.file_type'), u32(4), u32(17)]), arch('krea2')), 'klein.gguf': gguf(arch('flux')),
    'long.gguf': gguf(Buffer.alloc(8, 255)), 'short.gguf': Buffer.from('GG'), 'array.gguf': gguf(Buffer.concat([text('tokens'), u32(9), u32(8), u64(2), text('a'), text('bc')]), Buffer.concat([text('sizes'), u32(9), u32(4), u64(2), u32(1), u32(2)]), arch('wan')),
    'flux2.gguf': file([arch('flux')], [tensor('img_in.weight', 128, 4096), KLEIN]), 'fluxcut.gguf': file([arch('flux')], [KLEIN, text('no more')]), 'kind.gguf': gguf(Buffer.concat([text('odd'), u32(77)]), arch('wan')), 'proto.gguf': gguf(arch('constructor')), 'named.gguf': gguf(arch('wan')),
  };
  for (const [name, bytes] of Object.entries(files)) put(path.join(a, name), bytes);
  put(path.join(a, 'Wan.json'), JSON.stringify({ civitai_lookup: { status: 'not_found' } }));
  put(path.join(a, 'named.json'), JSON.stringify({ civitai_lookup: { base_model: 'Anima' } }));
  assert.deepEqual(Library.modelFamilies([a], Object.keys(files)),
    { 'Wan.gguf': 'wan', 'later.gguf': 'krea2', 'klein.gguf': null, 'long.gguf': null, 'short.gguf': null, 'array.gguf': 'wan', 'flux2.gguf': 'klein', 'fluxcut.gguf': 'klein', 'kind.gguf': null, 'proto.gguf': null, 'named.gguf': 'anima' });
  // The header is read once, and again when the file is another.
  const open = fs.openSync;
  let opened = 0;
  fs.openSync = (...args) => { if (/Wan\.gguf$/.test(String(args[0])) && args[1] === 'r') opened++; return open(...args); };
  t.after(() => { fs.openSync = open; });
  assert.equal(Library.modelFamilies([a], ['Wan.gguf'])['Wan.gguf'], 'wan');
  assert.equal(opened, 0);
  put(path.join(a, 'Wan.gguf'), Buffer.concat([gguf(arch('krea2')), Buffer.alloc(9)]));
  assert.equal(Library.modelFamilies([a], ['Wan.gguf'])['Wan.gguf'], 'krea2');
  put(path.join(a, 'Wan.gguf'), gguf(arch('wan')));
  const [entry] = Library.modelList([a], ['Wan.gguf']);
  assert.deepEqual([entry.family, entry.label, entry.families], ['wan', 'Wan (video)', ['wan']], 'in the gallery too');
});

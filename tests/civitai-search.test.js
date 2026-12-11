// main/civitai-search.js: the gallery's search on Civitai (stage 8b), and where a download goes.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const S = require('../main/civitai-search.js');

const ENUMS = ['SD 1.5', 'SDXL 1.0', 'SDXL Lightning', 'Pony', 'Illustrious', 'NoobAI', 'Krea 2', 'Flux.1 D'];

test('a family is searched with Civitai\'s own names for its bases and its parent\'s; all families with none', () => {
  assert.deepStrictEqual(S.familyBases('illustrious', ENUMS), ['SDXL 1.0', 'SDXL Lightning', 'Illustrious', 'NoobAI']);
  assert.deepStrictEqual(S.familyBases('krea2', ENUMS), ['Krea 2']);
  assert.deepStrictEqual(S.familyBases('all', ENUMS), []);
  // Civitai's list has none of the family's: the search cannot be narrowed.
  assert.strictEqual(S.familyBases('moss', ENUMS), null);
});

test('a search asks for every model, mature ones too, of the tab\'s types, in Civitai\'s order', () => {
  const p = new URLSearchParams(S.searchPath({ tab: 'loras', query: '  cat ears ', sort: 'newest', bases: ['Pony', 'SDXL 1.0'], cursor: 'abc' }).split('?')[1]);
  assert.deepStrictEqual(p.getAll('types'), ['LORA', 'LoCon', 'DoRA']);
  assert.strictEqual(p.get('nsfw'), 'true');
  assert.strictEqual(p.get('sort'), 'Newest');
  assert.strictEqual(p.get('query'), 'cat ears');
  assert.deepStrictEqual(p.getAll('baseModels'), ['Pony', 'SDXL 1.0']);
  assert.strictEqual(p.get('cursor'), 'abc');
  const q = new URLSearchParams(S.searchPath({ tab: 'models', query: '', sort: 'whatever' }).split('?')[1]);
  assert.deepStrictEqual(q.getAll('types'), ['Checkpoint']);
  assert.strictEqual(q.get('sort'), 'Most Downloaded'); // an order Civitai does not have would be a 400
  assert.strictEqual(q.has('query'), false);
  assert.strictEqual(q.has('baseModels'), false);
});

const version = (over = {}) => ({
  id: 11, name: 'v2', baseModel: 'Illustrious', publishedAt: '2026-12-01T00:00:00Z', trainedWords: ['catgirl', '<lora:x:1>'],
  files: [{ name: 'extra.zip', type: 'Training Data' }, { name: 'cat.safetensors', type: 'Model', primary: true, sizeKB: 1024 }],
  images: [{ type: 'image', url: 'https://image.civitai.com/a/original=true/r.jpeg', nsfwLevel: 4 }, { type: 'image', url: 'https://image.civitai.com/a/original=true/pg.jpeg', nsfwLevel: 1 }],
  ...over,
});

test('a card shows a safe picture when the version has one, else another; never a video', () => {
  assert.strictEqual(S.versionOf(version()).picture, 'https://image.civitai.com/a/width=450/pg.jpeg');
  assert.strictEqual(S.versionOf(version({ images: [{ type: 'image', url: 'https://image.civitai.com/a/original=true/r.jpeg', nsfwLevel: 8 }] })).picture,
    'https://image.civitai.com/a/width=450/r.jpeg');
  assert.strictEqual(S.versionOf(version({ images: [{ type: 'video', url: 'v.mp4', nsfwLevel: 1 }] })).picture, null);
});

test('a version: its primary model file, its family and its trigger words', () => {
  const v = S.versionOf(version());
  assert.deepStrictEqual(v.file, { name: 'cat.safetensors', sizeKB: 1024, safe: true });
  assert.strictEqual(v.family, 'illustrious');
  assert.deepStrictEqual(v.families, ['illustrious']);
  assert.deepStrictEqual(v.words, ['catgirl']);
  assert.strictEqual(S.versionOf(version({ files: [{ name: 'x.zip', type: 'Training Data' }] })), null);
  assert.strictEqual(S.versionOf(version({ files: [{ name: 'old.ckpt', type: 'Model' }] })).file.safe, false);
});

test('an answer becomes cards and the next page\'s cursor; a model without a model file is left out', () => {
  const page = S.pageOf({
    items: [
      { id: 1, name: 'Cat', type: 'LORA', creator: { username: 'neko' }, stats: { downloadCount: 5 }, modelVersions: [version()] },
      { id: 2, name: 'Empty', modelVersions: [version({ files: [] })] },
      'junk',
    ],
    metadata: { nextCursor: '2|30' },
  });
  assert.deepStrictEqual(page.hits.map((h) => [h.id, h.name, h.creator, h.downloads, h.versions.length]), [[1, 'Cat', 'neko', 5, 1]]);
  assert.strictEqual(page.next, '2|30');
  assert.strictEqual(S.pageOf({ items: [] }).next, null);
});

test('a download goes into the folder for its kind, Forge\'s first', () => {
  assert.strictEqual(S.folderKind('loras', 'krea2'), 'loras');
  assert.strictEqual(S.folderKind('models', 'illustrious'), 'checkpoints');
  assert.strictEqual(S.folderKind('models', null), 'checkpoints');
  assert.strictEqual(S.folderKind('models', 'krea2'), 'diffusion_models');
  const comfy = path.join('C:', 'AI', 'ComfyUI', 'ComfyUI', 'models', 'loras'), forge = path.join('C:', 'AI', 'ForgeNeo');
  assert.strictEqual(S.targetFolder([comfy, path.join(forge, 'models', 'Lora')], forge), path.join(forge, 'models', 'Lora'));
  assert.strictEqual(S.targetFolder([comfy], forge), comfy);
  assert.strictEqual(S.targetFolder([comfy, path.join('C:', 'AI', 'ForgeNeoOld', 'x')], forge), comfy); // a name that only begins alike is not under it
  assert.strictEqual(S.targetFolder([], forge), null);
});

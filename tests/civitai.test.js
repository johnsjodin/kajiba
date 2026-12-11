// main/civitai.js: LoRA Info's rules (its tests in sd-forge-lora-info/tests/test_civitai.py, test_store.py, test_scanner.py), on
// Civitai's own answers for Eve_illustrious and Nivis (tests/fixtures/civitai, saved by LoRA Info 2026-11-05).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Civitai = require('../main/civitai.js');

const fixture = (name) => require('./fixtures/civitai/' + name + '.json');

test('base models become Forge\'s presets and checkpoint versions', () => {
  assert.strictEqual(Civitai.sdVersion('Illustrious'), 'xl');
  assert.strictEqual(Civitai.sdVersion(' Krea 2 '), 'krea');
  assert.strictEqual(Civitai.sdVersion('Flux.1 D'), 'Unknown');
  assert.strictEqual(Civitai.sdVersion(null), 'Unknown');
  assert.strictEqual(Civitai.sdVersionStr('SD 1.5'), 'SdVersion.SD1');
  assert.strictEqual(Civitai.sdVersionStr('Pony'), 'SdVersion.SDXL');
  assert.strictEqual(Civitai.sdVersionStr('Flux.1 D'), 'SdVersion.Flux');
  assert.strictEqual(Civitai.sdVersionStr('Krea 2'), 'SdVersion.Unknown');
});

test('trigger words: joined, or the first of alternative prompts, and never a <lora:> tag', () => {
  assert.strictEqual(Civitai.activationText(['eve', ' stellar blade ', '']), 'eve, stellar blade');
  assert.strictEqual(Civitai.activationText(['red dress, hat,', 'blue suit, tie']), 'red dress, hat');
  assert.strictEqual(Civitai.activationText(['<lora:eve:0.8> eve', '<lora:' + 'x'.repeat(400), 7]), 'eve');
  assert.strictEqual(Civitai.activationText(undefined), '');
});

test('HTML descriptions become plain text with paragraphs and list items', () => {
  assert.strictEqual(Civitai.htmlToText('<p>One &amp; two</p><p>Three<br>four</p>'), 'One & two\n\nThree\nfour');
  assert.strictEqual(Civitai.htmlToText('<ul><li><p>a</p></li><li><p>b</p></li></ul><p>after</p>'), '- a\n- b\n\nafter');
  assert.strictEqual(Civitai.htmlToText('<p>x&nbsp;y &#8212; &#x2014;</p><script>alert(1)</script><!-- c -->z'), 'x y — —\n\nz');
  assert.strictEqual(Civitai.htmlToText('a < b, &unknown; ok'), 'a < b, &unknown; ok');
  assert.strictEqual(Civitai.htmlToText(''), '');
  assert.strictEqual(Civitai.htmlToText(null), '');
  // A long run of spaces is no slower than its length (Python's quadratic regex was replaced for it).
  const t = Date.now();
  Civitai.htmlToText('<p>' + ' '.repeat(200000) + 'x</p>');
  assert.ok(Date.now() - t < 500);
  // Nor are unclosed tags (7.5 s for these before), and a description past the most read is cut.
  for (const hostile of ['<script '.repeat(40000), '<a'.repeat(40000), '<p x="'.repeat(40000)]) {
    const s = Date.now();
    Civitai.htmlToText(hostile);
    assert.ok(Date.now() - s < 500, hostile.slice(0, 8) + ': ' + (Date.now() - s) + ' ms');
  }
  assert.strictEqual(Civitai.htmlToText('<b>a</b>' + 'x'.repeat(300000)).length, 200000 - '<b></b>'.length);
});

test('the preview is the first PG picture, else the first picture; never a video', () => {
  const images = [{ type: 'video', url: 'v', nsfwLevel: 1 }, { type: 'image', url: 'r', nsfwLevel: 4 }, { type: 'image', url: 'pg', nsfwLevel: 1 }];
  assert.strictEqual(Civitai.pickPreview(images).url, 'pg');
  assert.strictEqual(Civitai.pickPreview(images.slice(0, 2)).url, 'r');
  assert.strictEqual(Civitai.pickPreview([{ type: 'video', url: 'v' }]), null);
  // Civitai's image list writes the level as a word: 'None' is PG.
  assert.strictEqual(Civitai.pickPreview([{ type: 'image', url: 'x', nsfwLevel: 'X' }, { type: 'image', url: 'safe', nsfwLevel: 'None' }]).url, 'safe');
  assert.strictEqual(Civitai.pickPreview(null), null);
  assert.strictEqual(Civitai.sizedImageUrl('https://image.civitai.com/a/b/original=true/1.jpeg', 512), 'https://image.civitai.com/a/b/width=512/1.jpeg');
  assert.strictEqual(Civitai.sizedImageUrl('https://image.civitai.com/a/b/width=1024/1.jpeg', 512), 'https://image.civitai.com/a/b/width=512/1.jpeg');
});

test('a LoRA found on Civitai: Forge\'s fields and the record, as LoRA Info writes them', () => {
  const { fields, record } = Civitai.annotation(fixture('Eve_illustrious.by-hash'), fixture('Eve_illustrious.model'), 'lora');
  assert.strictEqual(fields['sd version'], 'xl');
  assert.strictEqual(fields.description, 'Illustrious · Eve | Stellar Blade');
  assert.strictEqual(fields['activation text'], 'Eve \\(stellar blade\\)');
  assert.ok(!('preferred weight' in fields));
  assert.ok(!fields.notes.includes('<'));
  assert.strictEqual(record.model_id, 2526937);
  assert.strictEqual(record.version_id, 2839978);
  assert.strictEqual(record.base_model, 'Illustrious');
  assert.strictEqual(record.trained_words.length, 11);
  assert.ok(record.versions.length >= 1 && record.versions.every((v) => Number.isInteger(v.id)));
  assert.strictEqual(Civitai.pageOf(record), 'https://civitai.com/models/2526937?modelVersionId=2839978');
  // A name with HTML in it reaches Forge's card without it (Forge reads the description as HTML when a setting says so).
  assert.strictEqual(Civitai.cardDescription('SDXL 1.0', '<img src=x onerror=alert(1)>Cat'), 'SDXL 1.0 · img src=x onerror=alert(1)Cat');
});

test('a checkpoint has sd_version_str and no trigger words; without the model page the version says the name', () => {
  const { fields, record } = Civitai.annotation(fixture('Eve_illustrious.by-hash'), null, 'checkpoint');
  assert.deepStrictEqual(Object.keys(fields).sort(), ['description', 'notes', 'sd_version_str']);
  assert.strictEqual(fields.sd_version_str, 'SdVersion.SDXL');
  assert.ok(!('versions' in record));
  assert.strictEqual(record.model_name, 'Eve | Stellar Blade');
});

test('merge fills only empty fields, keeps unknown keys, and moves the old record name', () => {
  const existing = { 'activation text': 'mine', 'sd version': 'Unknown', notes: '  ', 'preferred weight': 0, own: 1, lora_info: { status: 'x' } };
  const merged = Civitai.merge(existing, { 'activation text': 'theirs', 'sd version': 'xl', notes: 'n', description: '' }, { status: 'found' });
  assert.strictEqual(merged['activation text'], 'mine');
  assert.strictEqual(merged['sd version'], 'xl');
  assert.strictEqual(merged.notes, 'n');
  assert.ok(!('description' in merged));
  assert.strictEqual(merged.own, 1);
  assert.ok(!('lora_info' in merged));
  assert.deepStrictEqual(merged.civitai_lookup, { schema: 1, status: 'found' });
  assert.strictEqual(existing.civitai_lookup, undefined, 'the existing object is not changed');
  assert.ok(Civitai.isEmpty('preferred weight', 0) && !Civitai.isEmpty('preferred weight', 0.7));
  assert.deepStrictEqual(Civitai.recordOf({ lora_info: { status: 'found' } }), { status: 'found' });
  assert.strictEqual(Civitai.recordOf({ civitai_lookup: [] }), null);
});

test('a lookup is due for a new or changed file, and for one not found a month ago; never for one found or linked', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  assert.ok(Civitai.needsLookup(null, 1, now));
  assert.ok(Civitai.needsLookup({ status: 'found', file_mtime: 1 }, 2, now));
  assert.ok(!Civitai.needsLookup({ status: 'found', file_mtime: 1 }, 1, now));
  assert.ok(!Civitai.needsLookup({ status: 'linked', file_mtime: 1 }, 1, now));
  assert.ok(!Civitai.needsLookup({ status: 'not_found', file_mtime: 1, checked: '2026-11-20T12:00:00+00:00' }, 1, now));
  assert.ok(Civitai.needsLookup({ status: 'not_found', file_mtime: 1, checked: '2026-11-10T12:00:00+00:00' }, 1, now));
  assert.ok(Civitai.needsLookup({ status: 'not_found', file_mtime: 1, checked: 'later' }, 1, now));
});

test('times as Python writes and reads them', () => {
  assert.strictEqual(Civitai.isoTime(Date.parse('2026-11-21T20:00:24.987Z')), '2026-11-21T20:00:24+00:00');
  // Python's st_mtime: seconds + nanoseconds * 1e-9, as a double.
  assert.strictEqual(Civitai.fileTime({ mtimeNs: 1793959622878755800n }), 1793959622 + 878755800 * 1e-9);
});

test('an AutoV1 hit counts only when a model file of the version has the size', () => {
  const version = { files: [{ type: 'Training Data', sizeKB: 10 }, { type: 'Model', sizeKB: 1000 }] };
  assert.ok(Civitai.sizeMatches(version, 1000 * 1024 + 2000));
  assert.ok(!Civitai.sizeMatches(version, 1000 * 1024 + 3000));
  assert.ok(!Civitai.sizeMatches(version, 10 * 1024));
  assert.ok(!Civitai.sizeMatches(null, 0));
});

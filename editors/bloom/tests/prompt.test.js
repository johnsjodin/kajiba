'use strict';
// The prompt Bloom sends (src/prompt.js): styles, LoRA tags and trigger words, wildcards, variants and embeddings.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/prompt.js');

const STYLES_CSV = '﻿name,prompt,negative_prompt\r\n'
  + 'IL quality,"masterpiece, best quality, {prompt}",\r\n'
  + 'IL negative,,"worst quality, low quality"\r\n'
  + 'Photo cinematic,"cinematic still, ""film"" grain",\r\n';

test('styles.csv reads as Forge writes it, quotes and all, and a style goes where {prompt} is or after it', () => {
  const styles = P.readStyles(STYLES_CSV);
  assert.deepEqual(styles.map((s) => s.name), ['IL quality', 'IL negative', 'Photo cinematic']);
  assert.equal(styles[2].prompt, 'cinematic still, "film" grain');
  assert.equal(P.mergeStyle(styles[0].prompt, 'a fox'), 'masterpiece, best quality, a fox');
  assert.equal(P.mergeStyle(styles[2].prompt, 'a fox'), 'a fox, cinematic still, "film" grain');
  assert.equal(P.mergeStyle('', 'a fox'), 'a fox');
  assert.equal(P.csvRow(['New', 'a, "b"', '']), 'New,"a, ""b""",');
  assert.deepEqual(P.readStyles(STYLES_CSV + P.csvRow(['New', 'a, "b"', 'c']) + '\r\n').at(-1), { name: 'New', prompt: 'a, "b"', negative: 'c' });
});

test('trigger words go after the prompt one by one: those it has already are not added again', () => {
  assert.equal(P.withWords('a fox', 'detailtrig, sharp'), 'a fox, detailtrig, sharp');
  assert.equal(P.withWords('a fox, sharp', 'detailtrig, sharp'), 'a fox, sharp, detailtrig');
  assert.equal(P.withWords('a fox, detailtrig, sharp', 'detailtrig, sharp'), 'a fox, detailtrig, sharp');
  assert.equal(P.withWords('', ' x, , x '), 'x');
  assert.equal(P.withWords('a fox', ''), 'a fox');
});

test('LoRA tags come out of the text with their weights; one in another form stays and is named', () => {
  assert.deepEqual(P.loraTags('a fox, <lora:Detailer-KREA2:0.6>, at dusk <lora:DC Vast Expanse [Krea2] v1:-1.5>'), {
    text: 'a fox, at dusk', tags: [{ stem: 'Detailer-KREA2', weight: 0.6 }, { stem: 'DC Vast Expanse [Krea2] v1', weight: -1.5 }], odd: [],
  });
  assert.deepEqual(P.loraTags('x <lora:a> <lora:b:1:te=0.5>').odd, ['<lora:a>', '<lora:b:1:te=0.5>']);
  assert.equal(P.fileFor('detailer-krea2', ['sub\\Detailer-KREA2.safetensors', 'Other.safetensors']), 'sub\\Detailer-KREA2.safetensors');
});

test('Take from prompt moves the tags into rows with their weights and the trigger words out once, as LoRA Picker does', () => {
  const files = { 'Detailer-KREA2': 'Detailer-KREA2.safetensors', DCVST: 'sub\\DCVST.safetensors' };
  const words = { 'sub\\DCVST.safetensors': 'DCVSTEXP.' };
  const got = P.takeFromPrompt(
    'DCVSTEXP., a fox <lora:DCVST:0.8>, at dusk <lora:Gone:1> <lora:x> <lora:Detailer-KREA2:-0.5>\nsecond line, DCVSTEXP.',
    [{ name: 'Detailer-KREA2.safetensors', weight: 1, on: false }],
    (stem) => files[stem] || null, (file) => words[file],
  );
  assert.equal(got.prompt, 'a fox, at dusk <lora:Gone:1> <lora:x>\nsecond line, DCVSTEXP.', 'the words go once; the line not touched stays');
  assert.deepEqual(got.rows, [{ name: 'Detailer-KREA2.safetensors', weight: -0.5, on: false }, { name: 'sub\\DCVST.safetensors', weight: 0.8, on: true }]);
  assert.deepEqual([got.taken, got.missing, got.unreadable], [['sub\\DCVST.safetensors'], ['Gone'], ['<lora:x>']]);
  assert.equal(P.takeFromPrompt('no tags\n\n  here', [], () => null, () => '').prompt, 'no tags\n\n  here', 'nothing to take: as written');
});

// codecheck 2026-12-09 (security 4): ten wildcards where each line names the next six times made 20 million characters in 1.5 s, and
// eight times ran the main process out of memory. A prompt is refused once its wildcards make it too long.
test('wildcards that multiply are refused before the prompt grows past its limit', () => {
  const files = {};
  for (let i = 0; i < 8; i++) files['w' + i] = [Array(8).fill('__w' + (i + 1) + '__').join(' ')];
  files.w8 = ['leaf']; // 8^8 leaves, within the depth limit
  const t0 = Date.now();
  assert.throws(() => P.expand('__w0__', (n) => files[n] || null, P.seeded(1)), /The wildcards make the prompt longer than 100000 characters/);
  assert.ok(Date.now() - t0 < 1000, 'stopped at once, took ' + (Date.now() - t0) + ' ms');
  const ok = { a: ['__b__ __b__'], b: ['{red|blue}'] };
  assert.match(P.expand('__a__', (n) => ok[n] || null, P.seeded(1)), /^(red|blue) (red|blue)$/, 'a small tree still expands');
});

test('wildcards and variants follow the seed, nest, and refuse a name that is not there or a loop', () => {
  const files = { colour: ['red', 'blue', 'green'], animal: ['{small|large} __colour__ fox'], loop: ['__loop__'], empty: [] };
  const lines = (name) => files[name] || null;
  const a = P.expand('a __animal__ at {dusk|dawn}', lines, P.seeded(7));
  assert.equal(P.expand('a __animal__ at {dusk|dawn}', lines, P.seeded(7)), a, 'the same seed, the same lines');
  assert.match(a, /^a (small|large) (red|blue|green) fox at (dusk|dawn)$/);
  const seen = new Set(Array.from({ length: 40 }, (_, s) => P.expand('__colour__', lines, P.seeded(s))));
  assert.deepEqual([...seen].sort(), ['blue', 'green', 'red'], 'every line can come');
  assert.throws(() => P.expand('__nope__', lines, P.seeded(1)), /no wildcard called nope/);
  assert.throws(() => P.expand('__loop__', lines, P.seeded(1)), /loop/);
  assert.throws(() => P.expand('__empty__', lines, P.seeded(1)), /has no lines/);
  assert.equal(P.expand('snake_case __ and {open', lines, P.seeded(1)), 'snake_case __ and {open', 'what is no wildcard is left');
  const count = (text) => {
    const n = {};
    for (let s = 0; s < 400; s++) { const got = P.expand(text, lines, P.seeded(s)); n[got] = (n[got] || 0) + 1; }
    return n;
  };
  const weighted = count('{3::a|1::b}');
  assert.ok(weighted.a > 2 * weighted.b && weighted.b > 0, 'weighted: ' + JSON.stringify(weighted));
  assert.deepEqual(Object.keys(count('{2$$a|b}')).sort(), ['a, b', 'b, a'], 'two different ones');
  assert.deepEqual(Object.keys(count('{2$$ and $$x|x}')), ['x and x']);
  const range = Object.keys(count('{1-2$$p|q}')).sort();
  assert.deepEqual(range, ['p', 'p, q', 'q', 'q, p']);
  assert.deepEqual(P.wildcardLines('﻿red\r\n# a note\r\n\r\n blue \n'), ['red', 'blue']);
});

test('an embedding\'s name as a word becomes embedding:name, and nothing else does', () => {
  const names = ['lazypos', 'lazyneg', 'Smooth_Quality'];
  assert.equal(P.embeddings('lazypos, a fox, (lazyneg:1.2), Smooth_Quality', names), 'embedding:lazypos, a fox, (embedding:lazyneg:1.2), embedding:Smooth_Quality');
  assert.equal(P.embeddings('lazyposing, embedding:lazypos', names), 'lazyposing, embedding:lazypos');
});

test('a prompt with a very long run of line breaks or commas is read at once, as a short one is', () => {
  const began = Date.now();
  for (const run of ['\n', ' \n', ',', '\n,']) assert.equal(P.loraTags('a' + run.repeat(40000) + 'b').tags.length, 0);
  assert.equal(P.loraTags('a fox' + '\n'.repeat(80000) + '<lora:x:1>').text, 'a fox');
  assert.equal(P.loraTags('\n , a  fox <lora:x:1> , red ,, hat ,\n').text, 'a fox, red, hat');
  assert.ok(Date.now() - began < 500, (Date.now() - began) + ' ms');
});

test('all of it: styles, tags into the chain (a row wins), trigger words once, wildcards by the run\'s seed, embeddings', () => {
  const ctx = {
    styles: P.readStyles(STYLES_CSV),
    loraFiles: ['Detailer-KREA2.safetensors', 'DCVST.safetensors', 'Off.safetensors'],
    words: (name) => ({ 'DCVST.safetensors': { activation: 'DCVSTEXP.', negative: 'blurry' }, 'Off.safetensors': { activation: 'OFFWORD' } }[name]),
    wildcard: (name) => (name === 'colour' ? ['red', 'blue'] : null),
    embeddings: ['lazyneg'],
  };
  const job = {
    values: { prompt: 'a __colour__ fox <lora:DCVST:0.8> <lora:Detailer-KREA2:0.3>', negative: 'lazyneg' },
    loras: [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }, { name: 'Off.safetensors', weight: 0 }],
    styles: ['IL quality', 'IL negative'],
  };
  const got = P.compose(job, 5, ctx);
  assert.match(got.prompt, /^masterpiece, best quality, a (red|blue) fox, DCVSTEXP\.$/);
  assert.equal(got.negative, 'embedding:lazyneg, worst quality, low quality, blurry');
  assert.deepEqual(got.loras, [{ name: 'Detailer-KREA2.safetensors', weight: 0.6 }, { name: 'Off.safetensors', weight: 0 }, { name: 'DCVST.safetensors', weight: 0.8 }]);
  assert.equal(P.compose(job, 5, ctx).prompt, got.prompt);
  // noLoras (From pictures without Use the same LoRAs): none from a row, the prompt or a style, and no trigger words.
  const none = P.compose({ ...job, noLoras: true, styles: ['With a LoRA'] }, 5, { ...ctx, styles: [{ name: 'With a LoRA', prompt: '{prompt}, soft <lora:DCVST:1>', negative: '' }] });
  assert.deepEqual([none.loras, /^a (red|blue) fox, soft$/.test(none.prompt)], [[], true], none.prompt);
  assert.equal(P.compose({ values: { prompt: 'x DCVSTEXP.' }, loras: [{ name: 'DCVST.safetensors', weight: 1 }] }, 1, ctx).prompt, 'x DCVSTEXP.', 'not twice');
  // A row with trigger words chosen in the gallery adds only those, and only those its info has (John, 2026-12-11: an outfit each).
  const eve = { ...ctx, loraFiles: ['Eve.safetensors'], words: () => ({ activation: 'eve, red dress, armour, swimsuit', negative: 'blurry' }) };
  const row = (words) => P.compose({ values: { prompt: 'a woman' }, loras: [{ name: 'Eve.safetensors', weight: 1, words }] }, 1, eve);
  assert.equal(row(['armour', 'eve']).prompt, 'a woman, eve, armour', 'in the order of its info');
  assert.equal(row(['armour', 'not one of its words, x']).prompt, 'a woman, armour', 'a word it has not got is left out');
  assert.equal(row(null).prompt, 'a woman, eve, red dress, armour, swimsuit', 'none chosen: all');
  assert.equal(row([]).prompt, 'a woman, eve, red dress, armour, swimsuit');
  assert.equal(row('armour').prompt, 'a woman, eve, red dress, armour, swimsuit', 'not a list: all');
  assert.equal(row(['armour']).negative, 'blurry', 'the negative words are all added, as before');
  assert.deepEqual(P.triggerWords(' eve, , red dress,eve '), ['eve', 'red dress']);
  // A row's words, wherever they come from: cut to 200 before anything else, so a picture's text with 50,000 costs nothing (security
  // review 2026-12-11, S1: the old way took 4 s).
  assert.deepEqual(P.rowWords(['eve', ' armour ', 'eve', '', 7]), ['eve', 'armour', '7']);
  // Styles too (security review 2026-12-14).
  assert.deepEqual(P.styleNames(['Photo', 'Photo', 7]), ['Photo', '7']);
  assert.deepEqual([P.styleNames(null), P.styleNames('Photo')], [[], []]);
  const names = P.styleNames(Array.from({ length: 5000 }, (_, i) => 'x'.repeat(300) + i).concat('late'));
  assert.ok(names.length <= 100 && names.every((n) => n.length <= 200));
  assert.equal(P.rowWords([]), null);
  assert.equal(P.rowWords('eve'), null);
  const many = Array.from({ length: 50000 }, (_, i) => 'w' + i);
  const began = Date.now();
  assert.equal(P.rowWords(many).length, P.MAX_WORDS);
  assert.equal(P.chosenWords(many.join(', '), many).split(', ').length, P.MAX_WORDS);
  assert.ok(Date.now() - began < 500, 'linear: ' + (Date.now() - began) + ' ms');
  assert.equal(P.rowWords(['x'.repeat(500)])[0].length, P.WORD_LENGTH);
  assert.throws(() => P.compose({ values: { prompt: '<lora:Gone:1>' } }, 1, ctx), /not on this computer: Gone/);
  assert.throws(() => P.compose({ values: { prompt: 'x' }, styles: ['Nope'] }, 1, ctx), /no style called Nope/);
  assert.throws(() => P.compose({ values: { prompt: '<lora:x>' } }, 1, ctx), /does not read this LoRA tag/);
});

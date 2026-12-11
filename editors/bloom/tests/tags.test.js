'use strict';
// Tag Autocomplete's rules (src/tags.js), with lines in the form of the Forge extension's danbooru.csv and extra-quality-tags.csv.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/tags.js');

const CSV = [
  '1girl,0,6008644,"1girls,sole_female"',
  'long_hair,0,4350743,"/lh,longhair"',
  'breasts,0,3439214,"/b,boobs"',
  'blue_eyes,0,2000000,',
  'hair_ornament,0,1000000,',
  'forest,0,500000,"woods"',
  'eve_(stellar_blade),4,3000,',
  '^_^,0,200000,',
  'snowing,0,100000,',
].join('\r\n');
const EXTRA = 'masterpiece,5,Quality tag,,\nbest_quality,5,Quality tag,,\n';
const tags = T.parse(CSV), extra = T.parse(EXTRA, true);
const names = (list) => list.map((t) => t.name);

test('the tag file is read as name, category, count and aliases, and the extra file as tags of its own', () => {
  assert.deepEqual(tags[0], { name: '1girl', category: 0, count: 6008644, aliases: '1girls,sole_female' });
  assert.equal(tags.length, 9);
  assert.deepEqual(extra[0], { name: 'masterpiece', category: 5, count: 0, aliases: '', note: 'Quality tag', extra: true });
  assert.deepEqual(T.parse('﻿\n ,0,1,\nx,,,\n'), [{ name: 'x', category: 0, count: 0, aliases: '' }]);
});

test('the word at the caret is the text since the last separator', () => {
  assert.deepEqual(T.wordAt('1girl, long ha', 14), { kind: 'tag', start: 7, word: 'long ha' });
  assert.deepEqual(T.wordAt('(blue', 5), { kind: 'tag', start: 1, word: 'blue' });
  assert.deepEqual(T.wordAt('a\nfor', 5), { kind: 'tag', start: 2, word: 'for' });
  assert.equal(T.wordAt('1girl, ', 7), null);
  assert.equal(T.wordAt('', 0), null);
  assert.equal(T.wordAt('(word:1.2', 9).word, '1.2'); // a weight is a word too, and finds nothing
  assert.equal(T.wordAt('eve \\', 5), null); // half an escape
  assert.deepEqual(T.wordAt('cat, __aio/co', 13), { kind: 'wildcard', start: 5, word: 'aio/co' });
  assert.equal(T.wordAt('cat, __aio/colors__', 19).kind, 'tag'); // a closed wildcard is done
  assert.deepEqual(T.wordAt('cat <lora:keg', 13), { kind: 'lora', start: 4, word: 'keg' });
  assert.deepEqual(T.wordAt('cat <lora:', 10), { kind: 'lora', start: 4, word: '' });
});

test('a word finds tags that start with it, or have it after a non-letter, and their aliases; the extra file comes first', () => {
  assert.deepEqual(names(T.search(tags, extra, 'hair')), ['long_hair', 'hair_ornament']);
  assert.deepEqual(names(T.search(tags, extra, 'long ha')), ['long_hair']);
  assert.deepEqual(names(T.search(tags, extra, 'boobs')), ['breasts']);
  assert.equal(T.aliasFor(tags[2], 'boobs'), 'boobs');
  assert.equal(T.aliasFor(tags[2], 'brea'), '');
  assert.deepEqual(names(T.search(tags, extra, 'b')), ['best_quality', 'breasts', 'blue_eyes', 'eve_(stellar_blade)']);
  assert.deepEqual(names(T.search(tags, extra, 'mast')), ['masterpiece']);
  assert.deepEqual(names(T.search(tags, extra, '*ow')), ['snowing']);
  assert.deepEqual(names(T.search(tags, extra, 'eve \\(st')), ['eve_(stellar_blade)']);
  assert.deepEqual(names(T.search(tags, extra, 'a fox in a snowy fo')), ['forest']); // a phrase finds nothing: its last word
  assert.deepEqual(T.search(tags, extra, 'zzz'), []);
  assert.deepEqual(names(T.search(tags, extra, 'h', 1)), ['long_hair']);
});

test('a tag is written with spaces and escaped brackets, a face keeps its underscores, a quality tag is written as it is', () => {
  assert.equal(T.written(tags[1]), 'long hair');
  assert.equal(T.written(tags[6]), 'eve \\(stellar blade\\)');
  assert.equal(T.written(tags[7]), '^_^');
  assert.equal(T.written(extra[1]), 'best quality');
});

test('choosing replaces the word and puts the caret after it', () => {
  const after = (text, caret, choice) => {
    const out = T.insert(text, caret, T.wordAt(text, caret), choice);
    assert.equal(text.slice(0, out.start) + out.put + text.slice(out.end), out.text, 'put over start..end is the text');
    return { text: out.text, caret: out.caret };
  };
  assert.deepEqual(after('1girl, long ha', 14, tags[1]), { text: '1girl, long hair, ', caret: 18 });
  assert.deepEqual(after('1girl, lo, smile', 9, tags[1]), { text: '1girl, long hair, smile', caret: 16 });
  assert.deepEqual(after('cat, __aio/co', 13, 'aio/colors'), { text: 'cat, __aio/colors__', caret: 19 });
  assert.deepEqual(after('cat <lora:keg', 13, { name: 'kegant', weight: 0.8 }), { text: 'cat <lora:kegant:0.8> ', caret: 22 });
  assert.deepEqual(after('cat <lora:keg> dog', 13, { name: 'kegant', weight: 1 }), { text: 'cat <lora:kegant:1> dog', caret: 19 });
});

test('wildcards and LoRAs are found by a part of their name, those that start with it first', () => {
  assert.deepEqual(T.names(['aio/colors', 'colors', 'b/x'], 'col'), ['colors', 'aio/colors']);
  assert.deepEqual(T.names(['A', 'b'], ''), ['A', 'b']);
});

test('a search through a list as long as Danbooru\'s is quick enough for every key', () => {
  const big = [];
  for (let i = 0; i < 140000; i++) big.push({ name: 'tag_' + i + '_word', category: 0, count: 140000 - i, aliases: 'alias_' + i });
  const started = Date.now();
  for (const word of ['zz', 'qq', 'xyz']) T.search(big, [], word); // finds nothing: reads the whole list
  assert.ok((Date.now() - started) / 3 < 100, (Date.now() - started) / 3 + ' ms a search');
});

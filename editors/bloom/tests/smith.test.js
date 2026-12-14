'use strict';
// Prompt Smith's rules (src/smith.js), with the cases of John's Forge extension's own tests (sd-forge-prompt-smith/tests/test_core.py).
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/smith.js');

test('a server on this computer is local by its host, nothing else is', () => {
  for (const url of ['http://localhost:1234/v1/chat/completions', 'http://127.0.0.1:1234/v1', 'http://[::1]:1234/v1', 'http://LOCALHOST:1/x']) {
    assert.equal(S.isLocal(url), true, url);
  }
  for (const url of ['https://openrouter.ai/api/v1/chat/completions', 'https://notlocalhost.example/v1', 'https://example.com/v1?x=localhost',
    'http://192.168.1.10:1234/v1', '', null, 'not a url']) {
    assert.equal(S.isLocal(url), false, String(url));
  }
  assert.equal(S.serviceName(S.DEFAULT_ENDPOINT), 'LM Studio');
  assert.equal(S.serviceName('https://openrouter.ai/api/v1/chat/completions'), 'openrouter.ai');
  assert.equal(S.serviceName(''), 'the endpoint');
});

test('an endpoint is an http or https address, and its models are listed beside it', () => {
  assert.equal(S.isEndpoint('https://openrouter.ai/api/v1/chat/completions'), true);
  assert.equal(S.isEndpoint(S.DEFAULT_ENDPOINT), true);
  for (const bad of ['file:///C:/x', 'javascript:alert(1)', 'openrouter.ai', '', null]) assert.equal(S.isEndpoint(bad), false, String(bad));
  assert.equal(S.modelsOf('https://openrouter.ai/api/v1/chat/completions'), 'https://openrouter.ai/api/v1/models');
  assert.equal(S.modelsOf(S.DEFAULT_ENDPOINT), 'http://localhost:1234/v1/models');
});

test('the status line for an HTTP error names the server, cuts the body short and shows it as text', () => {
  assert.equal(S.errorText('https://openrouter.ai/api/v1/chat/completions', 401, 'No auth', ''), 'openrouter.ai answered 401: No auth');
  assert.match(S.errorText(S.DEFAULT_ENDPOINT, 400, 'x', ''), /needs a model name: set it in File > Settings, Bloom\.$/);
  assert.equal(S.errorText(S.DEFAULT_ENDPOINT, 400, 'x', 'qwen'), 'LM Studio answered 400: x');
  assert.equal(S.errorText('https://a.example', 500, 'y'.repeat(2000), 'm'), 'a.example answered 500: ' + 'y'.repeat(157) + '...');
  // A JSON error says its message, as OpenRouter and LM Studio give it.
  assert.equal(S.errorText('https://openrouter.ai/x', 401, JSON.stringify({ error: { message: 'No cookie auth credentials found', code: 401 } }), 'm'),
    'openrouter.ai answered 401: No cookie auth credentials found');
  assert.equal(S.errorText('https://a.example', 400, JSON.stringify({ error: 'Model not loaded' }), 'm'), 'a.example answered 400: Model not loaded');
  assert.equal(S.errorText('https://a.example', 400, JSON.stringify({ error: { code: 3 } }), 'm'), 'a.example answered 400: {"error":{"code":3}}');
  assert.equal(S.errorText('https://a.example', 502, '<html>\n  <p>Bad</p>\n</html>', 'm'), 'a.example answered 502: <html> <p>Bad</p> </html>');
});

test('the request: the preset as system, the keywords as the user, reasoning off and the model named for a hosted one', () => {
  assert.deepEqual(S.payload('SYS', 'neon cat', '', false),
    { messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'neon cat' }], temperature: 0.8, max_tokens: 1500 });
  const hosted = S.payload('SYS', 'x', 'google/gemma', true);
  assert.deepEqual([hosted.reasoning, hosted.model], [{ enabled: false }, 'google/gemma']);
  assert.equal('reasoning' in S.payload('SYS', 'x', '', false), false);
  assert.equal('model' in S.payload('SYS', 'x', '', true), false);
  assert.equal(S.systemOf('  '), S.FALLBACK_SYSTEM);
  assert.equal(S.systemOf('Write it like a print.'), 'Write it like a print.');
});

test('the reply: the prompt without thinking or quotes, or why there is none', () => {
  const answer = (content, choice = {}) => ({ choices: [{ message: { content }, ...choice }] });
  assert.deepEqual(S.readReply(answer('  A cat on a roof.  ')), { prompt: 'A cat on a roof.' });
  assert.deepEqual(S.readReply(answer('<think>hmm, a cat...</think>\n\nA cat on a roof.')), { prompt: 'A cat on a roof.' });
  assert.equal(S.cleanReply('<THINK>a</THINK>b<think>c</think> d'), 'b d');
  assert.deepEqual(S.readReply(answer('<think>still thinking when max_tokens ran out', { finish_reason: 'length' })),
    { error: 'The model returned no text (finish reason: length).' });
  assert.equal(S.cleanReply('"A quoted prompt."'), 'A quoted prompt.');
  assert.equal(S.cleanReply('A "half" quoted prompt'), 'A "half" quoted prompt');
  assert.equal(S.cleanReply('"'), '"');
  assert.deepEqual(S.readReply({ choices: [{ message: { content: null, refusal: 'No.' }, native_finish_reason: 'content_filter' }] }),
    { error: 'The model returned no text (finish reason: content_filter). Refusal: No.' });
  for (const data of [{}, { choices: [] }, { choices: [null] }, { choices: [{ message: 'x' }] }, [], null, { choices: [{ message: { content: 5 } }] }]) {
    assert.match(S.readReply(data).error, /^The model returned no text/, JSON.stringify(data));
  }
});

test('thinking is taken out in one pass: many unclosed tags cost the length, not its square', () => {
  const text = '<think>'.repeat(200000);
  const started = Date.now();
  assert.equal(S.stripThinking(text), '');
  assert.equal(S.stripThinking('a</think>'.repeat(100000)), 'a</think>'.repeat(100000));
  assert.ok(Date.now() - started < 500, Date.now() - started + ' ms');
});

test('a preset\'s name is a plain file name', () => {
  for (const name of ['amateur-snapshot', 'lumarift-aged-print-dark-romanticism', 'My style (2)', 'a.b']) assert.equal(S.isPresetName(name), true, name);
  for (const name of ['', '../x', 'a/b', 'a\\b', '.hidden', 'trailing.', 'trailing ', 'CON', 'con.txt', 'nul', 'x'.repeat(81), null, 'a:b']) {
    assert.equal(S.isPresetName(name), false, String(name));
  }
});

const EVE_TAG = '<lora:training_9652490-20260408040505441:0.8>';
const EVE_WORDS = ['Eve \\(stellar blade\\)', 'Eve \\(stellar blade\\), black hair, brown eyes, ponytail,'];
const triggersOf = (alias) => ({ 'training_9652490-20260408040505441': EVE_WORDS, 'add-detail-xl': [], kegant: ['kegant style'] })[alias] || [];

test('a LoRA tag and its trigger words are lifted out of the keywords and put back after the reply', () => {
  let out = S.liftLoras(EVE_TAG + ' Eve \\(stellar blade\\), on a rooftop at night, rain', triggersOf);
  assert.deepEqual(out, { text: 'on a rooftop at night, rain', loras: [{ tag: EVE_TAG, words: ['Eve \\(stellar blade\\)'] }] });
  out = S.liftLoras(EVE_TAG + ' Eve \\(stellar blade\\), black hair, brown eyes, ponytail, smiling', triggersOf);
  assert.equal(out.text, 'smiling');
  assert.deepEqual(out.loras[0].words, ['Eve \\(stellar blade\\), black hair, brown eyes, ponytail']);
  assert.deepEqual(S.liftLoras('<lora:kegant:0.8> a city, Kegant Style', triggersOf).loras, [{ tag: '<lora:kegant:0.8>', words: ['Kegant Style'] }]);
  out = S.liftLoras('cat, <lora:add-detail-xl:1>, kegant style, ' + EVE_TAG, triggersOf); // kegant is not in this prompt: its words stay
  assert.deepEqual(out, { text: 'cat, kegant style', loras: [{ tag: '<lora:add-detail-xl:1>', words: [] }, { tag: EVE_TAG, words: [] }] });
  assert.deepEqual(S.liftLoras('cat ,  dog,,\n', triggersOf), { text: 'cat ,  dog,,\n', loras: [] });
  assert.deepEqual(S.liftLoras('<lora:nobody:1> cat', triggersOf), { text: 'cat', loras: [{ tag: '<lora:nobody:1>', words: [] }] });
  // a word inside another is not the trigger: "kegant styles" keeps its s, "akegant style" its a
  assert.equal(S.liftLoras('<lora:kegant:1> akegant style, kegant styles', triggersOf).loras[0].words.length, 0);

  const loras = [{ tag: EVE_TAG, words: ['Eve \\(stellar blade\\)'] }, { tag: '<lora:add-detail-xl:1>', words: [] }];
  assert.equal(S.putBack('A woman on a rooftop at night.', loras), 'A woman on a rooftop at night.\n' + EVE_TAG + ' Eve \\(stellar blade\\), <lora:add-detail-xl:1>');
  assert.equal(S.putBack('cat', []), 'cat');
  const note = S.loraNote(loras);
  assert.ok(note.includes('"Eve \\(stellar blade\\)"') && !note.includes('<lora'));
  assert.equal(S.loraNote([{ tag: '<lora:add-detail-xl:1>', words: [] }]), '');
});

// John, 2026-12-14: "Det måste finnas en "original prompt"-knapp efter att ha enhancat prompten".
test('Original goes back to one\'s own words, past an answer enhanced once more, and one step at a time past words changed in between', () => {
  const { keepBefore: keep, originalOf: back } = S;
  assert.equal(back([], 'a fox'), undefined, 'nothing enhanced: no original');
  const one = keep([], 'a fox', null);
  assert.equal(back(one, 'A fox in deep snow.'), 'a fox');
  assert.equal(back(one, 'A fox in deep snow, at night.'), 'a fox', 'also after the answer was changed');
  assert.equal(back(one, 'a fox'), undefined, 'there already');
  // The answer enhanced once more as it came is not one's own words.
  assert.deepEqual(keep(one, 'A fox in deep snow.', 'A fox in deep snow.'), ['a fox']);
  // Changed first, it is: back to it, and then to the first words.
  const two = keep(one, 'A fox in deep snow, at night.', 'A fox in deep snow.');
  assert.equal(back(two, 'A red fox at night.'), 'A fox in deep snow, at night.');
  assert.equal(back(two, 'A fox in deep snow, at night.'), 'a fox');
  // Enhanced again from the original: what came after it is let go.
  assert.deepEqual(keep(two, 'a fox', 'A red fox at night.'), ['a fox']);
  // The answer given with nothing kept (its original was let go) is kept: there is always a way back.
  assert.deepEqual(keep([], 'A fox.', 'A fox.'), ['A fox.']);
  let many = [];
  for (let i = 0; i < 30; i++) many = keep(many, 'prompt ' + i, null);
  assert.equal(many.length, S.MOST_BEFORE);
  assert.equal(back(many, 'x'), 'prompt 29');
});

test('a LoRA\'s trigger phrases come from its activation text and the words it was trained on', () => {
  assert.deepEqual(S.triggers({ activation: 'kegant style, ink ,', trained: ['kegant'] }), ['kegant style', 'ink', 'kegant']);
  assert.deepEqual(S.triggers({}), []);
  assert.deepEqual(S.triggers(undefined), []);
});

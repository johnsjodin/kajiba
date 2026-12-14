'use strict';
// Create's Enhance (Prompt Smith) and Tag autocomplete in the real app (src/enhance.js, src/tag-complete.js, main/smith.js), with a
// stand-in ComfyUI (tests/helpers/fake-comfy.js), a stand-in Forge folder to copy from, and a stand-in language model: an HTTP server
// here that answers as OpenRouter and LM Studio do. KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const FAKE = path.join(__dirname, '..', '..', '..', 'tests', 'helpers', 'fake-comfy.js');
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// The stand-in language model. `answer` says how it answers the next chat request: { content }, { status, body } or 'wait' (until
// the request is let go). Every request is kept in `asked`.
function model(t) {
  const asked = [];
  let answer = { content: 'A fox in deep snow at dawn.' };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      asked.push({ url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'test/model' }, { id: 'test/other' }] }));
      if (answer === 'wait') return; // until the client lets go
      if (answer.status) {
        res.statusCode = answer.status;
        return res.end(answer.body);
      }
      const { content, after } = answer; // after: a promise it waits for
      res.setHeader('Content-Type', 'application/json');
      Promise.resolve(after).then(() => res.end(JSON.stringify({ choices: [{ message: { content } }] })));
    });
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port, asked, answer: (a) => { answer = a; },
  })));
}

async function open(t, llm) {
  const { launch } = require('../../../tests/helpers/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-enhance-')), forge = path.join(dir, 'forge'), loras = path.join(dir, 'loras');
  put(path.join(forge, 'config.json'), JSON.stringify({
    forge_preset: 'krea', prompt_smith_endpoint: 'http://127.0.0.1:' + llm.port + '/v1/chat/completions', prompt_smith_model: 'test/model',
    prompt_smith_api_key: 'sk-test', tac_tagFile: 'danbooru.csv', 'tac_extra.extraFile': 'extra-quality-tags.csv',
  }));
  const presets = path.join(forge, 'extensions', 'sd-forge-prompt-smith', 'presets');
  put(path.join(presets, 'no-preset-free-style.txt'), 'Write freely.');
  put(path.join(presets, 'amateur-snapshot.txt'), 'Write it as a snapshot.');
  const tags = path.join(forge, 'extensions', 'a1111-sd-webui-tagcomplete', 'tags');
  put(path.join(tags, 'danbooru.csv'), '1girl,0,6008644,"1girls"\nlong_hair,0,4350743,"longhair"\nhair_ornament,0,1000000,\n');
  put(path.join(tags, 'extra-quality-tags.csv'), 'masterpiece,5,Quality tag,,\n');
  put(path.join(forge, 'extensions', 'sd-dynamic-prompts', 'wildcards', 'colour.txt'), 'red\n');
  put(path.join(loras, 'Detailer-KREA2.safetensors'), 'x');
  put(path.join(loras, 'Detailer-KREA2.json'), JSON.stringify({ 'sd version': 'krea', 'activation text': 'detailtrig', 'preferred weight': 0.7 }));
  const port = await freePort();
  const { app, page, errors, userData } = await launch({ settings: { projectsRoot: path.join(dir, 'projects') }, comfy: { script: FAKE, port, args: '--loras ' + loras }, forge });
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');
  await page.click('#mode-gen');
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await page.waitForFunction(() => window.BloomGenerate.loras().some((e) => e.stem === 'Detailer-KREA2'));
  return { page, errors, userData };
}

const status = (page) => page.textContent('#status');

test('Enhance writes the prompt with Forge\'s model, key and the preset chosen beside it, keeps the LoRAs from the model, and Ctrl+Z gives the keywords back', { skip }, async (t) => {
  const llm = await model(t);
  const { page, errors, userData } = await open(t, llm);

  // Settings: what came from Forge, the key never shown; the models listed from the endpoint.
  await page.keyboard.press('Control+,');
  await page.waitForFunction(() => document.getElementById('smith-preset').options.length === 2);
  assert.equal(await page.inputValue('#smith-endpoint'), 'http://127.0.0.1:' + llm.port + '/v1/chat/completions');
  assert.equal(await page.inputValue('#smith-model'), 'test/model');
  assert.equal(await page.inputValue('#smith-key'), '');
  assert.equal(await page.getAttribute('#smith-key', 'placeholder'), 'Kept: type another to replace it');
  // The models are asked for when the model box gets the focus, not when the window opens, and once for an endpoint (optimizer).
  const listed = () => llm.asked.filter((a) => a.url === '/v1/models').length;
  assert.equal(listed(), 0);
  await page.focus('#smith-model');
  await page.waitForFunction(() => document.querySelectorAll('#smith-models option').length === 2);
  assert.equal(llm.asked.find((a) => a.url === '/v1/models').auth, 'Bearer sk-test');
  await page.focus('#smith-endpoint');
  await page.focus('#smith-model');
  assert.equal(listed(), 1);
  // An endpoint that is not an address is refused, said and marked, and the kept one stays.
  await page.fill('#smith-endpoint', 'openrouter.ai');
  await page.press('#smith-endpoint', 'Enter');
  await page.waitForFunction(() => document.querySelector('.kajiba-settings .kajiba-dialog-status').textContent === 'The endpoint must be an http or https address');
  assert.equal(await page.getAttribute('#smith-endpoint', 'aria-invalid'), 'true');
  // Escape in a box puts back what is kept, and closes the window: nothing half typed is kept (UX review 2026-12-11-4, M3).
  await page.fill('#smith-model', 'test/model-half');
  await page.press('#smith-model', 'Escape');
  await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
  await page.keyboard.press('Control+,');
  await page.waitForFunction(() => document.getElementById('kajiba-settings').open);
  assert.equal(await page.inputValue('#smith-model'), 'test/model');
  assert.equal(await page.inputValue('#smith-endpoint'), 'http://127.0.0.1:' + llm.port + '/v1/chat/completions');
  // A value put right takes the error line away (L1).
  await page.fill('#smith-endpoint', 'nope');
  await page.press('#smith-endpoint', 'Enter');
  await page.waitForFunction(() => document.querySelector('.kajiba-settings .kajiba-dialog-status').textContent !== '');
  await page.fill('#smith-endpoint', 'http://127.0.0.1:' + llm.port + '/v1/chat/completions');
  await page.press('#smith-endpoint', 'Enter');
  await page.waitForFunction(() => document.querySelector('.kajiba-settings .kajiba-dialog-status').textContent === '');
  assert.equal(await page.getAttribute('#smith-endpoint', 'aria-invalid'), null);
  await page.keyboard.press('Escape');

  // The preset is beside Enhance (John, 2026-12-14), not in Settings; a file put in its folder is there the next time the list is gone to.
  assert.equal(await page.$eval('#smith-preset', (s) => !!s.closest('#gen-prompt-box')), true);
  const presets = () => page.$$eval('#smith-preset option', (os) => os.map((o) => o.textContent).join());
  assert.equal(await presets(), 'Free style,amateur-snapshot');
  put(path.join(userData, 'bloom', 'presets', 'oil.txt'), 'Write it as an oil painting.');
  await page.focus('#smith-preset');
  await page.waitForFunction(() => document.getElementById('smith-preset').options.length === 3);
  assert.equal(await presets(), 'Free style,amateur-snapshot,oil');
  await page.selectOption('#smith-preset', 'amateur-snapshot');
  await page.waitForFunction(() => /Chosen: amateur-snapshot$/.test(document.getElementById('smith-preset').title));

  // Enhance: the keywords without the LoRA tag and its trigger word go to the model, which is told of the word; the answer takes
  // the prompt's place with the tag and the word after it.
  await page.fill('#gen-prompt', 'fox, snow, detailtrig <lora:Detailer-KREA2:0.7>');
  await page.click('#gen-enhance');
  await page.waitForFunction(() => /^Enhanced in/.test(document.getElementById('status').textContent));
  assert.equal(await page.inputValue('#gen-prompt'), 'A fox in deep snow at dawn.\n<lora:Detailer-KREA2:0.7> detailtrig');
  assert.match(await status(page), /^Enhanced in \d+\.\d s with amateur-snapshot, 1 LoRA put back after it\. The arrow beside Enhance brings your own prompt back$/);
  const sent = llm.asked.filter((a) => a.url === '/v1/chat/completions').pop();
  assert.equal(sent.auth, 'Bearer sk-test');
  assert.equal(sent.body.model, 'test/model');
  assert.deepEqual(sent.body.reasoning, { enabled: false });
  assert.equal(sent.body.messages[0].content, 'Write it as a snapshot.');
  assert.match(sent.body.messages[1].content, /^fox, snow\n\nLoRA add-ons will be applied to this image, triggered by these exact words: "detailtrig"\./);
  await page.focus('#gen-prompt');
  await page.keyboard.press('Control+z');
  assert.equal(await page.inputValue('#gen-prompt'), 'fox, snow, detailtrig <lora:Detailer-KREA2:0.7>');

  // An answer that ends in the start of a tag opens no tag list: only typing does (code review 2026-12-11).
  await page.evaluate(() => window.BloomTagComplete.load());
  llm.answer({ content: 'A girl with long ha' });
  await page.click('#gen-enhance');
  await page.waitForFunction(() => /^Enhanced in/.test(document.getElementById('status').textContent));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await page.isHidden('#gen-tags'), true);
  await page.focus('#gen-prompt');
  await page.keyboard.press('Control+z');
  assert.equal(await page.inputValue('#gen-prompt'), 'fox, snow, detailtrig <lora:Detailer-KREA2:0.7>');

  // A second click straight after the first is Stop, not a second request: one request, and the button is Enhance again after.
  llm.answer('wait');
  const chats = () => llm.asked.filter((a) => a.url === '/v1/chat/completions').length;
  const sentBefore = chats();
  await page.dblclick('#gen-enhance');
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Enhance stopped: the prompt is as it was');
  assert.equal(await page.textContent('#gen-enhance'), 'Enhance');
  assert.ok(chats() - sentBefore <= 1, 'at most the one request');
  assert.equal(await page.inputValue('#gen-prompt'), 'fox, snow, detailtrig <lora:Detailer-KREA2:0.7>');

  // While it asks the button is Stop, where Enhance was and as wide (M1), and Escape stops: the prompt stays as it was. In Edit, Escape
  // is Edit's and does not stop it (M2).
  const place = () => page.$eval('#gen-enhance', (b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; });
  const enhanceAt = await place();
  llm.answer('wait');
  await page.click('#gen-enhance');
  await page.waitForFunction(() => document.getElementById('gen-enhance').textContent === 'Stop');
  assert.deepEqual(await place(), enhanceAt);
  await page.click('#mode-edit');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.BloomEnhance.asking()), true, 'Escape in Edit is Edit\'s');
  await page.click('#mode-gen');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Enhance stopped: the prompt is as it was');
  assert.equal(await page.textContent('#gen-enhance'), 'Enhance');
  assert.equal(await page.inputValue('#gen-prompt'), 'fox, snow, detailtrig <lora:Detailer-KREA2:0.7>');

  // An error from the endpoint is said in red; an empty prompt asks for keywords and sends nothing.
  llm.answer({ status: 401, body: 'No auth' });
  await page.click('#gen-enhance');
  await page.waitForFunction(() => /^Enhance: /.test(document.getElementById('status').textContent));
  assert.equal(await status(page), 'Enhance: LM Studio answered 401: No auth');
  assert.equal(await page.getAttribute('#status', 'class'), 'error');
  const before = llm.asked.length;
  await page.fill('#gen-prompt', '<lora:Detailer-KREA2:0.7>');
  await page.click('#gen-enhance');
  assert.match(await status(page), /^Write a few keywords in the prompt first/);
  assert.equal(llm.asked.length, before);
  assert.deepEqual(errors, []);
});

test('Tag autocomplete suggests tags, wildcards and LoRAs at the caret, takes one with Enter or Tab, and is off when Settings says so', { skip }, async (t) => {
  const llm = await model(t);
  const { page, errors } = await open(t, llm);
  const shown = () => page.$$eval('#gen-tags .gen-tag-name', (els) => els.map((e) => e.textContent));

  await page.fill('#gen-prompt', '');
  await page.focus('#gen-prompt');
  await page.keyboard.type('1girl, ha');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  assert.deepEqual(await shown(), ['long hair', 'hair ornament']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.inputValue('#gen-prompt'), '1girl, hair ornament, ');
  assert.equal(await page.isHidden('#gen-tags'), true);
  await page.keyboard.press('Control+z');
  assert.equal(await page.inputValue('#gen-prompt'), '1girl, ha', 'one step takes it back');

  // A key that moves the caret closes the list, so that nothing is written where the list was not for (UX review 2026-12-11-4, H1);
  // so does a key with Ctrl (L3).
  for (const k of ['Home', 'ArrowLeft', 'Control+a']) {
    await page.keyboard.press('End');
    await page.keyboard.type('i');
    await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
    await page.keyboard.press(k);
    assert.equal(await page.isHidden('#gen-tags'), true, k + ' closes the list');
    assert.equal(await page.getAttribute('#gen-prompt', 'aria-activedescendant'), null);
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
  }
  assert.equal(await page.inputValue('#gen-prompt'), '1girl, ha');

  // An alias finds its tag; Tab takes the first.
  await page.keyboard.press('Control+a');
  await page.keyboard.type('longhai');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  assert.deepEqual(await shown(), ['longhair → long hair']);
  await page.keyboard.press('Tab');
  assert.equal(await page.inputValue('#gen-prompt'), 'long hair, ');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-prompt', 'Tab took the tag, not the focus');

  // __ lists the wildcards, <lora: the LoRAs with their weight; Escape closes the list and leaves the text.
  await page.keyboard.type('__col');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  assert.deepEqual(await shown(), ['__colour__']);
  await page.keyboard.press('Tab');
  await page.keyboard.type(' <lora:detailer');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  assert.deepEqual(await shown(), ['Detailer-KREA2']);
  await page.keyboard.press('Tab'); // Enter with none chosen is a new line, as in Forge
  assert.equal(await page.inputValue('#gen-prompt'), 'long hair, __colour__ <lora:Detailer-KREA2:0.7> ');
  await page.keyboard.type('mas');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#gen-tags'), true);
  assert.equal(await page.inputValue('#gen-prompt'), 'long hair, __colour__ <lora:Detailer-KREA2:0.7> mas');

  // A click takes one, and the prompt keeps the focus. (The negative and the second passes' boxes are data-tags as well, the same code.)
  await page.fill('#gen-prompt', '');
  await page.focus('#gen-prompt');
  await page.keyboard.type('mast');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  await page.click('#gen-tags .gen-tag');
  assert.equal(await page.inputValue('#gen-prompt'), 'masterpiece, ');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-prompt');
  assert.deepEqual(await page.$$eval('textarea[data-tags]', (els) => els.map((e) => e.id)),
    ['gen-hr-prompt', 'gen-hr-negative', 'gen-ad-prompt', 'gen-ad-negative', 'gen-prompt', 'gen-negative', 'gen-from-prompt', 'gen-from-negative']);

  // In From pictures the list lies over the box, and Escape closes the list first, then the box.
  await page.click('#gen-from-open');
  await page.focus('#gen-from-prompt');
  await page.keyboard.type('mast');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  assert.equal(await page.evaluate(() => {
    const r = document.querySelector('#gen-tags .gen-tag').getBoundingClientRect();
    return !!document.elementFromPoint(r.left + 5, r.top + r.height / 2).closest('#gen-tags');
  }), true, 'nothing lies over the list');
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#gen-tags'), true);
  assert.equal(await page.evaluate(() => document.getElementById('gen-from').open), true);
  await page.keyboard.type('e');
  await page.waitForFunction(() => !document.getElementById('gen-tags').hidden);
  await page.keyboard.press('Tab');
  assert.equal(await page.inputValue('#gen-from-prompt'), 'masterpiece, ');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.getElementById('gen-from').open), false);

  // Off in Settings: no list.
  await page.keyboard.press('Control+,');
  await page.uncheck('#tags-on');
  await page.keyboard.press('Escape');
  await page.focus('#gen-prompt');
  await page.keyboard.type(', hai');
  assert.equal(await page.isHidden('#gen-tags'), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('bloom-tags')), 'off');
  assert.deepEqual(errors, []);
});

// UX review 2026-12-14, H1: the answer went into the box that had the focus, and CFG became "1A fox in deep snow."
test('An answer that comes with the prompt folded in goes into the prompt, not into the box that has the focus', { skip }, async (t) => {
  const llm = await model(t);
  const { page, errors } = await open(t, llm);
  let letGo;
  llm.answer({ content: 'A bear in a river.', after: new Promise((r) => { letGo = r; }) });
  await page.fill('#gen-prompt', 'a bear');
  await page.click('#gen-enhance');
  await page.click('#gen-prompt-fold');
  const cfg = await page.inputValue('#gen-cfg');
  await page.focus('#gen-cfg');
  letGo();
  await page.waitForFunction(() => /^Enhanced in/.test(document.getElementById('status').textContent));
  assert.deepEqual([await page.inputValue('#gen-cfg'), await page.inputValue('#gen-prompt')], [cfg, 'A bear in a river.']);
  assert.equal(await page.textContent('#gen-prompt-said'), 'A bear in a river.');
  await page.click('#gen-prompt-fold');
  await page.click('#gen-original');
  assert.equal(await page.inputValue('#gen-prompt'), 'a bear');
  assert.deepEqual(errors, []);
});

// John, 2026-12-14: "Det måste finnas en "original prompt"-knapp efter att ha enhancat prompten för att komma tillbaks till det man
// själv skrev innan."
test('Original shows after Enhance and brings one\'s own prompt back, also after typing, another workflow and a restart of the page', { skip }, async (t) => {
  const llm = await model(t);
  const { page, errors } = await open(t, llm);
  const prompt = () => page.inputValue('#gen-prompt');
  const shown = () => page.isVisible('#gen-original');
  const enhance = async (answer) => {
    llm.answer({ content: answer });
    await page.click('#gen-enhance');
    await page.waitForFunction((a) => document.getElementById('gen-prompt').value === a && /^Enhanced in/.test(document.getElementById('status').textContent), answer);
  };
  const chip = () => page.$eval('#gen-style-add', (b) => b.getBoundingClientRect().left);

  await page.fill('#gen-prompt', 'a fox, snow');
  assert.equal(await shown(), false, 'nothing to go back to');
  const styleAt = await chip();
  await enhance('A fox in deep snow at dawn.');
  assert.equal(await shown(), true);
  assert.equal(await chip(), styleAt, 'Style stays where it is');
  assert.match(await page.getAttribute('#gen-original', 'title'), /^Original prompt: .* It was: a fox, snow$/);

  await page.click('#gen-original');
  assert.equal(await prompt(), 'a fox, snow');
  assert.equal(await shown(), false, 'there already');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gen-prompt');
  // Ctrl+Z brings the answer back, and Original with it.
  await page.keyboard.press('Control+z');
  assert.equal(await prompt(), 'A fox in deep snow at dawn.');
  assert.equal(await shown(), true);

  // After the answer was changed, with another workflow, and when Bloom opens again: still there.
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Blue light.');
  assert.equal(await shown(), true);
  await page.selectOption('#gen-workflow', 'Illustrious: text to image');
  assert.equal(await prompt(), 'A fox in deep snow at dawn. Blue light.');
  assert.equal(await shown(), true);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('gen-prompt').value === 'A fox in deep snow at dawn. Blue light.');
  assert.equal(await shown(), true);

  // Enhanced again after the change: one step at a time, the changed answer and then one's own words.
  await page.waitForFunction(() => document.getElementById('gen-engine').textContent === 'ComfyUI ready', null, { timeout: 15000 });
  await enhance('Another fox.');
  await page.click('#gen-original');
  assert.equal(await prompt(), 'A fox in deep snow at dawn. Blue light.');
  await page.click('#gen-original');
  assert.equal(await prompt(), 'a fox, snow');

  // One's own prompt written on is a new one, with nothing to go back to.
  await page.keyboard.press('Control+End');
  await page.keyboard.type(', night');
  assert.equal(await shown(), false);
  assert.deepEqual(errors, []);
});

// src/gallery-form.js: what Create's gallery shows, in what order, and what its cards and Find on Civitai do.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/gallery-form.js');

const lora = (stem, extra = {}) => ({ name: stem + '.safetensors', stem, title: '', activation: '', base: '', label: '', families: ['krea2'], added: 0, ...extra });
const names = (list) => list.map((x) => x.entry.stem || x.entry.name);

test('a tab shows its family by name; one whose family is not known is never hidden', () => {
  const all = [lora('b'), lora('a'), lora('x', { families: ['sdxl', 'illustrious', 'pony'] }), lora('u', { families: null })];
  assert.deepEqual(names(G.shown('loras', all, '', 'krea2', 'krea2')), ['a', 'b', 'u']);
  assert.deepEqual(names(G.shown('loras', all, '', 'pony', 'krea2')), ['u', 'x'], 'an SDXL LoRA works on Pony');
  assert.ok(G.shown('loras', all, '', 'krea2', 'krea2').every((x) => !x.other));
});

test('All families shows every one, those not for the workflow\'s family last and dimmed', () => {
  const all = [lora('b'), lora('x', { families: ['sdxl'] }), lora('a')];
  const got = G.shown('loras', all, '', G.ALL, 'krea2');
  assert.deepEqual(names(got), ['a', 'b', 'x']);
  assert.deepEqual(got.map((x) => x.other), [false, false, true]);
  assert.deepEqual(G.shown('loras', all, '', G.ALL, null).map((x) => x.other), [false, false, false], 'no workflow: nothing dimmed');
});

test('the search finds a file by its name, Civitai name, trigger words or base, and a workflow by its name or family', () => {
  const all = [lora('Detailer', { title: 'Sharp Detail', activation: 'detailtrig' }), lora('Warm', { base: 'Krea 2' })];
  for (const q of ['detail', 'SHARP', 'trig']) assert.deepEqual(names(G.shown('loras', all, q, G.ALL, null)), ['Detailer'], q);
  assert.deepEqual(names(G.shown('loras', all, ' krea ', G.ALL, null)), ['Warm']);
  const workflows = [{ name: 'Krea 2: text to image', family: 'krea2', label: 'Krea 2' }, { name: 'SDXL', family: 'sdxl', label: 'SDXL' }];
  assert.deepEqual(names(G.shown('workflows', workflows, 'krea', G.ALL, null)), ['Krea 2: text to image']);
  assert.deepEqual(names(G.shown('workflows', workflows, '', 'sdxl', 'krea2')), ['SDXL']);
});

test('sorted by name, the newest first or the most used first; the dimmed stay last, and workflows stay by name', () => {
  const shown = G.shown('loras', [lora('b', { added: 3 }), lora('a', { added: 1 }), lora('c', { added: 2 }), lora('z', { added: 9, families: ['sdxl'] })], '', G.ALL, 'krea2');
  const order = (by, used) => names(G.sorted('loras', shown, by, used));
  assert.deepEqual(order('name'), ['a', 'b', 'c', 'z']);
  assert.deepEqual(order('newest'), ['b', 'c', 'a', 'z'], 'the other family last, however new');
  assert.deepEqual(order('used', { 'c.safetensors': 4, 'a.safetensors': 1 }), ['c', 'a', 'b', 'z']);
  const wf = G.shown('workflows', [{ name: 'B', family: 'k' }, { name: 'A', family: 'k' }], '', G.ALL, null);
  assert.deepEqual(names(G.sorted('workflows', wf, 'newest')), ['A', 'B']);
});

test('the Family filter offers each workflow\'s family once, by name, then All families', () => {
  const got = G.families([{ family: 'sdxl', label: 'SDXL' }, { family: 'krea2', label: 'Krea 2' }, { family: 'krea2', label: 'Krea 2' }, { family: null }]);
  assert.deepEqual(got, [{ value: 'krea2', label: 'Krea 2' }, { value: 'sdxl', label: 'SDXL' }, { value: G.ALL, label: 'All families' }]);
});

test('a model card uses the workflow chosen now when it takes it, else one of its family that generates, else the first', () => {
  const workflows = [{ name: 'Edit', family: 'krea2', kind: 'edit' }, { name: 'Krea', family: 'krea2', kind: 'generate' }, { name: 'SDXL', family: 'sdxl', kind: 'generate' }];
  const model = { family: 'krea2', workflows: ['SDXL', 'Edit', 'Krea'] };
  assert.equal(G.workflowFor(model, { name: 'SDXL' }, workflows), 'SDXL');
  assert.equal(G.workflowFor(model, { name: 'Other' }, workflows), 'Krea');
  assert.equal(G.workflowFor({ family: null, workflows: ['Edit', 'SDXL'] }, null, workflows), 'SDXL');
  assert.equal(G.workflowFor({ family: null, workflows: ['Gone'] }, null, workflows), 'Gone');
  assert.equal(G.workflowFor({ workflows: [] }, null, workflows), null);
});

test('Find on Civitai: the files due, and what is said when it is done', () => {
  const list = [{ entry: lora('a', { due: true }) }, { entry: lora('b', { due: false }) }];
  assert.deepEqual(G.findable(list).map((e) => e.stem), ['a']);
  assert.equal(G.summary({ found: 2, notFound: 1, failed: 0 }), '2 found on Civitai, 1 not on Civitai');
  assert.equal(G.summary({ found: 0, notFound: 0, failed: 1, stopped: 'Civitai asks to wait 60 s' }), '1 failed. Stopped: Civitai asks to wait 60 s');
  assert.equal(G.summary({}), 'Nothing looked up');
});

test('the button under a LoRA\'s trigger words adds it with the words chosen, or gives its row them', () => {
  const text = (...a) => G.wordsButton(...a).text;
  assert.deepEqual([text('new', 0, 4), text('new', 1, 4), text('new', 2, 4)], ['Add with all words', 'Add with 1 word', 'Add with 2 words']);
  assert.deepEqual([text('rows', 0, 4), text('rows', 2, 4)], ['Use all words in its row', 'Use 2 words in its row']);
  assert.deepEqual(G.wordsButton('new', 0, 0), { text: 'Add as a row', disabled: false, title: 'Add it as a row: it has no trigger words' });
  assert.equal(G.wordsButton('rows', 0, 0).disabled, true, 'nothing to give its row');
  assert.match(G.wordsButton('rows', 2, 4).title, /only the 2 words chosen/);
  // Opened for a row: it goes in that row, or it is in another (UX review 2026-12-11-6, L3).
  assert.deepEqual([text('row', 0, 4), text('row', 2, 4), text('row', 0, 0)], ['Put in the row with all words', 'Put in the row with 2 words', 'Put in the row']);
  assert.deepEqual([text('taken', 2, 4), G.wordsButton('taken', 2, 4).disabled], ['In another row', true]);
  // One word is "its trigger word", not "all 1 of" them.
  assert.equal(G.wordsButton('new', 0, 1).title, 'Add it as a row that adds its trigger word when generating');
  assert.equal(G.wordsButton('rows', 0, 4).title, 'Its row adds all 4 of its trigger words when generating');
  // The status line: nothing of words for a LoRA without any (L4).
  assert.deepEqual([G.wordsSaid(0, 0), G.wordsSaid(0, 3), G.wordsSaid(1, 3), G.wordsSaid(2, 3)], ['', ', with all its words', ', with 1 of its words', ', with 2 of its words']);
});

// --- On Civitai (stage 8b) ---

const hit = { id: 5, name: 'Cat', versions: [{ id: 3, families: ['krea2'] }, { id: 2, families: ['illustrious'] }, { id: 1, families: null }] };

test('a Civitai card shows the version chosen, else the newest for the family, else the newest', () => {
  assert.equal(G.versionFor(hit, 'illustrious', null).id, 2);
  assert.equal(G.versionFor(hit, 'illustrious', 3).id, 3);
  assert.equal(G.versionFor(hit, G.ALL, null).id, 3);
  // None for the family but one whose family is not known: that one, as on this computer it would be shown.
  assert.equal(G.versionFor(hit, 'pony', null).id, 1);
  assert.equal(G.versionFor({ versions: [] }, 'pony', null), null);
  assert.equal(G.civitaiPage(hit, hit.versions[1]), 'https://civitai.com/models/5?modelVersionId=2');
});

test('a file is on this computer when one of ComfyUI\'s names ends in it, in any folder and case', () => {
  const entries = [{ name: 'sub\\Cat Ears.safetensors' }, { name: 'other/dog.safetensors' }];
  assert.equal(G.onDisk('cat ears.safetensors', entries), true);
  assert.equal(G.onDisk('dog.safetensors', entries), true);
  assert.equal(G.onDisk('ears.safetensors', entries), false);
  assert.equal(G.onDisk('', entries), false);
});

test('sizes, and what a download\'s steps say', () => {
  assert.deepEqual([G.sizeText(900), G.sizeText(144e6), G.sizeText(6.5e9)], ['1 KB', '144 MB', '6.5 GB']);
  assert.equal(G.downloadSaid({ state: 'downloading', name: 'Cat', via: 'motrix', got: 45, total: 100 }), 'Downloading Cat in Motrix: 45% of 1 KB');
  assert.equal(G.downloadSaid({ state: 'downloading', name: 'Cat', via: 'kajiba', got: 0, total: 0 }), 'Downloading Cat');
  assert.equal(G.downloadSaid({ state: 'downloading', name: 'Cat', via: 'motrix', got: 100, total: 100, checking: true }), 'Checking Cat in Motrix: 100% of 1 KB');
  // The folder is not on the line (it is in the detail and the line's hover text), so the line stays one line.
  assert.equal(G.downloadSaid({ state: 'done', name: 'Cat', folder: 'C:\\L' }), 'Downloaded Cat: it is under On this computer now');
  // Waiting only when a download is ahead of it.
  assert.equal(G.downloadSaid({ state: 'queued', name: 'Cat', ahead: 0 }), 'Starting to download Cat');
  assert.equal(G.downloadSaid({ state: 'queued', name: 'Cat', ahead: 1 }), 'Cat waits for the download before it');
  assert.equal(G.downloadSaid({ state: 'done', there: true, message: 'cat.safetensors is on this computer already' }), 'cat.safetensors is on this computer already');
  assert.equal(G.downloadSaid({ state: 'failed', name: 'Cat', message: 'Civitai wants an API key for this download: give it one in File > Settings, Bloom' }),
    'Could not download Cat: Civitai wants an API key for this download: give it one in File > Settings, Bloom');
  assert.equal(G.downloadSaid({ state: 'stopped', name: 'Cat' }), 'Stopped downloading Cat');
});

test('a card\'s download button: on this computer, stop while it runs, else download', () => {
  assert.deepEqual([G.getButton('Cat', true, null).label, G.getButton('Cat', true, null).disabled], ['On this computer', true]);
  for (const state of ['queued', 'downloading', 'paused']) assert.equal(G.getButton('Cat', false, { state }).stop, true, state);
  for (const step of [null, { state: 'failed' }, { state: 'stopped' }]) assert.equal(G.getButton('Cat', false, step).label, 'Download');
  // A tick for one on this computer, not an arrow that cannot be pressed; each icon is one the button can take off again.
  assert.deepEqual([G.getButton('Cat', true).icon, G.getButton('Cat', false, { state: 'queued' }).icon, G.getButton('Cat', false).icon],
    ['ic-check', 'ic-stop', 'ic-arrow-line-down']);
  for (const icon of ['ic-check', 'ic-stop', 'ic-arrow-line-down']) assert.ok(G.ICONS.includes(icon));
  // A workflow is loaded, not downloaded (stage 8c): Load, and while it is read a button that cannot be pressed twice.
  assert.deepEqual([G.loadButton('Flux img2img').label, G.loadButton('Flux img2img').disabled], ['Load', false]);
  assert.deepEqual([G.loadButton('Flux img2img', true).label, G.loadButton('Flux img2img', true).disabled], ['Loading', true]);
  assert.ok(G.ICONS.includes(G.loadButton('x').icon));
  // Load workflow's icon, not Download's: nothing goes into a folder (UX review 2026-12-11-9, L3).
  assert.equal(G.loadButton('x').icon, 'ic-folder-open');
});

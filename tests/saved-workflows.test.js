'use strict';
// The user's own workflows (main/saved-workflows.js): saved, replaced, and loaded again with the choices they were saved with.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Saved = require('../main/saved-workflows.js');
const Guess = require('../main/guess.js');
const Workflow = require('../main/workflow.js');
const { INFO, API, UI } = require('./helpers/pack-workflow.js');

const draft = (name = 'Swap', api = API) => Guess.guess(api, name, { info: INFO, ui: JSON.stringify(UI) });
function setUp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-saved-')), dir = path.join(root, 'workflows'), bin = [];
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const have = () => Workflow.readFolders([path.join(__dirname, '..', 'main', 'workflows'), dir]);
  const trash = async (file) => { bin.push(JSON.parse(fs.readFileSync(file, 'utf8'))); fs.rmSync(file); };
  return { dir, have, bin, trash, save: (file, more) => Saved.save(dir, file, have(), { trash, ...more }) };
}

test('a name is one workflow\'s: the user\'s own is replaced only when asked, its old file in the bin, and Kajiba\'s never', async (t) => {
  const { dir, have, bin, trash, save } = setUp(t), d = draft();
  assert.equal(await save(Guess.finish(d, { own: [] })), 'Swap');
  assert.deepEqual(Saved.names(dir, have()), ['Swap']);
  await assert.rejects(save(Guess.finish(d, {})), /Bloom has a workflow called Swap already: type another name/);
  await save(Guess.finish(d, {}), { replace: true });
  assert.deepEqual([fs.readdirSync(dir).length, have().all.get('Swap').own.length, bin.length, bin[0].own], [1, 4, 1, undefined]);
  const theirs = [...have().all.keys()].find((n) => n !== 'Swap');
  await assert.rejects(save(Guess.finish(d, { name: theirs }), { replace: true }), /already/);
  // The old one stays when it cannot be thrown away.
  await assert.rejects(Saved.save(dir, Guess.finish(d, { own: [] }), have(), { replace: true, trash: async () => { throw new Error('in use'); } }), /in use/);
  assert.deepEqual([fs.readdirSync(dir).length, have().all.get('Swap').own.length], [1, 4]);
  assert.ok(trash);
});

test('a file loaded again has the choices it was saved with, also under another name; another graph has the guess', async (t) => {
  const { dir, have, save } = setUp(t), d = draft(), at = (label) => d.own.findIndex((c) => c.label === label);
  await save(Guess.finish(d, { name: 'Mine', from: 'Swap.json', own: [at('Feather')], steps: -1, loras: false, family: 'krea2' }));
  const again = draft(), was = Saved.before(dir, have(), again, 'Swap.json');
  assert.equal(was.name, 'Mine');
  Guess.asBefore(again, was);
  const shown = Guess.shown(again, null);
  assert.deepEqual([shown.name, shown.family, shown.loras, shown.lorasOn, shown.fields.steps.guess, shown.fields.prompt.guess], ['Mine', 'krea2', true, false, -1, 0]);
  assert.deepEqual(shown.own.filter((c) => c.on).map((c) => c.label), ['Feather']);
  assert.deepEqual(shown.fields.text_encoders.guess, [0]);
  const first = Guess.shown(draft(), null);
  assert.deepEqual([first.name, first.lorasOn], ['Swap', true]);

  assert.equal(Saved.before(dir, have(), draft('Other'), 'other.json'), null, 'neither its name nor its file');
  const newer = { ...API, extra: { class_type: 'PrimitiveBoolean', inputs: { value: true } } };
  assert.equal(Saved.before(dir, have(), draft('Mine', newer), 'Swap.json'), null);
});

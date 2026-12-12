'use strict';
// tools/workflow.js, the part that runs without Electron: its arguments and the guess as text.
const test = require('node:test');
const assert = require('node:assert/strict');
const Tool = require('../tools/workflow.js');

test('the arguments: a file, where to write, and the controls set by number or left out', () => {
  const got = Tool.parse(['a.json', '--out', 'b.json', '--set', 'prompt=1', '--set', 'text_encoders=0,2', '--hide', 'negative', '--no-loras', '--own', '0,3', '--family', '']);
  assert.deepEqual([got.own, Tool.parse(['a.json', '--own', 'none']).own, Tool.parse(['a.json']).own], [[0, 3], [], undefined]);
  assert.throws(() => Tool.parse(['a.json', '--own', 'all']), /--own takes the numbers/);
  assert.deepEqual([got.file, got.out, got.loras, got.family], ['a.json', 'b.json', false, '']);
  assert.deepEqual(got.controls, { prompt: 1, text_encoders: [0, 2], negative: -1 });
  assert.throws(() => Tool.parse([]), /Which workflow file/);
  assert.throws(() => Tool.parse(['a.json', '--set', 'prompt']), /control=n/);
  assert.throws(() => Tool.parse(['a.json', '--hide', 'colour']), /no control called colour/);
  assert.throws(() => Tool.parse(['a.json', '--kind', 'paint']), /kind is one of/);
  assert.throws(() => Tool.parse(['a.json', '--out']), /--out needs a value/);
  assert.throws(() => Tool.parse(['a.json', 'b.json']), /One file at a time/);
});

test('the guess as text: each control\'s fields numbered, the chosen marked, what ComfyUI lacks first', () => {
  const text = Tool.report({
    name: 'K', family: 'krea2', kind: 'generate', loras: true, missing: { nodes: ['Odd'], values: ['m.safetensors (UNETLoader)'] },
    foreign: [{ type: 'Odd', title: 'Odd', pack: '', output: false, missing: true }, { type: 'Text Save', title: 'Text Save', pack: 'was', output: true, missing: false }],
    fields: { prompt: { list: [{ title: 'User', input: 'value', value: '"a"' }, { title: 'System', input: 'value', value: '"b"' }], guess: 0 }, negative: { list: [{ title: 'User', input: 'value', value: '"a"' }], guess: -1 } },
  });
  assert.equal(text, [
    'Name: K   Family: krea2   Kind: generate   LoRA rows: yes', 'ComfyUI has not got: node Odd, m.safetensors (UNETLoader)',
    'Runs more than ComfyUI\'s own nodes:', '  Odd, not in ComfyUI yet: a node pack\'s once it is installed',
    '  Text Save, from the node pack was, writes or sends something of its own',
    'prompt', '  * 0  User: value = "a"', '    1  System: value = "b"', 'negative   (not shown)', '    0  User: value = "a"',
  ].join('\n'));
});

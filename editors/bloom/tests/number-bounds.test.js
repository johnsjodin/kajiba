'use strict';
// The number boxes of Create, of From pictures and of Refine say in index.html what the rules say in src (min, max, whole numbers), since the page marks
// a wrong number by the box's own attributes as the box is left (shared/number-box.js) and Generate refuses by the rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const Gen = require('../src/gen-form.js').NUMBERS, Detail = require('../src/detail-form.js').NUMBERS, Refine = require('../src/refine-form.js').NUMBERS;
const Control = require('../src/control-form.js').BOXES; // [name, least, most]

const BOXES = [
  ...['steps', 'cfg', 'seed', 'batch', 'count'].map((k) => ['gen-' + k, Gen[k]]), ['gen-w', Gen.width], ['gen-h', Gen.height],
  ...Object.keys(Gen).filter((k) => k.startsWith('hr_')).map((k) => ['gen-' + k.replace('_', '-'), Gen[k]]),
  ...Object.keys(Detail).map((k) => ['gen-ad-' + k, Detail[k]]),
  ...['steps', 'cfg', 'seed'].map((k) => ['gen-from-' + k, Gen[k]]),
  ...Object.keys(Control).map((k) => ['gen-cn-' + k, { min: Control[k][1], max: Control[k][2], whole: false }]),
  ['ref-strength', Refine.strength], ['ref-pad', Refine.padding], ['ref-soft', Refine.soft], ['ref-scale', Refine.scale], ['ref-count', Refine.count], ['upscale-overlap', Refine.overlap],
];

test('every number box of Create, From pictures and Refine has the bounds of its rule, takes a whole number where the rule does, and may be empty only where the rule takes that', () => {
  assert.equal(BOXES.length > 25, true);
  for (const [id, rule] of BOXES) {
    const tag = new RegExp('<input id="' + id + '"[^>]*>').exec(html);
    assert.ok(tag, id + ' is on the page');
    const at = (name) => Number(new RegExp(' ' + name + '="([^"]*)"').exec(tag[0])[1]);
    assert.deepEqual([at('min'), at('max'), / data-whole /.test(tag[0]), / data-empty /.test(tag[0])], [rule.min, rule.max, rule.whole, !!rule.optional || rule.empty !== undefined], id);
  }
});

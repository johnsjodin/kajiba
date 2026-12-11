'use strict';
// The rules of References (src/ref-form.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/ref-form.js');

test('a picture is sent as it is up to two megapixels, else smaller in its own shape, and never larger', () => {
  assert.deepEqual(F.fit(1024, 768), { width: 1024, height: 768 });
  const big = F.fit(4096, 2048);
  assert.ok(big.width * big.height <= F.MOST_PIXELS + big.width + big.height, 'about two megapixels');
  assert.ok(Math.abs(big.width / big.height - 2) < 0.01, 'its own shape');
  // A thin one keeps 16 on its short side.
  assert.equal(F.fit(100000, 20).height, 16);
  assert.equal(F.fit(0, 10), null);
  assert.equal(F.fit(NaN, 10), null);
});

test('a caption has the file\'s own name, shortened in the middle when long', () => {
  assert.equal(F.shortName('C:\\pics\\jacket.png'), 'jacket.png');
  assert.equal(F.shortName('a/b/c.png'), 'c.png');
  const long = F.shortName('x'.repeat(80) + '.png');
  assert.equal(long.length, 24);
  assert.match(long, /…x{4}\.png$/);
  assert.equal(F.shortName(''), 'picture');
});

test('the note says why none go, how the prompt names them, and that only the first go when there are too many', () => {
  assert.equal(F.note('SDXL: text to image', 0, 2), 'SDXL: text to image takes no images. Pick a klein workflow to use them.');
  assert.match(F.note('Klein', 4, 0), /^Add up to 4 pictures/);
  assert.equal(F.note('Klein', 4, 1), 'The prompt names them image 1.');
  assert.equal(F.note('Klein', 4, 3), 'The prompt names them image 1 to image 3.');
  assert.equal(F.note('Klein', 2, 3), 'Klein takes 2: the first 2 go.');
});

test('the heading says how many go, or that the workflow takes none', () => {
  assert.equal(F.what(4, 0), '');
  assert.equal(F.what(0, 0), 'none taken');
  assert.equal(F.what(4, 3), '3');
  assert.equal(F.what(0, 3), '3, not sent');
  assert.equal(F.what(2, 3), '2 of 3');
});

test('the pictures sent: none for a workflow that takes none, else the first it takes; room for one more', () => {
  const refs = [{ url: 'a' }, { url: 'b' }, { url: 'c' }];
  assert.deepEqual(F.sent(refs, 0), []);
  assert.deepEqual(F.sent(refs, 4), ['a', 'b', 'c']);
  assert.deepEqual(F.sent(refs, 2), ['a', 'b']);
  assert.equal(F.room(refs, 4), true);
  assert.equal(F.room(refs, 3), false);
  assert.equal(F.room([], 0), false);
});

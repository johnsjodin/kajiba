'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Batch = require('../src/batch.js');
const Values = require('../src/values.js');

const MAX = 8192;

test('plan: nothing asked for keeps the image as it is', () => {
  assert.deepEqual(Batch.plan(1024, 768, {}, MAX), { crop: { x: 0, y: 0, width: 1024, height: 768 }, width: 1024, height: 768 });
  assert.deepEqual(Batch.plan(1024, 768, null, MAX), { crop: { x: 0, y: 0, width: 1024, height: 768 }, width: 1024, height: 768 });
});

test('plan: scale by percent, by one side, by the longest side', () => {
  assert.deepEqual(Batch.plan(1024, 768, { scale: { mode: 'percent', value: 50 } }, MAX).width, 512);
  assert.deepEqual(Batch.plan(1024, 768, { scale: { mode: 'percent', value: 50 } }, MAX).height, 384);
  const byWidth = Batch.plan(1024, 768, { scale: { mode: 'width', value: 256 } }, MAX);
  assert.deepEqual([byWidth.width, byWidth.height], [256, 192]);
  const byHeight = Batch.plan(1024, 768, { scale: { mode: 'height', value: 384 } }, MAX);
  assert.deepEqual([byHeight.width, byHeight.height], [512, 384]);
  const wide = Batch.plan(1024, 768, { scale: { mode: 'longest', value: 512 } }, MAX);
  const tall = Batch.plan(768, 1024, { scale: { mode: 'longest', value: 512 } }, MAX);
  assert.deepEqual([wide.width, wide.height, tall.width, tall.height], [512, 384, 384, 512]);
});

test('plan: crop first, then scale what is left', () => {
  const p = Batch.plan(1024, 1024, { crop: { x: 100, y: 200, width: 512, height: 256 }, scale: { mode: 'percent', value: 50 } }, MAX);
  assert.deepEqual(p, { crop: { x: 100, y: 200, width: 512, height: 256 }, width: 256, height: 128 });
});

test('plan: a crop that reaches past a smaller image keeps what there is; one outside it is refused', () => {
  const crop = { x: 100, y: 100, width: 512, height: 512 };
  assert.deepEqual(Batch.plan(400, 300, { crop }, MAX), { crop: { x: 100, y: 100, width: 300, height: 200 }, width: 300, height: 200 });
  assert.equal(Batch.plan(100, 300, { crop }, MAX), null);
  assert.equal(Batch.plan(300, 100, { crop }, MAX), null);
});

test('plan: never larger than the largest size, and still in proportion', () => {
  const p = Batch.plan(4000, 2000, { scale: { mode: 'percent', value: 1000 } }, MAX);
  assert.deepEqual([p.width, p.height], [8192, 4096]);
  const tiny = Batch.plan(1000, 3, { scale: { mode: 'width', value: 10 } }, MAX);
  assert.deepEqual([tiny.width, tiny.height], [10, 1], 'never less than one pixel');
});

test('plan and clean cope with bad input', () => {
  for (const [w, h] of [[0, 10], [10, 0], [-5, 5], [NaN, 5], [undefined, 5]]) assert.equal(Batch.plan(w, h, {}, MAX), null);
  const none = { crop: null, scale: null };
  for (const bad of [null, undefined, 'x', 7, [], { crop: 'all', scale: 'half' }, { crop: { x: -1, y: 0, width: 5, height: 5 } },
    { crop: { x: 0, y: 0, width: 0, height: 5 } }, { crop: { x: 'a', y: 0, width: 5, height: 5 } }, { scale: { mode: 'stretch', value: 5 } },
    { scale: { mode: 'percent', value: 0 } }, { scale: { mode: 'width', value: -3 } }, { scale: { mode: 'width', value: NaN } }, { scale: { mode: 'width' } }]) {
    assert.deepEqual(Batch.clean(bad, MAX), none, JSON.stringify(bad));
  }
  assert.deepEqual(Batch.clean({ crop: { x: 1.4, y: 2.6, width: 1e9, height: 10.5 }, scale: { mode: 'percent', value: 1e9 } }, MAX),
    { crop: { x: 1, y: 3, width: 8192, height: 11 }, scale: { mode: 'percent', value: 1000 } });
  assert.deepEqual(Batch.clean({ scale: { mode: 'height', value: 1e9 } }, MAX).scale, { mode: 'height', value: 8192 });
});

test('name: the old name with an ending and the new extension', () => {
  const used = new Set();
  assert.equal(Batch.name('00070-1640669783.png', '-small', 'webp', used), '00070-1640669783-small.webp');
  assert.equal(Batch.name('C:\\pics\\face.final.jpeg', '', 'png', used), 'face.final.png');
  assert.equal(Batch.name('face.final.png', '', 'png', used), 'face.final-2.png', 'a name that is taken gets a number');
  assert.equal(Batch.name('FACE.FINAL.png', '', 'png', used), 'FACE.FINAL-3.png', 'whatever the case');
});

test('layerBase: a layer is saved under its own name', () => {
  // the case that went wrong: pictures dropped in as layers keep their files' names
  assert.equal(Batch.layerBase('anna-neutral', 'anna-neutral'), 'anna-neutral');
  assert.equal(Batch.layerBase('anna-neutral', 'anna-smile'), 'anna-smile');
  assert.equal(Batch.layerBase('anna', 'smile'), 'smile');
  assert.equal(Batch.layerBase('anna', '  Mouth open '), 'Mouth open');
});

test('layerBase: a name the app gave itself gets the picture\'s name in front', () => {
  assert.equal(Batch.layerBase('anna', 'Layer 2'), 'anna-Layer 2');
  assert.equal(Batch.layerBase('anna', 'Layer 14'), 'anna-Layer 14');
  assert.equal(Batch.layerBase('anna', 'Mask'), 'anna-Mask');
  assert.equal(Batch.layerBase('anna', 'Pasted image'), 'anna-Pasted image');
  // only exactly those names: a layer the user called something like them is the user's
  assert.equal(Batch.layerBase('anna', 'Layer two'), 'Layer two');
  assert.equal(Batch.layerBase('anna', 'Mask of the hair'), 'Mask of the hair');
  assert.equal(Batch.layerBase('anna', 'layer 2'), 'layer 2');
});

test('layerBase: a layer without a name is called after the picture', () => {
  for (const empty of ['', '   ', null, undefined]) assert.equal(Batch.layerBase('anna', empty), 'anna');
  assert.equal(Batch.layerBase('', ''), '');
  assert.equal(Batch.layerBase(null, 'Layer 3'), '-Layer 3');
});

test('name: hostile names are made safe', () => {
  const used = new Set();
  assert.equal(Batch.name('..\\..\\Windows\\evil.png', '', 'png', used), 'evil.png');
  assert.equal(Batch.name('../../etc/passwd', '', 'png', used), 'passwd.png');
  assert.equal(Batch.name('a<b>c:d"e|f?g*h.png', '', 'png', used), 'abcdefgh.png');
  assert.equal(Batch.name('CON.png', '', 'png', used), 'image.png');
  for (const reserved of ['con.foo.png', 'aux.1.png', 'COM¹.png']) assert.equal(Batch.name(reserved, '', 'png', new Set()), 'image.png', reserved);
  assert.equal(Batch.name('my.con.png', '', 'png', new Set()), 'my.con.png');
  assert.equal(Batch.name('', '', 'png', used), 'image-2.png');
  assert.equal(Batch.name(null, '', 'png', used), 'image-3.png');
  assert.equal(Batch.name('x.png', '/../..\\evil', '../exe', used), 'xevil.exe', 'the ending and the extension keep letters and digits only');
  assert.equal(Batch.name('y.png', '', '', used), 'y.png');
  assert.equal(Batch.name(String.fromCharCode(0x202e) + 'gnp.exe', '', 'png', used), 'gnp.png');
  assert.equal(Batch.name('half' + String.fromCharCode(0xd83d) + 'pair.png', '', 'png', used), 'halfpair.png', 'half a character pair is dropped');
  assert.equal(Batch.name('whole' + String.fromCodePoint(0x1f600) + '.png', '', 'png', used), 'whole' + String.fromCodePoint(0x1f600) + '.png');
  assert.ok(Batch.name('n'.repeat(500) + '.png', '-s', 'png', used).length <= 80 + 2 + 4);
});

test('a batch file is called what Values.baseName makes of its name, with the new extension', () => {
  const names = ['00070-1640669783.png', 'C:\\AI\\out\\face.final.jpeg', '..\\..\\evil.png', 'a<b>c:d"e|f?g*h.png', 'con.png', 'COM1.backup.png',
    '...', '  spaced   out  .png', 'x'.repeat(100) + '.png', 'e\ud83d\ude00'.repeat(50) + '.png', '\u202egnp.exe', ''];
  for (const original of names) assert.equal(Batch.name(original, '', 'webp', new Set()), Values.baseName(original) + '.webp', JSON.stringify(original));
  assert.equal(Batch.name('con.png', '-small', 'png', new Set()), 'image-small.png');
  const used = new Set(['pic.png']);
  assert.equal(Batch.name('pic.png', '', 'png', used), 'pic-2.png');
});

test('fit: a decoded picture is planned, or left out with a note that says why', () => {
  const job = { crop: { x: 10, y: 20, width: 100, height: 50 }, scale: null };
  assert.deepEqual(Batch.fit('a.png', 300, 200, job, 8192), { plan: { crop: { x: 10, y: 20, width: 100, height: 50 }, width: 100, height: 50 } });
  assert.deepEqual(Batch.fit('a.png', 8, 8, job, 8192), { note: 'a.png (8 × 8) lies outside the crop rectangle' });
  assert.deepEqual(Batch.fit('big.png', 8193, 100, null, 8192), { note: 'big.png is too large (8193 × 100)' });
  assert.deepEqual(Batch.fit('tall.png', 100, 8193, null, 8192), { note: 'tall.png is too large (100 × 8193)' });
  assert.deepEqual(Batch.fit('edge.png', 8192, 8192, null, 8192), { plan: { crop: { x: 0, y: 0, width: 8192, height: 8192 }, width: 8192, height: 8192 } });
  assert.deepEqual(Batch.fit('none.png', 0, 10, null, 8192), { note: 'none.png is too large (0 × 10)' });
});

test('summary: how many were saved, where, and what went wrong', () => {
  assert.deepEqual(Batch.summary(2, 2, 'out', []), { text: 'Saved 2 of 2 files in out', error: false });
  assert.deepEqual(Batch.summary(1, 1, 'Pictures', []), { text: 'Saved 1 of 1 file in Pictures', error: false });
  assert.deepEqual(Batch.summary(1, 3, 'out', ['b.txt is not an image this app can read', 'Could not read c.png']),
    { text: 'Saved 1 of 3 files in out. b.txt is not an image this app can read. Could not read c.png', error: true });
  assert.deepEqual(Batch.summary(0, 1, '', ['x']), { text: 'Saved 0 of 1 file in . x', error: true });
});

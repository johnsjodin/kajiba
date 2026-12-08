'use strict';
// SFZ instruments: what a .sfz says, and one as a preset for a sampler, as a SoundFont's instrument is (soundfont.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const Sfz = require('../src/sfz.js');
const SoundFont = require('../src/soundfont.js');
const Presets = require('../src/presets.js');
const { MOST } = require('../src/engine/song.js');

const short = (zones) => zones.map(({ sound, low, high, root, tune, level }) => [sound, low, high, root, Math.round(tune), Math.round(level * 1000) / 1000]);
const zonesOf = (made) => short(made.instrument.sampler.zones);
// Its layers of strength: [[to, zones]], one when it has only zones.
const layersOf = ({ instrument: { sampler } }) => (sampler.layers || [{ to: 1, zones: sampler.zones }]).map(({ to, zones }) => [to, short(zones)]);
const of = (text) => Sfz.instrument({ text });

test('a key is a number or a note, where c4 is 60', () => {
  assert.deepEqual(['60', 'c4', 'C#4', 'db4', 'a-1', 'g9', 'b3', 'h4', '', '4c', '60.5'].map(Sfz.keyOf), [60, 60, 61, 61, 9, 127, 59, NaN, NaN, NaN, NaN]);
});

test('a region has what the headers above it say, unless it says otherwise', () => {
  const text = [
    '// a comment', '<control>', 'default_path=Strings\\Violin\\', '', '<global> ampeg_release=0.8 volume=-3 /* a', 'longer comment */',
    '<group> lovel=0 hivel=64', '<region> sample=Vln A2 soft.wav lokey=56 hikey=57 pitch_keycenter=57', '<region>sample=Vln B2.wav key=59 volume=2',
    '<group>', '<curve> volume=12', '<region> sample=Vln C3.wav key=c4\r', '#define $X 1',
  ].join('\r\n');
  const { regions, switches } = Sfz.parse(text), plain = regions.map((one) => Object.fromEntries(one));
  assert.equal(switches, false);
  assert.deepEqual(plain, [
    { default_path: 'Strings\\Violin\\', ampeg_release: '0.8', volume: '-3', lovel: '0', hivel: '64', sample: 'Vln A2 soft.wav', lokey: '56', hikey: '57', pitch_keycenter: '57' },
    { default_path: 'Strings\\Violin\\', ampeg_release: '0.8', volume: '2', lovel: '0', hivel: '64', sample: 'Vln B2.wav', key: '59' },
    { default_path: 'Strings\\Violin\\', ampeg_release: '0.8', volume: '-3', sample: 'Vln C3.wav', key: 'c4' }, // a new <group>, and <curve> is not Wave's
  ]);
});

test('a value goes on to the next setting or header, or the end of its line', () => {
  const plain = (text) => Sfz.parse(text).regions.map((one) => Object.fromEntries(one));
  assert.deepEqual(plain('<region>sample=a b.wav  key=60<region> sample=x>y=1.wav\r\nkey=c4 hikey=\n<region>sample=c.wav<group>'), [
    { sample: 'a b.wav', key: '60' }, { sample: 'x>y=1.wav', key: 'c4', hikey: '' }, { sample: 'c.wav' },
  ]);
  // A comment that is never closed goes to the end.
  assert.deepEqual(plain('<region> sample=a.wav /* key=1\n<region> sample=b.wav'), [{ sample: 'a.wav' }]);
});

test('reading a file takes as long as it is, however it is made', { timeout: 30000 }, () => {
  // Each of these took hours at MOST_TEXT when the text was read with expressions that looked ahead from each character
  // (security review 2026-12-05; 2.9 s for 40 kB of the first).
  // 200 kB first, where they took from 2 to 70 s, so that the test is red soon if they come back; then as long as can be read.
  const made = (n) => ['/* '.repeat(n / 4), '\n'.repeat(n), 'a=' + ' '.repeat(n - 3) + 'b', '<region> ' + 'a=1 '.repeat(n / 4 - 3), ' x'.repeat(n / 2), '<a'.repeat(n / 2)];
  for (const [n, most] of [[200 * 1024, 500], [Sfz.MOST_TEXT, 2000]]) {
    for (const text of made(n)) {
      const at = process.hrtime.bigint();
      Sfz.parse(text);
      const ms = Number(process.hrtime.bigint() - at) / 1e6;
      assert.ok(ms < most, text.slice(0, 12).replace(/\n/g, '\\n') + ' (' + n + ' bytes): ' + ms.toFixed(0) + ' ms');
    }
  }
});

test('<control> is beside the others, and each header begins again what it and those under it say', () => {
  const text = '<control> default_path=a/ <global> volume=1 <group> tune=5 <region> sample=1.wav <control> default_path=b/ <region> sample=2.wav <global> <region> sample=3.wav';
  assert.deepEqual(Sfz.parse(text).regions.map((one) => Object.fromEntries(one)), [
    { default_path: 'a/', volume: '1', tune: '5', sample: '1.wav' },
    { default_path: 'b/', volume: '1', tune: '5', sample: '2.wav' },
    { default_path: 'b/', sample: '3.wav' },
  ]);
});

test('what a header says costs the same however many regions there are under it', () => {
  // 199 settings in <global> and 19999 regions under it: a file of 180 kB. When each region had a copy, five of them in a folder
  // took gigabytes (code review 2026-12-05).
  const big = '<global> ' + Array.from({ length: 199 }, (_, i) => 'x' + i + '=1').join(' ') + ' sample=a.wav\n' + '<region>\n'.repeat(19999);
  const files = Array.from({ length: 5 }, (_, i) => ({ name: i + '.sfz', text: big + '// ' + i }));
  const before = process.memoryUsage().heapUsed, found = Sfz.folder('Big', files), grew = (process.memoryUsage().heapUsed - before) / 1e6;
  assert.ok(grew < 200, grew.toFixed(0) + ' MB');
  const { regions } = Sfz.parse(big);
  assert.deepEqual([regions.length, regions[19998].get('sample'), regions[19998].get('x198'), regions[0].has('x0'), regions[0].has('y')], [19999, 'a.wav', '1', true, false]);
  assert.equal(zonesOf(Sfz.instrument(found.files[4])).length, 1);
});

test('a region says what it says also under headers with as many settings as there can be, and a setting said again is changed', () => {
  const full = (header) => header + ' ' + Array.from({ length: 200 }, (_, i) => 'x' + i + '=1').join(' ');
  const made = of([full('<global>'), full('<group>'), '<region> sample=a.wav key=60 x5=2'].join('\n'));
  assert.deepEqual(zonesOf(made), [[1, 60, 60, 60, 0, 1]]);
  const { regions } = Sfz.parse(full('<region>') + ' x0=2 sample=b.wav');
  assert.deepEqual([regions[0].get('x0'), regions[0].has('sample')], ['2', false], 'its own are at most 200, and one said again is changed');
});

test('key switches are seen, and a file with too many regions is refused', () => {
  assert.equal(Sfz.parse('<group> sw_lokey=c2 sw_hikey=d2 sw_last=c2 <region> sample=a.wav').switches, true);
  assert.equal(Sfz.parse('<region> sample=a.wav').regions.length, 1);
  assert.throws(() => Sfz.parse('<region> sample=a.wav\n'.repeat(20001)), /too many parts/);
});

test('a recording is in the folder, or it is none', () => {
  const at = (sample, path = '') => Sfz.pathOf(new Map([['sample', sample], ['default_path', path]]));
  assert.deepEqual(at('a.wav', 'Strings\\Violin Section\\susVib\\'), ['Strings', 'Violin Section', 'susVib', 'a.wav']);
  assert.deepEqual(at('../Viola/./b.wav', 'Strings/Violin/'), ['Strings', 'Viola', 'b.wav']);
  assert.deepEqual([at('../a.wav'), at('x/../../a.wav'), at('C:\\a.wav'), at('/a.wav'), at('\\\\pc\\a.wav'), at('*sine'), at('')], [null, null, null, null, null, null, null]);
  // Only this keeps a recording in the folder: the main process reads in any folder that has been chosen (security review
  // 2026-12-05). So whatever a file says, a path is parts that each name something in the folder above, or none.
  const odd = ['..\\a.wav', 'x\\..\\..\\a.wav', 'C:a.wav', '\\\\?\\C:\\a.wav', '\\\\.\\CON', 'x/./../../a', '..', '.', './', 'x//y', 'x\\\\..\\..\\y', 'D:\\x', '/', 'x\\C:\\y', 'a.wav:hidden', 'x\\a.wav::$DATA'];
  for (const [sample, path] of [...odd.map((one) => [one, '']), ...odd.map((one) => ['a.wav', one + '\\'])]) {
    const parts = at(sample, path);
    assert.ok(parts === null || parts.every((part) => part && part !== '.' && part !== '..' && !/[\\/:]/.test(part)), JSON.stringify([sample, path, parts]));
  }
});

test('each strength of a key is a layer, whose zone is the first take of a round robin, and never a release', () => {
  const made = of([
    '<global> ampeg_release=0.5',
    '<group> lovel=0 hivel=62', '<region> sample=soft A2.wav lokey=56 hikey=58 pitch_keycenter=57',
    '<group> lovel=63 hivel=127 seq_length=2', '<region> sample=loud A2 1.wav lokey=56 hikey=58 pitch_keycenter=57 seq_position=1', '<region> sample=loud A2 2.wav lokey=56 hikey=58 pitch_keycenter=57 seq_position=2',
    '<group> lovel=63 hivel=127', '<region> sample=C3 1.wav lokey=59 hikey=61 pitch_keycenter=60 lorand=0 hirand=0.5', '<region> sample=C3 2.wav lokey=59 hikey=61 pitch_keycenter=60 lorand=0.5 hirand=1',
    '<region> sample=noise.wav lokey=56 hikey=61 trigger=release volume=12',
    // Only for soft notes: then the nearest strength is used.
    '<group>', '<region> sample=E3.wav lokey=62 hikey=64 pitch_keycenter=64 hivel=40',
  ].join('\n'));
  // The other takes are sounds too, each right after the first one's (the next test). The release is not.
  assert.deepEqual(made.sounds.map(({ name, path }) => [name, ...path]), [['soft A2.wav', 'soft A2.wav'], ['C3 1.wav', 'C3 1.wav'], ['C3 2.wav', 'C3 2.wav'], ['E3.wav', 'E3.wav'], ['loud A2 1.wav', 'loud A2 1.wav'], ['loud A2 2.wav', 'loud A2 2.wav']]);
  // Up to 62 of 127, which is 50 %, and then the rest, which a usual note plays. Keys that have one for other strengths play the nearest.
  assert.deepEqual(layersOf(made), [
    [0.5, [[1, 56, 58, 57, 0, 1], [2, 59, 61, 60, 0, 1], [4, 62, 64, 64, 0, 1]]],
    [1, [[5, 56, 58, 57, 0, 1], [2, 59, 61, 60, 0, 1], [4, 62, 64, 64, 0, 1]]],
  ]);
  assert.equal(made.instrument.sampler.volumeEnvelope.release, 0.5);
});

test('the other takes of a round robin are a zone\'s takes, in their order, tuned to its root and as loud as they are', () => {
  const made = of([
    // Four that go round, the third first in the file and quieter. One for another strength is another zone's.
    '<group> lokey=60 hikey=62 pitch_keycenter=61 seq_length=4',
    '<region> sample=c.wav seq_position=3 volume=-6', '<region> sample=a.wav seq_position=1', '<region> sample=d.wav seq_position=4', '<region> sample=b.wav seq_position=2 pitch_keycenter=62 tune=30',
    // Two picked at random, one of them for another note (a sampler cannot play it as a take of this one).
    '<group> lokey=70 hikey=70', '<region> sample=x.wav pitch_keycenter=70 lorand=0 hirand=0.5', '<region> sample=y.wav pitch_keycenter=70 lorand=0.5 hirand=1', '<region> sample=z.wav pitch_keycenter=74 lorand=0.5 hirand=1',
    // One that is never picked.
    '<region> sample=never.wav key=80 hirand=0',
  ].join('\n'));
  const zones = made.instrument.sampler.zones, named = (id) => made.sounds[id - 1].name;
  assert.deepEqual(zones.map((zone) => [named(zone.sound), zone.low, zone.high, zone.root, (zone.takes || []).map((take) => [named(take.sound), Math.round(take.tune), +take.level.toFixed(3)])]), [
    ['a.wav', 60, 62, 61, [['b.wav', -70, 1], ['c.wav', 0, 0.501], ['d.wav', 0, 1]]],
    ['x.wav', 70, 70, 70, [['y.wav', 0, 1]]],
  ]);
  assert.equal(made.sounds.some(({ name }) => name === 'never.wav' || name === 'z.wav'), false);
  assert.equal(made.takesLeft, 0);
  // Takes count as zones: where there is no room for them, they are left out, and it is said. Three layers of a zone for each key
  // are 384 zones, with a take each: 128 of them have room.
  const velocities = [[0, 42], [43, 85], [86, 127]];
  const full = of(velocities.flatMap(([low, high], i) => Array.from({ length: 128 }, (_, key) => [1, 2].map((n) => `<region> sample=${key}-${i}-${n}.wav key=${key} lovel=${low} hivel=${high} seq_length=2 seq_position=${n}`).join('\n'))).join('\n'));
  const { layers } = full.instrument.sampler;
  assert.deepEqual([layers.length, layers.reduce((sum, { zones: list }) => sum + list.length, 0)], [3, 384]);
  assert.equal(layers.reduce((sum, { zones: list }) => sum + list.reduce((all, zone) => all + (zone.takes || []).length, 0), 0), 128);
  assert.equal(full.takesLeft, 256);
  assert.equal(full.sounds.length, MOST.zones);
  assert.equal(Sfz.takesSaid(0), '');
  assert.match(Sfz.takesSaid(2), /room for 512 sounds and 17 takes of each, so 2 takes of its round robins were left out/);
});

test('layers with more zones than a sampler has room for lose the one farthest from a usual note, and its strength goes beside it', () => {
  // Five layers that play a sound of their own on each key (it does not follow the key): 640 zones.
  const five = (tops) => of(tops.map((top, i) => `<region> sample=${i}.wav pitch_keytrack=0 lovel=${i ? tops[i - 1] + 1 : 0} hivel=${top}`).join('\n'));
  const short1 = (made) => [layersOf(made).map(([to, zones]) => [to, zones.length, zones[0][0]]), made.sounds.map(({ name }) => name), made.layersLeft];
  assert.equal(MOST.zones, 512, 'four of them fill it');
  // The usual one is the hardest, so the softest goes, and the next one plays its strength too. Its sound is not read. It is said.
  assert.deepEqual(short1(five([20, 40, 60, 80, 127])), [[[0.32, 128, 1], [0.48, 128, 2], [0.64, 128, 3], [1, 128, 4]], ['1.wav', '2.wav', '3.wav', '4.wav'], { soft: 1, hard: 0, all: false }]);
  // The usual one is the softest, so the hardest goes, and the one below it plays up to 100 %.
  assert.deepEqual(short1(five([100, 105, 110, 115, 127])), [[[0.8, 128, 1], [0.84, 128, 2], [0.88, 128, 3], [1, 128, 4]], ['0.wav', '1.wav', '2.wav', '3.wav'], { soft: 0, hard: 1, all: false }]);
  assert.deepEqual(short1(five([20, 40, 60, 127]))[2], { soft: 0, hard: 0, all: false }, 'four have room');
  // Seven, with the usual one (up to 100 of 127) in the middle: the one farthest from it goes in turn, the softest when they are as far.
  const seven = of([20, 40, 60, 100, 105, 110, 127].map((top, i, all) => `<region> sample=${i}.wav pitch_keytrack=0 lovel=${i ? all[i - 1] + 1 : 0} hivel=${top}`).join('\n'));
  assert.deepEqual(short1(seven)[2], { soft: 2, hard: 1, all: false });
});

test('one with more velocities than can be looked at is read as a usual note plays it, as it was before there were layers', () => {
  // A recording for each of 127 velocities on each of 88 keys: as many parts on each key as velocities to look at. (Read as one
  // layer before Wave had layers; refused with "too many parts" when layers came, Kajiba's docs/session-log/2026-12-07.md.)
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const made = of(range(88).flatMap((k) => range(127).map((v) => `<region> sample=k${k}v${v + 1}.wav key=${k + 21} lovel=${v + 1} hivel=${v + 1}`)).join('\n'));
  assert.deepEqual([layersOf(made).length, zonesOf(made).length, made.sounds[0].name, made.sounds[87].name, made.layersLeft.all], [1, 88, 'k0v100.wav', 'k87v100.wav', true]);
  // With fewer, each velocity is a layer, as many as there is room for.
  const fewer = of(range(88).flatMap((k) => range(32).map((v) => `<region> sample=k${k}v${v}.wav key=${k + 21} lovel=${v * 4} hivel=${v * 4 + 3}`)).join('\n'));
  assert.deepEqual([layersOf(fewer).length, fewer.layersLeft.all], [5, false]);
});

test('what is said of the layers that had no room', () => {
  assert.equal(SoundFont.leftSaid({ soft: 0, hard: 0, all: true }), 'It has more layers than Wave can read, so every note plays the sounds of a usual one');
  assert.equal(SoundFont.leftSaid({ soft: 0, hard: 0 }), '');
  assert.equal(SoundFont.leftSaid({ soft: 1, hard: 0 }), 'A sampler has room for 512 sounds, so its softest layer was left out');
  assert.equal(SoundFont.leftSaid({ soft: 0, hard: 2 }), 'A sampler has room for 512 sounds, so its 2 hardest layers were left out');
  assert.equal(SoundFont.leftSaid({ soft: 2, hard: 1 }), 'A sampler has room for 512 sounds, so its 2 softest layers and its hardest layer were left out');
});

test('the levels are beside the loudest, the tuning is in the zones, and the envelope is as at the middle C', () => {
  const made = of([
    '<region> sample=a.wav lokey=40 hikey=50 pitch_keycenter=45 volume=-6 tune=-30 ampeg_attack=1',
    '<region> sample=b.wav lokey=58 hikey=63 pitch_keycenter=60 volume=0 transpose=1 ampeg_attack=0.25 ampeg_hold=0.5 ampeg_decay=1 ampeg_sustain=50 ampeg_release=2',
    '<region> sample=a.wav lokey=70 hikey=70 pitch_keycenter=70 volume=-12',
  ].join('\n'));
  assert.deepEqual(made.sounds.map(({ name }) => name), ['a.wav', 'b.wav'], 'one sound for each recording');
  // 30 cents down is played as 45.3 would be: from 45, 30 cents down. One up is played as 59 would be.
  assert.deepEqual(zonesOf(made), [[1, 40, 50, 45, -30, 0.501], [2, 58, 63, 59, 0, 1], [1, 70, 70, 70, 0, 0.251]]);
  assert.deepEqual(made.instrument.sampler.volumeEnvelope, { attack: 0.25, decay: 1.5, sustain: 0.5, release: 2 });
  assert.equal(made.instrument.sampler.filter.cutoff, 20000, 'the filter is open');
});

test('a harder layer that is louder than a usual note is as loud as a zone can be', () => {
  const made = of(['<region> sample=soft.wav key=60 hivel=100 volume=-6', '<region> sample=hard.wav key=60 lovel=101 volume=0'].join('\n'));
  assert.deepEqual(layersOf(made).map(([, zones]) => zones.map((zone) => zone[5])), [[1], [1]]);
});

// A file at the most regions there can be, each but the first a take of it, on many zones (security review 2026-12-08): the takes
// are looked for once, the work stops when there is no room, and those left out are counted once each.
test('a file of nothing but takes costs about what the same file without them does, and its takes left out are counted once', () => {
  const regions = (take) => ['<region> sample=a0.wav lokey=0 hikey=126 pitch_keytrack=50 seq_length=2 seq_position=1',
    ...Array.from({ length: 8 }, (_, v) => `<region> sample=k${v}.wav key=127 lovel=${v * 16} hivel=${v * 16 + 15} volume=${v}`),
    ...Array.from({ length: 20000 - 9 }, (_, i) => `<region> sample=a${i % 600}.wav lokey=0 hikey=126 pitch_keytrack=50 seq_length=2 seq_position=${take}`)].join('\n');
  const withTakes = regions(2), without = regions(1);
  const time = (text) => Math.min(...Array.from({ length: 3 }, () => { const at = performance.now(); of(text); return performance.now() - at; }));
  const made = of(withTakes), slower = time(withTakes) / time(without);
  assert.ok(slower < 3, 'it took ' + slower.toFixed(1) + ' times as long'); // (9 times before)
  const zones = made.instrument.sampler.layers.flatMap(({ zones: list }) => list), placed = new Set(zones.flatMap(({ takes = [] }) => takes.map(({ sound }) => sound)));
  assert.equal(zones.length, MOST.zones);
  assert.equal(made.takesLeft, 20000 - 9 - placed.size, 'each region once, not once for each zone');
  // Takes that are all recordings of another note give nothing, with room for them: each look counts all the same.
  const apart = (take) => ['<region> sample=a0.wav lokey=0 hikey=127 pitch_keytrack=50 seq_length=2 seq_position=1',
    ...Array.from({ length: 20000 - 1 }, (_, i) => `<region> sample=a${i % 600}.wav lokey=0 hikey=127 pitch_keytrack=50 pitch_keycenter=20 seq_length=2 seq_position=${take}`)].join('\n');
  // A look at one of another note puts it in a Set, so the adds count the looks: 128 zones each looking at all 19,999 would be
  // 2.56 million; the file may cost 4 looks for each region it can have (20,000). A count, since the time hardly shows it.
  const add = Set.prototype.add, text = apart(2);
  let adds = 0, none;
  Set.prototype.add = function (value) { adds++; return add.call(this, value); };
  try { none = of(text); } finally { Set.prototype.add = add; }
  assert.deepEqual([none.instrument.sampler.zones.some(({ takes }) => takes), none.takesLeft], [false, 0]);
  assert.ok(adds <= 4 * 20000 + 1000, adds + ' looks');
});

test('a recording that does not follow the key is a zone for each key, as it is', () => {
  const made = of('<region> sample=hit.wav lokey=36 hikey=38 pitch_keycenter=36 pitch_keytrack=0');
  assert.deepEqual(zonesOf(made), [[1, 36, 36, 36, 0, 1], [1, 37, 37, 37, 0, 1], [1, 38, 38, 38, 0, 1]]);
});

test('one that cannot be played says why', () => {
  assert.throws(() => of(''), /there is nothing in it that Wave can play/);
  assert.throws(() => of('<region> sample=../outside.wav key=60 <region> sample=*sine key=61 <region> sample=a.wav key=x'), /there is nothing in it that Wave can play/);
  assert.throws(() => of('<region> sample=a.wav lokey=128 hikey=130 <region> sample=b.wav lokey=-5 hikey=-1'), /there is nothing in it that Wave can play/, 'no key plays them');
  // Each key with a sound of its own is 128 zones, which a sampler has room for. (Layers: below.)
  assert.ok(MOST.zones >= 128);
  const many = Array.from({ length: 128 }, (_, i) => '<region> sample=' + (i % 2) + '.wav key=' + i).join('\n');
  assert.equal(zonesOf(of(many)).length, 128);
});

test('a folder: its .sfz files in order, the ones with key switches left out, and known by what is in them', () => {
  assert.deepEqual(Sfz.toRead(['b.sfz', 'a.wav', 'Violin 10.sfz', 'Violin 9.SFZ', 'A.sfz', 'notes.txt']), ['A.sfz', 'b.sfz', 'Violin 9.SFZ', 'Violin 10.sfz']);
  const many = Sfz.toRead(Array.from({ length: Sfz.MOST_FILES + 5 }, (_, i) => 'x' + (Sfz.MOST_FILES + 4 - i) + '.sfz'));
  assert.deepEqual([many.length, many[0], many[many.length - 1]], [Sfz.MOST_FILES, 'x0.sfz', 'x' + (Sfz.MOST_FILES - 1) + '.sfz'], 'the first ones in order, and no more');
  const files = [
    { name: 'Cello.sfz', text: '<region> sample=a.wav' }, { name: 'Cello-KS.sfz', text: '<group> sw_last=c2 <region> sample=a.wav' },
    { name: 'Odd.sfz', text: '<region> sample=a.wav\n'.repeat(20001) }, { name: 'Long.sfz', text: null, why: 'it is too long.' },
  ];
  const found = Sfz.folder('VSCO', files, 6);
  assert.deepEqual([found.name, found.presets.map(({ name, bank, program }) => [name, bank, program]), found.switches, found.read, found.total], ['VSCO', [['Cello', 0, 0], ['Odd', 0, 1], ['Long', 0, 2]], 1, 4, 6]);
  // What is wrong is said when one loads it.
  assert.deepEqual([1, 2].map((i) => { try { Sfz.instrument(found.files[i]); } catch (err) { return err.message; } return ''; }), ['it has too many parts.', 'it is too long.']);
  assert.equal(Sfz.folder('Another name', files).print, found.print);
  assert.notEqual(Sfz.folder('VSCO', [{ ...files[0], text: '<region> sample=b.wav' }]).print, found.print);
  assert.throws(() => Sfz.folder('Empty', []), /there is no \.sfz file in it/);
  assert.throws(() => Sfz.folder('Switches', [files[1]]), /all its \.sfz files have key switches/);
});

test('a folder is read as far as there is room: what is read counts, also what is too long or cannot be used', async () => {
  const asked = [], sizes = { 'a.sfz': 10, 'b.sfz': Sfz.MOST_TEXT + 1, 'c.sfz': -1 };
  const read = async (name, length) => {
    asked.push([name, length]);
    if (sizes[name] < 0) throw new Error('c.sfz is not there any more');
    return new TextEncoder().encode('<region> sample=x.wav'.padEnd(sizes[name] || Sfz.MOST_TEXT, ' ')).subarray(0, length);
  };
  const names = ['notes.txt', 'c.sfz', 'b.sfz', 'a.sfz', ...Array.from({ length: 30 }, (_, i) => 'z' + String(i).padStart(2, '0') + '.sfz')];
  const found = await Sfz.readFolder('Big', names, read);
  assert.deepEqual(asked.slice(0, 3), [['a.sfz', Sfz.MOST_TEXT + 1], ['b.sfz', Sfz.MOST_TEXT + 1], ['c.sfz', Sfz.MOST_TEXT + 1]], 'in order, and never more than one may have');
  // 4 MB each: a, b and 15 of the others are read, and then no more.
  assert.equal(Sfz.MOST_READ / Sfz.MOST_TEXT, 16);
  assert.deepEqual([found.read, found.total, found.presets.length, asked.length], [18, 33, 18, 18]);
  const why = (i) => { try { Sfz.instrument(found.files[i]); return ''; } catch (err) { return err.message; } };
  assert.deepEqual([why(0), why(1), why(2)], ['', 'it is too long.', 'it cannot be read: c.sfz is not there any more']);
});

test('in the list of presets they are a sampler\'s, under the folder\'s name', () => {
  const found = { ...Sfz.folder('VSCO', [{ name: 'Cello.sfz', text: '<region> sample=a.wav' }]), file: 'VSCO', sfz: true };
  const listed = Presets.list('sampler', [], '', found);
  assert.deepEqual(listed[0], { id: Presets.ofFont(found.print, 0), name: 'Cello', group: 'SFZ: VSCO', mine: false, index: 0, note: '' });
  assert.equal(Presets.list('drums', [], '', found).filter(({ index }) => index !== undefined).length, 0);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const MP4 = require('../src/mp4.js');

const fixture = (name) => new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name)));

// A made-up decoder configuration and frames: the muxer only stores them.
const AVCC = Uint8Array.from([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 2, 0x68, 0xee]);
const sample = (size, key) => ({ data: new Uint8Array(size).fill(size & 255), key });
const frames = (n) => Array.from({ length: n }, (_, i) => sample(10 + i, i % 4 === 0));

test('info reads an ffmpeg file with B-frames and the index at the end', () => {
  const got = MP4.info(fixture('testsrc-12f-16fps.mp4'));
  assert.deepStrictEqual(got, { frames: 12, fps: 16, width: 64, height: 48, seconds: 0.75 });
});

test('info reads an ffmpeg file with the index first and another frame rate', () => {
  const got = MP4.info(fixture('testsrc-7f-24fps.mp4'));
  assert.strictEqual(got.frames, 7);
  assert.strictEqual(got.fps, 24);
  assert.strictEqual(got.width, 64);
  assert.strictEqual(got.height, 48);
});

test('description reads the text a generator stored in the file', () => {
  const text = MP4.description(fixture('described-3f.mp4'));
  assert.ok(text.startsWith('A girl smiles, static camera.\nNegative prompt: blurry, extra fingers\nSteps: 4, Sampler: Euler'), text);
  assert.ok(text.endsWith('Refiner switch at: 0.5'), text);
  assert.strictEqual(MP4.info(fixture('described-3f.mp4')).frames, 3);
});

test('description falls back to the comment, and is empty when there is neither', () => {
  assert.strictEqual(MP4.description(fixture('commented-3f.mp4')), 'only a comment');
  assert.strictEqual(MP4.description(fixture('testsrc-7f-24fps.mp4')), '');
  assert.strictEqual(MP4.description(new Uint8Array(64)), '');
  assert.strictEqual(MP4.description(new Uint8Array(0)), '');
});

test('description accepts an ArrayBuffer, and survives a file cut short', () => {
  const bytes = fixture('described-3f.mp4');
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  assert.ok(MP4.description(buffer).startsWith('A girl smiles'));
  for (let cut = 0; cut < bytes.length; cut += 7) {
    assert.strictEqual(typeof MP4.description(bytes.subarray(0, cut)), 'string');
  }
});

test('a frame count is believed only when it fits the length of the video', () => {
  // Forge clips: 49 frames at 16 fps play for 3.0625 s.
  assert.strictEqual(MP4.framesFit({ frames: 49, fps: 16 }, 3.0625), true);
  assert.strictEqual(MP4.framesFit({ frames: 81, fps: 16 }, 5.06), true);
  assert.strictEqual(MP4.framesFit({ frames: 1, fps: 16 }, 0.0625), true);
  // A little slack: the player's length is not exact.
  assert.strictEqual(MP4.framesFit({ frames: 49, fps: 16 }, 3.0), true);
  // A header that claims far more frames than the video has time for.
  assert.strictEqual(MP4.framesFit({ frames: 3000000, fps: 16 }, 3.0625), false);
  assert.strictEqual(MP4.framesFit({ frames: 200, fps: 16 }, 3.0625), false);
  // No usable length to hold it against: nothing to say.
  assert.strictEqual(MP4.framesFit({ frames: 49, fps: 16 }, NaN), true);
  assert.strictEqual(MP4.framesFit({ frames: 49, fps: 16 }, Infinity), true);
});

test('info accepts an ArrayBuffer as well as a byte array', () => {
  const bytes = fixture('testsrc-7f-24fps.mp4');
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  assert.strictEqual(MP4.info(buffer).frames, 7);
});

test('what mux writes, info reads back', () => {
  const file = MP4.mux({ width: 640, height: 480, fps: 16, avcC: AVCC, samples: frames(81) });
  const got = MP4.info(file);
  assert.deepStrictEqual(got, { frames: 81, fps: 16, width: 640, height: 480, seconds: 81 / 16 });
});

test('mux keeps a fractional frame rate', () => {
  const got = MP4.info(MP4.mux({ width: 64, height: 64, fps: 23.976, avcC: AVCC, samples: frames(5) }));
  assert.ok(Math.abs(got.fps - 23.976) < 0.001, String(got.fps));
});

test('mux puts the frames after the index, at the offset the index names', () => {
  const samples = frames(6);
  const file = MP4.mux({ width: 64, height: 64, fps: 16, avcC: AVCC, samples });
  const view = new DataView(file.buffer);
  const text = Buffer.from(file).toString('latin1');
  const stco = text.indexOf('stco');
  assert.ok(text.indexOf('moov') < text.indexOf('mdat'), 'index first, so the file can start playing at once');
  const offset = view.getUint32(stco + 12);
  assert.strictEqual(offset, text.indexOf('mdat') + 4);
  let at = offset;
  for (const s of samples) {
    assert.deepStrictEqual(file.subarray(at, at + s.data.length), s.data);
    at += s.data.length;
  }
  assert.strictEqual(at, file.length);
});

test('mux lists the key frames, counted from one', () => {
  const file = MP4.mux({ width: 64, height: 64, fps: 16, avcC: AVCC, samples: frames(9) });
  const view = new DataView(file.buffer);
  const stss = Buffer.from(file).toString('latin1').indexOf('stss');
  const count = view.getUint32(stss + 8);
  const keys = Array.from({ length: count }, (_, i) => view.getUint32(stss + 12 + i * 4));
  assert.deepStrictEqual(keys, [1, 5, 9]);
});

test('mux says what the colours are when told, and says nothing when not', () => {
  const base = { width: 64, height: 64, fps: 16, avcC: AVCC, samples: frames(3) };
  const plain = MP4.mux(base);
  assert.strictEqual(Buffer.from(plain).toString('latin1').indexOf('colr'), -1);

  const file = MP4.mux({ ...base, colour: { primaries: 1, transfer: 13, matrix: 6, fullRange: false } });
  const text = Buffer.from(file).toString('latin1');
  const at = text.indexOf('colr');
  assert.ok(at > text.indexOf('avcC'), 'the colour box comes after the decoder configuration, inside the sample entry');
  assert.ok(at < text.indexOf('stts'));
  const view = new DataView(file.buffer);
  assert.strictEqual(view.getUint32(at - 4), 19, 'box size: 8 + nclx + three codes + one flag byte');
  assert.strictEqual(text.slice(at + 4, at + 8), 'nclx');
  assert.deepStrictEqual([view.getUint16(at + 8), view.getUint16(at + 10), view.getUint16(at + 12)], [1, 13, 6]);
  assert.strictEqual(file[at + 14], 0, 'limited range');
  assert.strictEqual(MP4.mux({ ...base, colour: { primaries: 1, transfer: 1, matrix: 1, fullRange: true } })[at + 14], 0x80, 'full range is the top bit');
  // the sample entry's size grew by the box, and the frames still sit where the index says
  assert.deepStrictEqual(MP4.info(file), MP4.info(plain));
  assert.strictEqual(file.length, plain.length + 19);
  const stco = text.indexOf('stco');
  assert.strictEqual(view.getUint32(stco + 12), text.indexOf('mdat') + 4);
});

test('mux turns away colour codes that do not fit the box', () => {
  const base = { width: 64, height: 64, fps: 16, avcC: AVCC, samples: frames(2) };
  for (const colour of [{ primaries: 1, transfer: 13 }, { primaries: -1, transfer: 13, matrix: 6 }, { primaries: 1, transfer: 70000, matrix: 6 }, { primaries: 1.5, transfer: 13, matrix: 6 }, 'bt709', 7]) {
    assert.throws(() => MP4.mux({ ...base, colour }), /colour/, JSON.stringify(colour));
  }
});

test('mux refuses input it cannot make a playable file from', () => {
  const ok = { width: 64, height: 64, fps: 16, avcC: AVCC, samples: frames(2) };
  assert.throws(() => MP4.mux({ ...ok, samples: [] }), /No frames/);
  assert.throws(() => MP4.mux({ ...ok, avcC: null }), /decoder configuration/);
  assert.throws(() => MP4.mux({ ...ok, fps: 0 }), /Frame rate/);
  assert.throws(() => MP4.mux({ ...ok, samples: [sample(4, false)] }), /key frame/);
});

// ---------- hostile input ----------

test('info throws a plain error for files that are not video', () => {
  for (const bytes of [new Uint8Array(0), new Uint8Array(7), new Uint8Array(1024), Uint8Array.from('not a video at all, just text', (c) => c.charCodeAt(0))]) {
    assert.throws(() => MP4.info(bytes), Error);
  }
});

test('info survives every truncation of a real file', () => {
  const bytes = fixture('testsrc-12f-16fps.mp4');
  for (let n = 0; n < bytes.length; n++) {
    try {
      MP4.info(bytes.subarray(0, n));
    } catch (err) {
      assert.ok(err instanceof Error);
    }
  }
});

test('info survives every single-byte corruption of the index', () => {
  const bytes = fixture('testsrc-7f-24fps.mp4');
  const start = Buffer.from(bytes).toString('latin1').indexOf('moov') - 4;
  for (let i = start; i < Math.min(bytes.length, start + 900); i++) {
    const copy = bytes.slice();
    copy[i] ^= 0xff;
    try {
      const got = MP4.info(copy);
      assert.ok(got.frames > 0 && got.fps > 0);
    } catch (err) {
      assert.ok(err instanceof Error);
    }
  }
});

test('info is quick on a megabyte of boxes that lead nowhere', () => {
  // Thousands of nested and empty containers: must stop on the box budget, not hang.
  const junk = new Uint8Array(1024 * 1024);
  const view = new DataView(junk.buffer);
  const name = [0x6d, 0x6f, 0x6f, 0x76]; // "moov"
  for (let at = 0; at + 8 <= junk.length; at += 8) {
    view.setUint32(at, at % 64 === 0 ? junk.length - at : 8);
    junk.set(name, at + 4);
  }
  const began = Date.now();
  assert.throws(() => MP4.info(junk), Error);
  assert.ok(Date.now() - began < 2000, 'took ' + (Date.now() - began) + ' ms');
});

test('info does not trust a table that claims more entries than it holds', () => {
  const file = MP4.mux({ width: 64, height: 64, fps: 16, avcC: AVCC, samples: frames(3) });
  const stts = Buffer.from(file).toString('latin1').indexOf('stts');
  new DataView(file.buffer).setUint32(stts + 8, 0xffffffff);
  const began = Date.now();
  const got = MP4.info(file);
  assert.strictEqual(got.frames, 3);
  assert.ok(Date.now() - began < 500);
});

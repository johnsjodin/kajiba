'use strict';
const test = require('node:test');
const assert = require('node:assert');
const WebP = require('../src/webp.js');

const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

// One RIFF chunk, padded to an even length.
function riffChunk(type, data) {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  out.set(text(type));
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

// A made-up still WebP file: the writer only moves the picture data, so any bytes do.
function stillFile(chunks) {
  const body = chunks.map(([type, data]) => riffChunk(type, data));
  const size = 4 + body.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(8 + size);
  out.set(text('RIFF'));
  new DataView(out.buffer).setUint32(4, size, true);
  out.set(text('WEBP'), 8);
  let at = 12;
  for (const c of body) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const lossy = (size, fill) => stillFile([['VP8 ', new Uint8Array(size).fill(fill)]]);

// Reads an animated WebP back, on its own terms (not with the writer's code).
function read(file) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tagAt = (at) => String.fromCharCode(...file.subarray(at, at + 4));
  const u24 = (at) => file[at] | (file[at + 1] << 8) | (file[at + 2] << 16);
  assert.strictEqual(tagAt(0), 'RIFF');
  assert.strictEqual(view.getUint32(4, true), file.length - 8, 'the RIFF size covers the whole file');
  assert.strictEqual(tagAt(8), 'WEBP');
  const top = [];
  for (let at = 12; at < file.length;) {
    const size = view.getUint32(at + 4, true);
    top.push({ type: tagAt(at), at: at + 8, size });
    at += 8 + size + (size & 1);
    assert.ok(at <= file.length, 'a chunk runs past the end of the file');
  }
  const frames = top.filter((c) => c.type === 'ANMF').map((c) => {
    const inner = [];
    for (let at = c.at + 16; at < c.at + c.size;) {
      const size = view.getUint32(at + 4, true);
      inner.push({ type: tagAt(at), data: file.slice(at + 8, at + 8 + size) });
      at += 8 + size + (size & 1);
    }
    return { x: u24(c.at), y: u24(c.at + 3), width: u24(c.at + 6) + 1, height: u24(c.at + 9) + 1, ms: u24(c.at + 12), flags: file[c.at + 15], inner };
  });
  const vp8x = top.find((c) => c.type === 'VP8X');
  const anim = top.find((c) => c.type === 'ANIM');
  return {
    order: top.map((c) => c.type),
    flags: file[vp8x.at],
    width: u24(vp8x.at + 4) + 1,
    height: u24(vp8x.at + 7) + 1,
    loops: view.getUint16(anim.at + 4, true),
    frames,
  };
}

test('the file is an animated WebP of the given size that loops forever', () => {
  const got = read(WebP.animate({ width: 480, height: 270, frames: [lossy(10, 1), lossy(12, 2)], delays: [62, 63] }));
  assert.deepStrictEqual(got.order, ['VP8X', 'ANIM', 'ANMF', 'ANMF']);
  assert.strictEqual(got.width, 480);
  assert.strictEqual(got.height, 270);
  assert.strictEqual(got.flags, 0x02, 'animation, no alpha');
  assert.strictEqual(got.loops, 0);
});

test('every frame is stored once, in order, whole, with its time', () => {
  const files = [lossy(10, 1), lossy(11, 2), lossy(300, 3)];
  const got = read(WebP.animate({ width: 64, height: 48, frames: files, delays: [63, 62, 1000] }));
  assert.strictEqual(got.frames.length, 3);
  got.frames.forEach((frame, i) => {
    assert.deepStrictEqual([frame.x, frame.y, frame.width, frame.height], [0, 0, 64, 48]);
    assert.strictEqual(frame.flags, 2, 'drawn over the frame before, not blended');
    assert.deepStrictEqual(frame.inner.map((c) => c.type), ['VP8 ']);
    assert.deepStrictEqual(frame.inner[0].data, new Uint8Array([10, 11, 300][i]).fill(i + 1));
  });
  assert.deepStrictEqual(got.frames.map((f) => f.ms), [63, 62, 1000]);
});

test('picture data of an odd length is padded, and the next frame still reads back', () => {
  const got = read(WebP.animate({ width: 2, height: 2, frames: [lossy(7, 9), lossy(5, 8), lossy(4, 7)], delays: [10, 10, 10] }));
  assert.deepStrictEqual(got.frames.map((f) => f.inner[0].data.length), [7, 5, 4]);
  assert.deepStrictEqual(got.frames[1].inner[0].data, new Uint8Array(5).fill(8));
});

test('a lossless picture keeps its data, and its alpha is announced', () => {
  const opaque = stillFile([['VP8L', Uint8Array.from([0x2f, 1, 2, 3, 0x00, 5, 6])]]);
  const seeThrough = stillFile([['VP8L', Uint8Array.from([0x2f, 1, 2, 3, 0x10, 5, 6])]]);
  assert.strictEqual(read(WebP.animate({ width: 4, height: 4, frames: [opaque], delays: [10] })).flags, 0x02);
  const got = read(WebP.animate({ width: 4, height: 4, frames: [opaque, seeThrough], delays: [10, 10] }));
  assert.strictEqual(got.flags, 0x12, 'animation and alpha');
  assert.deepStrictEqual(got.frames[1].inner[0], { type: 'VP8L', data: Uint8Array.from([0x2f, 1, 2, 3, 0x10, 5, 6]) });
});

test('a lossy picture with an alpha plane keeps both, alpha first', () => {
  const file = stillFile([
    ['VP8X', new Uint8Array(10)], ['ICCP', new Uint8Array(3)], ['ALPH', Uint8Array.of(1, 2, 3)], ['VP8 ', Uint8Array.of(4, 5)], ['EXIF', new Uint8Array(4)],
  ]);
  const got = read(WebP.animate({ width: 4, height: 4, frames: [file], delays: [10] }));
  assert.strictEqual(got.flags, 0x12);
  assert.deepStrictEqual(got.frames[0].inner, [
    { type: 'ALPH', data: Uint8Array.of(1, 2, 3) },
    { type: 'VP8 ', data: Uint8Array.of(4, 5) },
  ]);
});

test('delays add up to the length of the animation', () => {
  assert.deepStrictEqual(WebP.delays(4, 16), [63, 62, 63, 62]);
  assert.strictEqual(WebP.delays(81, 16).reduce((a, b) => a + b, 0), Math.round((81 * 1000) / 16));
  assert.deepStrictEqual(WebP.delays(3, 24), [42, 41, 42]);
  assert.deepStrictEqual(WebP.delays(2, 1), [1000, 1000]);
  assert.ok(WebP.delays(5, 5000).every((d) => d >= 1), 'no frame takes no time');
});

test('still accepts an ArrayBuffer and ignores what is after the RIFF size', () => {
  const file = lossy(6, 3);
  const longer = new Uint8Array(file.length + 9);
  longer.set(file);
  longer.set(text('VP8 '), file.length);
  assert.strictEqual(WebP.still(longer).chunks.length, 1);
  assert.strictEqual(WebP.still(file.buffer.slice(0)).chunks[0].data.length, 6);
});

test('animate refuses input it cannot make a playable file from', () => {
  const ok = { width: 4, height: 4, frames: [lossy(4, 1)], delays: [10] };
  assert.throws(() => WebP.animate({ ...ok, frames: [] }), /no frames/);
  assert.throws(() => WebP.animate({ ...ok, delays: [10, 10] }), /needs a time/);
  assert.throws(() => WebP.animate({ ...ok, width: 0 }), /pixels on each side/);
  assert.throws(() => WebP.animate({ ...ok, height: 16384 }), /pixels on each side/);
  assert.throws(() => WebP.animate({ ...ok, delays: [0x1000000] }), /milliseconds/);
  assert.throws(() => WebP.animate({ ...ok, frames: [new Uint8Array(40)] }), /Not a WebP/);
  assert.throws(() => WebP.animate({ ...ok, frames: [stillFile([['EXIF', new Uint8Array(4)]])] }), /no image data/);
  assert.throws(() => WebP.animate({ ...ok, frames: [lossy(40, 1).subarray(0, 30)] }), /cut short/);
});

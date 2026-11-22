'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Gif = require('../src/gif.js');

// ---------- a GIF reader, written separately from the writer ----------

function unpack(codeBytes, pixelCount) {
  const CLEAR = 256;
  const END = 257;
  let table = [];
  const reset = () => {
    table = [];
    for (let i = 0; i < 256; i++) table.push([i]);
    table.push(null, null);
  };
  reset();
  const out = [];
  let size = 9;
  let bits = 0;
  let cur = 0;
  let prev = null;
  for (const byte of codeBytes) {
    cur |= byte << bits;
    bits += 8;
    while (bits >= size) {
      const code = cur & ((1 << size) - 1);
      cur >>>= size;
      bits -= size;
      if (code === CLEAR) {
        reset();
        size = 9;
        prev = null;
        continue;
      }
      if (code === END) return out;
      let entry;
      if (code < table.length) entry = table[code];
      else if (code === table.length && prev) entry = prev.concat(prev[0]);
      else throw new Error('bad LZW code ' + code + ' with ' + table.length + ' entries');
      for (const v of entry) out.push(v);
      if (prev && table.length < 4096) table.push(prev.concat(entry[0]));
      if (table.length === (1 << size) && size < 12) size++;
      prev = entry;
    }
  }
  assert.fail('no end code after ' + out.length + ' of ' + pixelCount + ' pixels');
  return out;
}

function decode(file) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  assert.strictEqual(Buffer.from(file.subarray(0, 6)).toString('latin1'), 'GIF89a');
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  assert.strictEqual(file[10], 0xf7);
  const palette = file.subarray(13, 13 + 768);
  let at = 13 + 768;
  const frames = [];
  let loops = null;
  let delay = null;
  for (;;) {
    const kind = file[at++];
    if (kind === 0x3b) break;
    if (kind === 0x21) {
      const label = file[at++];
      if (label === 0xf9) {
        assert.strictEqual(file[at], 4);
        delay = view.getUint16(at + 2, true);
        at += 6;
      } else if (label === 0xff) {
        assert.strictEqual(Buffer.from(file.subarray(at + 1, at + 12)).toString('latin1'), 'NETSCAPE2.0');
        loops = view.getUint16(at + 14, true);
        at += 17;
      } else {
        assert.fail('unexpected extension ' + label);
      }
    } else if (kind === 0x2c) {
      assert.deepStrictEqual([0, 2, 4, 6].map((o) => view.getUint16(at + o, true)), [0, 0, width, height]);
      at += 9;
      assert.strictEqual(file[at++], 8);
      const codes = [];
      for (;;) {
        const n = file[at++];
        if (!n) break;
        for (let i = 0; i < n; i++) codes.push(file[at++]);
      }
      const indices = unpack(codes, width * height);
      assert.strictEqual(indices.length, width * height);
      frames.push({ delay, indices });
    } else {
      assert.fail('unexpected block ' + kind + ' at ' + (at - 1));
    }
  }
  assert.strictEqual(at, file.length);
  return { width, height, palette, loops, frames };
}

const colourAt = (gif, frame, pixel) => Array.from(gif.palette.subarray(gif.frames[frame].indices[pixel] * 3, gif.frames[frame].indices[pixel] * 3 + 3));

function image(width, height, colourOf) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const [r, g, b] = colourOf(p % width, Math.floor(p / width));
    rgba.set([r, g, b, 255], p * 4);
  }
  return rgba;
}

function make(width, height, pictures, fps = 16) {
  const gif = Gif.encoder(width, height);
  pictures.forEach((p) => gif.sample(p));
  gif.finishPalette();
  const delays = Gif.delays(pictures.length, fps);
  pictures.forEach((p, i) => gif.addFrame(p, delays[i]));
  return gif.finish();
}

// ---------- tests ----------

test('a few flat colours come back exactly', () => {
  const colours = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [240, 240, 240], [20, 20, 30]];
  const a = image(8, 6, (x, y) => colours[(x + y) % colours.length]);
  const b = image(8, 6, (x) => colours[x % 2]);
  const gif = decode(make(8, 6, [a, b]));
  assert.strictEqual(gif.width, 8);
  assert.strictEqual(gif.height, 6);
  assert.strictEqual(gif.loops, 0, 'loops forever');
  assert.strictEqual(gif.frames.length, 2);
  for (const [f, picture] of [a, b].entries()) {
    for (let p = 0; p < 48; p++) assert.deepStrictEqual(colourAt(gif, f, p), Array.from(picture.subarray(p * 4, p * 4 + 3)));
  }
});

test('a smooth gradient with far more than 256 colours stays close', () => {
  const picture = image(128, 128, (x, y) => [x * 2, y * 2, (x + y) & 255]);
  const gif = decode(make(128, 128, [picture]));
  let worst = 0;
  let total = 0;
  for (let p = 0; p < 128 * 128; p++) {
    const got = colourAt(gif, 0, p);
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(got[c] - picture[p * 4 + c]);
      worst = Math.max(worst, d);
      total += d;
    }
  }
  assert.ok(total / (128 * 128 * 3) < 8, 'mean error ' + total / (128 * 128 * 3));
  assert.ok(worst < 64, 'worst error ' + worst);
});

test('noise survives the string table filling up and starting over', () => {
  let seed = 12345;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  const colours = Array.from({ length: 200 }, (_, i) => [i, 255 - i, (i * 37) & 255]);
  const picture = image(200, 150, () => colours[rand() % colours.length]);
  const gif = decode(make(200, 150, [picture]));
  for (let p = 0; p < 200 * 150; p += 7) {
    const got = colourAt(gif, 0, p);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c] - picture[p * 4 + c]) <= 8, 'pixel ' + p);
  }
});

test('one flat colour, and a single pixel, are valid pictures', () => {
  const flat = decode(make(40, 30, [image(40, 30, () => [9, 99, 199])]));
  assert.deepStrictEqual(colourAt(flat, 0, 0), [9, 99, 199]);
  assert.deepStrictEqual(colourAt(flat, 0, 1199), [9, 99, 199]);
  const dot = decode(make(1, 1, [image(1, 1, () => [1, 2, 3])]));
  assert.deepStrictEqual(colourAt(dot, 0, 0), [1, 2, 3]);
});

test('a colour that was not sampled gets the closest palette entry', () => {
  const gif = Gif.encoder(2, 1);
  gif.sample(image(2, 1, (x) => (x ? [250, 250, 250] : [5, 5, 5])));
  gif.finishPalette();
  gif.addFrame(image(2, 1, (x) => (x ? [200, 210, 220] : [60, 40, 50])), 6);
  const got = decode(gif.finish());
  assert.deepStrictEqual(colourAt(got, 0, 0), [5, 5, 5]);
  assert.deepStrictEqual(colourAt(got, 0, 1), [250, 250, 250]);
});

test('a GIF goes up to 50 fps, where every frame is still two hundredths or more', () => {
  assert.strictEqual(Gif.MAX_FPS, 50);
  assert.strictEqual(Gif.rateProblem(50), '');
  assert.strictEqual(Gif.rateProblem(16), '');
  assert.match(Gif.rateProblem(50.01), /at most 50 frames per second/);
  assert.match(Gif.rateProblem(120), /at most 50/);
  for (const fps of [50, 48, 40, 33.33, 30, 29.97, 24, 23.98, 16, 1]) {
    const d = Gif.delays(200, fps);
    assert.ok(d.every((x) => x >= 2), fps + ' fps: ' + d.slice(0, 10));
  }
});

test('delays add up to the real length and never drop below one', () => {
  const at16 = Gif.delays(81, 16);
  assert.strictEqual(at16.length, 81);
  assert.strictEqual(at16.reduce((a, b) => a + b, 0), Math.round((81 * 100) / 16));
  assert.ok(at16.every((d) => d === 6 || d === 7));
  assert.deepStrictEqual(Gif.delays(4, 10), [10, 10, 10, 10]);
  assert.ok(Gif.delays(10, 120).every((d) => d >= 1));
});

test('each frame carries its delay', () => {
  const picture = image(4, 4, () => [1, 2, 3]);
  const gif = decode(make(4, 4, [picture, picture, picture, picture], 16));
  assert.deepStrictEqual(gif.frames.map((f) => f.delay), Gif.delays(4, 16));
});

test('the encoder refuses frames and orders it cannot use', () => {
  assert.throws(() => Gif.encoder(0, 10), /between 1 and 65535/);
  assert.throws(() => Gif.encoder(70000, 10), /between 1 and 65535/);
  assert.throws(() => Gif.encoder(1.5, 10), /between 1 and 65535/);
  const gif = Gif.encoder(2, 2);
  assert.throws(() => gif.sample(new Uint8ClampedArray(3)), /wrong size/);
  assert.throws(() => gif.finishPalette(), /No frames were sampled/);
  assert.throws(() => gif.addFrame(image(2, 2, () => [0, 0, 0]), 6), /palette before/);
  gif.sample(image(2, 2, () => [0, 0, 0]));
  gif.finishPalette();
  assert.throws(() => gif.sample(image(2, 2, () => [0, 0, 0])), /already made/);
  assert.throws(() => gif.addFrame(new Uint8ClampedArray(5), 6), /wrong size/);
  assert.throws(() => gif.finish(), /No frames to write/);
});

test('a megabyte of noise in full colour encodes quickly and reads back', () => {
  let seed = 99;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 8; };
  const picture = image(512, 512, () => [rand() & 255, rand() & 255, rand() & 255]);
  const began = Date.now();
  const file = make(512, 512, [picture]);
  const took = Date.now() - began;
  assert.ok(took < 5000, 'took ' + took + ' ms');
  assert.strictEqual(decode(file).frames[0].indices.length, 512 * 512);
});

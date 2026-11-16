'use strict';
const test = require('node:test');
const assert = require('node:assert');
const WebM = require('../src/webm.js');

const sample = (size, key) => ({ data: new Uint8Array(size).fill((size * 7) & 255), key });
const frames = (n, keyEvery = 4) => Array.from({ length: n }, (_, i) => sample(20 + i, i % keyEvery === 0));

// A small EBML reader, written separately from the writer: [{ id, start, end, children }].
const MASTERS = new Set(['1a45dfa3', '18538067', '1549a966', '1654ae6b', 'ae', 'e0', '1f43b675', '1c53bb6b', 'bb', 'b7']);

function read(bytes, start, end) {
  const out = [];
  let at = start;
  while (at < end) {
    const idLen = Math.clz32(bytes[at]) - 23;
    const id = Buffer.from(bytes.subarray(at, at + idLen)).toString('hex');
    at += idLen;
    const sizeLen = Math.clz32(bytes[at]) - 23;
    let size = bytes[at] & (0xff >> sizeLen);
    for (let i = 1; i < sizeLen; i++) size = size * 256 + bytes[at + i];
    at += sizeLen;
    const node = { id, start: at, end: at + size };
    assert.ok(node.end <= end, 'element ' + id + ' runs past its parent');
    if (MASTERS.has(id)) node.children = read(bytes, node.start, node.end);
    out.push(node);
    at = node.end;
  }
  assert.strictEqual(at, end, 'elements fill their parent exactly');
  return out;
}

const child = (node, id) => node.children.find((c) => c.id === id);
const children = (node, id) => node.children.filter((c) => c.id === id);
const number = (bytes, node) => bytes.subarray(node.start, node.end).reduce((n, b) => n * 256 + b, 0);
const text = (bytes, node) => Buffer.from(bytes.subarray(node.start, node.end)).toString('latin1');

function parse(file) {
  const top = read(file, 0, file.length);
  assert.deepStrictEqual(top.map((n) => n.id), ['1a45dfa3', '18538067']);
  return { header: top[0], segment: top[1] };
}

test('the file is a WebM with one video track of the given codec and size', () => {
  const file = WebM.mux({ width: 480, height: 320, fps: 16, codec: 'vp9', samples: frames(10) });
  const { header, segment } = parse(file);
  assert.strictEqual(text(file, child(header, '4282')), 'webm');
  const entry = child(child(segment, '1654ae6b'), 'ae');
  assert.strictEqual(text(file, child(entry, '86')), 'V_VP9');
  assert.strictEqual(number(file, child(entry, '83')), 1, 'track type video');
  assert.strictEqual(number(file, child(entry, '23e383')), 62500000, 'frame length in nanoseconds');
  const video = child(entry, 'e0');
  assert.strictEqual(number(file, child(video, 'b0')), 480);
  assert.strictEqual(number(file, child(video, 'ba')), 320);
});

test('vp8 gets its own codec id', () => {
  const file = WebM.mux({ width: 64, height: 64, fps: 16, codec: 'vp8', samples: frames(2) });
  const entry = child(child(parse(file).segment, '1654ae6b'), 'ae');
  assert.strictEqual(text(file, child(entry, '86')), 'V_VP8');
});

test('duration is the frame count over the frame rate, in milliseconds', () => {
  const file = WebM.mux({ width: 64, height: 64, fps: 16, codec: 'vp9', samples: frames(81) });
  const info = child(parse(file).segment, '1549a966');
  const duration = child(info, '4489');
  assert.strictEqual(new DataView(file.buffer).getFloat64(duration.start), 5062.5);
  assert.strictEqual(number(file, child(info, '2ad7b1')), 1000000);
});

test('every frame is stored once, in order, with its time and key flag', () => {
  const samples = frames(11, 4);
  const file = WebM.mux({ width: 64, height: 64, fps: 16, codec: 'vp9', samples });
  const clusters = children(parse(file).segment, '1f43b675');
  assert.strictEqual(clusters.length, 3, 'one cluster per key frame');
  const got = [];
  for (const cluster of clusters) {
    const base = number(file, child(cluster, 'e7'));
    for (const block of children(cluster, 'a3')) {
      assert.strictEqual(file[block.start], 0x81, 'track 1');
      const offset = (file[block.start + 1] << 8) | file[block.start + 2];
      got.push({ time: base + offset, key: file[block.start + 3] === 0x80, data: file.subarray(block.start + 4, block.end) });
    }
  }
  assert.strictEqual(got.length, samples.length);
  got.forEach((g, i) => {
    assert.strictEqual(g.time, Math.round((i * 1000) / 16));
    assert.strictEqual(g.key, samples[i].key);
    assert.deepStrictEqual(g.data, samples[i].data);
  });
  assert.ok(clusters.every((c) => file[children(c, 'a3')[0].start + 3] === 0x80), 'each cluster starts on a key frame');
});

test('the cue list comes before the clusters and points at each of them', () => {
  const file = WebM.mux({ width: 64, height: 64, fps: 16, codec: 'vp9', samples: frames(11, 4) });
  const { segment } = parse(file);
  const order = segment.children.map((c) => c.id);
  assert.ok(order.indexOf('1c53bb6b') < order.indexOf('1f43b675'));
  const clusters = children(segment, '1f43b675');
  const points = children(child(segment, '1c53bb6b'), 'bb');
  assert.strictEqual(points.length, clusters.length);
  points.forEach((point, i) => {
    const position = number(file, child(child(point, 'b7'), 'f1'));
    const at = segment.start + position;
    assert.strictEqual(Buffer.from(file.subarray(at, at + 4)).toString('hex'), '1f43b675', 'cue ' + i + ' lands on a cluster');
    assert.strictEqual(number(file, child(point, 'b3')), number(file, child(clusters[i], 'e7')));
  });
});

test('a long stretch without key frames is split before the block offset overflows', () => {
  const samples = [sample(8, true)].concat(Array.from({ length: 79 }, () => sample(8, false)));
  const file = WebM.mux({ width: 64, height: 64, fps: 1, codec: 'vp9', samples }); // 80 seconds
  const clusters = children(parse(file).segment, '1f43b675');
  assert.ok(clusters.length >= 3);
  for (const cluster of clusters) {
    for (const block of children(cluster, 'a3')) {
      assert.ok(((file[block.start + 1] << 8) | file[block.start + 2]) <= 32000);
    }
  }
});

test('a large frame gets a longer size field and still reads back', () => {
  const samples = [{ data: new Uint8Array(70000).fill(9), key: true }, sample(3, false)];
  const file = WebM.mux({ width: 64, height: 64, fps: 16, codec: 'vp9', samples });
  const blocks = children(children(parse(file).segment, '1f43b675')[0], 'a3');
  assert.strictEqual(blocks[0].end - blocks[0].start, 70004);
});

test('mux refuses input it cannot make a playable file from', () => {
  const ok = { width: 64, height: 64, fps: 16, codec: 'vp9', samples: frames(2) };
  assert.throws(() => WebM.mux({ ...ok, samples: [] }), /No frames/);
  assert.throws(() => WebM.mux({ ...ok, codec: 'h264' }), /Unknown codec/);
  assert.throws(() => WebM.mux({ ...ok, fps: -1 }), /Frame rate/);
  assert.throws(() => WebM.mux({ ...ok, samples: [sample(4, false)] }), /key frame/);
});

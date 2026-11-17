// Animated WebP writing. A browser can encode one still WebP picture but not an
// animation, so this takes the stills it made (one WebP file per frame) and
// puts their picture data into one animated file: RIFF, VP8X header, ANIM, and
// an ANMF chunk per frame. No browser APIs, so the same file runs in the page
// and in node tests.
(function (root) {
  'use strict';

  const MAX_SIDE = 16383;        // what a still WebP can hold, and so a frame here
  const MAX_DURATION = 0xffffff; // 24 bits of milliseconds
  const PICTURE = new Set(['ALPH', 'VP8 ', 'VP8L']); // the chunks that are the picture itself

  const tag = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

  // The picture chunks of a still WebP file, as { chunks: [{ type, data }], alpha }.
  function still(file) {
    const bytes = file instanceof ArrayBuffer ? new Uint8Array(file) : file;
    if (bytes.length < 20 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WEBP') throw new Error('Not a WebP picture');
    const end = Math.min(bytes.length, 8 + u32(bytes, 4));
    const chunks = [];
    let alpha = false;
    for (let at = 12; at + 8 <= end;) {
      const type = tag(bytes, at);
      const size = u32(bytes, at + 4);
      if (at + 8 + size > end) throw new Error('The WebP picture is cut short');
      const data = bytes.subarray(at + 8, at + 8 + size);
      if (PICTURE.has(type)) chunks.push({ type, data });
      // A lossless picture says in its header whether it uses alpha (bit 4 of the fifth byte).
      if (type === 'ALPH' || (type === 'VP8L' && size >= 5 && (data[4] & 0x10))) alpha = true;
      at += 8 + size + (size & 1);
    }
    if (!chunks.some((c) => c.type === 'VP8 ' || c.type === 'VP8L')) throw new Error('The WebP picture has no image data');
    return { chunks, alpha };
  }

  // Frame times in milliseconds that add up to the right total: 16 fps is
  // 62.5 ms, so the frames get 63, 62, 63, 62, ...
  function delays(count, fps) {
    const out = [];
    let shown = 0;
    for (let i = 1; i <= count; i++) {
      const until = Math.round((i * 1000) / fps);
      out.push(Math.max(1, until - shown));
      shown += out[out.length - 1];
    }
    return out;
  }

  // One RIFF chunk: tag, size, data, and a zero byte when the size is odd.
  function chunk(type, parts) {
    const size = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(8 + size + (size & 1));
    for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i);
    new DataView(out.buffer).setUint32(4, size, true);
    let at = 8;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  const u24 = (v) => Uint8Array.from([v & 255, (v >> 8) & 255, (v >> 16) & 255]);

  // An animated WebP that loops forever. `frames` are still WebP files of the
  // full picture size, `delays` the time each one is shown, in milliseconds.
  function animate({ width, height, frames, delays: times }) {
    if (!(width >= 1 && width <= MAX_SIDE && height >= 1 && height <= MAX_SIDE)) {
      throw new Error('A WebP picture is from 1 to ' + MAX_SIDE + ' pixels on each side');
    }
    if (!frames || !frames.length) throw new Error('There are no frames');
    if (!times || times.length !== frames.length) throw new Error('Every frame needs a time');
    const stills = frames.map(still);
    const body = [];
    stills.forEach((picture, i) => {
      const ms = Math.round(times[i]);
      if (!(ms >= 0 && ms <= MAX_DURATION)) throw new Error('A frame is shown for 0 to ' + MAX_DURATION + ' milliseconds');
      const data = picture.chunks.map((c) => chunk(c.type, [c.data]));
      // Position (in units of two pixels), size minus one, time, and a flag
      // byte: 2 is "draw over what was there, without blending".
      body.push(chunk('ANMF', [u24(0), u24(0), u24(width - 1), u24(height - 1), u24(ms), Uint8Array.of(2), ...data]));
    });
    const flags = 0x02 | (stills.some((s) => s.alpha) ? 0x10 : 0); // animation, and alpha when any frame has it
    const header = chunk('VP8X', [Uint8Array.of(flags, 0, 0, 0), u24(width - 1), u24(height - 1)]);
    const anim = chunk('ANIM', [Uint8Array.of(0, 0, 0, 0), Uint8Array.of(0, 0)]); // background colour, loop count 0 = forever
    const parts = [header, anim, ...body];
    const size = 4 + parts.reduce((sum, p) => sum + p.length, 0);
    if (size > 0xfffffffe) throw new Error('The animation is too large for one WebP file');
    const out = new Uint8Array(8 + size);
    out.set([0x52, 0x49, 0x46, 0x46]); // RIFF
    new DataView(out.buffer).setUint32(4, size, true);
    out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    let at = 12;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  const api = { still, delays, animate, MAX_SIDE };
  root.WebP = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Animated GIF writing: one palette of up to 256 colours for the whole
// animation (median cut over a 15-bit colour histogram), full frames, LZW. No
// browser APIs, so the same file runs in the page and in node tests.
//
// Use: const gif = Gif.encoder(width, height); gif.sample(rgba) for every frame,
// gif.finishPalette(), gif.addFrame(rgba, delay) for every frame, gif.finish().
(function (root) {
  'use strict';

  const BINS = 32768;      // 5 bits per channel
  const MAX_COLOURS = 256;
  const TABLE = 8192;      // LZW string table slots; at most 4096 codes are in use
  const binOf = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
  const CHANNEL = [(bin) => bin >> 10, (bin) => (bin >> 5) & 31, (bin) => bin & 31];

  // A growing byte buffer.
  function bytes() {
    let data = new Uint8Array(1 << 16);
    let length = 0;
    const room = (n) => {
      if (length + n <= data.length) return;
      const next = new Uint8Array(Math.max(data.length * 2, length + n));
      next.set(data.subarray(0, length));
      data = next;
    };
    return {
      push(b) { room(1); data[length++] = b; },
      set(chunk) { room(chunk.length); data.set(chunk, length); length += chunk.length; },
      u16(v) { room(2); data[length++] = v & 255; data[length++] = (v >> 8) & 255; },
      get length() { return length; },
      done() { return data.slice(0, length); },
    };
  }

  // Splits the histogram's colours into at most 256 boxes of similar colours,
  // always cutting the box that holds the most pixels across its widest channel.
  function medianCut(count) {
    const all = [];
    for (let bin = 0; bin < BINS; bin++) if (count[bin] > 0) all.push(bin);
    const describe = (bins) => {
      let weight = 0;
      let channel = 0;
      let range = -1;
      for (let c = 0; c < 3; c++) {
        let lo = 31;
        let hi = 0;
        for (const bin of bins) {
          const v = CHANNEL[c](bin);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (hi - lo > range) {
          range = hi - lo;
          channel = c;
        }
      }
      for (const bin of bins) weight += count[bin];
      return { bins, weight, channel, range };
    };
    const boxes = all.length ? [describe(all)] : [];
    while (boxes.length < MAX_COLOURS) {
      let pick = -1;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].range > 0 && (pick < 0 || boxes[i].weight * boxes[i].range > boxes[pick].weight * boxes[pick].range)) pick = i;
      }
      if (pick < 0) break;
      const box = boxes[pick];
      const get = CHANNEL[box.channel];
      const sorted = box.bins.slice().sort((a, b) => get(a) - get(b));
      let seen = 0;
      let cut = 1;
      for (let i = 0; i < sorted.length - 1; i++) {
        seen += count[sorted[i]];
        cut = i + 1;
        if (seen >= box.weight / 2) break;
      }
      boxes.splice(pick, 1, describe(sorted.slice(0, cut)), describe(sorted.slice(cut)));
    }
    return boxes;
  }

  // GIF's LZW: codes grow from 9 to 12 bits, and the table starts over when full.
  function lzw(indices, out) {
    const CLEAR = 256;
    const END = 257;
    const keys = new Int32Array(TABLE).fill(-1);
    const codes = new Int16Array(TABLE);
    const packed = bytes();
    let next = END + 1;
    let size = 9;
    let cur = 0;
    let shift = 0;
    const emit = (code) => {
      cur |= code << shift;
      shift += size;
      while (shift >= 8) {
        packed.push(cur & 255);
        cur >>>= 8;
        shift -= 8;
      }
    };
    emit(CLEAR);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      let slot = (Math.imul(key, 0x9e3779b1) >>> 19) & (TABLE - 1);
      while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) & (TABLE - 1);
      if (keys[slot] === key) {
        prefix = codes[slot];
        continue;
      }
      emit(prefix);
      if (next === 4096) {
        emit(CLEAR);
        next = END + 1;
        size = 9;
        keys.fill(-1);
      } else {
        if (next >= (1 << size)) size++;
        keys[slot] = key;
        codes[slot] = next++;
      }
      prefix = k;
    }
    emit(prefix);
    emit(END);
    if (shift > 0) packed.push(cur & 255);

    const data = packed.done();
    out.push(8); // minimum code size
    for (let at = 0; at < data.length; at += 255) {
      const chunk = data.subarray(at, Math.min(at + 255, data.length));
      out.push(chunk.length);
      out.set(chunk);
    }
    out.push(0);
  }

  function encoder(width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 65535 || height > 65535) {
      throw new Error('A GIF must be between 1 and 65535 pixels on each side');
    }
    const pixels = width * height;
    const count = new Float64Array(BINS);
    const sums = [new Float64Array(BINS), new Float64Array(BINS), new Float64Array(BINS)];
    const palette = new Uint8Array(MAX_COLOURS * 3);
    const lookup = new Int16Array(BINS).fill(-1);
    const body = bytes();
    let colours = 0;
    let frames = 0;

    const check = (rgba) => {
      if (!rgba || rgba.length !== pixels * 4) throw new Error('A frame has the wrong size for this GIF');
    };

    // Counts a frame's colours for the palette. `step` looks at every nth pixel.
    function sample(rgba, step) {
      check(rgba);
      if (colours) throw new Error('The palette is already made');
      const jump = Math.max(1, Math.floor(step) || 1) * 4;
      for (let i = 0; i < rgba.length; i += jump) {
        const bin = binOf(rgba[i], rgba[i + 1], rgba[i + 2]);
        count[bin]++;
        sums[0][bin] += rgba[i];
        sums[1][bin] += rgba[i + 1];
        sums[2][bin] += rgba[i + 2];
      }
    }

    function finishPalette() {
      const boxes = medianCut(count);
      if (!boxes.length) throw new Error('No frames were sampled for the palette');
      boxes.forEach((box, index) => {
        const total = [0, 0, 0];
        for (const bin of box.bins) {
          lookup[bin] = index;
          for (let c = 0; c < 3; c++) total[c] += sums[c][bin];
        }
        for (let c = 0; c < 3; c++) palette[index * 3 + c] = Math.round(total[c] / box.weight);
      });
      colours = boxes.length;
      return colours;
    }

    // The palette entry closest to a colour that was not seen while sampling.
    function nearest(r, g, b) {
      let best = 0;
      let bestDistance = Infinity;
      for (let i = 0; i < colours; i++) {
        const dr = palette[i * 3] - r;
        const dg = palette[i * 3 + 1] - g;
        const db = palette[i * 3 + 2] - b;
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDistance) {
          bestDistance = d;
          best = i;
        }
      }
      return best;
    }

    // Adds a frame shown for `delay` hundredths of a second.
    function addFrame(rgba, delay) {
      check(rgba);
      if (!colours) throw new Error('Make the palette before adding frames');
      const indices = new Uint8Array(pixels);
      for (let p = 0, i = 0; p < pixels; p++, i += 4) {
        const bin = binOf(rgba[i], rgba[i + 1], rgba[i + 2]);
        let index = lookup[bin];
        if (index < 0) {
          index = nearest(rgba[i], rgba[i + 1], rgba[i + 2]);
          lookup[bin] = index;
        }
        indices[p] = index;
      }
      body.set(Uint8Array.of(0x21, 0xf9, 4, 0x04)); // graphic control: leave the frame in place
      body.u16(Math.min(65535, Math.max(0, Math.round(delay) || 0)));
      body.set(Uint8Array.of(0, 0));
      body.push(0x2c); // image at 0, 0, full size, no local palette
      body.u16(0);
      body.u16(0);
      body.u16(width);
      body.u16(height);
      body.push(0);
      lzw(indices, body);
      frames++;
    }

    function finish() {
      if (!frames) throw new Error('No frames to write');
      const out = bytes();
      out.set(Uint8Array.from('GIF89a', (c) => c.charCodeAt(0)));
      out.u16(width);
      out.u16(height);
      out.set(Uint8Array.of(0xf7, 0, 0)); // global palette of 256 colours
      out.set(palette);
      out.set(Uint8Array.of(0x21, 0xff, 11));
      out.set(Uint8Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)));
      out.set(Uint8Array.of(3, 1, 0, 0, 0)); // loop forever
      out.set(body.done());
      out.push(0x3b);
      return out.done();
    }

    return { sample, finishPalette, addFrame, finish };
  }

  // Frame delays in hundredths of a second that add up to the right total: a
  // GIF cannot say 6.25, so 16 fps becomes 6, 6, 7, 6, ...
  function delays(count, fps) {
    const out = [];
    let shown = 0;
    for (let i = 1; i <= count; i++) {
      const until = Math.round((i * 100) / fps);
      out.push(Math.max(1, until - shown));
      shown += out[out.length - 1];
    }
    return out;
  }

  // GIF frame times are whole hundredths of a second, and browsers show a frame
  // of one hundredth (or none) for a tenth of a second instead. So two
  // hundredths is the shortest that plays right: 50 frames per second.
  const MAX_FPS = 50;

  // Why a sequence at `fps` cannot be a GIF, or ''.
  function rateProblem(fps) {
    return fps > MAX_FPS ? 'A GIF plays at most ' + MAX_FPS + ' frames per second. Set the frame rate to ' + MAX_FPS + ' or lower, or pick another format.' : '';
  }

  const api = { encoder, delays, MAX_FPS, rateProblem };
  root.Gif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

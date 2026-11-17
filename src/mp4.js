// MP4 reading and writing, just enough for this app: read frame count, frame
// rate and size of a video track, and write one H.264 video track from encoded
// frames. No browser APIs, so the same file runs in the page and in node tests.
(function (root) {
  'use strict';

  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
  const MAX_BOXES = 100000;

  // ---------- reading ----------

  function fourcc(view, at) {
    return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  }

  // Calls visit(type, start, end, path) for every box, descending into containers.
  function walk(view, start, end, path, visit, budget) {
    let at = start;
    while (at + 8 <= end) {
      if (--budget.left < 0) throw new Error('Too many boxes: not a usable MP4 file');
      let size = view.getUint32(at);
      const type = fourcc(view, at + 4);
      let head = 8;
      if (size === 1) {
        if (at + 16 > end) break;
        size = view.getUint32(at + 8) * 4294967296 + view.getUint32(at + 12);
        head = 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < head || at + size > end) break;
      visit(type, at + head, at + size, path);
      if (CONTAINERS.has(type)) walk(view, at + head, at + size, path + type + '/', visit, budget);
      at += size;
    }
  }

  // { frames, fps, width, height, seconds } of the first video track.
  function info(buffer) {
    const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tracks = [];
    let track = null;
    walk(view, 0, view.byteLength, '', (type, s, e, path) => {
      if (type === 'trak' && path === 'moov/') {
        track = { video: false, timescale: 0, frames: 0, ticks: 0, width: 0, height: 0 };
        tracks.push(track);
      } else if (!track) {
        return;
      } else if (type === 'tkhd' && e - s >= 84) {
        const v = view.getUint8(s);
        const at = s + (v === 1 ? 88 : 76);
        if (at + 8 <= e) {
          track.width = view.getUint32(at) / 65536;
          track.height = view.getUint32(at + 4) / 65536;
        }
      } else if (type === 'mdhd' && e - s >= 24) {
        track.timescale = view.getUint32(s + (view.getUint8(s) === 1 ? 20 : 12));
      } else if (type === 'hdlr' && e - s >= 12) {
        track.video = fourcc(view, s + 8) === 'vide';
      } else if (type === 'stts' && e - s >= 8) {
        const count = Math.min(view.getUint32(s + 4), Math.floor((e - s - 8) / 8));
        for (let i = 0; i < count; i++) {
          const n = view.getUint32(s + 8 + i * 8);
          track.frames += n;
          track.ticks += n * view.getUint32(s + 12 + i * 8);
        }
      }
    }, { left: MAX_BOXES });
    const video = tracks.find((t) => t.video && t.frames > 0 && t.timescale > 0 && t.ticks > 0);
    if (!video) throw new Error('No video track found');
    return {
      frames: video.frames,
      fps: (video.frames * video.timescale) / video.ticks,
      width: Math.round(video.width),
      height: Math.round(video.height),
      seconds: video.ticks / video.timescale,
    };
  }

  // The direct child boxes of a range, as [type, start, end] of each body.
  function children(view, start, end) {
    const out = [];
    walk(view, start, end, '', (type, s, e, path) => { if (path === '') out.push([type, s, e]); }, { left: 1000 });
    return out;
  }

  const child = (view, start, end, type) => children(view, start, end).find((box) => box[0] === type);

  const TEXT_ITEMS = ['desc', '©des', 'ldes', '©cmt']; // description first, then comment
  const MAX_TEXT = 65536;

  // The description (or comment) text stored in the file's metadata, or ''.
  // Forge writes the prompt and the generation settings there. The text sits in
  // moov/udta/meta/ilst/<item>/data.
  function description(buffer) {
    const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let range = [0, view.byteLength];
    for (const type of ['moov', 'udta', 'meta']) {
      const box = child(view, range[0], range[1], type);
      if (!box) return '';
      range = [box[1], box[2]];
    }
    // meta usually starts with four bytes of version and flags; QuickTime files have none.
    if (range[0] + 8 <= range[1] && fourcc(view, range[0] + 4) !== 'hdlr') range[0] += 4;
    const list = child(view, range[0], range[1], 'ilst');
    if (!list) return '';
    const items = children(view, list[1], list[2]);
    for (const wanted of TEXT_ITEMS) {
      const item = items.find((box) => box[0] === wanted);
      const data = item && child(view, item[1], item[2], 'data');
      // data: four bytes of type (1 is UTF-8 text), four of locale, then the text.
      if (!data || data[2] - data[1] <= 8 || view.getUint32(data[1]) !== 1) continue;
      const end = Math.min(data[2], data[1] + 8 + MAX_TEXT);
      const text = new TextDecoder().decode(bytes.subarray(data[1] + 8, end)).trim();
      if (text) return text;
    }
    return '';
  }

  // ---------- writing ----------

  const u8 = (...v) => new Uint8Array(v);
  const u16 = (v) => u8((v >>> 8) & 255, v & 255);
  const u32 = (v) => u8((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const zeros = (n) => new Uint8Array(n);
  const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  function box(type, ...parts) {
    const body = concat(parts);
    return concat([u32(body.length + 8), ascii(type), body]);
  }

  // Full box: version and flags first.
  const full = (type, version, flags, ...parts) => box(type, u8(version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255), ...parts);

  const MATRIX = concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

  // One H.264 video track. `samples` are encoded frames in display order, each
  // { data: Uint8Array (length-prefixed NAL units), key: boolean }; `avcC` is the
  // decoder configuration record. Every frame lasts 1 / fps.
  function mux({ width, height, fps, avcC, samples, colour }) {
    if (!samples || !samples.length) throw new Error('No frames to write');
    if (!avcC || !avcC.length) throw new Error('Missing decoder configuration');
    if (!(fps > 0)) throw new Error('Frame rate must be above zero');
    if (!samples[0].key) throw new Error('The first frame must be a key frame');
    // What the colours are, for players that would otherwise guess: the code
    // numbers video files use for primaries, transfer and matrix, and whether
    // the full range is used. Left out, the file says nothing.
    const code = (v) => Number.isInteger(v) && v >= 0 && v <= 65535;
    if (colour !== undefined && colour !== null
      && !(typeof colour === 'object' && code(colour.primaries) && code(colour.transfer) && code(colour.matrix))) {
      throw new Error('The colour codes must be three whole numbers');
    }
    const colr = colour
      ? [box('colr', ascii('nclx'), u16(colour.primaries), u16(colour.transfer), u16(colour.matrix), u8(colour.fullRange ? 0x80 : 0))]
      : [];

    const delta = 1000;
    const timescale = Math.round(fps * delta);
    const duration = samples.length * delta;
    const keys = [];
    samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });

    const tables = (chunkOffset) => box('stbl',
      full('stsd', 0, 0, u32(1), box('avc1',
        zeros(6), u16(1),                       // reserved, data reference index
        zeros(16),                              // pre-defined and reserved
        u16(width), u16(height),
        u32(0x00480000), u32(0x00480000),       // 72 dpi
        zeros(4), u16(1),                       // reserved, frames per sample
        zeros(32),                              // compressor name
        u16(0x18), u16(0xffff),                 // depth, pre-defined
        box('avcC', avcC),
        ...colr)),
      full('stts', 0, 0, u32(1), u32(samples.length), u32(delta)),
      full('stss', 0, 0, u32(keys.length), ...keys.map(u32)),
      full('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
      full('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.length))),
      full('stco', 0, 0, u32(1), u32(chunkOffset)));

    const moov = (chunkOffset) => box('moov',
      full('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration),
        u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
      box('trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(1), zeros(4), u32(duration),
          zeros(8), u16(0), u16(0), u16(0), zeros(2), MATRIX, u32(width * 65536), u32(height * 65536)),
        box('mdia',
          full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), ascii('vide'), zeros(12), ascii('VideoHandler'), u8(0)),
          box('minf',
            full('vmhd', 0, 1, zeros(8)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            tables(chunkOffset)))));

    const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isomiso2avc1mp41'));
    const head = ftyp.length + moov(0).length; // the offset's value does not change the size
    const mdat = box('mdat', ...samples.map((s) => s.data));
    return concat([ftyp, moov(head + 8), mdat]);
  }

  // Whether the frame count read from the header fits how long the video plays
  // (`seconds`, from the player). A file can claim millions of frames it does
  // not have; reading them one by one would hang the page. A tenth and two
  // frames of slack, since the player's length is not exact.
  function framesFit(read, seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return true;
    return read.frames <= seconds * read.fps * 1.1 + 2;
  }

  const api = { info, description, framesFit, mux };
  root.MP4 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

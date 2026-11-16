// WebM writing, just enough for this app: one VP9 or VP8 video track from
// encoded frames. No browser APIs, so the same file runs in the page and in
// node tests.
(function (root) {
  'use strict';

  const ID = {
    EBML: [0x1a, 0x45, 0xdf, 0xa3],
    EBMLVersion: [0x42, 0x86],
    EBMLReadVersion: [0x42, 0xf7],
    EBMLMaxIDLength: [0x42, 0xf2],
    EBMLMaxSizeLength: [0x42, 0xf3],
    DocType: [0x42, 0x82],
    DocTypeVersion: [0x42, 0x87],
    DocTypeReadVersion: [0x42, 0x85],
    Segment: [0x18, 0x53, 0x80, 0x67],
    Info: [0x15, 0x49, 0xa9, 0x66],
    TimecodeScale: [0x2a, 0xd7, 0xb1],
    Duration: [0x44, 0x89],
    MuxingApp: [0x4d, 0x80],
    WritingApp: [0x57, 0x41],
    Tracks: [0x16, 0x54, 0xae, 0x6b],
    TrackEntry: [0xae],
    TrackNumber: [0xd7],
    TrackUID: [0x73, 0xc5],
    TrackType: [0x83],
    FlagLacing: [0x9c],
    CodecID: [0x86],
    DefaultDuration: [0x23, 0xe3, 0x83],
    Video: [0xe0],
    PixelWidth: [0xb0],
    PixelHeight: [0xba],
    Cluster: [0x1f, 0x43, 0xb6, 0x75],
    Timecode: [0xe7],
    SimpleBlock: [0xa3],
    Cues: [0x1c, 0x53, 0xbb, 0x6b],
    CuePoint: [0xbb],
    CueTime: [0xb3],
    CueTrackPositions: [0xb7],
    CueTrack: [0xf7],
    CueClusterPosition: [0xf1],
  };

  const CODEC_IDS = { vp9: 'V_VP9', vp8: 'V_VP8' };
  const MAX_BLOCK_OFFSET = 32000; // a block's time is a 16-bit offset from its cluster, in ms

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  // Big-endian unsigned integer in `bytes` bytes, or in as few as it takes.
  function uint(value, bytes) {
    let n = bytes;
    if (!n) {
      n = 1;
      while (n < 8 && value >= Math.pow(2, 8 * n)) n++;
    }
    const out = new Uint8Array(n);
    let v = value;
    for (let i = n - 1; i >= 0; i--) {
      out[i] = v % 256;
      v = Math.floor(v / 256);
    }
    return out;
  }

  // An element's size: the length of the size field is marked by its leading bits.
  function sizeOf(n) {
    let len = 1;
    while (len < 8 && n >= Math.pow(2, 7 * len) - 1) len++;
    const out = uint(n, len);
    out[0] |= 1 << (8 - len);
    return out;
  }

  function float64(value) {
    const out = new Uint8Array(8);
    new DataView(out.buffer).setFloat64(0, value);
    return out;
  }

  const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

  function el(id, ...parts) {
    const body = concat(parts);
    return concat([Uint8Array.from(id), sizeOf(body.length), body]);
  }

  // One video track. `samples` are encoded frames in display order, each
  // { data: Uint8Array, key: boolean }; `codec` is 'vp9' or 'vp8'. Every frame
  // lasts 1 / fps. A new cluster starts at every key frame, and the cue list in
  // front of the clusters points at each one, so players can seek.
  function mux({ width, height, fps, codec, samples }) {
    if (!samples || !samples.length) throw new Error('No frames to write');
    if (!CODEC_IDS[codec]) throw new Error('Unknown codec for WebM: ' + codec);
    if (!(fps > 0)) throw new Error('Frame rate must be above zero');
    if (!samples[0].key) throw new Error('The first frame must be a key frame');

    const timeOf = (i) => Math.round((i * 1000) / fps);
    const clusters = []; // { time, blocks: Uint8Array[] }
    samples.forEach((sample, i) => {
      const time = timeOf(i);
      let cluster = clusters[clusters.length - 1];
      if (sample.key || time - cluster.time > MAX_BLOCK_OFFSET) {
        cluster = { time, blocks: [] };
        clusters.push(cluster);
      }
      const offset = time - cluster.time;
      cluster.blocks.push(el(ID.SimpleBlock,
        Uint8Array.of(0x81, (offset >> 8) & 255, offset & 255, sample.key ? 0x80 : 0),
        sample.data));
    });
    const clusterBytes = clusters.map((c) => el(ID.Cluster, el(ID.Timecode, uint(c.time)), ...c.blocks));

    const header = el(ID.EBML,
      el(ID.EBMLVersion, uint(1)),
      el(ID.EBMLReadVersion, uint(1)),
      el(ID.EBMLMaxIDLength, uint(4)),
      el(ID.EBMLMaxSizeLength, uint(8)),
      el(ID.DocType, ascii('webm')),
      el(ID.DocTypeVersion, uint(4)),
      el(ID.DocTypeReadVersion, uint(2)));

    const info = el(ID.Info,
      el(ID.TimecodeScale, uint(1000000)), // one tick is a millisecond
      el(ID.Duration, float64((samples.length * 1000) / fps)),
      el(ID.MuxingApp, ascii('video-editor')),
      el(ID.WritingApp, ascii('video-editor')));

    const tracks = el(ID.Tracks, el(ID.TrackEntry,
      el(ID.TrackNumber, uint(1)),
      el(ID.TrackUID, uint(1)),
      el(ID.TrackType, uint(1)),
      el(ID.FlagLacing, uint(0)),
      el(ID.CodecID, ascii(CODEC_IDS[codec])),
      el(ID.DefaultDuration, uint(Math.round(1e9 / fps))),
      el(ID.Video, el(ID.PixelWidth, uint(width)), el(ID.PixelHeight, uint(height)))));

    // Cluster positions count from the start of the segment's content. They are
    // written in a fixed 8 bytes, so the cue list's size does not depend on them.
    const cues = (first) => {
      let at = first;
      return el(ID.Cues, ...clusters.map((c, i) => {
        const point = el(ID.CuePoint,
          el(ID.CueTime, uint(c.time, 8)),
          el(ID.CueTrackPositions, el(ID.CueTrack, uint(1)), el(ID.CueClusterPosition, uint(at, 8))));
        at += clusterBytes[i].length;
        return point;
      }));
    };
    const firstCluster = info.length + tracks.length + cues(0).length;

    return concat([header, el(ID.Segment, info, tracks, cues(firstCluster), ...clusterBytes)]);
  }

  const api = { mux };
  root.WebM = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

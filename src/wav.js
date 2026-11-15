// WAV helpers: 16-bit PCM encoding and reading the sample rate from a header.
(function (root) {
  'use strict';

  function floatToInt16(ch) {
    const out = new Int16Array(ch.length);
    for (let i = 0; i < ch.length; i++) {
      const v = Math.max(-1, Math.min(1, ch[i]));
      out[i] = Math.round(v < 0 ? v * 32768 : v * 32767);
    }
    return out;
  }

  function encodeWav(chs, sampleRate) {
    const nch = chs.length;
    const n = chs[0].length;
    const dataBytes = n * nch * 2;
    const buf = new ArrayBuffer(44 + dataBytes);
    const v = new DataView(buf);
    const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    str(0, 'RIFF');
    v.setUint32(4, 36 + dataBytes, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, nch, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * nch * 2, true);
    v.setUint16(32, nch * 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, dataBytes, true);
    const ints = chs.map(floatToInt16);
    let off = 44;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) {
        v.setInt16(off, ints[c][i], true);
        off += 2;
      }
    }
    return buf;
  }

  // Sample rate from a RIFF/WAVE header, or null if the file is not a WAV.
  function wavSampleRate(buf) {
    const v = new DataView(buf);
    const tag = (off) => String.fromCharCode(v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3));
    if (buf.byteLength < 28 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
    let off = 12;
    while (off + 8 <= buf.byteLength) {
      const size = v.getUint32(off + 4, true);
      if (tag(off) === 'fmt ' && off + 16 <= buf.byteLength) return v.getUint32(off + 12, true);
      off += 8 + size + (size & 1);
    }
    return null;
  }

  const api = { floatToInt16, encodeWav, wavSampleRate };
  root.WAV = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// WAV helpers: 16-bit PCM encoding and reading the sample rate from a header.
(function (root) {
  'use strict';

  const int16 = (x) => {
    const v = Math.max(-1, Math.min(1, x));
    return Math.round(v < 0 ? v * 32768 : v * 32767) || 0;
  };

  function floatToInt16(ch) {
    const out = new Int16Array(ch.length);
    for (let i = 0; i < ch.length; i++) out[i] = int16(ch[i]);
    return out;
  }

  // Whether two sounds, { sr, chs }, would be the same file: what has more than 16 bits (an MP3, or what has been edited)
  // is never just the same when it has been saved and opened.
  const isSame = (a, b) => a.sr === b.sr && a.chs.length === b.chs.length && a.chs[0].length === b.chs[0].length
    && a.chs.every((ch, c) => ch.every((x, i) => x === b.chs[c][i] || int16(x) === int16(b.chs[c][i])));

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

  // How much memory a 16-bit WAV's sound takes when it is open, or null when it is something else. It goes by what there
  // is, and not only by what the header says.
  function openBytes(buf) {
    const v = new DataView(buf), tag = (off) => (off + 4 <= buf.byteLength ? String.fromCharCode(v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3)) : '');
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
    let is16 = false;
    for (let off = 12; off + 8 <= buf.byteLength;) {
      const size = v.getUint32(off + 4, true);
      if (tag(off) === 'fmt ' && off + 24 <= buf.byteLength) is16 = v.getUint16(off + 8, true) === 1 && v.getUint16(off + 22, true) === 16;
      if (tag(off) === 'data') return is16 ? 2 * Math.min(size, buf.byteLength - off - 8) : null;
      off += 8 + size + (size & 1);
    }
    return null;
  }

  const api = { floatToInt16, isSame, encodeWav, wavSampleRate, openBytes };
  root.WAV = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

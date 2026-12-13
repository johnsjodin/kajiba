// WAV helpers: 16-bit PCM encoding, and reading the sample rate and where the sound is from a header.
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

  // `loop` ({ start }: the sound goes round from there to its end, or null) is written as a smpl chunk, which Godot and Redot
  // read when they import the file. After the sample at the loop's end they go on from the one after its start (measured in
  // Redot 26.3, Kajiba's docs/wave-loop.md), so the file gets one sample more, the loop's first again, and the loop ends on it.
  // A reader that goes by the standard plays that sample twice in each turn.
  const SMPL = 60; // bytes of a smpl chunk with one loop
  function encodeWav(chs, sampleRate, loop = null) {
    const nch = chs.length;
    const n = chs[0].length + (loop ? 1 : 0);
    const dataBytes = n * nch * 2;
    const buf = new ArrayBuffer(44 + dataBytes + (loop ? 8 + SMPL : 0));
    const v = new DataView(buf);
    const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
    str(0, 'RIFF');
    v.setUint32(4, buf.byteLength - 8, true);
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
      const at = i < chs[0].length ? i : loop.start;
      for (let c = 0; c < nch; c++) {
        v.setInt16(off, ints[c][at], true);
        off += 2;
      }
    }
    if (loop) {
      str(off, 'smpl');
      v.setUint32(off + 4, SMPL, true);
      v.setUint32(off + 16, Math.round(1e9 / sampleRate), true); // the sample period, in nanoseconds
      v.setUint32(off + 20, 60, true); // the key it sounds as it is: middle C
      v.setUint32(off + 36, 1, true); // one loop, after which (id 0, forward) where it starts and the sample it ends on
      v.setUint32(off + 52, loop.start, true);
      v.setUint32(off + 56, n - 1, true);
    }
    return buf;
  }

  // The same file as encodeWav gives (with no loop), made a piece at a time with `pause()` awaited between them, so that the page goes
  // on: 15 minutes of stereo held it up for a second (measured 2026-12-13). The samples are not to change meanwhile.
  const HEAD = 44, PIECE = 1 << 17; // samples of each channel
  async function encodeWavSlowly(chs, sampleRate, pause, piece = PIECE) {
    const n = chs[0].length, frame = chs.length * 2, out = new Uint8Array(HEAD + n * frame);
    for (let at = 0; at === 0 || at < n; at += piece) {
      const part = new Uint8Array(encodeWav(chs.map((ch) => ch.subarray(at, at + piece)), sampleRate));
      if (at === 0) out.set(part.subarray(0, HEAD));
      out.set(part.subarray(HEAD), HEAD + at * frame);
      await pause();
    }
    const v = new DataView(out.buffer);
    v.setUint32(4, out.length - 8, true);
    v.setUint32(40, n * frame, true);
    return out;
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

  // Where the sound of a WAV file is, read with `read(from, length)` (which gives fewer bytes where the file ends), without
  // reading the sound: { rate, channels, bits, dataAt, dataLength, bytes (that it needs when it is open), end (of what is read
  // to open it) }. Only sound that is not compressed (PCM or floating point, as recordings are), since only then is `bytes`
  // what it needs: a compressed one can be many times larger when it is open (security review 2026-12-05). Throws a sentence.
  const MOST_CHUNKS = 100, PCM = 1, FLOAT = 3, EXTENSIBLE = 0xfffe;
  async function layoutOf(read) {
    const look = async (from, length) => {
      const bytes = await read(from, length);
      return bytes.length < length ? null : new DataView(bytes.buffer, bytes.byteOffset, length);
    };
    const tag = (v, off) => String.fromCharCode(v.getUint8(off), v.getUint8(off + 1), v.getUint8(off + 2), v.getUint8(off + 3));
    const head = await look(0, 12);
    if (!head || tag(head, 0) !== 'RIFF' || tag(head, 8) !== 'WAVE') throw new Error('it is not a WAV file.');
    let format = null;
    for (let at = 12, n = 0; n < MOST_CHUNKS; n++) {
      const chunk = await look(at, 8);
      if (!chunk) break;
      const id = tag(chunk, 0), size = chunk.getUint32(4, true);
      if (id === 'fmt ') {
        if (format) throw new Error('it says twice what its sound is like.'); // and which one the browser goes by is not known
        const v = size >= 16 ? await look(at + 8, 16) : null;
        if (!v) throw new Error('its header is not whole.');
        let kind = v.getUint16(0, true);
        if (kind === EXTENSIBLE) {
          const sub = size >= 26 ? await look(at + 8 + 24, 2) : null;
          kind = sub ? sub.getUint16(0, true) : 0;
        }
        if (kind !== PCM && kind !== FLOAT) throw new Error('its sound is compressed, and Wave reads only WAV files whose sound is not.');
        format = { channels: v.getUint16(2, true), rate: v.getUint32(4, true), bits: v.getUint16(14, true) };
      } else if (id === 'data') {
        if (!format || !format.channels || !format.bits || !format.rate) throw new Error('it does not say what its sound is like.');
        // Then the bytes of its sound are never more than it needs when it is open, which is what there must be room for.
        if (format.bits > 32) throw new Error('its sound has ' + format.bits + ' bits to a sample, and Wave reads at most 32.');
        const frame = format.channels * Math.ceil(format.bits / 8), frames = Math.floor(size / frame);
        if (!frames) throw new Error('there is no sound in it.');
        return { ...format, dataAt: at + 8, dataLength: frames * frame, bytes: 4 * frames * format.channels, end: at + 8 + frames * frame };
      }
      at += 8 + size + (size & 1);
    }
    throw new Error('there is no sound in it.');
  }

  const api = { floatToInt16, isSame, encodeWav, encodeWavSlowly, wavSampleRate, openBytes, layoutOf };
  root.WAV = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

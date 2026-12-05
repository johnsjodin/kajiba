'use strict';
// Makes WAV files for the tests, of any depth and with other chunks before the sound, as recordings often have them.
//
// makeWav({ chs (each -1 to 1), rate, bits (8, 16, 24 or 32), float (32 bits only), extensible (the longer header that says
// the kind in a sub-format, as many 24-bit recordings have it), before: [[id, bytes]] }).

const chunk = (id, data) => Buffer.concat([Buffer.from(id, 'latin1'), u32(data.length), data, Buffer.alloc(data.length % 2)]);
const u16 = (x) => { const b = Buffer.alloc(2); b.writeUInt16LE(x); return b; };
const u32 = (x) => { const b = Buffer.alloc(4); b.writeUInt32LE(x); return b; };

function makeWav({ chs, rate = 44100, bits = 16, float = false, extensible = false, before = [] }) {
  const width = bits / 8, frames = chs[0].length, data = Buffer.alloc(frames * chs.length * width);
  for (let i = 0, at = 0; i < frames; i++) {
    for (const ch of chs) {
      const x = Math.max(-1, Math.min(1, ch[i]));
      if (float) data.writeFloatLE(x, at);
      else if (bits === 8) data.writeUInt8(Math.round(x * 127) + 128, at);
      else data.writeIntLE(Math.round(x < 0 ? x * 2 ** (bits - 1) : x * (2 ** (bits - 1) - 1)), at, width);
      at += width;
    }
  }
  const kind = float ? 3 : 1, common = [u16(chs.length), u32(rate), u32(rate * chs.length * width), u16(chs.length * width), u16(bits)];
  // The sub-format is the kind, then the 14 bytes that every one of them has (KSDATAFORMAT_SUBTYPE_PCM and _IEEE_FLOAT).
  const sub = Buffer.from('000000001000800000aa00389b71', 'hex');
  const fmt = extensible ? Buffer.concat([u16(0xfffe), ...common, u16(22), u16(bits), u32(chs.length === 2 ? 3 : 4), u16(kind), sub]) : Buffer.concat([u16(kind), ...common]);
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), chunk('fmt ', fmt), ...before.map(([id, bytes]) => chunk(id, bytes)), chunk('data', data)]);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), u32(body.length), body]);
}

// Reads from a file that is in memory, as the main process does: fewer bytes where it ends.
const readerOf = (file) => async (from, length) => new Uint8Array(file.buffer, file.byteOffset + Math.min(from, file.length), Math.max(0, Math.min(length, file.length - from)));

module.exports = { makeWav, readerOf };

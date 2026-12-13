// The start of a .gguf file: what it says it is (general.architecture) and its tensors' names and shapes, without the gigabytes after
// them. The form: github.com/ggml-org/ggml, docs/gguf.md. No Electron; tests/library.test.js.
'use strict';
const fs = require('fs');
const path = require('path');

const MOST = 4 * 1024 * 1024; // a picture model's names take some tens of KiB; a language model's word list can be more, and is none of ours
const SIZES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 }; // a value's bytes by its type; 8 is text, 9 a list

// { architecture: text or null, tensors: { <name>: shape } }, as far as it could be read, or null: no such file, or not one.
function read(file) {
  if (path.extname(file).toLowerCase() !== '.gguf') return null;
  const out = { architecture: null, tensors: Object.create(null) };
  try {
    const fd = fs.openSync(file, 'r');
    let b;
    try {
      b = Buffer.alloc(Math.min(MOST, fs.fstatSync(fd).size));
      fs.readSync(fd, b, 0, b.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (b.toString('latin1', 0, 4) !== 'GGUF') return null;
    let at = 8; // after the magic and the version
    const skip = (n) => {
      if (!(n >= 0) || at + n > b.length) throw new RangeError('past what was read');
      at += n;
      return at - n;
    };
    const u32 = () => b.readUInt32LE(skip(4)), u64 = () => Number(b.readBigUInt64LE(skip(8)));
    const text = () => { const n = u64(), from = skip(n); return b.toString('utf8', from, from + n); };
    const size = (type) => { if (!Object.hasOwn(SIZES, type)) throw new RangeError('a value of no known type'); return SIZES[type]; };
    const tensors = u64(), keys = u64();
    for (let i = 0; i < keys; i++) {
      const key = text(), type = u32();
      if (type === 8) {
        const value = text();
        if (key === 'general.architecture') out.architecture = value;
      } else if (type === 9) {
        const of = u32(), n = u64();
        if (of === 8) for (let k = 0; k < n; k++) skip(u64());
        else skip(n * size(of));
      } else skip(size(type));
    }
    for (let i = 0; i < tensors; i++) {
      const name = text(), dims = u32();
      if (dims > 8) throw new RangeError('a shape of no known form'); // four, in the form as it is now
      const shape = Array.from({ length: dims }, u64);
      skip(12); // its kind of number, and where it lies
      out.tensors[name] = shape;
    }
    return out;
  } catch {
    return out.architecture ? out : null; // cut short, or a form this does not know: what it said before that
  }
}

module.exports = { read };

// The header of a .safetensors file: JSON with every tensor's name and the trainer's own words, at the start of the file, so that
// what a model is can be read without the gigabytes after it. Read by the lookup on Civitai (main/lookup.js) and by Bloom's lists
// (main/library.js isFinder and its families). No Electron; tests/lookup.test.js and tests/library.test.js.
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_HEADER = 100 * 1024 * 1024; // ComfyUI's own bound (safetensors')

// The header's bytes, or null: another kind of file, one that cannot be read, or one whose header is not whole.
function header(file) {
  if (path.extname(file).toLowerCase() !== '.safetensors') return null;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const len = Buffer.alloc(8);
      if (fs.readSync(fd, len, 0, 8, 0) < 8) return null;
      const n = Number(len.readBigUInt64LE());
      if (!n || n > MAX_HEADER || n > fs.fstatSync(fd).size - 8) return null;
      const head = Buffer.alloc(n);
      return fs.readSync(fd, head, 0, n, 8) < n ? null : head;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

module.exports = { header };

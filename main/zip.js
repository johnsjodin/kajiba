// A zip read in memory (stage 8c: a workflow from Civitai comes as a zip): its entries from the central directory, and one entry's
// bytes, stored or deflated. Nothing is ever written by an entry's name, so a name with "..\" or a drive in it does no harm here; a
// caller that writes must check the name itself. Limits on the count, the sizes and what an entry may grow to (a zip bomb is a few KB
// that inflates to gigabytes). Pure, no Electron; tests/zip.test.js.
'use strict';
const zlib = require('zlib');

const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
const MAX_ENTRIES = 5000;
// The bytes as a Buffer without a copy when they are one: a zip is read once per entry (code review 2026-12-11-flows, 2).
const bytesOf = (x) => (Buffer.isBuffer(x) ? x : Buffer.from(x));

// The entries: [{ name, method, compressed, size, offset }] (offset: the local header's). Throws on a file that is no zip, or a zip64
// one (over 4 GB, or over 65535 entries: no workflow is), or one whose directory points outside it.
function entries(buffer) {
  const b = bytesOf(buffer);
  // The end of the central directory: the last 22 bytes, or before a comment of up to 65535.
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === EOCD) { end = i; break; }
  }
  if (end < 0) throw new Error('It is not a zip file');
  const count = b.readUInt16LE(end + 10), size = b.readUInt32LE(end + 12), start = b.readUInt32LE(end + 16);
  if (count === 0xffff || start === 0xffffffff) throw new Error('The zip is too large (zip64) for a workflow');
  if (count > MAX_ENTRIES) throw new Error('The zip has too many files');
  if (start + size > end) throw new Error('The zip is broken: its list of files points outside it');
  const list = [];
  let at = start;
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || b.readUInt32LE(at) !== CENTRAL) throw new Error('The zip is broken: its list of files does not read');
    const method = b.readUInt16LE(at + 10), compressed = b.readUInt32LE(at + 20), unpacked = b.readUInt32LE(at + 24);
    const nameLength = b.readUInt16LE(at + 28), extra = b.readUInt16LE(at + 30), comment = b.readUInt16LE(at + 32);
    const flags = b.readUInt16LE(at + 8), offset = b.readUInt32LE(at + 42);
    // Bit 11: the name is UTF-8; else it is the old DOS code page, of which ASCII is read the same.
    const name = b.toString(flags & 0x800 ? 'utf8' : 'latin1', at + 46, at + 46 + nameLength);
    list.push({ name, method, compressed, size: unpacked, offset, encrypted: !!(flags & 1) });
    at += 46 + nameLength + extra + comment;
  }
  return list;
}

// An entry's bytes, at most `most` of them (more is an error, whatever the zip says the size is).
function read(buffer, entry, most) {
  const b = bytesOf(buffer);
  if (entry.encrypted) throw new Error(entry.name + ' in the zip has a password');
  if (entry.size > most) throw new Error(entry.name + ' in the zip is too large');
  const at = entry.offset;
  if (at + 30 > b.length || b.readUInt32LE(at) !== LOCAL) throw new Error('The zip is broken at ' + entry.name);
  const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), to = from + entry.compressed;
  if (to > b.length) throw new Error('The zip is broken at ' + entry.name);
  const packed = b.subarray(from, to);
  let out;
  if (entry.method === 0) out = Buffer.from(packed);
  else if (entry.method === 8) {
    try {
      out = zlib.inflateRawSync(packed, { maxOutputLength: most });
    } catch (err) {
      throw new Error(err && err.code === 'ERR_BUFFER_TOO_LARGE' ? entry.name + ' in the zip is too large' : 'The zip is broken at ' + entry.name);
    }
  } else throw new Error(entry.name + ' in the zip is packed in a way Kajiba does not read');
  if (out.length !== entry.size) throw new Error('The zip is broken at ' + entry.name);
  return out;
}

module.exports = { entries, read, MAX_ENTRIES };

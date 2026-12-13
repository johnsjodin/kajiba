// Looks a model file (a LoRA, a checkpoint or a diffusion model) up on Civitai by its hash and writes what was found in the .json
// beside it, with a preview picture when it has none (docs/bloom-generate.md, stage 8a), as LoRA Info and Checkpoint Info do
// (scanner.py annotate): the same fields and record, so that Forge, the extensions and Bloom read each other's. The hashes: a
// checkpoint's AutoV1 (64 KiB, instant) when its size matches the version's file; a LoRA's AutoV3 from the safetensors header
// (sshs_model_hash), when it has one; then the whole file's SHA256, which the record keeps, so that a file not found is never read
// again for its retry a month later. No Electron; tests/lookup.test.js.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Civitai = require('./civitai.js');
const Safetensors = require('./safetensors.js');
const FamilyNote = require('./family-note.js');

// Forge looks for <stem>.<ext> and <stem>.preview.<ext> with these (ui_extra_networks.py): one there is never replaced.
const PREVIEW_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'jxl', 'avif', 'heif', 'gif', 'mp4', 'webm'];

// The whole file's SHA256, read in pieces.
function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 }).on('data', (d) => hash.update(d)).on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

// Forge's old model hash, which Civitai calls AutoV1: SHA256 over 64 KiB at 1 MiB, 8 characters.
function autov1(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(0x10000);
    const n = fs.readSync(fd, buf, 0, buf.length, 0x100000);
    return crypto.createHash('sha256').update(buf.subarray(0, n)).digest('hex').slice(0, 8);
  } finally {
    fs.closeSync(fd);
  }
}

// The AutoV3 a safetensors file carries in its header (sshs_model_hash, written by the trainer), or null.
function headerHash(file) {
  const head = Safetensors.header(file);
  if (!head) return null;
  try {
    const h = (JSON.parse(head.toString('utf8')).__metadata__ || {}).sshs_model_hash;
    return typeof h === 'string' && /^[0-9a-f]{64}$/i.test(h) ? h.toLowerCase() : null;
  } catch {
    return null;
  }
}

const jsonOf = (file) => file.replace(/\.[^.\\/]+$/, '') + '.json';

// The .json beside a model, or {} when there is none. One that does not read, or is not an object of fields, is never written
// over: it throws.
function readInfo(file) {
  const at = jsonOf(file);
  if (!fs.existsSync(at)) return {};
  let data;
  try {
    data = JSON.parse(fs.readFileSync(at, 'utf8').replace(/^﻿/, ''));
  } catch {
    data = undefined;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The info file beside ' + path.basename(file) + ' does not read, so it is left as it is');
  return data;
}

// Written beside the model through a file put in its place, so that a stop half way never leaves a broken .json.
function writeAtomic(at, bytes) {
  fs.writeFileSync(at + '.tmp', bytes);
  fs.renameSync(at + '.tmp', at);
}
const writeInfo = (file, data) => writeAtomic(jsonOf(file), JSON.stringify(data, null, 4));
// What a lookup found, put in the .json as it is now: a hash and Civitai can take minutes, and Forge, a person or Bloom's own note
// (main/family-note.js) may have written in it since the lookup began.
function writeFound(file, fields, record) {
  const data = readInfo(file);
  writeInfo(file, Civitai.merge(Civitai.isEmpty('sd version', fields['sd version']) ? data : FamilyNote.without(data), fields, record));
}

const hasPreview = (file) => {
  const stem = file.replace(/\.[^.\\/]+$/, '');
  return PREVIEW_EXTS.some((ext) => fs.existsSync(stem + '.' + ext) || fs.existsSync(stem + '.preview.' + ext));
};

// options: api (main/civitai-client.js), now (a Date), log(text).
function create(options) {
  const api = options.api, now = options.now || (() => new Date()), log = options.log || (() => {});

  // The version on Civitai with one of the file's hashes, and the hashes asked with; throws { kind: 'missing', tried } when none.
  async function findVersion(file, kind, record, time, size) {
    const tried = {};
    const ask = async (hash) => {
      try {
        return await api.versionByHash(hash);
      } catch (err) {
        if (err.kind === 'missing') return null;
        throw err;
      }
    };
    if (kind === 'checkpoint') {
      tried.autov1 = autov1(file);
      const version = await ask(tried.autov1);
      if (version && Civitai.sizeMatches(version, size)) return { version, tried: { ...tried, size_checked: true } };
      if (version) tried.autov1_rejected = true;
    } else {
      const header = headerHash(file);
      if (header) {
        tried.short_hash = header.slice(0, 12);
        const version = await ask(tried.short_hash);
        if (version) return { version, tried };
      }
    }
    // The SHA256 the record kept, while the file is the same; otherwise read.
    tried.sha256 = record && record.file_mtime === time && /^[0-9a-f]{64}$/.test(record.sha256 || '') ? record.sha256 : await sha256(file);
    const version = await ask(tried.sha256);
    if (version) return { version, tried };
    throw Object.assign(new Error('Not on Civitai'), { kind: 'missing', tried });
  }

  // Looks one file up and writes its .json; { status: 'found' | 'not_found' | 'linked' }. Throws a sentence when Civitai could not
  // answer (err.kind 'unavailable' or 'rate'), and the .json is left as it was.
  async function one(file, kind) {
    const previous = Civitai.recordOf(readInfo(file));
    const stat = fs.statSync(file, { bigint: true });
    const time = Civitai.fileTime(stat);
    const base = { checked: Civitai.isoTime(now()), file_mtime: time };
    let found;
    try {
      found = await findVersion(file, kind, previous, time, Number(stat.size));
    } catch (err) {
      if (err.kind !== 'missing') throw err;
      // John linked it by hand in LoRA Info, because its hash is not on Civitai: a changed file time does not undo that.
      if (previous && previous.status === 'linked') {
        writeFound(file, {}, { ...previous, ...base });
        return { status: 'linked' };
      }
      writeFound(file, {}, { status: 'not_found', ...base, ...err.tried });
      return { status: 'not_found' };
    }
    return annotate(file, kind, found.version, found.tried, base);
  }

  // Writes what Civitai says of `version` beside a file just downloaded from it (stage 8b): no hash is read, for the download was
  // checked against the version's SHA256, which the record keeps.
  async function known(file, kind, version, sha) {
    const stat = fs.statSync(file, { bigint: true });
    const base = { checked: Civitai.isoTime(now()), file_mtime: Civitai.fileTime(stat) };
    const tried = /^[0-9a-f]{64}$/i.test(sha || '') ? { sha256: sha.toLowerCase() } : {};
    readInfo(file); // one that does not read stops it before Civitai is asked
    return annotate(file, kind, version, tried, base);
  }

  async function annotate(file, kind, version, tried, base) {
    let model = null;
    try {
      model = await api.model(version.modelId);
    } catch (err) {
      if (err.kind !== 'missing') throw err; // an archived or removed model: the version alone still says a lot
    }
    const { fields, record } = Civitai.annotation(version, model, kind);
    const full = { status: 'found', ...base, ...tried, ...record };
    if (model) full.versions_checked = base.checked;
    if (!hasPreview(file)) {
      const image = Civitai.pickPreview(version.images);
      if (image) {
        try {
          const got = await api.image(Civitai.sizedImageUrl(image.url, Civitai.PREVIEW_WIDTH));
          const at = file.replace(/\.[^.\\/]+$/, '') + '.preview.' + got.ext;
          writeAtomic(at, got.bytes);
          full.preview = path.basename(at);
        } catch (err) {
          if (err.kind === 'rate') throw err;
          log('No preview for ' + path.basename(file) + ': ' + err.message);
        }
      }
    }
    writeFound(file, fields, full);
    return { status: 'found' };
  }

  return { one, known };
}

module.exports = { create, sha256, autov1, headerHash, readInfo, writeInfo, PREVIEW_EXTS };

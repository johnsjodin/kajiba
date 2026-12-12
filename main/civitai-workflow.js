// A workflow from Civitai (stage 8c): the file a workflow's version has (a .json, or a .zip of a few) read in memory, and the ComfyUI
// workflows in it, which Load workflow then shows one at a time. Nothing in the file is written anywhere or run: an entry is only read
// and checked as a workflow (Convert.kindOf), and only Load workflow's Save writes the one chosen, as Bloom's own file. A zip is read
// with limits (main/zip.js): a few KB that unpack to gigabytes are refused. Pure; tests/civitai-workflow.test.js.
'use strict';
const Zip = require('./zip.js');
const Convert = require('./convert.js');
const Png = require('./png.js');

const MAX_FILE = 256 * 1024 * 1024; // the file from Civitai (the largest workflow zips carry example videos: some 65 MB)
const MAX_FLOW = 64 * 1024 * 1024; // one workflow, as Load workflow takes from a file
const MAX_UNPACKED = 256 * 1024 * 1024; // all the workflow files of a zip together
const MAX_FLOWS = 50;

// The name a workflow of the file goes by: the zip entry's name without its folders and .json.
const shortName = (name) => String(name).replace(/\\/g, '/').split('/').pop().replace(/\.json$/i, '');

// A .json is read as text, never as the picture it may be inside: a PNG's text chunks are unpacked when one is read (security review
// 2026-12-11-flows, 1). Throws with a sentence when it is no workflow.
function check(bytes, name) {
  if (Png.isPng(bytes)) throw new Error(name + ' is a picture, not a workflow file');
  Convert.kindOf(bytes, name);
}

// [{ name, bytes }]: the ComfyUI workflows in a file called `name` (its own form or the API form), in the zip's order. Throws with a
// sentence when there is none.
function flowsIn(bytes, name) {
  if (/\.json$/i.test(name)) {
    // As each workflow of a zip (security review 2026-12-11-flows, 3).
    if (bytes.length > MAX_FLOW) throw new Error(name + ' is too large for a workflow');
    check(bytes, name);
    return [{ name: shortName(name), bytes: Buffer.from(bytes) }];
  }
  const flows = [];
  let unpacked = 0, why = '';
  for (const entry of Zip.entries(bytes)) {
    const path = entry.name.replace(/\\/g, '/');
    // Folders, macOS's resource forks and hidden files are no workflows.
    if (!/\.json$/i.test(path) || /(^|\/)(__MACOSX\/|\.)/.test(path)) continue;
    // Another file past the last listed: the list says the file has more (UX review 2026-12-11-9, L6).
    if (flows.length === MAX_FLOWS) {
      flows.cut = true;
      break;
    }
    unpacked += entry.size;
    if (unpacked > MAX_UNPACKED) throw new Error(name + ' unpacks to more than Kajiba reads for workflows');
    let flow;
    try {
      flow = Zip.read(bytes, entry, MAX_FLOW);
      check(flow, path);
    } catch (err) {
      // A .json that is no workflow (a list of models, a note), or one that does not unpack, is left out, and the others are
      // still offered (code review 2026-12-11-flows, 1).
      why = why || String(err && err.message);
      continue;
    }
    flows.push({ name: shortName(path), bytes: flow });
  }
  if (!flows.length) throw new Error(name + ' has no ComfyUI workflow in it' + (why ? ': ' + why : ''));
  return flows;
}

module.exports = { MAX_FILE, MAX_FLOW, MAX_UNPACKED, MAX_FLOWS, shortName, flowsIn };

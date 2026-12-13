// Kajiba's own folder for ComfyUI's node packs (docs/bloom-custom-nodes.md): nodes/ in the settings folder, which only the ComfyUI
// Bloom starts reads, beside the packs that ComfyUI has itself. The folder one chose in Settings is not touched, so a pack a workflow
// needs can be tried without changing a ComfyUI that other programs use. ComfyUI learns of it through a file of extra paths
// (--extra-model-paths-config, its utils/extra_config.py), whose paths are read from the file's own folder. Tested in
// tests/comfy-setup.test.js.
'use strict';
const fs = require('fs');
const path = require('path');

const FOLDER = 'nodes', FILE = 'nodes.yaml';
const TEXT = '# Written by Kajiba each time Bloom starts ComfyUI: the node packs in ' + FOLDER + ', beside this file.\nkajiba:\n  custom_nodes: ' + FOLDER + '\n';

// The folder, made when it is not there.
function folder(settingsDir) {
  const dir = path.join(settingsDir, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// The folder and its file of extra paths, ready for ComfyUI to start: the file, or null when they cannot be written (ComfyUI then
// starts without the folder).
function prepare(settingsDir) {
  try {
    folder(settingsDir);
    const file = path.join(settingsDir, FILE);
    fs.writeFileSync(file, TEXT);
    return file;
  } catch {
    return null;
  }
}

module.exports = { folder, prepare };

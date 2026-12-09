// Load workflow's first step (docs/bloom-generate.md): a workflow file as ComfyUI's graph in the API form, the one POST /prompt
// takes. A file in the API form is taken as it is; a PNG from ComfyUI carries it (its "prompt" text); a file in ComfyUI's own form
// (nodes and links, as the editor saves it) is turned into it by ComfyUI's own page, which the ComfyUI Bloom started serves: it is
// opened in a hidden window of its own session, without Kajiba's preload, and asked for app.graphToPrompt(). Subgraphs, reroutes,
// primitives and bypassed nodes come out as ComfyUI makes them; no code of ComfyUI's is copied. The kind of a file is pure and
// tested in node (tests/convert.test.js); the page is tried in the real app.
'use strict';
const Png = require('./png.js');

const PARTITION = 'kajiba-comfy-convert'; // the hidden window's session: nothing of Kajiba's, nothing kept on disk
const TIMEOUT = 60000;

// What a file is: { api } (the graph in the API form), { ui } (ComfyUI's own form, text), or an error saying why it is neither.
function kindOf(bytes, name = 'the file') {
  let text;
  if (Png.isPng(bytes)) {
    const t = Png.texts(bytes);
    if (t.prompt) text = t.prompt;
    else if (t.workflow) return { ui: t.workflow };
    else throw new Error(name + ' is a picture with no ComfyUI workflow in it');
  } else {
    text = Buffer.from(bytes).toString('utf8').replace(/^﻿/, '');
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new Error(name + ' is not a workflow: it is not JSON');
  }
  if (json && Array.isArray(json.nodes)) return { ui: text };
  if (json && typeof json === 'object' && json.output && typeof json.output === 'object' && !json.class_type) json = json.output;
  const nodes = json && typeof json === 'object' ? Object.values(json) : [];
  if (nodes.length && nodes.every((n) => n && typeof n.class_type === 'string' && n.inputs && typeof n.inputs === 'object')) return { api: json };
  throw new Error(name + ' is not a ComfyUI workflow');
}

// The hidden window's session asks for nothing and is granted nothing.
let session = null;
function convertSession() {
  if (!session) {
    session = require('electron').session.fromPartition(PARTITION);
    session.setPermissionRequestHandler((c, p, answer) => answer(false));
    session.setPermissionCheckHandler(() => false);
  }
  return session;
}

// The graph in the API form of a workflow in ComfyUI's own form, made by ComfyUI's page on `port`.
async function toApi(ui, port) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, webPreferences: { session: convertSession(), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  // It goes nowhere else, opens nothing (main.js would open a link in the browser) and is never heard.
  win.webContents.setAudioMuted(true);
  win.webContents.on('will-navigate', (ev) => ev.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const timer = setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, TIMEOUT);
  try {
    await win.loadURL('http://127.0.0.1:' + port + '/');
    const got = await win.webContents.executeJavaScript(`(async () => {
      const t0 = Date.now();
      while (!(window.app && window.app.graph && typeof window.app.graphToPrompt === 'function')) {
        if (Date.now() - t0 > ${TIMEOUT - 5000}) return { error: 'ComfyUI\\'s page did not start' };
        await new Promise((r) => setTimeout(r, 100));
      }
      try {
        await window.app.loadGraphData(JSON.parse(${JSON.stringify(ui)}), true, false);
        const p = await window.app.graphToPrompt();
        return { api: JSON.stringify(p.output) };
      } catch (err) {
        return { error: 'ComfyUI could not read the workflow: ' + String(err && err.message) };
      }
    })()`);
    if (got.error) throw new Error(got.error);
    return JSON.parse(got.api);
  } catch (err) {
    if (win.isDestroyed()) throw new Error('ComfyUI\'s page took too long to read the workflow');
    throw err;
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}

// A workflow file as the graph in the API form: { api, from: 'api' | 'png' | 'comfyui' }.
async function read(bytes, name, port) {
  const kind = kindOf(bytes, name);
  if (kind.api) return { api: kind.api, from: Png.isPng(bytes) ? 'png' : 'api' };
  return { api: await toApi(kind.ui, port), from: 'comfyui' };
}

module.exports = { PARTITION, kindOf, toApi, read };

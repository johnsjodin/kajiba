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

// What a file is: { api } (the graph in the API form), { ui } (ComfyUI's own form, text), or an error saying why it is neither. A PNG
// may carry both.
function kindOf(bytes, name = 'the file') {
  let text, ui = '';
  if (Png.isPng(bytes)) {
    const t = Png.texts(bytes, ['prompt', 'workflow']);
    if (t.prompt) {
      text = t.prompt;
      ui = t.workflow || '';
    } else if (t.workflow) return { ui: t.workflow };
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
  if (nodes.length && nodes.every((n) => n && typeof n.class_type === 'string' && n.inputs && typeof n.inputs === 'object')) return ui ? { api: json, ui } : { api: json };
  throw new Error(name + ' is not a ComfyUI workflow');
}

// The hidden window's session asks for nothing and is granted nothing.
let session = null;
// It reaches only ComfyUI on `port`, and only reads there (GET, and its websocket): a workflow from a stranger is loaded into
// ComfyUI's page, and a flaw in the page or a node pack's script would otherwise have ComfyUI's API (POST /prompt) and the net
// (security review 2026-12-11-flows, 2). One thing it may save: which version it is, which the page of a ComfyUI nobody has opened
// saves first and waits for; refused, it never starts (measured 2026-12-12).
const FIRST_SAVE = '/api/settings/Comfy.InstalledVersion';
let allowedPort = null;
function allowed(url, method, port) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  if (!['http:', 'ws:'].includes(u.protocol) || u.hostname !== '127.0.0.1' || Number(u.port) !== port) return false;
  return method === 'GET' || (method === 'POST' && u.pathname === FIRST_SAVE);
}
function convertSession(port) {
  allowedPort = port;
  if (!session) {
    session = require('electron').session.fromPartition(PARTITION);
    session.setPermissionRequestHandler((c, p, answer) => answer(false));
    session.setPermissionCheckHandler(() => false);
    session.webRequest.onBeforeRequest((details, done) => done({ cancel: !allowed(details.url, details.method, allowedPort) }));
  }
  return session;
}

// The graph in the API form of a workflow in ComfyUI's own form, made by ComfyUI's page on `port`.
async function toApi(ui, port) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, webPreferences: { session: convertSession(port), sandbox: true, contextIsolation: true, nodeIntegration: false } });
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

// The nodes of a file in ComfyUI's own form that ComfyUI's page could not put in the API form, for ComfyUI has no definition of them
// (a node pack that is not installed): [{ type, pack }], each type once. The page keeps such a node without its class_type and its
// fields without their names ("UNKNOWN": measured 2026-12-11 with ComfyUI's SDXL template and a node of a pack not there), so the
// workflow cannot be read, nor run later, until the pack is installed: it is loaded again then. ui: the file's text.
function unknownNodes(api, ui) {
  let graph = {};
  try { graph = JSON.parse(ui) || {}; } catch { graph = {}; }
  const subgraphs = (graph.definitions && Array.isArray(graph.definitions.subgraphs)) ? graph.definitions.subgraphs : [];
  const top = Array.isArray(graph.nodes) ? graph.nodes : [], inner = [].concat(...subgraphs.map((s) => (Array.isArray(s.nodes) ? s.nodes : [])));
  // By id, once: a search per node was quadratic (20 000 nodes, 1.4 s; security review 2026-12-11-flows, 4).
  const index = (list) => {
    const m = new Map();
    for (const n of list) if (n && !m.has(String(n.id))) m.set(String(n.id), n);
    return m;
  };
  const topById = index(top), innerById = index(inner);
  const found = new Map();
  for (const [id, node] of Object.entries(api || {})) {
    if (node && typeof node.class_type === 'string') continue;
    // A node in a subgraph has the id "outer:inner" in the API form.
    const own = topById.get(String(id)) || innerById.get(String(id).split(':').pop()) || {};
    const props = own.properties || {};
    const type = typeof own.type === 'string' && own.type ? own.type : 'node ' + id;
    const pack = String((node && node._meta && node._meta.cnr_id) || props.cnr_id || props.aux_id || '');
    if (!found.has(type)) found.set(type, { type, pack });
  }
  return [...found.values()];
}

// A workflow file as the graph in the API form: { api, from: 'api' | 'png' | 'comfyui', ui }. ui: the file's text in ComfyUI's own form,
// or '' when it has none; it says which fields the author put forward (main/own-controls.js hints).
async function read(bytes, name, port) {
  const kind = kindOf(bytes, name);
  if (kind.api) return { api: kind.api, from: Png.isPng(bytes) ? 'png' : 'api', ui: kind.ui || '' };
  const api = await toApi(kind.ui, port), unknown = unknownNodes(api, kind.ui);
  if (unknown.length) {
    throw new Error(name + ' needs nodes ComfyUI has not got: ' + unknown.map((u) => u.type + (u.pack ? ' (from ' + u.pack + ')' : '')).join(', ')
      + '. Put the node packs in Kajiba\'s node folder (File > Settings, Bloom, Node packs) or install them in ComfyUI, start Kajiba again (it starts ComfyUI), and load the workflow then');
  }
  return { api, from: 'comfyui', ui: kind.ui };
}

module.exports = { PARTITION, kindOf, allowed, toApi, unknownNodes, read };

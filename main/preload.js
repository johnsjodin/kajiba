// The page side of main/ipc.js: what Kajiba's pages may ask of the main
// process, as window.kajiba. Nothing else of Electron or Node reaches a page.
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Errors reach the page as the main process wrote them, without Electron's
// "Error invoking remote method ..." in front, so they can go on a status line.
const call = (channel) => async (...args) => {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (err) {
    throw new Error(String(err && err.message).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
  }
};

contextBridge.exposeInMainWorld('kajiba', {
  // Closing the window when the page may have work to lose (shared/leave.js): the page says that
  // it asks, the main process hands it the close, and the page closes the window when the answer
  // lets it.
  window: {
    onCloseRequest(fn) {
      ipcRenderer.on('window:close-request', () => fn());
      ipcRenderer.send('window:asks-on-close');
    },
    close() { ipcRenderer.send('window:close'); },
  },
  files: {
    open: call('files:open'),
    read: call('files:read'),
    part: call('files:part'),
    saveAs: call('files:saveAs'),
    chooseFolder: call('files:chooseFolder'),
    writeNew: call('files:writeNew'),
    list: call('files:list'),
    numberedFolder: call('files:numberedFolder'),
    recent: call('files:recent'),
    // The path of a File dropped on the page, handed to the main process so
    // the page may read it; null when it is not a kind of file an editor opens.
    async dropped(file) {
      const where = webUtils.getPathForFile(file);
      return where && (await ipcRenderer.invoke('files:dropped', where)) ? where : null;
    },
  },
  projects: {
    root: call('projects:root'),
    defaultRoot: call('projects:defaultRoot'),
    setRoot: call('projects:setRoot'),
    list: call('projects:list'),
    create: call('projects:create'),
    folder: call('projects:folder'),
    load: call('projects:load'),
    save: call('projects:save'),
    copyIn: call('projects:copyIn'),
    check: call('projects:check'),
    writeFile: call('projects:writeFile'),
    readFile: call('projects:readFile'),
    prune: call('projects:prune'),
    export: call('projects:export'),
    exportFolder: call('projects:exportFolder'),
  },
  // Wave's own presets, by their kind (a synth, a sampler or drums) and name.
  presets: {
    list: call('presets:list'),
    read: call('presets:read'),
    sound: call('presets:sound'),
    begin: call('presets:begin'),
    addSound: call('presets:addSound'),
    finish: call('presets:finish'),
    cancel: call('presets:cancel'),
    remove: call('presets:remove'),
  },
  // Bloom's engine, ComfyUI (main/engine.js): start asks for it (Bloom does when it opens), state says how it stands, and
  // onState hears every change: off, idle, missing, starting, ready or failed, with a message when there is one.
  comfy: {
    start: call('comfy:start'),
    state: call('comfy:state'),
    onState(fn) { ipcRenderer.on('comfy:state', (ev, state) => fn(state)); },
  },
  media: {
    available: call('media:available'),
    probe: call('media:probe'),
    toMp4: call('media:toMp4'),
    toWav: call('media:toWav'),
    toOgg: call('media:toOgg'),
    theora: {
      start: call('media:theoraStart'),
      frame: call('media:theoraFrame'),
      finish: call('media:theoraFinish'),
      cancel: call('media:theoraCancel'),
    },
  },
});

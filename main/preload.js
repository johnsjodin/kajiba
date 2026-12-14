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
    // savePicture(PNG bytes) writes a picture where Bloom's Create puts its own; returns the file.
    savePicture: call('files:savePicture'),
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
  // The copy of unsaved work kept in case of a crash (main/recovery.js, shared/recover.js). write, save and drop are the page's own
  // copy; list gives those that are left ({ id, editor, label, project, saved }), take makes one the page's own and gives what it
  // holds ({ data, project, saved, paths }), back puts it back when it could not be opened, and discard throws one away (the Recycle
  // Bin). names, check and read are of the page's copy, as the projects' own.
  recovery: {
    write: call('recovery:write'),
    save: call('recovery:save'),
    drop: call('recovery:drop'),
    list: call('recovery:list'),
    take: call('recovery:take'),
    back: call('recovery:back'),
    discard: call('recovery:discard'),
    names: call('recovery:names'),
    check: call('recovery:check'),
    read: call('recovery:read'),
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
  // The Settings window's folders (shared/settings.js): ComfyUI's and Forge's, each { name, what, chosen, default, inUse };
  // chooseFolder opens a folder dialog and keeps the folder when it is right ({ error } when not; { ask } for one to confirm first,
  // which confirmFolder(key, true) keeps), defaultFolder goes back.
  settings: {
    folders: call('settings:folders'),
    chooseFolder: call('settings:chooseFolder'),
    confirmFolder: call('settings:confirmFolder'),
    defaultFolder: call('settings:defaultFolder'),
  },
  // Bloom's Prompt Smith and Tag Autocomplete (main/smith.js). state gives { endpoint, model, preset, hasKey, presets } (never the key);
  // change({ endpoint, model, preset, key }) keeps what is given and gives the state; models lists the endpoint's models; enhance(text)
  // gives { prompt, seconds } from the language model, and stop ends this page's request (it then fails with Stopped); tags gives
  // Tag Autocomplete's lists as text, { tags, extra }.
  smith: {
    state: call('smith:state'),
    change: call('smith:change'),
    models: call('smith:models'),
    enhance: call('smith:enhance'),
    stop: call('smith:stop'),
    tags: call('smith:tags'),
  },
  // The error logs (main/log.js): read gives today's entries of a kind (comfyui, cut, bloom, wave) and the folder the days lie in;
  // write adds one to an editor's own (cut, bloom or wave). ComfyUI's is written by the main process.
  log: {
    read: call('log:read'),
    write: call('log:write'),
  },
  // Bloom's engine, ComfyUI (main/engine.js): start asks for it (Bloom does when it opens), state says how it stands, and
  // onState hears every change: off, idle, missing, starting, ready or failed, with a message when there is one.
  comfy: {
    // First start (docs/first-run.md): the ComfyUI Kajiba finds, null when one is chosen; Use it; what it has, once started.
    find: call('comfy:find'),
    use: call('comfy:use'),
    count: call('comfy:count'),
    start: call('comfy:start'),
    state: call('comfy:state'),
    onState(fn) { ipcRenderer.on('comfy:state', (ev, state) => fn(state)); },
    // workflows lists Bloom's workflows with their controls; lists says what ComfyUI offers for one's lists; run starts a job
    // ({ workflow, values, loras, count }) and returns its id; onJob hears its events (queued, start, progress, preview, result,
    // done, error, cancelled); cancel stops one.
    workflows: call('comfy:workflows'),
    lists: call('comfy:lists'),
    loras: call('comfy:loras'),
    loraPicture: call('comfy:loraPicture'),
    models: call('comfy:models'),
    modelPicture: call('comfy:modelPicture'),
    lookup: call('comfy:lookup'),
    styles: call('comfy:styles'),
    addStyle: call('comfy:addStyle'),
    changeStyle: call('comfy:changeStyle'),
    removeStyle: call('comfy:removeStyle'),
    loadWorkflow: call('comfy:loadWorkflow'),
    pickWorkflow: call('comfy:pickWorkflow'),
    saveWorkflow: call('comfy:saveWorkflow'),
    pngInfo: call('comfy:pngInfo'),
    run: call('comfy:run'),
    // Cut's Create: what ComfyUI lacks of Wan's files, in words ({ missing }). A clip is a job of kind 'video' ({ values: { prompt,
    // seed, width, height, frames }, images: { first, last }, loop, from, to, count }); its result is a file, which files.read gives.
    clipFiles: call('comfy:clipFiles'),
    cancel: call('comfy:cancel'),
    // keep(held, picture or null, passes) saves a picture Create held for the Detailer; returns its file.
    keep: call('comfy:keep'),
    // reveal opens File Explorer at a picture a job saved, with it chosen.
    reveal: call('comfy:reveal'),
    // toCut lets Cut read a picture a job saved (Bloom's Send to Cut).
    toCut: call('comfy:toCut'),
    // openNodes opens Kajiba's own folder of node packs in File Explorer.
    openNodes: call('comfy:openNodes'),
    onJob(fn) { ipcRenderer.on('comfy:job', (ev, event) => fn(event)); },
  },
  // The gallery On Civitai (stage 8b): search ({ tab, query, sort, family, cursor }) gives { hits, next, narrowed }; picture a card's
  // picture as a data URL; folders where each kind goes; download (tab, version id, name) queues one, stop takes it out or stops it,
  // downloads lists those queued and running, and onDownload hears each step (queued, downloading, paused, done, failed, stopped).
  civitai: {
    search: call('civitai:search'),
    picture: call('civitai:picture'),
    folders: call('civitai:folders'),
    download: call('civitai:download'),
    stop: call('civitai:stop'),
    downloads: call('civitai:downloads'),
    workflow: call('civitai:workflow'),
    // The API key in File > Settings, Bloom: where the one in use comes from ({ from: 'kept' | 'forge' | 'none' }), and a new
    // one ('' forgets it). The key itself never comes back.
    keyState: call('civitai:keyState'),
    setKey: call('civitai:setKey'),
    onDownload(fn) { ipcRenderer.on('civitai:download', (ev, event) => fn(event)); },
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

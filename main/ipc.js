// What the pages may ask the main process to do with files and projects. Each
// handler checks the asking page (only Kajiba's own) and the access rules
// (main/access.js) before it touches the disk. The page side is main/preload.js.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, dialog, ipcMain, shell, BrowserWindow, safeStorage } = require('electron');
const Files = require('./files.js');
const Projects = require('./projects.js');
const Presets = require('./presets.js');
const Settings = require('./settings.js');
const Home = require('./home.js');
const Output = require('./output.js');
const Session = require('../shared/session.js');
const Access = require('./access.js');
const FF = require('./ffmpeg.js');
const Engine = require('./engine.js');
const Comfy = require('./comfy.js');
const ComfyFind = require('./comfy-find.js');
const Workflow = require('./workflow.js');
const Runner = require('./runner.js');
const Library = require('./library.js');
const SmithMain = require('./smith.js');
const Lookup = require('./lookup.js');
const CivitaiClient = require('./civitai-client.js');
const CivitaiKey = require('./civitai-key.js');
const CivitaiSearch = require('./civitai-search.js');
const CivitaiDownload = require('./civitai-download.js');
const CivitaiWorkflow = require('./civitai-workflow.js');
const Motrix = require('./motrix.js');
const Convert = require('./convert.js');
const Log = require('./log.js');
const Guess = require('./guess.js');
const Draft = require('./draft.js');
const Recovery = require('./recovery.js');
const Saved = require('./saved-workflows.js');
const Png = require('./png.js');
const { isAppAddress } = require('./paths.js');

const MAX_READ = 2 * 1024 * 1024 * 1024; // a file larger than this is not opened into a page

// Whether a file can be made in `dir` (made, if need be, and the file taken away again). Windows' own answer (fs.access) only
// knows the read-only flag, not who may write under Program Files, so a file is tried.
function writable(dir) {
  const probe = path.join(dir, '.kajiba-write-' + process.pid);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

// Bloom's engine and its pages: the rules, tested apart from Electron (main/comfy-setup.js).
const OwnNodes = require('./own-nodes.js');
const { editorOf, engineOptions, forgeFolder, onNavigate, pageWrites } = require('./comfy-setup.js');

function register() {
  const access = Access.create();
  const settingsDir = app.getPath('userData');
  let settings = Settings.load(settingsDir);
  // Kajiba's home (main/home.js): the projects and Bloom's pictures go in folders there unless others are chosen.
  const home = Home.find({ env: process.env, packaged: app.isPackaged, execPath: process.execPath, appPath: app.getAppPath(), documents: app.getPath('documents'), writable });
  const folderOf = (key) => settings[key] || Home.defaultFor(home.dir, key);
  access.setProjects(folderOf('projectsRoot'));

  const remember = (changes) => {
    settings = { ...settings, ...changes };
    Settings.save(settingsDir, settings);
    if ('projectsRoot' in changes) access.setProjects(folderOf('projectsRoot'));
    // ComfyUI's folder counts at once when ComfyUI has not started from the one before (the first start), else from the next start.
    if ('comfyRoot' in changes && engine.use(settings.comfyRoot || Comfy.DEFAULT_ROOT)) startedWith.comfyRoot = engine.root();
  };
  const recent = (file) => remember({ recent: Settings.withRecent(settings.recent, file) });

  // Bloom's engine: started when Bloom asks (when it opens), its state sent to every page, and its models let go when a page
  // leaves Bloom. main.js stops it when Kajiba quits.
  const engineSetup = engineOptions(settings, settingsDir);
  const engine = Engine.create(engineSetup);

  // The error logs (main/log.js), in logs/ of the settings folder. A log that cannot be written stops nothing.
  const logDir = path.join(settingsDir, 'logs');
  const logTo = (kind, text) => { try { Log.append(logDir, kind, text); } catch { /* not logged */ } };
  // ComfyUI that cannot start or stops, with the end of its own output when Kajiba started it.
  engine.on((state) => {
    if (state.state !== 'failed' && state.state !== 'missing') return;
    const out = engineSetup.log ? Log.tail(engineSetup.log) : '';
    logTo('comfyui', state.message + (out ? '\nThe end of its output:\n' + out : ''));
  });

  // Bloom's workflows: the ones that come with Kajiba (main/workflows), then the user's (workflows/ in the settings folder), read
  // again each time a page asks for the list, so that a new one is there without a restart.
  const workflowDirs = [path.join(__dirname, 'workflows'), path.join(settingsDir, 'workflows')];
  let workflows = Workflow.readFolders(workflowDirs);
  const workflowNamed = (name) => {
    const w = workflows.all.get(name);
    if (!w) throw new Error('Bloom has no workflow called ' + name);
    return w;
  };
  // Bloom's prompt library (main/library.js), in bloom/ of the settings folder: Forge's styles and wildcards come over once, when
  // Bloom first starts ComfyUI; until that is done, a page asking for the styles waits for it.
  const forgeNow = forgeFolder(settings);
  const library = Library.create({ dir: path.join(settingsDir, 'bloom'), forge: forgeNow });
  // The folders this run started with (the Settings window shows them beside a changed one, which counts from the next start).
  const startedWith = { comfyRoot: engineSetup.root || null, forgeRoot: forgeNow };
  let imported = null;
  // A failed import is tried again the next time Bloom asks (codecheck 2026-12-09: the failure was kept for the session).
  const importOnce = () => (imported = imported || library.importForge().catch((err) => { imported = null; return { error: String(err.message) }; }));
  // Civitai (main/civitai-client.js), for Find on Civitai (main/lookup.js) and the gallery's search and downloads. KAJIBA_CIVITAI is
  // for the tests: "off" (a test app never reaches Civitai, tests/helpers/app.js) or a stand-in's address
  // (tests/helpers/fake-civitai.js). A download takes the key kept in File > Settings, Bloom, or else the one John gave LoRA Info in
  // Forge (main/civitai-key.js); it is read when a download starts, and goes only to Civitai.
  // API keys are encrypted by Windows for this user (safeStorage); where that cannot be done they are kept as they are, as Forge
  // keeps them.
  const crypt = {
    encrypt: (text) => (safeStorage.isEncryptionAvailable() ? 'dpapi:' + safeStorage.encryptString(text).toString('base64') : 'plain:' + text),
    decrypt: (s) => (s.startsWith('dpapi:') ? safeStorage.decryptString(Buffer.from(s.slice(6), 'base64')) : s.replace(/^plain:/, '')),
  };
  const civitaiKey = CivitaiKey.create({ get: () => settings.civitaiKey, set: (text) => remember({ civitaiKey: text }), crypt, forge: forgeNow });
  const civitai = CivitaiClient.create({ base: process.env.KAJIBA_CIVITAI || CivitaiClient.API, key: civitaiKey.key });
  const lookup = Lookup.create({ api: civitai, log: (text) => logTo('bloom', text) });
  // FFmpeg: shipped with the packaged app, else from KAJIBA_FFMPEG or the PATH.
  const tools = FF.locate(app.isPackaged ? process.resourcesPath : null);
  // The queue (main/runner.js). Its pictures go in the page's project, or in the Pictures folder (picturesFor); each job's events go
  // to the page that asked for it, and only there.
  const runner = Runner.create({
    port: engineSetup.port, root: () => folderOf('outputRoot'),
    version: () => engine.state().version || '', workflow: workflowNamed, workflows: () => [...workflows.all.values()], library,
    send: (event, owner) => { if (owner && !owner.isDestroyed()) owner.send('comfy:job', event); },
    log: (text) => logTo('comfyui', text),
    // Cut's Create: FFmpeg writes the clip, and the page that asked reads it as a file it was handed.
    ...(tools ? { clip: (frames, how) => FF.fromFrames(tools, frames, how) } : {}), made: (file) => access.grantFile(file),
    lookup, mostHeld: Number(process.env.KAJIBA_MOST_HELD) || undefined, // a test's: a few bytes stand for a long Create
  });
  // The gallery's downloads from Civitai (main/civitai-download.js): through Motrix when it runs, else by Kajiba. KAJIBA_MOTRIX is
  // for the tests: "off" (a test app never reaches John's Motrix) or a stand-in's address (tests/helpers/fake-motrix.js).
  const motrixAt = process.env.KAJIBA_MOTRIX;
  const motrix = Motrix.create({ config: () => (motrixAt === 'off' ? null : motrixAt ? { address: motrixAt, secret: '' } : Motrix.readConfig(app.getPath('appData'))) });
  const downloads = CivitaiDownload.create({
    api: civitai, motrix, forge: forgeNow, folders: (kind) => runner.folderPaths(kind),
    annotate: (file, kind, version, sha) => lookup.known(file, kind, version, sha), forget: () => runner.forget(),
    send: (event, owner) => { if (owner && !owner.isDestroyed()) owner.send('civitai:download', event); },
    log: (text) => logTo('bloom', text),
  });
  engine.on((state) => {
    if (state.state !== 'ready') runner.forget();
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('comfy:state', state);
  });
  // A page that leaves Bloom, or goes away, has its jobs stopped; leaving Bloom lets go of ComfyUI's models too.
  app.on('web-contents-created', (e, contents) => {
    let was = '';
    contents.on('did-navigate', (ev, url) => {
      const go = onNavigate(was, url);
      if (go.cancel) runner.cancelAll(contents);
      if (go.free) engine.free();
      was = url;
    });
    contents.on('destroyed', () => runner.cancelAll(contents));
  });

  const root = () => folderOf('projectsRoot');

  const readFile = (file, most = Infinity) => {
    if (!access.canRead(file)) throw new Error('Kajiba may not read ' + file);
    const size = fs.statSync(file).size;
    if (size > Math.min(MAX_READ, most)) throw new Error(path.basename(file) + ' is too large to open (' + Math.round(size / 1048576) + ' MB)');
    return new Uint8Array(fs.readFileSync(file));
  };
  const toBytes = (data) => {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof data === 'string') return data;
    throw new Error('Nothing to write');
  };

  // Every handler: only for Kajiba's own pages, errors as plain messages.
  const handle = (channel, fn) => ipcMain.handle(channel, async (ev, ...args) => {
    const from = ev.senderFrame && ev.senderFrame.url;
    if (!isAppAddress(from)) throw new Error('Not a Kajiba page');
    return fn(BrowserWindow.fromWebContents(ev.sender), ...args);
  });

  // What a page has begun and goes on with in later calls. Only that page may, and when it goes away (another page,
  // closed, crashed), it ends with `stop` (code review 2026-11-22).
  function jobsOf(what, stop) {
    const all = new Map();
    let next = 1;
    const jobOf = (win, id) => {
      const entry = all.get(id);
      if (!entry || entry.owner !== win.webContents) throw new Error('No ' + what + ' is under way');
      return entry.job;
    };
    return {
      jobOf,
      add(win, job) {
        const owner = win.webContents, id = next++;
        all.set(id, { job, owner });
        const end = () => { if (all.delete(id)) stop(job); };
        owner.once('destroyed', end);
        owner.once('did-start-navigation', end);
        owner.once('render-process-gone', end);
        return id;
      },
      // Its last call.
      take(win, id) {
        const job = jobOf(win, id);
        all.delete(id);
        return job;
      },
      cancel(win, id) {
        const entry = all.get(id);
        if (entry && entry.owner === win.webContents) {
          all.delete(id);
          stop(entry.job);
        }
        return true;
      },
    };
  }

  // ---- files ----

  // A kind of file whose dialog opens where the last one was opened (`remember`), and the first time here.
  const FIRST_FOLDERS = { soundfonts: () => path.join(app.getPath('music'), 'SoundFonts') };
  // Without waiting here: a folder on a network that cannot be reached can take long to answer, and every window waits for this process.
  const isDir = (dir) => fs.promises.stat(dir).then((stat) => stat.isDirectory(), () => false);
  const kindOf = ({ remember: kind }) => (Object.prototype.hasOwnProperty.call(FIRST_FOLDERS, kind) ? kind : null);
  const startIn = async (kind, given) => (kind ? Settings.folderFor(settings.folders, kind, FIRST_FOLDERS[kind](), isDir) : given);
  // The next one opens in the folder that `picked` is in (a file, or a folder that was picked).
  function keepFolder(kind, picked) {
    try {
      if (kind && picked) remember({ folders: Settings.withFolder(settings.folders, kind, picked) });
    } catch (err) {
      // where the dialog opens is a convenience too
    }
  }

  handle('files:open', async (win, options = {}) => {
    const kind = kindOf(options);
    const result = await dialog.showOpenDialog(win, {
      title: options.title,
      defaultPath: await startIn(kind, options.defaultPath),
      filters: options.filters,
      properties: ['openFile'].concat(options.multiple ? ['multiSelections'] : []),
    });
    if (result.canceled) return [];
    keepFolder(kind, result.filePaths[0]);
    return result.filePaths.map((file) => {
      access.grantFile(file);
      // One that is read in parts (files:part) can be larger than what is read whole, and is not what an editor opens.
      if (options.inParts) {
        if (!fs.existsSync(file)) throw new Error(path.basename(file) + ' is not there any more');
        return { path: file, name: path.basename(file), size: fs.statSync(file).size };
      }
      const opened = { path: file, name: path.basename(file), data: readFile(file) };
      // Into the recent list only once it has been read, and a list that cannot be saved does not stop the opening.
      try {
        recent(file);
      } catch (err) {
        // the recent list is a convenience
      }
      return opened;
    });
  });

  handle('files:read', (win, file) => readFile(file));
  handle('files:part', (win, file, from, length) => {
    if (!access.canRead(file)) throw new Error('Kajiba may not read ' + file);
    return Files.readPart(file, from, length);
  });

  // A file dropped on a page: the page knows its path (preload's webUtils).
  handle('files:dropped', (win, file) => {
    if (!access.grantDropped(file)) return false;
    recent(file);
    return true;
  });

  // Save with a dialog: the user picks the name and confirms replacing a file.
  handle('files:saveAs', async (win, options = {}) => {
    const result = await dialog.showSaveDialog(win, {
      title: options.title,
      defaultPath: options.defaultDir ? path.join(options.defaultDir, options.suggestedName || '') : options.suggestedName,
      filters: options.filters,
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, toBytes(options.data));
    access.grantFile(result.filePath);
    return result.filePath;
  });

  handle('files:chooseFolder', async (win, options = {}) => {
    const kind = kindOf(options);
    const result = await dialog.showOpenDialog(win, { title: options.title, defaultPath: await startIn(kind, options.defaultPath), properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths.length) return null;
    keepFolder(kind, result.filePaths[0]);
    access.grantFolder(result.filePaths[0]);
    return result.filePaths[0];
  });

  handle('files:writeNew', (win, dir, name, data) => {
    if (!access.canWriteIn(dir)) throw new Error('Kajiba may not write in ' + dir);
    return Files.writeNew(dir, name, toBytes(data));
  });

  handle('files:list', (win, dir) => {
    if (!access.canWriteIn(dir)) throw new Error('Kajiba may not look in ' + dir);
    return fs.readdirSync(dir);
  });

  handle('files:numberedFolder', (win, dir, base) => {
    if (!access.canWriteIn(dir)) throw new Error('Kajiba may not write in ' + dir);
    return path.join(dir, Files.makeNumberedFolder(dir, base));
  });

  handle('files:recent', () => settings.recent.slice());

  // ---- projects ----

  // The projects folder: the one chosen, or projects\ in Kajiba's home (docs/first-run.md: nothing is asked the first time).
  handle('projects:root', () => root());

  // ---- the Settings window's folders (shared/settings.js, docs/settings.md, docs/first-run.md) ----
  // For each: its name, what Kajiba does with it, the one chosen (null: the default), the default, and the one this run uses (the
  // projects and pictures folders count at once, so theirs is the one in use).
  const FOLDER_DEFAULTS = {
    projectsRoot: Home.defaultFor(home.dir, 'projectsRoot'), outputRoot: Home.defaultFor(home.dir, 'outputRoot'),
    comfyRoot: Comfy.DEFAULT_ROOT, forgeRoot: Library.DEFAULT_FORGE,
  };
  const folders = () => Object.fromEntries(Object.entries(Settings.FOLDERS).map(([key, f]) => [key, {
    ...f, chosen: settings[key], default: FOLDER_DEFAULTS[key], inUse: f.now ? folderOf(key) : startedWith[key],
  }]));
  // `moved`: Kajiba's own folder could not be written in, so its home is in Documents (the window says so).
  handle('settings:folders', () => ({ folders: folders(), home: home.dir, moved: home.moved }));
  // How a folder is checked (Settings.check): ComfyUI's in every way it is installed, Desktop's too (Comfy.layouts).
  const exists = (p) => fs.existsSync(p);
  const folderWays = { exists, missing: (d) => Comfy.missing(d, exists, engineSetup.apps || []), writable, folderOf };

  // First start (docs/first-run.md): until ComfyUI's folder is chosen, the start page offers the one Kajiba finds (main/comfy-find.js),
  // with Use it. Nothing is asked when one is chosen, nor in a test app with no ComfyUI to look for (KAJIBA_COMFY_LOOK gives it
  // folders). Use it keeps only the folder found here, never a path from the page; one on another computer is not offered (it is
  // asked about first, in Choose another).
  let offered = null;
  handle('comfy:find', async () => {
    if (settings.comfyRoot || ((engineSetup.off || engineSetup.command) && !process.env.KAJIBA_COMFY_LOOK)) return null;
    const found = await ComfyFind.look({
      env: process.env, home: app.getPath('home'), documents: app.getPath('documents'), exists,
      read: (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } },
      stats: (port) => Comfy.request(port, 'GET', '/system_stats', undefined, 1500, 1024 * 1024),
    });
    offered = found && !Settings.askFirst('comfyRoot', found.root) ? found : null;
    return { found: offered };
  });
  handle('comfy:use', () => {
    if (!offered) throw new Error('Kajiba has found no ComfyUI to use');
    const wrong = Settings.check('comfyRoot', offered.root, folderWays);
    if (wrong) throw new Error(wrong);
    remember({ comfyRoot: offered.root });
    return offered.root;
  });
  // What ComfyUI has, said once it is chosen: it is started now if it is not (Bloom starts it when it opens anyway), and asked.
  handle('comfy:count', async () => {
    const now = await engine.start();
    if (now.state !== 'ready') return { error: now.message || 'ComfyUI is not ready' };
    return { said: ComfyFind.countSaid(ComfyFind.counted(await runner.info())), root: engine.root() || null };
  });

  // The user picks the folder in a dialog; Kajiba checks it is what it should be before it keeps it. A folder to ask about first
  // (Settings.askFirst) waits here, and only `settings:confirmFolder` keeps it: the page names the setting, never the path.
  let waiting = null;
  handle('settings:chooseFolder', async (win, key) => {
    if (!Settings.isFolderKey(key)) throw new Error('Kajiba has no folder setting called ' + String(key));
    waiting = null;
    const f = Settings.FOLDERS[key];
    const result = await dialog.showOpenDialog(win, {
      title: f.made ? 'Where Kajiba keeps ' + (key === 'projectsRoot' ? 'its projects' : 'Bloom\'s pictures') : 'Where ' + f.name + ' is',
      defaultPath: settings[key] || FOLDER_DEFAULTS[key],
      properties: f.made ? ['openDirectory', 'createDirectory'] : ['openDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return { folders: folders() };
    const dir = result.filePaths[0];
    const wrong = Settings.check(key, dir, folderWays);
    if (wrong) return { error: wrong, dir, folders: folders() };
    const ask = Settings.askFirst(key, dir);
    if (ask) {
      waiting = { key, dir };
      return { ask, dir, folders: folders() };
    }
    remember({ [key]: dir });
    return { folders: folders() };
  });
  handle('settings:confirmFolder', (win, key, keep) => {
    if (!Settings.isFolderKey(key)) throw new Error('Kajiba has no folder setting called ' + String(key));
    if (keep === true && waiting && waiting.key === key) remember({ [key]: waiting.dir });
    waiting = null;
    return { folders: folders() };
  });
  handle('settings:defaultFolder', (win, key) => {
    if (!Settings.isFolderKey(key)) throw new Error('Kajiba has no folder setting called ' + String(key));
    waiting = null;
    remember({ [key]: null });
    return { folders: folders() };
  });

  handle('projects:list', () => Projects.list(root()));
  handle('projects:create', (win, name) => Projects.create(root(), name));
  handle('projects:folder', (win, name, editor) => Projects.editorDir(root(), name, editor));
  handle('projects:load', (win, name, editor) => Projects.load(root(), name, editor));
  handle('projects:save', (win, name, editor, data) => { Projects.save(root(), name, editor, data); return true; });

  // The project's own files in the editor's folder (Bloom's layers, Wave's edited sound): replaced whole.
  // Gives back the file's fingerprint ({ name: rel, size, sha256 }) for the project file to hold.
  handle('projects:writeFile', (win, name, editor, rel, data) => ({ name: rel, ...Files.fingerprint(Projects.writeFile(root(), name, editor, rel, toBytes(data))) }));
  handle('projects:readFile', (win, name, editor, rel) => readFile(Projects.fileIn(root(), name, editor, rel), Projects.mostBytes(rel)));
  handle('projects:prune', (win, name, editor, folder, keep) => Projects.prune(root(), name, editor, folder, keep));

  // An export into the editor's folder: a new file, never over one (a taken name gets a number).
  handle('projects:export', (win, name, editor, fileName, data) => Files.writeNew(Projects.editorDir(root(), name, editor), fileName, toBytes(data)));

  // A new folder for an export of many files: <folder>/<base>_1, _2, ... in the
  // editor's folder (Cut's PNG frames in frames/, Wave's pieces in pieces/).
  handle('projects:exportFolder', (win, name, editor, base, folder = 'frames') => {
    if (!Files.isSafeName(folder)) throw new Error('"' + folder + '" is not a folder a project can hold');
    const home = Projects.editorDir(root(), name, editor), dir = path.join(home, folder);
    if (!Files.linkFree(home, dir)) throw new Error('The ' + folder + ' folder in ' + name + ' is a link to somewhere else');
    return path.join(dir, Files.makeNumberedFolder(dir, base));
  });

  // Copies a source file the page may read into the project's editor folder, once per content.
  handle('projects:copyIn', (win, name, editor, source, known) => {
    if (!access.canRead(source)) throw new Error('Kajiba may not read ' + source);
    return Files.copyIn(Projects.editorDir(root(), name, editor), source, known);
  });

  // ---- Wave's presets, in the settings folder ----

  const presetsDir = path.join(settingsDir, 'presets');
  // What is replaced or removed goes in the Recycle Bin. With a settings folder of its own (as the tests have), it goes
  // in a folder there instead, so that nothing is ever deleted at once.
  const trash = async (folder) => {
    if (!process.env.KAJIBA_USER_DATA) {
      await shell.trashItem(folder);
      return;
    }
    const bin = path.join(settingsDir, 'recycled');
    fs.mkdirSync(bin, { recursive: true });
    fs.renameSync(folder, path.join(bin, Date.now() + '-' + path.basename(folder)));
  };
  const saving = jobsOf('preset', (job) => job.cancel());
  handle('presets:list', (win, kind) => Presets.list(presetsDir, kind));
  handle('presets:read', (win, kind, name) => Presets.read(presetsDir, kind, name));
  handle('presets:sound', (win, kind, name, n) => Presets.sound(presetsDir, kind, name, n));
  // One is saved in steps, with a sound in each: all of them at once took three times as much memory.
  handle('presets:begin', (win, kind, name, replaces) => saving.add(win, Presets.begin(presetsDir, kind, name, replaces)));
  handle('presets:addSound', (win, id, data) => { saving.jobOf(win, id).addSound(data); return true; });
  handle('presets:finish', (win, id, data) => saving.take(win, id).finish(data, trash));
  handle('presets:cancel', (win, id) => saving.cancel(win, id));
  handle('presets:remove', (win, kind, name) => Presets.remove(presetsDir, kind, name, trash));

  // ---- FFmpeg (`tools`, above) ----

  // Temp folders of exports that were cut short in an earlier run (the app closed or crashed mid-way).
  try {
    FF.sweepTemp();
  } catch (err) {
    // the temp folder could not be read: nothing to sweep
  }
  const needTools = () => {
    if (!tools) throw new Error('FFmpeg is not there, so this cannot be done');
    return tools;
  };
  const readable = (file) => {
    if (!access.canRead(file)) throw new Error('Kajiba may not read ' + file);
    return file;
  };
  // An export also has a temp folder, which goes when it stops.
  const encoders = jobsOf('Theora export', (enc) => enc.cancel());

  handle('media:available', () => !!tools);
  handle('media:probe', (win, file) => FF.probe(needTools(), readable(file)));
  handle('media:toMp4', async (win, file) => new Uint8Array(await FF.toMp4(needTools(), readable(file))));
  handle('media:toWav', async (win, file) => new Uint8Array(await FF.toWav(needTools(), readable(file))));
  // Bytes the page made, never a file: there is nothing to read past Kajiba's access rules.
  handle('media:toOgg', async (win, wav, quality) => new Uint8Array(await FF.toOgg(needTools(), wav instanceof Uint8Array ? wav : null, quality)));
  handle('media:theoraStart', (win, options) => encoders.add(win, FF.theora(needTools(), options || {})));
  handle('media:theoraFrame', (win, id, rgba) => encoders.jobOf(win, id).frame(rgba));
  handle('media:theoraFinish', async (win, id) => new Uint8Array(await encoders.take(win, id).finish()));
  handle('media:theoraCancel', (win, id) => encoders.cancel(win, id));

  // Which of a project's files are missing or changed since they were fingerprinted.
  // A name may be one folder deep ("layers/eyes.png"), as a project's own files are.
  const checked = (entries, fileOf) => (entries || []).map((entry) => {
    let file = null;
    try {
      file = fileOf(entry.name);
    } catch (err) {
      file = null; // not a name a project can hold: missing
    }
    const missing = !file || !fs.existsSync(file);
    return { name: entry.name, ok: !missing && Files.matches(file, entry), missing };
  });
  handle('projects:check', (win, name, editor, entries) => checked(entries, (rel) => Projects.fileIn(root(), name, editor, rel)));

  // ---- the copy of unsaved work, in case of a crash (main/recovery.js) ----

  const recovery = Recovery.create({ dir: path.join(settingsDir, 'recovery'), trash });
  // A page that has gone keeps its copy no longer: one it did not drop is left, and the start page offers it.
  app.on('web-contents-created', (e, contents) => {
    const leave = () => recovery.leave(contents);
    contents.on('did-navigate', leave);
    contents.on('destroyed', leave);
    contents.on('render-process-gone', leave);
  });
  handle('recovery:write', (win, editor, rel, data) => { recovery.write(win.webContents, editor, rel, toBytes(data)); });
  // The files elsewhere that the copy needs are those this page may read: opening the copy lets a page read them again.
  handle('recovery:save', (win, editor, { label, project, data, files, paths }) => {
    recovery.save(win.webContents, editor, { label, project, root: root(), data, files, paths: (paths || []).map((file) => (access.canRead(file) ? file : null)) });
  });
  handle('recovery:drop', (win, leaving, lost) => recovery.drop(win.webContents, leaving === true, lost === true));
  handle('recovery:list', () => recovery.list());
  handle('recovery:take', (win, id) => {
    const said = recovery.take(win.webContents, id), paths = said.paths || [];
    for (const file of paths) if (file) access.grantFile(file);
    return { data: said.data, saved: said.saved, paths, project: recovery.homeOf(said, root()), was: said.project };
  });
  handle('recovery:back', (win) => { recovery.leave(win.webContents); });
  handle('recovery:discard', (win, id) => recovery.discard(id));
  handle('recovery:names', (win) => recovery.names(win.webContents));
  handle('recovery:check', (win, entries) => checked(entries, (rel) => recovery.file(win.webContents, rel)));
  handle('recovery:read', (win, rel) => new Uint8Array(fs.readFileSync(recovery.file(win.webContents, rel))));

  // The error logs: a page reads any of them (Help, Error log), and writes its editor's own, never ComfyUI's.
  handle('log:read', (win, kind) => ({ text: Log.read(logDir, String(kind)), folder: logDir }));
  handle('log:write', (win, kind, text) => {
    if (!pageWrites(kind)) throw new Error('A page writes only its editor\'s log');
    logTo(kind, String(text).slice(0, Log.MAX_ENTRY + 1));
  });

  // Cut's Create runs ComfyUI lean (main/comfy.js); the import from Forge is Bloom's.
  handle('comfy:start', (win) => {
    const lean = editorOf(win.webContents.getURL()) === 'cut';
    if (!lean) importOnce();
    return engine.start(lean);
  });
  handle('comfy:clipFiles', () => {
    ready();
    return runner.clipFiles();
  });
  handle('comfy:state', () => engine.state());
  const ready = () => {
    if (engine.state().state !== 'ready') throw new Error('ComfyUI is not ready');
  };
  // The workflows, each with its controls and the values in it; and the files that did not read.
  handle('comfy:workflows', () => {
    workflows = Workflow.readFolders(workflowDirs);
    const list = [...workflows.all.values()].map(Workflow.describe), family = library.forgeFamily();
    // Where Bloom starts before one is chosen: the first workflow of Forge's preset's family, if there is one.
    const start = (family && list.find((d) => d.family === family && !d.needsPicture)) || null;
    return { workflows: list, broken: workflows.broken, start: start && start.name };
  });
  // What ComfyUI offers for each of a workflow's lists (models, samplers, LoRAs ...).
  handle('comfy:lists', (win, name, fresh) => {
    ready();
    return runner.lists(String(name), fresh !== false);
  });
  // The LoRAs ComfyUI has, with their info, for the workflow called `name`; a LoRA's preview picture as a data URL, or null.
  handle('comfy:loras', (win, name) => {
    ready();
    return runner.loras(String(name));
  });
  handle('comfy:loraPicture', (win, name) => {
    ready();
    return runner.loraPicture(String(name));
  });
  // The gallery's models (every model file a workflow takes, with its info and those workflows); a model's preview as a data URL, or
  // null; and Find on Civitai for one LoRA or model (kind 'lora' or 'model'), which writes the .json and preview beside it.
  handle('comfy:models', () => {
    ready();
    return runner.models();
  });
  handle('comfy:modelPicture', (win, name) => {
    ready();
    return runner.modelPicture(String(name));
  });
  handle('comfy:lookup', (win, kind, name) => {
    ready();
    return runner.lookup(String(kind), String(name));
  });
  // Civitai's API key in File > Settings, Bloom (main/civitai-key.js): where the key in use comes from, and a new one ('' forgets it).
  handle('civitai:keyState', () => civitaiKey.state());
  handle('civitai:setKey', (win, text) => civitaiKey.change(text));
  // The gallery On Civitai (stage 8b): one page of a search ({ tab, query, sort, family, cursor }) as cards, with `narrowed` false
  // when Civitai has none of the family's base models and the search is not narrowed by it; a card's picture as a data URL, or
  // null; where each kind of download goes; and the downloads, whose steps go to the page that asked (civitai:download).
  let baseModels = null; // Civitai's names for its base models, asked once a run
  handle('civitai:search', async (win, request) => {
    const r = request && typeof request === 'object' ? request : {};
    const tab = ['models', 'workflows'].includes(r.tab) ? r.tab : 'loras';
    let bases = [];
    if (typeof r.family === 'string' && r.family !== 'all') {
      if (!baseModels || !baseModels.length) baseModels = await civitai.baseModels(); // an empty answer is asked again
      bases = CivitaiSearch.familyBases(r.family, baseModels);
    }
    const asked = CivitaiSearch.searchPath({ tab, query: r.query, sort: r.sort, bases: bases || [], cursor: typeof r.cursor === 'string' ? r.cursor : '' });
    return { ...CivitaiSearch.pageOf(await civitai.search(asked), tab), narrowed: bases !== null };
  });
  handle('civitai:picture', async (win, url) => {
    try {
      const got = await civitai.image(String(url));
      return 'data:image/' + (got.ext === 'jpg' ? 'jpeg' : got.ext) + ';base64,' + got.bytes.toString('base64');
    } catch {
      return null;
    }
  });
  handle('civitai:folders', async () => {
    ready();
    const out = {};
    for (const kind of ['loras', 'checkpoints', 'diffusion_models']) out[kind] = CivitaiSearch.targetFolder(await runner.folderPaths(kind), forgeNow);
    return out;
  });
  handle('civitai:download', (win, tab, id, name) => {
    ready();
    // A workflow is never downloaded to a folder (start refuses its tab): it is read in memory and saved by Load workflow.
    return downloads.start(String(tab), Number(id), String(name || ''), win.webContents);
  });
  handle('civitai:stop', (win, id) => downloads.stop(Number(id)));
  handle('civitai:downloads', () => downloads.list());
  // Bloom's styles; a new one at the end (refused with a sentence when the name is taken or it has no text).
  handle('comfy:styles', async () => {
    await importOnce();
    return library.styles();
  });
  handle('comfy:addStyle', async (win, style) => {
    await importOnce();
    return library.addStyle(style && typeof style === 'object' ? style : {});
  });
  // Edit styles: one changed (or renamed), or taken out of Bloom's styles.csv (Forge's own file is never written).
  handle('comfy:changeStyle', async (win, name, style) => {
    await importOnce();
    return library.changeStyle(String(name), style && typeof style === 'object' ? style : {});
  });
  handle('comfy:removeStyle', async (win, name) => {
    await importOnce();
    return library.removeStyle(String(name));
  });
  // Prompt Smith and Tag Autocomplete (main/smith.js, stage 7): Forge's presets, settings and tag lists come over the first time a
  // page asks. The key is encrypted by Windows for this user (safeStorage); where that cannot be done it is kept as it is, as Forge
  // keeps it. One request a page at a time; Stop, a new page or a closed one ends it.
  const smith = SmithMain.create({
    dir: path.join(settingsDir, 'bloom'), forge: forgeNow, fetch,
    get: () => settings.promptSmith, set: (record) => remember({ promptSmith: record }),
    crypt,
  });
  let smithImported = null;
  const smithReady = () => (smithImported = smithImported || smith.importForge().catch((err) => { smithImported = null; logTo('bloom', 'Prompt Smith could not copy from Forge: ' + err.message); }));
  const asking = new Map(), askers = new WeakSet(); // webContents -> AbortController; the pages heard for going away
  const stopAsking = (contents) => { const a = asking.get(contents); if (a) a.abort(); asking.delete(contents); };
  handle('smith:state', async () => { await smithReady(); return smith.state(); });
  handle('smith:change', async (win, patch) => { await smithReady(); return smith.change(patch); });
  handle('smith:models', async () => { await smithReady(); return smith.models(); });
  handle('smith:enhance', async (win, text) => {
    // Registered before anything is waited for, so that a Stop that comes during Forge's first import still stops it.
    const contents = win.webContents;
    stopAsking(contents);
    const stop = new AbortController();
    asking.set(contents, stop);
    if (!askers.has(contents)) {
      askers.add(contents);
      for (const what of ['destroyed', 'did-navigate']) contents.on(what, () => stopAsking(contents));
    }
    try {
      await smithReady();
      return await smith.enhance(String(text || ''), stop.signal);
    } finally {
      if (asking.get(contents) === stop) asking.delete(contents);
    }
  });
  handle('smith:stop', (win) => stopAsking(win.webContents));
  handle('smith:tags', async () => {
    await Promise.all([smithReady(), importOnce()]);
    return { ...smith.tagLists(), wildcards: library.wildcardNames() };
  });
  // Load workflow (docs/bloom-generate.md): a ComfyUI workflow file (its own form, the API form, or a PNG carrying one) picked in a
  // dialog, made the API form (main/convert.js) and guessed (main/guess.js). The draft stays here, one per page: the page is shown
  // its fields as text and answers with indexes into them, never with a graph. null: the dialog was cancelled.
  const drafts = new Map(), watched = new WeakSet();
  const MAX_WORKFLOW = 64 * 1024 * 1024;
  handle('comfy:loadWorkflow', async (win) => {
    ready();
    const result = await dialog.showOpenDialog(win, {
      title: 'Load workflow', properties: ['openFile'],
      filters: [{ name: 'ComfyUI workflows', extensions: ['json', 'png'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (result.canceled) return null;
    const file = result.filePaths[0], name = path.basename(file);
    if ((await fs.promises.stat(file)).size > MAX_WORKFLOW) throw new Error(name + ' is too large for a workflow');
    fromCivitai.delete(win.webContents.id);
    return toDraft(win, await fs.promises.readFile(file), name, path.basename(file, path.extname(file)), name);
  });
  // A workflow file made a draft for the page: bytes of the file called `name`, the draft named `title`, `from` kept as its source.
  // What a page holds here (its draft, a file from Civitai) goes with the page. Its id.
  function watch(win) {
    const id = win.webContents.id;
    if (!watched.has(win.webContents)) {
      watched.add(win.webContents);
      win.webContents.once('destroyed', () => { drafts.delete(id); fromCivitai.delete(id); });
    }
    return id;
  }
  // `read`: the file already read (Convert.read's promise), for a workflow of a file from Civitai that is picked again.
  async function toDraft(win, bytes, name, title, from, more = {}, read = null) {
    const got = await (read || Convert.read(bytes, name, engineSetup.port));
    const id = watch(win);
    workflows = Workflow.readFolders(workflowDirs);
    const { draft, foreign, shown } = Draft.make(got, title, await runner.info(), { before: (d) => Saved.before(workflowDirs[1], workflows, d, from) });
    drafts.set(id, { draft, from, foreign });
    return { ...shown, mine: Saved.names(workflowDirs[1], workflows), ...more };
  }
  // A workflow from Civitai (stage 8c; main/civitai-workflow.js): the version's file read in memory and checked against its SHA256,
  // and the first workflow in it shown as Load workflow shows a file. The others in the file are kept for this page, which shows one
  // at a time (`picks`, comfy:pickWorkflow). Nothing is written until Save; `title` is the card's name.
  const fromCivitai = new Map();
  handle('civitai:workflow', async (win, id, title) => {
    ready();
    const version = await civitai.version(Number(id));
    const file = CivitaiSearch.modelFile(version, 'workflows');
    if (!file) throw new Error('The version has no workflow file');
    const sha256 = CivitaiSearch.sha256Of(file);
    if (!sha256) throw new Error('Civitai gives no SHA256 for ' + file.name + ', so Kajiba could not check the file: it is not read');
    const url = file.downloadUrl || version.downloadUrl;
    if (typeof url !== 'string' || !url) throw new Error('Civitai gives no download for it');
    const flows = CivitaiWorkflow.flowsIn(await civitai.bytes(url, { sha256, most: CivitaiWorkflow.MAX_FILE }), String(file.name));
    const page = 'https://civitai.com/models/' + (Number(version.modelId) || 0) + '?modelVersionId=' + Number(id);
    fromCivitai.set(watch(win), { flows, page, title: String(title || '').slice(0, 80) });
    // The first that reads: one that needs a node pack ComfyUI has not got is said when it is picked (Convert.read). A few are tried,
    // since each is a page of ComfyUI's; then the first one's reason is said.
    let failed = null;
    const tried = Math.min(flows.length, TRY_FLOWS);
    for (let i = 0; i < tried; i++) {
      try {
        return await pickWorkflow(win, i);
      } catch (err) {
        failed = failed || err;
      }
    }
    fromCivitai.delete(win.webContents.id); // none read: the file is not held (code review 2026-12-11-flows, 3)
    // Which one, and how many more were tried or left (UX review 2026-12-11-9, L5).
    if (flows.length < 2) throw failed;
    throw new Error(flows[0].name + ': ' + failed.message + '. ' + (tried - 1) + ' more of the file\'s ' + flows.length
      + ' workflows could not be read' + (flows.length > tried ? ', and the rest were not tried' : ''));
  });
  const TRY_FLOWS = 5;
  handle('comfy:pickWorkflow', (win, index) => pickWorkflow(win, Number(index)));
  function pickWorkflow(win, index) {
    const held = fromCivitai.get(win.webContents.id);
    if (!held) throw new Error('No workflow from Civitai is being loaded');
    const flow = held.flows[index];
    if (!flow) throw new Error('The file has no workflow ' + (index + 1));
    const one = held.flows.length === 1;
    // Read once per workflow, also when it does not read: a file in ComfyUI's own form is a page of ComfyUI's each time (optimizer
    // 2026-12-11-flows, 1). Only the reading is kept; the draft asks ComfyUI what it has each time.
    flow.read = flow.read || Convert.read(flow.bytes, flow.name + '.json', engineSetup.port);
    flow.read.catch(() => {}); // said when it is picked
    return toDraft(win, flow.bytes, flow.name + '.json', one && held.title ? held.title : flow.name, held.page + (one ? '' : ' (' + flow.name + ')'),
      { picks: held.flows.map((f) => f.name), pick: index, cut: Boolean(held.flows.cut) }, flow.read);
  }
  // PNG Info: the texts of a picture the page may read (opened or dropped): Forge's infotext and Bloom's own job. A picture that
  // is not a PNG has none here (Forge's JPEG and WebP keep theirs in EXIF, which Bloom does not read).
  handle('comfy:pngInfo', (win, file) => {
    const bytes = Buffer.from(readFile(String(file)));
    const t = Png.isPng(bytes) ? Png.texts(bytes, ['parameters', 'kajiba']) : {};
    return { png: Png.isPng(bytes), parameters: t.parameters || '', kajiba: t.kajiba || '' };
  });
  // Saves the draft with the page's choices in workflows/ of the settings folder (main/saved-workflows.js), under a name no workflow
  // has, or in the place of the user's own when the page says `replace`. Returns the name.
  handle('comfy:saveWorkflow', async (win, choices) => {
    const held = drafts.get(win.webContents.id);
    if (!held) throw new Error('No workflow is being loaded');
    const c = choices && typeof choices === 'object' ? choices : {};
    // Nodes that run code of their own are saved only when the page asked and was told to run them (security 1).
    if (held.foreign.length && c.trust !== true) throw new Error('Tick Run these nodes to save a workflow with them');
    const file = Guess.finish(held.draft, { ...c, from: held.from, when: new Date().toISOString().slice(0, 10) });
    Workflow.read(JSON.stringify(file), file.name);
    workflows = Workflow.readFolders(workflowDirs);
    await Saved.save(workflowDirs[1], file, workflows, { replace: c.replace === true, trash });
    drafts.delete(win.webContents.id);
    fromCivitai.delete(win.webContents.id);
    return file.name;
  });
  // A job: { workflow, values, loras, styles, count }. Its id now, the rest as comfy:job events to this page.
  handle('comfy:run', (win, request) => {
    ready();
    const cut = editorOf(win.webContents.getURL()) === 'cut';
    return runner.run(request && typeof request === 'object' ? request : {}, win.webContents, () => (cut ? clipsFor(win) : picturesFor(win)));
  });
  // Where a page's pictures go (docs/first-run.md; John, 2026-12-11: "Per projekt när ett projekt är öppet"): the open project's
  // image\output, else the Pictures folder. The project is the page's own, read from its address, where KajibaProject keeps it
  // (shared/project-ui.js), so it is the one the page shows. A project that is gone is said, not made again.
  // A clip from Cut's Create goes the same way: the project's video\output, else video\ in the Pictures folder.
  const picturesFor = (win) => madeIn(win, 'bloom', folderOf('outputRoot'));
  const clipsFor = (win) => madeIn(win, 'cut', path.join(folderOf('outputRoot'), 'video'));
  function madeIn(win, editor, without) {
    let project = null;
    try {
      project = Session.projectFrom(new URL(win.webContents.getURL()).search);
    } catch {
      project = null;
    }
    if (!project) return without;
    if (!fs.existsSync(Projects.projectDir(root(), project))) throw new Error('The project ' + project + ' is not in ' + root() + ' any more: open another, or close it (File > Close project)');
    return path.join(Projects.editorDir(root(), project, editor), Output.FOLDER);
  }
  // Bloom's File > Save picture: the picture in Edit, where Create's go (John, 2026-12-14). Returns the file.
  handle('files:savePicture', (win, data) => Output.saveEdited(picturesFor(win), toBytes(data)));
  // A picture Create held for the Detailer, saved as the page made it (main/runner.js keep): only this page's, once.
  handle('comfy:keep', (win, held, picture, passes) => runner.keep(held, picture === null ? null : String(picture), Array.isArray(passes) ? passes : [], win.webContents));
  // Saved in: File Explorer opens the folder with the picture chosen, only for a picture Bloom saved (John, 2026-12-09).
  handle('comfy:reveal', (win, file) => {
    if (!runner.saved(file)) throw new Error('Bloom shows only the pictures it saved');
    shell.showItemInFolder(file);
  });
  // Send to Cut: the next page may read the picture, only one Bloom saved.
  handle('comfy:toCut', (win, file) => {
    if (!runner.saved(file)) throw new Error('Bloom sends only the pictures it saved');
    access.grantFile(file);
  });
  // Settings, Bloom, Node packs: Kajiba's own folder of them (main/own-nodes.js), opened in File Explorer. No path comes from a page.
  handle('comfy:openNodes', async () => {
    const why = await shell.openPath(OwnNodes.folder(settingsDir));
    if (why) throw new Error('The node folder could not be opened: ' + why);
  });
  // A page stops its own jobs and no other's.
  handle('comfy:cancel', (win, id) => runner.cancel(Number(id), win.webContents));
  return { engine, runner, recovery };
}

module.exports = { register };

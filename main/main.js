// Kajiba's main process: one window with the start page, from which Cut, Bloom
// or Wave takes over the window. The pages run as they do in a browser
// (sandboxed, no Node), served from kajiba://app/.
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, screen, session, shell } = require('electron');
const { START, fileFor, isAppAddress, helpOf, helpAddress, isViewer } = require('./paths.js');
const { ROOM, zoomFor, helpBounds } = require('./fit.js');
const Ipc = require('./ipc.js');

const ROOT = path.join(__dirname, '..');
const BACKGROUND = '#131313'; // the start page's --bg (shared/theme.css), so no white flash while a page loads
// The window's icon, in its title bar and on the taskbar: Kajiba's logo (made by tools/icon.js).
const ICON = path.join(ROOT, 'shared', 'icon.ico');

// The tests give the app a settings folder of its own, so they never touch John's.
if (process.env.KAJIBA_USER_DATA) app.setPath('userData', process.env.KAJIBA_USER_DATA);

// Test apps run out of sight: their windows are put beyond the screen's edge
// and shown without taking the focus, so several test runs at once neither
// cover John's screen nor take the keys from each other (2026-11-22). Chromium
// would stop drawing a window it thinks is hidden, so that is switched off.
const QUIET = process.env.KAJIBA_QUIET === '1';
if (QUIET) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
}
const OUT_OF_SIGHT = { x: -20000, y: -20000 };

protocol.registerSchemesAsPrivileged([
  { scheme: 'kajiba', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// No menu bar: the editors have their menus in the page. This also takes away
// Electron's own Ctrl+R (reload), which would empty an editor without asking,
// and leaves nothing for a lone Alt to put the focus in.
Menu.setApplicationMenu(null);

const webPreferences = { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') };

// What a page may load and run: only the app's own files, plus blob: and data:
// for the pictures, sounds and clips it makes itself. No inline script, no eval,
// nothing from the net. The pages have none of those, so this only stops what
// should never happen (security review 2026-11-22).
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "worker-src 'self'", "font-src 'self'",
  "img-src 'self' blob: data:", "media-src 'self' blob: data:", "connect-src 'self' blob: data:",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

// The only things a page may ask the browser for: the clipboard (Copy and Paste in Cut and Bloom).
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write']);
const permitted = (permission, url) => ALLOWED_PERMISSIONS.has(permission) && isAppAddress(url);

// The open help windows, one per editor, by helpOf(url): F1 again shows the
// one already open instead of opening another (UX review 2026-11-22).
const helpWindows = new Map();

// A help page is shown from an origin of its own (paths.js), so that it is drawn at its own zoom, 1, and may scroll, and not at
// the main window's (UX review 2026-12-06-5, M3), and with no bridge to the main process, which it does not need. Its window fits
// the screen of the window it was opened from (fit.js, L4).
const HELP_PREFERENCES = { contextIsolation: true, nodeIntegration: false, sandbox: true };

function openHelp(help, opener) {
  const open = helpWindows.get(help);
  if (open && !open.isDestroyed()) {
    if (open.isMinimized()) open.restore();
    if (!QUIET) open.focus(); // a test app never takes the focus
    return;
  }
  const from = BrowserWindow.fromWebContents(opener);
  const { workArea } = from ? screen.getDisplayMatching(from.getBounds()) : screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    ...helpBounds(workArea), backgroundColor: BACKGROUND, icon: ICON, autoHideMenuBar: true, webPreferences: HELP_PREFERENCES,
    ...(QUIET ? { ...OUT_OF_SIGHT, show: false, focusable: false } : {}),
  });
  helpWindows.set(help, win);
  win.on('closed', () => { if (helpWindows.get(help) === win) helpWindows.delete(help); });
  win.loadURL(helpAddress(help));
}

// Bloom's picture viewer (paths.js VIEWER): a window as large as the screen of the window it was opened from, maximized, dark while
// it loads. It reads the pictures from the page that opened it (window.opener), so it is that page's: it closes when the page
// goes (another page, the window closed). A test app's is out of sight and never takes the focus.
function viewerOptions(opener) {
  const from = BrowserWindow.fromWebContents(opener);
  const { workArea } = from ? screen.getDisplayMatching(from.getBounds()) : screen.getPrimaryDisplay();
  return {
    ...workArea, backgroundColor: '#000000', icon: ICON, autoHideMenuBar: true, title: 'Bloom',
    // No bridge to the main process: it needs none (security review 2026-12-11-view, 2).
    webPreferences: { ...HELP_PREFERENCES, backgroundThrottling: !QUIET },
    ...(QUIET ? { ...OUT_OF_SIGHT, show: false, focusable: false, skipTaskbar: true } : { show: false }),
  };
}

function keepViewer(child, opener) {
  if (QUIET) child.once('ready-to-show', () => child.showInactive());
  else child.once('ready-to-show', () => { child.maximize(); child.show(); });
  // When the page has gone, not when it starts to go: Bloom's leave box may keep it (code review 2026-12-11-view, 3).
  const close = () => { if (!child.isDestroyed()) child.close(); };
  opener.on('did-navigate', close);
  opener.once('destroyed', close);
  child.once('closed', () => {
    if (!opener.isDestroyed()) opener.off('did-navigate', close);
    opener.off('destroyed', close);
  });
}

function guard(contents) {
  // A test app is never heard on John's computer either, whatever a test plays.
  if (QUIET) contents.setAudioMuted(true);
  // A page never moves or sizes its own window (window.moveTo, resizeTo). A test app's would come onto John's screen: Windows put
  // one asked to move a little, off the screen still, at 0, 0 (2026-12-06). And the size sets the page's zoom (fit.js).
  contents.on('content-bounds-updated', (ev) => ev.preventDefault());
  // A link out of the app opens in the default browser; inside, only the app's
  // own pages. A help window stays help: going on from it to an editor would
  // make a second, empty editor in front of the one with the work. A link in it
  // to another editor's help opens that one's window.
  // Only Kajiba's own windows (the default session) send a link to the browser: the hidden window that shows ComfyUI's page
  // (convert.js, a session of its own) goes nowhere, so its page cannot open an address in John's browser (codecheck 2026-12-09,
  // security 5).
  const outside = (url) => contents.session === session.defaultSession && /^https?:\/\//.test(url);
  contents.on('will-navigate', (ev, url) => {
    const help = helpOf(contents.getURL()), to = helpOf(url);
    if (help ? to === help && !isAppAddress(url) : isAppAddress(url)) return;
    ev.preventDefault();
    if (to) openHelp(to, contents);
    else if (outside(url)) shell.openExternal(url);
  });
  // The help pages open in a window of their own, like the new tab they had in the browser, and Bloom's picture viewer from an app
  // page; nothing else does.
  contents.setWindowOpenHandler(({ url }) => {
    if (isViewer(url) && isAppAddress(contents.getURL())) return { action: 'allow', overrideBrowserWindowOptions: viewerOptions(contents) };
    const help = helpOf(url);
    if (help) openHelp(help, contents);
    else if (outside(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child) => keepViewer(child, contents));
  // A page asks with its own box before a link or the window's close takes its unsaved work away
  // (shared/leave.js). A new page has not asked yet.
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) asksOnClose.delete(contents.id);
  });
  // Any other way out of a page that still has work to lose (a test's page.goto) meets this box,
  // quiet (no icon, no sound) and worded as programs word it; Electron would otherwise stay on the
  // page without a word. Quitting the app leaves without asking: the window was asked already.
  contents.on('will-prevent-unload', (ev) => {
    if (quitting) {
      ev.preventDefault();
      return;
    }
    const win = BrowserWindow.fromWebContents(contents);
    const choice = dialog.showMessageBoxSync(win, {
      type: 'none',
      noLink: true,
      buttons: ['Leave', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Kajiba',
      message: 'Leave without saving?',
      detail: 'Your changes will be lost.',
    });
    if (choice !== 0) return;
    if (recovery) recovery.drop(contents, true, true).catch(() => {}); // the copy kept in case of a crash: the changes are let go
    ev.preventDefault();
  });
  // A page that stopped (out of memory, most likely) says so and goes back to
  // the start page, instead of leaving a blank window.
  contents.on('render-process-gone', (ev, details) => {
    if (details.reason === 'clean-exit') return;
    const win = BrowserWindow.fromWebContents(contents);
    if (!win || win.isDestroyed()) return;
    dialog.showMessageBox(win, {
      type: 'error',
      title: 'Kajiba',
      message: 'The page stopped working',
      detail: (details.reason === 'oom' ? 'It ran out of memory. ' : 'Reason: ' + details.reason + '. ')
        + 'Kajiba goes back to the start page, which offers the last copy of the work that was not saved, if there is one.',
    }).finally(() => { if (!win.isDestroyed()) win.loadURL(START); });
  });
  // While developing: F12 opens the developer tools (there is no menu to find them in).
  if (!app.isPackaged) {
    contents.on('before-input-event', (ev, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') contents.toggleDevTools();
    });
  }
}

app.on('web-contents-created', (ev, contents) => guard(contents));

// Closing a window whose page asks first (shared/leave.js, kajiba.window): the close goes to the
// page, which shows Kajiba's box and closes the window itself when the answer lets it.
let recovery = null; // the copies of unsaved work (main/recovery.js)
const asksOnClose = new Set(); // webContents ids
const mayClose = new Set();    // window ids the page has let go
let quitting = false;
app.on('before-quit', () => { quitting = true; });
ipcMain.on('window:asks-on-close', (ev) => asksOnClose.add(ev.sender.id));
ipcMain.on('window:close', (ev) => {
  const win = BrowserWindow.fromWebContents(ev.sender);
  if (!win) return;
  mayClose.add(win.id);
  win.close();
});
function askOnClose(win) {
  win.on('close', (ev) => {
    if (quitting || mayClose.has(win.id) || !asksOnClose.has(win.webContents.id)) return;
    ev.preventDefault();
    win.webContents.send('window:close-request');
  });
}

// A window smaller than John's draws its pages smaller (fit.js), whenever its size changes and when a page has loaded.
// Chromium keeps one zoom for each origin, so the help windows have one of their own (openHelp).
function fitPages(win) {
  const fit = () => {
    if (win.isDestroyed()) return;
    const { width, height } = win.getContentBounds(), zoom = zoomFor(width, height);
    if (zoom !== null && Math.abs(win.webContents.getZoomFactor() - zoom) > 1e-6) win.webContents.setZoomFactor(zoom);
  };
  win.on('resize', fit);
  win.webContents.on('did-finish-load', fit);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    backgroundColor: BACKGROUND,
    title: 'Kajiba',
    icon: ICON,
    webPreferences: { ...webPreferences, backgroundThrottling: !QUIET },
    ...(QUIET ? { ...OUT_OF_SIGHT, focusable: false, skipTaskbar: true } : {}),
  });
  if (QUIET) {
    // A test app's page is as large as the one in John's maximized window, so that nothing is drawn smaller. Out of sight,
    // useContentSize and setContentSize miss by the window's edges (1694 x 875 and 1722 x 928 for 1707 x 889, measured
    // 2026-12-06), so the edges are measured and the whole window is sized.
    const inside = win.getContentBounds(), outside = win.getBounds();
    win.setSize(ROOM.width + outside.width - inside.width, ROOM.height + outside.height - inside.height);
    win.once('ready-to-show', () => win.showInactive());
  } else {
    win.maximize();
    win.once('ready-to-show', () => win.show());
  }
  askOnClose(win);
  fitPages(win);
  win.loadURL(START);
  return win;
}

app.whenReady().then(() => {
  protocol.handle('kajiba', async (request) => {
    const file = fileFor(ROOT, request.url);
    if (!file) return new Response('Not found', { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(response.body, { status: response.status, headers });
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer, details) => answer(permitted(permission, details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin) => permitted(permission, origin + '/'));
  const registered = Ipc.register();
  const { engine, runner } = registered;
  recovery = registered.recovery;
  // The ComfyUI Kajiba started goes with it, every process under it too (main/engine.js).
  app.on('will-quit', () => { runner.close(); engine.stop(); });
  createWindow();
});

app.on('window-all-closed', () => app.quit());

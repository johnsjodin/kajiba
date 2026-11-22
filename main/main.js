// Kajiba's main process: one window with the start page, from which Cut, Bloom
// or Wave takes over the window. The pages run as they do in a browser
// (sandboxed, no Node), served from kajiba://app/.
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, Menu, dialog, net, protocol, session, shell } = require('electron');
const { START, fileFor, isAppAddress } = require('./paths.js');
const Ipc = require('./ipc.js');

const ROOT = path.join(__dirname, '..');
const BACKGROUND = '#15171c'; // the pages' --bg, so no white flash while a page loads

// The tests give the app a settings folder of its own, so they never touch John's.
if (process.env.KAJIBA_USER_DATA) app.setPath('userData', process.env.KAJIBA_USER_DATA);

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

function guard(contents) {
  // A link out of the app opens in the default browser; inside, only the app's own pages.
  contents.on('will-navigate', (ev, url) => {
    if (isAppAddress(url)) return;
    ev.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  // The help pages open in a window of their own, like the new tab they had in the browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (isAppAddress(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 900, backgroundColor: BACKGROUND, autoHideMenuBar: true, webPreferences } };
    }
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // A page that warns before it is left (unsaved work) gets a real question:
  // Electron would otherwise just stay on the page without a word.
  contents.on('will-prevent-unload', (ev) => {
    const win = BrowserWindow.fromWebContents(contents);
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Leave', 'Stay'],
      defaultId: 1,
      cancelId: 1,
      title: 'Kajiba',
      message: 'Leave without saving?',
      detail: 'What was done since the last save is lost.',
    });
    if (choice === 0) ev.preventDefault();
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
        + 'What was not saved is lost. Kajiba goes back to the start page.',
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

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    backgroundColor: BACKGROUND,
    title: 'Kajiba',
    webPreferences,
  });
  win.maximize();
  win.once('ready-to-show', () => win.show());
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
  Ipc.register();
  createWindow();
});

app.on('window-all-closed', () => app.quit());

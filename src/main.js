/* main.js — Electron main process.
 * Starts the loopback server, opens a native window, and lets the user pick
 * a runtime data directory (the shell itself ships no inspection data).
 */
'use strict';

const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { resolvePaths, readDataRoot, writeDataRoot, clearDataRoot,
        writeExternalPhotoRoot, clearExternalPhotoRoot, writeAutoPhotoRoot } = require('./config');
const { LocalServer } = require('./server');

let win = null;
let server = null;
let baseURL = '';

const PAGE = {
  verdicts: '/photo_verdicts.html',
  dashboard: '/index.html',
  twin: '/twin_3d.html',
  report: '/auto_review_report/report.html',
};
// The full report (photo ledger) is the default landing page.
const DEFAULT_PAGE = PAGE.verdicts;

function loadState(paths) {
  try { return JSON.parse(fs.readFileSync(paths.windowStateFile, 'utf-8')); }
  catch (_) { return { width: 1440, height: 920 }; }
}
function saveState(paths) {
  if (!win) return;
  try { fs.writeFileSync(paths.windowStateFile, JSON.stringify(win.getBounds())); }
  catch (_) { /* read-only userData (unlikely) */ }
}

/** Validate that a chosen directory looks like an exported runtime data set. */
function isDataDir(dir) {
  if (!dir) return false;
  try {
    return fs.existsSync(path.join(dir, 'index.html')) &&
           fs.existsSync(path.join(dir, 'defects_3d.json')) &&
           fs.existsSync(path.join(dir, 'photo_verdicts.html'));
  } catch (_) { return false; }
}

async function chooseDataDir(paths) {
  const r = await dialog.showOpenDialog(win, {
    title: 'Select runtime data directory',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return false;
  const dir = r.filePaths[0];
  if (!isDataDir(dir)) {
    dialog.showMessageBox(win, { type: 'warning', message: 'Invalid data directory',
      detail: 'The folder must contain index.html, defects_3d.json and photo_verdicts.html.', buttons: ['OK'] });
    return false;
  }
  const root = writeDataRoot(paths, dir);
  if (server) server.setDataRoot(root);
  if (win) win.loadURL(baseURL + DEFAULT_PAGE);
  return true;
}

/** Let the user pick the optional full-resolution photo directory. The
 *  report's photo links use paths relative to a sub-folder of this directory;
 *  the server also tries one level down, so either the exact base or its
 *  parent works. */
async function choosePhotoDir(paths) {
  const r = await dialog.showOpenDialog(win, {
    title: 'Select original photo directory (optional)',
    properties: ['openDirectory'],
    message: 'Folder containing the full-resolution photos referenced by the report. '
           + 'Needs to be reachable at runtime; not copied into the data directory.',
  });
  if (r.canceled || !r.filePaths[0]) return false;
  const dir = r.filePaths[0];
  const root = writeExternalPhotoRoot(paths, dir);
  writeAutoPhotoRoot(paths, true);   // explicit choice re-enables future detection
  if (server) server.setExternalRoot(root);
  dialog.showMessageBox(win, {
    type: 'info', message: 'Original photo directory set',
    detail: dir + '\n\nReopen a photo (or reload) to use full-resolution images.',
    buttons: ['OK'],
  });
  return true;
}

function buildMenu(paths) {
  const go = (p) => () => { if (win) win.loadURL(baseURL + p); };
  const template = [
    {
      label: 'View',
      submenu: [
        { label: 'Full Report (default)', click: go(PAGE.verdicts) },
        { label: '2D Dashboard', click: go(PAGE.dashboard) },
        { label: '3D Viewer', click: go(PAGE.twin) },
        { label: 'Engineering Report', click: go(PAGE.report) },
      ],
    },
    {
      label: 'Data',
      submenu: [
        { label: 'Select runtime data directory…', click: () => chooseDataDir(paths) },
        { label: 'Clear data directory', click: () => {
            clearDataRoot(paths);
            if (server) server.setDataRoot(null);
            if (win) win.loadURL(baseURL + '/');
          } },
        { type: 'separator' },
        { label: 'Select original photo directory…', click: () => choosePhotoDir(paths) },
        { label: 'Clear original photo directory', click: () => {
            clearExternalPhotoRoot(paths);
            writeAutoPhotoRoot(paths, false);   // do not re-detect until re-selected
            if (server) server.setExternalRoot(null);
          } },
        { type: 'separator' },
        { label: 'Open user data folder', click: () => shell.openPath(paths.userData) },
        { type: 'separator' },
        { label: 'Reload', role: 'reload' },
      ],
    },
    { label: 'Window', role: 'window', submenu: [
      { label: 'Minimize', role: 'minimize' }, { label: 'Close', role: 'close' },
    ] },
  ];
  if (process.platform === 'darwin') {
    template.unshift({ label: app.getName(), submenu: [
      { role: 'about' }, { type: 'separator' }, { role: 'quit' },
    ] });
  }
  return Menu.buildFromTemplate(template);
}

async function main() {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) { app.quit(); return; }
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  const paths = resolvePaths();
  server = new LocalServer(paths);
  await server.init();
  const port = await server.start(0);          // loopback only, random free port
  baseURL = `http://127.0.0.1:${port}`;

  await app.whenReady();
  const st = loadState(paths);
  win = new BrowserWindow({
    width: Math.max(1024, st.width || 1440),
    height: Math.max(680, st.height || 920),
    minWidth: 1024, minHeight: 680,
    title: 'Inspection Viewer',
    backgroundColor: '#f4f7fb',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.once('ready-to-show', () => {
    win.show();
    // First launch: no data directory configured -> prompt immediately.
    if (!readDataRoot(paths)) chooseDataDir(paths);
  });
  win.on('close', () => saveState(paths));
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    // Keep every report page / asset in this window. Links asking for a new
    // window (target="_blank" or window.open) are redirected here instead of
    // creating another BrowserWindow. Navigate on the next tick so we never
    // change the current page from inside the new-window callback itself.
    if (target.startsWith(baseURL)) {
      setImmediate(() => { if (win) win.loadURL(target); });
      return { action: 'deny' };
    }
    // Genuinely external links still go to the system browser.
    shell.openExternal(target);
    return { action: 'deny' };
  });

  ipcMain.handle('shell:info', () => ({ baseURL, packaged: paths.packaged,
    dataRoot: readDataRoot(paths), userData: paths.userData, platform: process.platform }));
  ipcMain.handle('shell:choose-data-dir', () => chooseDataDir(paths));
  ipcMain.handle('shell:choose-photo-dir', () => choosePhotoDir(paths));
  ipcMain.handle('shell:open-data-dir', () => shell.openPath(paths.userData));

  Menu.setApplicationMenu(buildMenu(paths));
  await win.loadURL(baseURL + (readDataRoot(paths) ? DEFAULT_PAGE : '/'));

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) main(); });
  app.on('before-quit', async () => { await server.stop(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

main().catch(e => {
  console.error('[shell] fatal:', e);
  app.quit();
});

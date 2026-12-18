'use strict';
const { app, BrowserWindow, ipcMain, Menu, screen, shell } = require('electron');
const path = require('path');

const userDataPath = app.getPath('userData');
const settingsPath = path.join(userDataPath, 'settings.json');
const queuePath = path.join(userDataPath, 'queue.json');
const cookiePath = path.join(userDataPath, 'cookies.txt');
const archivePath = path.join(userDataPath, 'archive.txt');
const logPath = path.join(userDataPath, 'app.log');

const logger = require('./utils/logger');
logger.init(logPath);
const { writeLog } = logger;

const dataIpc = require('./ipc/data');
const toolsIpc = require('./ipc/tools');
const downloadIpc = require('./ipc/download');
const trackListIpc = require('./ipc/tracklist');
const { setupTray } = require('./tray');

Menu.setApplicationMenu(null);

const { readJSON, writeJSON } = require('./utils/storage');

function getTitlebarOverlay(theme) {
  const isLight = theme === 'light';
  const isMidnight = theme === 'midnight';
  const isOcean = theme === 'ocean';
  return {
    color: isLight ? '#ffffff' : isMidnight ? '#0a0a0a' : isOcean ? '#0f2040' : '#121212',
    symbolColor: isLight ? '#737373' : '#a8a8a8',
    height: 32,
  };
}

let mainWindow;

// Brings the window back, also out of the tray; replaced once the tray is set up.
let showWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
};

// Keep electron.exe development runs separate from the installed app's taskbar identity.
const APP_ID = app.isPackaged ? 'com.jasd.downloader' : 'com.jasd.downloader.dev';
const WINDOW_ICON = path.join(
  __dirname,
  '../../assets',
  process.platform === 'win32' ? 'icon.ico' : 'icon.png'
);

function createWindow() {
  const saved = readJSON(settingsPath, {});

  let winX = saved.windowX;
  let winY = saved.windowY;
  if (winX != null && winY != null) {
    const display = screen.getDisplayNearestPoint({ x: winX, y: winY });
    const { x, y, width, height } = display.workArea;
    const onScreen = winX >= x - 8 && winX < x + width && winY >= y - 8 && winY < y + height;
    if (!onScreen) {
      winX = undefined;
      winY = undefined;
    }
  }

  mainWindow = new BrowserWindow({
    width: saved.windowWidth || 980,
    height: saved.windowHeight || 700,
    x: winX,
    y: winY,
    minWidth: 740,
    minHeight: 540,
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: getTitlebarOverlay(saved.theme),
    backgroundColor: saved.theme === 'light' ? '#fafafa' : '#0a0a0a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    icon: WINDOW_ICON,
    show: true,
  });

  // Pin the packaged executable, not electron.exe or an icon inside app.asar.
  if (process.platform === 'win32') {
    mainWindow.setAppDetails(
      app.isPackaged
        ? {
            appId: APP_ID,
            appIconPath: process.execPath,
            appIconIndex: 0,
            relaunchCommand: `"${process.execPath}"`,
            relaunchDisplayName: 'JASD',
          }
        : { appId: APP_ID, appIconPath: WINDOW_ICON, appIconIndex: 0 }
    );
  }

  mainWindow.loadFile(path.join(__dirname, '../index.html'));

  mainWindow.on('maximize', () => mainWindow.webContents.send('window-state', 'max'));
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('window-state', 'win'));

  mainWindow.on('close', () => {
    const b = mainWindow.getBounds();
    const cur = readJSON(settingsPath, {});
    writeJSON(settingsPath, {
      ...cur,
      windowWidth: b.width,
      windowHeight: b.height,
      windowX: b.x,
      windowY: b.y,
    });
  });

  writeLog('JASD started');
  return mainWindow;
}

// Windows only shows notifications for an app id that matches its shortcut.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// One JASD at a time: a second one would write the same queue and settings files. Starting it
// again brings the open window to the front instead.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', () => showWindow());

// The window only ever shows the app itself; links open in the browser.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (ev, url) => {
    if (!url.startsWith('file://')) ev.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
});

app.whenReady().then(() => {
  if (!gotLock) return;
  const win = createWindow();

  win.webContents.on('context-menu', (_e, params) => {
    if (!params.isEditable) return;
    const menu = Menu.buildFromTemplate([
      { role: 'cut', enabled: params.editFlags.canCut },
      { role: 'copy', enabled: params.editFlags.canCopy },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: params.editFlags.canSelectAll },
    ]);
    menu.popup({ window: win });
  });

  dataIpc.register(settingsPath, queuePath);
  toolsIpc.register(cookiePath, logPath, settingsPath);
  trackListIpc.register(settingsPath);
  downloadIpc.register(win, cookiePath, archivePath, settingsPath);
  showWindow = setupTray(win, { icon: WINDOW_ICON, settingsPath }).show;

  ipcMain.handle('get-app-version', () => app.getVersion());
  ipcMain.handle('is-maximized', () => mainWindow?.isMaximized() ?? false);

  ipcMain.on('window-minimize', () => mainWindow?.minimize());
  ipcMain.on('window-maximize', () => {
    mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  });
  ipcMain.on('window-close', () => mainWindow?.close());
  ipcMain.on('window-focus', () => showWindow());
  ipcMain.on('open-external', (_e, url) => {
    const allowed = /^https:\/\/github\.com\//;
    if (allowed.test(url)) shell.openExternal(url);
  });

  ipcMain.on('update-titlebar-overlay', (_e, theme) => {
    if (!mainWindow) return;
    mainWindow.setTitleBarOverlay(getTitlebarOverlay(theme));
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => downloadIpc.shutdown());

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

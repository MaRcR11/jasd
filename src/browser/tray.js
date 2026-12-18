'use strict';
const { Tray, Menu, ipcMain, app } = require('electron');
const { readJSON } = require('./utils/storage');

// Minimize to tray: the minimized window leaves the taskbar and a tray icon brings it back.
// The renderer sends the setting and the menu labels in the chosen language.
function setupTray(win, { icon, settingsPath }) {
  let tray = null;
  let enabled = readJSON(settingsPath, {}).minimizeToTray === true;
  let labels = { show: 'Show JASD', quit: 'Quit' };

  const menu = () =>
    Menu.buildFromTemplate([
      { label: labels.show, click: show },
      { type: 'separator' },
      { label: labels.quit, click: () => app.quit() },
    ]);

  function remove() {
    if (tray) tray.destroy();
    tray = null;
  }

  function show() {
    remove();
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  win.on('minimize', () => {
    if (!enabled) return;
    if (!tray) {
      tray = new Tray(icon);
      tray.setToolTip('JASD');
      tray.setContextMenu(menu());
      tray.on('click', show);
    }
    win.hide();
  });
  win.on('closed', remove);

  ipcMain.on('tray-options', (_e, o = {}) => {
    if (typeof o.enabled === 'boolean') enabled = o.enabled;
    if (o.labels) labels = { ...labels, ...o.labels };
    if (!tray) return;
    if (enabled) tray.setContextMenu(menu());
    else show();
  });

  return { show };
}

module.exports = { setupTray };

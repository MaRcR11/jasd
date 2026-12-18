'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openExternal: (url) => ipcRenderer.send('open-external', url),

  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  focusWindow: () => ipcRenderer.send('window-focus'),
  setTrayOptions: (o) => ipcRenderer.send('tray-options', o),
  keepAwakeChanged: () => ipcRenderer.send('keep-awake-changed'),

  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkTools: () => ipcRenderer.invoke('check-tools'),
  checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
  fetchInfo: (url, net) => ipcRenderer.invoke('fetch-info', url, net),
  startDownload: (opts) => ipcRenderer.invoke('start-download', opts),
  cancelDownload: (id, outputDir) => ipcRenderer.send('cancel-download', id, outputDir),
  cleanupTemp: (data) => ipcRenderer.invoke('cleanup-temp', data),
  updateYtdlp: () => ipcRenderer.invoke('update-ytdlp'),
  pauseDownload: (id) => ipcRenderer.send('pause-download', id),
  openFolder: (p) => ipcRenderer.send('open-folder', p),
  openFile: (filePath, hash) => ipcRenderer.invoke('open-file', { filePath, hash }),

  loadSettings: () => ipcRenderer.invoke('load-settings'),
  saveSettings: (d) => ipcRenderer.invoke('save-settings', d),
  setCacheBinPath: (enabled) => ipcRenderer.invoke('set-cache-bin-path', enabled),
  getDownloadsDir: () => ipcRenderer.invoke('get-downloads-dir'),
  loadQueue: () => ipcRenderer.invoke('load-queue'),
  saveQueue: (d) => ipcRenderer.invoke('save-queue', d),

  pickCookieFile: () => ipcRenderer.invoke('pick-cookie-file'),
  deleteCookies: () => ipcRenderer.invoke('delete-cookies'),

  checkOutputExists: (p) => ipcRenderer.invoke('check-output-exists', p),
  existingOutputs: (p) => ipcRenderer.invoke('existing-outputs', p),

  trackListLoad: () => ipcRenderer.invoke('tracklist-load'),
  trackListOpen: () => ipcRenderer.invoke('tracklist-open'),
  trackListCreate: (content) => ipcRenderer.invoke('tracklist-create', content || null),
  trackListSave: (text, mtime) => ipcRenderer.invoke('tracklist-save', { text, mtime }),
  trackListReload: () => ipcRenderer.invoke('tracklist-reload'),
  trackListUnlink: () => ipcRenderer.invoke('tracklist-unlink'),
  onTrackListChanged: (cb) => ipcRenderer.on('tracklist-changed', (_e, d) => cb(d)),

  getLogPath: () => ipcRenderer.invoke('get-log-path'),
  openLog: () => ipcRenderer.send('open-log'),
  getLogContent: () => ipcRenderer.invoke('get-log-content'),
  clearLog: () => ipcRenderer.send('clear-log'),

  updateTitlebarOverlay: (theme) => ipcRenderer.send('update-titlebar-overlay', theme),

  isMaximized: () => ipcRenderer.invoke('is-maximized'),
  onWindowState: (cb) => ipcRenderer.on('window-state', (_e, s) => cb(s)),

  downloadAndInstallUpdate: () => ipcRenderer.invoke('download-and-install-update'),
  cancelUpdateDownload: () => ipcRenderer.invoke('cancel-update-download'),
  onInstallProgress: (cb) => {
    const handler = (_e, pct) => cb(pct);
    ipcRenderer.on('install-progress', handler);
    return () => ipcRenderer.removeListener('install-progress', handler);
  },

  onProgress: (cb) => ipcRenderer.on('download-progress', (_e, d) => cb(d)),
  onComplete: (cb) => ipcRenderer.on('download-complete', (_e, d) => cb(d)),
  onError: (cb) => ipcRenderer.on('download-error', (_e, d) => cb(d)),
  onCancelled: (cb) => ipcRenderer.on('download-cancelled', (_e, d) => cb(d)),
  onPaused: (cb) => ipcRenderer.on('download-paused', (_e, d) => cb(d)),
  onResolved: (cb) => ipcRenderer.on('download-resolved', (_e, d) => cb(d)),
  onLog: (cb) => ipcRenderer.on('download-log', (_e, d) => cb(d)),
  removeAll: (ch) => ipcRenderer.removeAllListeners(ch),
});

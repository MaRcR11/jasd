'use strict';
const { ipcMain, dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { readJSONAsync, writeJSONAsync } = require('../utils/storage');
const { writeLog } = require('../utils/logger');
const { decodeText, encodeText } = require('../utils/text-encoding');

const EOL = process.platform === 'win32' ? '\r\n' : '\n';
const WATCH_DELAY = 120;

const LIST_EXTENSIONS = ['txt', 'csv', 'tsv'];
const IMPORT_EXTENSIONS = ['m3u', 'm3u8', 'pls', 'xspf', 'xml', 'json'];
const FILTERS = [
  { name: 'Track lists and playlists', extensions: [...LIST_EXTENSIONS, ...IMPORT_EXTENSIONS] },
  { name: 'Track lists', extensions: LIST_EXTENSIONS },
  { name: 'Playlists', extensions: IMPORT_EXTENSIONS },
  { name: 'All Files', extensions: ['*'] },
];
const SAVE_FILTERS = [
  { name: 'Text', extensions: ['txt'] },
  { name: 'CSV', extensions: ['csv'] },
];

// The renderer only ever reads or writes the file the user picked here.
// { path, encoding, bom, mtime, size }: mtime and size are what we last read or wrote,
// so the watcher can tell our own saves from changes made elsewhere.
let linked = null;
let watcher = null;
let watchTimer = null;
let target = null; // webContents that shows the list

async function readLinked() {
  const buf = await fs.promises.readFile(linked.path);
  const { text, encoding, bom } = decodeText(buf);
  const { mtimeMs, size } = await fs.promises.stat(linked.path);
  Object.assign(linked, { encoding, bom, mtime: mtimeMs, size });
  return { path: linked.path, name: path.basename(linked.path), text, mtime: mtimeMs };
}

function send(channel, payload) {
  if (target && !target.isDestroyed()) target.send(channel, payload);
}

function unwatch() {
  clearTimeout(watchTimer);
  watcher?.close();
  watcher = null;
}

// Watches the folder rather than the file: editors that save by replacing the
// file would otherwise end the watch.
function watch() {
  unwatch();
  if (!linked) return;
  const file = linked.path;
  const name = path.basename(file);
  try {
    watcher = fs.watch(path.dirname(file), (_event, changed) => {
      if (changed && changed !== name) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => onFileEvent(file), WATCH_DELAY);
    });
    watcher.on('error', (err) => writeLog(`Track list watch failed: ${err.message}`));
  } catch (err) {
    writeLog(`Track list watch failed: ${err.message}`);
  }
}

async function onFileEvent(file) {
  if (!linked || linked.path !== file) return;
  let stat;
  try {
    stat = await fs.promises.stat(file);
  } catch {
    send('tracklist-changed', { missing: true, path: file });
    return;
  }
  if (Math.abs(stat.mtimeMs - linked.mtime) <= 1 && stat.size === linked.size) return;
  try {
    send('tracklist-changed', await readLinked());
  } catch (err) {
    writeLog(`Track list read failed: ${err.message}`);
  }
}

async function link(filePath, sender) {
  linked = { path: filePath, encoding: 'utf8', bom: false, mtime: 0, size: 0 };
  target = sender;
  const res = await readLinked();
  watch();
  return res;
}

async function writeAtomic(file, buf) {
  const tmp = `${file}.jasd-tmp`;
  await fs.promises.writeFile(tmp, buf);
  try {
    await fs.promises.rename(tmp, file);
  } catch {
    await fs.promises.writeFile(file, buf);
    await fs.promises.rm(tmp, { force: true });
  }
}

function register(settingsPath) {
  const remember = async (filePath) => {
    const cur = await readJSONAsync(settingsPath, {});
    await writeJSONAsync(settingsPath, { ...cur, trackListPath: filePath });
  };

  ipcMain.handle('tracklist-load', async (e) => {
    const { trackListPath } = await readJSONAsync(settingsPath, {});
    if (!trackListPath) return null;
    if (!fs.existsSync(trackListPath)) return { missing: true, path: trackListPath };
    try {
      return await link(trackListPath, e.sender);
    } catch (err) {
      writeLog(`Track list read failed: ${err.message}`);
      return { error: err.message };
    }
  });

  ipcMain.handle('tracklist-open', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      filters: FILTERS,
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const res = await link(r.filePaths[0], e.sender);
    await remember(linked.path);
    writeLog(`Track list linked: ${linked.path}`);
    return res;
  });

  // Creates a list file: empty, or with the given content ({ txt, csv }, picked by
  // the extension chosen in the dialog), e.g. an imported playlist.
  ipcMain.handle('tracklist-create', async (e, content = null) => {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      defaultPath: content?.name ? `${content.name}.txt` : 'tracks.txt',
      filters: SAVE_FILTERS,
    });
    if (r.canceled || !r.filePath) return null;
    const csv = /\.csv$/i.test(r.filePath);
    const text = content
      ? String(csv ? content.csv : content.txt).replace(/\n/g, EOL)
      : csv
        ? `artist,title,album,year,section${EOL}`
        : '';
    await fs.promises.writeFile(r.filePath, text, 'utf8');
    const res = await link(r.filePath, e.sender);
    await remember(linked.path);
    writeLog(`Track list created: ${linked.path}`);
    return res;
  });

  ipcMain.handle('tracklist-save', async (_e, { text, mtime }) => {
    if (!linked) return { error: 'No track list linked.' };
    try {
      const before = await fs.promises.stat(linked.path);
      if (Math.abs(before.mtimeMs - mtime) > 1) return { conflict: true };
      const buf = encodeText(String(text).replace(/^\uFEFF/, ''), linked.encoding, linked.bom);
      await writeAtomic(linked.path, buf);
      const after = await fs.promises.stat(linked.path);
      linked.mtime = after.mtimeMs;
      linked.size = after.size;
      return { mtime: after.mtimeMs };
    } catch (err) {
      writeLog(`Track list save failed: ${err.message}`);
      return { error: err.message };
    }
  });

  ipcMain.handle('tracklist-reload', async () => {
    if (!linked) return null;
    try {
      return await readLinked();
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('tracklist-unlink', async () => {
    unwatch();
    linked = null;
    await remember(null);
    return true;
  });
}

module.exports = { register };

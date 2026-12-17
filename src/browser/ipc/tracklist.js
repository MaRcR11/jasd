'use strict';
const { ipcMain, dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { readJSONAsync, writeJSONAsync } = require('../utils/storage');
const { writeLog } = require('../utils/logger');

const EOL = process.platform === 'win32' ? '\r\n' : '\n';

const FILTERS = [
  { name: 'Track lists', extensions: ['txt', 'csv'] },
  { name: 'All Files', extensions: ['*'] },
];

// The renderer only ever reads or writes the file the user picked here.
let linked = null; // { path, encoding }

function decode(buf) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf8' };
  } catch {
    return { text: buf.toString('latin1'), encoding: 'latin1' };
  }
}

async function readLinked() {
  const buf = await fs.promises.readFile(linked.path);
  const { text, encoding } = decode(buf);
  linked.encoding = encoding;
  const { mtimeMs } = await fs.promises.stat(linked.path);
  return { path: linked.path, name: path.basename(linked.path), text, mtime: mtimeMs };
}

function register(settingsPath) {
  const remember = async (filePath) => {
    const cur = await readJSONAsync(settingsPath, {});
    await writeJSONAsync(settingsPath, { ...cur, trackListPath: filePath });
  };

  ipcMain.handle('tracklist-load', async () => {
    const { trackListPath } = await readJSONAsync(settingsPath, {});
    if (!trackListPath) return null;
    if (!fs.existsSync(trackListPath)) return { missing: true, path: trackListPath };
    linked = { path: trackListPath, encoding: 'utf8' };
    try {
      return await readLinked();
    } catch (err) {
      writeLog(`Track list read failed: ${err.message}`);
      return { error: err.message };
    }
  });

  ipcMain.handle('tracklist-open', async () => {
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
      filters: FILTERS,
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    linked = { path: r.filePaths[0], encoding: 'utf8' };
    await remember(linked.path);
    writeLog(`Track list linked: ${linked.path}`);
    return readLinked();
  });

  ipcMain.handle('tracklist-create', async () => {
    const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow(), {
      defaultPath: 'tracks.txt',
      filters: [
        { name: 'Text', extensions: ['txt'] },
        { name: 'CSV', extensions: ['csv'] },
      ],
    });
    if (r.canceled || !r.filePath) return null;
    const csv = /\.csv$/i.test(r.filePath);
    await fs.promises.writeFile(r.filePath, csv ? `artist,title,year,section${EOL}` : '', 'utf8');
    linked = { path: r.filePath, encoding: 'utf8' };
    await remember(linked.path);
    writeLog(`Track list created: ${linked.path}`);
    return readLinked();
  });

  ipcMain.handle('tracklist-save', async (_e, { text, mtime }) => {
    if (!linked) return { error: 'No track list linked.' };
    try {
      const { mtimeMs } = await fs.promises.stat(linked.path);
      if (Math.abs(mtimeMs - mtime) > 1) return { conflict: true };
      const tmp = `${linked.path}.jasd-tmp`;
      await fs.promises.writeFile(tmp, String(text), linked.encoding);
      try {
        await fs.promises.rename(tmp, linked.path);
      } catch {
        await fs.promises.writeFile(linked.path, String(text), linked.encoding);
        await fs.promises.rm(tmp, { force: true });
      }
      const after = await fs.promises.stat(linked.path);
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
    linked = null;
    await remember(null);
    return true;
  });
}

module.exports = { register };

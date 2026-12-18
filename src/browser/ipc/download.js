'use strict';
const { ipcMain, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { createKeepAwake } = require('../utils/keep-awake');

const PARTIAL_HASH_BYTES = 1024 * 1024; // first 1 MB

function partialHash(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const size = Math.min(stat.size, PARTIAL_HASH_BYTES);
    const buf = Buffer.alloc(size);
    if (size > 0) fs.readSync(fd, buf, 0, size, 0);
    fs.closeSync(fd);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}
const { getYtDlpPath } = require('../utils/ytdlp');
const { writeLog } = require('../utils/logger');
const { createProgressTracker } = require('../utils/progress');
const { redactProxy } = require('../utils/proxy');
const { netArgs, buildDownloadArgs, ARCHIVE_HIT_RE } = require('../utils/ytdlp-args');
const { pickSearchResult } = require('../utils/search-match');
const { classifyError } = require('../utils/ytdlp-errors');

const SEARCH_RESULTS = 10;
const SEARCH_TIMEOUT = 30000;

// Finds the best fitting video for "Artist - Title" among the first search results;
// null when the search fails, so the caller can fall back to the first result.
function findTrack(ytdlp, query, { net, downloadId, register }) {
  return new Promise((resolve) => {
    const args = ['--flat-playlist', '-J', '--no-warnings', ...net];
    args.push(`ytsearch${SEARCH_RESULTS}:${query}`);
    const proc = spawn(ytdlp, args, { windowsHide: true });
    register(proc);
    let out = '';
    const timer = setTimeout(() => proc.kill(), SEARCH_TIMEOUT);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => writeLog(`[search:${downloadId}][err] ${d.toString().trim()}`));
    proc.on('error', () => resolve(null));
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const entries = (JSON.parse(out).entries || []).map((e) => ({
          id: e.id,
          url: e.url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : null),
          title: e.title,
          channel: e.channel || e.uploader,
          duration: e.duration,
        }));
        const best = pickSearchResult(query, entries);
        if (best) writeLog(`Search "${query}": picked ${best.url} (${best.title})`);
        resolve(best?.url || null);
      } catch {
        resolve(null);
      }
    });
  });
}

// Running downloads; while there are any the PC is kept awake (unless turned off).
let keepAwake = () => {};
class ActiveMap extends Map {
  set(k, v) {
    super.set(k, v);
    keepAwake(this.size > 0);
    return this;
  }
  delete(k) {
    const had = super.delete(k);
    keepAwake(this.size > 0);
    return had;
  }
  clear() {
    super.clear();
    keepAwake(false);
  }
}
const activeDownloads = new ActiveMap();
const cancelledIds = new Set();
const pausedIds = new Set();
// Temp folders of paused downloads: kept so a resume continues the .part files.
const pausedTmp = new Map();

function killTree(proc) {
  if (process.platform === 'win32') {
    try {
      require('child_process').execSync(`taskkill /F /T /PID ${proc.pid}`, {
        stdio: 'ignore',
        timeout: 5000,
      });
    } catch {}
    return;
  }
  try {
    proc.kill('SIGTERM');
  } catch {}
  setTimeout(() => {
    try {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    } catch {}
  }, 1000);
}

function register(mainWindow, cookiePath, archivePath, settingsPath) {
  if (settingsPath) {
    const { powerSaveBlocker } = require('electron');
    const { readJSON } = require('../utils/storage');
    keepAwake = createKeepAwake(
      powerSaveBlocker,
      () => readJSON(settingsPath, {}).keepAwake !== false
    );
    ipcMain.on('keep-awake-changed', () => keepAwake(activeDownloads.size > 0));
  }
  const cookieFile = () => (fs.existsSync(cookiePath) ? cookiePath : null);
  const send = (channel, data) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data);
  };

  ipcMain.handle('fetch-info', async (_e, url, net = {}) => {
    const ytdlp = await getYtDlpPath();
    if (!ytdlp) return { error: 'yt-dlp not found. Install it and place it in the bin/ folder.' };
    if (!/^https?:\/\/\S+$/i.test(String(url))) return { error: 'Invalid URL.' };
    writeLog(`Fetching info: ${url}`);

    return new Promise((resolve) => {
      const args = ['--dump-single-json', '--flat-playlist', ...netArgs(net, cookieFile())];
      args.push(url);

      const proc = spawn(ytdlp, args, { windowsHide: true });
      let stdout = '',
        stderr = '';
      proc.stdout.on('data', (d) => (stdout += d));
      proc.stderr.on('data', (d) => (stderr += d));
      proc.on('close', (code) => {
        if (code !== 0) {
          writeLog(`fetch-info error (code ${code}): ${stderr.slice(0, 500)}`);
          resolve({ error: 'Failed to fetch media info.', ...classifyError(stderr) });
          return;
        }
        try {
          const info = JSON.parse(stdout);

          if (info._type === 'playlist') {
            const UNAVAILABLE = /^\[(Private|Deleted) video\]$/i;
            const rawEntries = info.entries || [];
            const entries = rawEntries
              .filter((e) => {
                if (!e) return false;
                if (UNAVAILABLE.test(e.title || '')) return false;
                if (e.availability && e.availability !== 'public') return false;
                return true;
              })
              .map((e, i) => ({
                index: i + 1,
                title: e.title || e.id || `Video ${i + 1}`,
                duration: e.duration || null,
                thumbnail: e.thumbnail || e.thumbnails?.[e.thumbnails.length - 1]?.url || null,
                url: e.url || e.webpage_url || null,
              }));
            const thumbnail =
              info.thumbnails?.[info.thumbnails.length - 1]?.url || entries[0]?.thumbnail || null;
            resolve({
              isPlaylist: true,
              title: info.title || info.id || 'Playlist',
              thumbnail,
              uploader: info.uploader || info.channel || info.uploader_id || null,
              entryCount: entries.length,
              entries,
              webpage_url: info.webpage_url || url,
              formats: [],
            });
            return;
          }

          const formats = (info.formats || [])
            .filter((f) => f.ext && (f.vcodec !== 'none' || f.acodec !== 'none'))
            .map((f) => ({
              format_id: f.format_id,
              ext: f.ext,
              resolution: f.resolution || (f.width ? `${f.width}x${f.height}` : null),
              fps: f.fps || null,
              filesize: f.filesize || f.filesize_approx || null,
              vcodec: f.vcodec,
              acodec: f.acodec,
              abr: f.abr || null,
              tbr: f.tbr || null,
              format_note: f.format_note || '',
              quality: f.quality,
            }))
            .sort((a, b) => (b.tbr || 0) - (a.tbr || 0));
          resolve({
            title: info.title,
            thumbnail: info.thumbnail,
            duration: info.duration,
            uploader: info.uploader || info.channel || null,
            view_count: info.view_count || null,
            upload_date: info.upload_date || null,
            webpage_url: info.webpage_url,
            formats,
          });
        } catch (e) {
          writeLog(`fetch-info parse error: ${e.message}`);
          resolve({ error: 'Failed to parse media metadata. Check the log.' });
        }
      });
    });
  });

  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('start-download', async (_e, opts) => {
    const { url, outputDir, customFilename, downloadId, search } = opts;
    // Cleared before the first await, so a pause sent right after the start still counts.
    cancelledIds.delete(downloadId);
    pausedIds.delete(downloadId);
    pausedTmp.delete(downloadId);

    const ytdlp = await getYtDlpPath();
    if (!ytdlp) {
      // Without this the queue would show the item as downloading forever.
      send('download-error', { downloadId, code: -1, reason: 'ytdlp_missing', message: '' });
      return { error: 'yt-dlp not found. Place it in the bin/ folder.' };
    }

    const outDir = outputDir || path.join(os.homedir(), 'Downloads');
    if (!fs.existsSync(outDir)) {
      try {
        fs.mkdirSync(outDir, { recursive: true });
      } catch {}
    }

    const tmpDir = path.join(outDir, `.jasd-tmp-${downloadId}`);
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
    } catch {}

    // Keep custom names inside the temp folder and stop yt-dlp reading % as a field.
    const safeName = customFilename
      ? String(customFilename)
          .replace(/[\\/:*?"<>|]/g, '_')
          .replace(/%/g, '%%')
      : '';
    const template = safeName
      ? path.join(tmpDir, safeName + '.%(ext)s')
      : path.join(tmpDir, '%(title)s.%(ext)s');

    const args = buildDownloadArgs(opts, {
      template,
      cookieFile: cookieFile(),
      archiveFile: archivePath,
    });

    // A stop request while the search runs ends the download before it starts.
    const stopped = () => {
      if (pausedIds.has(downloadId)) {
        pausedIds.delete(downloadId);
        pausedTmp.set(downloadId, tmpDir);
        send('download-paused', { downloadId });
        return { paused: true };
      }
      if (cancelledIds.has(downloadId)) {
        cancelledIds.delete(downloadId);
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
        return { cancelled: true };
      }
      return null;
    };

    // Track list entries come as "Artist - Title": find the matching video first.
    let target = url;
    const stage = (name) =>
      send('download-progress', { downloadId, percent: 0, speed: '', eta: '', stage: name });
    if (search) {
      stage('searching');
      const found = await findTrack(ytdlp, String(search), {
        net: netArgs(opts, cookieFile()),
        downloadId,
        register: (proc) => activeDownloads.set(downloadId, { proc, outDir, tmpDir }),
      });
      activeDownloads.delete(downloadId);
      target = found || `ytsearch1:${search}`;
      // Resuming uses the same video instead of searching again.
      if (found) send('download-resolved', { downloadId, url: found });
    }
    const early = stopped();
    if (early) return early;
    // "--" ends the options, so a target can never be read as one.
    args.push('--', target);
    writeLog(
      `Download start: id=${downloadId}, audioOnly=${!!opts.audioOnly}, args: ${JSON.stringify(args.map(redactProxy))}`
    );

    const proc = spawn(ytdlp, args, { windowsHide: true });
    activeDownloads.set(downloadId, { proc, outDir, tmpDir });
    stage('starting');

    const progress = createProgressTracker();
    let archived = false;
    proc.stdout.on('data', (data) => {
      const text = data.toString();
      writeLog(`[dl:${downloadId}] ${text.trim()}`);
      if (ARCHIVE_HIT_RE.test(text)) archived = true;
      const updates = progress.push(text);
      if (updates.length) {
        send('download-progress', { downloadId, ...updates.at(-1) });
      }
    });

    let errText = '';
    proc.stderr.on('data', (d) => {
      const text = d.toString();
      writeLog(`[dl:${downloadId}][err] ${text.trim()}`);
      errText = (errText + text).slice(-20000);
    });

    return new Promise((resolve) => {
      proc.on('close', (code) => {
        activeDownloads.delete(downloadId);
        writeLog(`Download finished: id=${downloadId}, code=${code}`);

        const stop = stopped();
        if (stop) {
          resolve(stop);
          return;
        }

        if (code === 0 || code === null) {
          const movedFiles = moveFromTmp(tmpDir, outDir, downloadId);
          const outputFile = movedFiles[0]?.path || null;
          const outputFileHash = movedFiles[0]?.hash || null;
          let outputFileSize = null;
          if (outputFile) {
            try {
              outputFileSize = fs.statSync(outputFile).size;
            } catch {}
          }
          send('download-complete', {
            downloadId,
            outputDir: outDir,
            outputFile,
            outputFileHash,
            outputFileSize,
            skipped: archived && !outputFile,
          });
          resolve({ success: true, outputDir: outDir, outputFile, outputFileHash });
        } else {
          try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
          } catch {}
          send('download-error', { downloadId, code, ...classifyError(errText) });
          resolve({ error: `yt-dlp exited with code ${code}` });
        }
      });
    });
  });

  // Stops yt-dlp but keeps the temp folder; starting the same id again resumes it.
  ipcMain.on('pause-download', (_e, downloadId) => {
    // Without a process yet, start-download sees the flag before it spawns one.
    pausedIds.add(downloadId);
    const entry = activeDownloads.get(downloadId);
    if (entry) killTree(entry.proc);
    writeLog(`Download paused: ${downloadId}`);
  });

  // Removes temp folders no queue item needs any more, e.g. after a crash.
  ipcMain.handle('cleanup-temp', (_e, { dirs = [], keep = [] } = {}) => {
    const keepNames = new Set(keep.map((id) => `.jasd-tmp-${id}`));
    let removed = 0;
    for (const dir of new Set([...dirs.filter(Boolean), path.join(os.homedir(), 'Downloads')])) {
      let names = [];
      try {
        names = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.startsWith('.jasd-tmp-') || keepNames.has(name)) continue;
        const id = name.slice('.jasd-tmp-'.length);
        if (activeDownloads.has(id) || pausedTmp.has(id)) continue;
        try {
          fs.rmSync(path.join(dir, name), { recursive: true, force: true });
          removed++;
        } catch {}
      }
    }
    if (removed) writeLog(`Removed ${removed} leftover temp folder(s)`);
    return removed;
  });

  ipcMain.on('cancel-download', (_e, downloadId, outputDir) => {
    const entry = activeDownloads.get(downloadId);
    cancelledIds.add(downloadId);
    pausedIds.delete(downloadId);
    if (entry) {
      killTree(entry.proc);
      activeDownloads.delete(downloadId);
      setTimeout(
        () => deleteTmpWithRetry(entry.tmpDir, downloadId, 0),
        process.platform === 'win32' ? 0 : 1000
      );
      writeLog(`Download cancelled: ${downloadId}`);
    } else if (pausedTmp.has(downloadId)) {
      deleteTmpWithRetry(pausedTmp.get(downloadId), downloadId, 0);
      pausedTmp.delete(downloadId);
      cancelledIds.delete(downloadId);
    } else if (/^[\w-]+$/.test(String(downloadId))) {
      // Paused before the last restart: the folder name follows from id and output folder.
      const dir = path.join(
        outputDir || path.join(os.homedir(), 'Downloads'),
        `.jasd-tmp-${downloadId}`
      );
      if (fs.existsSync(dir)) deleteTmpWithRetry(dir, downloadId, 0);
      cancelledIds.delete(downloadId);
    }
    send('download-cancelled', { downloadId });
  });

  ipcMain.on('open-folder', (_e, folderPath) => {
    shell.openPath(folderPath);
  });

  ipcMain.handle('open-file', async (_e, { filePath, hash }) => {
    if (!fs.existsSync(filePath)) {
      return 'File not found. It may have been moved or deleted.';
    }
    if (hash) {
      const current = partialHash(filePath);
      if (current !== hash) {
        return 'File has changed since download. It may have been replaced.';
      }
    }
    return shell.openPath(filePath);
  });
}

function deleteTmpWithRetry(tmpDir, downloadId, attempt) {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    writeLog(`Tmp deleted after cancel: ${tmpDir}`);
  } catch (e) {
    if (attempt < 5) {
      setTimeout(() => deleteTmpWithRetry(tmpDir, downloadId, attempt + 1), 300);
    } else {
      writeLog(`Tmp delete gave up [${downloadId}]: ${e.message}`);
    }
  }
}

function moveFromTmp(tmpDir, outDir, downloadId) {
  const moved = [];
  try {
    const files = fs.readdirSync(tmpDir);
    for (const f of files) {
      const src = path.join(tmpDir, f);
      const dest = path.join(outDir, f);
      try {
        fs.renameSync(src, dest);
        const hash = partialHash(dest);
        writeLog(`Moved to output [${downloadId}]: ${f} (hash: ${hash?.slice(0, 8)}…)`);
        moved.push({ path: dest, hash });
      } catch (e) {
        writeLog(`Move failed [${downloadId}]: ${f}: ${e.message}`);
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (e) {
    writeLog(`moveFromTmp error [${downloadId}]: ${e.message}`);
  }
  return moved;
}

// Stops running downloads on quit. Their temp folders stay, so the restored queue can
// resume them; the startup cleanup removes the ones no item needs.
function shutdown() {
  for (const [id, { proc }] of activeDownloads) {
    pausedIds.add(id);
    killTree(proc);
  }
  activeDownloads.clear();
}

module.exports = { register, shutdown };

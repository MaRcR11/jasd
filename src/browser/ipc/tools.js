'use strict';
const { ipcMain, shell, app } = require('electron');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const crypto = require('crypto');
const { parseUpdateOutput } = require('../utils/ytdlp-update');
const {
  compareVersions,
  pickAsset,
  INSTALLER_ARGS,
  isTrustedUrl,
} = require('../utils/self-update');
const { writeLog } = require('../utils/logger');
const { findOutput, existingNames } = require('../utils/output-name');
const {
  getYtDlpPath,
  getYtDlpVersion,
  getFfmpegVersion,
  setCacheBinPath,
} = require('../utils/ytdlp');

let _activeDownloadRes = null;
let _activeDownloadFile = null;
let _downloadCancelled = false;
let _pendingAsset = null;

function register(cookiePath, logPath, settingsPath) {
  const { readJSON } = require('../utils/storage');
  const saved = readJSON(settingsPath, {});
  setCacheBinPath(!!saved.cacheBinPath);
  clearUpdateDir();

  ipcMain.handle('set-cache-bin-path', (_e, enabled) => {
    setCacheBinPath(enabled);
    return true;
  });

  ipcMain.handle('get-log-path', () => logPath);
  ipcMain.on('open-log', () => shell.openPath(logPath));
  ipcMain.handle('get-log-content', () => {
    try {
      return fs.readFileSync(logPath, 'utf8');
    } catch {
      return '(no log yet)';
    }
  });
  ipcMain.on('clear-log', () => {
    try {
      fs.writeFileSync(logPath, '');
    } catch {}
  });

  // Runs yt-dlp's own updater; sites change often and an old yt-dlp is the usual cause of
  // failing downloads. Pip or package manager installs refuse, and say so.
  ipcMain.handle('update-ytdlp', async () => {
    const bin = await getYtDlpPath();
    if (!bin) return { error: 'yt-dlp not found.' };
    const before = await getYtDlpVersion(bin);
    return new Promise((resolve) => {
      execFile(bin, ['-U'], { timeout: 120000, windowsHide: true }, async (err, stdout, stderr) => {
        const out = `${stdout || ''}\n${stderr || ''}`;
        writeLog(`yt-dlp update: ${out.trim().slice(0, 1000)}`);
        const after = await getYtDlpVersion(bin);
        const result = parseUpdateOutput(out, before, after);
        if (err && !result.updated && !result.upToDate) result.error = result.error || err.message;
        resolve(result);
      });
    });
  });

  ipcMain.handle('check-tools', async () => {
    const [ytdlpPath, ffmpegVersion] = await Promise.all([getYtDlpPath(), getFfmpegVersion()]);
    const ytdlpVersion = ytdlpPath ? await getYtDlpVersion(ytdlpPath) : null;
    const hasCookies = fs.existsSync(cookiePath);
    let cookieSize = null;
    if (hasCookies) {
      try {
        cookieSize = fs.statSync(cookiePath).size;
      } catch {}
    }
    writeLog(
      `Tools check: yt-dlp=${ytdlpVersion || 'not found'}, ffmpeg=${
        ffmpegVersion || 'not found'
      }, cookies=${hasCookies}`
    );
    return { ytdlpVersion, ffmpegVersion, hasCookies, cookieSize, cookiePath };
  });

  ipcMain.handle('pick-cookie-file', async (_e) => {
    const { dialog, BrowserWindow } = require('electron');
    const win = BrowserWindow.getFocusedWindow();
    const r = await dialog.showOpenDialog(win, {
      title: 'Select cookies.txt',
      filters: [
        { name: 'Cookies', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (r.canceled) return null;
    try {
      fs.copyFileSync(r.filePaths[0], cookiePath);
      const size = fs.statSync(cookiePath).size;
      writeLog(`Cookie file imported, size=${size}`);
      return { success: true, size };
    } catch (e) {
      writeLog(`Cookie import error: ${e.message}`);
      return { error: e.message };
    }
  });

  ipcMain.handle('delete-cookies', () => {
    try {
      if (fs.existsSync(cookiePath)) {
        fs.unlinkSync(cookiePath);
        writeLog('Cookies deleted');
      }
      return true;
    } catch (e) {
      writeLog('Cookie delete error: ' + e.message);
      return false;
    }
  });

  const _dirCache = new Map();
  const DIR_CACHE_TTL = 5000;

  ipcMain.handle('check-output-exists', (_e, { outputDir, title, ext }) => {
    try {
      if (!outputDir || !fs.existsSync(outputDir)) return null;
      let files;
      const cached = _dirCache.get(outputDir);
      const now = Date.now();
      if (cached && now - cached.ts < DIR_CACHE_TTL) {
        files = cached.files;
      } else {
        files = fs.readdirSync(outputDir);
        _dirCache.set(outputDir, { files, ts: now });
      }
      const found = findOutput(files, title, ext);
      return found ? path.join(outputDir, found) : null;
    } catch {
      return null;
    }
  });

  // Which of these file names already have a media file in the folder (read fresh, since
  // the Lists page asks right after downloads finish).
  ipcMain.handle('existing-outputs', (_e, { outputDir, names } = {}) => {
    try {
      if (!outputDir || !Array.isArray(names) || !fs.existsSync(outputDir)) return [];
      return existingNames(fs.readdirSync(outputDir), names);
    } catch {
      return [];
    }
  });

  ipcMain.handle('check-for-update', async () => {
    const cv = app.getVersion();
    return new Promise((resolve) => {
      const opts = {
        hostname: 'api.github.com',
        path: '/repos/MaRcR11/jasd/releases/latest',
        headers: { 'User-Agent': 'jasd-app', Accept: 'application/vnd.github+json' },
        timeout: 8000,
      };
      const req = https.get(opts, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (json.message) {
              resolve({ error: json.message });
              return;
            }
            const latest = (json.tag_name || '').replace(/^v/, '');
            const url = json.html_url || 'https://github.com/MaRcR11/jasd/releases/latest';
            if (!latest) {
              resolve({ error: 'No release found' });
              return;
            }
            const hasUpdate = compareVersions(latest, cv) > 0;
            // Only an installed build updates itself; a dev run or a macOS / .deb install gets
            // the release page.
            _pendingAsset =
              hasUpdate && app.isPackaged
                ? pickAsset(json.assets, {
                    platform: process.platform,
                    appImage: process.env.APPIMAGE,
                  })
                : null;
            const downloadUrl = _pendingAsset ? _pendingAsset.url : null;
            writeLog(`Update check: current=${cv}, latest=${latest}, hasUpdate=${hasUpdate}`);
            resolve({ latest, hasUpdate, url, downloadUrl });
          } catch (e) {
            writeLog(`Update check parse error: ${e.message}`);
            resolve({ error: 'Failed to parse response' });
          }
        });
      });
      req.on('error', (e) => {
        writeLog(`Update check network error: ${e.message}`);
        resolve({ error: e.message });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve({ error: 'Request timed out' });
      });
    });
  });

  ipcMain.handle('cancel-update-download', () => {
    _downloadCancelled = true;
    if (_activeDownloadRes) {
      _activeDownloadRes.destroy(new Error('Cancelled'));
      _activeDownloadRes = null;
    }
    if (_activeDownloadFile) {
      _activeDownloadFile.destroy();
      _activeDownloadFile = null;
    }
    return true;
  });

  // Loads the release file found by the last check, checks its size and sha256 against what
  // GitHub lists for it, then installs it in place.
  ipcMain.handle('download-and-install-update', async (event) => {
    const asset = _pendingAsset;
    if (!asset) return { error: 'No update to install' };
    const appImage = process.platform === 'linux' ? process.env.APPIMAGE : null;
    let dest;
    if (appImage) {
      // Next to the AppImage, so the finished file can replace it with a rename.
      dest = path.join(path.dirname(appImage), `.${path.basename(appImage)}.update`);
    } else {
      fs.mkdirSync(UPDATE_DIR, { recursive: true });
      clearUpdateDir();
      dest = path.join(UPDATE_DIR, asset.name.replace(/[^\w.-]/g, '_'));
    }
    _downloadCancelled = false;

    const fetched = await download(asset, dest, (pct) => {
      try {
        event.sender.send('install-progress', pct);
      } catch {}
    });
    if (fetched.error || fetched.cancelled) {
      try {
        fs.unlinkSync(dest);
      } catch {}
      if (fetched.error) writeLog(`Update download failed: ${fetched.error}`);
      return fetched;
    }
    writeLog(`Update ${asset.name} verified (${fetched.size} bytes) at ${dest}`);

    try {
      if (appImage) {
        fs.chmodSync(dest, 0o755);
        fs.renameSync(dest, appImage);
        app.relaunch({ execPath: appImage, args: process.argv.slice(1) });
        writeLog('AppImage replaced, restarting');
      } else {
        const { spawn } = require('child_process');
        const child = spawn(dest, INSTALLER_ARGS, { detached: true, stdio: 'ignore' });
        child.unref();
        writeLog('Installer started as an update, quitting');
      }
    } catch (e) {
      writeLog(`Update install failed: ${e.message}`);
      return { error: e.message };
    }
    // The installer waits for JASD to close; quitting right away keeps that short.
    setTimeout(() => app.quit(), 300);
    return { success: true };
  });
}

const UPDATE_DIR = path.join(require('os').tmpdir(), 'jasd-update');

// Installers of earlier updates are not needed once JASD runs again.
function clearUpdateDir() {
  try {
    for (const f of fs.readdirSync(UPDATE_DIR))
      fs.rmSync(path.join(UPDATE_DIR, f), { force: true });
  } catch {}
}

function download(asset, dest, onProgress) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      _activeDownloadRes = null;
      _activeDownloadFile = null;
      resolve(val);
    };
    const get = (url, hops) => {
      if (hops > 8) return done({ error: 'Too many redirects' });
      if (!isTrustedUrl(url)) return done({ error: 'Unexpected download address' });
      const req = https.get(
        url,
        { headers: { 'User-Agent': 'jasd-app' }, timeout: 30000 },
        (res) => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            return get(new URL(res.headers.location, url).toString(), hops + 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            return done({ error: `HTTP ${res.statusCode}` });
          }
          if (_downloadCancelled) {
            res.destroy();
            return done({ cancelled: true });
          }
          const total = parseInt(res.headers['content-length'] || '0', 10) || asset.size;
          const hash = crypto.createHash('sha256');
          const file = fs.createWriteStream(dest);
          _activeDownloadRes = res;
          _activeDownloadFile = file;
          let received = 0;
          let lastPct = -1;
          res.on('data', (chunk) => {
            received += chunk.length;
            hash.update(chunk);
            const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
            if (pct !== lastPct) {
              lastPct = pct;
              onProgress(pct);
            }
          });
          const fail = () => {
            file.destroy();
            done(_downloadCancelled ? { cancelled: true } : { error: 'Download failed' });
          };
          res.on('error', fail);
          res.on('aborted', fail);
          file.on('error', fail);
          file.on('finish', () => {
            file.close(() => {
              if (settled) return;
              if ((asset.size && received !== asset.size) || (total && received !== total)) {
                return done({
                  error: 'verify',
                  detail: `size ${received} of ${asset.size || total}`,
                });
              }
              let onDisk = 0;
              try {
                onDisk = fs.statSync(dest).size;
              } catch {}
              if (onDisk !== received) {
                return done({ error: 'verify', detail: `file on disk is ${onDisk} bytes` });
              }
              const sha = hash.digest('hex');
              if (asset.sha256 && sha !== asset.sha256) {
                return done({ error: 'verify', detail: 'sha256 mismatch' });
              }
              done({ success: true, size: received });
            });
          });
          res.pipe(file);
        }
      );
      req.on('timeout', () => req.destroy(new Error('Request timed out')));
      req.on('error', (e) => done(_downloadCancelled ? { cancelled: true } : { error: e.message }));
    };
    get(asset.url, 0);
  });
}

module.exports = { register };

'use strict';
const { ipcMain, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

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
const { isValidProxy, redactProxy } = require('../utils/proxy');
const { pickSearchResult } = require('../utils/search-match');

const SEARCH_RESULTS = 10;
const SEARCH_TIMEOUT = 30000;

// Finds the best fitting video for "Artist - Title" among the first search results;
// null when the search fails, so the caller can fall back to the first result.
function findTrack(ytdlp, query, { netArgs, downloadId, register }) {
  return new Promise((resolve) => {
    const args = ['--flat-playlist', '-J', '--no-warnings', ...netArgs];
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

const activeDownloads = new Map();
const cancelledIds = new Set();

function register(mainWindow, cookiePath) {
  ipcMain.handle('fetch-info', async (_e, url, noCheckCertificate, proxy) => {
    const ytdlp = await getYtDlpPath();
    if (!ytdlp) return { error: 'yt-dlp not found. Install it and place it in the bin/ folder.' };
    writeLog(`Fetching info: ${url}`);

    return new Promise((resolve) => {
      const args = ['--dump-single-json', '--flat-playlist'];
      if (noCheckCertificate) args.push('--no-check-certificate');
      if (isValidProxy(proxy)) args.push('--proxy', proxy);
      if (fs.existsSync(cookiePath)) args.push('--cookies', cookiePath);
      args.push(url);

      const proc = spawn(ytdlp, args, { windowsHide: true });
      let stdout = '',
        stderr = '';
      proc.stdout.on('data', (d) => (stdout += d));
      proc.stderr.on('data', (d) => (stderr += d));
      proc.on('close', (code) => {
        if (code !== 0) {
          writeLog(`fetch-info error (code ${code}): ${stderr.slice(0, 500)}`);
          resolve({ error: 'Failed to fetch media info. Check the log for details.' });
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
    const ytdlp = await getYtDlpPath();
    if (!ytdlp) return { error: 'yt-dlp not found. Place it in the bin/ folder.' };

    const {
      url,
      outputDir,
      formatId,
      formatHeight,
      audioOnly,
      audioFormat,
      audioQuality,
      videoAudioQuality,
      preferOpus,
      embedThumbnail,
      addMetadata,
      writeSubs,
      playlistItems,
      rateLimit,
      customFilename,
      downloadId,
      container,
      forceOverwrite,
      noCheckCertificate,
      proxy,
      search,
    } = opts;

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

    const args = ['--newline', '--progress', '-o', template];

    if (forceOverwrite) {
      args.push('--force-overwrites');
    }

    if (noCheckCertificate) {
      args.push('--no-check-certificate');
    }

    if (isValidProxy(proxy)) {
      args.push('--proxy', proxy);
    }

    if (audioOnly) {
      args.push(
        '-x',
        '--audio-format',
        audioFormat || 'mp3',
        '--audio-quality',
        String(audioQuality ?? 0)
      );
    } else {
      const aud = buildAudioFormatPart(videoAudioQuality, !!preferOpus);
      const isWebm = container === 'webm';
      const needsH264 = container === 'mp4' || container === 'mov';
      const isMkv = container === 'mkv';

      let fmtStr;
      if (isWebm) {
        fmtStr =
          'bestvideo[vcodec^=vp]+bestaudio[ext=webm]/bestvideo[vcodec^=vp]+bestaudio/bestvideo+bestaudio';
      } else if (needsH264) {
        const h = formatHeight ? `[height<=${formatHeight}]` : '';
        if (formatId && formatId !== 'bestvideo+bestaudio/best') {
          fmtStr = `bestvideo[vcodec^=avc1]${h}+${aud.m4a}/bestvideo[vcodec^=avc1]${h}+${aud.any}/${formatId}+${aud.m4a}/${formatId}+${aud.any}/${formatId}/best`;
        } else {
          fmtStr = `bestvideo[vcodec^=avc1]+${aud.m4a}/bestvideo[vcodec^=avc1]+${aud.any}/bestvideo[ext=mp4]+${aud.m4a}/bestvideo[ext=mp4]+${aud.any}/bestvideo+${aud.m4a}/bestvideo+${aud.any}/bestvideo+bestaudio/best`;
        }
      } else {
        if (formatId && formatId !== 'bestvideo+bestaudio/best') {
          fmtStr = `${formatId}+${aud.m4a}/${formatId}+${aud.any}/${formatId}/best`;
        } else {
          fmtStr = `bestvideo+${aud.m4a}/bestvideo+${aud.any}/bestvideo+bestaudio/best`;
        }
      }

      args.push('-f', fmtStr);
      args.push('--merge-output-format', container || 'mp4');

      if (isWebm || isMkv) {
        args.push('--postprocessor-args', 'Merger+ffmpeg:-c copy');
      } else {
        args.push('--postprocessor-args', 'Merger+ffmpeg:-c:v copy -c:a aac -b:a 192k');
      }
    }

    if (embedThumbnail) args.push('--embed-thumbnail');
    if (addMetadata) args.push('--add-metadata', '--embed-metadata');
    if (writeSubs && !audioOnly) args.push('--write-subs', '--write-auto-subs', '--embed-subs');
    if (rateLimit) args.push('-r', rateLimit);
    if (playlistItems) args.push('--playlist-items', playlistItems);
    args.push('--no-abort-on-error');
    if (fs.existsSync(cookiePath)) args.push('--cookies', cookiePath);

    // Track list entries come as "Artist - Title": find the matching video first.
    let target = url;
    if (search) {
      const netArgs = [];
      if (noCheckCertificate) netArgs.push('--no-check-certificate');
      if (isValidProxy(proxy)) netArgs.push('--proxy', proxy);
      if (fs.existsSync(cookiePath)) netArgs.push('--cookies', cookiePath);
      const found = await findTrack(ytdlp, String(search), {
        netArgs,
        downloadId,
        register: (proc) => activeDownloads.set(downloadId, { proc, outDir, tmpDir }),
      });
      activeDownloads.delete(downloadId);
      if (cancelledIds.has(downloadId)) {
        cancelledIds.delete(downloadId);
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
        return { cancelled: true };
      }
      target = found || `ytsearch1:${search}`;
    }
    args.push(target);
    writeLog(
      `Download start: id=${downloadId}, audioOnly=${audioOnly}, args: ${JSON.stringify(args.map(redactProxy))}`
    );

    const proc = spawn(ytdlp, args, { windowsHide: true });
    activeDownloads.set(downloadId, { proc, outDir, tmpDir });
    cancelledIds.delete(downloadId);

    const progress = createProgressTracker();
    proc.stdout.on('data', (data) => {
      const text = data.toString();
      writeLog(`[dl:${downloadId}] ${text.trim()}`);
      const updates = progress.push(text);
      if (updates.length) {
        mainWindow.webContents.send('download-progress', { downloadId, ...updates.at(-1) });
      }
    });

    proc.stderr.on('data', (d) => {
      writeLog(`[dl:${downloadId}][err] ${d.toString().trim()}`);
    });

    return new Promise((resolve) => {
      proc.on('close', (code) => {
        activeDownloads.delete(downloadId);
        writeLog(`Download finished: id=${downloadId}, code=${code}`);

        if (cancelledIds.has(downloadId)) {
          cancelledIds.delete(downloadId);
          resolve({ cancelled: true });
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
          mainWindow.webContents.send('download-complete', {
            downloadId,
            outputDir: outDir,
            outputFile,
            outputFileHash,
            outputFileSize,
          });
          resolve({ success: true, outputDir: outDir, outputFile, outputFileHash });
        } else {
          try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
          } catch {}
          mainWindow.webContents.send('download-error', { downloadId, code });
          resolve({ error: `yt-dlp exited with code ${code}` });
        }
      });
    });
  });

  ipcMain.on('cancel-download', (_e, downloadId) => {
    const entry = activeDownloads.get(downloadId);
    cancelledIds.add(downloadId);
    if (entry) {
      const { proc, tmpDir } = entry;
      if (process.platform === 'win32') {
        try {
          require('child_process').execSync(`taskkill /F /T /PID ${proc.pid}`, {
            stdio: 'ignore',
            timeout: 5000,
          });
        } catch {}
        activeDownloads.delete(downloadId);
        deleteTmpWithRetry(tmpDir, downloadId, 0);
      } else {
        try {
          proc.kill('SIGTERM');
        } catch {}
        setTimeout(() => {
          if (activeDownloads.has(downloadId)) {
            try {
              proc.kill('SIGKILL');
            } catch {}
            activeDownloads.delete(downloadId);
          }
          deleteTmpWithRetry(tmpDir, downloadId, 0);
        }, 1000);
      }
      writeLog(`Download cancelled: ${downloadId}`);
    }
    mainWindow.webContents.send('download-cancelled', { downloadId });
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

function buildAudioFormatPart(quality, preferOpus = false) {
  if (preferOpus) {
    if (!quality || quality === 'best' || quality === '0')
      return { m4a: 'bestaudio', any: 'bestaudio' };
    if (quality === '2') return { m4a: 'bestaudio[abr<=320]', any: 'bestaudio[abr<=320]' };
    if (quality === '5') return { m4a: 'bestaudio[abr<=192]', any: 'bestaudio[abr<=192]' };
    const kbps = parseInt(quality);
    if (!isNaN(kbps)) return { m4a: `bestaudio[abr<=${kbps}]`, any: `bestaudio[abr<=${kbps}]` };
    return { m4a: 'bestaudio', any: 'bestaudio' };
  }
  if (!quality || quality === 'best' || quality === '0')
    return { m4a: 'bestaudio[ext=m4a]', any: 'bestaudio' };
  if (quality === '2') return { m4a: 'bestaudio[ext=m4a][abr<=320]', any: 'bestaudio[abr<=320]' };
  if (quality === '5') return { m4a: 'bestaudio[ext=m4a][abr<=192]', any: 'bestaudio[abr<=192]' };
  const kbps = parseInt(quality);
  if (!isNaN(kbps))
    return { m4a: `bestaudio[ext=m4a][abr<=${kbps}]`, any: `bestaudio[abr<=${kbps}]` };
  return { m4a: 'bestaudio[ext=m4a]', any: 'bestaudio' };
}

module.exports = { register };

import { S } from '../state.js';
import { t } from '../lib/i18n.js';
import { formatDuration, formatCount, formatDate, escHtml } from '../lib/formatters.js';
import { showToast, showOverwriteModal, showPlaylistOverwriteModal } from '../components/ui.js';
import { createDownloadOptions } from '../components/download-options.js';
import {
  normalizeUrl,
  netOptions,
  toRequest,
  fileExt,
  parseItems,
} from '../lib/download-options.js';
import {
  enqueueDownload,
  enqueuePlaylistGroup,
  cancelActive,
  onProgress,
  onComplete,
  onDlError,
  onCancelled,
  onPaused,
  onResolved,
} from './queue.js';

let panel = null;
let saveTimer = null;

// Remembers the options of a page ("download" or "lists") for the next start.
export function storeOptions(key, o) {
  S.settings.downloadOptions = { ...(S.settings.downloadOptions || {}), [key]: o };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(
    () => window.api.saveSettings({ downloadOptions: S.settings.downloadOptions }),
    300
  );
}

export function setupDownloadOptions() {
  panel = createDownloadOptions(document.getElementById('dlOptions'), {
    context: 'single',
    value: S.settings.downloadOptions?.download,
    onChange: (o) => storeOptions('download', o),
  });
}

function setUrlError(key) {
  const input = document.getElementById('urlInput');
  const msg = document.getElementById('urlError');
  if (key) {
    input.setAttribute('aria-invalid', 'true');
    msg.textContent = t(key);
    msg.hidden = false;
  } else {
    input.removeAttribute('aria-invalid');
    msg.hidden = true;
  }
}

export async function fetchInfo() {
  const input = document.getElementById('urlInput');
  const checked = normalizeUrl(input.value);
  if (checked.error) {
    if (checked.error !== 'url_empty') setUrlError(checked.error);
    return;
  }
  setUrlError(null);
  input.value = checked.url;

  document.getElementById('infoCard').style.display = 'none';
  document.getElementById('playlistPanel').style.display = 'none';
  document.getElementById('optionsPanel').style.display = 'none';
  document.getElementById('loadingState').style.display = 'flex';
  document.getElementById('btnFetch').disabled = true;
  document.getElementById('btnDownload').disabled = true;

  const info = await window.api.fetchInfo(checked.url, netOptions(S.settings));

  document.getElementById('loadingState').style.display = 'none';
  document.getElementById('btnFetch').disabled = false;

  if (info.error) {
    showToast(info.error, 'error');
    return;
  }

  S.videoInfo = info;
  panel.resetExtras();

  if (info.isPlaylist) {
    populatePlaylist(info);
    panel.setContext('playlist');
    panel.setFormats([]);
    panel.setItemsMax(info.entryCount);
    document.getElementById('playlistPanel').style.display = '';
  } else {
    populateInfo(info);
    panel.setContext('single');
    panel.setFormats(info.formats || []);
    document.getElementById('infoCard').style.display = '';
  }

  document.getElementById('optionsPanel').style.display = '';
  document.getElementById('btnDownload').disabled = false;
}

function populateInfo(info) {
  document.getElementById('infoThumb').src = info.thumbnail || '';
  document.getElementById('infoTitle').textContent = info.title || 'Unknown';
  document.getElementById('infoDuration').textContent = info.duration
    ? formatDuration(info.duration)
    : '';

  const subEl = document.getElementById('infoSub');
  const parts = [];
  if (info.uploader) parts.push(escHtml(info.uploader));
  if (info.view_count) parts.push(escHtml(formatCount(info.view_count) + ' views'));
  if (info.upload_date) parts.push(escHtml(formatDate(info.upload_date)));
  subEl.innerHTML = parts.join('<span> · </span>');
}

function populatePlaylist(info) {
  document.getElementById('plThumb').src = info.thumbnail || '';
  document.getElementById('plTitle').textContent = info.title || 'Playlist';

  const parts = [];
  if (info.entryCount) parts.push(`${info.entryCount} videos`);
  if (info.uploader) parts.push(escHtml(info.uploader));
  document.getElementById('plSub').textContent = parts.join(' · ');

  const list = document.getElementById('plList');
  list.innerHTML = '';
  (info.entries || []).forEach((entry) => {
    const wrap = document.createElement('div');
    wrap.className = 'flex items-center gap-3 px-4 py-2';
    const dur = entry.duration ? formatDuration(entry.duration) : '';
    wrap.innerHTML = `
      <span class="text-muted-foreground w-6 shrink-0 text-end font-mono text-xs">${entry.index}</span>
      <div class="bg-muted relative h-[45px] w-20 shrink-0 overflow-hidden rounded-md">
        <img class="h-full w-full object-cover" src="${escHtml(entry.thumbnail || '')}" alt="" />
        ${dur ? `<span class="absolute end-1 bottom-1 rounded bg-black/75 px-1 font-mono text-[10px] text-white">${escHtml(dur)}</span>` : ''}
      </div>
      <span class="min-w-0 flex-1 truncate text-sm">${escHtml(entry.title)}</span>
    `;
    list.appendChild(wrap);
  });
}

export async function startDownload() {
  if (!S.videoInfo) return;

  const o = panel.get();
  const extras = panel.extras();
  if (extras.error) {
    showToast(t(extras.error), 'error');
    return;
  }
  const base = toRequest(o, S.settings);
  const outputDir = base.outputDir;
  const ext = fileExt(o);

  if (S.videoInfo.isPlaylist) {
    let entries = S.videoInfo.entries || [];
    if (extras.playlistItems) {
      const allowed = parseItems(extras.playlistItems);
      if (allowed.size) entries = entries.filter((e) => allowed.has(e.index));
    }
    if (!entries.length) return;

    const groupId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const sharedOpts = { ...base, customFilename: null };

    if (!base.forceOverwrite && outputDir) {
      const existChecks = await Promise.all(
        entries.map((entry) =>
          window.api
            .checkOutputExists({ outputDir, title: entry.title, ext })
            .then((p) => (p ? entry : null))
        )
      );
      const conflicting = existChecks.filter(Boolean);
      if (conflicting.length) {
        const choice = await showPlaylistOverwriteModal(conflicting.length, entries.length);
        if (choice === 'cancel') return;
        if (choice === 'skip') {
          const conflictSet = new Set(conflicting.map((e) => e.index));
          entries = entries.filter((e) => !conflictSet.has(e.index));
          if (!entries.length) return;
        }
        if (choice === 'overwrite') sharedOpts.forceOverwrite = true;
      }
    }

    const group = {
      id: groupId,
      title: S.videoInfo.title || 'Playlist',
      thumb: S.videoInfo.thumbnail || '',
      isPlaylistGroup: true,
      status: 'queued',
      percent: 0,
      doneCount: 0,
      totalCount: entries.length,
      outputDir,
    };

    const children = entries.map((entry, i) => {
      const childId = `${groupId}_${i}`;
      return {
        id: childId,
        parentId: groupId,
        title: entry.title || `Video ${entry.index}`,
        thumb: entry.thumbnail || S.videoInfo.thumbnail || '',
        fileType: ext,
        status: 'queued',
        percent: 0,
        speed: '',
        eta: '',
        outputDir,
        opts: { ...sharedOpts, url: entry.url, downloadId: childId, playlistItems: null },
      };
    });

    enqueuePlaylistGroup(group, children);
    return;
  }

  const title = extras.customFilename || S.videoInfo.title || 'download';
  let forceOverwrite = base.forceOverwrite;

  if (!forceOverwrite && outputDir) {
    const existingPath = await window.api.checkOutputExists({ outputDir, title, ext });
    if (existingPath) {
      const choice = await showOverwriteModal(existingPath.split(/[\\/]/).pop());
      if (choice === 'cancel') return;
      if (choice === 'skip') return;
      if (choice === 'overwrite') forceOverwrite = true;
    }
  }

  const downloadId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const opts = {
    ...base,
    url: S.videoInfo.webpage_url || document.getElementById('urlInput').value.trim(),
    customFilename: extras.customFilename,
    clipStart: extras.clipStart ?? null,
    clipEnd: extras.clipEnd ?? null,
    downloadId,
    forceOverwrite,
  };

  enqueueDownload({
    id: downloadId,
    title: S.videoInfo.title || 'Downloading…',
    thumb: S.videoInfo.thumbnail || '',
    fileType: ext,
    status: 'queued',
    percent: 0,
    speed: '',
    eta: '',
    outputDir,
    opts,
  });
}

export function handleCancelActive() {
  cancelActive();
}

export function wireDownloadEvents() {
  window.api.onProgress(onProgress);
  window.api.onComplete((data) => {
    if (S.cancelledIds.has(data.downloadId)) return;
    const outDir = S.queue.find((q) => q.id === data.downloadId)?.outputDir;
    onComplete(data);
    if (data.skipped) showToast(t('queue_already_downloaded'), 'info');
    else showToast('Download complete!', 'success', outDir);
  });
  window.api.onError((data) => {
    if (S.cancelledIds.has(data.downloadId)) return;
    onDlError(data);
    showToast('Download failed. Check Settings → Logs for details.', 'error');
  });
  window.api.onCancelled(onCancelled);
  window.api.onPaused(onPaused);
  window.api.onResolved(onResolved);

  document.getElementById('urlInput').addEventListener('input', () => setUrlError(null));
}

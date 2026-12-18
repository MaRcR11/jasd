import { S } from '../state.js';
import { t } from '../lib/i18n.js';
import { formatDuration, formatCount, formatDate, escHtml } from '../lib/formatters.js';
import { showOverwriteModal, showPlaylistOverwriteModal, setView } from '../components/ui.js';
import { notify } from './notify.js';
import { createDownloadOptions } from '../components/download-options.js';
import {
  splitUrls,
  urlsFromFile,
  netOptions,
  toRequest,
  fileExt,
  parseItems,
  subfolder,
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

let fetchRun = 0;

function showLoading(on) {
  document.getElementById('loadingState').style.display = on ? 'flex' : 'none';
  document.getElementById('btnFetch').disabled = on;
}

function fetchError(info) {
  const detail = info.reason ? t(`err_${info.reason}`) : info.message;
  return [t('err_fetch'), detail].filter(Boolean).join(': ');
}

export async function fetchInfo() {
  const input = document.getElementById('urlInput');
  const parsed = splitUrls(input.value);
  if (parsed.error) {
    if (parsed.error !== 'url_empty') setUrlError(parsed.error);
    return;
  }
  setUrlError(null);
  input.value = parsed.urls.join(' ');
  if (parsed.invalid) {
    notify('general', t('url_skipped').replace('{n}', parsed.invalid), 'info');
  }

  const run = ++fetchRun;
  S.videoInfo = null;
  document.getElementById('infoCard').style.display = 'none';
  document.getElementById('playlistPanel').style.display = 'none';
  document.getElementById('optionsPanel').style.display = 'none';
  document.getElementById('btnDownload').disabled = true;
  showLoading(true);

  const info =
    parsed.urls.length === 1
      ? await window.api.fetchInfo(parsed.urls[0], netOptions(S.settings))
      : await fetchBatch(parsed.urls, run);

  if (run !== fetchRun) return;
  showLoading(false);

  if (info.error) {
    notify('errors', fetchError(info), 'error');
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

// Several links are fetched a few at a time and shown like one playlist; a playlist among
// them adds all its videos.
async function fetchBatch(urls, run) {
  const results = new Array(urls.length);
  const status = document.querySelector('#loadingState [data-i18n="fetching"]');
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < urls.length && run === fetchRun) {
      const i = next++;
      results[i] = await window.api.fetchInfo(urls[i], netOptions(S.settings));
      done++;
      if (status && run === fetchRun) {
        status.textContent = `${t('fetching')} ${done} / ${urls.length}`;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, worker));
  if (status) status.textContent = t('fetching');

  const entries = [];
  const failed = [];
  results.forEach((info, i) => {
    if (!info || info.error) {
      failed.push(info || {});
      return;
    }
    const items = info.isPlaylist
      ? info.entries || []
      : [
          {
            title: info.title,
            thumbnail: info.thumbnail,
            duration: info.duration,
            url: info.webpage_url || urls[i],
          },
        ];
    for (const e of items) entries.push({ ...e, index: entries.length + 1 });
  });

  if (!entries.length) return failed[0] || { error: true };
  if (failed.length && run === fetchRun) {
    notify(
      'errors',
      `${t('batch_failed').replace('{n}', failed.length)}: ${fetchError(failed[0])}`,
      'error'
    );
  }
  // When only one link loaded it is shown as what it is.
  const loaded = results.filter((r) => r && !r.error);
  if (loaded.length === 1) return loaded[0];
  return {
    isPlaylist: true,
    isBatch: true,
    title: t('batch_title').replace('{n}', loaded.length),
    thumbnail: entries.find((e) => e.thumbnail)?.thumbnail || '',
    entries,
    entryCount: entries.length,
  };
}

// Text with links from a paste, a drop or the paste button; one line, since the field has one.
function insertLinks(text, { replace = false } = {}) {
  const input = document.getElementById('urlInput');
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return;
  if (replace) {
    input.value = clean;
  } else {
    const a = input.selectionStart ?? input.value.length;
    const b = input.selectionEnd ?? a;
    input.setRangeText(clean, a, b, 'end');
  }
  input.dispatchEvent(new Event('input'));
}

// A pasted link is fetched right away unless that is turned off in Settings; text that is not
// only links is left in the field to edit.
function fetchIfLinks() {
  if (S.settings.fetchOnPaste === false) return;
  const r = splitUrls(document.getElementById('urlInput').value);
  if (r.urls.length && !r.invalid) fetchInfo();
}

export async function pasteFromClipboard() {
  try {
    const txt = await navigator.clipboard.readText();
    if (!txt) return;
    insertLinks(txt, { replace: true });
    fetchIfLinks();
  } catch {}
}

// The drop's data is only readable during the event, so strings and files are taken first.
async function droppedText(dt) {
  const files = [...(dt.files || [])].filter(
    (f) =>
      f.size <= 1024 * 1024 &&
      (/\.(txt|url|webloc|m3u8?|csv)$/i.test(f.name) || f.type.startsWith('text/'))
  );
  const uris = dt.getData('text/uri-list');
  const plain = dt.getData('text/plain');
  const parts = [];
  for (const file of files) {
    try {
      parts.push(urlsFromFile(file.name, await file.text()));
    } catch {}
  }
  if (!parts.length) parts.push(uris ? urlsFromFile('drop.m3u', uris) : plain);
  return parts.join('\n');
}

// Links or link files dropped anywhere on the window open on the Download page and are fetched.
function setupDrop() {
  const zone = document.getElementById('dropZone');
  let timer = null;
  const hide = () => {
    clearTimeout(timer);
    zone.hidden = true;
  };
  const accepts = (e) =>
    [...(e.dataTransfer?.types || [])].some((x) =>
      ['Files', 'text/uri-list', 'text/plain'].includes(x)
    );
  // Text dragged within a field is a normal edit, not a drop of links.
  const inField = (e) => e.target instanceof Element && e.target.closest('input, textarea');
  const dialogOpen = () => !!document.querySelector('.dialog-root:not([hidden])');

  // dragover repeats while the pointer is over the window, so the zone hides shortly after
  // it stops; counting dragenter and dragleave gets out of step with nested elements.
  const show = (e) => {
    if (!accepts(e) || (zone.hidden && (inField(e) || dialogOpen()))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    zone.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(hide, 250);
  };
  document.addEventListener('dragenter', show);
  document.addEventListener('dragover', show);
  document.addEventListener('drop', async (e) => {
    if (zone.hidden) return;
    e.preventDefault();
    hide();
    const text = await droppedText(e.dataTransfer);
    const r = splitUrls(text);
    if (!r.urls.length) {
      notify('general', t('drop_no_links'), 'info');
      return;
    }
    setView('download');
    insertLinks(r.urls.join(' '), { replace: true });
    fetchInfo();
  });
  window.addEventListener('blur', hide);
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
  if (info.entryCount) parts.push(t('pl_count').replace('{n}', info.entryCount));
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
    notify('errors', t(extras.error), 'error');
    return;
  }
  const base = toRequest(o, S.settings);
  let outputDir = base.outputDir;
  const ext = fileExt(o);

  if (S.videoInfo.isPlaylist) {
    // Several pasted links are no playlist of their own, so they stay in the output folder.
    if (S.settings.folderPerPlaylist && !S.videoInfo.isBatch) {
      outputDir = subfolder(outputDir, S.videoInfo.title);
    }
    let entries = S.videoInfo.entries || [];
    if (extras.playlistItems) {
      const allowed = parseItems(extras.playlistItems);
      if (allowed.size) entries = entries.filter((e) => allowed.has(e.index));
    }
    if (!entries.length) return;

    const groupId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const sharedOpts = { ...base, outputDir, customFilename: null };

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
    onComplete(data);
  });
  window.api.onError((data) => {
    if (S.cancelledIds.has(data.downloadId)) return;
    onDlError(data);
  });
  window.api.onCancelled(onCancelled);
  window.api.onPaused(onPaused);
  window.api.onResolved(onResolved);

  const input = document.getElementById('urlInput');
  input.addEventListener('input', () => setUrlError(null));
  input.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text');
    if (!text) return;
    e.preventDefault();
    insertLinks(text);
    fetchIfLinks();
  });
  setupDrop();
}

import { S } from '../state.js';
import { t } from '../lib/i18n.js';
import { escHtml } from '../lib/formatters.js';
import { icon } from '../lib/icons.js';
import {
  detectFormat,
  parseTrackList,
  addTrack,
  removeLine,
  insertLine,
  serializeTrackList,
  searchQuery,
  trackFilename,
} from '../lib/tracklist.js';
import {
  showToast,
  showOverwriteModal,
  showPlaylistOverwriteModal,
  setView,
} from '../components/ui.js';
import { enqueueDownload, enqueuePlaylistGroup } from './queue.js';

const PAGE = 200;
const NEW_SECTION = '\u0000new';
const AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'opus', 'flac', 'wav'];
const VIDEO_FORMATS = ['mp4', 'mkv', 'webm', 'mov'];

const T = {
  file: null, // { name, path, mtime }
  list: null,
  query: '',
  open: new Set(),
  shown: new Map(),
  selected: new Set(),
  audioOnly: true,
  saving: Promise.resolve(),
};

const $ = (id) => document.getElementById(id);

// ─── Loading ───

function setFile(res) {
  if (!res || res.error) {
    if (res?.error) showToast(res.error, 'error');
    return false;
  }
  T.file = { name: res.name, path: res.path, mtime: res.mtime };
  T.list = parseTrackList(res.text, detectFormat(res.name));
  T.selected.clear();
  T.shown.clear();
  render();
  return true;
}

export async function loadTrackList() {
  const res = await window.api.trackListLoad();
  if (res?.missing) {
    $('tlMissing').textContent = `${t('tl_missing')}: ${res.path}`;
    $('tlMissing').style.display = '';
    return render();
  }
  if (!setFile(res)) render();
}

// Edits run one after another on the latest list, so quick clicks never undo each other.
function edit(change) {
  T.saving = T.saving.then(async () => {
    if (!T.list) return false;
    const next = change(T.list);
    if (!next) return false;
    const res = await window.api.trackListSave(serializeTrackList(next.list), T.file.mtime);
    if (res?.conflict) {
      showToast(t('tl_conflict'), 'error', { label: t('tl_reload'), onClick: reload });
      return false;
    }
    if (res?.error) {
      showToast(res.error, 'error');
      return false;
    }
    T.file.mtime = res.mtime;
    T.list = next.list;
    next.shift?.();
    render();
    next.done?.();
    return true;
  });
  return T.saving;
}

// Finds a line again after earlier edits may have moved it.
function locate(list, index, text) {
  if (list.raw[index] === text) return index;
  let best = -1;
  list.raw.forEach((l, i) => {
    if (l === text && (best < 0 || Math.abs(i - index) < Math.abs(best - index))) best = i;
  });
  return best;
}

async function reload() {
  setFile(await window.api.trackListReload());
}

// ─── Editing ───

function shiftSelection(from, by) {
  T.selected = new Set(
    [...T.selected].flatMap((i) => (by < 0 && i === from ? [] : [i >= from ? i + by : i]))
  );
}

async function addFromForm(e) {
  e.preventDefault();
  const artist = $('tlArtist').value.trim();
  const title = $('tlTitle').value.trim();
  const year = $('tlYear').value.trim();
  let section = $('tlSection').value;
  if (section === NEW_SECTION) section = $('tlNewSection').value.trim();
  if (!artist || !title || (year && !/^\d{4}$/.test(year))) return;

  T.open.add(section);
  const ok = await edit((list) => {
    const next = addTrack(list, { artist, title, year, section });
    return { list: next, shift: () => shiftSelection(next.inserted, 1) };
  });
  if (ok) {
    $('tlArtist').value = '';
    $('tlTitle').value = '';
    $('tlYear').value = '';
    if ($('tlSection').value === NEW_SECTION) {
      $('tlNewSection').value = '';
      $('tlNewSection').style.display = 'none';
    }
    fillSections(section);
    $('tlArtist').focus();
    showToast(t('tl_added'), 'success');
  }
}

function deleteLine(index) {
  const text = T.list.raw[index];
  edit((list) => {
    const at = locate(list, index, text);
    if (at < 0) return null;
    return {
      list: removeLine(list, at),
      shift: () => shiftSelection(at, -1),
      done: () =>
        showToast(t('tl_deleted'), 'info', {
          label: t('tl_undo'),
          onClick: () =>
            edit((cur) => ({
              list: insertLine(cur, Math.min(at, cur.raw.length), text),
              shift: () => shiftSelection(at, 1),
            })),
        }),
    };
  });
}

// ─── Downloading ───

function formatOptions() {
  const sel = $('tlFormat');
  const list = T.audioOnly ? AUDIO_FORMATS : VIDEO_FORMATS;
  const prev = S.settings[T.audioOnly ? 'listAudioFormat' : 'listVideoFormat'];
  sel.innerHTML = list.map((f) => `<option value="${f}">${f.toUpperCase()}</option>`).join('');
  sel.value = list.includes(prev) ? prev : list[0];
}

function setMode(audioOnly) {
  T.audioOnly = audioOnly;
  $('tlModeAudio').classList.toggle('active', audioOnly);
  $('tlModeVideo').classList.toggle('active', !audioOnly);
  formatOptions();
}

async function download(tracks) {
  if (!tracks.length) return;
  const outputDir = S.settings.outputDir || '';
  const ext = $('tlFormat').value;
  const audioOnly = T.audioOnly;
  let forceOverwrite = !!S.settings.alwaysOverwrite;

  if (!forceOverwrite && outputDir) {
    const hits = await Promise.all(
      tracks.map((tr) =>
        window.api.checkOutputExists({ outputDir, title: trackFilename(tr), ext }).then((p) => p)
      )
    );
    const conflicts = hits.filter(Boolean);
    if (conflicts.length) {
      const choice =
        tracks.length === 1
          ? await showOverwriteModal(conflicts[0].split(/[\\/]/).pop())
          : await showPlaylistOverwriteModal(conflicts.length, tracks.length);
      if (choice === 'cancel') return;
      if (choice === 'skip') tracks = tracks.filter((_, i) => !hits[i]);
      if (choice === 'overwrite') forceOverwrite = true;
      if (!tracks.length) return;
    }
  }

  const baseId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const shared = {
    outputDir,
    formatId: null,
    audioOnly,
    audioFormat: audioOnly ? ext : 'mp3',
    audioQuality: '0',
    videoAudioQuality: '0',
    preferOpus: !!S.settings.preferOpus,
    embedThumbnail: $('chkThumb')?.checked ?? true,
    addMetadata: $('chkMeta')?.checked ?? true,
    writeSubs: false,
    rateLimit: null,
    playlistItems: null,
    container: audioOnly ? 'mp4' : ext,
    forceOverwrite,
    noCheckCertificate: !!S.settings.noCheckCertificate,
    proxy: S.settings.proxy || '',
  };
  const item = (tr, id, parentId) => ({
    id,
    ...(parentId ? { parentId } : {}),
    title: searchQuery(tr),
    thumb: '',
    fileType: ext,
    status: 'queued',
    percent: 0,
    speed: '',
    eta: '',
    outputDir,
    opts: {
      ...shared,
      url: `ytsearch1:${searchQuery(tr)}`,
      customFilename: trackFilename(tr),
      downloadId: id,
    },
  });

  if (tracks.length === 1) {
    enqueueDownload(item(tracks[0], baseId));
  } else {
    const sections = new Set(tracks.map((tr) => tr.section));
    const name = sections.size === 1 && [...sections][0] ? [...sections][0] : T.file.name;
    enqueuePlaylistGroup(
      {
        id: baseId,
        title: `${name} (${tracks.length})`,
        thumb: '',
        isPlaylistGroup: true,
        status: 'queued',
        percent: 0,
        doneCount: 0,
        totalCount: tracks.length,
        outputDir,
      },
      tracks.map((tr, i) => item(tr, `${baseId}_${i}`, baseId))
    );
  }
  showToast(t('tl_queued').replace('{n}', tracks.length), 'success', {
    label: t('nav_queue'),
    onClick: () => setView('queue'),
  });
}

// ─── Rendering ───

function matches(line, q) {
  if (!q) return true;
  const hay = line.type === 'track' ? `${line.artist} ${line.title} ${line.year}` : line.text;
  return hay.toLowerCase().includes(q);
}

function groups() {
  const q = T.query.toLowerCase();
  const map = new Map(T.list.sections.map((s) => [s, []]));
  for (const line of T.list.lines) {
    if (line.type !== 'track' && line.type !== 'note') continue;
    if (!matches(line, q)) continue;
    const key = line.section || '';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(line);
  }
  return [...map.entries()].filter(([, lines]) => lines.length || !q);
}

function rowHtml(line) {
  const del = `<button class="btn btn-ghost btn-icon hover:text-destructive h-8 w-8" data-act="delete" data-i="${line.index}" title="${escHtml(t('tl_delete'))}">${icon('trash-2')}</button>`;
  if (line.type === 'note') {
    return `<div class="group flex min-h-11 items-center gap-3 px-4 py-1.5">
      <span class="w-4 shrink-0"></span>
      <span class="text-muted-foreground min-w-0 flex-1 truncate text-sm italic">${escHtml(line.text.trim())}</span>
      <div class="flex shrink-0 opacity-0 group-hover:opacity-100">${del}</div>
    </div>`;
  }
  const checked = T.selected.has(line.index) ? 'checked' : '';
  return `<div class="group flex min-h-11 items-center gap-3 px-4 py-1.5">
    <input type="checkbox" class="checkbox" data-act="select" data-i="${line.index}" ${checked} />
    <div class="min-w-0 flex-1 truncate text-sm"><span class="font-medium">${escHtml(line.artist)}</span><span class="text-muted-foreground"> – </span>${escHtml(line.title)}</div>
    ${line.year ? `<span class="text-muted-foreground shrink-0 font-mono text-xs">${escHtml(line.year)}</span>` : ''}
    <div class="flex shrink-0 opacity-0 group-hover:opacity-100">
      <button class="btn btn-ghost btn-icon h-8 w-8" data-act="download" data-i="${line.index}" title="${escHtml(t('tl_download_one'))}">${icon('download')}</button>
      ${del}
    </div>
  </div>`;
}

function sectionHtml(name, lines) {
  const open = !!T.query || T.open.has(name);
  const tracks = lines.filter((l) => l.type === 'track');
  const sel = tracks.filter((l) => T.selected.has(l.index)).length;
  const state = sel === 0 ? '' : sel === tracks.length ? 'checked' : 'data-mixed="1"';
  const limit = T.shown.get(name) || PAGE;
  const body = open
    ? `<div class="divide-border border-border divide-y border-t">${lines
        .slice(0, limit)
        .map(rowHtml)
        .join('')}</div>${
        lines.length > limit
          ? `<div class="border-border border-t p-2 text-center"><button class="btn btn-ghost btn-sm" data-act="more" data-s="${escHtml(name)}">${escHtml(
              t('tl_show_more').replace('{n}', lines.length - limit)
            )}</button></div>`
          : ''
      }`
    : '';
  return `<div class="card overflow-hidden" data-section="${escHtml(name)}">
    <div class="flex items-center gap-3 px-4 py-3">
      <input type="checkbox" class="checkbox" data-act="select-section" data-s="${escHtml(name)}" ${state} ${tracks.length ? '' : 'disabled'} />
      <button class="flex min-w-0 flex-1 items-center gap-2 text-start" data-act="toggle" data-s="${escHtml(name)}">
        ${icon('chevron-down', `h-4 w-4 shrink-0 transition-transform duration-200 ${open ? '' : '-rotate-90'}`)}
        <span class="truncate text-sm font-semibold">${escHtml(name || t('tl_unsorted'))}</span>
        <span class="badge badge-secondary shrink-0">${tracks.length}</span>
      </button>
      <button class="btn btn-ghost btn-icon h-8 w-8" data-act="download-section" data-s="${escHtml(name)}" title="${escHtml(t('tl_download_section'))}" ${tracks.length ? '' : 'disabled'}>${icon('download')}</button>
    </div>
    ${body}
  </div>`;
}

function fillSections(keep) {
  const sel = $('tlSection');
  const names = [...(T.list?.sections || [])];
  if (!names.length) names.push('');
  sel.innerHTML =
    names
      .map((s) => `<option value="${escHtml(s)}">${escHtml(s || t('tl_unsorted'))}</option>`)
      .join('') + `<option value="${NEW_SECTION}">${escHtml(t('tl_new_section'))}…</option>`;
  const value = keep ?? sel.dataset.value;
  sel.value = names.includes(value) ? value : names[0];
  $('tlNewSection').style.display = sel.value === NEW_SECTION ? '' : 'none';
}

function updateDownloadButton() {
  const n = T.selected.size;
  $('tlDownloadLabel').textContent = t('tl_download_selected').replace('{n}', n);
  $('btnTlDownload').disabled = n === 0;
}

export function render() {
  const linked = !!T.list;
  $('tlEmpty').style.display = linked ? 'none' : '';
  $('tlLinked').style.display = linked ? '' : 'none';
  $('tlActions').style.display = linked ? '' : 'none';
  if (!linked) return;
  $('tlMissing').style.display = 'none';
  $('tlFileName').textContent = T.file.name;
  $('tlFileName').title = T.file.path;

  const all = groups();
  const trackCount = T.list.lines.filter((l) => l.type === 'track').length;
  $('tlStats').textContent = t('tl_stats')
    .replace('{tracks}', trackCount)
    .replace('{sections}', T.list.sections.filter(Boolean).length);
  $('tlSections').innerHTML = all.map(([name, lines]) => sectionHtml(name, lines)).join('');
  $('tlSections')
    .querySelectorAll('[data-mixed]')
    .forEach((el) => (el.indeterminate = true));
  $('tlNoResults').style.display = all.length ? 'none' : '';
  if (!document.activeElement || !$('tlAddForm').contains(document.activeElement)) fillSections();
  updateDownloadButton();
}

// ─── Wiring ───

export function setupTrackList() {
  $('btnTlOpen').onclick = async () => setFile(await window.api.trackListOpen());
  $('btnTlCreate').onclick = async () => setFile(await window.api.trackListCreate());
  $('btnTlReload').onclick = reload;
  $('btnTlUnlink').onclick = async () => {
    await window.api.trackListUnlink();
    T.file = null;
    T.list = null;
    render();
  };

  $('tlAddForm').addEventListener('submit', addFromForm);
  $('tlSection').addEventListener('change', (e) => {
    e.target.dataset.value = e.target.value;
    const isNew = e.target.value === NEW_SECTION;
    $('tlNewSection').style.display = isNew ? '' : 'none';
    $('tlNewSection').required = isNew;
    if (isNew) $('tlNewSection').focus();
  });

  let searchTimer = null;
  $('tlSearch').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      T.query = e.target.value.trim();
      T.shown.clear();
      render();
    }, 150);
  });

  $('tlModeAudio').onclick = () => setMode(true);
  $('tlModeVideo').onclick = () => setMode(false);
  $('tlFormat').addEventListener('change', (e) => {
    const key = T.audioOnly ? 'listAudioFormat' : 'listVideoFormat';
    S.settings[key] = e.target.value;
    window.api.saveSettings({ [key]: e.target.value });
  });
  formatOptions();
  document.addEventListener('jasd:lang', render);

  $('btnTlDownload').onclick = () => {
    const tracks = T.list.lines.filter((l) => l.type === 'track' && T.selected.has(l.index));
    T.selected.clear();
    render();
    download(tracks);
  };

  $('tlSections').addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const index = Number(el.dataset.i);
    const section = el.dataset.s;
    if (act === 'toggle') {
      if (T.open.has(section)) T.open.delete(section);
      else T.open.add(section);
      render();
    } else if (act === 'more') {
      T.shown.set(section, (T.shown.get(section) || PAGE) + PAGE * 5);
      render();
    } else if (act === 'select') {
      if (el.checked) T.selected.add(index);
      else T.selected.delete(index);
      render();
    } else if (act === 'select-section') {
      const tracks = groups()
        .find(([n]) => n === section)?.[1]
        .filter((l) => l.type === 'track');
      const all = tracks.every((l) => T.selected.has(l.index));
      tracks.forEach((l) => (all ? T.selected.delete(l.index) : T.selected.add(l.index)));
      render();
    } else if (act === 'download') {
      download([T.list.lines[index]]);
    } else if (act === 'download-section') {
      const tracks = groups()
        .find(([n]) => n === section)?.[1]
        .filter((l) => l.type === 'track');
      download(tracks || []);
    } else if (act === 'delete') {
      deleteLine(index);
    }
  });
}

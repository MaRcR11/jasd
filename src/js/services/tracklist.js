import { S } from '../state.js';
import { t } from '../lib/i18n.js';
import { escHtml } from '../lib/formatters.js';
import { icon } from '../lib/icons.js';
import {
  detectFormat,
  parseTrackList,
  addTrack,
  updateTrack,
  removeLines,
  insertLines,
  serializeTrackList,
  buildListText,
  searchQuery,
  trackFilename,
} from '../lib/tracklist.js';
import { isImportFormat, parseImport } from '../lib/importers.js';
import { compileFilters, compareBy, nextSort, sortedIndex } from '../lib/filters.js';
import {
  showOverwriteModal,
  showPlaylistOverwriteModal,
  setView,
  openDialog,
  closeDialog,
  isDialogOpen,
} from '../components/ui.js';
import { createFilterBar, closeLayer, isLayerOpen } from '../components/filterbar.js';
import { createDownloadOptions } from '../components/download-options.js';
import { LIST_DEFAULTS, toRequest, fileExt, subfolder } from '../lib/download-options.js';
import { enqueueDownload, enqueuePlaylistGroup } from './queue.js';
import { storeOptions } from './download.js';
import { notify } from './notify.js';

const NEW_SECTION = '\u0000new';
const AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'opus', 'flac', 'wav'];
let listOptions = null;
const VIEW_KEY = 'jasd.lists.view';

// Lists at or below this render every row; above it only the rows in view are drawn.
const VIRTUALIZE_AFTER = 100;
const ESTIMATED_ROW_HEIGHT = 45;
const OVERSCAN_ROWS = 12;

const COLUMNS = [
  { id: 'have', label: '', width: '40px', fixed: true },
  { id: 'artist', label: 'tl_artist', width: '28%' },
  { id: 'title', label: 'tl_title', width: '34%' },
  { id: 'album', label: 'tl_album', width: '20%', optional: true },
  { id: 'year', label: 'tl_year', width: '88px' },
  { id: 'section', label: 'tl_section', width: '20%' },
];

const T = {
  file: null, // { name, path, mtime }
  list: null,
  version: 0,
  filters: {},
  search: '',
  sort: { by: 'position', dir: 'asc' },
  selected: new Set(), // line ids
  allMatching: false,
  saving: Promise.resolve(),
  editing: null, // id of the track in the dialog, null when adding
  rows: [], // the tracks shown, in order
  rowHeight: ESTIMATED_ROW_HEIGHT,
  windowStart: -1,
  windowEnd: -1,
  have: new Set(), // ids of tracks with a file in the output folder
  haveKey: '',
};

// Caches: tracks in file order, the sorted order, the filtered rows, value lists.
const C = {
  tracks: null,
  sorted: null, // { version, by, dir, rows }
  view: null, // { key, rows }
  values: new Map(),
};

const $ = (id) => document.getElementById(id);
let bar = null;

// ─── View state (kept between sessions) ───

function loadView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) || '{}');
    if (v.filters && typeof v.filters === 'object') T.filters = v.filters;
    if (typeof v.search === 'string') T.search = v.search;
    if (v.sort?.by) T.sort = { by: v.sort.by, dir: v.sort.dir === 'desc' ? 'desc' : 'asc' };
  } catch {
    // ignore a broken entry
  }
}

function saveView() {
  localStorage.setItem(
    VIEW_KEY,
    JSON.stringify({ filters: T.filters, search: T.search, sort: T.sort })
  );
}

// ─── Fields ───

// The album column shows when the file has one, or when imported tracks carry albums.
let albums = { version: -1, has: false };
function hasAlbums() {
  if (albums.version !== T.version) {
    const has =
      !!T.list &&
      ((T.list.format === 'csv' && T.list.columns?.album !== undefined) ||
        tracks().some((l) => l.album));
    albums = { version: T.version, has };
  }
  return albums.has;
}

function uniqueValues(id) {
  const key = `${T.version}:${id}`;
  if (!C.values.has(key)) {
    C.values.clear();
    const set = new Set();
    for (const l of tracks()) if (l[id]) set.add(l[id]);
    C.values.set(
      key,
      [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    );
  }
  return C.values.get(key);
}

function fields() {
  const out = [
    {
      id: 'artist',
      kind: 'text',
      key: 'artist',
      opKey: 'artist_op',
      list: true,
      icon: 'user',
      label: () => t('tl_artist'),
      options: () => uniqueValues('artist'),
    },
    {
      id: 'title',
      kind: 'text',
      key: 'title',
      opKey: 'title_op',
      icon: 'music',
      label: () => t('tl_title'),
    },
  ];
  if (hasAlbums()) {
    out.push({
      id: 'album',
      kind: 'text',
      key: 'album',
      opKey: 'album_op',
      list: true,
      icon: 'disc-3',
      label: () => t('tl_album'),
      options: () => uniqueValues('album'),
    });
  }
  out.push(
    {
      id: 'year',
      kind: 'range',
      fromKey: 'year_from',
      toKey: 'year_to',
      opKey: 'year_op',
      nullable: true,
      icon: 'calendar',
      label: () => t('tl_year'),
    },
    {
      id: 'section',
      kind: 'select',
      key: 'section',
      opKey: 'section_op',
      nullable: true,
      icon: 'folder',
      label: () => t('tl_section'),
      options: () => (T.list?.sections || []).filter(Boolean),
    }
  );
  return out;
}

// The status column only shows once a track of the list has a file.
function columns() {
  const albums = hasAlbums();
  const have = T.have.size > 0;
  return COLUMNS.filter((c) => (c.id === 'have' ? have : !c.optional || albums));
}

function sortOptions() {
  return [
    { value: 'position', label: t('sort_position') },
    ...columns()
      .filter((c) => !c.fixed)
      .map((c) => ({ value: c.id, label: t(c.label) })),
  ];
}

// ─── Rows ───

function tracks() {
  if (!C.tracks || C.tracks.version !== T.version) {
    C.tracks = {
      version: T.version,
      rows: T.list ? T.list.lines.filter((l) => l.type === 'track') : [],
    };
  }
  return C.tracks.rows;
}

function sortedTracks() {
  const { by, dir } = T.sort;
  if (by === 'position') return dir === 'asc' ? tracks() : [...tracks()].reverse();
  const s = C.sorted;
  if (s && s.version === T.version && s.by === by && s.dir === dir) return s.rows;
  C.sorted = { version: T.version, by, dir, rows: [...tracks()].sort(compareBy(by, dir)) };
  return C.sorted.rows;
}

// After an edit the sorted order is carried over instead of sorting again: kept tracks
// keep their order, new ones are put in place.
function rebaseSorted(prevVersion, added) {
  const s = C.sorted;
  if (!s || s.version !== prevVersion) return;
  const byId = new Map(tracks().map((l) => [l.id, l]));
  const moved = new Set(added);
  const rows = [];
  for (const l of s.rows) {
    const cur = byId.get(l.id);
    if (cur && !moved.has(l.id)) rows.push(cur);
  }
  const cmp = compareBy(s.by, s.dir);
  for (const id of added) {
    const l = byId.get(id);
    if (l) rows.splice(sortedIndex(rows, l, cmp), 0, l);
  }
  // Rows that were renumbered compare by their new index; the order stays valid.
  C.sorted = { ...s, version: T.version, rows };
}

function computeRows() {
  const key = `${T.version}|${T.sort.by}|${T.sort.dir}|${T.search}|${JSON.stringify(T.filters)}`;
  if (C.view?.key === key) return C.view.rows;
  const all = sortedTracks();
  const test = compileFilters(fields(), T.filters, T.search);
  const rows = test ? all.filter(test) : all;
  C.view = { key, rows };
  return rows;
}

function filtered() {
  return !!T.search.trim() || Object.keys(T.filters).length > 0;
}

function selectedTracks() {
  if (T.allMatching) return T.rows;
  if (!T.selected.size) return [];
  return tracks().filter((l) => T.selected.has(l.id));
}

function selectionCount() {
  return T.allMatching ? T.rows.length : T.selected.size;
}

// ─── Loading ───

function parse(text, name, prev) {
  const format = detectFormat(name, text);
  if (isImportFormat(format)) return parseImport(text, format);
  return parseTrackList(text, format, prev);
}

function setFile(res, { keepView = false } = {}) {
  if (!res || res.error) {
    if (res?.error) notify('errors', res.error, 'error');
    return false;
  }
  const same = keepView && T.file?.path === res.path;
  const prev = same ? T.list : null;
  T.file = { name: res.name, path: res.path, mtime: res.mtime };
  T.list = parse(res.text, res.name, prev);
  T.version++;
  if (same) {
    // Ids of unchanged lines survive a reload, so the selection does too.
    const ids = new Set(tracks().map((l) => l.id));
    T.selected = new Set([...T.selected].filter((id) => ids.has(id)));
  } else {
    T.selected.clear();
    T.allMatching = false;
    $('tlScroll').scrollTop = 0;
  }
  $('tlMissing').style.display = 'none';
  render();
  return true;
}

export async function loadTrackList() {
  const res = await window.api.trackListLoad();
  if (res?.missing) return showMissing(res.path);
  if (!setFile(res)) render();
}

function showMissing(filePath) {
  T.list = null;
  T.version++;
  $('tlMissing').textContent = `${t('tl_missing')}: ${filePath}`;
  $('tlMissing').style.display = '';
  render();
}

async function reload() {
  setFile(await window.api.trackListReload(), { keepView: true });
}

// The file changed outside the app: show it once pending saves are done.
function onExternalChange(res) {
  T.saving = T.saving.then(() => {
    if (res?.missing) return showMissing(res.path);
    if (!T.file || res.path !== T.file.path) return;
    setFile(res, { keepView: true });
  });
}

// ─── Editing ───

// Edits run one after another on the latest list, so quick clicks never undo each other.
function edit(change) {
  T.saving = T.saving.then(async () => {
    if (!T.list || T.list.readOnly) return false;
    const next = change(T.list);
    if (!next) return false;
    const res = await window.api.trackListSave(serializeTrackList(next.list), T.file.mtime);
    if (res?.conflict) {
      notify('errors', t('tl_conflict'), 'error', { label: t('tl_reload'), onClick: reload });
      return false;
    }
    if (res?.error) {
      notify('errors', res.error, 'error');
      return false;
    }
    const prevVersion = T.version;
    T.file.mtime = res.mtime;
    T.list = next.list;
    T.version++;
    rebaseSorted(prevVersion, next.added || []);
    render();
    next.done?.();
    return true;
  });
  return T.saving;
}

function deleteTracks(lines) {
  if (!lines.length) return;
  const ids = new Set(lines.map((l) => l.id));
  edit((list) => {
    const removed = list.lines.filter((l) => ids.has(l.id));
    if (!removed.length) return null;
    const entries = removed.map((l) => ({ index: l.index, text: l.text }));
    return {
      list: removeLines(
        list,
        removed.map((l) => l.index)
      ),
      done: () => {
        T.selected = new Set([...T.selected].filter((id) => !ids.has(id)));
        T.allMatching = false;
        render();
        notify(
          'lists',
          removed.length === 1 ? t('tl_deleted') : t('tl_deleted_n').replace('{n}', removed.length),
          'info',
          {
            label: t('tl_undo'),
            onClick: () =>
              edit((cur) => {
                const max = cur.lines.length;
                const back = insertLines(
                  cur,
                  entries.map((e, i) => ({ index: Math.min(e.index, max + i), text: e.text }))
                );
                const known = new Set(cur.lines.map((l) => l.id));
                return {
                  list: back,
                  added: back.lines.filter((l) => !known.has(l.id)).map((l) => l.id),
                };
              }),
          }
        );
      },
    };
  });
}

function confirmDelete() {
  const lines = selectedTracks();
  if (!lines.length || T.list?.readOnly) return;
  const root = $('tlDeleteDialog');
  $('tlDeleteMsg').textContent = t('tl_delete_confirm').replace('{n}', lines.length);
  openDialog(root);
  $('btnTlDeleteConfirm').onclick = () => {
    closeDialog(root);
    deleteTracks(lines);
  };
  $('btnTlDeleteConfirm').focus();
}

function fillSections(keep) {
  const sel = $('tlSection');
  const names = [...(T.list?.sections || [])];
  if (!names.includes('')) names.unshift('');
  sel.innerHTML =
    names
      .map((s) => `<option value="${escHtml(s)}">${escHtml(s || t('tl_unsorted'))}</option>`)
      .join('') + `<option value="${NEW_SECTION}">${escHtml(t('tl_new_section'))}…</option>`;
  sel.value = names.includes(keep) ? keep : names.length > 1 ? names[1] : '';
  $('tlNewSection').style.display = 'none';
}

// One dialog adds tracks and edits them; T.editing is the id of the track being edited.
function openTrackDialog(line = null) {
  if (!T.list || T.list.readOnly) return;
  T.editing = line ? line.id : null;
  $('tlDialogTitle').textContent = t(line ? 'tl_edit_track' : 'tl_add_track');
  $('tlDialogSubmit').textContent = t(line ? 'tl_save' : 'tl_add');
  const keep = line ? line.section : $('tlSection').value;
  fillSections(keep && keep !== NEW_SECTION ? keep : undefined);
  if (line) $('tlSection').value = line.section;
  $('tlArtist').value = line?.artist ?? '';
  $('tlTitle').value = line?.title ?? '';
  $('tlAlbum').value = line?.album ?? '';
  $('tlYear').value = line?.year ?? '';
  $('tlNewSection').value = '';
  $('tlAlbumRow').style.display =
    T.list.format === 'csv' && T.list.columns?.album !== undefined ? '' : 'none';
  openDialog($('tlAddDialog'));
  $('tlArtist').focus();
}

const openAdd = () => openTrackDialog();

function openEdit() {
  const lines = selectedTracks();
  if (lines.length === 1) openTrackDialog(lines[0]);
}

async function addFromForm(e) {
  e.preventDefault();
  const artist = $('tlArtist').value.trim();
  const title = $('tlTitle').value.trim();
  const album = $('tlAlbum').value.trim();
  const year = $('tlYear').value.trim();
  let section = $('tlSection').value;
  if (section === NEW_SECTION) section = $('tlNewSection').value.trim();
  if (!artist || !title || (year && !/^\d{4}$/.test(year))) return;

  const editing = T.editing;
  const ok = await edit((list) => {
    if (editing === null) {
      const next = addTrack(list, { artist, title, album, year, section });
      return { list: next, added: [next.lines[next.inserted].id] };
    }
    const line = list.lines.find((l) => l.id === editing);
    if (!line) return null;
    const next = updateTrack(list, line.index, { artist, title, album, year, section });
    return next && { list: next, added: [editing] };
  });
  if (ok) {
    for (const id of ['tlArtist', 'tlTitle', 'tlAlbum', 'tlYear', 'tlNewSection']) $(id).value = '';
    closeDialog($('tlAddDialog'));
    fillSections(section);
    notify('lists', t(editing === null ? 'tl_added' : 'tl_updated'), 'success');
  }
}

// An imported playlist becomes a list file the user picks.
async function saveAsList() {
  if (!T.list) return;
  const items = tracks();
  const name = (T.file?.name || 'tracks').replace(/\.[^.]+$/, '');
  const res = await window.api.trackListCreate({
    name,
    txt: buildListText(items, 'txt'),
    csv: buildListText(items, 'csv'),
  });
  if (setFile(res)) notify('lists', t('tl_saved_as'), 'success');
}

// ─── Downloading ───

// The list's own options; earlier versions only stored a file format.
function initialListOptions() {
  const saved = S.settings.downloadOptions?.lists;
  if (saved) return saved;
  const fmt = S.settings.listFormat;
  if (!fmt) return LIST_DEFAULTS;
  return AUDIO_FORMATS.includes(fmt)
    ? { ...LIST_DEFAULTS, audioFormat: fmt }
    : { ...LIST_DEFAULTS, mode: 'video', container: fmt };
}

export function setupListOptions() {
  listOptions = createDownloadOptions($('tlOptions'), {
    context: 'list',
    value: initialListOptions(),
    base: LIST_DEFAULTS,
    onChange: (o) => {
      storeOptions('lists', o);
      renderOptionsSummary();
    },
  });
  renderOptionsSummary();
}

function renderOptionsSummary() {
  const o = listOptions.get();
  const parts = [fileExt(o) === 'webm' ? 'WebM' : fileExt(o).toUpperCase()];
  if (o.mode === 'video' && typeof o.videoQuality === 'number') parts.push(`${o.videoQuality}p`);
  $('tlOptionsSummary').textContent = parts.join(' · ');
}

async function download(list) {
  let items = list;
  if (!items.length) return;
  const o = listOptions.get();
  const base = toRequest(o, S.settings);
  const outputDir = base.outputDir;
  const ext = fileExt(o);
  let forceOverwrite = base.forceOverwrite;

  if (!forceOverwrite && outputDir) {
    const hits = await Promise.all(
      items.map((tr) =>
        window.api.checkOutputExists({ outputDir: dirOf(tr), title: trackFilename(tr), ext })
      )
    );
    const conflicts = hits.filter(Boolean);
    if (conflicts.length) {
      const choice =
        items.length === 1
          ? await showOverwriteModal(conflicts[0].split(/[\\/]/).pop())
          : await showPlaylistOverwriteModal(conflicts.length, items.length);
      if (choice === 'cancel') return;
      if (choice === 'skip') items = items.filter((_, i) => !hits[i]);
      if (choice === 'overwrite') forceOverwrite = true;
      if (!items.length) return;
    }
  }

  const baseId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const shared = { ...base, forceOverwrite, playlistItems: null };
  // The list knows artist, title, album and year better than the video does.
  const meta = (tr) => ({
    artist: tr.artist || '',
    title: tr.title || '',
    album: tr.album || '',
    date: tr.year || '',
  });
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
    outputDir: dirOf(tr),
    opts: {
      ...shared,
      outputDir: dirOf(tr),
      url: `ytsearch1:${searchQuery(tr)}`,
      search: searchQuery(tr),
      customFilename: trackFilename(tr),
      meta: meta(tr),
      downloadId: id,
    },
  });

  if (items.length === 1) {
    enqueueDownload(item(items[0], baseId));
  } else {
    const sections = new Set(items.map((tr) => tr.section));
    const name = sections.size === 1 && [...sections][0] ? [...sections][0] : T.file.name;
    enqueuePlaylistGroup(
      {
        id: baseId,
        title: `${name} (${items.length})`,
        thumb: '',
        isPlaylistGroup: true,
        status: 'queued',
        percent: 0,
        doneCount: 0,
        totalCount: items.length,
        outputDir: sections.size === 1 ? dirOf(items[0]) : outputDir,
      },
      items.map((tr, i) => item(tr, `${baseId}_${i}`, baseId))
    );
  }
  notify('lists', t('tl_queued').replace('{n}', items.length), 'success', {
    label: t('nav_queue'),
    onClick: () => setView('queue'),
  });
}

// ─── Downloaded status ───

// The folder a track goes to: its section's subfolder when that is turned on.
function dirOf(track) {
  const base = S.settings.outputDir || '';
  return S.settings.folderPerSection ? subfolder(base, track.section) : base;
}

let haveTimer = null;

// Looks up which tracks already have a file in the output folder, in any format.
function scheduleHave(force = false) {
  const key = `${T.version}|${S.settings.outputDir || ''}|${!!S.settings.folderPerSection}`;
  if (!force && key === T.haveKey) return;
  T.haveKey = key;
  clearTimeout(haveTimer);
  haveTimer = setTimeout(checkHave, force ? 400 : 50);
}

async function checkHave() {
  const outputDir = S.settings.outputDir || '';
  const list = tracks();
  const version = T.version;
  // A track counts in the output folder and in its section's folder, so switching folders
  // per section on or off keeps what was downloaded before.
  const groups = new Map([[outputDir, list]]);
  if (S.settings.folderPerSection) {
    for (const tr of list) {
      const dir = dirOf(tr);
      if (dir !== outputDir) groups.set(dir, [...(groups.get(dir) || []), tr]);
    }
  }
  const next = new Set();
  if (T.list && outputDir && list.length) {
    await Promise.all(
      [...groups].map(async ([dir, items]) => {
        const found = await window.api.existingOutputs({
          outputDir: dir,
          names: items.map(trackFilename),
        });
        for (const i of found) if (items[i]) next.add(items[i].id);
      })
    );
  }
  if (version !== T.version) return;
  const same = next.size === T.have.size && [...next].every((id) => T.have.has(id));
  T.have = next;
  if (!same && T.list) {
    renderHead(columns());
    renderBody(true);
    renderStatus();
  }
}

function missingRows() {
  return T.rows.filter((l) => !T.have.has(l.id));
}

// ─── Selection ───

function toggleSelect(id) {
  if (T.allMatching) {
    // Leaving "all matching" keeps just the clicked row.
    T.allMatching = false;
    T.selected = new Set([id]);
  } else if (T.selected.has(id)) T.selected.delete(id);
  else T.selected.add(id);
  renderSelection();
}

function selectAllMatching() {
  const allShownSelected =
    T.allMatching || (T.rows.length > 0 && T.rows.every((l) => T.selected.has(l.id)));
  T.allMatching = !allShownSelected;
  if (!T.allMatching) T.selected.clear();
  renderSelection();
}

function clearSelection() {
  T.allMatching = false;
  T.selected.clear();
  renderSelection();
}

// ─── Rendering ───

const cell = (value, extra = '') =>
  `<td class="truncate px-3 py-3 ${extra}">${value ? escHtml(value) : ''}</td>`;

function rowHtml(l, cols) {
  const on = T.allMatching || T.selected.has(l.id);
  const cls = on ? 'bg-primary/10 hover:bg-primary/10' : 'hover:bg-muted/20';
  let html = `<tr class="border-border cursor-pointer border-b transition-colors ${cls}" data-id="${l.id}" aria-selected="${on}">`;
  for (const c of cols) {
    if (c.id === 'have') {
      html += T.have.has(l.id)
        ? `<td class="py-3 ps-3 text-emerald-500" title="${escHtml(t('tl_downloaded'))}">${icon('circle-check', 'h-4 w-4')}</td>`
        : '<td></td>';
    } else if (c.id === 'artist') html += cell(l.artist, 'font-medium');
    else if (c.id === 'year') html += cell(l.year, 'text-muted-foreground tabular-nums');
    else if (c.id === 'section') html += cell(l.section, 'text-muted-foreground');
    else html += cell(l[c.id]);
  }
  return html + '</tr>';
}

function renderHead(cols) {
  $('tlCols').innerHTML = cols.map((c) => `<col style="width:${c.width}" />`).join('');
  $('tlHead').innerHTML = cols
    .map((c) => {
      if (c.fixed) return '<th></th>';
      const active = T.sort.by === c.id;
      const arrow = active
        ? icon(T.sort.dir === 'asc' ? 'arrow-up' : 'arrow-down', 'text-primary h-3 w-3')
        : icon('arrow-up-down', 'h-3 w-3 opacity-0 group-hover:opacity-40');
      return `<th class="text-muted-foreground group relative truncate px-3 py-3 text-left font-medium select-none" aria-sort="${
        active ? (T.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
      }"><span class="hover:text-foreground inline-flex cursor-pointer items-center gap-1 pr-3" data-sort="${c.id}">${escHtml(
        t(c.label)
      )}${arrow}</span></th>`;
    })
    .join('');
}

// Draws the rows in view (all of them for short lists) between two spacer rows.
function renderBody(force = false) {
  const cols = columns();
  const rows = T.rows;
  const body = $('tlBody');
  if (!rows.length) {
    T.windowStart = T.windowEnd = -1;
    const none = !tracks().length;
    body.innerHTML = `<tr><td colspan="${cols.length}" class="text-muted-foreground py-16 text-center">${
      none && !filtered()
        ? `${escHtml(t('tl_none'))}${
            T.list?.readOnly
              ? ''
              : ` <button class="text-primary cursor-pointer hover:underline" data-act="add">${escHtml(t('tl_add_track'))}</button>`
          }`
        : `${escHtml(t('tl_no_match'))} <button class="text-primary cursor-pointer hover:underline" data-act="clear">${escHtml(
            t('filter_clear')
          )}</button>`
    }</td></tr>`;
    return;
  }
  let start = 0;
  let end = rows.length;
  if (rows.length > VIRTUALIZE_AFTER) {
    const scroll = $('tlScroll');
    const headH = $('tlHead').offsetHeight || 0;
    const top = Math.max(0, scroll.scrollTop - headH);
    const h = T.rowHeight;
    start = Math.max(0, Math.floor(top / h) - OVERSCAN_ROWS);
    end = Math.min(rows.length, Math.ceil((top + scroll.clientHeight) / h) + OVERSCAN_ROWS);
  }
  if (!force && start === T.windowStart && end === T.windowEnd) return;
  T.windowStart = start;
  T.windowEnd = end;
  const before = start * T.rowHeight;
  const after = (rows.length - end) * T.rowHeight;
  let html = before ? `<tr aria-hidden="true" style="height:${before}px"></tr>` : '';
  for (let i = start; i < end; i++) html += rowHtml(rows[i], cols);
  if (after) html += `<tr aria-hidden="true" style="height:${after}px"></tr>`;
  body.innerHTML = html;
  // Use the real row height from now on.
  const first = body.querySelector('tr[data-id]');
  const real = first?.offsetHeight;
  if (real && Math.abs(real - T.rowHeight) > 0.5) {
    T.rowHeight = real;
    renderBody(true);
  }
}

function renderStatus() {
  const n = selectionCount();
  $('tlStatus').textContent = T.allMatching
    ? t('tl_all_selected').replace('{total}', T.rows.length.toLocaleString())
    : t('tl_selected').replace('{n}', n.toLocaleString());
  $('btnTlDownload').disabled = n === 0;
  const missing = missingRows().length;
  $('btnTlMissing').disabled = missing === 0 || !S.settings.outputDir;
  $('tlMissingCount').textContent = missing ? `(${missing.toLocaleString()})` : '';
  $('btnTlDelete').disabled = n === 0 || !!T.list?.readOnly;
  $('btnTlEdit').disabled = n !== 1 || !!T.list?.readOnly;
  const total = tracks().length;
  const count =
    T.rows.length === total
      ? t('tl_count').replace('{n}', total.toLocaleString())
      : `${T.rows.length.toLocaleString()} / ${t('tl_count').replace('{n}', total.toLocaleString())}`;
  $('tlFooter').textContent = T.have.size
    ? `${count} · ${t('tl_have_count').replace('{n}', T.have.size.toLocaleString())}`
    : count;
}

// Only the row colours change, so the rows in view are updated in place.
function renderSelection() {
  $('tlBody')
    .querySelectorAll('tr[data-id]')
    .forEach((tr) => {
      const on = T.allMatching || T.selected.has(Number(tr.dataset.id));
      if (tr.getAttribute('aria-selected') === String(on)) return;
      tr.setAttribute('aria-selected', String(on));
      tr.classList.toggle('bg-primary/10', on);
      tr.classList.toggle('hover:bg-primary/10', on);
      tr.classList.toggle('hover:bg-muted/20', !on);
    });
  renderStatus();
}

export function render() {
  const linked = !!T.list;
  $('tlEmpty').style.display = linked ? 'none' : '';
  $('tlLinked').style.display = linked ? 'flex' : 'none';
  $('tlActions').style.display = linked || T.file ? '' : 'none';
  if (!linked) {
    $('btnTlAdd').style.display = 'none';
    $('btnTlSaveAs').style.display = 'none';
    $('tlFileName').textContent = T.file?.name || '';
    return;
  }
  const readOnly = !!T.list.readOnly;
  $('tlFileName').textContent = T.file.name;
  $('tlFileName').title = T.file.path;
  $('btnTlAdd').style.display = readOnly ? 'none' : '';
  $('btnTlSaveAs').style.display = readOnly ? '' : 'none';
  $('tlImportNote').style.display = readOnly ? '' : 'none';
  $('btnTlDelete').style.display = readOnly ? 'none' : '';
  $('btnTlEdit').style.display = readOnly ? 'none' : '';

  // A filter on a field this list doesn't have (e.g. album) is dropped.
  const ids = new Set(fields().flatMap((d) => [d.key, d.opKey, d.fromKey, d.toKey]));
  for (const k of Object.keys(T.filters)) if (!ids.has(k)) delete T.filters[k];
  if (!sortOptions().some((o) => o.value === T.sort.by)) T.sort = { by: 'position', dir: 'asc' };

  T.rows = computeRows();
  bar.render();
  renderHead(columns());
  renderBody(true);
  renderStatus();
  scheduleHave();
}

// Filters, search or sort changed: the selection stays, "all matching" follows the new rows.
function refresh() {
  saveView();
  render();
}

// ─── Wiring ───

function typing(e) {
  const el = e.target;
  return (
    el instanceof HTMLElement &&
    (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
  );
}

function onKey(e) {
  if (S.currentView !== 'lists' || !T.list || typing(e) || isLayerOpen()) return;
  if (isDialogOpen($('tlAddDialog')) || isDialogOpen($('tlDeleteDialog'))) return;
  if (document.querySelector('.dialog-root:not([hidden])')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    selectAllMatching();
  } else if ((e.key === 'F2' || e.key === 'Enter') && selectionCount() === 1) {
    e.preventDefault();
    openEdit();
  } else if (e.key === 'Escape' && selectionCount()) {
    clearSelection();
  } else if ((e.key === 'Delete' || (mod && e.key.toLowerCase() === 'x')) && selectionCount()) {
    e.preventDefault();
    confirmDelete();
  }
}

export function setupTrackList() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.outerHTML = icon(el.dataset.icon, el.dataset.iconClass || 'h-4 w-4');
  });
  loadView();

  bar = createFilterBar($('tlFilterBar'), {
    fields,
    filters: () => T.filters,
    setFilters: (next) => {
      T.filters = next;
      T.allMatching = false;
      refresh();
    },
    search: () => T.search,
    setSearch: (text) => {
      if (text === T.search) return;
      T.search = text;
      T.allMatching = false;
      refresh();
    },
    sortOptions,
    sort: () => T.sort,
    setSort: (sort) => {
      T.sort = sort;
      refresh();
    },
    placeholder: () => t('tl_search'),
  });

  $('btnTlOpen').onclick = async () => setFile(await window.api.trackListOpen());
  $('btnTlCreate').onclick = async () => setFile(await window.api.trackListCreate());
  $('btnTlUnlink').onclick = async () => {
    await window.api.trackListUnlink();
    T.file = null;
    T.list = null;
    T.version++;
    T.selected.clear();
    T.allMatching = false;
    $('tlMissing').style.display = 'none';
    closeLayer();
    render();
  };
  $('btnTlAdd').onclick = openAdd;
  $('btnTlSaveAs').onclick = saveAsList;
  window.api.onTrackListChanged?.(onExternalChange);

  $('tlAddForm').addEventListener('submit', addFromForm);
  $('tlSection').addEventListener('change', (e) => {
    const isNew = e.target.value === NEW_SECTION;
    $('tlNewSection').style.display = isNew ? '' : 'none';
    $('tlNewSection').required = isNew;
    if (isNew) $('tlNewSection').focus();
  });

  $('btnTlOptions').onclick = () => openDialog($('tlOptionsDialog'));
  document.addEventListener('jasd:lang', render);

  $('btnTlDownload').onclick = () => {
    const items = selectedTracks();
    clearSelection();
    download(items);
  };
  $('btnTlMissing').onclick = () => {
    const items = missingRows();
    clearSelection();
    download(items);
  };
  document.addEventListener('jasd:downloaded', () => scheduleHave(true));
  document.addEventListener('jasd:view', (e) => e.detail === 'lists' && scheduleHave(true));
  window.addEventListener('focus', () => S.currentView === 'lists' && scheduleHave(true));
  $('btnTlDelete').onclick = confirmDelete;
  $('btnTlEdit').onclick = openEdit;

  $('tlHead').addEventListener('click', (e) => {
    const el = e.target.closest('[data-sort]');
    if (!el) return;
    T.sort = nextSort(T.sort, el.dataset.sort);
    refresh();
  });

  const body = $('tlBody');
  body.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'clear') {
      bar.clearAll();
      T.filters = {};
      T.search = '';
      return refresh();
    }
    if (act === 'add') return openAdd();
    const tr = e.target.closest('tr[data-id]');
    if (tr) toggleSelect(Number(tr.dataset.id));
  });
  body.addEventListener('dblclick', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    window.getSelection()?.removeAllRanges();
    const line = tracks().find((l) => l.id === Number(tr.dataset.id));
    if (line) download([line]);
  });

  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (T.rows.length > VIRTUALIZE_AFTER) renderBody();
    });
  };
  $('tlScroll').addEventListener('scroll', onScroll, { passive: true });
  new ResizeObserver(onScroll).observe($('tlScroll'));
  document.addEventListener('keydown', onKey);
}

// Parses and edits track list files (plain text or CSV) without touching the
// lines that are not changed, so saving keeps the file exactly as it was.
//
// Text format:
//   ### SECTION ###            section header (any number of #, may be indented)
//   Artist - Title (Year)      a track; the year is optional, "()" is allowed
//   anything else              kept as a note
//
// CSV format: one track per row, columns found by the header row (CSV_COLUMNS
// knows the names used by common playlist exports); without a header the order
// is artist, title, year, section. Tab separated files work the same way.
//
// Every line keeps a stable id across edits, so a selection survives them.
// Edits that don't add or remove a section header are applied in place
// instead of parsing the whole file again.

const HEADER_RE = /^(\s*)(#+)\s*(.*?)\s*(#+)\s*$/;
const SEPARATORS = [' - ', ' – ', ' — '];
const YEAR_RE = /\s*\((\d{4})?\)\s*$/;
const YEAR_IN_CELL = /(?:^|\D)(\d{4})(?:\D|$)/;

// Header names per field, most specific first (exports from streaming services and
// playlist tools included); names are compared in lower case.
const CSV_COLUMNS = {
  artist: [
    'artist',
    'artist name(s)',
    'artist name',
    'artist names',
    'artists',
    'interpret',
    'künstler',
    'kuenstler',
    'band',
    'creator',
    'uploader',
  ],
  title: ['title', 'track name', 'track title', 'song name', 'titel', 'track', 'song', 'name'],
  album: ['album', 'album name', 'album title'],
  year: ['year', 'jahr', 'release date', 'album release date', 'release year', 'released'],
  section: [
    'section',
    'playlist',
    'playlist name',
    'category',
    'kategorie',
    'group',
    'gruppe',
    'genre',
  ],
};
const CSV_DEFAULT_ORDER = ['artist', 'title', 'year', 'section'];
const CSV_NEW_HEADER = ['artist', 'title', 'album', 'year', 'section'];

let nextId = 1;

export function detectFormat(fileName = '', text = '') {
  const ext = (fileName.match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase();
  if (ext === 'm3u' || ext === 'm3u8') return 'm3u';
  if (ext === 'pls') return 'pls';
  if (ext === 'xspf') return 'xspf';
  if (ext === 'json') return 'json';
  if (ext === 'xml') return /<playlist[\s>]/i.test(text.slice(0, 4096)) ? 'xspf' : 'plist';
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  // Apple Music saves playlists "as text" in a .txt with tab separated columns.
  const first = firstLine(text);
  if (/^#EXTM3U/.test(first)) return 'm3u';
  if (/^\[playlist\]/i.test(first)) return 'pls';
  if (first.includes('\t') && csvColumns(splitCsvLine(first, '\t'))) return 'csv';
  return 'txt';
}

function firstLine(text) {
  const m = text.replace(/^\uFEFF/, '').match(/^[ \t]*\S[^\r\n]*/m);
  return m ? m[0].trim() : '';
}

export function parseTrackLine(text) {
  const s = text.trim();
  let at = -1;
  let sep = '';
  for (const candidate of SEPARATORS) {
    const i = s.indexOf(candidate);
    if (i > 0 && (at < 0 || i < at)) {
      at = i;
      sep = candidate;
    }
  }
  if (at < 0) return null;
  const artist = s.slice(0, at).trim();
  let title = s.slice(at + sep.length).trim();
  let year = '';
  const m = title.match(YEAR_RE);
  if (m) {
    year = m[1] || '';
    title = title.slice(0, m.index).trim();
  }
  if (!artist || !title) return null;
  return { artist, title, year };
}

// ─── CSV helpers ───

function splitCsvLine(line, delim) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

function csvField(value, delim) {
  const v = String(value ?? '');
  return /["\r\n]/.test(v) || v.includes(delim) ? `"${v.replace(/"/g, '""')}"` : v;
}

function detectDelimiter(firstLine) {
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 1 ? counts[0][0] : ',';
}

function csvColumns(cells) {
  const names = cells.map((c) => c.toLowerCase());
  const cols = {};
  const taken = new Set();
  for (const [key, aliases] of Object.entries(CSV_COLUMNS)) {
    for (const alias of aliases) {
      const i = names.indexOf(alias);
      if (i >= 0 && !taken.has(i)) {
        cols[key] = i;
        taken.add(i);
        break;
      }
    }
  }
  return cols.artist !== undefined && cols.title !== undefined ? cols : null;
}

// ─── Lines ───

// Lower case copies the filters and the search compare against, made once per line.
function keys(line) {
  const a = line.artist.toLowerCase();
  const t = line.title.toLowerCase();
  const b = (line.album || '').toLowerCase();
  const s = line.section.toLowerCase();
  line.k = { a, t, b, s, h: `${a}\n${t}\n${b}\n${line.year}\n${s}` };
  return line;
}

// A track that comes from an imported playlist rather than a line of a list file.
export function makeTrack({ artist = '', title = '', album = '', year = '', section = '' }, index) {
  const text = artist ? `${artist} - ${title}` : title;
  const y = String(year || '').match(YEAR_IN_CELL)?.[1] || '';
  return keys({ id: nextId++, index, type: 'track', text, artist, title, album, year: y, section });
}

function makeLine(list, text, index, section) {
  const id = nextId++;
  if (list.format === 'csv') {
    if (index < list.start) return { id, index, type: 'meta', text };
    if (!text.trim()) return { id, index, type: 'blank', text, section: '' };
    const cells = splitCsvLine(text, list.delim);
    const get = (k) => (list.columns[k] !== undefined ? cells[list.columns[k]] || '' : '');
    const artist = get('artist');
    const title = get('title');
    const sec = get('section');
    if (!artist || !title) return { id, index, type: 'note', text, section: sec };
    const year = get('year').match(YEAR_IN_CELL)?.[1] || '';
    const line = { id, index, type: 'track', text, artist, title, year, section: sec };
    line.album = get('album');
    return keys(line);
  }
  const header = text.match(HEADER_RE);
  if (header && header[3]) return { id, index, type: 'header', text, section: header[3] };
  if (!text.trim()) return { id, index, type: 'blank', text, section };
  const track = parseTrackLine(text);
  if (!track) return { id, index, type: 'note', text, section };
  return keys({ id, index, type: 'track', text, section, ...track, album: '' });
}

function isHeaderText(list, text) {
  if (list.format === 'csv') return false;
  const m = text.match(HEADER_RE);
  return !!(m && m[3]);
}

function sectionsOf(list, lines) {
  const seen = new Set();
  const out = [];
  const add = (name) => {
    if (!seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  };
  for (const l of lines) {
    if (list.format === 'csv') {
      if (l.type === 'track') add(l.section);
    } else if (l.type === 'header') add(l.section);
    else if (l.type === 'track' && !l.section) add('');
  }
  return out;
}

// Lines whose text is unchanged keep their id: the n-th line with a given text
// before takes the id of the n-th line with that text after.
function carryIds(prev, lines) {
  if (!prev?.length) return;
  const byText = new Map();
  for (const l of prev) {
    const ids = byText.get(l.text);
    if (ids) ids.push(l.id);
    else byText.set(l.text, [l.id]);
  }
  const used = new Map();
  for (const l of lines) {
    const ids = byText.get(l.text);
    if (!ids) continue;
    const n = used.get(l.text) || 0;
    if (n < ids.length) {
      l.id = ids[n];
      used.set(l.text, n + 1);
    }
  }
}

// ─── Parse ───

function splitLines(body) {
  if (body.includes('\n')) {
    return { eol: body.includes('\r\n') ? '\r\n' : '\n', raw: body.split(/\r?\n/) };
  }
  // Classic Mac line ends, as in Apple Music text exports.
  if (body.includes('\r')) return { eol: '\r', raw: body.split('\r') };
  return { eol: '\n', raw: [body] };
}

export function parseTrackList(text, format = 'txt', prev = null) {
  const bom = text.startsWith('\uFEFF');
  const body = bom ? text.slice(1) : text;
  const { eol, raw } = splitLines(body);
  const list = { format, bom, eol, raw, headerStyle: null, delim: ',', columns: null };
  return reparse(list, prev?.lines);
}

function reparse(list, prevLines = list.lines) {
  const raw = list.raw;
  const next = { ...list, headerStyle: null, start: 0, width: 0 };

  if (list.format === 'csv') {
    const headerIdx = raw.findIndex((l) => l.trim());
    next.delim = detectDelimiter(headerIdx >= 0 ? raw[headerIdx] : '');
    const cells = headerIdx >= 0 ? splitCsvLine(raw[headerIdx], next.delim) : [];
    const header = cells.length ? csvColumns(cells) : null;
    if (header) {
      next.columns = header;
      next.start = headerIdx + 1;
      next.width = cells.length;
    } else {
      next.columns = Object.fromEntries(CSV_DEFAULT_ORDER.map((k, i) => [k, i]));
      next.width = CSV_DEFAULT_ORDER.length;
    }
  }

  const lines = new Array(raw.length);
  let section = '';
  for (let i = 0; i < raw.length; i++) {
    const line = makeLine(next, raw[i], i, section);
    if (line.type === 'header') {
      section = line.section;
      if (!next.headerStyle) {
        const m = raw[i].match(HEADER_RE);
        next.headerStyle = { indent: m[1], hashes: m[2] };
      }
    }
    lines[i] = line;
  }
  carryIds(prevLines, lines);
  next.lines = lines;
  next.sections = sectionsOf(next, lines);
  return next;
}

// Rebuilds the list from kept lines (objects) and new lines (strings) in file order,
// without parsing the kept ones again. Only valid while no header is added or removed.
function patch(list, items) {
  const raw = new Array(items.length);
  const lines = new Array(items.length);
  let section = '';
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let line;
    if (typeof it === 'string') {
      raw[i] = it;
      line = makeLine(list, it, i, section);
    } else {
      raw[i] = it.text;
      line = it.index === i ? it : { ...it, index: i };
    }
    if (line.type === 'header') section = line.section;
    else if (list.format === 'txt' && line.section !== undefined) section = line.section;
    lines[i] = line;
  }
  const next = { ...list, raw, lines };
  next.sections = sectionsOf(next, lines);
  return next;
}

// ─── Edit ───

export function formatTrack(list, { artist, title, year, album = '' }, section = '') {
  if (list.format === 'csv') {
    const values = { artist, title, album, year, section };
    const cells = new Array(Math.max(list.width || 0, 1)).fill('');
    for (const [key, i] of Object.entries(list.columns)) {
      cells[i] = csvField(values[key] ?? '', list.delim);
    }
    return cells.join(list.delim);
  }
  return `${artist.trim()} - ${title.trim()}${year ? ` (${year})` : ''}`;
}

function formatHeader(list, name) {
  const style = list.headerStyle || { indent: '', hashes: '###' };
  return `${style.indent}${style.hashes} ${name} ${style.hashes}`;
}

// Inserts a track at the end of its section (a new section is added at the end).
// The result carries `inserted`, the index of the new line.
export function addTrack(list, track) {
  const section = (track.section || '').trim();
  const clean = {
    artist: track.artist.trim(),
    title: track.title.trim(),
    year: (track.year || '').trim(),
    album: (track.album || '').trim(),
  };
  const raw = list.raw;

  if (list.format === 'csv') {
    if (lastContentIndex(raw) < 0) {
      const base = { ...list, columns: Object.fromEntries(CSV_NEW_HEADER.map((k, i) => [k, i])) };
      base.width = CSV_NEW_HEADER.length;
      const line = formatTrack(base, clean, section);
      return { ...reparse({ ...list, raw: [headerRow(list, base), line, ''] }), inserted: 1 };
    }
    const line = formatTrack(list, clean, section);
    let at = -1;
    for (const l of list.lines) if (l.type === 'track' && l.section === section) at = l.index + 1;
    if (at < 0) at = lastContentIndex(raw) + 1;
    return { ...insertLines(list, [{ index: at, text: line }]), inserted: at };
  }

  const line = formatTrack(list, clean, section);
  let header = null;
  let lastContent = null;
  let firstHeader = null;
  for (const l of list.lines) {
    if (l.type === 'header' && !firstHeader) firstHeader = l;
    if (l.section !== section) continue;
    if (l.type === 'header' && !header) header = l;
    if (l.type === 'track' || l.type === 'note') lastContent = l;
  }

  if (section && !header) {
    const end = lastContentIndex(raw) + 1;
    const block =
      end > 0 ? ['', formatHeader(list, section), line] : [formatHeader(list, section), line];
    const next = [...raw];
    next.splice(end, 0, ...block);
    return { ...reparse({ ...list, raw: next }), inserted: end + block.length - 1 };
  }
  if (!section && !lastContent && firstHeader) {
    const at = firstHeader.index;
    return {
      ...insertLines(list, [
        { index: at, text: line },
        { index: at + 1, text: '' },
      ]),
      inserted: at,
    };
  }
  const at = lastContent
    ? lastContent.index + 1
    : header
      ? header.index + 1
      : lastContentIndex(raw) + 1;
  return { ...insertLines(list, [{ index: at, text: line }]), inserted: at };
}

function headerRow(list, base) {
  const names = [];
  for (const [key, i] of Object.entries(base.columns)) names[i] = key;
  return names.join(list.delim || ',');
}

function lastContentIndex(raw) {
  for (let i = raw.length - 1; i >= 0; i--) if (raw[i].trim()) return i;
  return -1;
}

// The fields of a CSV row as they are written, quotes included.
function rawCsvCells(line, delim) {
  const out = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (ch === delim && !quoted) {
      out.push(line.slice(start, i));
      start = i + 1;
    }
  }
  out.push(line.slice(start));
  return out;
}

// Changes a track. In a CSV only the cells that changed are written again, so other
// columns stay as they were; in a text list a new section moves the track there.
// The result carries `updated`, the index of the track now, and the track keeps its id.
export function updateTrack(list, index, track) {
  const old = list.lines[index];
  if (!old || old.type !== 'track') return null;
  const next = {
    artist: (track.artist ?? old.artist).trim(),
    title: (track.title ?? old.title).trim(),
    album: (track.album ?? old.album ?? '').trim(),
    year: (track.year ?? old.year).trim(),
    section: (track.section ?? old.section).trim(),
  };
  let text;
  if (list.format === 'csv') {
    const cells = rawCsvCells(old.text, list.delim);
    while (cells.length < (list.width || 0)) cells.push('');
    for (const [key, i] of Object.entries(list.columns)) {
      if (next[key] !== (old[key] ?? '')) cells[i] = csvField(next[key], list.delim);
    }
    text = cells.join(list.delim);
  } else if (next.section !== old.section) {
    const moved = addTrack(removeLines(list, [index]), next);
    moved.lines[moved.inserted].id = old.id;
    return { ...moved, updated: moved.inserted };
  } else {
    text = formatTrack(list, next);
  }
  if (text === old.text) return { ...list, updated: index };
  const items = list.lines.slice();
  items[index] = text;
  const result = patch(list, items);
  result.lines[index].id = old.id;
  return { ...result, updated: index };
}

// Removes the lines at the given indexes in one pass.
export function removeLines(list, indexes) {
  const drop = indexes instanceof Set ? indexes : new Set(indexes);
  if (!drop.size) return list;
  const kept = [];
  let structural = false;
  for (const l of list.lines) {
    if (drop.has(l.index)) {
      if (l.type === 'header' || l.type === 'meta') structural = true;
    } else kept.push(l);
  }
  if (structural) return reparse({ ...list, raw: kept.map((l) => l.text) });
  return patch(list, kept);
}

export function removeLine(list, index) {
  return removeLines(list, [index]);
}

// Inserts lines; each index is the line's position once all of them are in, so
// putting removed lines back at their old indexes restores the file.
export function insertLines(list, entries) {
  const sorted = [...entries].sort((a, b) => a.index - b.index);
  const total = list.lines.length + sorted.length;
  const items = [];
  let src = 0;
  let k = 0;
  for (let i = 0; i < total; i++) {
    if (k < sorted.length && (sorted[k].index <= i || src >= list.lines.length)) {
      items.push(sorted[k++].text);
    } else items.push(list.lines[src++]);
  }
  const structural =
    sorted.some((e) => isHeaderText(list, e.text)) ||
    (list.format === 'csv' && sorted.some((e) => e.index < list.start));
  if (structural) {
    return reparse({ ...list, raw: items.map((it) => (typeof it === 'string' ? it : it.text)) });
  }
  return patch(list, items);
}

export function insertLine(list, index, text) {
  return insertLines(list, [{ index: Math.min(index, list.lines.length), text }]);
}

export function serializeTrackList(list) {
  return (list.bom ? '\uFEFF' : '') + list.raw.join(list.eol);
}

// Builds a new list file from tracks (used to save an imported playlist as a list).
export function buildListText(tracks, format = 'txt', eol = '\n') {
  if (format === 'csv') {
    const rows = [CSV_NEW_HEADER.join(',')];
    for (const tr of tracks) {
      rows.push(
        [tr.artist, tr.title, tr.album || '', tr.year || '', tr.section || '']
          .map((v) => csvField(v, ','))
          .join(',')
      );
    }
    return rows.join(eol) + eol;
  }
  const groups = new Map();
  for (const tr of tracks) {
    const key = tr.section || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tr);
  }
  const out = [];
  const plain = { format: 'txt' };
  const ordered = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0));
  for (const name of ordered) {
    if (out.length) out.push('');
    if (name) out.push(formatHeader(plain, name));
    for (const tr of groups.get(name)) out.push(formatTrack(plain, tr));
  }
  return out.join(eol) + eol;
}

// ─── Download helpers ───

export function searchQuery(track) {
  return track.artist ? `${track.artist} - ${track.title}` : track.title;
}

export function trackFilename(track) {
  return searchQuery(track)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 180);
}

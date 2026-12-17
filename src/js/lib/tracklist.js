// Parses and edits track list files (plain text or CSV) without touching the
// lines that are not changed, so saving keeps the file exactly as it was.
//
// Text format:
//   ### SECTION ###            section header (any number of #, may be indented)
//   Artist - Title (Year)      a track; the year is optional, "()" is allowed
//   anything else              kept as a note
//
// CSV format: one track per row, columns found by the header row
// (artist, title, year, section); without a header the order is
// artist, title, year, section.

const HEADER_RE = /^(\s*)(#+)\s*(.*?)\s*(#+)\s*$/;
const SEPARATORS = [' - ', ' – ', ' — '];
const YEAR_RE = /\s*\((\d{4})?\)\s*$/;

const CSV_COLUMNS = {
  artist: ['artist', 'interpret', 'künstler', 'kuenstler', 'band'],
  title: ['title', 'titel', 'track', 'song', 'name'],
  year: ['year', 'jahr'],
  section: ['section', 'category', 'kategorie', 'genre', 'group', 'gruppe'],
};
const CSV_DEFAULT_ORDER = ['artist', 'title', 'year', 'section'];

export function detectFormat(fileName = '') {
  return /\.(csv|tsv)$/i.test(fileName) ? 'csv' : 'txt';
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
  const cols = {};
  cells.forEach((cell, i) => {
    const name = cell.toLowerCase();
    for (const [key, names] of Object.entries(CSV_COLUMNS)) {
      if (cols[key] === undefined && names.includes(name)) cols[key] = i;
    }
  });
  return cols.artist !== undefined && cols.title !== undefined ? cols : null;
}

// ─── Parse ───

export function parseTrackList(text, format = 'txt') {
  const bom = text.startsWith('\uFEFF');
  const body = bom ? text.slice(1) : text;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const raw = body.split(/\r?\n/);
  const list = { format, bom, eol, raw, headerStyle: null, delim: ',', columns: null };
  return reparse(list);
}

function reparse(list) {
  const lines = [];
  const sections = [];
  const seen = new Set();
  const addSection = (name) => {
    if (!seen.has(name)) {
      seen.add(name);
      sections.push(name);
    }
  };

  if (list.format === 'csv') {
    const headerIdx = list.raw.findIndex((l) => l.trim());
    list.delim = detectDelimiter(headerIdx >= 0 ? list.raw[headerIdx] : '');
    let start = 0;
    const header =
      headerIdx >= 0 ? csvColumns(splitCsvLine(list.raw[headerIdx], list.delim)) : null;
    if (header) {
      list.columns = header;
      start = headerIdx + 1;
    } else {
      list.columns = Object.fromEntries(CSV_DEFAULT_ORDER.map((k, i) => [k, i]));
    }
    list.raw.forEach((line, index) => {
      if (index < start) return lines.push({ index, type: 'meta', text: line });
      if (!line.trim()) return lines.push({ index, type: 'blank', text: line });
      const cells = splitCsvLine(line, list.delim);
      const get = (k) => (list.columns[k] !== undefined ? cells[list.columns[k]] || '' : '');
      const artist = get('artist');
      const title = get('title');
      const section = get('section');
      if (!artist || !title) return lines.push({ index, type: 'note', text: line, section });
      addSection(section);
      lines.push({ index, type: 'track', text: line, artist, title, year: get('year'), section });
    });
    return { ...list, lines, sections };
  }

  let section = '';
  list.raw.forEach((line, index) => {
    const header = line.match(HEADER_RE);
    if (header && header[3]) {
      section = header[3];
      if (!list.headerStyle) list.headerStyle = { indent: header[1], hashes: header[2] };
      addSection(section);
      return lines.push({ index, type: 'header', text: line, section });
    }
    if (!line.trim()) return lines.push({ index, type: 'blank', text: line, section });
    const track = parseTrackLine(line);
    if (!track) return lines.push({ index, type: 'note', text: line, section });
    if (!section) addSection('');
    lines.push({ index, type: 'track', text: line, section, ...track });
  });
  return { ...list, lines, sections };
}

// ─── Edit ───

export function formatTrack(list, { artist, title, year }, section = '') {
  if (list.format === 'csv') {
    const cells = [];
    for (const [key, i] of Object.entries(list.columns)) {
      const value = { artist, title, year, section }[key] ?? '';
      cells[i] = csvField(value, list.delim);
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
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
  };
  const raw = [...list.raw];
  const line = formatTrack(list, clean, section);

  if (list.format === 'csv') {
    if (lastContentIndex(raw) < 0) {
      return { ...reparse({ ...list, raw: [headerRow(list), line, ''] }), inserted: 1 };
    }
    const rows = list.lines.filter((l) => l.type === 'track' && l.section === section);
    const at = rows.length ? rows.at(-1).index + 1 : lastContentIndex(raw) + 1;
    raw.splice(at, 0, line);
    return { ...reparse({ ...list, raw }), inserted: at };
  }

  const inSection = list.lines.filter((l) => l.section === section);
  const header = inSection.find((l) => l.type === 'header');
  if (section && !header) {
    const end = lastContentIndex(raw) + 1;
    const block =
      end > 0 ? ['', formatHeader(list, section), line] : [formatHeader(list, section), line];
    raw.splice(end, 0, ...block);
    return { ...reparse({ ...list, raw }), inserted: end + block.length - 1 };
  }
  const content = inSection.filter((l) => l.type === 'track' || l.type === 'note');
  const firstHeader = list.lines.find((l) => l.type === 'header');
  if (!section && !content.length && firstHeader) {
    raw.splice(firstHeader.index, 0, line, '');
    return { ...reparse({ ...list, raw }), inserted: firstHeader.index };
  }
  const at = content.length
    ? content.at(-1).index + 1
    : header
      ? header.index + 1
      : lastContentIndex(raw) + 1;
  raw.splice(at, 0, line);
  return { ...reparse({ ...list, raw }), inserted: at };
}

function headerRow(list) {
  const names = [];
  for (const [key, i] of Object.entries(list.columns)) names[i] = key;
  return names.join(list.delim);
}

function lastContentIndex(raw) {
  for (let i = raw.length - 1; i >= 0; i--) if (raw[i].trim()) return i;
  return -1;
}

export function removeLine(list, index) {
  const raw = [...list.raw];
  raw.splice(index, 1);
  return reparse({ ...list, raw });
}

export function insertLine(list, index, text) {
  const raw = [...list.raw];
  raw.splice(index, 0, text);
  return reparse({ ...list, raw });
}

export function serializeTrackList(list) {
  return (list.bom ? '\uFEFF' : '') + list.raw.join(list.eol);
}

// ─── Download helpers ───

export function searchQuery(track) {
  return `${track.artist} - ${track.title}`;
}

export function trackFilename(track) {
  return searchQuery(track)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 180);
}

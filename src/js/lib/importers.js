// Reads playlist exports that are not list files (M3U, PLS, XSPF, iTunes / Apple Music
// library XML, Spotify account data JSON). These are shown read-only and can be
// saved as a list file. CSV and tab separated exports are list files themselves
// (see CSV_COLUMNS in tracklist.js).

import { makeTrack, parseTrackLine } from './tracklist.js';

export const IMPORT_FORMATS = ['m3u', 'pls', 'xspf', 'plist', 'json'];

export function isImportFormat(format) {
  return IMPORT_FORMATS.includes(format);
}

export function parseImport(text, format) {
  const body = text.replace(/^\uFEFF/, '');
  const entries =
    format === 'm3u'
      ? m3u(body)
      : format === 'pls'
        ? pls(body)
        : format === 'xspf'
          ? xspf(body)
          : format === 'plist'
            ? plist(body)
            : json(body);
  const lines = [];
  const seen = new Set();
  const sections = [];
  for (const e of entries) {
    const title = clean(e.title);
    if (!title) continue;
    const section = clean(e.section);
    lines.push(
      makeTrack(
        { artist: clean(e.artist), title, album: clean(e.album), year: e.year, section },
        lines.length
      )
    );
    if (!seen.has(section)) {
      seen.add(section);
      sections.push(section);
    }
  }
  return { format, readOnly: true, raw: [], lines, sections };
}

const clean = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();

// "Artist - Title (Year)", or just a title when there is no separator.
function fromName(name) {
  const t = parseTrackLine(name);
  return t ? t : { artist: '', title: name.trim(), year: '' };
}

function fileStem(location) {
  let s = location.trim();
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep as is
  }
  s = s.split(/[\\/]/).pop().split('?')[0];
  return s.replace(/\.[a-z0-9]{2,4}$/i, '');
}

// ─── M3U / M3U8 ───

function m3u(text) {
  const out = [];
  let section = '';
  let name = null;
  let album = '';
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (/^#PLAYLIST:/i.test(line)) section = line.slice(10).trim();
      else if (/^#EXTALB:/i.test(line)) album = line.slice(8).trim();
      else if (/^#EXTINF:/i.test(line)) {
        const comma = line.indexOf(',');
        name = comma >= 0 ? line.slice(comma + 1).trim() : '';
      }
      continue;
    }
    out.push({ ...fromName(name || fileStem(line)), album, section });
    name = null;
    album = '';
  }
  return out;
}

// ─── PLS ───

function pls(text) {
  const files = new Map();
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const m = raw.trim().match(/^(File|Title)(\d+)\s*=\s*(.*)$/i);
    if (!m) continue;
    const n = Number(m[2]);
    if (!files.has(n)) files.set(n, {});
    files.get(n)[m[1].toLowerCase()] = m[3];
  }
  return [...files.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, f]) => fromName(f.title || fileStem(f.file || '')));
}

// ─── XML helpers ───

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unxml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? unxml(m[1]) : '';
}

// ─── XSPF ───

function xspf(text) {
  const listStart = text.search(/<trackList[\s>]/i);
  const head = listStart >= 0 ? text.slice(0, listStart) : '';
  const section = tag(head, 'title');
  const out = [];
  for (const m of text.matchAll(/<track(?:\s[^>]*)?>([\s\S]*?)<\/track>/gi)) {
    const block = m[1];
    const title = tag(block, 'title');
    const artist = tag(block, 'creator');
    const entry = title ? { artist, title, year: '' } : fromName(fileStem(tag(block, 'location')));
    out.push({ ...entry, album: tag(block, 'album'), section });
  }
  return out;
}

// ─── iTunes / Apple Music library XML (property list) ───

function plistValue(text) {
  const re =
    /<\/(dict|array)>|<(dict|array)\s*(\/)?>|<(true|false)\s*\/>|<(key|string|integer|real|date|data)\s*\/>|<(key|string|integer|real|date|data)>([^<]*)<\/\6>/g;
  const root = [];
  const stack = [{ type: 'array', value: root }];
  let key = null;
  const put = (v) => {
    const top = stack.at(-1);
    if (top.type === 'array') top.value.push(v);
    else if (key !== null) top.value[key] = v;
    key = null;
  };
  let m;
  while ((m = re.exec(text))) {
    const [, close, open, selfClose, bool, emptyLeaf, leaf, inner] = m;
    if (close) {
      if (stack.length > 1) stack.pop();
      key = null;
    } else if (open) {
      const value = open === 'dict' ? {} : [];
      put(value);
      if (!selfClose) stack.push({ type: open, value });
    } else if (bool) put(bool === 'true');
    else {
      const name = leaf || emptyLeaf;
      const raw = unxml(inner ?? '');
      if (name === 'key') key = raw;
      else put(name === 'integer' || name === 'real' ? Number(raw) : raw);
    }
  }
  return root[0];
}

function plist(text) {
  const doc = plistValue(text) || {};
  const tracks = doc.Tracks || {};
  const byId = new Map();
  for (const t of Object.values(tracks)) {
    if (t && typeof t === 'object' && t.Name) byId.set(t['Track ID'], t);
  }
  const entry = (t, section) => ({
    artist: t.Artist || t['Album Artist'] || '',
    title: t.Name,
    album: t.Album || '',
    year: t.Year ? String(t.Year) : '',
    section,
  });
  const playlists = (doc.Playlists || []).filter(
    (p) => p && !p.Master && p['Distinguished Kind'] === undefined && p['Playlist Items']?.length
  );
  if (!playlists.length) return [...byId.values()].map((t) => entry(t, ''));
  const out = [];
  for (const p of playlists) {
    for (const item of p['Playlist Items']) {
      const t = byId.get(item['Track ID']);
      if (t) out.push(entry(t, p.Name || ''));
    }
  }
  return out;
}

// ─── JSON (Spotify account data, or any list of tracks) ───

const pick = (o, names) => {
  for (const n of names) {
    const v = o?.[n];
    if (typeof v === 'string' && v.trim()) return v;
    if (Array.isArray(v) && v.length) {
      return v
        .map((x) => (typeof x === 'string' ? x : x?.name))
        .filter(Boolean)
        .join(', ');
    }
    if (v && typeof v === 'object' && typeof v.name === 'string') return v.name;
  }
  return '';
};

function jsonTrack(o, section) {
  const t = o?.track && typeof o.track === 'object' ? o.track : o;
  if (!t || typeof t !== 'object') return null;
  const title = pick(t, ['trackName', 'track', 'title', 'name', 'songName', 'song']);
  if (!title) return null;
  return {
    artist: pick(t, ['artistName', 'artist', 'artists', 'creator', 'artistNames']),
    title,
    album: pick(t, ['albumName', 'album']),
    year: pick(t, ['year', 'releaseDate', 'release_date']) || '',
    section,
  };
}

function json(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return [];
  }
  const out = [];
  const addAll = (items, section) => {
    for (const it of items || []) {
      const tr = jsonTrack(it, section);
      if (tr) out.push(tr);
    }
  };
  if (Array.isArray(doc)) {
    // A list of playlists, or a list of tracks.
    if (doc.some((p) => Array.isArray(p?.items) || Array.isArray(p?.tracks))) {
      for (const p of doc) addAll(p.items || p.tracks, pick(p, ['name', 'title']));
    } else addAll(doc, '');
    return out;
  }
  if (Array.isArray(doc?.playlists)) {
    for (const p of doc.playlists) addAll(p.items || p.tracks, pick(p, ['name', 'title']));
  }
  if (Array.isArray(doc?.tracks)) addAll(doc.tracks, pick(doc, ['name', 'title']));
  else if (Array.isArray(doc?.items)) addAll(doc.items, pick(doc, ['name', 'title']));
  return out;
}

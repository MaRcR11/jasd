// Download options shared by the Download page and the Lists page: defaults, validation and
// the request sent to the main process.

export const CONTAINERS = ['mp4', 'mkv', 'webm', 'mov'];
export const AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'opus', 'flac', 'wav'];
export const AUDIO_QUALITIES = ['0', '2', '5', '128K', '192K', '320K'];
export const VIDEO_HEIGHTS = [2160, 1440, 1080, 720, 480, 360];
export const SPONSORBLOCK = ['off', 'mark', 'remove'];
export const BROWSERS = ['chrome', 'edge', 'firefox', 'brave', 'opera', 'vivaldi', 'chromium'];
export const MAX_CONCURRENT = 10;
export const FRAGMENTS = [1, 2, 4, 8, 16];

export const DEFAULT_OPTIONS = {
  mode: 'video',
  container: 'mp4',
  videoQuality: 'best',
  videoAudioQuality: '0',
  audioFormat: 'mp3',
  audioQuality: '0',
  embedThumbnail: false,
  squareCover: false,
  addMetadata: true,
  embedChapters: false,
  writeSubs: false,
  subLangs: '',
  sponsorBlock: 'off',
  rateLimit: '',
};

// Track lists are mostly music, so they start as tagged MP3 files with cover art.
export const LIST_DEFAULTS = {
  ...DEFAULT_OPTIONS,
  mode: 'audio',
  embedThumbnail: true,
  squareCover: true,
};

const RATE_RE = /^\d+(\.\d+)?[KMG]?$/i;
const SUB_LANGS_RE = /^[\w.*,-]+$/;

export const isValidRate = (v) => !v || RATE_RE.test(String(v).trim());

export function cleanSubLangs(v) {
  const s = String(v || '').replace(/\s+/g, '');
  return SUB_LANGS_RE.test(s) ? s : '';
}

const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);

// Fills gaps and drops unknown values, so old or hand edited settings stay usable.
export function normalizeOptions(o, base = DEFAULT_OPTIONS) {
  const src = o && typeof o === 'object' ? o : {};
  const height = Number(src.videoQuality);
  return {
    mode: src.mode === 'audio' || src.mode === 'video' ? src.mode : base.mode,
    container: pick(src.container, CONTAINERS, base.container),
    videoQuality: Number.isInteger(height) && height >= 144 && height <= 4320 ? height : 'best',
    videoAudioQuality: pick(String(src.videoAudioQuality), AUDIO_QUALITIES, base.videoAudioQuality),
    audioFormat: pick(src.audioFormat, AUDIO_FORMATS, base.audioFormat),
    audioQuality: pick(String(src.audioQuality), AUDIO_QUALITIES, base.audioQuality),
    embedThumbnail:
      typeof src.embedThumbnail === 'boolean' ? src.embedThumbnail : base.embedThumbnail,
    squareCover: typeof src.squareCover === 'boolean' ? src.squareCover : base.squareCover,
    addMetadata: typeof src.addMetadata === 'boolean' ? src.addMetadata : base.addMetadata,
    embedChapters: typeof src.embedChapters === 'boolean' ? src.embedChapters : base.embedChapters,
    writeSubs: typeof src.writeSubs === 'boolean' ? src.writeSubs : base.writeSubs,
    subLangs: cleanSubLangs(src.subLangs ?? base.subLangs),
    sponsorBlock: pick(src.sponsorBlock, SPONSORBLOCK, base.sponsorBlock),
    rateLimit: isValidRate(src.rateLimit) ? String(src.rateLimit || '').trim() : '',
  };
}

export const fileExt = (o) => (o.mode === 'audio' ? o.audioFormat : o.container);

// "90", "1:30" or "1:02:03" in seconds; null when empty, NaN when malformed.
export function parseTime(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (!/^\d+(\.\d+)?$|^\d+(:[0-5]?\d){1,2}(\.\d+)?$/.test(s)) return NaN;
  return s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

// The clip range of a single video, or an error key for the message to show.
export function clipRange(start, end) {
  const a = parseTime(start);
  const b = parseTime(end);
  if (Number.isNaN(a) || Number.isNaN(b)) return { error: 'opt_clip_invalid' };
  if (a == null && b == null) return {};
  const from = a ?? 0;
  if (b != null && b <= from) return { error: 'opt_clip_invalid' };
  return { clipStart: from, clipEnd: b };
}

// Global settings that apply to every yt-dlp call.
export function netOptions(settings) {
  return {
    noCheckCertificate: !!settings.noCheckCertificate,
    proxy: settings.proxy || '',
    cookiesFromBrowser: BROWSERS.includes(settings.cookiesFromBrowser)
      ? settings.cookiesFromBrowser
      : '',
  };
}

// The request for one download, without url, id and per download extras.
export function toRequest(o, settings) {
  const audioOnly = o.mode === 'audio';
  return {
    ...netOptions(settings),
    outputDir: settings.outputDir || '',
    audioOnly,
    audioFormat: o.audioFormat,
    audioQuality: o.audioQuality,
    container: o.container,
    formatHeight: o.videoQuality === 'best' ? null : Number(o.videoQuality),
    videoAudioQuality: o.videoAudioQuality,
    preferOpus: !!settings.preferOpus,
    embedThumbnail: o.embedThumbnail,
    squareCover: audioOnly && o.embedThumbnail && !!o.squareCover,
    addMetadata: o.addMetadata,
    embedChapters: o.embedChapters,
    writeSubs: !audioOnly && o.writeSubs,
    subLangs: o.subLangs,
    sponsorBlock: o.sponsorBlock,
    rateLimit: o.rateLimit || null,
    concurrentFragments: FRAGMENTS.includes(Number(settings.concurrentFragments))
      ? Number(settings.concurrentFragments)
      : 1,
    useArchive: !!settings.downloadArchive,
    forceOverwrite: !!settings.alwaysOverwrite,
  };
}

const DOMAIN_RE =
  /^(localhost|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63})(:\d{1,5})?([/?#]\S*)?$/i;

// Accepts http(s) links and bare domains like "youtu.be/abc"; anything else is rejected
// instead of being sent to yt-dlp, which would treat it as a search or a file.
export function normalizeUrl(input) {
  const s = String(input ?? '').trim();
  if (!s) return { error: 'url_empty' };
  if (/\s/.test(s)) return { error: 'url_invalid' };
  let candidate = s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^:/]+:\d/.test(s)) {
    if (!/^https?:\/\//i.test(s)) return { error: 'url_scheme' };
  } else {
    if (!DOMAIN_RE.test(s.replace(/^\/\//, ''))) return { error: 'url_invalid' };
    candidate = `https://${s.replace(/^\/\//, '')}`;
  }
  try {
    const u = new URL(candidate);
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return { error: 'url_invalid' };
    if (u.hostname !== 'localhost' && !u.hostname.includes('.') && !u.hostname.startsWith('['))
      return { error: 'url_invalid' };
    return { url: candidate };
  } catch {
    return { error: 'url_invalid' };
  }
}

// Every link in pasted or dropped text, normalized and without duplicates. Words that are no
// link are counted, so the page can say how many were skipped.
export function splitUrls(text) {
  const urls = [];
  let invalid = 0;
  let firstError = null;
  for (const word of String(text ?? '').split(/[\s<>"']+/)) {
    if (!word) continue;
    const r = normalizeUrl(word.replace(/[),.;]+$/, ''));
    if (r.url) {
      if (!urls.includes(r.url)) urls.push(r.url);
    } else {
      invalid++;
      firstError = firstError || r.error;
    }
  }
  return { urls, invalid, error: urls.length ? null : firstError || 'url_empty' };
}

// Links from a dropped text, .url (Windows shortcut), .webloc or .m3u file.
export function urlsFromFile(name, text) {
  const s = String(text ?? '');
  if (/\.url$/i.test(name)) return s.match(/^URL=(.+)$/im)?.[1].trim() || '';
  if (/\.webloc$/i.test(name)) return s.match(/<string>([^<]+)<\/string>/)?.[1] || '';
  return s
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
}

// Height of a format such as "1920x1080" or "1080p"; null for audio only formats.
export function formatHeightOf(f) {
  if (!f || !f.vcodec || f.vcodec === 'none') return null;
  const r = String(f.resolution || '');
  const m = r.match(/\d+x(\d+)/) || r.match(/^(\d+)p/);
  return m ? Number(m[1]) : null;
}

// Heights a fetched video offers, best first, with the largest size seen for each.
export function availableHeights(formats) {
  const map = new Map();
  for (const f of formats || []) {
    const h = formatHeightOf(f);
    if (!h) continue;
    const cur = map.get(h) || { height: h, fps: null, size: null };
    if (f.fps && (!cur.fps || f.fps > cur.fps)) cur.fps = f.fps;
    if (f.filesize && (!cur.size || f.filesize > cur.size)) cur.size = f.filesize;
    map.set(h, cur);
  }
  return [...map.values()].sort((a, b) => b.height - a.height);
}

// Picks the stored height when offered, else the next lower one, else the lowest offered.
export function closestHeight(wanted, heights) {
  if (wanted === 'best' || !heights.length) return 'best';
  const lower = heights.filter((h) => h <= Number(wanted));
  return lower.length ? Math.max(...lower) : Math.min(...heights);
}

// Playlist items like "1-5,8" as a set of numbers; empty set when nothing valid is given.
export function parseItems(value) {
  const allowed = new Set();
  for (const part of String(value || '').split(',')) {
    const range = part.trim().split('-');
    if (range.length === 2) {
      const a = parseInt(range[0], 10);
      const b = parseInt(range[1], 10);
      if (!isNaN(a) && !isNaN(b)) for (let n = a; n <= b; n++) allowed.add(n);
    } else {
      const n = parseInt(range[0], 10);
      if (!isNaN(n)) allowed.add(n);
    }
  }
  return allowed;
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

// A playlist or section name as one folder name that Windows, macOS and Linux all accept.
export function folderName(name) {
  let s = String(name ?? '')
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 80)
    .trim();
  if (RESERVED.test(s)) s += '_';
  return s;
}

// The output folder with a subfolder for the playlist or section, when there is a name.
export function subfolder(base, name) {
  const sub = folderName(name);
  if (!base || !sub) return base;
  const sep = base.includes('\\') ? '\\' : '/';
  return base.replace(/[\\/]+$/, '') + sep + sub;
}

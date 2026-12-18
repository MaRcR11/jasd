'use strict';

// Picks the search result that best fits "Artist - Title" from a track list.
// YouTube ranks the most popular upload first, which is usually the original even
// when the list asks for another version ("Slowed & Reverb", "Live", "Remix" …).
// Results are compared by, in order:
//   1. version words the query asks for that the result lacks (fewer is better)
//   2. version words the result has that the query doesn't ask for (fewer is better)
//   3. words of the query found in the result title or channel (more is better)
//   4. the search engine's own order

const VERSION_WORDS = new Set([
  'slowed',
  'reverb',
  'sped',
  'nightcore',
  'remix',
  'rmx',
  'live',
  'acoustic',
  'unplugged',
  'instrumental',
  'karaoke',
  'cover',
  'extended',
  'edit',
  'boosted',
  '8d',
  'lofi',
  'mashup',
  'bootleg',
  'rework',
  'vip',
  'demo',
  'orchestral',
  'piano',
]);
const STOP_WORDS = new Set([
  'feat',
  'ft',
  'featuring',
  'the',
  'a',
  'official',
  'video',
  'audio',
  'music',
  'lyrics',
  'lyric',
  'hd',
  'hq',
  '4k',
  'topic',
  'version',
]);
const LONG_WORDS = ['mix', 'set', 'album', 'hour', 'hours', 'megamix', 'medley'];
const LONG_SECONDS = 15 * 60;

function words(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function score(queryWords, entry, index) {
  const own = new Set(words(`${entry.title || ''} ${entry.channel || entry.uploader || ''}`));
  const titleWords = new Set(words(entry.title));
  let missing = 0;
  let found = 0;
  for (const w of queryWords) {
    if (VERSION_WORDS.has(w)) {
      if (!titleWords.has(w)) missing++;
    } else if (!STOP_WORDS.has(w) && own.has(w)) found++;
  }
  let extra = 0;
  for (const w of titleWords) if (VERSION_WORDS.has(w) && !queryWords.has(w)) extra++;
  // A one hour upload is rarely the track itself.
  if (entry.duration > LONG_SECONDS && !LONG_WORDS.some((w) => queryWords.has(w))) extra++;
  return { missing, extra, found, index };
}

// entries: [{ id, url, title, channel, duration }] in search order. Returns the best one.
function pickSearchResult(query, entries) {
  const queryWords = new Set(words(query));
  let best = null;
  (entries || []).forEach((entry, index) => {
    if (!entry || !(entry.url || entry.id)) return;
    const s = score(queryWords, entry, index);
    if (
      !best ||
      s.missing < best.s.missing ||
      (s.missing === best.s.missing && s.extra < best.s.extra) ||
      (s.missing === best.s.missing && s.extra === best.s.extra && s.found > best.s.found)
    ) {
      best = { entry, s };
    }
  });
  return best?.entry || null;
}

module.exports = { pickSearchResult };

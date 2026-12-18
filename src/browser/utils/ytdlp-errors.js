'use strict';

// yt-dlp's error text turned into a short reason the app can translate. The raw line is
// kept as well for errors without a known reason.
const REASONS = [
  ['rate_limited', /HTTP Error 429|Too Many Requests|rate.?limit/i],
  ['age', /age.?restricted|confirm your age|inappropriate for some users/i],
  ['bot', /confirm you.?re not a bot|Sign in to confirm/i],
  ['private', /Private video|This video is private|members.?only|Join this channel/i],
  ['geo', /available in your country|geo.?restrict|blocked it in your country/i],
  ['format', /Requested format is not available/i],
  [
    'unavailable',
    /(?:video|is) unavailable|not available|has been removed|does not exist|404: Not Found/i,
  ],
  ['ffmpeg', /ffmpeg (?:is )?not (?:found|installed)|ffprobe and ffmpeg not found/i],
  ['disk', /No space left|ENOSPC|disk full/i],
  [
    'network',
    /Unable to download webpage|getaddrinfo|timed? ?out|Connection (?:reset|refused|aborted)|Network is unreachable|SSL/i,
  ],
  ['unsupported', /Unsupported URL/i],
];

function lastError(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^ERROR:/.test(l));
  const line = lines.at(-1) || '';
  return line
    .replace(/^ERROR:\s*/, '')
    .replace(/^\[[^\]]+\]\s*[\w-]+:\s*/, '')
    .slice(0, 240);
}

function classifyError(text) {
  const message = lastError(text);
  const hit = message && REASONS.find(([, re]) => re.test(message));
  return { reason: hit ? hit[0] : null, message };
}

module.exports = { classifyError, lastError, REASONS };

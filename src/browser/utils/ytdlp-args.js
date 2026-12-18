'use strict';
const { isValidProxy } = require('./proxy');

const BROWSERS = new Set([
  'chrome',
  'chromium',
  'edge',
  'firefox',
  'brave',
  'opera',
  'vivaldi',
  'safari',
  'whale',
]);
const CONTAINERS = new Set(['mp4', 'mkv', 'webm', 'mov']);
const AUDIO_FORMATS = new Set(['mp3', 'm4a', 'aac', 'opus', 'flac', 'wav']);
const AUDIO_QUALITY_RE = /^(\d|10|\d{2,3}K)$/i;
const RATE_RE = /^\d+(\.\d+)?[KMG]?$/i;
const SUB_LANGS_RE = /^[\w.*,-]+$/;
// Removes paid promotion and other talk, keeps intros, outros and previews.
const SPONSOR_REMOVE = 'sponsor,selfpromo,interaction,music_offtopic';
const META_FIELDS = ['artist', 'title', 'album', 'date'];
const META_MARK = '#jasd';

// Options for every yt-dlp call: certificate check, proxy and cookies.
function netArgs(opts, cookieFile) {
  const args = [];
  if (opts.noCheckCertificate) args.push('--no-check-certificate');
  if (isValidProxy(opts.proxy)) args.push('--proxy', opts.proxy);
  if (BROWSERS.has(opts.cookiesFromBrowser)) {
    args.push('--cookies-from-browser', opts.cookiesFromBrowser);
  } else if (cookieFile) {
    args.push('--cookies', cookieFile);
  }
  return args;
}

function audioSelector(quality, preferOpus) {
  const q = String(quality ?? '0');
  let abr = '';
  if (q === '2') abr = '[abr<=320]';
  else if (q === '5') abr = '[abr<=192]';
  else if (/^\d+K$/i.test(q)) abr = `[abr<=${parseInt(q, 10)}]`;
  return {
    m4a: preferOpus ? `bestaudio${abr}` : `bestaudio[ext=m4a]${abr}`,
    any: `bestaudio${abr}`,
  };
}

function videoFormat(container, height, audioQuality, preferOpus) {
  const h = Number(height) > 0 ? `[height<=${Number(height)}]` : '';
  const aud = audioSelector(audioQuality, preferOpus);
  if (container === 'webm') {
    return `bestvideo[vcodec^=vp]${h}+bestaudio[ext=webm]/bestvideo[vcodec^=vp]${h}+bestaudio/bestvideo${h}+bestaudio/best${h}/best`;
  }
  if (container === 'mp4' || container === 'mov') {
    return [
      `bestvideo[vcodec^=avc1]${h}+${aud.m4a}`,
      `bestvideo[vcodec^=avc1]${h}+${aud.any}`,
      `bestvideo[ext=mp4]${h}+${aud.m4a}`,
      `bestvideo${h}+${aud.m4a}`,
      `bestvideo${h}+${aud.any}`,
      `best${h}`,
      'best',
    ].join('/');
  }
  return `bestvideo${h}+${aud.m4a}/bestvideo${h}+${aud.any}/best${h}/best`;
}

// "--parse-metadata FROM:TO" reads FROM as an output template, so the literal needs % doubled
// and ":" escaped. The marker keeps a single word from being read as a field name.
function metaArg(field, value) {
  const lit = String(value)
    .replace(/[\\\r\n]/g, ' ')
    .replace(/%/g, '%%')
    .replace(/:/g, '\\:');
  return `pre_process:${lit}${META_MARK}:(?P<meta_${field}>.+)${META_MARK}`;
}

// Seconds as yt-dlp's "*start-end" section; null when the range is empty or reversed.
function sectionArg(start, end) {
  const a = Number(start);
  const b = end == null || end === '' ? Infinity : Number(end);
  if (!Number.isFinite(a) || a < 0 || Number.isNaN(b) || b <= a) return null;
  if (a === 0 && b === Infinity) return null;
  return `*${a}-${b === Infinity ? 'inf' : b}`;
}

const SQUARE_COVER_PPA =
  "ThumbnailsConvertor+ffmpeg_o:-c:v mjpeg -qmin 1 -qscale:v 1 -vf \"crop='min(iw,ih)':'min(iw,ih)'\"";

// Every argument for one download except the URL.
function buildDownloadArgs(opts, { template, cookieFile, archiveFile }) {
  const args = ['--newline', '--progress', '-o', template];

  // A resumed download continues its .part files, which --force-overwrites would delete.
  if (opts.forceOverwrite && !opts.resume) args.push('--force-overwrites');
  args.push(...netArgs(opts, cookieFile));

  if (opts.audioOnly) {
    const fmt = AUDIO_FORMATS.has(opts.audioFormat) ? opts.audioFormat : 'mp3';
    const q = AUDIO_QUALITY_RE.test(String(opts.audioQuality)) ? String(opts.audioQuality) : '0';
    args.push('-x', '--audio-format', fmt, '--audio-quality', q);
  } else {
    const container = CONTAINERS.has(opts.container) ? opts.container : 'mp4';
    args.push(
      '-f',
      videoFormat(container, opts.formatHeight, opts.videoAudioQuality, !!opts.preferOpus)
    );
    args.push('--merge-output-format', container);
    args.push(
      '--postprocessor-args',
      container === 'webm' || container === 'mkv'
        ? 'Merger+ffmpeg:-c copy'
        : 'Merger+ffmpeg:-c:v copy -c:a aac -b:a 192k'
    );
  }

  if (opts.embedThumbnail) args.push('--embed-thumbnail');
  // Video thumbnails are 16:9; music players show covers square, so the middle is cut out.
  if (opts.embedThumbnail && opts.audioOnly && opts.squareCover) {
    args.push('--convert-thumbnails', 'jpg', '--ppa', SQUARE_COVER_PPA);
  }
  if (opts.addMetadata) args.push('--embed-metadata');
  if (opts.embedChapters) args.push('--embed-chapters');
  if (opts.writeSubs && !opts.audioOnly) {
    args.push('--write-subs', '--write-auto-subs', '--embed-subs');
    const langs = String(opts.subLangs || '').replace(/\s+/g, '');
    if (langs && SUB_LANGS_RE.test(langs)) args.push('--sub-langs', langs);
  }
  if (opts.sponsorBlock === 'mark') args.push('--sponsorblock-mark', 'all');
  else if (opts.sponsorBlock === 'remove') args.push('--sponsorblock-remove', SPONSOR_REMOVE);

  if (opts.addMetadata && opts.meta) {
    for (const field of META_FIELDS) {
      const v = opts.meta[field];
      if (v != null && String(v).trim()) args.push('--parse-metadata', metaArg(field, v.trim()));
    }
  }

  const section = sectionArg(opts.clipStart, opts.clipEnd);
  if (section) args.push('--download-sections', section, '--force-keyframes-at-cuts');

  if (opts.rateLimit && RATE_RE.test(opts.rateLimit)) args.push('-r', opts.rateLimit);
  const frags = Math.floor(Number(opts.concurrentFragments));
  if (frags > 1) args.push('--concurrent-fragments', String(Math.min(frags, 16)));
  if (opts.playlistItems) args.push('--playlist-items', String(opts.playlistItems));
  // Asking to overwrite means the archive should not skip the file.
  if (opts.useArchive && archiveFile && !opts.forceOverwrite) {
    args.push('--download-archive', archiveFile);
  }
  // Wait longer after each failed request instead of hammering a site that rate limits.
  args.push('--retry-sleep', 'http:exp=1:30', '--retry-sleep', 'fragment:exp=1:30');
  args.push('--extractor-retries', '3');
  args.push('--no-abort-on-error');
  return args;
}

const ARCHIVE_HIT_RE = /has already been recorded in the archive/;

module.exports = {
  BROWSERS,
  netArgs,
  videoFormat,
  metaArg,
  sectionArg,
  buildDownloadArgs,
  ARCHIVE_HIT_RE,
};

'use strict';

const UNITS = {
  B: 1,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
};

const SIZE_RE = /\bof\s+~?\s*([\d.]+)\s*(B|[KMGT]i?B)\b/;
const SPEED_RE = /\bat\s+([\d.]+)\s*(B|[KMGT]i?B)\/s/;
const PCT_RE = /^\[download\]\s+([\d.]+)%/;
const FORMATS_RE = /Downloading \d+ format\(s\):\s*(\S+)/;
const SPEED_SMOOTHING = 0.3;

// What yt-dlp does after the download, by the tag in front of its output lines.
const STAGES = [
  [/^\[Merger\]/, 'merging'],
  [/^\[(ExtractAudio\] Destination|VideoConvertor|VideoRemuxer)/, 'converting'],
  [/^\[(ModifyChapters|SplitChapters)\]/, 'cutting'],
  [/^\[(Metadata|EmbedThumbnail|EmbedSubtitle|ThumbnailsConvertor)\]/, 'tagging'],
  [/^\[Fixup\w*\]/, 'processing'],
];

function toBytes(value, unit) {
  return parseFloat(value) * (UNITS[unit] || 1);
}

function formatEta(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${sec}`
    : `${String(m).padStart(2, '0')}:${sec}`;
}

// Turns raw yt-dlp output into overall progress for one download. Video and
// audio are fetched as separate streams, so progress is combined across them,
// and the ETA comes from a smoothed speed instead of yt-dlp's jumpy value.
function createProgressTracker() {
  let buffer = '';
  let streams = 1;
  let index = -1;
  let speed = 0;
  let speedText = '';
  let eta = '';
  let percent = 0;
  let stage = 'starting';

  function handleLine(line) {
    for (const [re, name] of STAGES) {
      if (re.test(line)) {
        if (stage === name) return null;
        stage = name;
        return { percent, speed: '', eta: '', stage };
      }
    }

    const formats = line.match(FORMATS_RE);
    if (formats) {
      streams = Math.max(1, formats[1].split('+').length);
      index = -1;
      percent = 0;
      return null;
    }

    if (/^\[download\] Destination:/.test(line)) {
      index++;
      if (stage === 'downloading') return null;
      stage = 'downloading';
      return { percent, speed: '', eta: '', stage };
    }

    if (/^\[download\] .* has already been downloaded/.test(line)) {
      index++;
      return update(100, 0);
    }

    const pct = line.match(PCT_RE);
    if (!pct) return null;
    if (index < 0) index = 0;
    stage = 'downloading';

    const size = line.match(SIZE_RE);
    const total = size ? toBytes(size[1], size[2]) : 0;
    const rate = line.match(SPEED_RE);
    if (rate) {
      const bytes = toBytes(rate[1], rate[2]);
      if (bytes > 0) {
        speed = speed ? SPEED_SMOOTHING * bytes + (1 - SPEED_SMOOTHING) * speed : bytes;
        speedText = `${rate[1]}${rate[2]}/s`;
      }
    }
    return update(parseFloat(pct[1]), total);
  }

  function update(streamPct, total) {
    const p = Math.min(100, Math.max(0, streamPct));
    const done = Math.min(index, streams - 1);
    const overall = Math.min(100, (done * 100 + p) / streams);
    percent = Math.max(percent, overall);

    if (p >= 100) eta = formatEta(0);
    else if (total > 0 && speed > 0) eta = formatEta((total * (1 - p / 100)) / speed);

    return { percent, speed: speedText, eta, stage };
  }

  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split(/\r?\n|\r/);
      buffer = lines.pop();
      const updates = [];
      for (const raw of lines) {
        const result = handleLine(raw.trim());
        if (result) updates.push(result);
      }
      return updates;
    },
  };
}

module.exports = { createProgressTracker, formatEta, toBytes };

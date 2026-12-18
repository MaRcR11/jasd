'use strict';

const MEDIA_EXTS = new Set([
  'mp3',
  'm4a',
  'aac',
  'opus',
  'ogg',
  'flac',
  'wav',
  'mp4',
  'mkv',
  'webm',
  'mov',
]);

// A file name as JASD and yt-dlp may have written it, folded so both compare equal: yt-dlp
// swaps characters Windows forbids for full width look-alikes, JASD for "_".
function outputKey(name) {
  return String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\\/:*?"<>|\u29f8\u29f9_]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim();
}

function splitExt(file) {
  const i = file.lastIndexOf('.');
  return i > 0 ? [file.slice(0, i), file.slice(i + 1).toLowerCase()] : [file, ''];
}

// Media files of a folder by their key; temp and partial files are left out.
function indexMedia(files) {
  const map = new Map();
  for (const f of files) {
    if (f.startsWith('.')) continue;
    const [base, ext] = splitExt(f);
    if (!MEDIA_EXTS.has(ext)) continue;
    const key = outputKey(base);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ file: f, ext });
  }
  return map;
}

// The file that a download named `title` with extension `ext` would replace, if any.
function findOutput(files, title, ext) {
  const hit = (indexMedia(files).get(outputKey(title)) || []).find(
    (f) => f.ext === String(ext).toLowerCase()
  );
  return hit ? hit.file : null;
}

// Positions of the names that already have a media file, in any format.
function existingNames(files, names) {
  const index = indexMedia(files);
  const out = [];
  names.forEach((n, i) => {
    if (index.has(outputKey(n))) out.push(i);
  });
  return out;
}

module.exports = { outputKey, findOutput, existingNames, MEDIA_EXTS };

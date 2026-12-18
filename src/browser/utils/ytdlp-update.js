'use strict';

// Reads what "yt-dlp -U" printed.
function parseUpdateOutput(out, before, after) {
  const text = String(out || '');
  const err = text.match(/^ERROR:\s*(.+)$/m);
  if (before && after && before !== after) return { updated: true, version: after };
  if (/is up to date|already up to date/i.test(text))
    return { upToDate: true, version: after || before };
  if (/Updated yt-dlp to/i.test(text)) return { updated: true, version: after || before };
  return { error: err ? err[1].trim().slice(0, 240) : 'Update failed.', version: after || before };
}

module.exports = { parseUpdateOutput };

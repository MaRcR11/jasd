import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { classifyError } = require('../src/browser/utils/ytdlp-errors.js');
const { parseUpdateOutput } = require('../src/browser/utils/ytdlp-update.js');

describe('classifyError', () => {
  const cases = [
    ['ERROR: [youtube] abc: HTTP Error 429: Too Many Requests', 'rate_limited'],
    ["ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies", 'bot'],
    [
      'ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users.',
      'age',
    ],
    ['ERROR: [youtube] abc: Private video. Sign in if you have been granted access', 'private'],
    ['ERROR: [youtube] abc: Video unavailable', 'unavailable'],
    ['ERROR: [youtube] abc: This video is unavailable', 'unavailable'],
    ['ERROR: [youtube] abc: The uploader has not made this video available in your country', 'geo'],
    [
      'ERROR: Postprocessing: ffprobe and ffmpeg not found. Please install or provide the path',
      'ffmpeg',
    ],
    ['ERROR: [youtube] abc: Requested format is not available. Use --list-formats', 'format'],
    ['ERROR: unable to write data: [Errno 28] No space left on device', 'disk'],
    ['ERROR: [generic] Unsupported URL: https://example.com/', 'unsupported'],
    [
      'ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>',
      'network',
    ],
  ];
  it.each(cases)('%s', (line, reason) => {
    expect(classifyError(`WARNING: something\n${line}\n`).reason).toBe(reason);
  });

  it('keeps the last error line without its prefix', () => {
    const r = classifyError('ERROR: first\nERROR: [youtube] abc: Something odd happened\n');
    expect(r).toEqual({ reason: null, message: 'Something odd happened' });
  });

  it('ignores warnings without an error', () => {
    expect(classifyError('WARNING: Video unavailable in some formats')).toEqual({
      reason: null,
      message: '',
    });
  });
});

describe('parseUpdateOutput', () => {
  it('sees a new version', () => {
    expect(parseUpdateOutput('Updating to stable@2026.12.01', '2026.10.23', '2026.12.01')).toEqual({
      updated: true,
      version: '2026.12.01',
    });
  });
  it('sees an up to date yt-dlp', () => {
    expect(
      parseUpdateOutput('yt-dlp is up to date (stable@2026.10.23)', '2026.10.23', '2026.10.23')
    ).toEqual({ upToDate: true, version: '2026.10.23' });
  });
  it('reports why it cannot update', () => {
    const r = parseUpdateOutput(
      'ERROR: You installed yt-dlp with pip or using the wheel from PyPi; Use that to update',
      '2026.10.23',
      '2026.10.23'
    );
    expect(r.error).toMatch(/pip/);
  });
});

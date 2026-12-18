import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createProgressTracker } = require('../src/browser/utils/progress.js');

const feed = (tracker, lines) => tracker.push(lines.map((l) => l + '\n').join(''));

describe('createProgressTracker', () => {
  it('reports what yt-dlp does after the download', () => {
    const t = createProgressTracker();
    const stages = feed(t, [
      '[youtube] abc: Downloading webpage',
      '[download] Destination: a.f137.mp4',
      '[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05',
      '[download] 100% of 10.00MiB in 00:00:10 at 1.00MiB/s',
      '[Merger] Merging formats into "a.mp4"',
      '[ModifyChapters] Removing chapters from a.mp4',
      '[FixupM4a] Correcting container of "a.m4a"',
      '[ExtractAudio] Destination: a.mp3',
      '[Metadata] Adding metadata to "a.mp3"',
      '[EmbedThumbnail] ffmpeg: Adding thumbnail to "a.mp3"',
    ]).map((u) => u.stage);
    expect(stages).toEqual([
      'downloading',
      'downloading',
      'downloading',
      'merging',
      'cutting',
      'processing',
      'converting',
      'tagging',
    ]);
  });

  it('keeps the percent while processing', () => {
    const t = createProgressTracker();
    feed(t, ['[download] 100% of 10.00MiB in 00:00:10 at 1.00MiB/s']);
    const [u] = feed(t, ['[ExtractAudio] Destination: a.mp3']);
    expect(u).toEqual({ percent: 100, speed: '', eta: '', stage: 'converting' });
  });

  it('reports progress for a single stream', () => {
    const t = createProgressTracker();
    const [u] = feed(t, ['[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05']);
    expect(u).toEqual({ percent: 50, speed: '1.00MiB/s', eta: '00:05', stage: 'downloading' });
  });

  it('keeps the last ETA and speed when yt-dlp reports Unknown', () => {
    const t = createProgressTracker();
    feed(t, ['[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05']);
    const [u] = feed(t, ['[download]  50.0% of 10.00MiB at Unknown B/s ETA Unknown']);
    expect(u.eta).toBe('00:05');
    expect(u.speed).toBe('1.00MiB/s');
  });

  it('combines video and audio streams without jumping back to 0', () => {
    const t = createProgressTracker();
    const updates = feed(t, [
      '[info] abc: Downloading 1 format(s): 135+140',
      '[download] Destination: video.f135.mp4',
      '[download] 100% of 28.26MiB in 00:00:02 at 11.21MiB/s',
      '[download] Destination: audio.f140.m4a',
      '[download]   0.0% of 3.70MiB at 649.78KiB/s ETA 00:05',
      '[download] 100% of 3.70MiB in 00:00:01 at 4.00MiB/s',
    ]);
    expect(updates.map((u) => u.percent)).toEqual([0, 50, 50, 100]);
  });

  it('never lets percent go backwards', () => {
    const t = createProgressTracker();
    feed(t, ['[download]  40.0% of ~ 100.00MiB at 1.00MiB/s ETA 01:00']);
    const [u] = feed(t, ['[download]  39.0% of ~ 103.00MiB at 1.00MiB/s ETA 01:02']);
    expect(u.percent).toBe(40);
  });

  it('smooths the speed for the ETA', () => {
    const t = createProgressTracker();
    feed(t, ['[download]  0.0% of 100.00MiB at 10.00MiB/s ETA 00:10']);
    const [u] = feed(t, ['[download]  0.0% of 100.00MiB at 1.00MiB/s ETA 01:40']);
    // 0.3 * 1 + 0.7 * 10 = 7.3 MiB/s -> 100 / 7.3 ≈ 14 s
    expect(u.eta).toBe('00:14');
  });

  it('formats long ETAs with hours', () => {
    const t = createProgressTracker();
    const [u] = feed(t, ['[download]  0.0% of 7.00GiB at 1.00MiB/s ETA 02:00:00']);
    expect(u.eta).toBe('1:59:28');
  });

  it('handles lines split across chunks', () => {
    const t = createProgressTracker();
    expect(t.push('[download]  25.0% of 4.00')).toEqual([]);
    const [u] = t.push('MiB at 1.00MiB/s ETA 00:03\n');
    expect(u.percent).toBe(25);
    expect(u.eta).toBe('00:03');
  });

  it('treats an already downloaded file as complete', () => {
    const t = createProgressTracker();
    const [u] = feed(t, ['[download] video.mp4 has already been downloaded']);
    expect(u.percent).toBe(100);
    expect(u.eta).toBe('00:00');
  });
});

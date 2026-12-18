import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import {
  DEFAULT_OPTIONS,
  LIST_DEFAULTS,
  normalizeOptions,
  normalizeUrl,
  parseTime,
  clipRange,
  toRequest,
  fileExt,
  availableHeights,
  closestHeight,
  parseItems,
  cleanSubLangs,
  splitUrls,
  urlsFromFile,
  folderName,
  subfolder,
} from '../src/js/lib/download-options.js';

const require = createRequire(import.meta.url);
const {
  buildDownloadArgs,
  netArgs,
  metaArg,
  sectionArg,
  videoFormat,
} = require('../src/browser/utils/ytdlp-args.js');

describe('normalizeUrl', () => {
  it('accepts http and https links', () => {
    expect(normalizeUrl(' https://www.youtube.com/watch?v=abc ')).toEqual({
      url: 'https://www.youtube.com/watch?v=abc',
    });
    expect(normalizeUrl('http://example.com/a').url).toBe('http://example.com/a');
  });

  it('adds https to bare domains', () => {
    expect(normalizeUrl('youtu.be/abc').url).toBe('https://youtu.be/abc');
    expect(normalizeUrl('www.youtube.com/watch?v=x').url).toBe('https://www.youtube.com/watch?v=x');
    expect(normalizeUrl('//vimeo.com/1').url).toBe('https://vimeo.com/1');
    expect(normalizeUrl('localhost:8080/v').url).toBe('https://localhost:8080/v');
  });

  it('rejects search words and other schemes', () => {
    expect(normalizeUrl('')).toEqual({ error: 'url_empty' });
    expect(normalizeUrl('bailando')).toEqual({ error: 'url_invalid' });
    expect(normalizeUrl('some random words')).toEqual({ error: 'url_invalid' });
    expect(normalizeUrl('ftp://example.com/x')).toEqual({ error: 'url_scheme' });
    expect(normalizeUrl('javascript:alert(1)')).toEqual({ error: 'url_scheme' });
    expect(normalizeUrl('file:///C:/x.mp4')).toEqual({ error: 'url_scheme' });
    expect(normalizeUrl('https://nodot')).toEqual({ error: 'url_invalid' });
    expect(normalizeUrl('ytsearch:bailando')).toEqual({ error: 'url_scheme' });
  });
});

describe('normalizeOptions', () => {
  it('fills defaults and drops unknown values', () => {
    expect(normalizeOptions(null)).toEqual(DEFAULT_OPTIONS);
    const o = normalizeOptions({
      mode: 'audio',
      audioFormat: 'ogg',
      videoQuality: '1080',
      sponsorBlock: 'cut',
      rateLimit: 'fast',
      container: 'avi',
      subLangs: 'en, de',
    });
    expect(o.mode).toBe('audio');
    expect(o.audioFormat).toBe('mp3');
    expect(o.videoQuality).toBe(1080);
    expect(o.sponsorBlock).toBe('off');
    expect(o.rateLimit).toBe('');
    expect(o.subLangs).toBe('en,de');
    expect(o.container).toBe('mp4');
    expect(normalizeOptions({ videoQuality: 240 }).videoQuality).toBe(240);
    expect(normalizeOptions({ videoQuality: 99999 }).videoQuality).toBe('best');
  });

  it('uses the given base for gaps', () => {
    expect(normalizeOptions({}, LIST_DEFAULTS).mode).toBe('audio');
    expect(normalizeOptions({}, LIST_DEFAULTS).embedThumbnail).toBe(true);
  });

  it('cleans subtitle languages', () => {
    expect(cleanSubLangs('en.*, -live_chat')).toBe('en.*,-live_chat');
    expect(cleanSubLangs('en; rm -rf')).toBe('');
  });
});

describe('times and clips', () => {
  it('parses seconds and clock times', () => {
    expect(parseTime('')).toBe(null);
    expect(parseTime('90')).toBe(90);
    expect(parseTime('1:30')).toBe(90);
    expect(parseTime('1:02:03')).toBe(3723);
    expect(parseTime('0:30.5')).toBe(30.5);
    expect(parseTime('1:75')).toBeNaN();
    expect(parseTime('abc')).toBeNaN();
  });

  it('checks the range', () => {
    expect(clipRange('', '')).toEqual({});
    expect(clipRange('0:30', '1:45')).toEqual({ clipStart: 30, clipEnd: 105 });
    expect(clipRange('', '1:00')).toEqual({ clipStart: 0, clipEnd: 60 });
    expect(clipRange('1:00', '')).toEqual({ clipStart: 60, clipEnd: null });
    expect(clipRange('2:00', '1:00')).toEqual({ error: 'opt_clip_invalid' });
    expect(clipRange('x', '')).toEqual({ error: 'opt_clip_invalid' });
  });
});

describe('formats', () => {
  const formats = [
    { vcodec: 'avc1', resolution: '1920x1080', fps: 30, filesize: 5e6 },
    { vcodec: 'vp9', resolution: '1920x1080', fps: 60, filesize: 9e6 },
    { vcodec: 'avc1', resolution: '1280x720', fps: 30 },
    { vcodec: 'none', acodec: 'opus', resolution: 'audio only' },
  ];

  it('lists offered heights best first', () => {
    expect(availableHeights(formats)).toEqual([
      { height: 1080, fps: 60, size: 9e6 },
      { height: 720, fps: 30, size: null },
    ]);
  });

  it('picks the stored height or the next lower one', () => {
    expect(closestHeight('best', [1080, 720])).toBe('best');
    expect(closestHeight(1080, [1080, 720])).toBe(1080);
    expect(closestHeight(1440, [1080, 720])).toBe(1080);
    expect(closestHeight(480, [1080, 720])).toBe(720);
  });

  it('reads playlist items', () => {
    expect([...parseItems('1-3, 5,x')]).toEqual([1, 2, 3, 5]);
    expect(parseItems('').size).toBe(0);
  });
});

describe('toRequest', () => {
  it('combines options and settings', () => {
    const r = toRequest(
      { ...DEFAULT_OPTIONS, videoQuality: 720, writeSubs: true },
      { outputDir: 'D:/x', proxy: 'socks5://h:1', concurrentFragments: 4, downloadArchive: true }
    );
    expect(r).toMatchObject({
      outputDir: 'D:/x',
      audioOnly: false,
      formatHeight: 720,
      writeSubs: true,
      proxy: 'socks5://h:1',
      concurrentFragments: 4,
      useArchive: true,
      forceOverwrite: false,
    });
    expect(fileExt(DEFAULT_OPTIONS)).toBe('mp4');
  });

  it('drops subtitles for audio and unknown fragment counts', () => {
    const r = toRequest(
      { ...DEFAULT_OPTIONS, mode: 'audio', writeSubs: true },
      { concurrentFragments: 3 }
    );
    expect(r.writeSubs).toBe(false);
    expect(r.concurrentFragments).toBe(1);
    expect(r.formatHeight).toBe(null);
  });
});

describe('yt-dlp arguments', () => {
  const ctx = {
    template: 'T/%(title)s.%(ext)s',
    cookieFile: 'C/cookies.txt',
    archiveFile: 'A.txt',
  };
  const value = (args, flag) => args[args.indexOf(flag) + 1];

  it('uses browser cookies before the cookie file', () => {
    expect(netArgs({}, 'c.txt')).toEqual(['--cookies', 'c.txt']);
    expect(netArgs({ cookiesFromBrowser: 'firefox' }, 'c.txt')).toEqual([
      '--cookies-from-browser',
      'firefox',
    ]);
    expect(netArgs({ cookiesFromBrowser: 'evil; rm' }, null)).toEqual([]);
  });

  it('builds audio downloads', () => {
    const args = buildDownloadArgs(
      { audioOnly: true, audioFormat: 'flac', audioQuality: '320K', embedThumbnail: true },
      ctx
    );
    expect(value(args, '--audio-format')).toBe('flac');
    expect(value(args, '--audio-quality')).toBe('320K');
    expect(args).toContain('--embed-thumbnail');
    expect(args).not.toContain('--write-subs');
  });

  it('crops the cover of audio files to a square only when asked', () => {
    const audio = { audioOnly: true, audioFormat: 'mp3', embedThumbnail: true };
    expect(buildDownloadArgs(audio, ctx)).not.toContain('--ppa');
    const args = buildDownloadArgs({ ...audio, squareCover: true }, ctx);
    expect(value(args, '--convert-thumbnails')).toBe('jpg');
    expect(value(args, '--ppa')).toMatch(/^ThumbnailsConvertor\+ffmpeg_o:.*crop='min\(iw,ih\)'/);
    expect(
      buildDownloadArgs({ container: 'mp4', embedThumbnail: true, squareCover: true }, ctx)
    ).not.toContain('--ppa');
  });

  it('caps the video height', () => {
    expect(videoFormat('mkv', 720, '0', false)).toMatch(/^bestvideo\[height<=720\]\+/);
    expect(videoFormat('mp4', null, '0', false)).not.toContain('height');
    const args = buildDownloadArgs({ container: 'webm', formatHeight: 1080 }, ctx);
    expect(value(args, '-f')).toContain('[height<=1080]');
    expect(value(args, '--merge-output-format')).toBe('webm');
  });

  it('adds the new options', () => {
    const args = buildDownloadArgs(
      {
        container: 'mp4',
        writeSubs: true,
        subLangs: 'en,de',
        embedChapters: true,
        sponsorBlock: 'remove',
        clipStart: 30,
        clipEnd: 90,
        concurrentFragments: 8,
        useArchive: true,
        rateLimit: '2M',
      },
      ctx
    );
    expect(value(args, '--sub-langs')).toBe('en,de');
    expect(args).toContain('--embed-chapters');
    expect(value(args, '--sponsorblock-remove')).toBe(
      'sponsor,selfpromo,interaction,music_offtopic'
    );
    expect(value(args, '--download-sections')).toBe('*30-90');
    expect(args).toContain('--force-keyframes-at-cuts');
    expect(value(args, '--concurrent-fragments')).toBe('8');
    expect(value(args, '--download-archive')).toBe('A.txt');
    expect(value(args, '-r')).toBe('2M');
  });

  it('leaves the archive and overwrite out where they would hurt', () => {
    const forced = buildDownloadArgs({ forceOverwrite: true, useArchive: true }, ctx);
    expect(forced).toContain('--force-overwrites');
    expect(forced).not.toContain('--download-archive');
    // A resume must keep the .part files.
    expect(buildDownloadArgs({ forceOverwrite: true, resume: true }, ctx)).not.toContain(
      '--force-overwrites'
    );
  });

  it('ignores invalid values', () => {
    const args = buildDownloadArgs(
      { rateLimit: '2M; x', subLangs: 'en de', audioOnly: true, audioQuality: '--exec' },
      ctx
    );
    expect(args).not.toContain('-r');
    expect(value(args, '--audio-quality')).toBe('0');
  });

  it('writes list tags as metadata', () => {
    expect(metaArg('artist', 'AC/DC: Live 100%')).toBe(
      'pre_process:AC/DC\\: Live 100%%#jasd:(?P<meta_artist>.+)#jasd'
    );
    const args = buildDownloadArgs(
      {
        addMetadata: true,
        meta: { artist: 'Paradisio', title: 'Bailando', album: '', date: '1996' },
      },
      ctx
    );
    const parsed = args.filter((_, i) => args[i - 1] === '--parse-metadata');
    expect(parsed).toHaveLength(3);
    expect(parsed[1]).toBe('pre_process:Bailando#jasd:(?P<meta_title>.+)#jasd');
    expect(buildDownloadArgs({ meta: { artist: 'x' } }, ctx)).not.toContain('--parse-metadata');
  });

  it('formats sections', () => {
    expect(sectionArg(0, null)).toBe(null);
    expect(sectionArg(60, null)).toBe('*60-inf');
    expect(sectionArg(10, 5)).toBe(null);
  });
});

describe('splitUrls', () => {
  it('finds every link in pasted text, once each', () => {
    const text = `https://youtu.be/a
      youtu.be/b, https://youtu.be/a
      <https://example.com/x>`;
    expect(splitUrls(text)).toEqual({
      urls: ['https://youtu.be/a', 'https://youtu.be/b', 'https://example.com/x'],
      invalid: 0,
      error: null,
    });
  });

  it('counts words that are no link', () => {
    expect(splitUrls('see https://youtu.be/a here')).toMatchObject({
      urls: ['https://youtu.be/a'],
      invalid: 2,
    });
  });

  it('gives the error of the first word when nothing is a link', () => {
    expect(splitUrls('ftp://x.org/a')).toEqual({ urls: [], invalid: 1, error: 'url_scheme' });
    expect(splitUrls('   ')).toEqual({ urls: [], invalid: 0, error: 'url_empty' });
  });
});

describe('urlsFromFile', () => {
  it('reads Windows and macOS shortcuts', () => {
    expect(urlsFromFile('a.url', '[InternetShortcut]\r\nURL=https://youtu.be/a\r\n')).toBe(
      'https://youtu.be/a'
    );
    expect(
      urlsFromFile('a.webloc', '<dict><key>URL</key><string>https://youtu.be/b</string></dict>')
    ).toBe('https://youtu.be/b');
  });

  it('skips comment lines of playlists and text files', () => {
    expect(
      splitUrls(urlsFromFile('a.m3u', '#EXTM3U\n#EXTINF:1,x\nhttps://youtu.be/c')).urls
    ).toEqual(['https://youtu.be/c']);
  });
});

describe('folderName and subfolder', () => {
  it('makes one safe folder name', () => {
    expect(folderName('  AC/DC: Live?  ')).toBe('AC_DC_ Live_');
    expect(folderName('...hidden.')).toBe('hidden');
    expect(folderName('CON')).toBe('CON_');
    expect(folderName('')).toBe('');
    expect(folderName('x'.repeat(200))).toHaveLength(80);
  });

  it('joins with the separator of the output folder', () => {
    expect(subfolder('C:\\Music\\', 'Electronic')).toBe('C:\\Music\\Electronic');
    expect(subfolder('/home/me/Music', 'Mix 1')).toBe('/home/me/Music/Mix 1');
    expect(subfolder('/home/me/Music', '')).toBe('/home/me/Music');
    expect(subfolder('', 'Electronic')).toBe('');
  });
});

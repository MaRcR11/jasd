import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { detectFormat } from '../src/js/lib/tracklist.js';
import { parseImport, isImportFormat } from '../src/js/lib/importers.js';

const require = createRequire(import.meta.url);
const { decodeText, encodeText } = require('../src/browser/utils/text-encoding.js');

const rows = (list) => list.lines.map((l) => [l.artist, l.title, l.album, l.year, l.section]);

describe('detecting playlist files', () => {
  it('goes by extension, then by content', () => {
    expect(detectFormat('a.m3u8')).toBe('m3u');
    expect(detectFormat('a.pls')).toBe('pls');
    expect(detectFormat('a.xspf')).toBe('xspf');
    expect(detectFormat('Library.xml', '<?xml?><plist version="1.0">')).toBe('plist');
    expect(detectFormat('list.xml', '<playlist version="1" xmlns="http://xspf.org/ns/0/">')).toBe(
      'xspf'
    );
    expect(detectFormat('Playlist1.json')).toBe('json');
    expect(detectFormat('list.txt', '#EXTM3U\n')).toBe('m3u');
    expect(detectFormat('list.txt', 'A - B\n')).toBe('txt');
    expect(isImportFormat('m3u')).toBe(true);
    expect(isImportFormat('csv')).toBe(false);
  });
});

describe('M3U', () => {
  it('reads EXTINF names, falls back to file names and keeps the playlist name', () => {
    const text = [
      '#EXTM3U',
      '#PLAYLIST:Road Trip',
      '#EXTINF:215,Band - Song (2001)',
      'C:\\Music\\Band - Song.mp3',
      '#EXTINF:-1 tvg-id="x",Just A Title',
      'https://example.com/stream',
      '#EXTALB:Record',
      'file:///music/Other%20Band%20-%20Other%20Song.flac',
    ].join('\r\n');
    expect(rows(parseImport(text, 'm3u'))).toEqual([
      ['Band', 'Song', '', '2001', 'Road Trip'],
      ['', 'Just A Title', '', '', 'Road Trip'],
      ['Other Band', 'Other Song', 'Record', '', 'Road Trip'],
    ]);
  });
});

describe('PLS', () => {
  it('reads titles in file order', () => {
    const text =
      '[playlist]\nFile2=/b.mp3\nTitle2=B - Two\nFile1=/x/A - One.mp3\nNumberOfEntries=2\n';
    expect(rows(parseImport(text, 'pls')).map((r) => r.slice(0, 2))).toEqual([
      ['A', 'One'],
      ['B', 'Two'],
    ]);
  });
});

describe('XSPF', () => {
  it('reads creator, title and album', () => {
    const text = `<?xml version="1.0"?>
<playlist version="1" xmlns="http://xspf.org/ns/0/">
  <title>My &amp; Mix</title>
  <trackList>
    <track><title>Song &#8211; Live</title><creator>Band</creator><album>Rec</album></track>
    <track><location>file:///A%20-%20B.mp3</location></track>
  </trackList>
</playlist>`;
    expect(rows(parseImport(text, 'xspf'))).toEqual([
      ['Band', 'Song – Live', 'Rec', '', 'My & Mix'],
      ['A', 'B', '', '', 'My & Mix'],
    ]);
  });
});

describe('Apple Music / iTunes library XML', () => {
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Major Version</key><integer>1</integer>
  <key>Tracks</key>
  <dict>
    <key>101</key>
    <dict>
      <key>Track ID</key><integer>101</integer>
      <key>Name</key><string>Song</string>
      <key>Artist</key><string>Band &amp; Co</string>
      <key>Album</key><string>Rec</string>
      <key>Year</key><integer>1999</integer>
      <key>Compilation</key><true/>
    </dict>
    <key>102</key>
    <dict>
      <key>Track ID</key><integer>102</integer>
      <key>Name</key><string>Other</string>
      <key>Album Artist</key><string>Someone</string>
    </dict>
  </dict>
  <key>Playlists</key>
  <array>
    <dict>
      <key>Name</key><string>Library</string>
      <key>Master</key><true/>
      <key>Playlist Items</key>
      <array><dict><key>Track ID</key><integer>101</integer></dict></array>
    </dict>
    <dict>
      <key>Name</key><string>Favourites</string>
      <key>Playlist Items</key>
      <array>
        <dict><key>Track ID</key><integer>102</integer></dict>
        <dict><key>Track ID</key><integer>101</integer></dict>
      </array>
    </dict>
    <dict>
      <key>Name</key><string>Empty</string>
      <key>Playlist Items</key>
      <array></array>
    </dict>
  </array>
</dict>
</plist>`;

  it('reads playlists as sections in their order', () => {
    expect(rows(parseImport(text, 'plist'))).toEqual([
      ['Someone', 'Other', '', '', 'Favourites'],
      ['Band & Co', 'Song', 'Rec', '1999', 'Favourites'],
    ]);
  });

  it('reads all tracks when there is no playlist', () => {
    const lib = text.replace(/<key>Playlists<\/key>[\s\S]*<\/array>/, '');
    expect(parseImport(lib, 'plist').lines.map((l) => l.title)).toEqual(['Song', 'Other']);
  });
});

describe('Spotify account data JSON', () => {
  it('reads playlists with their items', () => {
    const text = JSON.stringify({
      playlists: [
        {
          name: 'Chill',
          items: [
            { track: { trackName: 'Song', artistName: 'Band', albumName: 'Rec' } },
            { track: null, episode: { episodeName: 'Talk' } },
          ],
        },
      ],
    });
    expect(rows(parseImport(text, 'json'))).toEqual([['Band', 'Song', 'Rec', '', 'Chill']]);
  });

  it('reads the saved tracks of the library', () => {
    const text = JSON.stringify({ tracks: [{ artist: 'A', album: 'R', track: 'T', uri: 'x' }] });
    expect(rows(parseImport(text, 'json'))).toEqual([['A', 'T', 'R', '', '']]);
  });

  it('reads a plain list of tracks with artist arrays', () => {
    const text = JSON.stringify([{ name: 'T', artists: [{ name: 'A' }, { name: 'B' }] }]);
    expect(rows(parseImport(text, 'json'))[0].slice(0, 2)).toEqual(['A, B', 'T']);
  });

  it('returns nothing for broken JSON', () => expect(parseImport('{', 'json').lines).toEqual([]));
});

describe('text encodings', () => {
  const sample = 'Name\tArtist\rSöng\tBänd\r';

  it('reads and writes UTF-16 LE with its byte order mark', () => {
    const buf = encodeText(sample, 'utf16le', true);
    expect([...buf.subarray(0, 2)]).toEqual([0xff, 0xfe]);
    const back = decodeText(buf);
    expect(back).toEqual({ text: sample, encoding: 'utf16le', bom: true });
    expect(encodeText(back.text, back.encoding, back.bom).equals(buf)).toBe(true);
  });

  it('reads and writes UTF-16 BE', () => {
    const buf = encodeText(sample, 'utf16be', true);
    expect([...buf.subarray(0, 2)]).toEqual([0xfe, 0xff]);
    expect(decodeText(buf)).toEqual({ text: sample, encoding: 'utf16be', bom: true });
  });

  it('spots UTF-16 LE without a mark', () =>
    expect(decodeText(Buffer.from(sample, 'utf16le')).encoding).toBe('utf16le'));

  it('keeps a UTF-8 byte order mark', () => {
    const buf = encodeText('A - B', 'utf8', true);
    expect(decodeText(buf)).toEqual({ text: 'A - B', encoding: 'utf8', bom: true });
  });

  it('falls back to Latin-1 for other bytes', () => {
    const buf = Buffer.from('Bänd - Söng', 'latin1');
    const back = decodeText(buf);
    expect(back).toMatchObject({ text: 'Bänd - Söng', encoding: 'latin1' });
    expect(encodeText(back.text, back.encoding).equals(buf)).toBe(true);
  });
});

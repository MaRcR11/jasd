import { describe, it, expect } from 'vitest';
import {
  detectFormat,
  parseTrackLine,
  parseTrackList,
  addTrack,
  removeLine,
  insertLine,
  serializeTrackList,
  searchQuery,
  trackFilename,
} from '../src/js/lib/tracklist.js';

const TXT = [
  '\t### ROCK ###',
  'Band One - First Song (1999)',
  'Band One - Second Song (Live) ()',
  '',
  '\t### GAMES ###',
  'Some Game - Main Theme',
  'Another Game - ',
  'Just a note',
  '',
].join('\r\n');

const tracks = (list) => list.lines.filter((l) => l.type === 'track');

describe('parseTrackLine', () => {
  it('reads artist, title and year', () =>
    expect(parseTrackLine('A - B (2001)')).toEqual({ artist: 'A', title: 'B', year: '2001' }));
  it('keeps other brackets in the title', () =>
    expect(parseTrackLine('A - B (Remix) (2004)')).toEqual({
      artist: 'A',
      title: 'B (Remix)',
      year: '2004',
    }));
  it('accepts empty year brackets', () => expect(parseTrackLine('A - B ()').year).toBe(''));
  it('splits on the first separator only', () =>
    expect(parseTrackLine('Console - Channel - Menu').title).toBe('Channel - Menu'));
  it('accepts an en dash', () => expect(parseTrackLine('A – B').artist).toBe('A'));
  it('rejects lines without a title', () => {
    expect(parseTrackLine('Artist - ')).toBeNull();
    expect(parseTrackLine('Just a name')).toBeNull();
  });
});

describe('parseTrackList (txt)', () => {
  const list = parseTrackList(TXT);

  it('finds sections, tracks and notes', () => {
    expect(list.sections).toEqual(['ROCK', 'GAMES']);
    expect(tracks(list).map((l) => [l.section, l.artist, l.title])).toEqual([
      ['ROCK', 'Band One', 'First Song'],
      ['ROCK', 'Band One', 'Second Song (Live)'],
      ['GAMES', 'Some Game', 'Main Theme'],
    ]);
    expect(list.lines.filter((l) => l.type === 'note').map((l) => l.text)).toEqual([
      'Another Game - ',
      'Just a note',
    ]);
  });

  it('writes the file back unchanged', () => expect(serializeTrackList(list)).toBe(TXT));

  it('keeps a byte order mark', () => {
    const withBom = '\uFEFF' + TXT;
    expect(serializeTrackList(parseTrackList(withBom))).toBe(withBom);
  });
});

describe('editing a txt list', () => {
  const list = parseTrackList(TXT);

  it('adds a track at the end of its section', () => {
    const next = addTrack(list, { artist: 'New', title: 'Track', year: '2020', section: 'ROCK' });
    expect(next.raw[next.inserted]).toBe('New - Track (2020)');
    expect(next.inserted).toBe(3);
    expect(next.raw[4]).toBe('');
  });

  it('adds a new section at the end with the same header style', () => {
    const next = addTrack(list, { artist: 'X', title: 'Y', section: 'JAZZ' });
    expect(next.raw.slice(-4)).toEqual(['', '\t### JAZZ ###', 'X - Y', '']);
    expect(next.sections).toContain('JAZZ');
  });

  it('starts an empty file without a header', () => {
    const next = addTrack(parseTrackList(''), { artist: 'A', title: 'B', section: '' });
    expect(serializeTrackList(next)).toBe('A - B\n');
  });

  it('removing an added line restores the file', () => {
    const next = addTrack(list, { artist: 'New', title: 'Track', section: 'GAMES' });
    expect(serializeTrackList(removeLine(next, next.inserted))).toBe(TXT);
  });

  it('undo puts a deleted line back', () => {
    const index = tracks(list)[0].index;
    const removed = removeLine(list, index);
    expect(serializeTrackList(insertLine(removed, index, list.raw[index]))).toBe(TXT);
  });
});

describe('csv lists', () => {
  const CSV = 'Artist;Title;Year;Genre\nA;"B; with semicolon";2001;Rock\nC;D;;Pop\n';

  it('detects the format from the file name', () => {
    expect(detectFormat('list.csv')).toBe('csv');
    expect(detectFormat('list.txt')).toBe('txt');
  });

  it('reads columns from the header and the delimiter', () => {
    const list = parseTrackList(CSV, 'csv');
    expect(tracks(list).map((l) => [l.artist, l.title, l.year, l.section])).toEqual([
      ['A', 'B; with semicolon', '2001', 'Rock'],
      ['C', 'D', '', 'Pop'],
    ]);
    expect(serializeTrackList(list)).toBe(CSV);
  });

  it('adds rows in the same layout and quotes when needed', () => {
    const next = addTrack(parseTrackList(CSV, 'csv'), {
      artist: 'E',
      title: 'F "quoted"',
      year: '1990',
      section: 'Rock',
    });
    expect(next.raw[next.inserted]).toBe('E;"F ""quoted""";1990;Rock');
    expect(next.inserted).toBe(2);
  });

  it('writes a header into an empty csv', () => {
    const next = addTrack(parseTrackList('', 'csv'), { artist: 'A', title: 'B', section: '' });
    expect(serializeTrackList(next)).toBe('artist,title,year,section\nA,B,,\n');
  });
});

describe('download helpers', () => {
  it('searches by artist and title', () =>
    expect(searchQuery({ artist: 'A', title: 'B' })).toBe('A - B'));
  it('makes a safe file name', () =>
    expect(trackFilename({ artist: 'AC/DC', title: 'What? <Live>.' })).toBe(
      'AC_DC - What_ _Live_'
    ));
});

import { describe, it, expect } from 'vitest';
import {
  detectFormat,
  parseTrackLine,
  parseTrackList,
  addTrack,
  removeLine,
  insertLine,
  insertLines,
  removeLines,
  buildListText,
  updateTrack,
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
    expect(serializeTrackList(next)).toBe('artist,title,album,year,section\nA,B,,,\n');
  });
});

describe('stable ids and in place edits', () => {
  const list = parseTrackList(TXT);

  it('keeps ids of untouched lines when a line is added', () => {
    const before = tracks(list).map((l) => l.id);
    const next = addTrack(list, { artist: 'N', title: 'T', section: 'ROCK' });
    const after = tracks(next).filter((l) => l.index !== next.inserted);
    expect(after.map((l) => l.id)).toEqual(before);
    expect(after.every((l) => l.text === next.raw[l.index])).toBe(true);
  });

  it('keeps ids when a new section makes a full parse', () => {
    const before = tracks(list).map((l) => l.id);
    const next = addTrack(list, { artist: 'N', title: 'T', section: 'NEW' });
    expect(
      tracks(next)
        .slice(0, before.length)
        .map((l) => l.id)
    ).toEqual(before);
  });

  it('keeps ids when the file is parsed again after a change elsewhere', () => {
    const changed = TXT.replace('Some Game - Main Theme', 'Some Game - Other Theme');
    const next = parseTrackList(changed, 'txt', list);
    expect(tracks(next)[0].id).toBe(tracks(list)[0].id);
    expect(tracks(next)[2].id).not.toBe(tracks(list)[2].id);
  });

  it('does not change the list it was given', () => {
    const indexes = list.lines.map((l) => l.index);
    removeLine(list, 1);
    addTrack(list, { artist: 'N', title: 'T', section: 'ROCK' });
    expect(list.lines.map((l) => l.index)).toEqual(indexes);
  });

  it('removes many lines and puts them back', () => {
    const drop = tracks(list).map((l) => l.index);
    const removed = removeLines(list, drop);
    expect(tracks(removed)).toHaveLength(0);
    expect(removed.sections).toEqual(['ROCK', 'GAMES']);
    const back = insertLines(
      removed,
      drop.map((index) => ({ index, text: list.raw[index] }))
    );
    expect(serializeTrackList(back)).toBe(TXT);
    expect(tracks(back).map((l) => l.section)).toEqual(['ROCK', 'ROCK', 'GAMES']);
  });

  it('gives inserted lines the section they land in', () => {
    const next = insertLine(list, 6, 'Inserted - Track');
    expect(next.lines[6]).toMatchObject({ type: 'track', section: 'GAMES', title: 'Track' });
  });

  it('parses again when a header is removed', () => {
    const next = removeLine(list, 4);
    expect(next.sections).toEqual(['ROCK']);
    expect(tracks(next).map((l) => l.section)).toEqual(['ROCK', 'ROCK', 'ROCK']);
  });

  it('adds an unsectioned track before the first header', () => {
    const next = addTrack(list, { artist: 'Loose', title: 'Track', section: '' });
    expect(next.raw.slice(0, 2)).toEqual(['Loose - Track', '']);
    expect(next.lines[0].section).toBe('');
    expect(next.lines[2].section).toBe('ROCK');
    expect(next.sections).toEqual(['', 'ROCK', 'GAMES']);
  });
});

describe('playlist exports as csv', () => {
  it('reads an Exportify style export', () => {
    const csv =
      '"Track URI","Track Name","Artist Name(s)","Album Name","Album Release Date"\n' +
      '"spotify:track:1","Song","Band A,Band B","Record","2019-05-03"\n';
    const list = parseTrackList(csv, detectFormat('liked.csv', csv));
    expect(tracks(list)[0]).toMatchObject({
      artist: 'Band A,Band B',
      title: 'Song',
      album: 'Record',
      year: '2019',
    });
  });

  it('reads a playlist tool export with playlist names as sections', () => {
    const csv = 'Track name,Artist name,Album,Playlist name,Type\nSong,Band,Rec,Party,Playlist\n';
    const list = parseTrackList(csv, 'csv');
    expect(tracks(list)[0]).toMatchObject({ section: 'Party', album: 'Rec' });
  });

  it('detects a tab separated Apple Music text export by its content', () => {
    const tsv = 'Name\tArtist\tComposer\tAlbum\tGenre\tYear\rSong\tBand\t\tRec\tRock\t1999\r';
    expect(detectFormat('Playlist.txt', tsv)).toBe('csv');
    const list = parseTrackList(tsv, 'csv');
    expect(list.eol).toBe('\r');
    expect(tracks(list)[0]).toMatchObject({
      artist: 'Band',
      title: 'Song',
      album: 'Rec',
      section: 'Rock',
      year: '1999',
    });
    expect(serializeTrackList(list)).toBe(tsv);
    const next = addTrack(list, { artist: 'X', title: 'Y', year: '2000', section: 'Rock' });
    expect(next.raw[next.inserted]).toBe('Y\tX\t\t\tRock\t2000');
  });

  it('prefers a playlist column over a genre column for sections', () => {
    const csv = 'artist,title,genre,playlist\nA,B,Rock,Mine\n';
    expect(tracks(parseTrackList(csv, 'csv'))[0].section).toBe('Mine');
  });
});

describe('building a list from tracks', () => {
  const items = [
    { artist: 'A', title: 'One', year: '2001', section: 'Mix' },
    { artist: 'B', title: 'Two', section: '' },
    { artist: 'C', title: 'Three, "quoted"', album: 'Rec', section: 'Mix' },
  ];

  it('writes a text list with sections', () => {
    const text = buildListText(items, 'txt');
    expect(text).toBe('B - Two\n\n### Mix ###\nA - One (2001)\nC - Three, "quoted"\n');
    expect(tracks(parseTrackList(text)).map((l) => l.section)).toEqual(['', 'Mix', 'Mix']);
  });

  it('writes a csv list', () => {
    const text = buildListText(items, 'csv');
    expect(text.split('\n')[3]).toBe('C,"Three, ""quoted""",Rec,,Mix');
    expect(tracks(parseTrackList(text, 'csv'))[2].title).toBe('Three, "quoted"');
  });
});

describe('updating a track', () => {
  const list = parseTrackList(TXT);
  const first = tracks(list)[0];

  it('rewrites only that line and keeps its id', () => {
    const next = updateTrack(list, first.index, { title: 'Renamed', year: '2000' });
    expect(next.raw[first.index]).toBe('Band One - Renamed (2000)');
    expect(next.lines[first.index].id).toBe(first.id);
    expect(next.raw.filter((l, i) => i !== first.index)).toEqual(
      list.raw.filter((l, i) => i !== first.index)
    );
  });

  it('moves a track to another section', () => {
    const next = updateTrack(list, first.index, { section: 'GAMES' });
    expect(next.lines[next.updated]).toMatchObject({ section: 'GAMES', id: first.id });
    expect(tracks(next).filter((l) => l.section === 'ROCK')).toHaveLength(1);
  });

  it('changes nothing when nothing changed', () =>
    expect(serializeTrackList(updateTrack(list, first.index, {}))).toBe(TXT));

  it('keeps the other columns of a csv row as they were', () => {
    const csv =
      '"Track URI","Track Name","Artist Name(s)","Album Name","Album Release Date"\n' +
      '"spotify:track:1","Song","Band","Record","2019-05-03"\n';
    const l = parseTrackList(csv, 'csv');
    const next = updateTrack(l, 1, { title: 'New, Song' });
    expect(next.raw[1]).toBe('"spotify:track:1","New, Song","Band","Record","2019-05-03"');
    expect(updateTrack(l, 1, { year: '2020' }).raw[1]).toBe(
      '"spotify:track:1","Song","Band","Record",2020'
    );
  });
});

describe('download helpers', () => {
  it('searches by artist and title', () =>
    expect(searchQuery({ artist: 'A', title: 'B' })).toBe('A - B'));
  it('searches by title alone when there is no artist', () =>
    expect(searchQuery({ artist: '', title: 'B' })).toBe('B'));
  it('makes a safe file name', () =>
    expect(trackFilename({ artist: 'AC/DC', title: 'What? <Live>.' })).toBe(
      'AC_DC - What_ _Live_'
    ));
});

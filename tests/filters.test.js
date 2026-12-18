import { describe, it, expect } from 'vitest';
import { makeTrack } from '../src/js/lib/tracklist.js';
import {
  compileFilters,
  compareBy,
  nextSort,
  sortedIndex,
  isActive,
  cleared,
  countActiveFilters,
  withTextOp,
  withRangeOp,
  withSelectOp,
  parseList,
  stringifyList,
} from '../src/js/lib/filters.js';

const FIELDS = [
  { id: 'artist', kind: 'text', key: 'artist', opKey: 'artist_op', list: true },
  { id: 'title', kind: 'text', key: 'title', opKey: 'title_op' },
  { id: 'album', kind: 'text', key: 'album', opKey: 'album_op', list: true },
  {
    id: 'year',
    kind: 'range',
    fromKey: 'year_from',
    toKey: 'year_to',
    opKey: 'year_op',
    nullable: true,
  },
  { id: 'section', kind: 'select', key: 'section', opKey: 'section_op', nullable: true },
];
const [ARTIST, TITLE, , YEAR, SECTION] = FIELDS;

const TRACKS = [
  { artist: 'ABBA', title: 'Waterloo', year: '1974', section: 'Pop', album: 'Waterloo' },
  { artist: 'AC/DC', title: 'Thunderstruck', year: '1990', section: 'Rock' },
  { artist: 'Abba Tribute', title: '100% Hits', year: '', section: '' },
  { artist: 'Queen', title: 'Bohemian Rhapsody', year: '1975', section: 'Rock' },
].map((t, i) => makeTrack(t, i));

const titles = (filters, search = '') => {
  const p = compileFilters(FIELDS, filters, search);
  return TRACKS.filter((l) => !p || p(l)).map((l) => l.title);
};

describe('text filters', () => {
  it('contains ignores case and is the default', () =>
    expect(titles({ artist: 'abba' })).toEqual(['Waterloo', '100% Hits']));
  it('matches % and _ literally', () => expect(titles({ title: '100%' })).toEqual(['100% Hits']));
  it('is compares the whole value ignoring case', () =>
    expect(titles({ artist: 'abba', artist_op: 'is' })).toEqual(['Waterloo']));
  it('is not and does not contain also match empty values', () => {
    expect(titles({ album: 'water', album_op: 'not_contains' })).toEqual([
      'Thunderstruck',
      '100% Hits',
      'Bohemian Rhapsody',
    ]);
    expect(titles({ artist: 'queen', artist_op: 'is_not' })).toHaveLength(3);
  });
  it('starts and ends with', () => {
    expect(titles({ artist: 'ab', artist_op: 'starts' })).toEqual(['Waterloo', '100% Hits']);
    expect(titles({ title: 'ODY', title_op: 'ends' })).toEqual(['Bohemian Rhapsody']);
  });
  it('is empty and is not empty', () => {
    expect(titles({ album_op: 'empty' })).toHaveLength(3);
    expect(titles({ album_op: 'not_empty' })).toEqual(['Waterloo']);
  });
  it('a text operator without a value filters nothing', () =>
    expect(titles({ title_op: 'starts' })).toHaveLength(4));
  it('is any of picks exact values, commas included', () => {
    const artist = stringifyList(['ABBA', 'AC/DC']);
    expect(titles({ artist, artist_op: 'in' })).toEqual(['Waterloo', 'Thunderstruck']);
    expect(titles({ artist: stringifyList(['abba']), artist_op: 'in' })).toEqual([]);
    expect(titles({ artist, artist_op: 'not_in' })).toEqual(['100% Hits', 'Bohemian Rhapsody']);
  });
});

describe('range filters', () => {
  it('between is inclusive and reads a comma as a point', () => {
    expect(titles({ year_from: '1974', year_to: '1975' })).toEqual([
      'Waterloo',
      'Bohemian Rhapsody',
    ]);
    expect(titles({ year_from: '1989,5' })).toEqual(['Thunderstruck']);
    expect(titles({ year_to: '1974' })).toEqual(['Waterloo']);
  });
  it('is, less than and greater than use the start value', () => {
    expect(titles({ year_op: 'is', year_from: '1990' })).toEqual(['Thunderstruck']);
    expect(titles({ year_op: 'lt', year_from: '1975' })).toEqual(['Waterloo']);
    expect(titles({ year_op: 'gt', year_from: '1975' })).toEqual(['Thunderstruck']);
  });
  it('empty values never fall into a range', () =>
    expect(titles({ year_from: '0' })).not.toContain('100% Hits'));
  it('is empty', () => expect(titles({ year_op: 'empty' })).toEqual(['100% Hits']));
  it('an unreadable number filters nothing', () =>
    expect(titles({ year_op: 'is', year_from: 'abc' })).toHaveLength(4));
});

describe('select filters', () => {
  it('is any of and is none of (which keeps empty values)', () => {
    expect(titles({ section: stringifyList(['Rock']) })).toEqual([
      'Thunderstruck',
      'Bohemian Rhapsody',
    ]);
    expect(titles({ section: stringifyList(['Rock']), section_op: 'not_in' })).toEqual([
      'Waterloo',
      '100% Hits',
    ]);
  });
  it('is empty', () => expect(titles({ section_op: 'empty' })).toEqual(['100% Hits']));
});

describe('search and combined filters', () => {
  it('searches every shown column', () => {
    expect(titles({}, 'rock')).toEqual(['Thunderstruck', 'Bohemian Rhapsody']);
    expect(titles({}, '1974')).toEqual(['Waterloo']);
  });
  it('all filters must match', () =>
    expect(titles({ section: stringifyList(['Rock']), year_from: '1980' }, 'thunder')).toEqual([
      'Thunderstruck',
    ]));
  it('no filters means no predicate', () => expect(compileFilters(FIELDS, {}, '  ')).toBeNull());
});

describe('pill state', () => {
  it('tells which filters are active', () => {
    expect(isActive({ artist_op: 'empty' }, ARTIST)).toBe(true);
    expect(isActive({ artist_op: 'starts' }, ARTIST)).toBe(false);
    expect(isActive({ year_to: '2000' }, YEAR)).toBe(true);
    expect(countActiveFilters(FIELDS, { title: 'x', section_op: 'empty' })).toBe(2);
  });
  it('clears only its own keys', () =>
    expect(cleared({ artist: 'a', artist_op: 'is', title: 't' }, ARTIST)).toEqual({ title: 't' }));
  it('keeps typed text between text operators but not into a list', () => {
    expect(withTextOp({ artist: 'ab' }, ARTIST, 'starts')).toEqual({
      artist: 'ab',
      artist_op: 'starts',
    });
    expect(withTextOp({ artist: 'ab' }, ARTIST, 'in')).toEqual({ artist_op: 'in' });
    expect(withTextOp({ title: 'x', title_op: 'ends' }, TITLE, 'empty')).toEqual({
      title_op: 'empty',
    });
    expect(withTextOp({ title: 'x', title_op: 'ends' }, TITLE, 'contains')).toEqual({ title: 'x' });
  });
  it('moves range values between operators', () => {
    expect(withRangeOp({ year_to: '1990' }, YEAR, 'is')).toEqual({
      year_op: 'is',
      year_from: '1990',
    });
    expect(withRangeOp({ year_op: 'gt', year_from: '1990' }, YEAR, 'between')).toEqual({
      year_from: '1990',
    });
    expect(withRangeOp({ year_from: '1990' }, YEAR, 'empty')).toEqual({ year_op: 'empty' });
  });
  it('drops select values for is empty', () => {
    expect(withSelectOp({ section: '["Rock"]' }, SECTION, 'empty')).toEqual({
      section_op: 'empty',
    });
    expect(withSelectOp({ section: '["Rock"]' }, SECTION, 'not_in')).toEqual({
      section: '["Rock"]',
      section_op: 'not_in',
    });
  });
  it('reads lists as JSON and a bare string as one value', () => {
    expect(parseList('["a,b","c"]')).toEqual(['a,b', 'c']);
    expect(parseList('plain')).toEqual(['plain']);
    expect(stringifyList([])).toBeUndefined();
  });
});

describe('sorting', () => {
  const sorted = (by, dir) => [...TRACKS].sort(compareBy(by, dir)).map((l) => l.title);

  it('sorts text ignoring case with empty values last both ways', () => {
    expect(sorted('section', 'asc')).toEqual([
      'Waterloo',
      'Thunderstruck',
      'Bohemian Rhapsody',
      '100% Hits',
    ]);
    expect(sorted('section', 'desc')).toEqual([
      'Thunderstruck',
      'Bohemian Rhapsody',
      'Waterloo',
      '100% Hits',
    ]);
  });
  it('sorts years as numbers', () =>
    expect(sorted('year', 'desc')).toEqual([
      'Thunderstruck',
      'Bohemian Rhapsody',
      'Waterloo',
      '100% Hits',
    ]));
  it('keeps file order by default', () =>
    expect(sorted('position', 'asc')).toEqual(TRACKS.map((l) => l.title)));
  it('flips the active column and starts a new one descending', () => {
    expect(nextSort({ by: 'artist', dir: 'desc' }, 'artist')).toEqual({ by: 'artist', dir: 'asc' });
    expect(nextSort({ by: 'artist', dir: 'asc' }, 'artist')).toEqual({ by: 'artist', dir: 'desc' });
    expect(nextSort({ by: 'artist', dir: 'asc' }, 'year')).toEqual({ by: 'year', dir: 'desc' });
  });
  it('finds where a new track goes', () => {
    const cmp = compareBy('artist', 'asc');
    const list = [...TRACKS].sort(cmp);
    const extra = makeTrack({ artist: 'Beatles', title: 'Help' }, 9);
    expect(list[sortedIndex(list, extra, cmp) - 1].artist).toBe('AC/DC');
  });
});

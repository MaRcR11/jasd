import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { pickSearchResult } = require('../src/browser/utils/search-match.js');

const entry = (id, title, channel = '', duration = 240) => ({
  id,
  url: id,
  title,
  channel,
  duration,
});

// The first results for this query, in YouTube's order.
const BAILANDO = [
  entry(
    'official',
    'Paradisio ft Maria Garcia & Dj Patrick Samoy - Bailando (Official 4K Video)',
    'paradisiobailandotv'
  ),
  entry('plus', 'Paradisio - Bailando (slowed + reverb)', '~90s vibes~'),
  entry('amp', 'Paradisio - Bailando (slowed & reverb)', 'Midnight beats'),
  entry('plus2', 'Paradisio - Bailando (slowed + reverb)', 'artvid'),
  entry('and', 'Paradisio - Bailando (Slowed and reverb)', 'M Slow'),
  entry(
    'remix',
    'Paradisio Ft Maria Garcia & Dj Patrick Samoy - Bailando (Slowed & Reverb) Remix',
    'Music MZ'
  ),
];

describe('pickSearchResult', () => {
  it('takes the version the list asks for over the more popular original', () =>
    expect(
      pickSearchResult(
        'Paradisio feat. Maria Garcia & DJ Patrick Samoy - Bailando (Slowed & Reverb)',
        BAILANDO
      ).id
    ).toBe('amp'));

  it('takes the original when no version is asked for', () =>
    expect(
      pickSearchResult('Paradisio feat. Maria Garcia & DJ Patrick Samoy - Bailando', BAILANDO).id
    ).toBe('official'));

  it('avoids live, remix and cover uploads for a plain title', () => {
    const results = [
      entry('live', 'Queen - Bohemian Rhapsody (Live Aid 1985)'),
      entry('cover', 'Bohemian Rhapsody cover'),
      entry('orig', 'Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official'),
    ];
    expect(pickSearchResult('Queen - Bohemian Rhapsody', results).id).toBe('orig');
  });

  it('skips hour long uploads unless a mix is asked for', () => {
    const results = [
      entry('hour', 'Artist - Song (1 Hour Loop)', '', 3600),
      entry('song', 'Artist - Song'),
    ];
    expect(pickSearchResult('Artist - Song', results).id).toBe('song');
    expect(pickSearchResult('Artist - Song (Mix)', [results[0]]).id).toBe('hour');
  });

  it('counts the channel for the artist', () => {
    const results = [
      entry('other', 'Song', 'Someone Else'),
      entry('topic', 'Song', 'Artist - Topic'),
    ];
    expect(pickSearchResult('Artist - Song', results).id).toBe('topic');
  });

  it('keeps the search order on a tie and handles no results', () => {
    expect(pickSearchResult('A - B', [entry('1', 'A - B'), entry('2', 'A - B')]).id).toBe('1');
    expect(pickSearchResult('A - B', [])).toBeNull();
  });
});

import { describe, it, expect } from 'vitest';
import { filterQueue, textMatcher, bucketOf } from '../src/js/lib/queue-filter.js';

const queue = [
  { id: 'a', title: 'Falco - Ganz Wien', status: 'done' },
  { id: 'g', title: 'Kalkbrenner', isPlaylistGroup: true, status: 'downloading' },
  { id: 'g1', parentId: 'g', title: 'Schmökelung', status: 'done' },
  { id: 'g2', parentId: 'g', title: 'Since 77', status: 'downloading' },
  { id: 'g3', parentId: 'g', title: 'Zeit', status: 'error' },
  { id: 'b', title: 'Mr. Vain', status: 'paused' },
  { id: 'c', title: 'Blitz', status: 'cancelled' },
];

describe('textMatcher', () => {
  it('needs every word and ignores case and accents', () => {
    const m = textMatcher('  schmokelung ');
    expect(m('Paul Kalkbrenner - Schmökelung')).toBe(true);
    expect(textMatcher('ganz wien')('Falco - Ganz Wien')).toBe(true);
    expect(textMatcher('ganz berlin')('Falco - Ganz Wien')).toBe(false);
    expect(textMatcher('')('anything')).toBe(true);
  });
});

describe('bucketOf', () => {
  it('sorts statuses into the tabs', () => {
    expect(bucketOf('queued')).toBe('active');
    expect(bucketOf('cancelled')).toBe('failed');
    expect(bucketOf('paused')).toBe('paused');
  });
});

describe('filterQueue', () => {
  it('shows everything without a filter and counts items, not groups', () => {
    const r = filterQueue(queue);
    expect(r.show.size).toBe(queue.length);
    expect(r.open.size).toBe(0);
    expect(r.counts).toEqual({ all: 6, active: 1, paused: 1, done: 2, failed: 2 });
  });

  it('filters by status and opens groups to the matching items', () => {
    const r = filterQueue(queue, { status: 'failed' });
    expect([...r.show].sort()).toEqual(['c', 'g', 'g3']);
    expect([...r.open]).toEqual(['g']);
  });

  it('a group title match keeps all its items without opening it', () => {
    const r = filterQueue(queue, { text: 'kalk' });
    expect([...r.show].sort()).toEqual(['g', 'g1', 'g2', 'g3']);
    expect(r.open.size).toBe(0);
  });

  it('an item match shows its group open with just that item', () => {
    const r = filterQueue(queue, { text: 'zeit' });
    expect([...r.show].sort()).toEqual(['g', 'g3']);
    expect([...r.open]).toEqual(['g']);
  });

  it('combines search and status', () => {
    expect([...filterQueue(queue, { text: 'kalk', status: 'done' }).show].sort()).toEqual([
      'g',
      'g1',
    ]);
    expect(filterQueue(queue, { text: 'vain', status: 'done' }).show.size).toBe(0);
  });
});

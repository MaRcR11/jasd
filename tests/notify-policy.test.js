import { describe, it, expect } from 'vitest';
import {
  NOTIFY_DEFAULTS,
  notifySettings,
  allows,
  summarize,
  formatMessage,
} from '../src/js/lib/notify-policy.js';

describe('notifySettings', () => {
  it('fills defaults and fixes bad values', () => {
    expect(notifySettings(undefined)).toEqual(NOTIFY_DEFAULTS);
    expect(notifySettings({ done: 'sometimes', errors: 0 })).toMatchObject({
      done: 'summary',
      errors: true,
    });
    expect(notifySettings({ lists: false }).lists).toBe(false);
  });
});

describe('allows', () => {
  it('follows the master switch and each kind', () => {
    expect(allows(undefined, 'errors')).toBe(true);
    expect(allows({ enabled: false }, 'errors')).toBe(false);
    expect(allows({ enabled: false }, 'done')).toBe(false);
    expect(allows({ general: false }, 'general')).toBe(false);
    expect(allows({ general: false }, 'lists')).toBe(true);
    expect(allows({ done: 'off' }, 'done')).toBe(false);
    expect(allows({ done: 'each' }, 'done')).toBe(true);
  });
});

describe('summarize', () => {
  const t = (k) =>
    ({
      toast_dl_done: 'Download complete',
      toast_dl_done_n: '{n} downloads complete',
      toast_dl_done_failed: '{n} done, {failed} failed',
      toast_dl_failed: 'Download failed',
      toast_dl_failed_n: '{n} downloads failed',
      queue_already_downloaded: 'Already downloaded',
    })[k];
  const text = (run, opts) => {
    const m = summarize(run, opts);
    return m && formatMessage(m, t);
  };

  it('tells one download as such', () => {
    expect(text({ done: 1 })).toBe('Download complete');
    expect(text({ skipped: 1 })).toBe('Already downloaded');
  });

  it('counts a run of downloads once', () => {
    expect(text({ done: 17, skipped: 1 })).toBe('18 downloads complete');
    expect(text({ done: 18, failed: 2 })).toBe('18 done, 2 failed');
  });

  it('does not repeat failures that were already shown', () => {
    expect(summarize({ failed: 3 }, { errorsShown: true })).toBe(null);
    expect(text({ failed: 3 })).toBe('3 downloads failed');
    expect(text({ failed: 1 })).toBe('Download failed');
    expect(summarize({})).toBe(null);
  });
});

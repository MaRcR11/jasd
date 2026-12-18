import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createKeepAwake } = require('../src/browser/utils/keep-awake.js');

function fakeBlocker() {
  let next = 1;
  const active = new Set();
  return {
    active,
    start: vi.fn(() => {
      const id = next++;
      active.add(id);
      return id;
    }),
    stop: vi.fn((id) => active.delete(id)),
  };
}

describe('createKeepAwake', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('blocks sleep once while downloads run and lets go after a delay', () => {
    const b = fakeBlocker();
    const update = createKeepAwake(b, () => true, { releaseDelay: 1000 });
    update(true);
    update(true);
    expect(b.start).toHaveBeenCalledTimes(1);
    expect(b.start).toHaveBeenCalledWith('prevent-app-suspension');
    update(false);
    vi.advanceTimersByTime(999);
    expect(b.active.size).toBe(1);
    vi.advanceTimersByTime(1);
    expect(b.active.size).toBe(0);
  });

  it('keeps the blocker when the next download starts within the delay', () => {
    const b = fakeBlocker();
    const update = createKeepAwake(b, () => true, { releaseDelay: 1000 });
    update(true);
    update(false);
    vi.advanceTimersByTime(500);
    update(true);
    vi.advanceTimersByTime(5000);
    expect(b.start).toHaveBeenCalledTimes(1);
    expect(b.stop).not.toHaveBeenCalled();
  });

  it('does nothing when turned off and lets go at once when turned off mid download', () => {
    const b = fakeBlocker();
    let on = false;
    const update = createKeepAwake(b, () => on);
    update(true);
    expect(b.start).not.toHaveBeenCalled();
    on = true;
    update(true);
    expect(b.active.size).toBe(1);
    on = false;
    update(true);
    expect(b.active.size).toBe(0);
  });
});

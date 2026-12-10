import { describe, expect, it } from 'vitest';
import { createDenialLimiter } from './denials.js';

describe('denial limiter', () => {
  it('records up to the limit per key and window, then reports what it suppressed', () => {
    let t = 0;
    const limiter = createDenialLimiter({ perWindow: 2, windowMs: 1_000, now: () => t });
    expect(limiter.admit('u1', '/a')).toEqual({ suppressedBefore: 0 });
    expect(limiter.admit('u1', '/a')).toEqual({ suppressedBefore: 0 });
    expect(limiter.admit('u1', '/a')).toBeNull();
    expect(limiter.admit('u1', '/a')).toBeNull();
    // Other keys have their own budget.
    expect(limiter.admit('u2', '/a')).toEqual({ suppressedBefore: 0 });
    t = 1_000;
    expect(limiter.admit('u1', '/a')).toEqual({ suppressedBefore: 2 });
  });

  it('keeps memory bounded', () => {
    const limiter = createDenialLimiter({ perWindow: 1, maxKeys: 3, now: () => 0 });
    for (let i = 0; i < 100; i += 1) expect(limiter.admit(`k${String(i)}`, '/r')).not.toBeNull();
    // The oldest keys were dropped, so k0 starts a fresh window.
    expect(limiter.admit('k0', '/r')).toEqual({ suppressedBefore: 0 });
    expect(limiter.admit('k99', '/r')).toBeNull();
  });

  it('reports the counts of a burst that goes quiet once its window ends, and everything when asked', () => {
    let t = 0;
    const limiter = createDenialLimiter({ perWindow: 1, windowMs: 1_000, now: () => t });
    limiter.admit('u1', '/a');
    for (let i = 0; i < 5; i += 1) limiter.admit('u1', '/a');
    limiter.admit('u2', '/b');
    limiter.admit('u2', '/b');
    expect(limiter.takeOverflow()).toEqual([]); // windows still open
    t = 1_000;
    expect(limiter.takeOverflow()).toEqual([
      { userId: 'u1', route: '/a', suppressed: 5 },
      { userId: 'u2', route: '/b', suppressed: 1 },
    ]);
    expect(limiter.takeOverflow()).toEqual([]); // each count once
    limiter.admit('u3', '/c');
    limiter.admit('u3', '/c');
    expect(limiter.takeOverflow({ all: true })).toEqual([{ userId: 'u3', route: '/c', suppressed: 1 }]);
    // A count taken by takeOverflow is not reported again with the next denial.
    expect(limiter.admit('u3', '/c')).toBeNull();
    t = 2_000;
    expect(limiter.admit('u3', '/c')).toEqual({ suppressedBefore: 1 });
  });

  it('keeps the counts of evicted state', () => {
    const limiter = createDenialLimiter({ perWindow: 1, maxKeys: 1, now: () => 0 });
    limiter.admit('u1', '/a');
    limiter.admit('u1', '/a');
    limiter.admit('u2', '/a'); // evicts u1
    expect(limiter.takeOverflow()).toEqual([{ userId: 'u1', route: '/a', suppressed: 1 }]);
  });
});

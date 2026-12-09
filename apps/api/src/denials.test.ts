import { describe, expect, it } from 'vitest';
import { createDenialLimiter } from './denials.js';

describe('denial limiter', () => {
  it('records up to the limit per key and window, then reports what it suppressed', () => {
    let t = 0;
    const limiter = createDenialLimiter({ perWindow: 2, windowMs: 1_000, now: () => t });
    expect(limiter.admit('u1 /a')).toEqual({ suppressedBefore: 0 });
    expect(limiter.admit('u1 /a')).toEqual({ suppressedBefore: 0 });
    expect(limiter.admit('u1 /a')).toBeNull();
    expect(limiter.admit('u1 /a')).toBeNull();
    // Other keys have their own budget.
    expect(limiter.admit('u2 /a')).toEqual({ suppressedBefore: 0 });
    t = 1_000;
    expect(limiter.admit('u1 /a')).toEqual({ suppressedBefore: 2 });
  });

  it('keeps memory bounded', () => {
    const limiter = createDenialLimiter({ perWindow: 1, maxKeys: 3, now: () => 0 });
    for (let i = 0; i < 100; i += 1) expect(limiter.admit(`k${String(i)}`)).not.toBeNull();
    // The oldest keys were dropped, so k0 starts a fresh window.
    expect(limiter.admit('k0')).toEqual({ suppressedBefore: 0 });
    expect(limiter.admit('k99')).toBeNull();
  });
});

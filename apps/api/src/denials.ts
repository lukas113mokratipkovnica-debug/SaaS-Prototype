/**
 * Bounds how many authorization denials one user can turn into security-event rows (re-review
 * finding N5). Each (user, route) key may record `perWindow` denials per window; the rest are
 * counted and reported with the next recorded denial for that key, so nothing is silently lost.
 * Memory is bounded: when `maxKeys` is reached the oldest window state is dropped.
 */
export interface DenialLimiter {
  /** Returns null when the denial should not be recorded, or the number suppressed before it. */
  admit(key: string): { suppressedBefore: number } | null;
}

export function createDenialLimiter(
  options: { perWindow?: number; windowMs?: number; maxKeys?: number; now?: () => number } = {},
): DenialLimiter {
  const perWindow = options.perWindow ?? 10;
  const windowMs = options.windowMs ?? 60_000;
  const maxKeys = options.maxKeys ?? 10_000;
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; recorded: number; suppressed: number }>();
  return {
    admit(key) {
      const t = now();
      let w = windows.get(key);
      if (w === undefined || t - w.start >= windowMs) {
        const suppressedBefore = w?.suppressed ?? 0;
        if (w === undefined && windows.size >= maxKeys) {
          const oldest = windows.keys().next();
          if (oldest.done !== true) windows.delete(oldest.value);
        }
        windows.delete(key);
        w = { start: t, recorded: 1, suppressed: 0 };
        windows.set(key, w);
        return { suppressedBefore };
      }
      if (w.recorded < perWindow) {
        w.recorded += 1;
        const suppressedBefore = w.suppressed;
        w.suppressed = 0;
        return { suppressedBefore };
      }
      w.suppressed += 1;
      return null;
    },
  };
}

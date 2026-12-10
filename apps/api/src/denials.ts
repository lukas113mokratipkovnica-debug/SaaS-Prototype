/**
 * Bounds how many authorization denials one user can turn into security-event rows (re-review
 * finding N5). Each (user, route) pair may record `perWindow` denials per window; the rest are only
 * counted. A count is reported with the next recorded denial for that pair, or, when the pair goes
 * quiet, by `takeOverflow` once its window has ended, when its state is evicted, or at shutdown
 * (`takeOverflow({ all: true })`), so a burst is reported in full (re-review finding L-1). Counts
 * are lost only if the process stops without a clean shutdown. Memory is bounded by `maxKeys`.
 */
export interface DenialLimiter {
  /** Returns null when the denial should not be recorded, or the number suppressed before it. */
  admit(userId: string, route: string): { suppressedBefore: number } | null;
  /**
   * Suppressed counts that no later recorded denial will carry: those of ended windows and evicted
   * state, or every pending count with `all`. Each count is returned once.
   */
  takeOverflow(options?: { all?: boolean }): DenialOverflow[];
}

export interface DenialOverflow {
  userId: string;
  route: string;
  suppressed: number;
}

interface Window {
  userId: string;
  route: string;
  start: number;
  recorded: number;
  suppressed: number;
}

export function createDenialLimiter(
  options: { perWindow?: number; windowMs?: number; maxKeys?: number; now?: () => number } = {},
): DenialLimiter {
  const perWindow = options.perWindow ?? 10;
  const windowMs = options.windowMs ?? 60_000;
  const maxKeys = options.maxKeys ?? 10_000;
  const now = options.now ?? Date.now;
  const windows = new Map<string, Window>();
  // Counts from evicted state; bounded because eviction happens at most once per admitted new key
  // and every caller drains it with takeOverflow.
  let evicted: DenialOverflow[] = [];

  return {
    admit(userId, route) {
      const key = `${userId} ${route}`;
      const t = now();
      let w = windows.get(key);
      if (w === undefined || t - w.start >= windowMs) {
        const suppressedBefore = w?.suppressed ?? 0;
        if (w === undefined && windows.size >= maxKeys) {
          const oldest = windows.entries().next();
          if (oldest.done !== true) {
            windows.delete(oldest.value[0]);
            const o = oldest.value[1];
            if (o.suppressed > 0) evicted.push({ userId: o.userId, route: o.route, suppressed: o.suppressed });
          }
        }
        windows.delete(key);
        w = { userId, route, start: t, recorded: 1, suppressed: 0 };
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

    takeOverflow({ all = false } = {}) {
      const out = evicted;
      evicted = [];
      const t = now();
      for (const [key, w] of windows) {
        const ended = t - w.start >= windowMs;
        if (w.suppressed > 0 && (all || ended)) {
          out.push({ userId: w.userId, route: w.route, suppressed: w.suppressed });
          w.suppressed = 0;
        }
        if (ended) windows.delete(key);
      }
      return out;
    },
  };
}

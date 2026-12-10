// Shared decision helpers for the guard policies. No dependencies.

/** @typedef {{ decision: 'allow' } | { decision: 'deny' | 'ask', rule: string, reason: string }} Decision */

/** @type {Decision} */
export const ALLOW = Object.freeze({ decision: 'allow' });

/** @returns {Decision} */
export const deny = (rule, reason) => ({ decision: 'deny', rule, reason });

/** @returns {Decision} */
export const ask = (rule, reason) => ({ decision: 'ask', rule, reason });

const RANK = { allow: 0, ask: 1, deny: 2 };

/** Accumulates decisions; the strictest wins (deny > ask > allow), the first of equal rank is kept. */
export class Verdict {
  constructor() {
    /** @type {Decision} */
    this.result = ALLOW;
  }

  /** @param {Decision | null | undefined} d */
  add(d) {
    if (d && RANK[d.decision] > RANK[this.result.decision]) this.result = d;
    return this;
  }

  get denied() {
    return this.result.decision === 'deny';
  }
}

/** Short, single-line excerpt of untrusted text for decision reasons. */
export function excerpt(text, max = 80) {
  const flat = String(text).replaceAll('\u0000', '$(...)').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

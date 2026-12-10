/**
 * Loop detection and action deduplication for an agent run (F7-03). The agent proposes structured
 * actions; this guard decides, deterministically, whether the next one may run.
 */

export type LoopVerdict =
  { allow: true } | { allow: false; reason: 'repeated_action' | 'cycle_detected' | 'duplicate_effect' | 'step_limit' };

export interface LoopGuardOptions {
  /** The same action may be proposed this many times in a row or in total before it is refused. */
  maxRepeats: number;
  /** Hard cap on actions in one run. */
  maxSteps: number;
}

export const DEFAULT_LOOP_GUARD: LoopGuardOptions = { maxRepeats: 3, maxSteps: 50 };

/** Stable text for an action: object keys sorted, so key order never hides a repeat. */
export function actionKey(tool: string, args: unknown): string {
  return `${tool}:${stable(args)}`;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export class LoopGuard {
  private readonly counts = new Map<string, number>();
  private readonly history: string[] = [];
  private readonly effects = new Set<string>();

  constructor(private readonly options: LoopGuardOptions = DEFAULT_LOOP_GUARD) {
    if (
      !Number.isInteger(options.maxRepeats) ||
      options.maxRepeats < 1 ||
      !Number.isInteger(options.maxSteps) ||
      options.maxSteps < 1
    ) {
      throw new RangeError('invalid loop guard options');
    }
  }

  /**
   * Check the next action. `effectful` actions that already succeeded once are refused as duplicates
   * (the caller records a success with `recordEffect`). Allowed actions are counted.
   */
  check(key: string, effectful = false): LoopVerdict {
    if (this.history.length >= this.options.maxSteps) return { allow: false, reason: 'step_limit' };
    if (effectful && this.effects.has(key)) return { allow: false, reason: 'duplicate_effect' };
    if ((this.counts.get(key) ?? 0) >= this.options.maxRepeats) return { allow: false, reason: 'repeated_action' };
    if (this.wouldCycle(key)) return { allow: false, reason: 'cycle_detected' };
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.history.push(key);
    return { allow: true };
  }

  recordEffect(key: string): void {
    this.effects.add(key);
  }

  get steps(): number {
    return this.history.length;
  }

  /** A back-and-forth pattern: the last four actions plus this one form A B A B A. */
  private wouldCycle(key: string): boolean {
    const h = this.history;
    if (h.length < 4) return false;
    const [a, b, c, d] = h.slice(-4);
    return a === c && b === d && a !== b && key === a;
  }
}

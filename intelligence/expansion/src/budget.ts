/** Global execution budget for one agent run (F7-03): steps, tokens, cost and a deadline. */
export interface ExecutionBudget {
  maxSteps: number;
  maxTokens: number;
  /** Cost in millionths of the billing currency, an integer. */
  maxCostMicro: number;
  /** Absolute deadline in ms since epoch. */
  deadlineAt: number;
}

export type BudgetStop = 'step_limit' | 'token_limit' | 'cost_limit' | 'deadline_exceeded';

export class BudgetMeter {
  private steps = 0;
  private tokens = 0;
  private costMicro = 0;

  constructor(
    private readonly budget: ExecutionBudget,
    private readonly now: () => number,
  ) {
    const ints = [budget.maxSteps, budget.maxTokens, budget.maxCostMicro];
    if (ints.some((n) => !Number.isInteger(n) || n < 0) || !Number.isFinite(budget.deadlineAt)) {
      throw new RangeError('invalid execution budget');
    }
  }

  /** Charge one step before it runs. Returns the limit that stops the run, or null while within budget. */
  chargeStep(usage: { tokens?: number; costMicro?: number } = {}): BudgetStop | null {
    const tokens = usage.tokens ?? 0;
    const cost = usage.costMicro ?? 0;
    if (!Number.isInteger(tokens) || tokens < 0 || !Number.isInteger(cost) || cost < 0)
      throw new RangeError('invalid usage');
    if (this.now() >= this.budget.deadlineAt) return 'deadline_exceeded';
    if (this.steps + 1 > this.budget.maxSteps) return 'step_limit';
    if (this.tokens + tokens > this.budget.maxTokens) return 'token_limit';
    if (this.costMicro + cost > this.budget.maxCostMicro) return 'cost_limit';
    this.steps += 1;
    this.tokens += tokens;
    this.costMicro += cost;
    return null;
  }

  get used(): { steps: number; tokens: number; costMicro: number } {
    return { steps: this.steps, tokens: this.tokens, costMicro: this.costMicro };
  }
}

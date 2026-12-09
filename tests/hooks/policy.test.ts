import { describe, expect, it } from 'vitest';
import { bashCases, fileCases, readOnlyCases } from '../../.claude/hooks/lib/cases.mjs';
import { evaluateBash, evaluateBashReadOnly, evaluateFile, findSecrets } from '../../.claude/hooks/lib/policy.mjs';

describe('guard-bash policy', () => {
  it.each(bashCases)('%s → %s', (command, decision, rule) => {
    const result = evaluateBash(command);
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });
});

describe('guard-bash read-only policy', () => {
  it.each(readOnlyCases)('%s → %s', (command, decision, rule) => {
    const result = evaluateBashReadOnly(command);
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });
});

describe('guard-files policy', () => {
  it.each(fileCases)('%s %s → %s', (tool, path, content, decision, rule) => {
    const result = evaluateFile(tool, path, content);
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });

  it('does not flag ordinary code as a secret', () => {
    expect(findSecrets('const url = new URL(process.env.DATABASE_URL ?? "");')).toEqual([]);
  });
});

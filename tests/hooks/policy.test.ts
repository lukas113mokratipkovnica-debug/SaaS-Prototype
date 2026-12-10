import { describe, expect, it } from 'vitest';
import {
  CASE_OPTIONS,
  agentBashCases,
  agentFileCases,
  bashCases,
  fileCases,
  readOnlyCases,
} from '../../.claude/hooks/lib/cases.mjs';
import {
  evaluateBash,
  evaluateBashReadOnly,
  evaluateFile,
  evaluateFileTool,
  findSecrets,
} from '../../.claude/hooks/lib/policy.mjs';

describe('guard-bash policy', () => {
  it.each(bashCases)('%s → %s', (command, decision, rule) => {
    const result = evaluateBash(command, CASE_OPTIONS);
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });

  it('denies a non-string command', () => {
    expect(evaluateBash(['rm', '-rf', '/'], CASE_OPTIONS)).toMatchObject({ decision: 'deny', rule: 'invalid-input' });
  });

  it('asks instead of parsing an oversized command', () => {
    expect(evaluateBash(`echo ${'a'.repeat(25_000)}`, CASE_OPTIONS)).toMatchObject({
      decision: 'ask',
      rule: 'command-too-long',
    });
  });

  it('asks about a push of the current branch when the branch is unknown', () => {
    expect(evaluateBash('git push', { ...CASE_OPTIONS, currentBranch: null }).decision).toBe('ask');
    expect(evaluateBash('git push', CASE_OPTIONS).decision).toBe('allow');
    expect(evaluateBash('git push', { ...CASE_OPTIONS, currentBranch: 'main' })).toMatchObject({
      decision: 'deny',
      rule: 'git-push-protected',
    });
  });

  it('stays fast on pathological input', () => {
    const inputs = [
      '$('.repeat(2000),
      `echo ${'{a,b}'.repeat(40)}`,
      `psql -c "DELETE FROM t WHERE ${'1=1 or '.repeat(2000)}x"`,
      `ls ${'*'.repeat(5000)}`,
    ];
    for (const input of inputs) {
      const started = performance.now();
      const result = evaluateBash(input, CASE_OPTIONS);
      expect(performance.now() - started).toBeLessThan(500);
      expect(['allow', 'ask', 'deny']).toContain(result.decision);
    }
  });
});

describe('guard-bash read-only policy', () => {
  it.each(readOnlyCases)('%s → %s', (command, decision, rule) => {
    const result = evaluateBashReadOnly(command, CASE_OPTIONS);
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });
});

describe('agent scopes', () => {
  it.each(agentBashCases)('%s: %s → %s', (agentType, command, decision, rule) => {
    const result = evaluateBash(command, { ...CASE_OPTIONS, agentType });
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });

  it.each(agentFileCases)('%s: %s %s → %s', (agentType, tool, path, decision, rule) => {
    const result = evaluateFileTool(tool, { file_path: path, content: 'x' }, { ...CASE_OPTIONS, agentType });
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });
});

describe('guard-files policy', () => {
  it.each(fileCases)('%s %s → %s', (tool, path, content, decision, rule) => {
    const result = evaluateFile(tool, path, content, CASE_OPTIONS);
    expect(result.decision).toBe(decision);
    if (rule !== undefined) expect(result.rule).toBe(rule);
  });

  it('denies a Grep whose glob selects secret files', () => {
    expect(evaluateFileTool('Grep', { pattern: 'x', glob: '**/.env*' }, CASE_OPTIONS)).toMatchObject({
      decision: 'deny',
      rule: 'secret-file',
    });
    expect(evaluateFileTool('Grep', { pattern: 'x', glob: '**/*.ts' }, CASE_OPTIONS).decision).toBe('allow');
  });

  it('denies a call without a path', () => {
    expect(evaluateFileTool('Write', { content: 'x' }, CASE_OPTIONS)).toMatchObject({
      decision: 'deny',
      rule: 'invalid-input',
    });
  });

  it('does not flag ordinary code as a secret', () => {
    expect(findSecrets('const url = new URL(process.env.DATABASE_URL ?? "");')).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildAgentConfig,
  CAPABILITIES,
  checkHandoff,
  ENGINEERING_ROLES,
  getRole,
  mayJudge,
  selectRoles,
} from './index.js';

const PID = '7f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('engineering role catalog', () => {
  it('holds the eleven roles with unique ids and only known capabilities', () => {
    expect(ENGINEERING_ROLES.map((r) => r.id)).toEqual([
      'architecture',
      'coding',
      'debugging',
      'testing',
      'security',
      'optimization',
      'documentation',
      'dependency',
      'evaluation',
      'deployment',
      'skill_builder',
    ]);
    for (const r of ENGINEERING_ROLES) for (const c of r.capabilities) expect(CAPABILITIES).toContain(c);
  });

  it('has no shell, SQL, URL or approval capability anywhere', () => {
    expect(CAPABILITIES.filter((c) => /shell|sql|url|fetch|approve|deploy_production/.test(c))).toEqual([]);
  });

  it('keeps network off except for the dependency role, and only judges independently', () => {
    expect(ENGINEERING_ROLES.filter((r) => r.network !== 'none').map((r) => r.id)).toEqual(['dependency']);
    expect(getRole('evaluation').independentOf).toEqual(expect.arrayContaining(['coding', 'testing']));
    expect(getRole('security').independentOf).toContain('coding');
  });
});

describe('selectRoles', () => {
  it('always brings testing, security and evaluation with a code change', () => {
    expect(selectRoles({ changesCode: true })).toEqual(['coding', 'testing', 'security', 'evaluation']);
  });
  it('activates roles from the task requirements, without duplicates', () => {
    expect(
      selectRoles({
        changesCode: true,
        fixesFailure: true,
        architectureChange: true,
        touchesDependencies: true,
        releaseCandidate: true,
      }),
    ).toEqual([
      'architecture',
      'debugging',
      'coding',
      'dependency',
      'testing',
      'security',
      'evaluation',
      'documentation',
      'deployment',
    ]);
    expect(selectRoles({ changesCode: false, needsDocumentation: true })).toEqual(['documentation']);
    expect(selectRoles({ changesCode: false })).toEqual([]);
  });
});

describe('buildAgentConfig', () => {
  it('versions a configuration by its digest', () => {
    const a = buildAgentConfig('coding', 1);
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(buildAgentConfig('coding', 1).digest).toBe(a.digest);
    expect(buildAgentConfig('coding', 2).digest).not.toBe(a.digest);
    expect(buildAgentConfig('coding', 1, { budget: { maxSteps: 10 } }).digest).not.toBe(a.digest);
  });
  it('lets overrides narrow but never widen the role', () => {
    expect(
      buildAgentConfig('coding', 1, { capabilities: ['read_repository'], budget: { maxTokens: 1_000 }, maxRetries: 0 }),
    ).toMatchObject({
      capabilities: ['read_repository'],
      maxRetries: 0,
    });
    expect(() => buildAgentConfig('documentation', 1, { capabilities: ['write_work_branch'] })).toThrow(RangeError);
    expect(() => buildAgentConfig('coding', 1, { budget: { maxSteps: 1_000 } })).toThrow(RangeError);
    expect(() => buildAgentConfig('coding', 1, { maxRetries: 9 })).toThrow(RangeError);
    expect(() => buildAgentConfig('ghost', 1)).toThrow(RangeError);
    expect(() => buildAgentConfig('coding', 0)).toThrow(RangeError);
  });
});

describe('agent-to-agent handoffs', () => {
  it('allows only listed routes and bounded messages', () => {
    expect(
      checkHandoff({ from: 'coding', to: 'testing', proposalId: PID, kind: 'request', body: 'please test' }),
    ).toEqual({ ok: true });
    expect(
      checkHandoff({ from: 'coding', to: 'deployment', proposalId: PID, kind: 'request', body: 'ship it' }),
    ).toEqual({ ok: false, reason: 'route_not_allowed' });
    expect(checkHandoff({ from: 'deployment', to: 'coding', proposalId: PID, kind: 'request', body: 'x' })).toEqual({
      ok: false,
      reason: 'route_not_allowed',
    });
    expect(checkHandoff({ from: 'root', to: 'testing', proposalId: PID, kind: 'request', body: 'x' })).toEqual({
      ok: false,
      reason: 'unknown_role',
    });
    expect(
      checkHandoff({ from: 'coding', to: 'testing', proposalId: PID, kind: 'request', body: 'x'.repeat(8001) }),
    ).toEqual({ ok: false, reason: 'invalid_message' });
  });
  it('stops an agent instance from judging its own work', () => {
    expect(mayJudge('evaluation', ['coding'])).toBe(false);
    expect(mayJudge('evaluation', ['documentation'])).toBe(true);
    expect(mayJudge('security', ['architecture'])).toBe(true);
  });
});

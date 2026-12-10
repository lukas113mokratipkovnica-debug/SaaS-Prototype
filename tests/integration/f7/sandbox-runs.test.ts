// F7 sandbox execution records against a real PostgreSQL as the runtime role: every run, refusal
// and reaped sandbox is stored append-only for its proposal and engineering agent; only Tier 5
// sandbox engineering agents qualify; another workspace sees nothing. The provider is the stub
// (TEST DOUBLE): nothing is isolated or executed here. SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import {
  buildAgentConfig,
  createEngineeringAgent,
  createProposal,
  getRole,
  sandboxRecordSink,
  SandboxManager,
  StubSandboxProvider,
} from '@saas/intel-expansion';
import { createProfile } from '@saas/intel-workforce';
import { DomainError } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from '../f3/fixtures.js';
import { resolveActor, runtimePool, seedOrg } from '../f3/fixtures.js';
import { tools } from '../f4/fixtures.js';

const spec = {
  roleId: 'coding',
  limits: { cpuMillicores: 1_000, memoryMb: 1_024, maxProcesses: 64, diskMb: 2_048, wallMs: 60_000 },
  network: { mode: 'none' as const },
  uid: 10_001,
  env: { NODE_ENV: 'test' },
  revision: 'b'.repeat(40),
};
const proposal = {
  title: 'Speed up the booking calendar',
  problem: 'The calendar view loads slowly for busy salons.',
  justification: 'Owners reported it in feedback.',
  scope: 'modules/booking',
  expectedValue: 'Faster calendar',
  budgetMicro: 1_000_000,
};

describe('F7 sandbox execution records', () => {
  let org: Org;
  let other: Org;
  let owner: string;
  const access = (o: Org, userId: string) => ({
    userId,
    workspaceId: o.workspaceId,
    correlationId: `f7s-${randomUUID().slice(0, 8)}`,
  });
  beforeAll(async () => {
    org = await seedOrg('f7-sbx-a', { owner: 'owner', operator: 'operator' });
    other = await seedOrg('f7-sbx-b', { owner: 'owner' });
    owner = (await resolveActor(org, 'owner')).userId;
  });
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });

  it('stores runs, refusals and reaped sandboxes for the proposal, append-only', async () => {
    const agent = await createEngineeringAgent(runtimePool, tools, access(org, owner), buildAgentConfig('coding', 1));
    const p = await createProposal(runtimePool, access(org, owner), { ...proposal, authorProfileId: agent.id });
    let clock = 0;
    const manager = new SandboxManager(
      new StubSandboxProvider((_prog, args) => (args.includes('verify') ? { exitCode: 1 } : {})),
      sandboxRecordSink(runtimePool, access(org, owner), { proposalId: p.proposalId, agentProfileId: agent.id }),
      { maxConcurrent: 2, requireIsolation: false, now: () => clock, newId: () => randomUUID() },
    );
    const h = await manager.open(spec, getRole('coding'), ['read_repository', 'run_tests']);
    await manager.run(h.id, 'build');
    await manager.run(h.id, 'verify');
    await expect(manager.run(h.id, 'dependency_audit')).rejects.toMatchObject({ code: 'command_not_allowed' });
    clock = 60_000;
    expect(await manager.reapExpired()).toBe(1);
    const rows = await withWorkspace(runtimePool, access(org, owner), (tx) =>
      tx.query<{ outcome: string; command_id: string | null }>(
        `SELECT outcome, command_id FROM app.sandbox_runs WHERE workspace_id = $1 AND proposal_id = $2 ORDER BY created_at`,
        [org.workspaceId, p.proposalId],
      ),
    );
    expect(rows.rows).toEqual([
      { outcome: 'succeeded', command_id: 'build' },
      { outcome: 'failed', command_id: 'verify' },
      { outcome: 'refused', command_id: 'dependency_audit' },
      { outcome: 'reaped', command_id: null },
    ]);
    for (const sql of ['UPDATE app.sandbox_runs SET reason = NULL', 'DELETE FROM app.sandbox_runs']) {
      await expect(withWorkspace(runtimePool, access(org, owner), (tx) => tx.query(sql))).rejects.toThrow();
    }
    const otherOwner = (await resolveActor(other, 'owner')).userId;
    const seen = await withWorkspace(runtimePool, access(other, otherOwner), (tx) =>
      tx.query(`SELECT 1 FROM app.sandbox_runs WHERE proposal_id = $1`, [p.proposalId]),
    );
    expect(seen.rowCount).toBe(0);
  });

  it('refuses to record runs for an ordinary business assistant', async () => {
    const assistant = await createProfile(runtimePool, tools, access(org, owner), {
      name: `Shop helper ${randomUUID().slice(0, 6)}`,
      purpose: 'Business assistant',
      tier: 1,
      autonomy: 'bounded_autonomous',
      visibility: 'shared',
      allowedTools: ['tasks.create@1'],
      routeClass: 'deterministic',
    });
    const p = await createProposal(runtimePool, access(org, owner), proposal);
    const sink = sandboxRecordSink(runtimePool, access(org, owner), {
      proposalId: p.proposalId,
      agentProfileId: assistant.id,
    });
    const e = await sink({
      sandboxId: 'sb',
      roleId: 'coding',
      commandId: 'build',
      specSha256: 'c'.repeat(64),
      outcome: 'succeeded',
      exitCode: 0,
      limitHit: null,
      durationMs: 1,
      outputSha256: null,
      reason: null,
    }).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe('not_an_engineering_agent');
  });
});

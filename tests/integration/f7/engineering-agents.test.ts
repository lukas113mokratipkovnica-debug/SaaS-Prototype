// F7 agent factory against a real PostgreSQL as the runtime role: engineering agents are Tier 5
// sandbox_engineering profiles in the existing workforce registry, with no business tools, so the
// platform's identity, permission, status and quarantine rules apply to them unchanged.
// SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import { buildAgentConfig, createEngineeringAgent } from '@saas/intel-expansion';
import { listProfiles } from '@saas/intel-workforce';
import { DomainError } from '@saas/module-kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from '../f3/fixtures.js';
import { resolveActor, runtimePool, seedOrg } from '../f3/fixtures.js';
import { tools } from '../f4/fixtures.js';

describe('F7 engineering agent factory', () => {
  let org: Org;
  let owner: string;
  let operator: string;
  let other: Org;
  const access = (o: Org, userId: string) => ({
    userId,
    workspaceId: o.workspaceId,
    correlationId: `f7a-${randomUUID().slice(0, 8)}`,
  });
  beforeAll(async () => {
    org = await seedOrg('f7-agents-a', { owner: 'owner', operator: 'operator' });
    other = await seedOrg('f7-agents-b', { owner: 'owner' });
    owner = (await resolveActor(org, 'owner')).userId;
    operator = (await resolveActor(org, 'operator')).userId;
  });
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });

  it('registers a coding agent as a Tier 5 sandbox profile with no business tools', async () => {
    const config = buildAgentConfig('coding', 1, { budget: { maxSteps: 30 } });
    const agent = await createEngineeringAgent(runtimePool, tools, access(org, owner), config);
    expect(agent).toMatchObject({
      tier: 5,
      autonomy: 'sandbox_engineering',
      allowedTools: [],
      maxSteps: 30,
      maxToolCalls: 0,
      visibility: 'private',
    });
    expect(agent.purpose).toContain(config.digest.slice(0, 16));
    const listed = await listProfiles(runtimePool, access(org, owner));
    expect(listed.some((p) => p.id === agent.id)).toBe(true);
    const elsewhere = await listProfiles(runtimePool, access(other, (await resolveActor(other, 'owner')).userId));
    expect(elsewhere.some((p) => p.id === agent.id)).toBe(false);
  });

  it('refuses members who cannot manage assistants', async () => {
    const e = await createEngineeringAgent(
      runtimePool,
      tools,
      access(org, operator),
      buildAgentConfig('testing', 1),
    ).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe('permission_denied');
  });
});

// F7 expansion proposals against a real PostgreSQL as the runtime role: a proposal is approved only
// when every required check passed in its latest run, an independent evaluation was recorded by
// someone other than the owner, the decider is not the owner and the change report is unchanged.
// Evidence is append-only; another workspace sees nothing. SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import type { CheckKind } from '@saas/intel-expansion';
import { CHECK_KINDS, createProposal, decideProposal, getChangeReport, recordCheck } from '@saas/intel-expansion';
import { createProfile } from '@saas/intel-workforce';
import { DomainError } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from '../f3/fixtures.js';
import { resolveActor, runtimePool, seedOrg } from '../f3/fixtures.js';
import { tools } from '../f4/fixtures.js';

interface Shop {
  org: Org;
  owner: string;
  manager: string;
  operator: string;
  customer: string;
}
const access = (shop: Shop, userId: string) => ({
  userId,
  workspaceId: shop.org.workspaceId,
  correlationId: `f7-${randomUUID().slice(0, 8)}`,
});
async function build(label: string): Promise<Shop> {
  const org = await seedOrg(label, { owner: 'owner', manager: 'manager', operator: 'operator', customer: 'customer' });
  const id = async (key: string) => (await resolveActor(org, key)).userId;
  return {
    org,
    owner: await id('owner'),
    manager: await id('manager'),
    operator: await id('operator'),
    customer: await id('customer'),
  };
}
async function code(promise: Promise<unknown>): Promise<string> {
  const e = await promise.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(DomainError);
  return (e as DomainError).code;
}
const digest = () => randomUUID().replace(/-/g, '').padEnd(64, '0');
const input = {
  title: 'Add a waiting list to bookings',
  problem: 'Customers who find no free slot leave without booking.',
  justification: 'Owners asked for a way to fill cancelled slots.',
  scope: 'modules/booking only',
  expectedValue: 'More filled slots after cancellations',
  budgetMicro: 5_000_000,
};

describe('F7 expansion proposals', () => {
  let shop: Shop;
  let other: Shop;
  beforeAll(async () => {
    shop = await build('f7-prop-a');
    other = await build('f7-prop-b');
  });
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });

  /** Owner files; manager records every check (and the independent evaluation). */
  async function passAll(proposalId: string, except: CheckKind[] = []) {
    for (const kind of CHECK_KINDS) {
      if (except.includes(kind)) continue;
      await recordCheck(runtimePool, access(shop, shop.manager), {
        proposalId,
        kind,
        outcome: 'passed',
        evidenceSha256: digest(),
        summary: `${kind} ok`,
      });
    }
  }

  it('approves only after every check passed, by someone other than the owner', async () => {
    const p = await createProposal(runtimePool, access(shop, shop.owner), input);
    expect(p).toMatchObject({ status: 'proposed', authorKind: 'user', approvable: false, missing: [...CHECK_KINDS] });
    await passAll(p.proposalId, ['security']);
    const partial = await getChangeReport(runtimePool, access(shop, shop.manager), p.proposalId);
    expect(partial.missing).toEqual(['security']);
    expect(
      await code(
        decideProposal(runtimePool, access(shop, shop.manager), {
          proposalId: p.proposalId,
          decision: 'approved',
          reason: 'looks fine',
          reportSha256: partial.reportSha256,
        }),
      ),
    ).toBe('checks_incomplete');
    await passAll(
      p.proposalId,
      CHECK_KINDS.filter((k) => k !== 'security'),
    );
    const full = await getChangeReport(runtimePool, access(shop, shop.owner), p.proposalId);
    expect(full.approvable).toBe(true);
    expect(
      await code(
        decideProposal(runtimePool, access(shop, shop.owner), {
          proposalId: p.proposalId,
          decision: 'approved',
          reason: 'mine',
          reportSha256: full.reportSha256,
        }),
      ),
    ).toBe('independent_approval_required');
    const done = await decideProposal(runtimePool, access(shop, shop.manager), {
      proposalId: p.proposalId,
      decision: 'approved',
      reason: 'all checks passed',
      reportSha256: full.reportSha256,
    });
    expect(done.status).toBe('approved');
    expect(
      await code(
        decideProposal(runtimePool, access(shop, shop.manager), {
          proposalId: p.proposalId,
          decision: 'rejected',
          reason: 'again',
          reportSha256: done.reportSha256,
        }),
      ),
    ).toBe('proposal_closed');
  });

  it('a failed check blocks approval until a later run of that kind passes', async () => {
    const p = await createProposal(runtimePool, access(shop, shop.owner), input);
    await passAll(p.proposalId);
    const failed = await recordCheck(runtimePool, access(shop, shop.manager), {
      proposalId: p.proposalId,
      kind: 'integration',
      outcome: 'failed',
      evidenceSha256: digest(),
      summary: '2 tests failed',
    });
    expect(failed).toMatchObject({ status: 'checks_failed', failed: ['integration'], approvable: false });
    expect(
      await code(
        decideProposal(runtimePool, access(shop, shop.manager), {
          proposalId: p.proposalId,
          decision: 'approved',
          reason: 'ship it',
          reportSha256: failed.reportSha256,
        }),
      ),
    ).toBe('checks_incomplete');
    const fixed = await recordCheck(runtimePool, access(shop, shop.manager), {
      proposalId: p.proposalId,
      kind: 'integration',
      outcome: 'passed',
      evidenceSha256: digest(),
      summary: 'all pass',
    });
    expect(fixed).toMatchObject({ status: 'proposed', failed: [], approvable: true });
  });

  it('refuses a decision taken on an outdated report', async () => {
    const p = await createProposal(runtimePool, access(shop, shop.owner), input);
    await passAll(p.proposalId);
    const seen = await getChangeReport(runtimePool, access(shop, shop.manager), p.proposalId);
    await recordCheck(runtimePool, access(shop, shop.manager), {
      proposalId: p.proposalId,
      kind: 'performance',
      outcome: 'passed',
      evidenceSha256: digest(),
      summary: 'rerun',
    });
    expect(
      await code(
        decideProposal(runtimePool, access(shop, shop.manager), {
          proposalId: p.proposalId,
          decision: 'approved',
          reason: 'fine by me',
          reportSha256: seen.reportSha256,
        }),
      ),
    ).toBe('report_changed');
  });

  it('the owner cannot record the independent evaluation of their own proposal', async () => {
    const p = await createProposal(runtimePool, access(shop, shop.owner), input);
    expect(
      await code(
        recordCheck(runtimePool, access(shop, shop.owner), {
          proposalId: p.proposalId,
          kind: 'independent_evaluation',
          outcome: 'passed',
          evidenceSha256: digest(),
          summary: 'self',
        }),
      ),
    ).toBe('independent_reviewer_required');
  });

  it('records an assistant as author only while it is active', async () => {
    const profile = await createProfile(runtimePool, tools, access(shop, shop.owner), {
      name: `Engineer ${randomUUID().slice(0, 6)}`,
      purpose: 'Proposes changes (sandbox only)',
      tier: 5,
      autonomy: 'read_only',
      visibility: 'private',
      allowedTools: ['catalog.list_services@1'],
      routeClass: 'research',
    });
    const p = await createProposal(runtimePool, access(shop, shop.manager), { ...input, authorProfileId: profile.id });
    expect(p).toMatchObject({ authorKind: 'agent', authorProfileId: profile.id, ownerUserId: shop.manager });
    expect(
      await code(createProposal(runtimePool, access(shop, shop.manager), { ...input, authorProfileId: randomUUID() })),
    ).toBe('author_not_active');
  });

  it('only staff who configure operations take part; invalid input is refused', async () => {
    const p = await createProposal(runtimePool, access(shop, shop.owner), input);
    for (const who of [shop.operator, shop.customer]) {
      expect(await code(createProposal(runtimePool, access(shop, who), input))).toBe('permission_denied');
      expect(await code(getChangeReport(runtimePool, access(shop, who), p.proposalId))).toBe('permission_denied');
      expect(
        await code(
          recordCheck(runtimePool, access(shop, who), {
            proposalId: p.proposalId,
            kind: 'unit',
            outcome: 'passed',
            evidenceSha256: digest(),
            summary: 'x',
          }),
        ),
      ).toBe('permission_denied');
    }
    expect(await code(createProposal(runtimePool, access(shop, shop.owner), { ...input, title: 'x' }))).toBe(
      'invalid_input',
    );
    expect(
      await code(
        recordCheck(runtimePool, access(shop, shop.manager), {
          proposalId: p.proposalId,
          kind: 'unit',
          outcome: 'passed',
          evidenceSha256: 'nothex',
          summary: 'x',
        }),
      ),
    ).toBe('invalid_input');
  });

  it('keeps workspaces apart and the evidence append-only', async () => {
    const p = await createProposal(runtimePool, access(shop, shop.owner), input);
    await passAll(p.proposalId, ['unit']);
    expect(await code(getChangeReport(runtimePool, access(other, other.owner), p.proposalId))).toBe(
      'expansion_proposal_not_found',
    );
    expect(
      await code(
        recordCheck(runtimePool, access(other, other.owner), {
          proposalId: p.proposalId,
          kind: 'unit',
          outcome: 'passed',
          evidenceSha256: digest(),
          summary: 'x',
        }),
      ),
    ).toBe('expansion_proposal_not_found');
    for (const table of ['expansion_checks', 'expansion_decisions']) {
      for (const sql of [`UPDATE app.${table} SET tenant_id = tenant_id`, `DELETE FROM app.${table}`]) {
        await expect(withWorkspace(runtimePool, access(shop, shop.owner), (tx) => tx.query(sql))).rejects.toThrow();
      }
    }
    const direct = withWorkspace(runtimePool, access(shop, shop.owner), (tx) =>
      tx.query(`UPDATE app.expansion_proposals SET title = 'changed'`),
    );
    await expect(direct).rejects.toThrow();
  });
});

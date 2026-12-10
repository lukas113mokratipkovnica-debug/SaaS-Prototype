// F6 validated feedback against a real PostgreSQL as the runtime role: consent is recorded by staff,
// every member can submit feedback, the server redacts the comment before storage, the export is
// limited to eval-eligible records while consent is in force, and another workspace sees nothing.
// SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import { exportEvalFeedback, setLearningConsent, submitFeedback } from '@saas/learning-evals';
import { DomainError } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from '../f3/fixtures.js';
import { resolveActor, runtimePool, seedOrg } from '../f3/fixtures.js';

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
  correlationId: `f6fb-${randomUUID().slice(0, 8)}`,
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
async function expectDomain(promise: Promise<unknown>, code?: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  if (code) expect((error as DomainError).code).toBe(code);
}

describe('F6 validated feedback', () => {
  let shop: Shop;
  let other: Shop;
  beforeAll(async () => {
    shop = await build('f6-fb-a');
    other = await build('f6-fb-b');
  });
  afterAll(async () => {
    await runtimePool.end().catch(() => undefined);
  });

  it('is not eval-eligible before any consent, and the export stays empty', async () => {
    const fresh = await build('f6-fb-fresh');
    const r = await submitFeedback(runtimePool, access(fresh, fresh.customer), { subjectRef: 'msg-1', rating: 1 });
    expect(r.evalEligible).toBe(false);
    const exp = await exportEvalFeedback(runtimePool, access(fresh, fresh.owner));
    expect(exp).toEqual({ consentAllowed: false, records: [] });
  });

  it('redacts before storage, marks eligible under consent, and exports only eligible records', async () => {
    await setLearningConsent(runtimePool, access(shop, shop.owner), { allowed: true });
    const r = await submitFeedback(runtimePool, access(shop, shop.customer), {
      subjectRef: 'msg-2',
      rating: -1,
      comment: 'Wrong. Reach me at jane.doe@example.com or +385 91 234 5678.',
    });
    expect(r.evalEligible).toBe(true);
    expect(r.redactions).toBe(2);
    const stored = await withWorkspace(runtimePool, access(shop, shop.owner), (tx) =>
      tx.query<{ comment_redacted: string }>(`SELECT comment_redacted FROM app.feedback_records WHERE id = $1`, [
        r.feedbackId,
      ]),
    );
    expect(stored.rows[0]?.comment_redacted).toBe('Wrong. Reach me at [email] or [number].');
    const exp = await exportEvalFeedback(runtimePool, access(shop, shop.manager));
    expect(exp.consentAllowed).toBe(true);
    expect(exp.records.map((x) => x.feedbackId)).toContain(r.feedbackId);
    expect(JSON.stringify(exp)).not.toMatch(/example\.com|5678/);
  });

  it('withdrawal removes every earlier record from the export and new records are not eligible', async () => {
    const w = await build('f6-fb-withdraw');
    await setLearningConsent(runtimePool, access(w, w.owner), { allowed: true });
    await submitFeedback(runtimePool, access(w, w.operator), { subjectRef: 'm', rating: 1 });
    expect((await exportEvalFeedback(runtimePool, access(w, w.owner))).records).toHaveLength(1);
    await setLearningConsent(runtimePool, access(w, w.manager), { allowed: false });
    expect(await exportEvalFeedback(runtimePool, access(w, w.owner))).toEqual({ consentAllowed: false, records: [] });
    const later = await submitFeedback(runtimePool, access(w, w.operator), { subjectRef: 'm2', rating: 1 });
    expect(later.evalEligible).toBe(false);
    await setLearningConsent(runtimePool, access(w, w.owner), { allowed: true });
    const exp = await exportEvalFeedback(runtimePool, access(w, w.owner));
    expect(exp.records).toHaveLength(1); // the record stored while consent was off stays out
  });

  it('only staff who configure operations set consent or export', async () => {
    for (const who of [shop.operator, shop.customer]) {
      await expectDomain(setLearningConsent(runtimePool, access(shop, who), { allowed: true }), 'permission_denied');
      await expectDomain(exportEvalFeedback(runtimePool, access(shop, who)), 'permission_denied');
    }
  });

  it('rejects invalid input', async () => {
    await expectDomain(
      submitFeedback(runtimePool, access(shop, shop.owner), { subjectRef: '', rating: 1 }),
      'invalid_input',
    );
    await expectDomain(
      submitFeedback(runtimePool, access(shop, shop.owner), { subjectRef: 'x', rating: 5 as unknown as 1 }),
      'invalid_input',
    );
    await expectDomain(exportEvalFeedback(runtimePool, access(shop, shop.owner), { limit: 0 }), 'invalid_limit');
  });

  it('keeps workspaces apart: consent and records of one never reach the other', async () => {
    await setLearningConsent(runtimePool, access(other, other.owner), { allowed: true });
    const exp = await exportEvalFeedback(runtimePool, access(other, other.owner));
    expect(exp.records).toHaveLength(0);
    const seen = await withWorkspace(runtimePool, access(other, other.owner), (tx) =>
      tx.query(`SELECT 1 FROM app.feedback_records WHERE workspace_id = $1`, [shop.org.workspaceId]),
    );
    expect(seen.rowCount).toBe(0);
  });

  it('is append-only: UPDATE and DELETE are refused', async () => {
    for (const table of ['learning_consents', 'feedback_records']) {
      for (const sql of [`UPDATE app.${table} SET tenant_id = tenant_id`, `DELETE FROM app.${table}`]) {
        await expect(withWorkspace(runtimePool, access(shop, shop.owner), (tx) => tx.query(sql))).rejects.toThrow();
      }
    }
  });
});

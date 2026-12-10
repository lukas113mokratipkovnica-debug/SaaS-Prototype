// AI message log (FI-0067, FI-0068). SYNTHETIC TEST DATA ONLY. Model calls go to StubProvider, a
// labelled TEST DOUBLE; these tests check what is stored and who may read it, not model quality.
import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { AgentProfile, WorkforceEnv } from '@saas/intel-workforce';
import {
  createProfile,
  listMessageLog,
  MESSAGE_LOG_RETENTION_DAYS,
  redactMessageLog,
  runTask,
  submitTask,
} from '@saas/intel-workforce';
import { DomainError } from '@saas/module-kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './f3/fixtures.js';
import { ALL_MODULES, depsFor, readAs, resolveActor, runtimePool, seedOrg, workerPool } from './f3/fixtures.js';
import { envWith, stub } from './f4/fixtures.js';

interface Shop {
  org: Org;
  owner: WorkspaceActor;
  mgr: WorkspaceActor;
  operator: WorkspaceActor;
  alice: WorkspaceActor;
  profile: AgentProfile;
}

const access = (shop: Shop, who: WorkspaceActor) => ({
  userId: who.userId,
  workspaceId: shop.org.workspaceId,
  correlationId: `log-${randomUUID().slice(0, 8)}`,
});

let answers: string[] = [];
const provider = stub(() => answers.shift() ?? JSON.stringify({ action: 'reply', message: 'fallback' }));
let env: WorkforceEnv;
let a: Shop;
let b: Shop;

async function build(label: string): Promise<Shop> {
  const org = await seedOrg(label, { owner: 'owner', mgr: 'manager', operator: 'operator', alice: 'customer' });
  const owner = await resolveActor(org, 'owner');
  const shop = {
    org,
    owner,
    mgr: await resolveActor(org, 'mgr'),
    operator: await resolveActor(org, 'operator'),
    alice: await resolveActor(org, 'alice'),
  } as Shop;
  shop.profile = await createProfile(env.pool, env.tools, access(shop, owner), {
    name: 'Front desk',
    purpose: 'Answers customer questions',
    tier: 2,
    autonomy: 'bounded_autonomous',
    visibility: 'shared',
    allowedTools: ['catalog.list_services@1'],
    routeClass: 'chat-small',
  });
  return shop;
}

async function converse(shop: Shop, message: string, script: string[]): Promise<string> {
  answers = [...script];
  const { task } = await submitTask(env, access(shop, shop.alice), {
    profileId: shop.profile.id,
    dedupKey: `log-${randomUUID()}`,
    kind: 'conversation',
    input: { message },
  });
  const done = await runTask(env, access(shop, shop.alice), task.id);
  expect(done.status).toBe('succeeded');
  return task.id;
}

async function expectForbidden(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe('message_log_forbidden');
}

beforeAll(async () => {
  // Profiles need only the pool and tool registry; entitlements come from one labelled test gate
  // built once both workspaces exist.
  env = envWith(depsFor({}), runtimePool, provider);
  a = await build('loga');
  b = await build('logb');
  env = envWith(depsFor({ [a.org.workspaceId]: ALL_MODULES, [b.org.workspaceId]: ALL_MODULES }), runtimePool, provider);
}, 60_000);

afterAll(async () => {
  await runtimePool.end();
  await workerPool.end();
});

describe('AI message log', () => {
  it('stores every message sent to the model and its raw answer, in order, kept two years', async () => {
    const taskId = await converse(a, 'When are you open on Saturday?', [
      'not json at all',
      JSON.stringify({ action: 'reply', message: 'We open at 9.' }),
    ]);
    const rows = (await listMessageLog(env, access(a, a.owner), { taskId })).reverse();
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.map((r) => r.role)).toEqual(['system', 'user', 'assistant', 'user', 'assistant']);
    expect(rows[1]?.content).toContain('When are you open on Saturday?');
    expect(rows[2]?.content).toBe('not json at all');
    expect(rows[4]?.content).toContain('We open at 9.');
    expect(rows.filter((r) => r.role === 'assistant').every((r) => r.modelId !== null)).toBe(true);
    expect(rows.filter((r) => r.role !== 'assistant').every((r) => r.modelId === null)).toBe(true);
    const [kept] = await readAs<{ days: number }>(
      a.org,
      `SELECT round(extract(epoch FROM retain_until - created_at) / 86400)::int AS days
         FROM app.ai_message_log WHERE task_id = $1 LIMIT 1`,
      [taskId],
    );
    expect(kept?.days).toBe(MESSAGE_LOG_RETENTION_DAYS);
  });

  it('only owners and managers can read or redact it', async () => {
    const taskId = await converse(a, 'Hello', [JSON.stringify({ action: 'reply', message: 'Hi!' })]);
    expect((await listMessageLog(env, access(a, a.mgr), { taskId })).length).toBe(3);
    await expectForbidden(listMessageLog(env, access(a, a.operator), { taskId }));
    await expectForbidden(listMessageLog(env, access(a, a.alice), { taskId }));
    await expectForbidden(redactMessageLog(env, access(a, a.operator), taskId));
    await expectForbidden(redactMessageLog(env, access(a, a.alice), taskId));
  });

  it('another tenant sees and redacts nothing, and RLS hides the rows', async () => {
    const taskId = await converse(a, 'Private question', [JSON.stringify({ action: 'reply', message: 'Private' })]);
    expect(await listMessageLog(env, access(b, b.owner), { taskId })).toEqual([]);
    expect((await listMessageLog(env, access(b, b.owner), { limit: 200 })).some((r) => r.taskId === taskId)).toBe(
      false,
    );
    expect(await redactMessageLog(env, access(b, b.owner), taskId)).toBe(0);
    const seen = await readAs<{ n: number }>(
      b.org,
      `SELECT count(*)::int AS n FROM app.ai_message_log WHERE task_id = $1`,
      [taskId],
    );
    expect(seen[0]?.n).toBe(0);
    // Naming workspace A while holding B's membership is refused before any row is read.
    await expect(
      listMessageLog(env, { userId: b.owner.userId, workspaceId: a.org.workspaceId, correlationId: 'x' }, { taskId }),
    ).rejects.toThrow();
    expect((await listMessageLog(env, access(a, a.owner), { taskId })).every((r) => r.content !== '')).toBe(true);
  });

  it('is append-only: no edit or delete, only a one-time audited redaction', async () => {
    const taskId = await converse(a, 'My phone is 555-0100', [JSON.stringify({ action: 'reply', message: 'Noted' })]);
    await expect(
      readAs(a.org, `UPDATE app.ai_message_log SET content = 'changed' WHERE task_id = $1`, [taskId]),
    ).rejects.toThrow();
    await expect(readAs(a.org, `DELETE FROM app.ai_message_log WHERE task_id = $1`, [taskId])).rejects.toThrow();
    await expect(
      readAs(a.org, `UPDATE app.ai_message_log SET seq = seq + 100 WHERE task_id = $1`, [taskId]),
    ).rejects.toThrow();

    expect(await redactMessageLog(env, access(a, a.owner), taskId)).toBe(3);
    const rows = await listMessageLog(env, access(a, a.owner), { taskId });
    expect(rows.every((r) => r.redacted && r.content === '')).toBe(true);
    expect(await redactMessageLog(env, access(a, a.mgr), taskId)).toBe(0);
    await expect(
      readAs(a.org, `UPDATE app.ai_message_log SET content = 'back', redacted_at = NULL WHERE task_id = $1`, [taskId]),
    ).rejects.toThrow();
    const audit = await readAs<{ n: number }>(
      a.org,
      `SELECT count(*)::int AS n FROM app.audit_events WHERE action = 'ai_message_log.redacted' AND target_id = $1`,
      [taskId],
    );
    expect(audit[0]?.n).toBe(2);
  });

  it('rejects out-of-range read limits', async () => {
    await expect(listMessageLog(env, access(a, a.owner), { limit: 0 })).rejects.toThrow(/limit/);
    await expect(listMessageLog(env, access(a, a.owner), { limit: 10_000 })).rejects.toThrow(/limit/);
  });
});

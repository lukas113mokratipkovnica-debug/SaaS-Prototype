// The worker app (apps/worker) dispatches committed outbox events as app_worker, at least once,
// and stops cleanly on abort. Fails, never skips, without a bootstrapped PostgreSQL.
import { randomUUID } from 'node:crypto';
import { createPool } from '@saas/db';
import type { OutboxEvent } from '@saas/events';
import { provisionUser } from '@saas/identity';
import { createOrganization } from '@saas/tenancy';
import { runWorker } from '@saas/worker';
import { afterAll, describe, expect, it } from 'vitest';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).`);
  return value;
}

const runtime = createPool(requireEnv('DATABASE_URL'), { max: 2, applicationName: 'test-worker-app-runtime' });
const worker = createPool(requireEnv('DATABASE_WORKER_URL'), { max: 2, applicationName: 'test-worker-app' });

afterAll(async () => {
  await runtime.end();
  await worker.end();
});

describe('worker app', () => {
  it('delivers a committed event to its handler and stops on abort', async () => {
    const s = randomUUID().slice(0, 8);
    const user = await provisionUser(
      runtime,
      {
        issuer: 'https://idp.worker-test.invalid',
        subject: `w-${s}`,
        email: `w-${s}@example.test`,
        emailVerified: true,
        name: 'Worker Test',
        authTime: new Date(),
        acr: null,
        amr: ['pwd'],
      },
      `test-${s}`,
    );
    if (!user.ok) throw new Error('provisioning failed');
    const org = await createOrganization(
      runtime,
      user.userId,
      { tenantName: 'W', tenantSlug: `w-${s}`, workspaceName: 'W', workspaceSlug: `w-${s}` },
      `test-${s}`,
    );
    const seen: OutboxEvent[] = [];
    const controller = new AbortController();
    const errors: unknown[] = [];
    const deadline = setTimeout(() => {
      controller.abort();
    }, 15_000);
    await runWorker({
      pool: worker,
      idleMs: 50,
      signal: controller.signal,
      onError: (error) => errors.push(error),
      handlers: new Map([
        [
          'workspace.created.v1',
          [
            (event: OutboxEvent) => {
              seen.push(event);
              if (event.workspaceId === org.workspaceId) controller.abort();
              return Promise.resolve();
            },
          ],
        ],
      ]),
    });
    clearTimeout(deadline);
    expect(errors).toEqual([]);
    const mine = seen.filter((e) => e.workspaceId === org.workspaceId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.tenantId).toBe(org.tenantId);
  });
});

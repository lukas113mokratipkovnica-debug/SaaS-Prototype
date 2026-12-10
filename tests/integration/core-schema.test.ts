// Database-level guarantees of the F1 core schema, tested as the real roles with two organizations.
// These tests use raw SQL on purpose: they check the database as an independent backstop to the
// application code (packages/db, core/*), which has its own tests.
// Requires a bootstrapped and migrated PostgreSQL (see docs/HANDOFF.md). Fails, never skips, without it.
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

const runtime = new pg.Pool({ connectionString: requireEnv('DATABASE_URL'), max: 2 });
const worker = new pg.Pool({ connectionString: requireEnv('DATABASE_WORKER_URL'), max: 1 });
const migrator = new pg.Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 1 });

type Context = Partial<
  Record<'workspace_id' | 'tenant_id' | 'user_id' | 'auth_issuer' | 'auth_subject' | 'session_token_hash', string>
>;

/** Run `fn` in one transaction with transaction-local context, the way packages/db does. */
async function tx<T>(pool: pg.Pool, ctx: Context, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [key, value] of Object.entries(ctx)) {
      await client.query('SELECT set_config($1, $2, true)', [`app.${key}`, value]);
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Run `fn` and always roll back (for statements expected to fail or to leave no trace). */
async function rolledBack(pool: pg.Pool, ctx: Context, fn: (c: pg.PoolClient) => Promise<unknown>): Promise<void> {
  await expect(
    tx(pool, ctx, async (c) => {
      await fn(c);
      throw new Error('__rollback__');
    }),
  ).rejects.toThrow('__rollback__');
}

const ISSUER = 'https://idp.test.invalid';
const hex64 = () => randomBytes(32).toString('hex');

interface Org {
  tenantId: string;
  workspaceId: string;
  userId: string;
  subject: string;
  ctx: Context;
}

async function seedOrg(label: string): Promise<Org> {
  const org = {
    tenantId: randomUUID(),
    workspaceId: randomUUID(),
    userId: randomUUID(),
    subject: `${label}-${randomUUID()}`,
  };
  const ctx: Context = {
    tenant_id: org.tenantId,
    workspace_id: org.workspaceId,
    user_id: org.userId,
    auth_issuer: ISSUER,
    auth_subject: org.subject,
  };
  const slug = `${label}-${org.tenantId.slice(0, 8)}`;
  await tx(runtime, ctx, async (c) => {
    await c.query(`INSERT INTO app.tenants (id, slug, name, status) VALUES ($1, $2, $3, 'active')`, [
      org.tenantId,
      slug,
      `Org ${label}`,
    ]);
    await c.query(
      `INSERT INTO app.workspaces (tenant_id, id, slug, name, status) VALUES ($1, $2, 'main', 'Main', 'active')`,
      [org.tenantId, org.workspaceId],
    );
    await c.query(`INSERT INTO app.users (id, kind, display_name, email) VALUES ($1, 'human', $2, $3)`, [
      org.userId,
      `Owner ${label}`,
      `${slug}@example.test`,
    ]);
    await c.query(`INSERT INTO app.user_identities (issuer, subject, user_id) VALUES ($1, $2, $3)`, [
      ISSUER,
      org.subject,
      org.userId,
    ]);
    await c.query(
      `INSERT INTO app.memberships (tenant_id, workspace_id, user_id, status) VALUES ($1, $2, $3, 'active')`,
      [org.tenantId, org.workspaceId, org.userId],
    );
    await c.query(
      `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key, granted_by)
       VALUES ($1, $2, $3, $4, 'owner', $4)`,
      [org.tenantId, org.workspaceId, randomUUID(), org.userId],
    );
    await c.query(
      `INSERT INTO app.audit_events (tenant_id, workspace_id, id, actor_type, actor_id, action, outcome, policy_version, correlation_id)
       VALUES ($1, $2, $3, 'user', $4, 'workspace.created', 'success', 'test', 'corr')`,
      [org.tenantId, org.workspaceId, randomUUID(), org.userId],
    );
    await c.query(
      `INSERT INTO app.outbox_events (tenant_id, workspace_id, id, type, schema_version, actor_type, actor_id,
         correlation_id, aggregate_type, aggregate_id, payload)
       VALUES ($1, $2, $3, 'workspace.created.v1', 1, 'user', $4, 'corr', 'workspace', $2::uuid::text, '{}')`,
      [org.tenantId, org.workspaceId, randomUUID(), org.userId],
    );
  });
  return { ...org, ctx };
}

let a: Org;
let b: Org;

beforeAll(async () => {
  a = await seedOrg('alpha');
  b = await seedOrg('beta');
});

afterAll(async () => {
  await Promise.all([runtime.end(), worker.end(), migrator.end()]);
});

const TENANT_TABLES = [
  'workspaces',
  'memberships',
  'role_bindings',
  'invitations',
  'support_access_grants',
  'audit_events',
  'outbox_events',
  'processed_events',
  'action_receipts',
];

/** F2 module registry (migration 20261210000000): platform data, written only by app_migrator. */
const REGISTRY_TABLES = [
  'registry_releases',
  'taxonomy_nodes',
  'modules',
  'module_versions',
  'module_dependencies',
  'module_conflicts',
  'module_capabilities',
  'templates',
  'template_versions',
  'template_modules',
  'template_industries',
  'plans',
  'plan_modules',
  'plan_quotas',
  // Platform vocabulary (FI-0073): shared English words, read through the app.vocabulary and app.vocabulary_spelling views only.
  'vocabulary_sources',
  'vocabulary_words',
  'vocabulary_variants',
  'vocabulary_translations',
  'general_knowledge',
];

describe('schema invariants', () => {
  it('forces RLS on every app table except the global authorization catalog and module registry', async () => {
    const { rows } = await runtime.query<{ relname: string; rls: boolean; forced: boolean }>(`
      SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p')`);
    // Platform reference data without tenant rows (ADR-0015, ADR-0020): readable, never writable, by app_runtime.
    const catalog = new Set(['permissions', 'roles', 'role_permissions', ...REGISTRY_TABLES]);
    const unprotected = rows.filter((r) => !catalog.has(r.relname) && !(r.rls && r.forced)).map((r) => r.relname);
    expect(rows.length).toBeGreaterThan(15);
    expect(unprotected).toEqual([]);
  });

  it('keys every tenant table by tenant and workspace with a composite foreign key to workspaces', async () => {
    for (const table of TENANT_TABLES.filter((t) => t !== 'workspaces')) {
      const { rows } = await runtime.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = $1::regclass AND contype = 'f' AND confrelid = 'app.workspaces'::regclass`,
        [`app.${table}`],
      );
      expect(rows.map((r) => r.def)).toContain(
        'FOREIGN KEY (tenant_id, workspace_id) REFERENCES app.workspaces(tenant_id, id)',
      );
    }
  });

  it('uses no floating-point or money columns and only timestamptz for time', async () => {
    const { rows } = await runtime.query<{ column: string; type: string }>(`
      SELECT table_name || '.' || column_name AS column, data_type AS type
        FROM information_schema.columns
       WHERE table_schema = 'app'
         AND data_type IN ('real', 'double precision', 'money', 'timestamp without time zone', 'time without time zone')`);
    expect(rows).toEqual([]);
  });

  it('grants EXECUTE on app functions to no one by default (no PUBLIC execute)', async () => {
    const { rows } = await runtime.query<{ proname: string }>(`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'app' AND (p.proacl IS NULL OR EXISTS (
         SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'))`);
    expect(rows).toEqual([]);
  });

  it('gives the application roles no DELETE or TRUNCATE anywhere', async () => {
    const { rows } = await runtime.query<{ grantee: string; table_name: string; privilege_type: string }>(`
      SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'app' AND grantee IN ('app_runtime', 'app_worker')
         AND privilege_type IN ('DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')`);
    expect(rows).toEqual([]);
  });
});

describe('tenant isolation (RLS)', () => {
  it('shows nothing from tenant tables without a context', async () => {
    for (const table of TENANT_TABLES.filter((t) => !['outbox_events'].includes(t))) {
      const { rows } = await tx(runtime, {}, (c) =>
        c.query<{ n: number }>(`SELECT count(*)::int AS n FROM app.${table}`),
      );
      expect({ table, n: rows[0]?.n }).toEqual({ table, n: 0 });
    }
  });

  it('shows only the current workspace in another organization’s context', async () => {
    for (const table of ['memberships', 'role_bindings', 'audit_events']) {
      const { rows } = await tx(runtime, a.ctx, (c) =>
        c.query<{ workspace_id: string }>(`SELECT DISTINCT workspace_id FROM app.${table}`),
      );
      expect(rows.map((r) => r.workspace_id)).toEqual([a.workspaceId]);
    }
  });

  it('does not reveal the other organization’s users, tenant or workspace', async () => {
    await tx(runtime, a.ctx, async (c) => {
      expect((await c.query('SELECT 1 FROM app.users WHERE id = $1', [b.userId])).rowCount).toBe(0);
      expect((await c.query('SELECT 1 FROM app.tenants WHERE id = $1', [b.tenantId])).rowCount).toBe(0);
      expect((await c.query('SELECT 1 FROM app.workspaces WHERE id = $1', [b.workspaceId])).rowCount).toBe(0);
      expect((await c.query('SELECT 1 FROM app.user_identities WHERE user_id = $1', [b.userId])).rowCount).toBe(0);
    });
  });

  it('rejects writing a row into another workspace', async () => {
    await expect(
      tx(runtime, a.ctx, (c) =>
        c.query(
          `INSERT INTO app.audit_events (tenant_id, workspace_id, id, actor_type, action, outcome, policy_version, correlation_id)
           VALUES ($1, $2, $3, 'system', 'x.y', 'success', 'test', 'corr')`,
          [b.tenantId, b.workspaceId, randomUUID()],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot update another workspace’s rows (zero rows affected)', async () => {
    const result = await tx(runtime, a.ctx, (c) =>
      c.query(`UPDATE app.memberships SET status = 'deactivated', deactivated_at = now() WHERE workspace_id = $1`, [
        b.workspaceId,
      ]),
    );
    expect(result.rowCount).toBe(0);
  });

  it('rejects mixing one tenant with another tenant’s workspace even when the context agrees', async () => {
    const ctx = { ...a.ctx, workspace_id: b.workspaceId };
    await expect(
      tx(runtime, ctx, (c) =>
        c.query(
          `INSERT INTO app.audit_events (tenant_id, workspace_id, id, actor_type, action, outcome, policy_version, correlation_id)
           VALUES ($1, $2, $3, 'system', 'x.y', 'success', 'test', 'corr')`,
          [a.tenantId, b.workspaceId, randomUUID()],
        ),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('does not leak context to the next transaction on a pooled connection', async () => {
    const single = new pg.Pool({ connectionString: requireEnv('DATABASE_URL'), max: 1 });
    try {
      await tx(single, a.ctx, (c) => c.query('SELECT 1'));
      const { rows } = await tx(single, {}, (c) =>
        c.query<{ w: string | null; t: string | null; u: string | null }>(
          'SELECT app.current_workspace_id() AS w, app.current_tenant_id() AS t, app.current_user_id() AS u',
        ),
      );
      expect(rows[0]).toEqual({ w: null, t: null, u: null });
    } finally {
      await single.end();
    }
  });
});

describe('authorization data integrity', () => {
  it('allows exactly one active role per member', async () => {
    await expect(
      tx(runtime, a.ctx, (c) =>
        c.query(
          `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key) VALUES ($1, $2, $3, $4, 'operator')`,
          [a.tenantId, a.workspaceId, randomUUID(), a.userId],
        ),
      ),
    ).rejects.toThrow(/role_bindings_one_active_idx/);
  });

  it('never binds platform roles inside a workspace', async () => {
    await rolledBack(runtime, a.ctx, async (c) => {
      await c.query(
        `UPDATE app.role_bindings SET revoked_at = now(), revoked_by = $1 WHERE user_id = $1 AND revoked_at IS NULL`,
        [a.userId],
      );
      for (const role of ['platform_admin', 'support_readonly']) {
        await c.query('SAVEPOINT s');
        await expect(
          c.query(
            `INSERT INTO app.role_bindings (tenant_id, workspace_id, id, user_id, role_key) VALUES ($1, $2, $3, $4, $5)`,
            [a.tenantId, a.workspaceId, randomUUID(), a.userId, role],
          ),
        ).rejects.toThrow(/check constraint/);
        await c.query('ROLLBACK TO SAVEPOINT s');
      }
    });
  });

  it('limits support access grants to four hours and a written reason', async () => {
    const insert = (c: pg.PoolClient, hours: number, reason: string) =>
      c.query(
        `INSERT INTO app.support_access_grants (tenant_id, workspace_id, id, user_id, role_key, reason, expires_at, correlation_id)
         VALUES ($1, $2, $3, $4, 'support_readonly', $5, now() + make_interval(hours => $6), 'corr')`,
        [a.tenantId, a.workspaceId, randomUUID(), a.userId, reason, hours],
      );
    await rolledBack(runtime, a.ctx, (c) => insert(c, 2, 'Customer ticket 123: checking a failed invitation'));
    await expect(tx(runtime, a.ctx, (c) => insert(c, 5, 'Customer ticket 123: long session'))).rejects.toThrow(
      /check constraint/,
    );
    await expect(tx(runtime, a.ctx, (c) => insert(c, 1, 'too short'))).rejects.toThrow(/check constraint/);
  });

  it('lets the runtime role read but not change the authorization catalog', async () => {
    const { rows } = await runtime.query<{ n: number }>('SELECT count(*)::int AS n FROM app.roles');
    expect(rows[0]?.n).toBe(8);
    await expect(runtime.query(`UPDATE app.role_permissions SET role_key = 'owner'`)).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('audit log', () => {
  it('gives the runtime role no UPDATE or DELETE on audit events', async () => {
    await expect(tx(runtime, a.ctx, (c) => c.query(`UPDATE app.audit_events SET outcome = 'denied'`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(tx(runtime, a.ctx, (c) => c.query('DELETE FROM app.audit_events'))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('rejects UPDATE, DELETE and TRUNCATE even for the owning migrator role', async () => {
    await tx(runtime, a.ctx, (c) =>
      c.query(
        `INSERT INTO app.security_events (id, user_id, event_type, outcome, correlation_id)
         VALUES ($1, $2, 'auth.login', 'success', 'corr')`,
        [randomUUID(), a.userId],
      ),
    );
    const cases = [
      {
        table: 'audit_events',
        sql: `UPDATE app.audit_events SET outcome = 'denied' WHERE workspace_id = '${a.workspaceId}'`,
      },
      { table: 'audit_events', sql: `DELETE FROM app.audit_events WHERE workspace_id = '${a.workspaceId}'` },
      { table: 'audit_events', sql: 'TRUNCATE app.audit_events' },
      {
        table: 'security_events',
        sql: `UPDATE app.security_events SET outcome = 'denied' WHERE user_id = '${a.userId}'`,
      },
      { table: 'security_events', sql: `DELETE FROM app.security_events WHERE user_id = '${a.userId}'` },
      { table: 'security_events', sql: 'TRUNCATE app.security_events' },
    ];
    for (const { table, sql } of cases) {
      // FORCE RLS hides rows from the owner too. A temporary policy (rolled back with the
      // transaction) makes the rows visible, so the row triggers really fire.
      await expect(
        tx(migrator, {}, async (c) => {
          await c.query(`CREATE POLICY tmp_visible ON app.${table} FOR ALL TO app_migrator USING (true)`);
          const visible = await c.query(`SELECT count(*)::int AS n FROM app.${table}`);
          expect((visible.rows[0] as { n: number }).n).toBeGreaterThan(0);
          await c.query(sql);
        }),
      ).rejects.toThrow(/append-only/);
    }
    const left = await migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_policies WHERE policyname = 'tmp_visible'`,
    );
    expect(left.rows[0]?.n).toBe(0);
  });
});

describe('outbox and worker role', () => {
  it('lets the runtime role append events but not read the outbox', async () => {
    await expect(tx(runtime, a.ctx, (c) => c.query('SELECT 1 FROM app.outbox_events'))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('lets the worker read pending events across workspaces', async () => {
    const { rows } = await worker.query<{ workspace_id: string }>(
      `SELECT DISTINCT workspace_id FROM app.outbox_events WHERE workspace_id = ANY($1)`,
      [[a.workspaceId, b.workspaceId]],
    );
    expect(rows.map((r) => r.workspace_id).sort()).toEqual([a.workspaceId, b.workspaceId].sort());
  });

  it('limits the worker to delivery-state columns', async () => {
    await expect(worker.query(`UPDATE app.outbox_events SET payload = '{}' WHERE false`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      worker.query(`UPDATE app.outbox_events SET attempts = attempts WHERE workspace_id = $1`, [a.workspaceId]),
    ).resolves.toBeDefined();
  });

  it('gives the worker no access to identity, membership or audit data', async () => {
    for (const table of ['users', 'sessions', 'memberships', 'audit_events', 'action_receipts']) {
      await expect(worker.query(`SELECT 1 FROM app.${table} LIMIT 1`)).rejects.toThrow(/permission denied/);
    }
    await expect(
      worker.query(
        `INSERT INTO app.outbox_events (tenant_id, workspace_id, id, type, schema_version, actor_type, correlation_id,
           aggregate_type, aggregate_id, payload)
         VALUES ($1, $2, $3, 'x.y.v1', 1, 'system', 'c', 'x', 'y', '{}')`,
        [a.tenantId, a.workspaceId, randomUUID()],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('records processed events once per consumer and only in the event’s workspace', async () => {
    const eventId = randomUUID();
    const insert = (c: pg.PoolClient, ws: Org) =>
      c.query(
        `INSERT INTO app.processed_events (tenant_id, workspace_id, consumer, event_id) VALUES ($1, $2, 'test.consumer', $3)`,
        [ws.tenantId, ws.workspaceId, eventId],
      );
    const wctx = { workspace_id: a.workspaceId, tenant_id: a.tenantId };
    await tx(worker, wctx, (c) => insert(c, a));
    await expect(tx(worker, wctx, (c) => insert(c, a))).rejects.toThrow(/duplicate key/);
    await expect(tx(worker, wctx, (c) => insert(c, b))).rejects.toThrow(/row-level security/);
  });
});

describe('idempotency receipts and sessions', () => {
  it('stores one receipt per actor and key, visible only to that actor in that workspace', async () => {
    const key = `key-${randomUUID()}`;
    const insert = (c: pg.PoolClient) =>
      c.query(
        `INSERT INTO app.action_receipts (tenant_id, workspace_id, actor_id, idempotency_key, operation, request_hash,
           response_status, response_body, expires_at)
         VALUES ($1, $2, $3, $4, 'members.invite', $5, 201, '{}', now() + interval '1 day')`,
        [a.tenantId, a.workspaceId, a.userId, key, hex64()],
      );
    await tx(runtime, a.ctx, insert);
    await expect(tx(runtime, a.ctx, insert)).rejects.toThrow(/duplicate key/);
    const otherActor = { ...a.ctx, user_id: randomUUID() };
    const seen = await tx(runtime, otherActor, (c) =>
      c.query('SELECT 1 FROM app.action_receipts WHERE idempotency_key = $1', [key]),
    );
    expect(seen.rowCount).toBe(0);
  });

  it('finds a session only by its token hash or as its own user', async () => {
    const tokenHash = hex64();
    await tx(runtime, a.ctx, (c) =>
      c.query(
        `INSERT INTO app.sessions (id, user_id, token_hash, issuer, auth_time, idle_expires_at, absolute_expires_at)
         VALUES ($1, $2, $3, $4, now(), now() + interval '30 minutes', now() + interval '12 hours')`,
        [randomUUID(), a.userId, tokenHash, ISSUER],
      ),
    );
    const lookup = (ctx: Context) =>
      tx(runtime, ctx, (c) => c.query('SELECT user_id FROM app.sessions WHERE token_hash = $1', [tokenHash]));
    expect((await lookup({ session_token_hash: tokenHash })).rows).toEqual([{ user_id: a.userId }]);
    expect((await lookup({})).rowCount).toBe(0);
    expect((await lookup({ session_token_hash: hex64() })).rowCount).toBe(0);
    expect((await lookup(b.ctx)).rowCount).toBe(0);
  });
});

// Verifies the database security foundation as the real runtime role:
// least privilege, no ownership, no RLS bypass, and transaction-local tenant context
// that does not leak between pooled transactions.
// Requires a bootstrapped and migrated PostgreSQL (see docs/HANDOFF.md). Fails, never skips, without it.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

const runtimeUrl = process.env.DATABASE_URL;
if (!runtimeUrl) {
  throw new Error('DATABASE_URL is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).');
}

// A single-connection pool makes connection reuse between transactions deterministic.
const pool = new pg.Pool({ connectionString: runtimeUrl, max: 1 });

beforeAll(async () => {
  await pool.query('SELECT 1');
});

afterAll(async () => {
  await pool.end();
});

describe('runtime role privileges', () => {
  it('connects as app_runtime', async () => {
    const { rows } = await pool.query<{ current_user: string }>('SELECT current_user');
    expect(rows[0]?.current_user).toBe('app_runtime');
  });

  it('is not superuser, cannot bypass RLS, create roles or databases', async () => {
    const { rows } = await pool.query<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreaterole: boolean;
      rolcreatedb: boolean;
      rolinherit: boolean;
    }>(
      'SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit FROM pg_roles WHERE rolname = current_user',
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolinherit: false,
    });
  });

  it('owns no schemas, tables, or functions', async () => {
    const { rows } = await pool.query<{ owned: string }>(`
      SELECT count(*)::text AS owned FROM (
        SELECT 1 FROM pg_namespace WHERE nspowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        UNION ALL
        SELECT 1 FROM pg_class WHERE relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        UNION ALL
        SELECT 1 FROM pg_proc WHERE proowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      ) owned_objects`);
    expect(rows[0]?.owned).toBe('0');
  });

  it('cannot create objects in the app or public schema', async () => {
    await expect(pool.query('CREATE TABLE app.should_not_exist (id int)')).rejects.toThrow(/permission denied/);
    await expect(pool.query('CREATE TABLE public.should_not_exist (id int)')).rejects.toThrow(/permission denied/);
  });

  it('cannot assume the migrator role', async () => {
    await expect(pool.query('SET ROLE app_migrator')).rejects.toThrow(/permission denied/);
  });
});

describe('transaction-local workspace context', () => {
  it('is NULL (deny by default) when not set', async () => {
    const { rows } = await pool.query<{ ws: string | null }>('SELECT app.current_workspace_id() AS ws');
    expect(rows[0]?.ws).toBeNull();
  });

  it('is visible inside the transaction that set it', async () => {
    const workspaceId = randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
      const { rows } = await client.query<{ ws: string }>('SELECT app.current_workspace_id() AS ws');
      expect(rows[0]?.ws).toBe(workspaceId);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });

  it('does not leak to the next transaction on the same pooled connection', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [randomUUID()]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    // max: 1 guarantees this query reuses the same physical connection.
    const { rows } = await pool.query<{ ws: string | null }>('SELECT app.current_workspace_id() AS ws');
    expect(rows[0]?.ws).toBeNull();
  });

  it('is cleared after a rollback', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.workspace_id', $1, true)", [randomUUID()]);
      await client.query('ROLLBACK');
      const { rows } = await client.query<{ ws: string | null }>('SELECT app.current_workspace_id() AS ws');
      expect(rows[0]?.ws).toBeNull();
    } finally {
      client.release();
    }
  });

  it('rejects malformed workspace ids instead of matching anything', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.workspace_id', 'not-a-uuid', true)");
      await expect(client.query('SELECT app.current_workspace_id()')).rejects.toThrow(
        /invalid input syntax for type uuid/,
      );
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});

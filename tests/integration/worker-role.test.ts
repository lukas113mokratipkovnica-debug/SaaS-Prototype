// Verifies the worker role created by db:bootstrap: least privilege, no ownership, no RLS bypass,
// no membership in other application roles. Fails, never skips, without a bootstrapped database.
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';

try {
  process.loadEnvFile('.env');
} catch {
  // CI provides variables through the job environment.
}

const workerUrl = process.env.DATABASE_WORKER_URL;
if (!workerUrl) {
  throw new Error(
    'DATABASE_WORKER_URL is not set: integration tests need a bootstrapped PostgreSQL (docs/HANDOFF.md).',
  );
}

const pool = new pg.Pool({ connectionString: workerUrl, max: 1 });

afterAll(async () => {
  await pool.end();
});

describe('worker role privileges', () => {
  it('connects as app_worker with least-privilege attributes', async () => {
    const { rows } = await pool.query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreaterole: boolean;
      rolcreatedb: boolean;
      rolinherit: boolean;
      rolconfig: string[] | null;
    }>(
      `SELECT current_user, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit, rolconfig
         FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({
      current_user: 'app_worker',
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolinherit: false,
      rolconfig: null,
    });
  });

  it('owns nothing and belongs to no other role', async () => {
    const { rows } = await pool.query<{ owned: string; memberships: string }>(`
      SELECT
        (SELECT count(*) FROM pg_class WHERE relowner = r.oid)
          + (SELECT count(*) FROM pg_namespace WHERE nspowner = r.oid)
          + (SELECT count(*) FROM pg_proc WHERE proowner = r.oid) AS owned,
        (SELECT count(*) FROM pg_auth_members WHERE member = r.oid OR roleid = r.oid) AS memberships
      FROM pg_roles r WHERE r.rolname = current_user`);
    expect(rows[0]).toEqual({ owned: '0', memberships: '0' });
  });

  it('cannot assume another application role', async () => {
    for (const role of ['app_runtime', 'app_migrator']) {
      await expect(pool.query(`SET ROLE ${role}`)).rejects.toThrow(/permission denied/);
    }
  });

  it('cannot create objects in the app or public schema', async () => {
    await expect(pool.query('CREATE TABLE app.worker_should_not_exist (id int)')).rejects.toThrow(/permission denied/);
    await expect(pool.query('CREATE TABLE public.worker_should_not_exist (id int)')).rejects.toThrow(
      /permission denied/,
    );
  });
});

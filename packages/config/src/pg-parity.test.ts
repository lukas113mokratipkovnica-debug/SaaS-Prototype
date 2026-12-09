// Differential test: every database URL that @saas/config accepts must be read by node-postgres
// with the same role, host and database. pg.Client parses the URL in its constructor without
// connecting, so no database is needed.
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { parseDatabaseUrl } from './index.js';

const CANDIDATES = [
  'postgres://app_runtime:pw@localhost:5432/saas',
  'postgresql://app_runtime:pw@db.example/saas?sslmode=verify-full',
  'postgres://app%5Fruntime:p%40ss@db.example:6543/saas%5Fdb?application_name=api&connect_timeout=5',
  'postgres://app_runtime:pw@[::1]:5432/saas',
  'postgres://app_runtime:pw@localhost:5432/saas?user=postgres',
  'postgres://app_runtime:pw@localhost:5432/saas?host=/tmp',
  'postgres://app_runtime:pw@localhost:5432/saas?options=-c%20role%3Dpostgres',
  'postgres://app_runtime:p w@localhost/saas',
  'postgres://app_runtime@/saas',
  'postgres://a,b@h1,h2/saas',
  'postgres://app_runtime:pw@localhost:5432/saas#frag',
];

describe('database URL parity with node-postgres', () => {
  it.each(CANDIDATES)('%s', (url) => {
    const ours = parseDatabaseUrl(url);
    if ('problems' in ours) return; // rejected: nothing for the driver to disagree with
    const client = new pg.Client({ connectionString: url });
    expect(client.user).toBe(ours.user);
    expect(client.host).toBe(ours.host.replace(/^\[(.*)\]$/, '$1'));
    expect(client.database).toBe(ours.database);
  });

  it('rejects every candidate that would let the driver use another role or host', () => {
    const rejected = CANDIDATES.filter((url) => 'problems' in parseDatabaseUrl(url));
    expect(rejected).toEqual(expect.arrayContaining([CANDIDATES[4], CANDIDATES[5], CANDIDATES[6]]));
  });
});

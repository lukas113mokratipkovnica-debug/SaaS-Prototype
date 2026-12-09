#!/usr/bin/env node
// Register the first-party module catalog (ADR-0020 §3). Runs as app_migrator, after
// `pnpm run build` (it imports the built packages). All or nothing; a run that changes nothing
// records no release. Usage: pnpm run registry:sync
import { execFileSync } from 'node:child_process';
import { createPool, withContext } from '@saas/db';
import { CATALOG } from '@saas/module-catalog';
import { RegistrySyncError, syncRegistry } from '@saas/modules';

try {
  process.loadEnvFile('.env');
} catch {
  // CI and local runs may pass the variables directly.
}
const url = process.env.DATABASE_MIGRATION_URL;
if (!url) {
  console.error('DATABASE_MIGRATION_URL is not set (see .env.example).');
  process.exit(1);
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
// A dirty tree is recorded as "local", so a release always points at reviewed content or says it does not.
const revision = git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD') : 'local';

const pool = createPool(url, { max: 1, applicationName: 'registry-sync' });
try {
  const report = await withContext(pool, {}, (tx) => syncRegistry(tx, CATALOG, revision));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  if (error instanceof RegistrySyncError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await pool.end();
}

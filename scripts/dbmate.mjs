#!/usr/bin/env node
// Run dbmate as the migrator role with the project's migration directory.
// Destructive subcommands (drop, rollback/down) are intentionally not exposed here.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ALLOWED = new Set(['migrate', 'status', 'new', 'up', 'wait']);
const [command, ...rest] = process.argv.slice(2);
if (!command || !ALLOWED.has(command)) {
  console.error(`usage: dbmate.mjs <${[...ALLOWED].join('|')}> [args]`);
  process.exit(1);
}

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile('.env');
  } catch {
    // optional in CI
  }
}
if (command !== 'new' && !process.env.DATABASE_MIGRATION_URL) {
  console.error('DATABASE_MIGRATION_URL is not set (see .env.example).');
  process.exit(1);
}

const require = createRequire(import.meta.url);
const cli = require.resolve('dbmate/dist/cli.js');
const args = [
  cli,
  '--env',
  'DATABASE_MIGRATION_URL',
  '--migrations-dir',
  'database/migrations',
  '--no-dump-schema',
  command,
  ...rest,
];
const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);

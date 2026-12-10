#!/usr/bin/env node
// Run dbmate as the migrator role with the project's migration directory.
// Destructive subcommands (drop, rollback/down) are intentionally not exposed here.
import { spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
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

const MIGRATIONS_DIR = 'database/migrations';

// Some migrations carry future timestamps. A plain `dbmate new` would then sort before them and run
// out of order on a fresh database, so a new migration always sorts after the newest one.
if (command === 'new') {
  const name = rest[0];
  if (!name || !/^[a-z0-9_]+$/.test(name)) {
    console.error('usage: dbmate.mjs new <name> (lowercase letters, digits, underscores)');
    process.exit(1);
  }
  const latest = readdirSync(MIGRATIONS_DIR)
    .map((f) => /^(\d{14})_/.exec(f)?.[1])
    .filter(Boolean)
    .sort()
    .at(-1);
  const stamp = (d) => d.toISOString().replace(/\D/g, '').slice(0, 14);
  let version = stamp(new Date());
  if (latest && version <= latest) {
    const t = latest;
    const next = new Date(
      Date.UTC(
        +t.slice(0, 4),
        +t.slice(4, 6) - 1,
        +t.slice(6, 8),
        +t.slice(8, 10),
        +t.slice(10, 12),
        +t.slice(12, 14),
      ) + 60_000,
    );
    version = stamp(next);
  }
  const file = `${MIGRATIONS_DIR}/${version}_${name}.sql`;
  writeFileSync(file, '-- migrate:up\n\n-- migrate:down\n', { flag: 'wx' });
  console.log(`Creating migration: ${file}`);
  process.exit(0);
}

const require = createRequire(import.meta.url);
const cli = require.resolve('dbmate/dist/cli.js');
const args = [
  cli,
  '--env',
  'DATABASE_MIGRATION_URL',
  '--migrations-dir',
  MIGRATIONS_DIR,
  '--no-dump-schema',
  command,
  // Refuse to apply a migration that sorts before one already applied.
  ...(command === 'migrate' || command === 'up' ? ['--strict'] : []),
  ...rest,
];
const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);

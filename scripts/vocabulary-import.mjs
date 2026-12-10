#!/usr/bin/env node
// Import a vocabulary source listed in data/vocabulary/sources.json (FI-0073):
//   pnpm run vocabulary:import <source-id> <path-to-file>
// The file must match the manifest digest. Writes with the migration role. Local and test only.
import { readFileSync } from 'node:fs';
import { isLoopbackHost } from '@saas/config';
import pg from 'pg';
import {
  checkSource,
  importSpellingPairs,
  importTextSections,
  importTranslationPairs,
  importVocabulary,
  parseBlocklist,
  parseSpellingExclusions,
} from './lib/vocabulary.mjs';

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile('.env');
  } catch {
    // Variables may come from the shell instead.
  }
}

function fail(message) {
  console.error(`vocabulary:import: ${message}`);
  process.exit(1);
}

const [sourceId, file] = process.argv.slice(2);
if (!sourceId || !file) fail('usage: pnpm run vocabulary:import <source-id> <path-to-file>');
if (!['local', 'test'].includes(process.env.APP_ENV ?? '')) fail('APP_ENV must be local or test.');
const url = process.env.DATABASE_MIGRATION_URL;
if (!url) fail('DATABASE_MIGRATION_URL is not set.');
if (!isLoopbackHost(new URL(url).hostname)) fail('DATABASE_MIGRATION_URL must point to a loopback host.');

const manifest = JSON.parse(readFileSync(new URL('../data/vocabulary/sources.json', import.meta.url), 'utf8'));
const source = manifest.sources?.find((s) => s.id === sourceId);
if (!source) fail(`no source ${sourceId} in data/vocabulary/sources.json`);
checkSource(source);
const blocklist = parseBlocklist(readFileSync(new URL('../data/vocabulary/blocklist.sha256', import.meta.url), 'utf8'));

const client = new pg.Client({ connectionString: url, application_name: 'vocabulary-import' });
await client.connect();
try {
  const buffer = readFileSync(file);
  const result =
    source.kind === 'spelling-pairs'
      ? await importSpellingPairs(
          client,
          source,
          buffer,
          blocklist,
          parseSpellingExclusions(
            readFileSync(new URL('../data/vocabulary/spelling-exclusions.json', import.meta.url), 'utf8'),
          ),
        )
      : source.kind === 'translation-pairs'
        ? await importTranslationPairs(client, source, buffer, blocklist)
        : source.kind === 'text-sections'
          ? await importTextSections(client, source, buffer)
          : await importVocabulary(client, source, buffer, blocklist);
  console.log(JSON.stringify(result));
} catch (error) {
  fail(error instanceof Error ? error.message : 'import failed');
} finally {
  await client.end();
}

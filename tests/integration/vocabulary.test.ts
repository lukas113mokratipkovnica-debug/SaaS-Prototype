// Platform vocabulary (FI-0073). SYNTHETIC TEST DATA ONLY: small word files made here.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VocabularySource } from '../../scripts/lib/vocabulary.mjs';
import { importVocabulary, parseBlocklist, selectWords, sha256 } from '../../scripts/lib/vocabulary.mjs';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for integration tests`);
  return value;
}

const migrator = new pg.Client({ connectionString: requireEnv('DATABASE_MIGRATION_URL') });
const runtime = new pg.Client({ connectionString: requireEnv('DATABASE_URL') });
const tag = randomUUID().slice(0, 8);
const blocked = `zzbadword${tag}`;
const blocklist = parseBlocklist(`# test\n${sha256(blocked)}\n`);

function source(id: string, file: Buffer, verified = true): VocabularySource {
  return {
    id,
    title: 'Test words',
    originUrl: 'https://example.test/words.txt',
    licenseSpdx: 'Unlicense',
    licenseVerified: verified,
    sha256: sha256(file),
    language: 'en',
  };
}

beforeAll(async () => {
  await migrator.connect();
  await runtime.connect();
});

afterAll(async () => {
  await migrator.end();
  await runtime.end();
});

describe('vocabulary import', () => {
  it('never stores a word twice, whatever its letter case, and leaves out blocked and invalid lines', () => {
    const file = Buffer.from(`Tyre\ntyre\nTYRE\nkitchen\nkitchen\n${blocked.toUpperCase()}\ntwo words\n\nengine\r\n`);
    const r = selectWords(file, blocklist);
    expect(r.words.sort()).toEqual(['engine', 'kitchen', 'tyre']);
    expect(r).toMatchObject({ duplicates: 3, blocked: 1, invalid: 1 });
  });

  it('imports a verified source once; a second run and a second source add no repeats', async () => {
    const words = [`tyre${tag}`, `Kitchen${tag}`, `engine${tag}`, blocked];
    const file = Buffer.from(words.join('\n') + '\n');
    const first = await importVocabulary(migrator, source(`test-a-${tag}`, file), file, blocklist);
    expect(first).toMatchObject({ words: 3, inserted: 3, blocked: 1 });
    const again = await importVocabulary(migrator, source(`test-a-${tag}`, file), file, blocklist);
    expect(again.inserted).toBe(0);
    // The same words in another case, from another source, are not stored again.
    const other = Buffer.from(`TYRE${tag}\nkitchen${tag}\nbrand${tag}\n`);
    const second = await importVocabulary(migrator, source(`test-b-${tag}`, other), other, blocklist);
    expect(second.inserted).toBe(1);
    const { rows } = await runtime.query<{ word: string }>(
      `SELECT word FROM app.vocabulary WHERE lower(word) LIKE $1 ORDER BY lower(word)`,
      [`%${tag}`],
    );
    expect(rows.map((r) => r.word.toLowerCase())).toEqual([
      `brand${tag}`,
      `engine${tag}`,
      `kitchen${tag}`,
      `tyre${tag}`,
    ]);
    await expect(
      migrator.query(`INSERT INTO app.vocabulary_words (language, word, source_id) VALUES ('en', $1, $2)`, [
        `ENGINE${tag}`,
        `test-a-${tag}`,
      ]),
    ).rejects.toThrow(/unique|duplicate/);
  });

  it('refuses a file that does not match its manifest digest', async () => {
    const file = Buffer.from(`alpha${tag}\n`);
    const forged = { ...source(`test-c-${tag}`, file), sha256: sha256('something else') };
    await expect(importVocabulary(migrator, forged, file, blocklist)).rejects.toThrow(/digest/);
    const { rows } = await migrator.query(`SELECT 1 FROM app.vocabulary_sources WHERE id = $1`, [`test-c-${tag}`]);
    expect(rows).toHaveLength(0);
  });

  it('hides unverified sources from the runtime', async () => {
    const file = Buffer.from(`harvested${tag}\n`);
    await importVocabulary(migrator, source(`test-d-${tag}`, file, false), file, blocklist);
    const { rows } = await runtime.query(`SELECT 1 FROM app.vocabulary WHERE word = $1`, [`harvested${tag}`]);
    expect(rows).toHaveLength(0);
  });

  it('the runtime role reads the view only: no table access, no writes', async () => {
    await expect(runtime.query(`SELECT 1 FROM app.vocabulary_words LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(runtime.query(`SELECT 1 FROM app.vocabulary_sources LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(
      runtime.query(`INSERT INTO app.vocabulary (language, word, source_id) VALUES ('en', 'x', 'en-words-dwyl')`),
    ).rejects.toThrow(/permission denied|cannot insert into view/);
    await expect(runtime.query(`DELETE FROM app.vocabulary`)).rejects.toThrow(
      /permission denied|cannot delete from view/,
    );
  });
});

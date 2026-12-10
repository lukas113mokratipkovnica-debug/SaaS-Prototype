// Vocabulary import (FI-0073): load a word list into app.vocabulary_words after checking it
// against its manifest entry. Pure helpers are separate from the database step so they can be
// unit-tested; the database step runs in one transaction and is idempotent.
import { createHash } from 'node:crypto';

const SOURCE_ID = /^[a-z][a-z0-9-]{1,60}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_WORD = 100;
const BATCH = 10_000;

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** Validate one manifest entry; throws on anything unexpected. */
export function checkSource(source) {
  if (!source || typeof source !== 'object') throw new Error('manifest entry must be an object');
  const { id, title, originUrl, licenseSpdx, licenseVerified, sha256: digest, language } = source;
  if (typeof id !== 'string' || !SOURCE_ID.test(id)) throw new Error('invalid source id');
  if (typeof title !== 'string' || title.length < 1 || title.length > 200) throw new Error('invalid title');
  if (typeof originUrl !== 'string' || !originUrl.startsWith('https://')) throw new Error('originUrl must be https');
  if (typeof licenseSpdx !== 'string' || licenseSpdx.length < 1 || licenseSpdx.length > 60) {
    throw new Error('invalid licenseSpdx');
  }
  if (typeof licenseVerified !== 'boolean') throw new Error('licenseVerified must be true or false');
  if (typeof digest !== 'string' || !SHA256.test(digest)) throw new Error('invalid sha256');
  if (language !== 'en') throw new Error('only English vocabulary is supported');
  return source;
}

/** Parse a hashed blocklist file: one lowercase SHA-256 per line, `#` comments. */
export function parseBlocklist(text) {
  const hashes = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (!SHA256.test(line)) throw new Error(`invalid blocklist line: ${line.slice(0, 20)}`);
    hashes.add(line);
  }
  return hashes;
}

/**
 * Words to import from a file that already matched its digest: one word per line, no spaces or
 * control characters, at most 100 characters, blocklisted words (by lowercase hash) left out.
 */
export function selectWords(buffer, blocklist) {
  // One entry per word whatever its letter case; the all-lowercase spelling wins when both exist.
  const words = new Map();
  let invalid = 0;
  let duplicates = 0;
  let blocked = 0;
  for (const raw of buffer.toString('utf8').split('\n')) {
    const word = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (word === '') continue;
    if (word.length > MAX_WORD || /[\p{Cc}\p{Z}\s]/u.test(word)) {
      invalid++;
      continue;
    }
    if (blocklist.has(sha256(word.toLowerCase()))) {
      blocked++;
      continue;
    }
    const key = word.toLowerCase();
    const seen = words.get(key);
    if (seen === undefined) words.set(key, word);
    else {
      duplicates++;
      if (word === key) words.set(key, word);
    }
  }
  return { words: [...words.values()], invalid, blocked, duplicates };
}

/**
 * Import one source with a connected migration-role client. Refuses a file whose digest differs
 * from the manifest. Re-running with the same file changes nothing.
 */
export async function importVocabulary(client, source, buffer, blocklist) {
  checkSource(source);
  const actual = sha256(buffer);
  if (actual !== source.sha256) {
    throw new Error(`file digest ${actual} does not match the manifest for ${source.id}`);
  }
  const { words, invalid, blocked, duplicates } = selectWords(buffer, blocklist);
  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO app.vocabulary_sources (id, title, origin_url, license_spdx, license_verified, file_sha256, entries, excluded)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, origin_url = EXCLUDED.origin_url,
         license_spdx = EXCLUDED.license_spdx, license_verified = EXCLUDED.license_verified,
         file_sha256 = EXCLUDED.file_sha256, entries = EXCLUDED.entries, excluded = EXCLUDED.excluded,
         imported_at = clock_timestamp()`,
      [
        source.id,
        source.title,
        source.originUrl,
        source.licenseSpdx,
        source.licenseVerified,
        source.sha256,
        words.length,
        invalid + blocked + duplicates,
      ],
    );
    let inserted = 0;
    for (let i = 0; i < words.length; i += BATCH) {
      const result = await client.query(
        `INSERT INTO app.vocabulary_words (language, word, source_id)
         SELECT 'en', w, $2 FROM unnest($1::text[]) AS w
         ON CONFLICT DO NOTHING`,
        [words.slice(i, i + BATCH), source.id],
      );
      inserted += result.rowCount ?? 0;
    }
    await client.query('COMMIT');
    return { source: source.id, words: words.length, inserted, invalid, blocked, duplicates };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

// Vocabulary import (FI-0073): load a word list into app.vocabulary_words after checking it
// against its manifest entry. Pure helpers are separate from the database step so they can be
// unit-tested; the database step runs in one transaction and is idempotent.
import { createHash } from 'node:crypto';

const SOURCE_ID = /^[a-z][a-z0-9-]{1,60}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_WORD = 100;
const BATCH = 10_000;
// Product languages approved by the Founder (FI-0066) and the header name of each in a pair file.
const TARGET_LANGUAGES = { de: 'german', es: 'spanish', ro: 'romanian', hr: 'croatian' };
const MAX_TRANSLATION = 200;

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
  if (source.kind === 'translation-pairs' && !(source.targetLanguage in TARGET_LANGUAGES)) {
    throw new Error('invalid targetLanguage');
  }
  if (
    source.kind !== undefined &&
    !['words', 'spelling-pairs', 'translation-pairs', 'text-sections'].includes(source.kind)
  )
    throw new Error('unknown source kind');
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

async function upsertSource(client, source, entries, excluded) {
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
      entries,
      excluded,
    ],
  );
}

/**
 * Import one source with a connected migration-role client. Refuses a file whose digest differs
 * from the manifest. Re-running with the same file changes nothing.
 */
export async function importVocabulary(client, source, buffer, blocklist) {
  checkSource(source);
  if ((source.kind ?? 'words') !== 'words') throw new Error(`${source.id} is not a word-list source`);
  const actual = sha256(buffer);
  if (actual !== source.sha256) {
    throw new Error(`file digest ${actual} does not match the manifest for ${source.id}`);
  }
  const { words, invalid, blocked, duplicates } = selectWords(buffer, blocklist);
  await client.query('BEGIN');
  try {
    await upsertSource(client, source, words.length, invalid + blocked + duplicates);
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

const VARIANT = /^[a-z][a-z'-]{0,99}$/;

/** Parse a spelling exclusion list: `{pairs: [{british, american, reason}]}`. */
export function parseSpellingExclusions(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data?.pairs)) throw new Error('spelling exclusions must list pairs');
  const keys = new Set();
  for (const p of data.pairs) {
    if (typeof p?.british !== 'string' || typeof p?.american !== 'string') throw new Error('invalid exclusion pair');
    if (typeof p.reason !== 'string' || p.reason.length < 3) throw new Error('every exclusion needs a reason');
    keys.add(`${p.british.trim().toLowerCase()}\u0000${p.american.trim().toLowerCase()}`);
  }
  return keys;
}

/**
 * British/American pairs from a CSV with the header `british,american`. Fields are trimmed and
 * lowercased; excluded, blocklisted, malformed, identical and repeated pairs are left out.
 */
export function selectSpellingPairs(buffer, blocklist, exclusions) {
  const lines = buffer
    .toString('utf8')
    .split('\n')
    .map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines[0]?.trim().toLowerCase() !== 'british,american') throw new Error('expected the header british,american');
  const pairs = new Map();
  let invalid = 0;
  let excluded = 0;
  let blocked = 0;
  let duplicates = 0;
  for (const line of lines.slice(1)) {
    if (line.trim() === '') continue;
    const fields = line.split(',');
    if (fields.length !== 2) {
      invalid++;
      continue;
    }
    const british = fields[0].trim().toLowerCase();
    const american = fields[1].trim().toLowerCase();
    const key = `${british}\u0000${american}`;
    if (exclusions.has(key)) {
      excluded++;
      continue;
    }
    if (!VARIANT.test(british) || !VARIANT.test(american) || british === american) {
      invalid++;
      continue;
    }
    if (blocklist.has(sha256(british)) || blocklist.has(sha256(american))) {
      blocked++;
      continue;
    }
    if (pairs.has(key)) duplicates++;
    else pairs.set(key, { british, american });
  }
  return { pairs: [...pairs.values()], invalid, excluded, blocked, duplicates };
}

/** Import a spelling-pairs source; same digest check and idempotency as importVocabulary. */
export async function importSpellingPairs(client, source, buffer, blocklist, exclusions) {
  checkSource(source);
  if (source.kind !== 'spelling-pairs') throw new Error(`${source.id} is not a spelling-pairs source`);
  const actual = sha256(buffer);
  if (actual !== source.sha256) {
    throw new Error(`file digest ${actual} does not match the manifest for ${source.id}`);
  }
  const { pairs, invalid, excluded, blocked, duplicates } = selectSpellingPairs(buffer, blocklist, exclusions);
  await client.query('BEGIN');
  try {
    await upsertSource(client, source, pairs.length, invalid + excluded + blocked + duplicates);
    const result = await client.query(
      `INSERT INTO app.vocabulary_variants (language, british, american, source_id)
       SELECT 'en', b, a, $3 FROM unnest($1::text[], $2::text[]) AS p(b, a)
       ON CONFLICT DO NOTHING`,
      [pairs.map((p) => p.british), pairs.map((p) => p.american), source.id],
    );
    await client.query('COMMIT');
    return {
      source: source.id,
      pairs: pairs.length,
      inserted: result.rowCount ?? 0,
      invalid,
      excluded,
      blocked,
      duplicates,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

function cleanText(text) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * English/target pairs from a TSV with the header `english<TAB><language name>`. Texts are NFC
 * normalized with single spaces; each target expression is kept once, whatever its letter case.
 */
export function selectTranslationPairs(buffer, blocklist, targetLanguage) {
  const name = TARGET_LANGUAGES[targetLanguage];
  if (!name) throw new Error('invalid target language');
  const lines = buffer
    .toString('utf8')
    .split('\n')
    .map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (lines[0]?.trim().toLowerCase() !== `english\t${name}`) throw new Error(`expected the header english<TAB>${name}`);
  const pairs = new Map();
  let invalid = 0;
  let blocked = 0;
  let duplicates = 0;
  for (const line of lines.slice(1)) {
    if (line.trim() === '') continue;
    const fields = line.split('\t');
    if (fields.length !== 2) {
      invalid++;
      continue;
    }
    const source = cleanText(fields[0]);
    const target = cleanText(fields[1]);
    if (
      !source ||
      !target ||
      source.length > MAX_TRANSLATION ||
      target.length > MAX_TRANSLATION ||
      /\p{Cc}/u.test(source + target)
    ) {
      invalid++;
      continue;
    }
    if (blocklist.has(sha256(source.toLowerCase())) || blocklist.has(sha256(target.toLowerCase()))) {
      blocked++;
      continue;
    }
    const key = target.toLowerCase();
    if (pairs.has(key)) duplicates++;
    else pairs.set(key, { source, target });
  }
  return { pairs: [...pairs.values()], invalid, blocked, duplicates };
}

/** Import a translation-pairs source; same digest check and idempotency as importVocabulary. */
export async function importTranslationPairs(client, source, buffer, blocklist) {
  checkSource(source);
  if (source.kind !== 'translation-pairs') throw new Error(`${source.id} is not a translation-pairs source`);
  const actual = sha256(buffer);
  if (actual !== source.sha256) {
    throw new Error(`file digest ${actual} does not match the manifest for ${source.id}`);
  }
  const { pairs, invalid, blocked, duplicates } = selectTranslationPairs(buffer, blocklist, source.targetLanguage);
  await client.query('BEGIN');
  try {
    await upsertSource(client, source, pairs.length, invalid + blocked + duplicates);
    const result = await client.query(
      `INSERT INTO app.vocabulary_translations (source_language, target_language, source_text, target_text, source_id)
       SELECT 'en', $3, s, t, $4 FROM unnest($1::text[], $2::text[]) AS p(s, t)
       ON CONFLICT DO NOTHING`,
      [pairs.map((p) => p.source), pairs.map((p) => p.target), source.targetLanguage, source.id],
    );
    await client.query('COMMIT');
    return { source: source.id, pairs: pairs.length, inserted: result.rowCount ?? 0, invalid, blocked, duplicates };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

const HEADING = [/^PART \d+:\s+(.+)$/u, /^-{3}\s+(.+?)\s+-{3}$/u];
const MIN_SECTION = 100;
const MAX_SECTION = 16_000;

/**
 * Split a plain-text guide into sections at its headings ("PART 1: ..." or "--- TITLE ---").
 * Text before the first heading (the document title) and sections shorter than 100 characters
 * (only a lead-in) are left out; separator lines of = or - are dropped.
 */
export function selectTextSections(buffer) {
  const sections = [];
  let current = null;
  let skipped = 0;
  const close = () => {
    if (!current) return;
    const body = current.lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (body.length < MIN_SECTION || body.length > MAX_SECTION) skipped++;
    else sections.push({ topic: current.topic, body, sha256: sha256(`${current.topic}\n${body}`) });
  };
  for (const raw of buffer.toString('utf8').normalize('NFC').split('\n')) {
    const line = raw.replace(/\s+$/u, '');
    const match = HEADING.map((h) => h.exec(line)).find(Boolean);
    if (match) {
      close();
      current = { topic: match[1].trim().slice(0, 200), lines: [] };
      continue;
    }
    if (!current || /^[=-]{5,}$/.test(line)) continue;
    current.lines.push(line);
  }
  close();
  const seen = new Set();
  const unique = sections.filter((s) => !seen.has(s.sha256) && seen.add(s.sha256));
  return { sections: unique, skipped, duplicates: sections.length - unique.length };
}

/** Import a text-sections source; same digest check and idempotency as importVocabulary. */
export async function importTextSections(client, source, buffer) {
  checkSource(source);
  if (source.kind !== 'text-sections') throw new Error(`${source.id} is not a text-sections source`);
  const actual = sha256(buffer);
  if (actual !== source.sha256) {
    throw new Error(`file digest ${actual} does not match the manifest for ${source.id}`);
  }
  const { sections, skipped, duplicates } = selectTextSections(buffer);
  await client.query('BEGIN');
  try {
    await upsertSource(client, source, sections.length, skipped + duplicates);
    const result = await client.query(
      `INSERT INTO app.general_knowledge (source_id, seq, topic, body, content_sha256)
       SELECT $1, n::int, t, b, h FROM unnest($2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS p(t, b, h, n)
       ON CONFLICT DO NOTHING`,
      [source.id, sections.map((s) => s.topic), sections.map((s) => s.body), sections.map((s) => s.sha256)],
    );
    await client.query('COMMIT');
    return { source: source.id, sections: sections.length, inserted: result.rowCount ?? 0, skipped, duplicates };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

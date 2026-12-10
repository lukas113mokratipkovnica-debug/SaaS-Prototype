// Platform vocabulary (FI-0073). SYNTHETIC TEST DATA ONLY: small word files made here.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { retrieveGeneralKnowledge } from '@saas/intel-workforce';
import type { VocabularySource } from '../../scripts/lib/vocabulary.mjs';
import {
  importSpellingPairs,
  importTextSections,
  importTranslationPairs,
  importVocabulary,
  parseBlocklist,
  parseSpellingExclusions,
  selectSpellingPairs,
  selectTextSections,
  selectTranslationPairs,
  selectWords,
  sha256,
} from '../../scripts/lib/vocabulary.mjs';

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

// Spelling pairs need letters only, so the run tag is spelled with letters.
const ltag = tag.replace(/[0-9]/g, (d) => String.fromCharCode(103 + Number(d)));
const exclusions = parseSpellingExclusions(
  JSON.stringify({ pairs: [{ british: 'gauge', american: 'gage', reason: 'American usage is also gauge' }] }),
);

function pairSource(id: string, file: Buffer, verified = true): VocabularySource {
  return { ...source(id, file, verified), kind: 'spelling-pairs', title: 'Test spelling pairs' };
}

describe('spelling pair import', () => {
  it('trims, lowercases and leaves out excluded, malformed, identical and repeated pairs', () => {
    const file = Buffer.from(
      'british,american\r\ncolour ,color \r\nColour,Color\ngauge ,gage \nflyer / flier,flier / flyer\nsame,same\na,b,c\n\n',
    );
    const r = selectSpellingPairs(file, blocklist, exclusions);
    expect(r.pairs).toEqual([{ british: 'colour', american: 'color' }]);
    expect(r).toMatchObject({ duplicates: 1, excluded: 1, invalid: 3 });
  });

  it('rejects a file without the expected header and an exclusion without a reason', () => {
    expect(() => selectSpellingPairs(Buffer.from('uk,us\n'), blocklist, exclusions)).toThrow(/header/);
    expect(() => parseSpellingExclusions('{"pairs":[{"british":"a","american":"b"}]}')).toThrow(/reason/);
  });

  it('imports once, never repeats a pair across sources, and the runtime sees verified sources only', async () => {
    const file = Buffer.from(`british,american\ncolour${ltag},color${ltag}\ntyre${ltag},tire${ltag}\n`);
    const first = await importSpellingPairs(migrator, pairSource(`test-p-${tag}`, file), file, blocklist, exclusions);
    expect(first).toMatchObject({ pairs: 2, inserted: 2 });
    const again = await importSpellingPairs(migrator, pairSource(`test-p-${tag}`, file), file, blocklist, exclusions);
    expect(again.inserted).toBe(0);
    const other = Buffer.from(`british,american\nCOLOUR${ltag},Color${ltag}\nharbour${ltag},harbor${ltag}\n`);
    const second = await importSpellingPairs(
      migrator,
      pairSource(`test-q-${tag}`, other, false),
      other,
      blocklist,
      exclusions,
    );
    expect(second.inserted).toBe(1);
    const { rows } = await runtime.query<{ british: string }>(
      `SELECT british FROM app.vocabulary_spelling WHERE british LIKE $1 ORDER BY british`,
      [`%${ltag}`],
    );
    // harbour comes from the unverified source, so the runtime does not see it.
    expect(rows.map((r) => r.british)).toEqual([`colour${ltag}`, `tyre${ltag}`]);
    await expect(runtime.query(`SELECT 1 FROM app.vocabulary_variants LIMIT 1`)).rejects.toThrow(/permission denied/);
  });

  it('refuses a word list given as spelling pairs and a forged digest', async () => {
    const file = Buffer.from(`british,american\nfoo${ltag},fu${ltag}\n`);
    await expect(
      importSpellingPairs(migrator, source(`test-r-${tag}`, file), file, blocklist, exclusions),
    ).rejects.toThrow(/not a spelling-pairs source/);
    const forged = { ...pairSource(`test-r-${tag}`, file), sha256: sha256('other') };
    await expect(importSpellingPairs(migrator, forged, file, blocklist, exclusions)).rejects.toThrow(/digest/);
  });
});

function translationSource(id: string, file: Buffer, verified = true): VocabularySource {
  return {
    ...source(id, file, verified),
    kind: 'translation-pairs',
    targetLanguage: 'es',
    title: 'Test translations',
  };
}

describe('translation pair import', () => {
  it('normalizes text and keeps each target expression once, whatever its letter case', () => {
    const decomposed = 'adio\u0301s'; // "adios" with a combining accent, stored as NFC
    const file = Buffer.from(
      `english\tspanish\r\nhello\thola\ngoodbye\t${decomposed}\nHi\tHOLA\nplease\t  por   favor \nbad\n\tempty\n`, // english-only: allow test input
    );
    const r = selectTranslationPairs(file, blocklist, 'es');
    expect(r.pairs).toEqual([
      { source: 'hello', target: 'hola' }, // english-only: allow test input
      { source: 'goodbye', target: 'adio\u0301s'.normalize('NFC') },
      { source: 'please', target: 'por favor' }, // english-only: allow test input
    ]);
    expect(r).toMatchObject({ duplicates: 1, invalid: 2 });
    expect(() => selectTranslationPairs(file, blocklist, 'fr')).toThrow(/target language/);
    expect(() => selectTranslationPairs(Buffer.from('en\tes\n'), blocklist, 'es')).toThrow(/header/);
  });

  it('imports once, never repeats a target across sources, and the runtime sees verified sources only', async () => {
    const file = Buffer.from(`english\tspanish\nbox ${tag}\tcaja ${tag}\ninvoice ${tag}\tfactura ${tag}\n`); // english-only: allow test input
    const first = await importTranslationPairs(migrator, translationSource(`test-t-${tag}`, file), file, blocklist);
    expect(first).toMatchObject({ pairs: 2, inserted: 2 });
    const again = await importTranslationPairs(migrator, translationSource(`test-t-${tag}`, file), file, blocklist);
    expect(again.inserted).toBe(0);
    const other = Buffer.from(`english\tspanish\ncrate ${tag}\tCAJA ${tag}\nloan ${tag}\tpréstamo ${tag}\n`); // english-only: allow test input
    const second = await importTranslationPairs(
      migrator,
      translationSource(`test-u-${tag}`, other, false),
      other,
      blocklist,
    );
    expect(second.inserted).toBe(1);
    const { rows } = await runtime.query<{ target_text: string }>(
      `SELECT target_text FROM app.vocabulary_translation WHERE target_language = 'es' AND target_text LIKE $1
        ORDER BY target_text`,
      [`% ${tag}`],
    );
    expect(rows.map((r) => r.target_text)).toEqual([`caja ${tag}`, `factura ${tag}`]); // english-only: allow test input
    await expect(runtime.query(`SELECT 1 FROM app.vocabulary_translations LIMIT 1`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it('refuses a source of another kind and a forged digest', async () => {
    const file = Buffer.from(`english\tspanish\ncat ${tag}\tgato ${tag}\n`); // english-only: allow test input
    await expect(importTranslationPairs(migrator, source(`test-v-${tag}`, file), file, blocklist)).rejects.toThrow(
      /not a translation-pairs source/,
    );
    const forged = { ...translationSource(`test-v-${tag}`, file), sha256: sha256('other') };
    await expect(importTranslationPairs(migrator, forged, file, blocklist)).rejects.toThrow(/digest/);
  });
});

function textSource(id: string, file: Buffer, verified = true): VocabularySource {
  return { ...source(id, file, verified), kind: 'text-sections', title: 'Test guide' };
}

const filler = (word: string) => `${word} `.repeat(30).trim();

describe('general knowledge text import', () => {
  it('splits a guide at its headings and leaves out the title, separators and short lead-ins', () => {
    const file = Buffer.from(
      [
        'A GUIDE',
        '=======',
        'PART 1: FIRST TOPIC',
        '-------------------',
        filler('alpha'),
        '',
        '',
        '',
        filler('beta'),
        'PART 2: LEAD-IN ONLY',
        'Below are examples.',
        '--- DEMO 1: SECOND TOPIC ---',
        filler('gamma'),
      ].join('\n'),
    );
    const r = selectTextSections(file);
    expect(r.sections.map((x) => x.topic)).toEqual(['FIRST TOPIC', 'DEMO 1: SECOND TOPIC']);
    expect(r.sections[0]?.body).toBe(`${filler('alpha')}\n\n${filler('beta')}`);
    expect(r.skipped).toBe(1);
  });

  it('imports once, never repeats a text across sources, and the runtime sees verified sources only', async () => {
    const body = filler(`delta${tag}`);
    const file = Buffer.from(`PART 1: TOPIC ${tag}\n${body}\n`);
    const first = await importTextSections(migrator, textSource(`test-g-${tag}`, file), file);
    expect(first).toMatchObject({ sections: 1, inserted: 1 });
    const again = await importTextSections(migrator, textSource(`test-g-${tag}`, file), file);
    expect(again.inserted).toBe(0);
    const copy = Buffer.from(`--- TOPIC ${tag} ---\n${body}\n`);
    const second = await importTextSections(migrator, textSource(`test-h-${tag}`, copy, false), copy);
    expect(second).toMatchObject({ sections: 1, inserted: 0 });
    const { rows } = await runtime.query<{ topic: string }>(
      `SELECT topic FROM app.general_knowledge_verified WHERE search @@ plainto_tsquery('english', $1)`,
      [`delta${tag}`],
    );
    expect(rows.map((r) => r.topic)).toEqual([`TOPIC ${tag}`]);
    const hidden = Buffer.from(`PART 1: HIDDEN ${tag}\n${filler(`omega${tag}`)}\n`);
    await importTextSections(migrator, textSource(`test-i-${tag}`, hidden, false), hidden);
    const none = await runtime.query(
      `SELECT 1 FROM app.general_knowledge_verified WHERE search @@ plainto_tsquery('english', $1)`,
      [`omega${tag}`],
    );
    expect(none.rows).toHaveLength(0);
    await expect(runtime.query(`SELECT 1 FROM app.general_knowledge LIMIT 1`)).rejects.toThrow(/permission denied/);
    const forged = { ...textSource(`test-j-${tag}`, file), sha256: sha256('other') };
    await expect(importTextSections(migrator, forged, file)).rejects.toThrow(/digest/);
  });
});

describe('general knowledge retrieval', () => {
  it('finds verified sections by meaning of the words, best match first, never unverified ones', async () => {
    const t = ltag;
    const file = Buffer.from(
      `PART 1: DISCOUNTS ${t}\n${filler(`discount${t} percentage${t}`)}\nPART 2: SHADOWS ${t}\n${filler(`shadow${t} discount${t}`)}\n`,
    );
    await importTextSections(migrator, textSource(`test-k-${tag}`, file), file);
    const hidden = Buffer.from(`PART 1: HIDDEN ${t}\n${filler(`percentage${t} secret${t}`)}\n`);
    await importTextSections(migrator, textSource(`test-l-${tag}`, hidden, false), hidden);
    const found = await retrieveGeneralKnowledge(runtime, `percentage${t} discount${t}`, 5);
    expect(found.map((e) => e.topic)).toEqual([`DISCOUNTS ${t}`, `SHADOWS ${t}`]);
    expect(await retrieveGeneralKnowledge(runtime, 'a an of', 5)).toEqual([]);
  });
});
